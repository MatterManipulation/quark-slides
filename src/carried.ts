// What hangs on a thing by relationship: a picture, a chart with its workbook, SmartArt's parts,
// an embedded file, a link. An edit carries it whole, as it is in the window's deck, and the
// backend gives it to a slide that lacks it. The clipboard's limits aren't asked again here:
// what comes from outside passed them as it was pasted.
import { fromBase64, toBase64 } from "../engine/core/src/automation/commands/base64.ts";
import type { OpBatch } from "../engine/core/src/automation/commands/op-batch.ts";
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
  canonicalForm,
  contentTypeOf,
  equivalentPartName,
  NS,
  type PptxPackage,
  presentationInfo,
  REL,
  type Relationship,
  relationshipsOf,
  relsPartName,
  serializeXmlPart,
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

const carry = (pkg: PptxPackage, rel: Relationship, above: readonly string[]): Named => {
  const bare = { id: rel.id, type: rel.type, contentType: "", base64: "" };
  if (rel.external) return { ...bare, target: rel.externalTarget ?? rel.relativeTarget ?? "" };
  const name = equivalentPartName(pkg, rel.target ?? "") ?? "";
  const part = pkg.parts.get(name);
  if (!part || rel.type === REL.slide || above.includes(name)) return { ...bare, part: name };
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

/** Gives slide `part` each of `carried`: a new part for each that is owned. Answers their ids
 * there by the ids they came with, or undefined when one can't be placed: a link's slide is gone,
 * or an older window didn't say what the bytes are. */
export const place = (
  batch: OpBatch,
  part: string,
  carried: readonly Named[],
): Map<string, string> | undefined => {
  const ids = new Map<string, string>();
  const slides = new Set(presentationInfo(batch.pkg).slides.map(({ partName }) => partName));
  const partOf = (each: Carried): string | undefined => {
    if (!each.base64) return slides.has(each.part ?? "") ? each.part : undefined;
    if (each.type === undefined && !each.contentType.startsWith("image/")) return undefined;
    // An older window names no part: its content type tells the extension.
    const [, stem = "", dot = ""] = /^(.*?)\d*(\.\w+)?$/.exec(each.part ?? "") ?? [];
    const extension = dot.slice(1) || (/^image\/(\w+)/.exec(each.contentType)?.[1] ?? "bin");
    const { contentType, type = REL.image, part: named = "", id = "" } = each;
    const bytes = bytesOf(each);
    let name: string;
    if (isShared(each))
      name = partFor(batch, { id, type, extension, contentType, bytes, part: named });
    else {
      name = freePartName(batch, stem, `.${extension}`);
      const own = isDiagram(each) ? withDrawingId(name, bytes, ids) : bytes;
      batch.push({ op: "addPart", part: name, base64: toBase64(own) });
    }
    if (contentTypeOf(batch.pkg, name) !== contentType) addOverride(batch, name, contentType);
    if (!each.relationships?.length || isShared(each)) return name;
    const below = each.relationships.flatMap((rel) => {
      const target = rel.target ?? partOf(rel);
      if (target === undefined) return [];
      const at = rel.target === undefined ? relativeTarget(name, target) : target;
      const mode = rel.target === undefined ? "" : ' TargetMode="External"';
      const said = [rel.id ?? "", typeOf(rel), at].map((text) => xmlAttr(text, "relationship"));
      return [`<Relationship Id="${said[0]}" Type="${said[1]}" Target="${said[2]}"${mode}/>`];
    });
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="${NS.rel}">${below.join("")}</Relationships>`;
    batch.push({ op: "addPart", part: relsPartName(name), xml });
    return name;
  };
  // A diagram's data names its drawing's new id, so it comes last.
  for (const each of [...carried].sort((a, b) => Number(isDiagram(a)) - Number(isDiagram(b)))) {
    if (each.target !== undefined) {
      ids.set(each.id, addExternalRelationship(batch, part, typeOf(each), each.target));
      continue;
    }
    const target = partOf(each);
    if (target === undefined) return undefined;
    const same = relationshipsOf(batch.pkg, part).find(
      (rel) => rel.target === target && rel.type === typeOf(each),
    );
    ids.set(each.id, same?.id ?? addRelationship(batch, part, typeOf(each), target));
  }
  return ids;
};
