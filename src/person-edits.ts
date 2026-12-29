// The person's edits of things, by the file's ids: "this thing's text is now this", "this
// thing is here, this size", "this thing is now this, or gone". The window reads them off its
// editor's commits (`editsOf`) and the backend applies them to the deck's one store
// (`thingOps`); the window applies the same ones again on what the backend has committed
// while they are on their way. Nothing here names an engine node id, and nothing reads the DOM
// or Node's modules: the window and the backend both run it.
//
// Every edit sets a thing's part to a value, so applying it twice is applying it once. An Undo
// or Redo carries `expect`, what the person's gesture left: refused when the thing is no
// longer that, done when it already is the value.

import { fromBase64 } from "../engine/core/src/automation/commands/base64.ts";
import { OpBatch } from "../engine/core/src/automation/commands/op-batch.ts";
import { cNvPrOf, isShape, shapesIn } from "../engine/core/src/automation/targets.ts";
import type { ClipboardRelationship } from "../engine/core/src/contracts/index.ts";
import { carriedRelationships, placeCarried } from "../engine/core/src/editor/clipboard.ts";
import {
  attr,
  canonicalFingerprint,
  canonicalForm,
  type Element,
  elements,
  equivalentPartName,
  type NodeSpec,
  NS,
  type PptxOp,
  type PptxPackage,
  presentationInfo,
  shapeTreeOf,
  specOf,
  type XmlPart,
} from "../engine/core/src/store/index.ts";
import { parseXmlPart } from "../engine/core/src/store/package/tree.ts";

/** Which part of a thing an edit sets: its text body, its place and size, or all of it. */
export type Aspect = "text" | "box" | "whole";

/** What a thing names by relationship id (a picture, a chart with its workbook, a link),
 * carried with an edit that names it, so the backend can give it to a slide that lacks it. */
export type Media = ClipboardRelationship;

/** One thing's part set to `to` (`null`: none, so a whole thing is removed). `at` places a
 * thing that is new among the things beside it: the slide's, or those of the group `in`. */
export interface ThingEdit {
  readonly kind: "thing";
  readonly slide: string;
  readonly thing: string;
  readonly aspect: Aspect;
  readonly to: NodeSpec | null;
  readonly at?: number;
  readonly in?: string;
  /** For Undo and Redo: what the part must still be. */
  readonly expect?: NodeSpec | null;
  readonly media?: Readonly<Record<string, Media>>;
  readonly expectMedia?: Readonly<Record<string, Media>>;
}

/** Why an edit didn't apply, in a word the window says plainly. */
export type Unkept =
  /** Its slide is gone. */
  | "slide-gone"
  /** The thing is gone, so its text or box can't be set. */
  | "thing-gone"
  /** An Undo or Redo of a thing someone else changed since. */
  | "changed"
  /** A new thing's id is another thing's now. */
  | "taken"
  /** Something it names, as a chart's workbook, can't go with it. */
  | "uncarried";

/** Compares parts as written: attribute order, text and all. */
export const specKey = (spec: NodeSpec | null | undefined): string =>
  spec ? JSON.stringify(spec) : "";

/** Serializes `spec` with each `r:*` relationship attribute replaced by what it leads to, so
 * things compare equal across relationship-id rewrites while any change to a picture's bytes,
 * crop, box or attributes still differs. */
const specKeyWithMedia = (
  spec: NodeSpec | null | undefined,
  leadsTo: (rId: string) => string | undefined,
): string => {
  if (!spec) return "";
  const normalize = (node: NodeSpec): NodeSpec => ({
    ns: node.ns,
    local: node.local,
    ...(node.prefix !== undefined ? { prefix: node.prefix } : {}),
    attrs: (node.attrs ?? []).map((a) => {
      const bytes = a.ns === NS.r ? leadsTo(a.value) : undefined;
      return {
        ns: a.ns,
        local: a.local,
        ...(a.prefix !== undefined ? { prefix: a.prefix } : {}),
        value: bytes !== undefined ? `media:${bytes}` : a.value,
      };
    }),
    nsDecls: node.nsDecls ?? [],
    children: (node.children ?? []).map((child) => ("text" in child ? child : normalize(child))),
  });
  return specKey(normalize(spec));
};

/** What a carried relationship leads to, to compare by: its bytes, else its address or part. A
 * diagram's data is compared as XML, but for the id of its saved drawing: placing it on a slide
 * numbers that anew. */
const leadOf = (media: Media | undefined): string | undefined => {
  if (!media?.type.endsWith("/diagramData"))
    return media?.base64 || media?.target || media?.part || undefined;
  const text = new TextDecoder().decode(fromBase64(media.base64) ?? undefined);
  const read = parseXmlPart(media.part, text);
  return read.ok ? canonicalForm(read.part.root).replace(/relId="[^"]*"/, "") : media.base64;
};

