// Replace All for the object model (`Presentation.replaceAll`, an SDK extension).
//
// The search and the replacement are the editor's own (`commands/find.ts`): every shape on each
// slide (also in groups), every drawn table cell, and the speaker notes, in slide order. The
// replacement goes into the `a:t` of the `a:r` (`CT_RegularTextRun`, ECMA-376 Part 1, 21.1.2.3.8
// and 21.1.2.3.11) that holds the first matched character, so it keeps that run's `a:rPr`
// (`CT_TextCharacterProperties`, Part 1, 21.1.2.3.9). A text field (`a:fld`, `CT_TextField`,
// Part 1, 21.1.2.2.4) holds generated text: it stays atomic, and a match never covers it.

import type { FindOptions } from '../contracts/neutral.ts';
import { elements, isValidXmlText, NS, type Element } from '../store/index.ts';
import { refitAll } from './commands/autofit.ts';
import { findMatches, MAX_FIND_TEXT, replaceMatches } from './commands/find.ts';
import type { AutomationRef, AutomationValue } from './protocol.ts';
import type { TextPlanContext } from './plan-text.ts';
import {
  AutomationFailure,
  badArgument,
  edit,
  shapeAt,
  slideOf,
  targetOf,
} from './targets.ts';

/**
 * The text a `shape` scope reaches: the shape's part, and the node ids of it and of the shapes
 * inside it (a group's). Find reads slide text only, so a shape of a layout or a master is
 * refused, as is a shape that is not on the `slide` also given.
 */
function shapeScope(
  ctx: TextPlanContext,
  shape: AutomationRef,
  slide: number | undefined
): { part: string; ids: Set<string> } {
  const at = shapeAt(ctx, shape);
  if (at.owner.kind !== 'slide')
    throw new AutomationFailure(
      'unsupported-content',
      'replaceText reaches the text of slides only',
      'shape'
    );
  if (slide !== undefined && slideOf(ctx.batch.pkg, at.owner.sldId).index !== slide)
    throw new AutomationFailure('invalid-argument', 'the shape is not on that slide', 'shape');
  const ids = new Set<string>();
  const stack: Element[] = [at.el];
  for (let el = stack.pop(); el; el = stack.pop()) {
    ids.add(el.id);
    // A group's shapes, also in `mc:AlternateContent` branches; a shape holds no shapes.
    if (el.kind === 'grpSp' || el.ns === NS.mc)
      for (const c of elements(el)) stack.push(c);
  }
  return { part: at.part, ids };
}

/**
 * Find and replace text across the presentation, on one slide (its shapes, table cells, and
 * notes), or in one shape (its text, its table cells, a group's shapes). Answers the number of
 * replaced matches.
 */
export function replaceText(
  ctx: TextPlanContext,
  query: string,
  replacement: string,
  options: FindOptions | undefined,
  slide?: AutomationRef,
  shape?: AutomationRef
): AutomationValue {
  // A match stays inside one paragraph, so a query with a paragraph break never matches. The
  // object model writes a line break as `\v`; the find text model reads it as `\n`.
  // U+FFFC stands in for a field in the search text: a query with it could match one.
  if (
    typeof query !== 'string' ||
    !query ||
    query.length > MAX_FIND_TEXT ||
    /[\r\n\uFFFC]/.test(query)
  )
    badArgument('query');
  if (!isValidXmlText(query.replace(/\v/g, ' '))) badArgument('query');
  if (typeof replacement !== 'string' || replacement.length > MAX_FIND_TEXT)
    badArgument('replacement');
  if (!isValidXmlText(replacement.replace(/\v/g, ' '))) badArgument('replacement');
  if (options !== undefined && (typeof options !== 'object' || options === null))
    badArgument('find-options');
  // An option name the search does not know is refused, not dropped: a search that ignored
  // it would replace matches the caller did not ask for.
  for (const [name, value] of Object.entries(options ?? {}))
    if (
      (name !== 'matchCase' && name !== 'wholeWord') ||
      (value !== undefined && typeof value !== 'boolean')
    )
      badArgument('find-options');
  const only =
    slide === undefined
      ? undefined
      : slideOf(ctx.batch.pkg, targetOf(ctx, slide, 'slide').sldId).index;
  const within = shape === undefined ? undefined : shapeScope(ctx, shape, only);
  const find: FindOptions = { matchCase: options?.matchCase, wholeWord: options?.wholeWord };
  const matches = findMatches(ctx.batch.pkg, query.replace(/\v/g, '\n'), find).filter(
    (m) =>
      (only === undefined || m.slide === only) &&
      (within === undefined ||
        (m.where === 'slide' && m.part === within.part && within.ids.has(m.nodeId)))
  );
  if (!matches.length) return { kind: 'number', value: 0 };
  edit(() => replaceMatches(ctx.batch, matches, replacement));
  // Autofit text re-fits and a table frame takes its laid-out size, as after the editor's
  // Replace All (`editor/commands.ts`), from one resolution of each slide. Notes have no autofit.
  const measurer = ctx.measurer;
  if (measurer) {
    const bySlide = new Map<number, { part: string; ids: Set<string> }>();
    for (const m of matches) {
      if (m.where !== 'slide') continue;
      const kind = ctx.batch.element(m.part, m.nodeId).kind;
      if (kind !== 'sp' && kind !== 'graphicFrame') continue;
      const entry = bySlide.get(m.slide) ?? { part: m.part, ids: new Set<string>() };
      entry.ids.add(m.nodeId);
      bySlide.set(m.slide, entry);
    }
    for (const [slide, { part, ids }] of bySlide)
      edit(() => refitAll(ctx.batch, slide, part, ids, measurer));
  }
  return { kind: 'number', value: matches.length };
}
