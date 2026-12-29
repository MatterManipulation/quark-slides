// Slides painted by the window itself, from a package it holds, for what isn't the editor: a
// slide show, a version to compare, a deck held in another quark's tile. The editor's own
// layout and paint, with the window's measurer, so they draw as the editor does.
import { resolveSlide } from "../engine/core/src/cascade/index.ts";
import { layoutSlide } from "../engine/core/src/layout/index.ts";
import { paintSlide } from "../engine/core/src/output/paint.ts";
import { type PptxPackage, relTarget } from "../engine/core/src/store/index.ts";
import { pageMeasurer } from "./fonts.js";

const MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
};

/** One link per picture's bytes while a package holds them: a slide painted again reuses it, and
 * a closed show's or version's pictures are let go with it. */
const urls = new WeakMap<Uint8Array, string>();
const gone = new FinalizationRegistry<string>((url) => URL.revokeObjectURL(url));
const urlOf = (bytes: Uint8Array, mime: string) => {
  const have = urls.get(bytes);
  if (have) return have;
  const made = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
  urls.set(bytes, made);
  gone.register(bytes, made);
  return made;
};

let painted = 0;

/** Slide `index` of `pkg` as an SVG element, drawn to fill its box; undefined for a slide the
 * package hasn't. */
export async function paintedSlide(
  pkg: PptxPackage,
  index: number,
): Promise<SVGSVGElement | undefined> {
  const measurer = await pageMeasurer();
  const slide = resolveSlide(pkg, index);
  if (!slide) return undefined;
  const layout = layoutSlide(slide, measurer);
  painted += 1;
  const svg = paintSlide(document, layout, {
    images: (source, rId) => {
      const target = relTarget(pkg, source, rId);
      const part = target ? pkg.parts.get(target) : undefined;
      const mime = MIME[(target ?? "").split(".").at(-1)?.toLowerCase() ?? ""];
      return part?.kind === "binary" && mime ? urlOf(part.bytes, mime) : undefined;
    },
    idPrefix: `slides-paint-${painted}`,
    hitTargets: false,
  });
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}