/** Whether `now` (on `part` of `pkg`) matches `expected` (whose relationships are carried in
 * `expectedMedia`, falling back to `pkg`). */
export const sameSpec = (
  pkg: PptxPackage,
  part: string,
  now: NodeSpec | null | undefined,
  expected: NodeSpec | null | undefined,
  expectedMedia?: Readonly<Record<string, Media>>,
): boolean => {
  const live = {
    ...(expected ? mediaOf(pkg, part, expected) : {}),
    ...(now ? mediaOf(pkg, part, now) : {}),
  };
  return (
    specKeyWithMedia(now, (rId) => leadOf(live[rId])) ===
    specKeyWithMedia(expected, (rId) => leadOf(expectedMedia?.[rId] ?? live[rId]))
  );
};

const P = NS.p;
const A = NS.a;

/** The slide part of `slide`, by its `p:sldId/@id`. */
export const slidePartOf = (pkg: PptxPackage, slide: string) =>
  presentationInfo(pkg).slides.find((each) => each.sldId === slide)?.partName;

/** A thing on a slide: its `p:cNvPr/@id`, what it sits in (the slide's tree, or the group
 * `group`) and where among the things there. */
export interface Placed {
  readonly el: Element;
  readonly id: string;
  readonly parent: Element;
  readonly group?: string;
  readonly index: number;
}

/** How deep groups nest, as the engine finds a shape (`findShape`). */
const GROUPS_DEEPEST = 32;

/** The slide's things, front last, each group before the things in it: a thing in a group is
 * a thing of its own, so an edit of it changes it alone. */
export const thingsOf = (pkg: PptxPackage, part: string): Placed[] => {
  const out: Placed[] = [];
  const visit = (parent: Element, group: string | undefined, level: number) => {
    if (level > GROUPS_DEEPEST) return;
    shapesIn(parent).forEach((el, index) => {
      const id = attr(cNvPrOf(el), "id") ?? "";
      out.push({ el, id, parent, index, ...(group !== undefined ? { group } : {}) });
      if (el.local === "grpSp") visit(el, id, level + 1);
    });
  };
  const tree = shapeTreeOf(pkg, part);
  if (tree) visit(tree, undefined, 0);
  return out;
};

/** Where a thing's box lives: `a:xfrm` in its shape properties, or a frame's `p:xfrm`. */
const boxHolder = (shape: Element): Element | undefined => {
  if (shape.local === "graphicFrame") return shape;
  const props = shape.local === "grpSp" ? "grpSpPr" : "spPr";
  return elements(shape).find((el) => el.ns === P && el.local === props);
};
const isBox = (el: Element, shape: Element) =>
  shape.local === "graphicFrame"
    ? el.ns === P && el.local === "xfrm"
    : el.ns === A && el.local === "xfrm";
const isText = (el: Element) => el.ns === P && el.local === "txBody";

/** The element an aspect names, if the thing has it. */
export const aspectOf = (shape: Element, aspect: Aspect): Element | undefined => {
  if (aspect === "whole") return shape;
  if (aspect === "text") return elements(shape).find(isText);
  const holder = boxHolder(shape);
  return holder ? elements(holder).find((el) => isBox(el, shape)) : undefined;
};

/** The thing as a spec without its text body, its box and a group's things: what tells a text
 * or box edit from a whole one. */
const restOf = (shape: Element): string => {
  const holder = boxHolder(shape);
  const strip = (el: Element): NodeSpec => ({
    ...specOf(el),
    children: el.children
      .filter(
        (child) =>
          child.type === "text" ||
          !(
            (el === shape && (isText(child) || (shape.local === "grpSp" && isShape(child)))) ||
            (el === holder && isBox(child, shape))
          ),
      )
      .map((child) => (child.type === "text" ? { text: child.value } : strip(child))),
  });
  return specKey(strip(shape));
};

/** The relationship ids a part names. */
const rIdsOf = (spec: NodeSpec, into = new Set<string>()): Set<string> => {
  for (const a of spec.attrs ?? []) if (a.ns === NS.r && a.value) into.add(a.value);
  for (const child of spec.children ?? []) if (!("text" in child)) rIdsOf(child, into);
  return into;
};

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
};

/** What `spec` names on `part`, for a window's edit to carry, by relationship id. */
const mediaOf = (pkg: PptxPackage, part: string, spec: NodeSpec): Record<string, Media> => {
  const ids = rIdsOf(spec);
  if (ids.size === 0) return {};
  return Object.fromEntries(carriedRelationships(pkg, part, ids).map((each) => [each.id, each]));
};

/** The edits that take `before`'s things on `parts` to `after`'s: one per changed thing, its
 * text, its box, both, or the whole thing when anything else of it changed. Parts other than
 * slides aren't the person's edits of things, and give none. */
