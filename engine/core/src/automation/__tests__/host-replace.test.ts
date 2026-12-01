// `replaceText`: Replace All through the automation host, over the editor's find
// (`commands/find.ts`). The answer is the count; a refused argument names itself; no match
// changes nothing.

import { describe, expect, test } from 'vitest';
import { buildPptx, cell, para, run, shape, table } from '../../../../fixtures/builder.ts';
import { PptxDocumentStore, readPptx } from '../../store/index.ts';
import { findMatches } from '../commands/find.ts';
import { createStoreAutomationHost, type AutomationOperation } from '../index.ts';

const IN = 914_400;

function setup() {
  const read = readPptx(
    buildPptx({
      slides: [
        {
          layout: 'blank',
          shapes: shape({
            id: 2,
            name: 'Box',
            x: IN,
            y: IN,
            cx: 3 * IN,
            cy: IN,
            text: para(run('Acme', 'b="1"') + run(' and acme')),
          }),
          notes: 'Acme notes',
        },
      ],
    })
  );
  if (!read.ok) throw new Error('fixture');
  const store = new PptxDocumentStore(read.pkg);
  return { store, host: createStoreAutomationHost(store) };
}

const replace = (query: unknown, replacement: unknown, options?: unknown): AutomationOperation =>
  ({
    op: 'replaceText',
    query,
    replacement,
    ...(options === undefined ? {} : { options }),
  }) as AutomationOperation;

describe('findMatches', () => {
  test('a field never matches, also when the editor searches for U+FFFC', () => {
    const read = readPptx(
      buildPptx({
        slides: [
          {
            layout: 'blank',
            shapes: shape({
              id: 2,
              x: IN,
              y: IN,
              cx: 3 * IN,
              cy: IN,
              text: para(
                run('page ') +
                  '<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>1</a:t></a:fld>'
              ),
            }),
          },
        ],
      })
    );
    if (!read.ok) throw new Error('fixture');
    // The search text shows the field as U+FFFC: a query with it finds nothing.
    expect(findMatches(read.pkg, '\uFFFC')).toEqual([]);
    expect(findMatches(read.pkg, 'e \uFFFC')).toEqual([]);
    expect(findMatches(read.pkg, 'page 1')).toEqual([]);
    expect(findMatches(read.pkg, 'page ')).toHaveLength(1);
  });
});

