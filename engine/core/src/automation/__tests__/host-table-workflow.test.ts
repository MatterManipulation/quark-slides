// The common table work an agent does, end to end through the host: a new table in a box, its
// size, cell text, fill, font, and borders, its style options, rows, and the refusals that name
// the field that is wrong.

import { describe, expect, test } from 'vitest';
import { buildPptx } from '../../../../fixtures/builder.ts';
import { readPptx, xmlPartOf } from '../../store/index.ts';
import {
  createServerAutomationHost,
  type AutomationError,
  type AutomationHandle,
  type AutomationHost,
  type AutomationOperation,
  type AutomationValue,
} from '../index.ts';

function open(bytes = buildPptx({ slides: [{ layout: 'blank', shapes: '' }] })): AutomationHost {
  const opened = createServerAutomationHost(bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  return opened.host;
}

function ok(host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(JSON.stringify(response.results));
  return response.results.map((r) => (r.status === 'ok' ? r.value : { kind: 'null' as const }));
}

function refusal(host: AutomationHost, operation: unknown): AutomationError | undefined {
  const response = host.execute({ operations: [operation as AutomationOperation] });
  expect(response.ok).toBe(false);
  const failed = response.results.find((r) => r.status === 'error');
  return failed?.status === 'error' ? failed.error : undefined;
}

function handle(value: AutomationValue | undefined): AutomationHandle {
  if (value?.kind !== 'handle') throw new Error(`not a handle: ${JSON.stringify(value)}`);
  return value.handle;
}

const values = [
  ['Name', 'Q1', 'Q2'],
  ['North', '10', '12'],
  ['South', '8', '9'],
];

/** A 3 by 3 table added in `box`, with values. */
function added(box: Record<string, number>): { host: AutomationHost; t: AutomationHandle } {
  const host = open();
  const [, t] = ok(host, [
    { op: 'getSlide', key: { index: 0 } },
    {
      op: 'addShape',
      container: { result: 0 },
      shape: { kind: 'table', rows: 3, columns: 3, values },
      box,
    },
  ]);
  return { host, t: handle(t) };
}

describe('automation host: the common table work', () => {
  test('a new table takes its box: columns split the width, rows the height as a minimum', () => {
    const { host, t } = added({ left: 48, top: 100, width: 864, height: 150 });
    const [shape, table] = ok(host, [
      { op: 'readShape', shape: t },
      { op: 'readTable', shape: t },
    ]);
    expect(shape).toMatchObject({ shape: { left: 48, top: 100, width: 864 } });
    if (table.kind !== 'table') throw new Error('not a table');
    expect(table.table.columnWidths).toEqual([288, 288, 288]);
    for (const h of table.table.rowHeights) expect(h).toBeGreaterThanOrEqual(50);
    expect(table.table.values).toEqual(values);
  });

  test('a box with only a position keeps the default size', () => {
    const { host, t } = added({ left: 48, top: 100 });
    const [shape, table] = ok(host, [
      { op: 'readShape', shape: t },
      { op: 'readTable', shape: t },
    ]);
    expect(shape).toMatchObject({ shape: { left: 48, top: 100 } });
    if (table.kind !== 'table') throw new Error('not a table');
    // Two thirds of the 960 pt slide.
    const width = table.table.columnWidths.reduce((a, b) => a + b, 0);
    expect(Math.abs(width - 640)).toBeLessThan(0.1);
  });

  test('a new table is plain: no style, no header or banded rows, no grid lines', () => {
    const { host, t } = added({ left: 48, top: 100, width: 864, height: 150 });
    const [table, format, fill] = ok(host, [
      { op: 'readTable', shape: t },
      { op: 'readTableCellFormat', shape: t, cell: { row: 0, column: 0 } },
      { op: 'readFill', shape: t, cell: { row: 0, column: 0 } },
    ]);
    expect(table).toMatchObject({
      table: { style: { styleId: null, firstRow: false, bandedRows: false } },
    });
    for (const side of ['left', 'right', 'top', 'bottom'] as const)
      expect(format).toMatchObject({
        format: { borders: { [side]: { visible: false } } },
      });
    expect(fill).toMatchObject({ fill: { type: 'noFill' } });
    // No `a:tableStyleId` in the file: every reader draws the cells' own lines alike.
    const saved = host.save();
    if (!saved.ok) throw new Error(saved.error.code);
    const read = readPptx(saved.bytes);
    if (!read.ok) throw new Error('the deck does not read');
    const xml = JSON.stringify(xmlPartOf(read.pkg, '/ppt/slides/slide1.xml')!.root);
    expect(xml).not.toContain('tableStyleId');
  });

  test('column width, cell text, fill, font, border, style options, rows, and a read', () => {
    const { host, t } = added({ left: 48, top: 100, width: 864, height: 150 });
    const cell = { row: 0, column: 1 };
    ok(host, [
      { op: 'setTableSize', shape: t, target: 'column', index: 0, size: 200 },
      { op: 'setTableCell', shape: t, row: 0, column: 1, text: 'First quarter' },
      { op: 'setFill', shape: t, cell, fill: { kind: 'solid', color: '#1F4E79' } },
      { op: 'setFont', shape: t, cell, font: { color: '#FFFFFF', bold: true, size: 14 } },
      {
        op: 'setTableCellBorder',
        shape: t,
        cell,
        side: 'bottom',
        line: { color: '#C00000', weight: 2 },
      },
      { op: 'setTableStyle', shape: t, style: { firstRow: false, bandedRows: false } },
      { op: 'insertTableRows', shape: t, index: 1, count: 1 },
    ]);
    const [grown] = ok(host, [{ op: 'readTable', shape: t }]);
    expect(grown).toMatchObject({ table: { rowCount: 4 } });
    ok(host, [{ op: 'deleteTableRows', shape: t, index: 1, count: 1 }]);
    const [table, fill, font, format] = ok(host, [
      { op: 'readTable', shape: t },
      { op: 'readFill', shape: t, cell },
      { op: 'readFont', shape: t, cell },
      { op: 'readTableCellFormat', shape: t, cell },
    ]);
    expect(table).toMatchObject({
      table: {
        rowCount: 3,
        columnCount: 3,
        values: [['Name', 'First quarter', 'Q2'], values[1], values[2]],
        style: { firstRow: false, bandedRows: false },
      },
    });
    if (table.kind !== 'table') throw new Error('not a table');
    expect(table.table.columnWidths[0]).toBe(200);
    expect(fill).toMatchObject({ fill: { type: 'solid', foregroundColor: '#1F4E79' } });
    expect(font).toMatchObject({ font: { color: '#FFFFFF', bold: true, size: 14 } });
    expect(format).toMatchObject({
      format: { borders: { bottom: { visible: true, weight: 2, color: '#C00000' } } },
    });
  });

  test('a refused table operation names its own field that is wrong', () => {
    const { host, t } = added({ left: 48, top: 100, width: 864, height: 150 });
    const detail = (operation: Record<string, unknown>): string | undefined =>
      refusal(host, { shape: t, ...operation })?.detail;
    expect(detail({ op: 'setTableSize', index: 0, width: 200 })).toBe('target');
    expect(detail({ op: 'setTableSize', columnWidths: [100], rowHeights: [20] })).toBe('target');
    expect(detail({ op: 'setTableSize', target: 'column', size: 100 })).toBe('index');
    expect(detail({ op: 'setTableSize', target: 'column', index: 0, width: 100 })).toBe('size');
    expect(detail({ op: 'resizeTableCell', row: 0, column: 0, width: 100 })).toBe('rowCount');
    expect(
      detail({ op: 'mergeTableCells', row: 0, column: 0, rowCount: 1, columnCount: 1.5 })
    ).toBe('columnCount');
    expect(detail({ op: 'clearTable', text: true })).toBe('format');
    const [slide] = ok(host, [{ op: 'getSlide', key: { index: 0 } }]);
    const add = (shape: Record<string, unknown>, box?: Record<string, unknown>) =>
      refusal(host, { op: 'addShape', container: handle(slide), shape, box })?.detail;
    expect(add({ kind: 'table', rows: 2, columns: 1.5 })).toBe('columns');
    expect(add({ kind: 'table', rows: 2, columns: 2 }, { width: -1 })).toBe('width');
  });
});
