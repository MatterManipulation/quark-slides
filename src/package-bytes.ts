// A deck's bytes, written so that every part a change didn't touch keeps the bytes it was read
// with. The engine's writer serializes each parsed part again, which is the same XML in other
// bytes (`<a/>` for `<a></a>`): a deck someone updates would differ in every slide.
import { strFromU8, unzipSync, zipSync } from "fflate";
import {
  mainPresentationPart,
  NS,
  normalizePartName,
  type PptxPackage,
  repairedPresentationRoot,
  writePptx,
} from "../engine/core/src/store/index.ts";
import { savedPictureParts } from "../engine/core/src/store/package/saved-pictures.ts";
import { repairTimingRoot } from "../engine/core/src/store/package/timing.ts";
import { repairTransitionRoot } from "../engine/core/src/store/package/transition-repair.ts";

/** A package as it was read, with each zip entry's bytes. The package is persistent: a part
 * no change touched is the same object in every later package. */
export interface Opened {
  readonly pkg: PptxPackage;
  readonly entries: Readonly<Record<string, Uint8Array>>;
}

export const opened = (pkg: PptxPackage, bytes: Uint8Array): Opened => ({
  pkg,
  entries: unzipSync(bytes),
});

/** `pkg` as `writePptx` writes it, putting back `from`'s bytes only for parts the save
 * projection kept and whose content it did not change (relationships, content types and
 * save-time repairs included). */
export function writeKeeping(from: Opened, pkg: PptxPackage): Uint8Array {
  const written = unzipSync(writePptx(pkg));
  const projected = savedPictureParts(pkg);
  const main = mainPresentationPart(pkg);
  const kept: Record<string, Uint8Array> = {};
  for (const [entry, bytes] of Object.entries(written)) {
    const normalized = normalizePartName(entry);
    const name = normalized.ok ? normalized.partName : `/${entry}`;
    const before = from.pkg.parts.get(name);
    const after = projected.get(name);
    const original = from.entries[entry];
    const unchanged =
      before !== undefined &&
      original !== undefined &&
      after === before &&
      (after.kind !== "xml" ||
        (name === main
          ? (repairedPresentationRoot(pkg) ?? after.xml.root) === after.xml.root
          : after.xml.root.ns === NS.p && after.xml.root.local === "sld"
            ? repairTransitionRoot(repairTimingRoot(after.xml.root)) === after.xml.root
            : true));
    kept[entry] = unchanged ? original : bytes;
  }
  return zipSync(kept);
}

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
