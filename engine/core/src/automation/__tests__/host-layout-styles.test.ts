import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { resolveSlide } from '../../cascade/index.ts';
import { createFixedMeasurer, layoutSlide } from '../../layout/index.ts';
import { attr, child, find, readPptx, xmlPartOf, type Element } from '../../store/index.ts';
import {
  createServerAutomationHost,
  type AutomationHandle,
  type AutomationHost,
  type AutomationOperation,
  type AutomationValue,
} from '../index.ts';

// The quark's new-deck file: six layouts on one master, Title Only fifth, its title placeholder
// `p:cNvPr/@id` 2 with an empty `a:lstStyle`.
const BLANK = new URL('../../../../../assets/blank.pptx', import.meta.url);
const TITLE_ONLY = '/ppt/slideLayouts/slideLayout6.xml';

function open(bytes: Uint8Array = readFileSync(BLANK)): AutomationHost {
  const opened = createServerAutomationHost(bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  return opened.host;
}

function ok(host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(JSON.stringify(response.results));
  return response.results.map((r) => (r.status === 'ok' ? r.value : { kind: 'null' as const }));
}

function handle(value: AutomationValue | undefined): AutomationHandle {
  if (value?.kind !== 'handle') throw new Error(`not a handle: ${JSON.stringify(value)}`);
  return value.handle;
}

function saved(host: AutomationHost) {
  const bytes = host.save();
  if (!bytes.ok) throw new Error(bytes.error.code);
  const r = readPptx(bytes.bytes);
  if (!r.ok) throw new Error('the saved deck does not open');
  return r.pkg;
}

/** Title Only's layout and its title placeholder. */
function titleOnly(host: AutomationHost): { layout: AutomationHandle; title: AutomationHandle } {
  const [, layout, title] = ok(host, [
    { op: 'getMaster', key: { index: 0 } },
    { op: 'getLayout', master: { result: 0 }, key: { index: 4 } },
    { op: 'getShape', container: { result: 1 }, key: { id: '2' } },
  ]);
  const [read] = ok(host, [{ op: 'readLayout', layout: handle(layout) }]);
  expect(read).toMatchObject({ layout: { name: 'Title Only' } });
  return { layout: handle(layout), title: handle(title) };
}

/** A new slide on a layout, its title set; answers the slide's title. */
function slideTitle(host: AutomationHost, layout: AutomationHandle): AutomationHandle {
  const [slide] = ok(host, [{ op: 'addSlide', layout }]);
  const [shapes] = ok(host, [{ op: 'listShapes', container: handle(slide) }]);
  if (shapes?.kind !== 'handles') throw new Error('no shapes');
  const title = shapes.handles[0]!;
  ok(host, [{ op: 'setText', shape: title, text: 'Quarterly results' }]);
  return title;
}

const lvl1 = (pkg: ReturnType<typeof saved>, part: string): Element | undefined => {
  const sp = find(xmlPartOf(pkg, part)!.root, 'p:sp');
  return child(child(child(sp, 'p:txBody'), 'a:lstStyle'), 'a:lvl1pPr');
};

const order = (el: Element | undefined): string[] =>
  (el?.children ?? []).flatMap((c) => (c.type === 'element' ? [c.local] : []));

describe('automation host: a layout placeholder styles the slides on it', () => {
  test('setFont and setParagraph on a layout title write what a slide inherits', () => {
    const host = open();
    const { layout, title } = titleOnly(host);
    ok(host, [
      { op: 'setFont', shape: title, font: { name: 'Arial', size: 60, bold: true, color: '#1F3864' } },
      {
        op: 'setParagraph',
        shape: title,
        paragraph: { alignment: 'ctr', lineSpacing: 1.1, spaceAfter: 6, leftIndent: 12 },
      },
    ]);
    const slide = slideTitle(host, layout);
    const [font, paragraph] = ok(host, [
      { op: 'readFont', shape: slide },
      { op: 'readParagraph', shape: slide },
    ]);
    expect(font).toMatchObject({
      font: { name: 'Arial', size: 60, bold: true, color: '#1F3864' },
    });
    expect(paragraph).toMatchObject({
      paragraph: { alignment: 'ctr', lineSpacing: 1.1, spaceAfter: 6, leftIndent: 12 },
    });

    const pkg = saved(host);
    // The layout's level 1 style, in schema order (CT_TextParagraphProperties and
    // CT_TextCharacterProperties).
    const level = lvl1(pkg, TITLE_ONLY);
    expect([attr(level, 'algn'), attr(level, 'marL')]).toEqual(['ctr', '152400']);
    expect(order(level)).toEqual(['lnSpc', 'spcAft', 'defRPr']);
    const defRPr = child(level, 'a:defRPr');
    expect([attr(defRPr, 'sz'), attr(defRPr, 'b')]).toEqual(['6000', '1']);
    expect(order(defRPr)).toEqual(['solidFill', 'latin', 'ea', 'cs']);
    expect(attr(child(defRPr, 'a:latin'), 'typeface')).toBe('Arial');
    // The prompt text reads the same in the master view.
    const layoutRun = find(find(xmlPartOf(pkg, TITLE_ONLY)!.root, 'a:p'), 'a:rPr');
    expect([attr(layoutRun, 'sz'), attr(layoutRun, 'b')]).toEqual(['6000', '1']);
    // The slide holds none of it: it inherits.
    const slidePart = '/ppt/slides/slide1.xml';
    const slideRPr = find(xmlPartOf(pkg, slidePart)!.root, 'a:rPr');
    expect(slideRPr).toBeDefined();
    expect(attr(slideRPr, 'sz')).toBeUndefined();
    expect(attr(slideRPr, 'b')).toBeUndefined();

    // The engine's own layout draws the inherited size.
    const laid = layoutSlide(resolveSlide(pkg, 0)!, createFixedMeasurer());
    const item = laid.items.find((i) => i.kind === 'shape' && i.text);
    if (item?.kind !== 'shape' || !item.text) throw new Error('no title');
    expect(item.text.lines[0]!.runs[0]!.sizePt).toBe(60);
  });

  test('a second write changes the level style in place', () => {
    const host = open();
    const { title } = titleOnly(host);
    ok(host, [{ op: 'setFont', shape: title, font: { size: 60, name: 'Arial' } }]);
    ok(host, [{ op: 'setFont', shape: title, font: { size: 54, name: 'Georgia' } }]);
    const defRPr = child(lvl1(saved(host), TITLE_ONLY), 'a:defRPr');
    expect(attr(defRPr, 'sz')).toBe('5400');
    expect(order(defRPr)).toEqual(['latin', 'ea', 'cs']);
    expect(attr(child(defRPr, 'a:latin'), 'typeface')).toBe('Georgia');
  });

  test('a master placeholder styles the layouts and slides under it', () => {
    const host = open();
    const [master] = ok(host, [{ op: 'getMaster', key: { index: 0 } }]);
    const [title] = ok(host, [{ op: 'getShape', container: handle(master), key: { id: '2' } }]);
    ok(host, [
      { op: 'setFont', shape: handle(title), font: { size: 50, italic: true } },
      { op: 'setParagraph', shape: handle(title), paragraph: { alignment: 'r' } },
    ]);
    const slide = slideTitle(host, titleOnly(host).layout);
    const [font, paragraph] = ok(host, [
      { op: 'readFont', shape: slide },
      { op: 'readParagraph', shape: slide },
    ]);
    expect(font).toMatchObject({ font: { size: 50, italic: true } });
    expect(paragraph).toMatchObject({ paragraph: { alignment: 'r' } });
  });

  test('a span on a layout placeholder styles its runs alone', () => {
    const host = open();
    const { title } = titleOnly(host);
    ok(host, [{ op: 'setFont', shape: title, span: { start: 0, length: 5 }, font: { size: 60 } }]);
    expect(lvl1(saved(host), TITLE_ONLY)).toBeUndefined();
  });

  test('setTextFrame on a layout placeholder writes the a:bodyPr a slide inherits', () => {
    const host = open();
    const { layout, title } = titleOnly(host);
    ok(host, [{ op: 'setTextFrame', shape: title, props: { verticalAlignment: 'b' } }]);
    const slide = slideTitle(host, layout);
    const [frame] = ok(host, [{ op: 'readTextFrame', shape: slide }]);
    expect(frame).toMatchObject({ textFrame: { verticalAlignment: 'b' } });
  });

  test('a slide placeholder keeps its styles on its runs', () => {
    const host = open();
    const { layout } = titleOnly(host);
    const slide = slideTitle(host, layout);
    ok(host, [{ op: 'setFont', shape: slide, font: { size: 60 } }]);
    const pkg = saved(host);
    const sp = find(xmlPartOf(pkg, '/ppt/slides/slide1.xml')!.root, 'p:sp');
    expect(child(child(sp, 'p:txBody'), 'a:lstStyle')?.children ?? []).toEqual([]);
    expect(attr(find(sp, 'a:rPr'), 'sz')).toBe('6000');
    expect(lvl1(pkg, TITLE_ONLY)).toBeUndefined();
  });
});