export function editsOf(
  before: PptxPackage,
  after: PptxPackage,
  parts: readonly string[],
): ThingEdit[] {
  const changed = new Set(parts);
  const out: ThingEdit[] = [];
  for (const slide of presentationInfo(after).slides) {
    if (!changed.has(slide.partName)) continue;
    const had = new Map(thingsOf(before, slide.partName).map((each) => [each.id, each]));
    const now = thingsOf(after, slide.partName);
    // A thing that moved into or out of a group is gone from where it was and new where it is.
    const kept = new Set(
      now.flatMap((each) => {
        const was = had.get(each.id);
        return was && was.group === each.group ? [each.id] : [];
      }),
    );
    for (const [id] of had)
      if (!kept.has(id))
        out.push({ kind: "thing", slide: slide.sldId, thing: id, aspect: "whole", to: null });
    for (const { el, id, index, group } of now) {
      const old = kept.has(id) ? had.get(id)?.el : undefined;
      if (old === el) continue;
      if (!old) {
        const to = specOf(el);
        out.push({
          kind: "thing",
          slide: slide.sldId,
          thing: id,
          aspect: "whole",
          to,
          at: index,
          ...(group !== undefined ? { in: group } : {}),
          ...withMedia(after, slide.partName, to),
        });
        continue;
      }
      const aspects: Aspect[] = restOf(old) === restOf(el) ? ["text", "box"] : ["whole"];
      for (const aspect of aspects) {
        const a = aspectOf(old, aspect);
        const b = aspectOf(el, aspect);
        const to = b ? specOf(b) : null;
        if (specKey(a ? specOf(a) : null) === specKey(to)) continue;
        out.push({
          kind: "thing",
          slide: slide.sldId,
          thing: id,
          aspect,
          to,
          ...(to ? withMedia(after, slide.partName, to) : {}),
        });
      }
    }
  }
  return out;
}

/** What `spec` names on slide `slide` of `pkg`, for an edit to carry. */
export const picturesOf = (pkg: PptxPackage, slide: string, spec: NodeSpec) => {
  const part = slidePartOf(pkg, slide);
  const media = part ? mediaOf(pkg, part, spec) : {};
  return Object.keys(media).length ? media : undefined;
};

const withMedia = (pkg: PptxPackage, part: string, spec: NodeSpec) => {
  const media = mediaOf(pkg, part, spec);
  return Object.keys(media).length ? { media } : {};
};

/** An edit's part as it is now in `pkg`: `undefined` when its slide or thing is gone. */
export function partNow(pkg: PptxPackage, edit: Pick<ThingEdit, "slide" | "thing" | "aspect">) {
  const part = slidePartOf(pkg, edit.slide);
  if (!part) return undefined;
  const shape = thingsOf(pkg, part).find((each) => each.id === edit.thing)?.el;
  if (!shape) return edit.aspect === "whole" ? null : undefined;
  const el = aspectOf(shape, edit.aspect);
  return el ? specOf(el) : null;
}

/** Gives the slide what `edit` carries that it lacks, and the edit's part with the ids those have
 * there: undefined when something can't be placed. A new thing never shares another's chart,
 * diagram or embedded file: it gets its own. */
const placeMedia = (
  batch: OpBatch,
  part: string,
  edit: ThingEdit,
  spec: NodeSpec,
): NodeSpec | undefined => {
  const carried = Object.values(edit.media ?? {});
  if (carried.length === 0) return spec;
  const own = edit.at !== undefined && carried.some(({ relationships }) => relationships);
  const tree = own ? shapeTreeOf(batch.pkg, part) : undefined;
  const named = tree ? rIdsOf(specOf(tree)) : new Set<string>();
  const there = new Map(
    carriedRelationships(batch.pkg, part, new Set(carried.map(({ id }) => id))).map((each) => [
      each.id,
      each,
    ]),
  );
  const lacks = (each: Media) => leadOf(there.get(each.id)) !== leadOf(each);
  // The parts of a diagram name each other, so what has parts of its own is placed together.
  const anew = carried.some((each) => each.relationships && (lacks(each) || named.has(each.id)));
  const renamed = placeCarried(
    batch,
    part,
    carried.filter((each) => lacks(each) || (anew && each.relationships)),
  );
  if (!renamed) return undefined;
  if (renamed.size === 0) return spec;
  const rewrite = (node: NodeSpec): NodeSpec => ({
    ...node,
    attrs: (node.attrs ?? []).map((a) =>
      a.ns === NS.r && renamed.has(a.value) ? { ...a, value: renamed.get(a.value) ?? a.value } : a,
    ),
    children: (node.children ?? []).map((child) => ("text" in child ? child : rewrite(child))),
  });
  return rewrite(spec);
};

/** Where a text body goes in a shape that has none, or a thing goes last among a tree's or a
 * group's: before its `p:extLst`, else last. */
