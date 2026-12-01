// Slide writes, slide export, and the hyperlinks of a slide. Each slide-list edit runs on the
// repaired presentation part (`normalizePresentation`), as the editor's slide commands do.

import {
  attr,
  child,
  elements,
  path,
  presentationInfo,
  relationshipsOf,
  shapeTreeOf,
  textOf,
  writePptx,
  type Element,
} from '../store/index.ts';
import { resolveSlide } from '../cascade/index.ts';
import { collectPlaceholders, findMasterPlaceholder } from '../cascade/placeholders.ts';
import { toBase64 } from './commands/base64.ts';
import { CommandRefusal, OpBatch } from './commands/op-batch.ts';
import { nextShapeId } from './commands/package-edits.ts';
import { deleteShapes, specFromXml } from './commands/shape-commands.ts';
import {
  addSlide as addSlideEdit,
  deleteSlide as deleteSlideEdit,
  emptyPlaceholderXml,
  moveSlide as moveSlideEdit,
} from './commands/slide-commands.ts';
import { setSlideHidden as setSlideHiddenEdit } from './commands/slide-multi.ts';
import { applyLayout as applyLayoutEdit, keepBox } from './commands/slide-layouts.ts';
import { duplicateSlides } from './commands/slide-multi.ts';
import { normalizePresentation } from './commands/slide-sections.ts';
import { packageForSave } from './commands/save-repair.ts';
import { slideNumberOf } from './commands/text-model.ts';
import { setShape } from './plan-shapes.ts';
import {
  linkSpans,
  readText,
  setFont,
  setParagraph,
  setText,
  setTextFrame,
  type TextPlanContext,
} from './plan-text.ts';
import type {
  AutomationHandle,
  AutomationHyperlinkRead,
  AutomationRef,
  AutomationValue,
} from './protocol.ts';
import type {
  AutomationBox,
  AutomationFontWrite,
  AutomationParagraphWrite,
  AutomationTextFrameWrite,
  AutomationTextSpan,
} from './operations.ts';
import {
  AutomationFailure,
  badArgument,
  cNvPrOf,
  edit,
  indexIn,
  layoutsOf,
  mastersOf,
  masterOfLayout,
  shapeAt,
  shapeHandle,
  shapesIn,
  slideOf,
  slidePartOf,
  targetOf,
  toEmu,
  type PlanContext,
} from './targets.ts';

/** Repair the presentation part once, before the first slide-list edit of a batch. */
function normalized(ctx: PlanContext): void {
  edit(() => normalizePresentation(ctx.batch));
}

export function addSlide(
  ctx: PlanContext,
  index: number | undefined,
  layoutRef: AutomationRef | undefined,
  masterRef: AutomationRef | undefined,
  layoutId?: string,
  masterId?: string
): AutomationValue {
  const pkg = ctx.batch.pkg;
  const slides = presentationInfo(pkg).slides;
  const at = index === undefined ? slides.length : indexIn(index, 'index', slides.length + 1);
  const masters = mastersOf(pkg);
  const byId = (id: unknown, name: string, parts: readonly { part: string; id: string }[]) => {
    if (typeof id !== 'string') badArgument(name);
    const hit = parts.find((p) => p.id === id);
    if (!hit) throw new AutomationFailure('item-not-found', 'no such id', name);
    return hit.part;
  };
  const layoutPart = layoutRef
    ? targetOf(ctx, layoutRef, 'slideLayout').part
    : layoutId !== undefined
      ? byId(
          layoutId,
          'layoutId',
          masters.flatMap((m) => layoutsOf(pkg, m.part))
        )
      : undefined;
  let masterPart = masterRef
    ? targetOf(ctx, masterRef, 'slideMaster').part
    : masterId !== undefined
      ? byId(masterId, 'slideMasterId', masters)
      : undefined;
  // The master of the slide before, then the first master (`AddSlideOptions`).
  const previous = slides[at - 1] ?? slides[0];
  masterPart ??=
    (layoutPart && masterOfLayout(pkg, layoutPart)) ||
    previous?.masterPart ||
    (previous?.layoutPart && masterOfLayout(pkg, previous.layoutPart)) ||
    mastersOf(pkg)[0]?.part;
  if (!masterPart)
    throw new AutomationFailure('unsupported-content', 'the presentation has no slide master');
  const layouts = layoutsOf(pkg, masterPart);
  if (layoutPart && !layouts.some((l) => l.part === layoutPart))
    throw new AutomationFailure(
      'invalid-argument',
      'that layout is not in the slide master',
      'layoutId'
    );
  const layout = layoutPart ?? layouts[0]?.part;
  if (!layout)
    throw new AutomationFailure('unsupported-content', 'the slide master has no layouts');
  normalized(ctx);
  edit(() => addSlideEdit(ctx.batch, at - 1, layout));
  const added = presentationInfo(ctx.batch.pkg).slides[at];
  if (!added) throw new AutomationFailure('transaction-refused', 'the slide was not added');
  return { kind: 'handle', handle: ctx.handles.mint({ kind: 'slide', sldId: added.sldId }) };
}

