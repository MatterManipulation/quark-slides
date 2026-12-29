// `readSlideNotes` and `setSlideNotes`: the speaker notes of a slide through the automation
// host, over the editor's notes commands (`commands/notes-commands.ts`). The notes are the body
// placeholder of a notes slide (`p:notes`, ECMA-376 Part 1, 19.3.1.26) in its Notes Slide part
// (13.3.5).

import { describe, expect, test } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { buildPptx, withoutNotesMaster } from '../../../../fixtures/builder.ts';
import { packageIntegrity } from '../../../../fixtures/package-integrity.ts';
import {
  attr,
  child,
  elements,
  presentationInfo,
  readPptx,
  REL,
  relationshipsOf,
  xmlPartOf,
} from '../../store/index.ts';
import {
  createServerAutomationHost,
  type AutomationHandle,
  type AutomationHost,
  type AutomationOperation,
  type AutomationValue,
} from '../index.ts';

/** Two slides; the first has notes, the second has none. */
function open(bytes?: Uint8Array): AutomationHost {
  const opened = createServerAutomationHost(
    bytes ??
      buildPptx({
        slides: [
          { layout: 'blank', shapes: '', notes: 'First notes' },
          { layout: 'blank', shapes: '' },
        ],
      })
  );
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  return opened.host;
}

function ok(host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(JSON.stringify(response.results));
  return response.results.map((r) => (r.status === 'ok' ? r.value : { kind: 'null' as const }));
}

function slides(host: AutomationHost): readonly AutomationHandle[] {
  const [value] = ok(host, [{ op: 'listSlides' }]);
  if (value?.kind !== 'handles') throw new Error('not handles');
  return value.handles;
}

const notes = (host: AutomationHost, slide: AutomationHandle) =>
  ok(host, [{ op: 'readSlideNotes', slide }])[0];

const blankSlide = { layout: 'blank' as const, shapes: '' };
const twoSlides = (): Uint8Array => buildPptx({ slides: [blankSlide, blankSlide] });

/** Two slides, no notes, and no notes master; `patch` changes `ppt/presentation.xml` and its rels. */
function bare(
  patch: (xml: string) => string = (xml) => xml,
  bytes = withoutNotesMaster(twoSlides())
): Uint8Array {
  const files = unzipSync(bytes);
  for (const name of ['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels'])
    files[name] = strToU8(patch(strFromU8(files[name]!)));
  return zipSync(files);
}

function saved(host: AutomationHost): Uint8Array {
  const out = host.save();
  if (!out.ok) throw new Error(out.error.code);
  return out.bytes;
}

/** The whole package, and what its presentation lists right after its slide masters. */
function whole(bytes: Uint8Array) {
  const { pkg, issues } = packageIntegrity(bytes);
  expect(issues).toEqual([]);
  const info = presentationInfo(pkg!);
  const lists = elements(xmlPartOf(pkg!, info.presentationPart)!.root).map((el) => el.local);
  const masters = [...pkg!.parts.keys()].filter((name) => /notesMaster\d+\.xml$/.test(name));
  return { pkg: pkg!, info, lists, masters };
}