const lastIndex = (shape: Element) => {
  const ext = shape.children.findIndex(
    (child) => child.type === "element" && child.local === "extLst",
  );
  return ext >= 0 ? ext : shape.children.length;
};

/** Pushes the ops that make `edit` so, or answers why it can't be. */
function pushEdit(batch: OpBatch, edit: ThingEdit): Unkept | undefined {
  const part = slidePartOf(batch.pkg, edit.slide);
  if (!part) return "slide-gone";
  const now = partNow(batch.pkg, edit);
  if (now === undefined) return "thing-gone";
  if (sameSpec(batch.pkg, part, now, edit.to, edit.media)) return undefined;
  if (edit.expect !== undefined && !sameSpec(batch.pkg, part, now, edit.expect, edit.expectMedia))
    return "changed";
  const tree = shapeTreeOf(batch.pkg, part);
  if (!tree) return "slide-gone";
  const things = thingsOf(batch.pkg, part);
  const found = things.find((each) => each.id === edit.thing);
  const shape = found?.el;
  if (edit.at !== undefined && shape && edit.expect === undefined) return "taken";
  const to = edit.to ? placeMedia(batch, part, edit, edit.to) : null;
  if (to === undefined) return "uncarried";
  if (edit.aspect === "whole") {
    if (found) {
      const index = found.parent.children.indexOf(found.el);
      batch.push({ op: "removeNode", part, node: found.el.id });
      if (to) batch.push({ op: "insertNode", part, parent: found.parent.id, index, spec: to });
      return undefined;
    }
    if (!to) return undefined;
    // A new thing goes where it was among the things beside it, after its parent's own properties.
    const parent =
      edit.in === undefined
        ? tree
        : things.find((each) => each.id === edit.in && each.el.local === "grpSp")?.el;
    if (!parent) return "thing-gone";
    const siblings = shapesIn(parent);
    const before = siblings[edit.at ?? siblings.length];
    const index = before ? parent.children.indexOf(before) : lastIndex(parent);
    batch.push({ op: "insertNode", part, parent: parent.id, index, spec: to });
    return undefined;
  }
  if (!shape) return "thing-gone";
  const holder = edit.aspect === "text" ? shape : boxHolder(shape);
  if (!holder) return "thing-gone";
  const old = aspectOf(shape, edit.aspect);
  const index = old
    ? holder.children.indexOf(old)
    : edit.aspect === "text"
      ? lastIndex(shape)
      : shape.local === "graphicFrame"
        ? 1
        : 0;
  // The tree's ids move with each op: what is removed and inserted is found again in `batch.pkg`.
  if (old) batch.push({ op: "removeNode", part, node: old.id });
  if (to) batch.push({ op: "insertNode", part, parent: holder.id, index, spec: to });
  return undefined;
}

/** The ops that make every edit so, in order, or why one can't be. */
export function thingOps(
  pkg: PptxPackage,
  edits: readonly ThingEdit[],
): { readonly ops: readonly PptxOp[] } | { readonly unkept: Unkept; readonly edit: ThingEdit } {
  const batch = new OpBatch(pkg);
  for (const edit of edits) {
    const unkept = pushEdit(batch, edit);
    if (unkept) return { unkept, edit };
  }
  return { ops: batch.ops };
}

/** The edit that puts back what `edit` changed, given the part before it, and checks that
 * the part is still what `edit` left. */
export const reversed = (edit: ThingEdit, before: NodeSpec | null, at?: number): ThingEdit => {
  const { media: _media, at: _at, expect: _expect, ...rest } = edit;
  return {
    ...rest,
    to: before,
    expect: edit.to,
    ...(at !== undefined && edit.to === null ? { at } : {}),
  };
};

/** A slide's own part and speaker notes as written, which any change of either moves: what an
 * Undo of a slide's deletion or duplication checks. Undefined for a slide the deck doesn't have. */
export const slideMark = (pkg: PptxPackage, slide: string): string | undefined => {
  const ref = presentationInfo(pkg).slides.find((each) => each.sldId === slide);
  const xml = ref ? pkg.parts.get(ref.partName) : undefined;
  if (xml?.kind !== "xml") return undefined;
  const body = partMark(xml.xml);
  const notesName = ref?.notesPart ? equivalentPartName(pkg, ref.notesPart) : undefined;
  const notes = notesName ? pkg.parts.get(notesName) : undefined;
  if (!notes) return body;
  return `${body}\0${notes.kind === "xml" ? partMark(notes.xml) : toBase64(notes.bytes)}`;
};
const partMark = (xml: XmlPart): string => {
  const known = marks.get(xml);
  if (known) return known;
  const made = canonicalFingerprint(xml);
  marks.set(xml, made);
  return made;
};
/** A part's mark, kept while the part is: an edit makes a new part. */
const marks = new WeakMap<object, string>();
