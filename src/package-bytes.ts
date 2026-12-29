// A deck's bytes, written so that every part a change didn't touch keeps the bytes it was read
// with. The engine's writer serializes each parsed part again, which is the same XML in other
// bytes (`<a/>` for `<a></a>`): a deck someone updates would differ in every slide.
import { crc32 } from "node:zlib";
import { packedEntries, type ZipContent } from "@eigenpal/ooxml-core";
import { strFromU8, unzipSync } from "fflate";
import {
  normalizePartName,
  type PackagePart,
  type PptxPackage,
  writePptx,
} from "../engine/core/src/store/index.ts";

/** A package as it was read or last saved, with each part's entry in that file, or the one from
 * before if that file has the part written otherwise. The package is persistent: a part no change
 * touched is the same object in every later package. */
export interface Opened {
  readonly pkg: PptxPackage;
  readonly entries: ReadonlyMap<string, ZipContent>;
}

/** Entries stay compressed, so a save copies them. One whose data doesn't match the size and
 * checksum its file gives is kept as the bytes it was read as, and written anew. */
export const opened = (pkg: PptxPackage, bytes: Uint8Array): Opened => {
  const held = (entry: string) => {
    const name = normalizePartName(entry);
    const part = name.ok ? pkg.parts.get(name.partName) : undefined;
    return part?.kind === "binary" ? part.bytes : undefined;
  };
  // Not the binary parts, which the package holds already, nor folders, which aren't parts.
  const read = unzipSync(bytes, { filter: ({ name }) => !name.endsWith("/") && !held(name) });
  const entries = new Map<string, ZipContent>();
  for (const [entry, packed] of packedEntries(bytes)) {
    const name = normalizePartName(entry);
    if (!name.ok) continue;
    const data = held(entry) ?? read[entry];
    const sound = data.length === packed.size && crc32(data) === packed.crc;
    entries.set(name.partName, sound ? packed : data);
  }
  return { pkg, entries };
};

/** `pkg` as `writePptx` writes it, with `from`'s entry for each part that is still the one
 * `from` had: neither serialized nor compressed again. `saved` is what the next save starts from. */
export const writeKeeping = (
  from: Opened,
  pkg: PptxPackage,
): { readonly bytes: Uint8Array; readonly saved: Opened } => {
  // The parts as written, which aren't all `pkg`'s: a picture no slide shows is left out, with
  // its relationship and content type, and `pkg` keeps them for when it comes back.
  const parts = new Map<string, PackagePart>();
  const bytes = writePptx(pkg, (part) => {
    parts.set(part.partName, part);
    return from.pkg.parts.get(part.partName) === part ? from.entries.get(part.partName) : undefined;
  });
  const entries = new Map<string, ZipContent>();
  for (const [entry, packed] of packedEntries(bytes)) {
    const name = normalizePartName(entry);
    if (name.ok) entries.set(name.partName, packed);
  }
  // An XML part of `pkg` written otherwise keeps the entry it had, copied so the old file can go.
  // A picture left out has none: it is packed again from its bytes.
  for (const [name, part] of from.pkg.parts) {
    const had = from.entries.get(name);
    if (part.kind !== "xml" || !had || parts.get(name) === part || pkg.parts.get(name) !== part)
      continue;
    parts.set(name, part);
    entries.set(name, "compressed" in had ? { ...had, compressed: had.compressed.slice() } : had);
  }
  return { bytes, saved: { pkg: { parts }, entries } };
};

/** Whether `bytes` is a zip whose content types name a template's main part. */
export const isTemplate = (bytes: Uint8Array): boolean => {
  try {
    const types = unzipSync(bytes, { filter: (file) => file.name === "[Content_Types].xml" });
    const xml = types["[Content_Types].xml"];
    return xml !== undefined && /presentationml\.template\.main\+xml/.test(strFromU8(xml));
  } catch {
    return false;
  }
};
