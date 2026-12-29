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

import { toBase64 } from "../engine/core/src/automation/commands/base64.ts";
import { OpBatch } from "../engine/core/src/automation/commands/op-batch.ts";
import {
  partWithoutEditorMarks,
  withoutStructureMarks,
} from "../engine/core/src/automation/commands/table-edit-marks.ts";
import { cNvPrOf, isShape, shapesIn } from "../engine/core/src/automation/targets.ts";
import {
  attr,
  canonicalFingerprint,
  type Element,
  elements,
  equivalentPartName,
  type NodeSpec,
  NS,
  type PptxOp,
  type PptxPackage,
  presentationInfo,
  REL,
  shapeTreeOf,
  specOf,
  type XmlPart,
} from "../engine/core/src/store/index.ts";
import { relationshipById } from "../engine/core/src/store/package/package.ts";
import { bytesFingerprint } from "../engine/core/src/store/package/serialize.ts";

import { type Carried, carriedOn, isOwned, leadOf, place, typed } from "./carried.js";

/** Which part of a thing an edit sets: its text body, its place and size, or all of it. */
export type Aspect = "text" | "box" | "whole";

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
  readonly media?: Readonly<Record<string, Carried>>;
  readonly expectMedia?: Readonly<Record<string, Carried>>;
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
  | "taken";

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

/** Whether `now` (on `part` of `pkg`) matches `expected` (whose relationships are carried in
 * `expectedMedia`, falling back to `pkg`). */