export function deleteSlide(ctx: PlanContext, ref: AutomationRef): AutomationValue {
  const { sldId } = targetOf(ctx, ref, 'slide');
  normalized(ctx);
  const { index } = slideOf(ctx.batch.pkg, sldId);
  // An automation caller may empty the deck: a deck it makes starts with no slides.
  edit(() => deleteSlideEdit(ctx.batch, index, 0));
  return { kind: 'applied' };
}

/**
 * Copy a slide right after it, as the slide pane's Duplicate does (`duplicateSlides`), and
 * answer the copy.
 * - The slide list: a new `p:sldId` (`CT_SlideIdListEntry`) with a new `ST_SlideId`, next to
 *   its source in `p:sldIdLst` (`CT_SlideIdList`).
 *   ECMA-376 Part 1, 19.2.1.33, 19.7.13, and 19.2.1.34.
 * - The parts: a new Slide part, which keeps the Slide Layout part and shares the Image parts,
 *   with its own Notes Slide part, Chart parts, and User Defined Tags parts.
 *   ECMA-376 Part 1, 13.3.8, 13.3.9, 15.2.14, 13.3.5, 14.2.1, and 13.3.12.
 */
export function duplicateSlide(ctx: PlanContext, ref: AutomationRef): AutomationValue {
  const { sldId } = targetOf(ctx, ref, 'slide');
  normalized(ctx);
  const { index } = slideOf(ctx.batch.pkg, sldId);
  const [at] = edit(() => {
    try {
      return duplicateSlides(ctx.batch, [index]);
    } catch (e) {
      // An embedded control (`p:control`) carries binary state that a copy cannot share.
      if (e instanceof CommandRefusal && e.reason === 'disabled.slideNotCopyable')
        throw new AutomationFailure(
          'unsupported-content',
          'the slide holds a part that cannot be copied',
          'disabled.slideNotCopyable:duplicate'
        );
      throw e;
    }
  });
  const copy = at === undefined ? undefined : presentationInfo(ctx.batch.pkg).slides[at];
  if (!copy) throw new AutomationFailure('transaction-refused', 'the slide was not copied');
  return { kind: 'handle', handle: ctx.handles.mint({ kind: 'slide', sldId: copy.sldId }) };
}

export function moveSlide(ctx: PlanContext, ref: AutomationRef, to: number): AutomationValue {
  const { sldId } = targetOf(ctx, ref, 'slide');
  const count = presentationInfo(ctx.batch.pkg).slides.length;
  const target = indexIn(to, 'index', count);
  normalized(ctx);
  const { index } = slideOf(ctx.batch.pkg, sldId);
  edit(() => moveSlideEdit(ctx.batch, index, target));
  return { kind: 'applied' };
}

/** Hide or show a slide (`p:sld/@show`), as the editor's `setSlidesHidden` command does. */
export function setSlideHidden(
  ctx: PlanContext,
  ref: AutomationRef,
  hidden: boolean
): AutomationValue {
  const { sldId } = targetOf(ctx, ref, 'slide');
  if (typeof hidden !== 'boolean') badArgument('hidden');
  const { ref: slide } = slideOf(ctx.batch.pkg, sldId);
  edit(() => setSlideHiddenEdit(ctx.batch, slide, hidden));
  return { kind: 'applied' };
}