describe('automation host: speaker notes', () => {
  test('the first note of a deck with no notes master adds one, and the next note uses it', () => {
    const host = open(bare());
    ok(host, [{ op: 'setSlideNotes', slide: slides(host)[1]!, text: 'Say this' }]);
    const first = whole(saved(host));
    // `p:notesMasterIdLst` comes right after `p:sldMasterIdLst` (ECMA-376 Part 1, 19.2.1.26).
    expect(first.lists.slice(0, 3)).toEqual(['sldMasterIdLst', 'notesMasterIdLst', 'sldIdLst']);
    const [master] = first.masters;
    expect(first.info.notesMasterPart).toBe(master);
    // A notes master has a theme of its own (13.3.4), and the notes name it and their slide.
    const themeOf = (part: string) =>
      relationshipsOf(first.pkg, part).find((r) => r.type === REL.theme)?.target;
    expect(themeOf(master!)).toBeDefined();
    expect(themeOf(master!)).not.toBe(first.info.slides[1]!.themePart);
    const { notesPart, partName } = first.info.slides[1]!;
    expect(relationshipsOf(first.pkg, notesPart!).map((r) => r.target)).toEqual([master, partName]);

    const again = open(saved(host));
    ok(again, [{ op: 'setSlideNotes', slide: slides(again)[0]!, text: 'And this' }]);
    expect(whole(saved(again)).masters).toEqual([master]);
    expect(slides(again).map((slide) => notes(again, slide))).toEqual([
      { kind: 'text', text: 'And this' },
      { kind: 'text', text: 'Say this' },
    ]);
  });

  test('a notes master list that names no part is replaced by one that does', () => {
    const list = '<p:notesMasterIdLst><p:notesMasterId r:id="rId99"/></p:notesMasterIdLst>';
    const host = open(bare((xml) => xml.replace('</p:sldMasterIdLst>', `$&${list}`)));
    ok(host, [{ op: 'setSlideNotes', slide: slides(host)[0]!, text: 'Say this' }]);
    const { pkg, info, lists, masters } = whole(saved(host));
    expect(lists.filter((name) => name === 'notesMasterIdLst')).toHaveLength(1);
    const root = xmlPartOf(pkg, info.presentationPart)!.root;
    const entries = elements(child(root, 'p:notesMasterIdLst')).map((el) => attr(el, 'r:id'));
    expect(entries).toHaveLength(1);
    expect(entries).not.toContain('rId99');
    expect(info.notesMasterPart).toBe(masters[0]);
  });

  test('a notes master the presentation relates to but does not list is listed, by its own name', () => {
    const gone = `<Relationship Id="rId98" Type="${REL.notesMaster}" Target="notesMasters/gone.xml"/>`;
    const unlisted = (xml: string) =>
      xml
        .replace(/<p:notesMasterIdLst>.*?<\/p:notesMasterIdLst>/, '')
        .replace('Target="notesMasters/', 'Target="NotesMasters/')
        .replace(/<Relationships [^>]*>/, `$&${gone}`);
    const host = open(bare(unlisted, twoSlides()));
    ok(host, [{ op: 'setSlideNotes', slide: slides(host)[0]!, text: 'Say this' }]);
    const { pkg, info, lists, masters } = whole(saved(host));
    expect(masters).toHaveLength(1);
    expect(lists.filter((name) => name === 'notesMasterIdLst')).toHaveLength(1);
    const named = (part: string) =>
      relationshipsOf(pkg, part).filter((r) => r.type === REL.notesMaster);
    expect(named(info.presentationPart)).toHaveLength(1);
    expect(named(info.slides[0]!.notesPart!).map((r) => r.target)).toEqual(masters);
  });

  test.each([
    ['text placeholder', /<p:sp>(?:(?!<p:sp>).)*type="body".*?<\/p:sp>/s],
    ['text body', /<p:txBody>.*?<\/p:txBody>/s],
  ])('a notes slide with no %s gets one with the text', (_, gone) => {
    const files = unzipSync(buildPptx({ slides: [{ ...blankSlide, notes: 'Old notes' }] }));
    const name = 'ppt/notesSlides/notesSlide1.xml';
    files[name] = strToU8(strFromU8(files[name]!).replace(gone, ''));
    const host = open(zipSync(files));
    expect(notes(host, slides(host)[0]!)).toEqual({ kind: 'text', text: '' });
    ok(host, [{ op: 'setSlideNotes', slide: slides(host)[0]!, text: 'Say this\nand that' }]);
    const again = open(saved(host));
    expect(notes(again, slides(again)[0]!)).toEqual({ kind: 'text', text: 'Say this\nand that' });
    const { pkg, info } = whole(saved(host));
    const tree = child(child(xmlPartOf(pkg, info.slides[0]!.notesPart!)!.root, 'p:cSld'), 'p:spTree');
    const shapes = elements(tree).filter((el) => el.local === 'sp');
    const ids = shapes.map((el) => attr(elements(elements(el)[0])[0], 'id'));
    expect(new Set(ids).size).toBe(2);
  });

  test('reads, edits, and creates the notes slide, and the notes survive save and reopen', () => {
    const host = open();
    const [first, second] = slides(host);
    expect(notes(host, first!)).toEqual({ kind: 'text', text: 'First notes' });
    expect(notes(host, second!)).toEqual({ kind: 'text', text: '' });
    ok(host, [
      { op: 'setSlideNotes', slide: first!, text: 'First notes, edited' },
      { op: 'setSlideNotes', slide: second!, text: 'Line one\nLine two' },
    ]);
    expect(notes(host, second!)).toEqual({ kind: 'text', text: 'Line one\nLine two' });
    const saved = host.save();
    if (!saved.ok) throw new Error(saved.error.code);
    expect(readPptx(saved.bytes).ok).toBe(true);
    const again = open(saved.bytes);
    const [a, b] = slides(again);
    expect([notes(again, a!), notes(again, b!)]).toEqual([
      { kind: 'text', text: 'First notes, edited' },
      { kind: 'text', text: 'Line one\nLine two' },
    ]);
  });

  test('refuses text that is not a string, too long, or that XML cannot hold, and changes nothing', () => {
    const host = open();
    const [slide] = slides(host);
    for (const text of [7, 'a\u0000b', 'x'.repeat(1_000_001)]) {
      const refused = host.execute({
        operations: [
          { op: 'setSlideNotes', slide: slide!, text } as unknown as AutomationOperation,
        ],
      });
      expect(refused.results[0]).toMatchObject({
        error: { code: 'invalid-argument', detail: 'text' },
      });
    }
    expect(notes(host, slide!)).toEqual({ kind: 'text', text: 'First notes' });
  });
});
