// The spacing and indent fields of `setParagraph` and `readParagraph` at the protocol level:
// `a:lnSpc`, `a:spcBef`, `a:spcAft` (CT_TextSpacing, ECMA-376 Part 1, 21.1.2.2.5, 21.1.2.2.10,
// 21.1.2.2.9) and `marL` and `indent` of `a:pPr` (CT_TextParagraphProperties, 21.1.2.2.7).
// The object model sends one field for each operation, so these checks of a whole write have
// no other test.

import { describe, expect, test } from 'vitest';
import { buildPptx, para, run, shape } from '../../../../fixtures/builder.ts';
import { resolveSlide } from '../../cascade/index.ts';
import { createFixedMeasurer, layoutSlide } from '../../layout/index.ts';
import {
  attr,
  child,
  elements,
  find,
  PptxDocumentStore,
  readPptx,
  xmlPartOf,
} from '../../store/index.ts';
import {
  createStoreAutomationHost,
  type AutomationHost,
  type AutomationOperation,
  type AutomationParagraphWrite,
} from '../index.ts';

const IN = 914_400;

function openStore(text = para(run('Hello'))): { host: AutomationHost; store: PptxDocumentStore } {
  const read = readPptx(
    buildPptx({
      slides: [
        {
          layout: 'blank',
          shapes: shape({ id: 2, x: IN, y: IN, cx: 6 * IN, cy: 4 * IN, text }),
        },
      ],
    })
  );
  if (!read.ok) throw new Error('fixture');
  const store = new PptxDocumentStore(read.pkg);
  return { host: createStoreAutomationHost(store), store };
}

const open = (text?: string): AutomationHost => openStore(text).host;

/** The `a:lnSpc/a:spcPct/@val` of each paragraph of the shape. */
const spcPcts = (store: PptxDocumentStore): (string | undefined)[] =>
  elements(find(xmlPartOf(store.package, '/ppt/slides/slide1.xml')!.root, 'p:txBody'))
    .filter((e) => e.local === 'p')
    .map((p) => attr(child(child(child(p, 'a:pPr'), 'a:lnSpc'), 'a:spcPct'), 'val'));

const headline = ['One', 'Two', 'Three'].map((t) => para(run(t, 'sz="5000"'))).join('');

const target: AutomationOperation[] = [
  { op: 'getSlide', key: { index: 0 } },
  { op: 'getShape', container: { result: 0 }, key: { id: '2' } },
];

const write = (host: AutomationHost, paragraph: AutomationParagraphWrite) =>
  host.execute({
    operations: [...target, { op: 'setParagraph', shape: { result: 1 }, paragraph }],
  });

const read = (host: AutomationHost) => {
  const response = host.execute({
    operations: [...target, { op: 'readParagraph', shape: { result: 1 } }],
  });
  if (!response.ok) throw new Error(JSON.stringify(response.results));
  return (response.results[2] as unknown as { value: { paragraph: Record<string, unknown> } }).value
    .paragraph;
};