export function applyLayout(
  ctx: PlanContext,
  ref: AutomationRef,
  layoutRef: AutomationRef | undefined,
  layoutId?: string
): AutomationValue {
  const { sldId } = targetOf(ctx, ref, 'slide');
  let part: string;
  if (layoutRef !== undefined) {
    part = targetOf(ctx, layoutRef, 'slideLayout').part;
  } else if (layoutId !== undefined) {
    if (typeof layoutId !== 'string') badArgument('layoutId');
    const pkg = ctx.batch.pkg;
    const hit = mastersOf(pkg)
      .flatMap((m) => layoutsOf(pkg, m.part))
      .find((l) => l.id === layoutId);
    if (!hit) throw new AutomationFailure('item-not-found', 'no such id', 'layoutId');
    part = hit.part;
  } else {
    badArgument('layout');
  }
  const { ref: slide, index } = slideOf(ctx.batch.pkg, sldId);
  const added: string[] = [];
  edit(() => applyLayoutEdit(ctx.batch, index, part, false, added));
  const owner = { kind: 'slide' as const, sldId };
  return {
    kind: 'handles',
    handles: added.map((nodeId) =>
      shapeHandle(ctx, owner, ctx.batch.element(slide.partName, nodeId))
    ),
  };
}

const TITLE_TYPES = new Set(['title', 'ctrTitle']);

function titlePlaceholderOf(tree: Element | undefined): Element | undefined {
  for (const el of shapesIn(tree)) {
    if (el.kind !== 'sp') continue;
    const ph = path(el, 'p:nvSpPr', 'p:nvPr', 'p:ph');
    if (ph && TITLE_TYPES.has(attr(ph, 'type') ?? '')) return el;
  }
  return undefined;
}

function shapeHasText(el: Element): boolean {
  const walk = (node: Element, depth: number): boolean =>
    depth < 64 &&
    elements(node).some(
      (c) => (c.local === 't' && textOf(c).length > 0) || c.local === 'fld' || walk(c, depth + 1)
    );
  const txBody = child(el, 'p:txBody');
  return !!txBody && walk(txBody, 0);
}

/**
 * Set a slide's real title placeholder (for outline, PowerPoint's navigator and screen readers).
 * Uses an existing title placeholder on the slide, instantiates one from the layout or master (at
 * the front on Blank), or promotes an existing text shape (`shape`) to be the slide's title.
 * Answers the title shape's handle.
 */
