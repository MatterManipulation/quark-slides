// What hangs on a thing by relationship: a picture, a chart with its workbook, SmartArt's parts,
// an embedded file, a link. An edit carries it whole, as it is in the window's deck, and the
// backend gives it to a slide that lacks it. The clipboard's limits aren't asked again here:
// what comes from outside passed them as it was pasted.
import { sanitizeHref } from "@eigenpal/ooxml-core";
import { fromBase64, toBase64 } from "../engine/core/src/automation/commands/base64.ts";
import { CommandRefusal, type OpBatch } from "../engine/core/src/automation/commands/op-batch.ts";
import {
  addExternalRelationship,
  addOverride,
  addRelationship,
  freePartName,
  relativeTarget,
  xmlAttr,
} from "../engine/core/src/automation/commands/package-edits.ts";
import { diagramDrawingId, partFor, withDrawingId } from "../engine/core/src/editor/clipboard.ts";
import {
  attr,
  canonicalForm,
  contentTypeOf,
  elements,
  equivalentPartName,
  NS,
  type PptxPackage,
  presentationInfo,
  REL,
  type Relationship,
  relationshipsOf,
  relsPartName,
  serializeXmlPart,
  xmlPartOf,
} from "../engine/core/src/store/index.ts";
import { parseXmlPart } from "../engine/core/src/store/package/tree.ts";

/** One relationship: the address of a link, or the part it leads to with what hangs on that. A
 * window from before `type` was sent carries the bytes alone, a picture's or not (`typed`). */
export interface Carried {
  readonly base64: string;
  readonly contentType: string;
  readonly id?: string;
  readonly type?: string;
  readonly part?: string;
  readonly target?: string;
  readonly relationships?: readonly Carried[];
}
type Named = Carried & { readonly id: string };

const typeOf = (each: Carried) => each.type ?? REL.image;
/** Slides share a picture's or a film's part. Anything else is its thing's own. */
const isShared = (each: Carried) => /\/(image|audio|video|media|hdphoto)$/.test(typeOf(each));
export const isOwned = (each: Carried) => each.base64 !== "" && !isShared(each);
const isDiagram = (each: Carried) => typeOf(each).endsWith("/diagramData");
/** The deck's own parts, which are never carried: a link leads to the one that is there. */
const STRUCTURE =
  /\/(slide|slideLayout|slideMaster|theme|notesSlide|notesMaster|handoutMaster|officeDocument)$/;

/** Where an external relationship of `source` leads, as its file says: the engine reads no
 * address it wouldn't follow, as a workbook's on a disk. */
const addressOf = (pkg: PptxPackage, source: string, rel: Relationship): string => {
  const known = rel.externalTarget ?? rel.relativeTarget;
  if (known !== undefined) return known;
  const all = elements(xmlPartOf(pkg, relsPartName(source))?.root);
  const own = all.find((el) => attr(el, "Id") === rel.id);
  return attr(own, "Target") ?? "";
};
/** An address the engine lets a link have, a file's, or one beside the deck: never a script's. */
const isAddress = (text: string) =>
  text !== "" && (sanitizeHref(text).ok || /^(file:|[a-z]:[\\/])/i.test(text));

const carry = (pkg: PptxPackage, rel: Relationship, above: readonly string[]): Named => {
  const bare = { id: rel.id, type: rel.type, contentType: "", base64: "" };
  if (rel.external) return { ...bare, target: addressOf(pkg, above.at(-1) ?? "", rel) };
  const name = equivalentPartName(pkg, rel.target ?? "") ?? "";
  const part = pkg.parts.get(name);
  if (!part || STRUCTURE.test(rel.type) || above.includes(name)) return { ...bare, part: name };
  const bytes =
    part.kind === "binary" ? part.bytes : new TextEncoder().encode(serializeXmlPart(part.xml));
  return {
    ...bare,
    part: name,
    contentType: contentTypeOf(pkg, name) ?? "application/octet-stream",
    base64: toBase64(bytes),
    relationships: relationshipsOf(pkg, name).map((each) => carry(pkg, each, [...above, name])),
  };
};

/** What `ids` lead to on `part`, by id, with a diagram's saved drawing, which its data names. */
export const carriedOn = (
  pkg: PptxPackage,
  part: string,
  ids: ReadonlySet<string>,
): Record<string, Named> => {
  if (ids.size === 0) return {};
  const rels = relationshipsOf(pkg, part);
  const drawings = rels.flatMap((rel) =>
    ids.has(rel.id) && isDiagram({ ...rel, base64: "", contentType: "" }) && rel.target
      ? [diagramDrawingId(pkg, rel.target)]
      : [],
  );
  return Object.fromEntries(
    rels
      .filter(({ id }) => ids.has(id) || drawings.includes(id))
      .map((rel) => [rel.id, carry(pkg, rel, [part])]),
  );
};

/** What `each` is, to compare by, however its slide numbers it. A diagram's data is compared as
 * XML, but for the id of its saved drawing. */