describe('replaceText', () => {
  test('answers the count and writes every match in one commit', () => {
    const { host, store } = setup();
    const before = store.revision;
    const response = host.execute({ operations: [replace('acme', 'Globex')] });
    expect(response.ok).toBe(true);
    expect(response.results[0]).toEqual({ status: 'ok', value: { kind: 'number', value: 3 } });
    expect(store.revision).toBe(before + 1);
    expect(findMatches(store.package, 'Globex', { matchCase: true })).toHaveLength(3);
    expect(findMatches(store.package, 'acme')).toHaveLength(0);
  });

  test('a slide scope replaces on that slide and its notes only', () => {
    const read = readPptx(
      buildPptx({
        slides: [1, 2].map((n) => ({
          layout: 'blank',
          shapes: shape({ id: 2, x: IN, y: IN, cx: IN, cy: IN, text: para(run(`Acme ${n}`)) }),
          notes: `Acme note ${n}`,
        })),
      })
    );
    if (!read.ok) throw new Error('fixture');
    const store = new PptxDocumentStore(read.pkg);
    const host = createStoreAutomationHost(store);
    const response = host.execute({
      operations: [
        { op: 'getSlide', key: { index: 1 } },
        { ...replace('Acme', 'X'), slide: { result: 0 } } as AutomationOperation,
      ],
    });
    expect(response.results[1]).toEqual({ status: 'ok', value: { kind: 'number', value: 2 } });
    expect(findMatches(store.package, 'Acme').map((m) => [m.slide, m.where])).toEqual([
      [0, 'slide'],
      [0, 'notes'],
    ]);
    const bad = host.execute({
      operations: [
        { op: 'getPresentation' },
        { ...replace('Acme', 'X'), slide: { result: 0 } } as AutomationOperation,
      ],
    });
    const result = bad.results[1];
    expect(result?.status === 'error' && result.error.code).toBe('invalid-handle');
  });

  test('a shape scope replaces in that shape only, and a table scope in its cells', () => {
    const read = readPptx(
      buildPptx({
        slides: [1, 2].map(() => ({
          layout: 'blank',
          shapes:
            shape({ id: 2, x: IN, y: IN, cx: IN, cy: IN, text: para(run('Acme and Acme')) }) +
            shape({ id: 3, x: IN, y: 3 * IN, cx: IN, cy: IN, text: para(run('Acme')) }) +
            table({
              id: 4,
              x: 0,
              y: 0,
              cx: 2 * IN,
              cy: IN,
              columns: [IN, IN],
              tblPr: '<a:tblPr/>',
              rows: `<a:tr h="${IN}">${cell('Acme')}${cell('Acme Acme')}</a:tr>`,
            }),
        })),
      })
    );
    if (!read.ok) throw new Error('fixture');
    const store = new PptxDocumentStore(read.pkg);
    const host = createStoreAutomationHost(store);
    const scoped = (id: string, slide?: number): AutomationOperation[] => [
      { op: 'getSlide', key: { index: 1 } },
      { op: 'getShape', container: { result: 0 }, key: { id } },
      {
        ...replace('Acme', 'X'),
        shape: { result: 1 },
        ...(slide === undefined ? {} : { slide: { result: slide } }),
      } as AutomationOperation,
    ];
    const shapeRun = host.execute({ operations: scoped('2') });
    expect(shapeRun.results[2]).toEqual({ status: 'ok', value: { kind: 'number', value: 2 } });
    const tableRun = host.execute({ operations: scoped('4', 0) });
    expect(tableRun.results[2]).toEqual({ status: 'ok', value: { kind: 'number', value: 3 } });
    // Slide 1 keeps all six; slide 2 keeps only shape 3's.
    const left = findMatches(store.package, 'Acme').map((m) => m.slide);
    expect(left).toEqual([0, 0, 0, 0, 0, 0, 1]);
    const elsewhere = host.execute({
      operations: [
        { op: 'getSlide', key: { index: 0 } },
        { op: 'getSlide', key: { index: 1 } },
        { op: 'getShape', container: { result: 1 }, key: { id: '3' } },
        { ...replace('Acme', 'X'), shape: { result: 2 }, slide: { result: 0 } } as AutomationOperation,
      ],
    });
    const refused = elsewhere.results[3];
    expect(refused?.status === 'error' && [refused.error.code, refused.error.detail]).toEqual([
      'invalid-argument',
      'shape',
    ]);
  });

  test('passes matchCase and wholeWord to the search', () => {
    const { host } = setup();
    const response = host.execute({
      operations: [replace('acme', 'x', { matchCase: true, wholeWord: true })],
    });
    expect(response.results[0]).toEqual({ status: 'ok', value: { kind: 'number', value: 1 } });
  });

  test('no match answers 0 and changes nothing', () => {
    const { host, store } = setup();
    const before = store.package;
    const response = host.execute({ operations: [replace('Nowhere', 'x')] });
    expect(response.results[0]).toEqual({ status: 'ok', value: { kind: 'number', value: 0 } });
    expect(response.changed).toBe(false);
    expect(store.package).toBe(before);
  });

  test('refuses an argument it cannot honor, and names it', () => {
    const cases: [AutomationOperation, string][] = [
      [replace('', 'x'), 'query'],
      [replace('a\nb', 'x'), 'query'],
      [replace('a\rb', 'x'), 'query'],
      [replace('a'.repeat(1001), 'x'), 'query'],
      [replace('a\u0001', 'x'), 'query'],
      [replace('\uFFFC', 'x'), 'query'],
      [replace(7, 'x'), 'query'],
      [replace('a', 'x'.repeat(1001)), 'replacement'],
      [replace('a', 'x\u0001'), 'replacement'],
      [replace('a', null), 'replacement'],
      [replace('a', 'x', null), 'find-options'],
      [replace('a', 'x', { matchCase: 'yes' }), 'find-options'],
      [replace('a', 'x', { wholeWord: 1 }), 'find-options'],
      [replace('a', 'x', { matchWholeWord: true }), 'find-options'],
    ];
    for (const [op, detail] of cases) {
      const { host, store } = setup();
      const before = store.package;
      const response = host.execute({ operations: [op] });
      expect(response.ok).toBe(false);
      const result = response.results[0];
      expect(result?.status === 'error' && [result.error.code, result.error.detail]).toEqual([
        'invalid-argument',
        detail,
      ]);
      expect(store.package).toBe(before);
    }
  });
});