export function setTitle(
  ctx: TextPlanContext,
  slideRef: AutomationRef,
  input: {
    readonly text?: string;
    readonly shape?: AutomationRef;
    readonly box?: AutomationBox;
    readonly font?: AutomationFontWrite;
    readonly paragraph?: AutomationParagraphWrite;
    readonly textFrame?: AutomationTextFrameWrite;
  }
): AutomationValue {
  if (input.text === undefined && input.shape === undefined) badArgument('text');
  const { sldId } = targetOf(ctx, slideRef, 'slide');
  const { ref: slide, index } = slideOf(ctx.batch.pkg, sldId);
  const part = slide.partName;
  const owner = { kind: 'slide' as const, sldId };
  const tree = shapeTreeOf(ctx.batch.pkg, part);
  if (!tree) throw new AutomationFailure('unsupported-content', 'slide has no shape tree');

  let nodeId: string;
  if (input.shape !== undefined) {
    const at = shapeAt(ctx, input.shape);
    if (at.owner.kind !== 'slide' || at.owner.sldId !== sldId)
      throw new AutomationFailure('invalid-argument', 'that shape is not on that slide', 'shape');
    if (at.el.kind !== 'sp')
      throw new AutomationFailure('unsupported-content', 'a title must be a text shape', 'shape');
    if (at.parent.kind === 'grpSp' || !shapesIn(tree).some((s) => s.id === at.el.id))
      throw new AutomationFailure(
        'invalid-argument',
        'a grouped shape cannot be the slide title: ungroup it or name a top-level shape',
        'shape'
      );
    const existing = titlePlaceholderOf(tree);
    if (existing && existing.id !== at.el.id) {
      if (!shapeHasText(existing)) {
        edit(() => deleteShapes(ctx.batch, part, [existing.id]));
      } else {
        const resolved = resolveSlide(ctx.batch.pkg, index)?.elements.find(
          (e) => e.layer === 'slide' && e.nodeId === existing.id
        );
        edit(() => {
          keepBox(ctx.batch, part, existing, resolved?.xfrm);
          const ph = path(ctx.batch.element(part, existing.id), 'p:nvSpPr', 'p:nvPr', 'p:ph');
          if (ph) ctx.batch.push({ op: 'removeNode', part, node: ph.id });
        });
      }
    }
    const targetEl = ctx.batch.element(part, at.el.id);
    const nvPr = path(targetEl, 'p:nvSpPr', 'p:nvPr');
    if (!nvPr)
      throw new AutomationFailure('unsupported-content', 'that shape has no p:nvPr', 'shape');
    const ph = child(nvPr, 'p:ph');
    if (ph) {
      ctx.batch.push({
        op: 'setAttribute',
        part,
        node: ph.id,
        name: { ns: '', local: 'type' },
        value: 'title',
      });
      if (attr(ph, 'idx') !== undefined)
        ctx.batch.push({
          op: 'setAttribute',
          part,
          node: ph.id,
          name: { ns: '', local: 'idx' },
          value: null,
        });
    } else {
      ctx.batch.insert({
        op: 'insertNode',
        part,
        parent: nvPr.id,
        index: 0,
        spec: specFromXml('<p:ph type="title"/>'),
      });
    }
    const cNvSpPr = path(targetEl, 'p:nvSpPr', 'p:cNvSpPr');
    if (cNvSpPr && attr(cNvSpPr, 'txBox') !== undefined)
      ctx.batch.push({
        op: 'setAttribute',
        part,
        node: cNvSpPr.id,
        name: { ns: '', local: 'txBox' },
        value: null,
      });
    nodeId = at.el.id;
  } else {
    const existing = titlePlaceholderOf(tree);
    if (existing) {
      nodeId = existing.id;
    } else {
      const id = nextShapeId(ctx.batch, tree);
      const layoutTitle = titlePlaceholderOf(shapeTreeOf(ctx.batch.pkg, slide.layoutPart));
      let xml: string;
      if (layoutTitle) {
        xml = emptyPlaceholderXml(layoutTitle, id);
      } else {
        const masterTitle = findMasterPlaceholder(
          'title',
          collectPlaceholders(ctx.batch.pkg, slide.masterPart)
        );
        const info = presentationInfo(ctx.batch.pkg);
        const spPr = masterTitle
          ? '<p:spPr/>'
          : `<p:spPr><a:xfrm><a:off x="${toEmu(48)}" y="${toEmu(36)}"/><a:ext cx="${Math.max(1, info.width - toEmu(96))}" cy="${toEmu(64)}"/></a:xfrm></p:spPr>`;
        xml =
          `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Title ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>` +
          `<p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>${spPr}` +
          '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody></p:sp>';
      }
      const ext = tree.children.findIndex((c) => c.type === 'element' && c.local === 'extLst');
      nodeId = ctx.batch.insert({
        op: 'insertNode',
        part,
        parent: tree.id,
        index: ext < 0 ? tree.children.length : ext,
        spec: specFromXml(xml),
      });
    }
  }

  const handle = shapeHandle(ctx, owner, ctx.batch.element(part, nodeId));
  if (input.box !== undefined) setShape(ctx, handle, input.box);
  if (input.textFrame !== undefined) setTextFrame(ctx, handle, input.textFrame);
  if (input.text !== undefined) setText(ctx, handle, undefined, input.text);
  if (input.font !== undefined) setFont(ctx, handle, undefined, input.font);
  if (input.paragraph !== undefined) setParagraph(ctx, handle, undefined, input.paragraph);
  return { kind: 'handle', handle };
}

/**
 * The listed slides as a `.pptx` of their own, in presentation order: a copy of the working
 * package with every other slide deleted. Nothing is committed.
 */
export function exportSlides(ctx: PlanContext, refs: readonly AutomationRef[]): AutomationValue {
  if (!Array.isArray(refs) || refs.length === 0) badArgument('slides');
  const keep = new Set(refs.map((ref) => targetOf(ctx, ref, 'slide').sldId));
  for (const sldId of keep) slideOf(ctx.batch.pkg, sldId);
  const copy = new OpBatch(ctx.batch.pkg, { reservedPartNames: ctx.batch.reservedPartNames });
  edit(() => {
    normalizePresentation(copy);
    const slides = presentationInfo(copy.pkg).slides;
    for (let i = slides.length - 1; i >= 0; i -= 1)
      if (!keep.has(slides[i]!.sldId)) deleteSlideEdit(copy, i);
  });
  return { kind: 'base64', base64: toBase64(writePptx(packageForSave(copy.pkg))) };
}

