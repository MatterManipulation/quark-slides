// Table format through automation: the borders and margins of a cell (`a:tcPr`, ECMA-376
// Part 1, 21.1.3.17) and the style options and style of a table (`a:tblPr`, 21.1.3.15). The
// writes are the editor's own (`commands/table-format.ts`), so an outside edge also changes the
// cell across it, as the editor's Borders menu does.

import { child, intAttr } from '../store/index.ts';
import type { TableStyleOption } from '../contracts/neutral.ts';
import { DEFAULT_TABLE_STYLE_ID, tableStyleList } from '../cascade/table-styles.ts';
import {
  clearTableStyle,
  setCellEdge,
  setCellFillXml,
  setCellMargins,
  setCellRangeBorders,
  setStyleOptions,
  setTableStyle as setStyleId,
  type CellLine,
  type RangeBorderScope,
} from './commands/table-format.ts';
import { anchorsIn, blockOf, type CellRange } from './commands/table-model.ts';
import type {
  AutomationCellAddress,
  AutomationCellBorderSide,
  AutomationCellMarginsWrite,
  AutomationCellRange,
  AutomationLineWrite,
  AutomationTableLookWrite,
  AutomationTableStyleWrite,
} from './operations.ts';
import type {
  AutomationLineRead,
  AutomationRef,
  AutomationTableCellFormatRead,
  AutomationValue,
} from './protocol.ts';
import { lineElementRead, lineRead, resolvedShape } from './plan-reads.ts';
import { COMPOUNDS, DASHES } from './plan-shapes.ts';
import { cellBlock, cellRangeOf, refit, tableAt } from './plan-tables.ts';
import { colorSpec, setFont, type TextPlanContext } from './plan-text.ts';
import { AutomationFailure, badArgument, edit, numberIn, toEmu, toPoints } from './targets.ts';

/** Single-edge sides of `a:tcPr`, and the resolved border each reads from. */
const SINGLE_SIDES: Readonly<
  Record<
    'left' | 'right' | 'top' | 'bottom' | 'diagonalDown' | 'diagonalUp',
    { readonly line: CellLine; readonly resolved: string }
  >
> = Object.freeze({
  __proto__: null,
  left: { line: 'lnL', resolved: 'left' },
  right: { line: 'lnR', resolved: 'right' },
  top: { line: 'lnT', resolved: 'top' },
  bottom: { line: 'lnB', resolved: 'bottom' },
  diagonalDown: { line: 'lnTlToBr', resolved: 'tlToBr' },
  diagonalUp: { line: 'lnBlToTr', resolved: 'blToTr' },
} as Record<
  'left' | 'right' | 'top' | 'bottom' | 'diagonalDown' | 'diagonalUp',
  { line: CellLine; resolved: string }
>);

const BORDER_SCOPES: ReadonlySet<string> = new Set<RangeBorderScope>([
  'left',
  'right',
  'top',
  'bottom',
  'all',
  'outside',
  'inside',
  'insideHorizontal',
  'insideVertical',
  'diagonalDown',
  'diagonalUp',
]);

/** CT_TableCellProperties margin defaults (ECMA-376 Part 1, 21.1.3.17), EMU. */
const MARGINS = [
  ['left', 'marL', 91_440],
  ['right', 'marR', 91_440],
  ['top', 'marT', 45_720],
  ['bottom', 'marB', 45_720],
] as const;

/** The widest line a write accepts, in points (`ST_LineWidth`, 20 116 800 EMU). */
const MAX_WEIGHT = 1584;

function scopeOf(side: unknown): RangeBorderScope {
  if (typeof side !== 'string' || !BORDER_SCOPES.has(side)) badArgument('side');
  return side as RangeBorderScope;
}