describe('setParagraph spacing fields', () => {
  test('several fields in one write apply together, the rule before the value', () => {
    const host = open();
    expect(
      write(host, {
        lineSpacingRule: 'exactly',
        lineSpacing: 20,
        lineUnitBefore: 0.5,
        spaceAfter: 3,
        leftIndent: 10,
        firstLineIndent: -5,
      }).ok
    ).toBe(true);
    expect(read(host)).toMatchObject({
      lineSpacing: 20,
      lineSpacingRule: 'exactly',
      spaceBefore: null,
      lineUnitBefore: 0.5,
      spaceAfter: 3,
      lineUnitAfter: null,
      leftIndent: 10,
      firstLineIndent: -5,
    });
  });

  test('a percent string reads as its value, and a rule write keeps it', () => {
    // The percent string of ST_TextSpacingPercentOrPercentString (ECMA-376 Part 1, 20.1.10.77),
    // as in the example of 21.1.2.2.5.
    const host = open(
      para(
        run('Hello'),
        '<a:pPr><a:lnSpc><a:spcPct val="150%"/></a:lnSpc><a:spcBef><a:spcPct val="50%"/></a:spcBef></a:pPr>'
      )
    );
    expect(read(host)).toMatchObject({
      lineSpacing: 1.5,
      lineSpacingRule: 'multiple',
      lineUnitBefore: 0.5,
    });
    expect(write(host, { lineSpacingRule: 'exactly' }).ok).toBe(true);
    expect(read(host)).toMatchObject({ lineSpacing: 18, lineSpacingRule: 'exactly' });
  });

  test('a rule write keeps a line spacing of at least 0.01 points', () => {
    const host = open(para(run('Hello'), '<a:pPr><a:lnSpc><a:spcPct val="0"/></a:lnSpc></a:pPr>'));
    expect(read(host)).toMatchObject({ lineSpacing: 0, lineSpacingRule: 'multiple' });
    expect(write(host, { lineSpacingRule: 'exactly' }).ok).toBe(true);
    expect(read(host)).toMatchObject({ lineSpacing: 0.01, lineSpacingRule: 'exactly' });
  });

  for (const [label, paragraph, detail] of [
    ['points and lines before', { spaceBefore: 6, lineUnitBefore: 1 }, 'lineUnitBefore'],
    ['points and lines after', { spaceAfter: 6, lineUnitAfter: 1 }, 'lineUnitAfter'],
    ['an unknown rule', { lineSpacingRule: 'atLeast' }, 'lineSpacingRule'],
    ['a bad value next to a good one', { leftIndent: 10, lineSpacing: 0 }, 'lineSpacing'],
    ['points as a multiple', { lineSpacingRule: 'multiple', lineSpacing: 18 }, 'lineSpacing'],
    ['points on a paragraph that keeps a multiple', { lineSpacing: 18 }, 'lineSpacing'],
  ] as const)
    test(`refuses ${label} with invalid-argument and changes nothing`, () => {
      const host = open();
      const before = host.revision();
      const response = write(host, paragraph as AutomationParagraphWrite);
      expect(response.ok).toBe(false);
      expect(response.results[2]).toMatchObject({ error: { code: 'invalid-argument', detail } });
      expect(host.revision()).toBe(before);
      expect(read(host)).toMatchObject({ leftIndent: 0, spaceBefore: 0 });
    });
});

describe('line spacing as a multiple', () => {
  test('0.9 writes 90 % on every paragraph and reads 0.9', () => {
    const { host, store } = openStore(headline);
    expect(write(host, { lineSpacing: 0.9, lineSpacingRule: 'multiple' }).ok).toBe(true);
    expect(spcPcts(store)).toEqual(['90000', '90000', '90000']);
    expect(read(host)).toMatchObject({ lineSpacing: 0.9, lineSpacingRule: 'multiple' });
  });

  test('a value with no rule is lines on a multiple paragraph, points on an exact one', () => {
    const { host, store } = openStore(headline);
    expect(write(host, { lineSpacing: 1.5 }).ok).toBe(true);
    expect(spcPcts(store)).toEqual(['150000', '150000', '150000']);
    expect(write(host, { lineSpacingRule: 'exactly' }).ok).toBe(true);
    expect(read(host)).toMatchObject({ lineSpacing: 18, lineSpacingRule: 'exactly' });
    expect(write(host, { lineSpacing: 40 }).ok).toBe(true);
    expect(read(host)).toMatchObject({ lineSpacing: 40, lineSpacingRule: 'exactly' });
    expect(write(host, { lineSpacingRule: 'multiple', lineSpacing: 1 }).ok).toBe(true);
    expect(read(host)).toMatchObject({ lineSpacing: 1, lineSpacingRule: 'multiple' });
  });

  test('0.9 sets the lines 0.9 single lines apart', () => {
    const baselines = (lineSpacing: number): number[] => {
      const { host, store } = openStore(headline);
      expect(write(host, { lineSpacing, lineSpacingRule: 'multiple' }).ok).toBe(true);
      const item = layoutSlide(resolveSlide(store.package, 0)!, createFixedMeasurer()).items[0];
      if (item?.kind !== 'shape' || !item.text) throw new Error('no text');
      return item.text.lines.map((l) => l.baseline);
    };
    const single = baselines(1);
    const tight = baselines(0.9);
    expect(single).toHaveLength(3);
    const step = (b: number[], i: number) => b[i + 1]! - b[i]!;
    for (const i of [0, 1]) {
      expect(step(single, i)).toBeGreaterThan(50 * 12_700);
      // Baselines round to whole points.
      expect(Math.abs(step(tight, i) - 0.9 * step(single, i))).toBeLessThanOrEqual(12_700);
    }
  });
});