/** The `a:hlinkClick` of a shape's own properties (`p:cNvPr`), if any. */
function shapeLink(el: Element): Element | undefined {
  return child(cNvPrOf(el), 'a:hlinkClick');
}

/** The address of a link relationship of `part`: its URL or relative file path, or null. */
function linkAddress(ctx: PlanContext, part: string): (rId: string | undefined) => string | null {
  const rels = relationshipsOf(ctx.batch.pkg, part);
  return (rId) => {
    const rel = rels.find((r) => r.id === rId);
    return rel?.external ? (rel.externalTarget ?? rel.relativeTarget ?? null) : null;
  };
}

/** The text links of one text body, as reads on the shape `handle`. */
function textLinks(
  txBody: Element,
  slideNumber: number | undefined,
  handle: AutomationHandle<'shape'>,
  address: (rId: string | undefined) => string | null
): AutomationHyperlinkRead[] {
  return linkSpans(txBody, slideNumber).map((span) => ({
    address: address(span.rId),
    screenTip: span.tooltip,
    type: 'textRange',
    shape: handle,
    start: span.start,
    length: span.length,
  }));
}

export function listHyperlinks(ctx: PlanContext, ref: AutomationRef): AutomationValue {
  const { sldId } = targetOf(ctx, ref, 'slide');
  const part = slidePartOf(ctx.batch.pkg, sldId);
  const address = linkAddress(ctx, part);
  const owner = { kind: 'slide' as const, sldId };
  const n = slideNumberOf(ctx.batch, part);
  const out: AutomationHyperlinkRead[] = [];
  const visit = (parent: Element | undefined, depth: number): void => {
    if (!parent || depth > 32) return;
    for (const el of shapesIn(parent)) {
      const handle: AutomationHandle<'shape'> = shapeHandle(ctx, owner, el);
      const link = shapeLink(el);
      if (link)
        out.push({
          address: address(attr(link, 'r:id')),
          screenTip: attr(link, 'tooltip') ?? null,
          type: 'shape',
          shape: handle,
          start: null,
          length: null,
        });
      const txBody = child(el, 'p:txBody');
      if (txBody) for (const read of textLinks(txBody, n, handle, address)) out.push(read);
      if (el.kind === 'grpSp') visit(el, depth + 1);
    }
  };
  visit(shapeTreeOf(ctx.batch.pkg, part), 0);
  return { kind: 'hyperlinks', hyperlinks: out };
}

/**
 * The text links of a shape's text (`a:rPr/a:hlinkClick`, ECMA-376 Part 1, 21.1.2.3.5) that
 * overlap `span`, or every text link without one. An empty span answers the link that holds the
 * point. Each read keeps the whole span of its link, so a link that starts before the range
 * reads from its own start. A shape link (`p:cNvPr/a:hlinkClick`) is not text and is left out.
 */
export function listTextHyperlinks(
  ctx: TextPlanContext,
  ref: AutomationRef,
  span: AutomationTextSpan | undefined
): AutomationValue {
  // Refuses a shape that holds no text, and a span outside the text.
  readText(ctx, ref, span);
  const at = shapeAt(ctx, ref);
  const txBody = child(at.el, 'p:txBody');
  if (!txBody) return { kind: 'hyperlinks', hyperlinks: [] };
  const links = textLinks(
    txBody,
    slideNumberOf(ctx.batch, at.part),
    shapeHandle(ctx, at.owner, at.el),
    linkAddress(ctx, at.part)
  );
  if (span === undefined) return { kind: 'hyperlinks', hyperlinks: links };
  const from = span.start;
  const to = span.start + span.length;
  const overlaps = (link: AutomationHyperlinkRead): boolean => {
    const start = link.start ?? 0;
    const end = start + (link.length ?? 0);
    return span.length === 0 ? start <= from && from < end : start < to && end > from;
  };
  return { kind: 'hyperlinks', hyperlinks: links.filter(overlaps) };
}