export function readTableCellFormat(
  ctx: TextPlanContext,
  ref: AutomationRef,
  cell: AutomationCellAddress
): AutomationValue {
  const { at, m } = tableAt(ctx, ref, true);
  const block = cellBlock(m, cell);
  const tc = m.tcs[block.r0]![block.c0]!;
  const tcPr = child(tc, 'a:tcPr');
  const resolved = resolvedShape(ctx, at);
  const hit =
    resolved?.kind === 'graphicFrame'
      ? resolved.table?.cells.find((c) => c.nodeId === tc.id)
      : undefined;
  const border = (
    side: 'left' | 'right' | 'top' | 'bottom' | 'diagonalDown' | 'diagonalUp'
  ): AutomationLineRead => {
    const { line, resolved: edge } = SINGLE_SIDES[side];
    if (hit) return lineRead(hit.borders[edge as keyof typeof hit.borders]);
    return lineElementRead(child(tcPr, `a:${line}`));
  };
  const margin = (name: string, fallback: number): number =>
    toPoints(intAttr(tcPr, name) ?? fallback);
  const format: AutomationTableCellFormatRead = {
    borders: {
      left: border('left'),
      right: border('right'),
      top: border('top'),
      bottom: border('bottom'),
      diagonalDown: border('diagonalDown'),
      diagonalUp: border('diagonalUp'),
    },
    margins: {
      left: margin('marL', MARGINS[0][2]),
      right: margin('marR', MARGINS[1][2]),
      top: margin('marT', MARGINS[2][2]),
      bottom: margin('marB', MARGINS[3][2]),
    },
  };
  return { kind: 'tableCellFormat', format };
}

const spanLabel = (singular: string, plural: string, from: number, to: number): string =>
  from === to ? `${singular} ${from}` : `${plural} ${from}-${to}`;

function describeTouchedEdge(
  range: { readonly r0: number; readonly r1: number; readonly c0: number; readonly c1: number },
  scope: RangeBorderScope,
  sharedSides: readonly ('left' | 'right' | 'top' | 'bottom')[]
): string {
  const rows = spanLabel('row', 'rows', range.r0, range.r1);
  const cols = spanLabel('col', 'cols', range.c0, range.c1);
  const shared = new Set(sharedSides);
  switch (scope) {
    case 'top':
      return shared.has('top')
        ? `row ${range.r0} top / row ${range.r0 - 1} bottom (${cols})`
        : `row ${range.r0} top (${cols})`;
    case 'bottom':
      return shared.has('bottom')
        ? `row ${range.r1} bottom / row ${range.r1 + 1} top (${cols})`
        : `row ${range.r1} bottom (${cols})`;
    case 'left':
      return shared.has('left')
        ? `col ${range.c0} left / col ${range.c0 - 1} right (${rows})`
        : `col ${range.c0} left (${rows})`;
    case 'right':
      return shared.has('right')
        ? `col ${range.c1} right / col ${range.c1 + 1} left (${rows})`
        : `col ${range.c1} right (${rows})`;
    case 'diagonalDown':
    case 'diagonalUp':
      return `${rows}, ${cols} ${scope}`;
    default: {
      const notes: string[] = [];
      if (shared.has('top')) notes.push(`row ${range.r0 - 1} bottom`);
      if (shared.has('bottom')) notes.push(`row ${range.r1 + 1} top`);
      if (shared.has('left')) notes.push(`col ${range.c0 - 1} right`);
      if (shared.has('right')) notes.push(`col ${range.c1 + 1} left`);
      return `${rows}, ${cols} (${scope}${notes.length ? `; shared with ${notes.join(', ')}` : ''})`;
    }
  }
}

/**
 * Set borders of a cell or cell range. For a single side, omitted fields keep the line the
 * top-left cell of the range currently shows; a cell with no line starts from a black solid line
 * of 1 point. Any color, weight, dash, or transparency makes the line visible. Neighboring cells
 * share one edge, and the answer names the exact edge(s) touched (including any shared neighbor).
 */