export const leadOf = (each: Carried | undefined): string | undefined => {
  if (!each) return undefined;
  const text = isDiagram(each) ? new TextDecoder().decode(bytesOf(each)) : "";
  const read = text ? parseXmlPart(each.part ?? "", text) : undefined;
  const own = read?.ok
    ? canonicalForm(read.part.root).replace(/relId="[^"]*"/, "")
    : (each.target ?? (each.base64 || each.part));
  return [typeOf(each), own, ...(each.relationships ?? []).map(leadOf).sort()].join("\n");
};

/** `each` as an older window sent it, known again by its bytes in what is `there`. */
export const typed = (each: Carried, there: Carried | undefined): Carried =>
  each.type === undefined && there?.base64 === each.base64 ? there : each;

const bytesOf = (each: Carried) => fromBase64(each.base64) ?? new Uint8Array();

/** How deep what hangs on a thing goes: a chart, its drawing, a picture on that. */
const DEEPEST = 8;
const refuse = (what: string): never => {
  throw new CommandRefusal("errors.unsupported", what);
};

const isSlide = (pkg: PptxPackage, part: string | undefined) =>
  presentationInfo(pkg).slides.some(({ partName }) => partName === part);

/** The part `each` leads to in the deck: the one there for the deck's own and for shared bytes
 * it has, else a new one, named after the one it was. */
const partFrom = (
  batch: OpBatch,
  each: Carried,
  ids: ReadonlyMap<string, string>,
  depth = 0,
): string => {
  const { contentType, type = REL.image, part: named = "", id = "" } = each;
  if (depth > DEEPEST) return refuse("depth");
  if (STRUCTURE.test(type)) {
    const there = equivalentPartName(batch.pkg, named);
    const isGone = type === REL.slide && !isSlide(batch.pkg, there);
    return there === undefined || isGone ? refuse(type) : there;
  }
  // An older window says no type: only a picture's bytes tell what they are.
  if (!each.base64 || (each.type === undefined && !contentType.startsWith("image/")))
    return refuse(type);
  const [, stem = "/ppt/embeddings/part"] =
    /^(\/ppt\/(?:[\w-]+\/)+[\w-]*?)\d*\.\w+$/.exec(named) ?? [];
  const extension =
    /\.(?!rels$)(\w{1,8})$/i.exec(named)?.[1] ??
    /^image\/(?:x-)?(\w+)/.exec(contentType)?.[1] ??
    "bin";
  const bytes = bytesOf(each);
  if (isShared(each)) {
    const before = batch.ops.length;
    const name = partFor(batch, { id, type, extension, contentType, bytes, part: named });
    if (batch.ops.length > before && contentTypeOf(batch.pkg, name) !== contentType)
      addOverride(batch, name, contentType);
    return name;
  }
  const name = freePartName(batch, stem, `.${extension}`);
  const own = isDiagram(each) ? withDrawingId(name, bytes, ids) : bytes;
  batch.push({ op: "addPart", part: name, base64: toBase64(own) });
  if (contentTypeOf(batch.pkg, name) !== contentType) addOverride(batch, name, contentType);
  if (!each.relationships?.length) return name;
  const below = each.relationships.flatMap((rel) => {
    const outside = rel.target !== undefined;
    if (outside && !isAddress(rel.target)) return refuse("address");
    // What its own deck lacks, or what leads back up.
    if (!outside && !rel.base64 && !STRUCTURE.test(typeOf(rel))) return [];
    const at = outside ? rel.target : relativeTarget(name, partFrom(batch, rel, ids, depth + 1));
    const [as, kind, to] = [rel.id ?? "", typeOf(rel), at].map((text) => xmlAttr(text, "link"));
    return `<Relationship Id="${as}" Type="${kind}" Target="${to}"${outside ? ' TargetMode="External"' : ""}/>`;
  });
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="${NS.rel}">${below.join("")}</Relationships>`;
  batch.push({ op: "addPart", part: relsPartName(name), xml });
  return name;
};

/** Gives slide `part` each of `carried`: a new part for each that is owned. Answers their ids
 * there by the ids they came with, or undefined when one can't be placed: a link's slide is gone,
 * an older window didn't say what the bytes are, or the engine refuses it. */
export const place = (
  batch: OpBatch,
  part: string,
  carried: readonly Named[],
): Map<string, string> | undefined => {
  const ids = new Map<string, string>();
  try {
    // A diagram's data names its drawing's new id, so it comes last.
    for (const each of [...carried].sort((a, b) => Number(isDiagram(a)) - Number(isDiagram(b)))) {
      const type = typeOf(each);
      if (each.target !== undefined) {
        if (!isAddress(each.target)) refuse("address");
        ids.set(each.id, addExternalRelationship(batch, part, type, each.target));
        continue;
      }
      const target = partFrom(batch, each, ids);
      const same = relationshipsOf(batch.pkg, part).find(
        (rel) => rel.target === target && rel.type === type,
      );
      ids.set(each.id, same?.id ?? addRelationship(batch, part, type, target));
    }
  } catch (error) {
    if (error instanceof CommandRefusal) return undefined;
    throw error;
  }
  return ids;
};
