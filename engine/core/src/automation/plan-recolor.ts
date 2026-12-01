// Replace one color across the deck: every `a:srgbClr` (CT_SRgbColor, ECMA-376 Part 1,
// 20.1.2.3.32) of one value takes another, in text, fills, lines, effects, table cells, and
// backgrounds alike. The parts are the slides, the slide masters and their layouts, and the color
// scheme of the masters' themes (CT_ColorScheme, 20.1.6.2). A color modifier inside (`a:lumMod`,
// `a:alpha`) stays. Pictures keep their pixels; charts and diagrams are parts of their own.

import {
  attr,
  elements,
  NS,
  path,
  presentationInfo,
  REL,
  relationshipsOf,
  xmlPartOf,
  type Element,
} from '../store/index.ts';
import type { AutomationRef, AutomationValue } from './protocol.ts';
import { badArgument, edit, slideOf, targetOf, type PlanContext } from './targets.ts';

const HEX = /^#[0-9a-f]{6}$/i;

/** `#RRGGBB` in any case, as the `val` a file writes (`RRGGBB`), or `invalid-argument`. */
function hexArg(value: unknown, name: string): string {
  if (typeof value !== 'string' || !HEX.test(value)) badArgument(name);
  return value.slice(1).toUpperCase();
}

/** The parts a deck-wide replace reaches, in deck order: slides, masters, layouts, themes. */
export function deckParts(ctx: PlanContext): string[] {
  const pkg = ctx.batch.pkg;
  const info = presentationInfo(pkg);
  const out = new Set(info.slides.map((s) => s.partName));
  const themes = new Set<string>();
  for (const master of relationshipsOf(pkg, info.presentationPart)) {
    if (master.external || master.type !== REL.slideMaster || !master.target) continue;
    out.add(master.target);
    for (const rel of relationshipsOf(pkg, master.target)) {
      if (rel.external || !rel.target) continue;
      if (rel.type === REL.slideLayout) out.add(rel.target);
      else if (rel.type === REL.theme) themes.add(rel.target);
    }
  }
  return [...out, ...themes];
}

/** The `a:srgbClr` elements of a part that a replace may change. */
function colorsOf(root: Element): Element[] {
  const out: Element[] = [];
  if (root.ns === NS.a && root.local === 'theme') {
    // The theme's color scheme only: its fonts and format scheme are not the deck's colors.
    for (const slot of elements(path(root, 'a:themeElements', 'a:clrScheme')))
      for (const c of elements(slot)) if (c.ns === NS.a && c.local === 'srgbClr') out.push(c);
    return out;
  }
  const stack: Element[] = [root];
  for (let el = stack.pop(); el; el = stack.pop()) {
    if (el.ns === NS.a && el.local === 'srgbClr') out.push(el);
    for (const c of el.children) if (c.type === 'element') stack.push(c);
  }
  return out;
}

/**
 * Replace every `a:srgbClr` of `from` with `to` (both `#RRGGBB`, any case), in the whole deck or
 * in one slide's own part. Answers the number of colors changed.
 */
export function replaceColor(
  ctx: PlanContext,
  from: unknown,
  to: unknown,
  slide?: AutomationRef
): AutomationValue {
  const was = hexArg(from, 'from');
  const now = hexArg(to, 'to');
  const parts =
    slide === undefined
      ? deckParts(ctx)
      : [slideOf(ctx.batch.pkg, targetOf(ctx, slide, 'slide').sldId).ref.partName];
  if (was === now) return { kind: 'number', value: 0 };
  let count = 0;
  edit(() => {
    for (const part of parts) {
      const root = xmlPartOf(ctx.batch.pkg, part)?.root;
      if (!root) continue;
      for (const el of colorsOf(root)) {
        if ((attr(el, 'val') ?? '').toUpperCase() !== was) continue;
        ctx.batch.push({
          op: 'setAttribute',
          part,
          node: el.id,
          name: { ns: '', local: 'val' },
          value: now,
        });
        count += 1;
      }
    }
  });
  return { kind: 'number', value: count };
}