export function setTableCellBorder(
  ctx: TextPlanContext,
  ref: AutomationRef,
  cell: AutomationCellRange,
  side: AutomationCellBorderSide,
  line: AutomationLineWrite
): AutomationValue {
  const scope = scopeOf(side);
  if (typeof line !== 'object' || line === null) badArgument('line');
  const { m } = tableAt(ctx, ref);
  const range = cellRangeOf(m, cell);
  const single = Object.prototype.hasOwnProperty.call(SINGLE_SIDES, scope)
    ? (scope as keyof typeof SINGLE_SIDES)
    : undefined;
  const before = single
    ? readTableCellFormat(ctx, ref, { row: range.r0, column: range.c0 })
    : undefined;
  const current =
    single && before?.kind === 'tableCellFormat' ? before.format.borders[single] : null;
  const styled =
    line.color !== undefined ||
    line.weight !== undefined ||
    line.dashStyle !== undefined ||
    line.transparency !== undefined ||
    line.style !== undefined;
  if (line.visible !== undefined && typeof line.visible !== 'boolean') badArgument('visible');
  const visible = line.visible ?? (styled ? true : (current?.visible ?? false));
  // A value the write names is checked; a value kept from the file that is out of range or
  // unknown falls back to the default, so a write never fails on what it did not set.
  const kept = <T>(value: T | null | undefined, ok: (v: T) => boolean, fallback: T): T =>
    value !== null && value !== undefined && ok(value) ? value : fallback;
  const weight =
    line.weight !== undefined
      ? numberIn(line.weight, 'weight', 0, MAX_WEIGHT)
      : kept(current?.weight, (w) => w >= 0 && w <= MAX_WEIGHT, 1);
  if (line.dashStyle !== undefined && !DASHES.has(line.dashStyle)) badArgument('dashStyle');
  const dash = line.dashStyle ?? kept(current?.dashStyle, (d) => DASHES.has(d), 'solid');
  if (line.style !== undefined && !COMPOUNDS.has(line.style)) badArgument('style');
  const compound = line.style ?? kept(current?.style, (c) => COMPOUNDS.has(c), 'sng');
  const transparency = numberIn(
    line.transparency ?? current?.transparency ?? 0,
    'transparency',
    0,
    1
  );
  // Check the color now: an invisible line still keeps no color, but a bad one is refused.
  const color = colorSpec(line.color ?? current?.color ?? '#000000', 'color', transparency);
  const fill = visible ? `<a:solidFill>${color}</a:solidFill>` : '<a:noFill/>';
  // CT_LineProperties children in schema order: fill, dash, join, head and tail ends.
  const xml = (el: CellLine): string =>
    `<a:${el} w="${toEmu(weight)}" cap="flat" cmpd="${compound}" algn="ctr">${fill}` +
    `<a:prstDash val="${dash}"/><a:round/><a:headEnd type="none" w="med" len="med"/>` +
    `<a:tailEnd type="none" w="med" len="med"/></a:${el}>`;
  const { sharedSides } = edit(() => setCellRangeBorders(ctx.batch, m, range, scope, xml));
  return { kind: 'text', text: describeTouchedEdge(range, scope, sharedSides) };
}

/** Set the margins of a cell or cell range, in points. Null removes a margin, back to its default. */
export function setTableCellMargins(
  ctx: TextPlanContext,
  ref: AutomationRef,
  cell: AutomationCellRange,
  margins: AutomationCellMarginsWrite
): AutomationValue {
  if (typeof margins !== 'object' || margins === null) badArgument('margins');
  const { at, m } = tableAt(ctx, ref);
  const range = cellRangeOf(m, cell);
  const emu: { -readonly [K in keyof AutomationCellMarginsWrite]: number | null } = {};
  for (const [key] of MARGINS) {
    const value = margins[key];
    if (value === undefined) continue;
    emu[key] = value === null ? null : toEmu(numberIn(value, key, 0, 4032));
  }
  if (Object.keys(emu).length === 0) return { kind: 'applied' };
  edit(() => setCellMargins(ctx.batch, m, range, emu));
  refit(ctx, at);
  return { kind: 'applied' };
}

/** The `a:tblPr` flag of each style option a write names. */
const OPTIONS: readonly (readonly [keyof AutomationTableStyleWrite, TableStyleOption])[] = [
  ['firstRow', 'firstRow'],
  ['lastRow', 'lastRow'],
  ['firstColumn', 'firstCol'],
  ['lastColumn', 'lastCol'],
  ['bandedRows', 'bandRow'],
  ['bandedColumns', 'bandCol'],
];

/** The name of the built-in default style (`cascade/table-styles.ts`). */
const DEFAULT_STYLE_NAME = 'Medium Style 2 - Accent 1';

/** The id of the style named `name`: the presentation's own, or the built-in default. */
function styleIdOf(ctx: TextPlanContext, name: string): string {
  const own = tableStyleList(ctx.batch.pkg).find((s) => !s.builtIn && s.name === name);
  if (own) return own.id;
  if (name === DEFAULT_STYLE_NAME) return DEFAULT_TABLE_STYLE_ID;
  throw new AutomationFailure(
    'unsupported-content',
    'the presentation does not define that table style',
    'table-style-undefined'
  );
}

