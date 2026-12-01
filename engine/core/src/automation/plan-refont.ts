// Replace one typeface across the deck: every font element (CT_TextFont, ECMA-376 Part 1,
// 21.1.2.3: `a:latin`, `a:ea`, `a:cs`, `a:sym`, and a bullet's `a:buFont`, 21.1.2.4.6) whose
// `typeface` names one family takes another, in text runs, end-of-paragraph marks, list styles,
// table cells, and the masters' text styles alike. The parts are the slides, the slide masters
// and their layouts, the presentation's default text style, and the font scheme of the masters'
// themes (CT_FontScheme, 20.1.4.1.18), so text that takes its face from the theme
// (`+mj-lt`, `+mn-lt`) follows; the theme's script fallbacks stay. A name matches in any case. The old face's `panose`,
// `pitchFamily` and `charset` describe it, not the new one, so they go.

import { attr, elements, NS, path, presentationInfo, xmlPartOf, type Element } from '../store/index.ts';
import type { AutomationRef, AutomationValue } from './protocol.ts';
import { deckParts } from './plan-recolor.ts';
import { badArgument, edit, slideOf, targetOf, type PlanContext } from './targets.ts';

const FACES = new Set(['latin', 'ea', 'cs', 'sym', 'buFont']);
/** Attributes of a font element that describe the face it names. */
const DESCRIBES = ['panose', 'pitchFamily', 'charset'] as const;
/** The longest family name taken: PowerPoint's own limit is 31 characters. */
const LONGEST = 64;

/** A family name, trimmed, or `invalid-argument`. */
function familyArg(value: unknown, name: string): string {
  if (typeof value !== 'string') badArgument(name);
  const family = value.trim();
  if (family === '' || family.length > LONGEST) badArgument(name);
  return family;
}

/** The font elements of a part that a replace may change. */
function facesOf(root: Element): Element[] {
  const out: Element[] = [];
  if (root.ns === NS.a && root.local === 'theme') {
    // The theme's major and minor faces only: its script fallbacks (`a:font`, 20.1.4.1.16)
    // are each script's own choice, and its format scheme names no family.
    const scheme = path(root, 'a:themeElements', 'a:fontScheme');
    for (const collection of elements(scheme))
      for (const c of elements(collection)) if (c.ns === NS.a && FACES.has(c.local)) out.push(c);
    return out;
  }
  const stack: Element[] = [root];
  for (let el = stack.pop(); el; el = stack.pop()) {
    if (el.ns === NS.a && FACES.has(el.local)) out.push(el);
    for (const c of el.children) if (c.type === 'element') stack.push(c);
  }
  return out;
}

/**
 * Replace every font element naming `from` with `to`, in the whole deck or in one slide's own
 * part. Answers the number of font elements changed.
 */
export function replaceFont(
  ctx: PlanContext,
  from: unknown,
  to: unknown,
  slide?: AutomationRef
): AutomationValue {
  const was = familyArg(from, 'from').toLowerCase();
  const now = familyArg(to, 'to');
  const pkg = ctx.batch.pkg;
  const parts =
    slide === undefined
      ? [presentationInfo(pkg).presentationPart, ...deckParts(ctx)]
      : [slideOf(pkg, targetOf(ctx, slide, 'slide').sldId).ref.partName];
  let count = 0;
  edit(() => {
    for (const part of parts) {
      const root = xmlPartOf(pkg, part)?.root;
      if (!root) continue;
      for (const el of facesOf(root)) {
        const typeface = attr(el, 'typeface');
        if (typeface === undefined || typeface.trim().toLowerCase() !== was) continue;
        if (typeface === now) continue;
        ctx.batch.push({
          op: 'setAttribute',
          part,
          node: el.id,
          name: { ns: '', local: 'typeface' },
          value: now,
        });
        for (const local of DESCRIBES)
          if (attr(el, local) !== undefined)
            ctx.batch.push({ op: 'setAttribute', part, node: el.id, name: { ns: '', local }, value: null });
        count += 1;
      }
    }
  });
  return { kind: 'number', value: count };
}