export const sameSpec = (
  pkg: PptxPackage,
  part: string,
  now: NodeSpec | null | undefined,
  expected: NodeSpec | null | undefined,
  expectedMedia?: Readonly<Record<string, Carried>>,
): boolean => {
  const live = {
    ...(expected ? mediaOf(pkg, part, expected) : {}),
    ...(now ? mediaOf(pkg, part, now) : {}),
  };
  return (
    specKeyWithMedia(now, (rId) => leadOf(live[rId])) ===
    specKeyWithMedia(expected, (rId) =>
      leadOf(expectedMedia?.[rId] ? typed(expectedMedia[rId], live[rId]) : live[rId]),
    )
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

/** What `spec` names on `part` by relationship, for a window's edit to carry. */
const mediaOf = (pkg: PptxPackage, part: string, spec: NodeSpec) =>
  carriedOn(pkg, part, rIdsOf(spec));

/** An element as an edit carries it: without the engine's mark of a table whose rows, columns or
 * merges changed. The mark is for rooms that mix edits of one table's cells; here a table goes
 * whole, and each store that opens drops it. */
const written = (el: Element): NodeSpec => withoutStructureMarks(specOf(el));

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
        const to = written(el);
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
        const to = b ? written(b) : null;
        if (specKey(a ? written(a) : null) === specKey(to)) continue;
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
  return el ? written(el) : null;
}

/** Gives the slide what `edit` carries that it lacks, and the edit's part with the ids those have
 * there: undefined when something can't be placed. A new thing never shares another's chart,
 * diagram or embedded file: it gets its own. */
const placeMedia = (
  batch: OpBatch,
  part: string,
  edit: ThingEdit,
  spec: NodeSpec,
  isNew: boolean,
): NodeSpec | undefined => {
  const media = Object.entries(edit.media ?? {});
  if (media.length === 0) return spec;
  const there = carriedOn(batch.pkg, part, new Set(media.map(([id]) => id)));
  const carried = media.map(([id, each]) => ({ ...typed(each, there[id]), id }));
  const tree = isNew && carried.some(isOwned) ? shapeTreeOf(batch.pkg, part) : undefined;
  const named = tree ? rIdsOf(specOf(tree)) : new Set<string>();
  const lacks = new Set(carried.filter((each) => leadOf(there[each.id]) !== leadOf(each)));
  // The parts of a diagram name each other, so what is owned is placed together.
  const anew = carried.some((each) => isOwned(each) && (lacks.has(each) || named.has(each.id)));
  const renamed = place(
    batch,
    part,
    carried.filter((each) => lacks.has(each) || (anew && isOwned(each))),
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
  const to = edit.to ? placeMedia(batch, part, edit, edit.to, !found) : null;
  if (to === undefined) return "taken";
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

/** A slide's part marked without its relationship ids, and those ids in order: an element's by
 * their attributes' names, as the mark takes them. Kept while the part is. */
const linksOf = (xml: XmlPart): Links => {
  const known = links.get(xml);
  if (known) return known;
  const ids: string[] = [];
  const blank = (el: Element): Element => {
    const named = el.attrs.filter((a) => a.ns === NS.r);
    ids.push(...named.sort((a, b) => (a.local < b.local ? -1 : 1)).map((a) => a.value));
    return {
      ...el,
      attrs: named.length
        ? el.attrs.map((a) => (a.ns === NS.r ? { ...a, value: "" } : a))
        : el.attrs,
      children: el.children.map((child) => (child.type === "text" ? child : blank(child))),
    };
  };
  const made = { mark: partMark({ ...xml, root: blank(xml.root) }), ids };
  links.set(xml, made);
  return made;
};
interface Links {
  readonly mark: string;
  readonly ids: readonly string[];
}
const links = new WeakMap<XmlPart, Links>();

/** What the relationship `id` of a slide leads to: a picture by its bytes, else the id itself. */
const linkMark = (pkg: PptxPackage, part: string, id: string): string => {
  const rel = relationshipById(pkg, part, id);
  const name = rel?.type === REL.image && rel.target && equivalentPartName(pkg, rel.target);
  const picture = name ? pkg.parts.get(name) : undefined;
  return picture?.kind === "binary" ? pictureMark(picture.bytes) : id;
};

const SAMPLES = 16;
const SAMPLE_BYTES = 1024;
/** A picture by its length and samples from its start to its end, so a deck of large photos opens
 * as fast; a small one whole. A large one of the very same length that differs only between the
 * samples is missed: a photo saved anew has another length. Kept while its bytes are. */
const pictureMark = (bytes: Uint8Array): string => {
  const known = marks.get(bytes);
  if (known) return known;
  let read = bytes;
  if (bytes.length > SAMPLES * SAMPLE_BYTES) {
    read = new Uint8Array(SAMPLES * SAMPLE_BYTES);
    for (let n = 0; n < SAMPLES; n++) {
      const from = Math.floor((n * (bytes.length - SAMPLE_BYTES)) / (SAMPLES - 1));
      read.set(bytes.subarray(from, from + SAMPLE_BYTES), n * SAMPLE_BYTES);
    }
  }
  const made = `${bytes.length} ${bytesFingerprint(read)}`;
  marks.set(bytes, made);
  return made;
};

/** A slide's own part and speaker notes as written, which any change of either moves: what an
 * Undo of a slide's deletion or duplication checks. A picture counts by its bytes, not by its
 * relationship id: the window and the backend each number a new one. Undefined for a slide the
 * deck doesn't have. */
export const slideMark = (pkg: PptxPackage, slide: string): string | undefined => {
  const ref = presentationInfo(pkg).slides.find((each) => each.sldId === slide);
  const xml = ref ? pkg.parts.get(ref.partName) : undefined;
  if (xml?.kind !== "xml") return undefined;
  const { mark, ids } = linksOf(xml.xml);
  const body = [mark, ...ids.map((id) => linkMark(pkg, xml.partName, id))].join(" ");
  const notesName = ref?.notesPart ? equivalentPartName(pkg, ref.notesPart) : undefined;
  const notes = notesName ? pkg.parts.get(notesName) : undefined;
  if (!notes) return body;
  return `${body}\0${notes.kind === "xml" ? partMark(notes.xml) : bytesFingerprint(notes.bytes)}`;
};
const partMark = (xml: XmlPart): string => {
  const known = marks.get(xml);
  if (known) return known;
  const made = canonicalFingerprint(partWithoutEditorMarks(xml));
  marks.set(xml, made);
  return made;
};
/** Every slide's mark by its id: the backend sends a version's, the window compares its own. */
export const slideMarks = (pkg: PptxPackage): Record<string, string> =>
  Object.fromEntries(
    presentationInfo(pkg).slides.flatMap(({ sldId }) => {
      const mark = slideMark(pkg, sldId);
      return mark === undefined ? [] : [[sldId, mark]];
    }),
  );
/** A part's mark, kept while the part is: an edit makes a new part. */
const marks = new WeakMap<object, string>();