/**
 * Set style options (`a:tblPr` flags) and the style a table uses. A style is found by its
 * `styleName` in `ppt/tableStyles.xml`; the file format holds no other definition of a style,
 * so only the built-in default can be used without one.
 */
export function setTableStyle(
  ctx: TextPlanContext,
  ref: AutomationRef,
  style: AutomationTableStyleWrite
): AutomationValue {
  if (typeof style !== 'object' || style === null) badArgument('style');
  const { at, m } = tableAt(ctx, ref);
  const options: Partial<Record<TableStyleOption, boolean>> = {};
  for (const [key, flag] of OPTIONS) {
    const value = style[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') badArgument(key);
    options[flag] = value;
  }
  const name = style.styleName;
  if (name !== undefined && name !== null && typeof name !== 'string') badArgument('styleName');
  const id = typeof name === 'string' ? styleIdOf(ctx, name) : undefined;
  edit(() => {
    setStyleOptions(ctx.batch, m, options);
    if (name === null) clearTableStyle(ctx.batch, m);
    else if (id !== undefined) setStyleId(ctx.batch, m, id);
  });
  refit(ctx, at);
  return { kind: 'applied' };
}

export const RULE_MODES = new Set(['none', 'horizontal', 'all']);
/** The fields of a `styleTable` that set only its rules. */
const RULE_FIELDS: ReadonlySet<string> = new Set(['rules', 'ruleColor', 'ruleWidth']);

/**
 * Style a whole table in one step: header, body, and alternating banded-row fills and text
 * colours, plus grid rules (`none`, `horizontal`, or `all`) with one colour and width. Removes
 * any conflicting table style id so every reader draws the explicit cells alike; asked only for
 * rules (their mode, colour or width), it keeps the style and overrides its rules alone.
 */
export function styleTable(
  ctx: TextPlanContext,
  ref: AutomationRef,
  style: AutomationTableLookWrite
): AutomationValue {
  if (typeof style !== 'object' || style === null) badArgument('style');
  const fillXmlOf = (value: string | null | undefined, key: string): string | undefined => {
    if (value === undefined) return undefined;
    if (value === null) return '<a:noFill/>';
    return `<a:solidFill>${colorSpec(value, key)}</a:solidFill>`;
  };
  const headerFillXml = fillXmlOf(style.headerFill, 'headerFill');
  const bodyFillXml = fillXmlOf(style.bodyFill, 'bodyFill');
  const bandedFillXml = fillXmlOf(style.bandedFill, 'bandedFill');
  if (style.headerColor !== undefined) colorSpec(style.headerColor, 'headerColor');
  if (style.bodyColor !== undefined) colorSpec(style.bodyColor, 'bodyColor');
  if (style.bandedColor !== undefined) colorSpec(style.bandedColor, 'bandedColor');
  if (style.headerBold !== undefined && typeof style.headerBold !== 'boolean')
    badArgument('headerBold');
  if (style.rules !== undefined && !RULE_MODES.has(style.rules)) badArgument('rules');
  const ruleWeight =
    style.ruleWidth !== undefined ? numberIn(style.ruleWidth, 'ruleWidth', 0, MAX_WEIGHT) : 0.75;
  const ruleClr = colorSpec(style.ruleColor ?? '#CCCCCC', 'ruleColor');

  const { at, m } = tableAt(ctx, ref);
  const allRange = { r0: 0, r1: m.nR - 1, c0: 0, c1: m.nC - 1 };

  const restyleExisting =
    style.rules === undefined &&
    (style.ruleColor !== undefined || style.ruleWidth !== undefined);
  const existingRules: {
    readonly block: CellRange;
    readonly line: CellLine;
    readonly current: AutomationLineRead;
  }[] = [];
  if (restyleExisting) {
    const resolved = resolvedShape(ctx, at);
    const resolvedCells =
      resolved?.kind === 'graphicFrame' ? resolved.table?.cells : undefined;
    for (const anchor of anchorsIn(m, allRange)) {
      const block = blockOf(m, anchor);
      const tc = m.tcs[block.r0]![block.c0]!;
      const tcPr = child(tc, 'a:tcPr');
      const hit = resolvedCells?.find((c) => c.nodeId === tc.id);
      for (const side of Object.keys(SINGLE_SIDES) as (keyof typeof SINGLE_SIDES)[]) {
        const { line, resolved: edge } = SINGLE_SIDES[side];
        const current = hit
          ? lineRead(hit.borders[edge as keyof typeof hit.borders])
          : lineElementRead(child(tcPr, `a:${line}`));
        if (current.visible) existingRules.push({ block, line, current });
      }
    }
    if (existingRules.length === 0) {
      throw new AutomationFailure(
        'invalid-argument',
        'table has no existing rules; pass rules ("horizontal" or "all") to add them',
        'rules'
      );
    }
  }

  const rulesOnly =
    (restyleExisting || style.rules !== undefined) &&
    Object.entries(style).every(([key, value]) => value === undefined || RULE_FIELDS.has(key));
  edit(() => {
    if (!rulesOnly) clearTableStyle(ctx.batch, m);
    // Row fills
    for (let r = 0; r < m.nR; r += 1) {
      const xml =
        r === 0
          ? (headerFillXml ?? bodyFillXml)
          : (r - 1) % 2 === 1
            ? (bandedFillXml ?? bodyFillXml)
            : bodyFillXml;
      if (xml !== undefined)
        setCellFillXml(ctx.batch, m, { r0: r, r1: r, c0: 0, c1: m.nC - 1 }, xml);
    }
    // Grid rules
    if (style.rules !== undefined) {
      const hiddenXml = (el: CellLine): string =>
        `<a:${el} w="12700" cap="flat" cmpd="sng" algn="ctr"><a:noFill/>` +
        '<a:prstDash val="solid"/><a:round/><a:headEnd type="none" w="med" len="med"/>' +
        `<a:tailEnd type="none" w="med" len="med"/></a:${el}>`;
      const visibleXml = (el: CellLine): string =>
        `<a:${el} w="${toEmu(ruleWeight)}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill>${ruleClr}</a:solidFill>` +
        '<a:prstDash val="solid"/><a:round/><a:headEnd type="none" w="med" len="med"/>' +
        `<a:tailEnd type="none" w="med" len="med"/></a:${el}>`;
      const xml =
        style.rules === 'none'
          ? hiddenXml
          : style.rules === 'all'
            ? visibleXml
            : (el: CellLine) => (el === 'lnT' || el === 'lnB' ? visibleXml(el) : hiddenXml(el));
      setCellRangeBorders(ctx.batch, m, allRange, 'all', xml);
    } else if (restyleExisting) {
      const kept = <T>(value: T | null | undefined, ok: (v: T) => boolean, fallback: T): T =>
        value !== null && value !== undefined && ok(value) ? value : fallback;
      for (const { block, line, current } of existingRules) {
        const weight =
          style.ruleWidth !== undefined
            ? ruleWeight
            : kept(current.weight, (w) => w >= 0 && w <= MAX_WEIGHT, 0.75);
        const color =
          style.ruleColor !== undefined
            ? ruleClr
            : colorSpec(current.color ?? '#CCCCCC', 'ruleColor', current.transparency ?? 0);
        const dash = kept(current.dashStyle, (d) => DASHES.has(d), 'solid');
        const compound = kept(current.style, (c) => COMPOUNDS.has(c), 'sng');
        setCellEdge(
          ctx.batch,
          m,
          block,
          line,
          (el) =>
            `<a:${el} w="${toEmu(weight)}" cap="flat" cmpd="${compound}" algn="ctr"><a:solidFill>${color}</a:solidFill>` +
            `<a:prstDash val="${dash}"/><a:round/><a:headEnd type="none" w="med" len="med"/>` +
            `<a:tailEnd type="none" w="med" len="med"/></a:${el}>`
        );
      }
    }
  });

  // Text colours and header bold (uses setFont over each row range).
  const row0Color = style.headerColor ?? style.bodyColor;
  if (row0Color !== undefined || style.headerBold !== undefined) {
    setFont(
      ctx,
      ref,
      undefined,
      {
        ...(row0Color !== undefined ? { color: row0Color } : {}),
        ...(style.headerBold !== undefined ? { bold: style.headerBold } : {}),
      },
      { row: 0 }
    );
  }
  for (let r = 1; r < m.nR; r += 1) {
    const color = (r - 1) % 2 === 1 ? (style.bandedColor ?? style.bodyColor) : style.bodyColor;
    if (color !== undefined) setFont(ctx, ref, undefined, { color }, { row: r });
  }
  refit(ctx, at);
  return { kind: 'applied' };
}
