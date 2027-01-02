// What an agent is shown of slides: one large, or up to eight on one sheet, which the page draws
// from a package. A package never changes, so none of it needs the library's lane.
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import * as Effect from "effect/Effect";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import type { PptxPackage } from "../engine/core/src/store/index.ts";
import { keepPictures } from "./decks.js";
import { SlideDrawFailed, SlideNotFound } from "./errors.js";
import { SlidesLibrary } from "./library.js";
import { INLINE_MOST, LOOK_WIDTH, type makePages, slideSvg } from "./look.js";
import { fingerprintOf, flatten, slideById, thingsOf } from "./reads.js";

/** How wide each slide of a sheet is drawn, how many go across, and the pixels between them. */
const SHEET_WIDTH = 640;
const SHEET_ACROSS = 2;
const SHEET_GAP = 8;
/** The tallest picture, in pixels: a taller one is drawn smaller whole, as models take no more
 * each way in a conversation of many pictures. */
const TALLEST = 2000;
/** Past this many bytes as a PNG, a picture comes as a JPEG: photos, which look the same. */
const PNG_MOST = 1024 * 1024;
/** The largest picture attached: Matter refuses a whole answer past 4 MiB, in which a picture is
 * a third larger than its bytes. */
const ATTACH_MOST = 2.5 * 1024 * 1024;
/** The most things one note names: an answer's text is at most 64 KiB. */
const NAMED_MOST = 20;
const named = (things: readonly string[]) => {
  const more = things.length - NAMED_MOST;
  return `${things.slice(0, NAMED_MOST).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};
/** The kinds of thing a picture of a slide draws as a placeholder. */
const PLACEHELD = new Set(["chart", "diagram", "ole", "media"]);

type Pages = Pick<Effect.Success<typeof makePages>, "draw">;
type Painted = NonNullable<ReturnType<typeof slideSvg>>;

/** Slides' pictures as one, two across in the order given. */
export const sheetOf = (slides: readonly [Painted, ...Painted[]]) => {
  const [{ width: across, height: down }] = slides;
  const width = slides.length > 1 ? SHEET_ACROSS * (across + SHEET_GAP) - SHEET_GAP : across;
  const height = Math.ceil(slides.length / SHEET_ACROSS) * (down + SHEET_GAP) - SHEET_GAP;
  const scale = Math.min(1, TALLEST / height);
  const placed = slides.map(({ svg }, at) => {
    const x = (at % SHEET_ACROSS) * (across + SHEET_GAP);
    const y = Math.floor(at / SHEET_ACROSS) * (down + SHEET_GAP);
    // White under each, which shows through a see-through background.
    const paper = `<rect x="${x}" y="${y}" width="${across}" height="${down}" fill="#fff"/>`;
    return paper + svg.replace(/^<svg/, `<svg x="${x}" y="${y}"`);
  });
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#808080"/>${placed.join("")}</svg>`,
    fonts: [...new Map(slides.flatMap((s) => s.fonts.map((font) => [font.family, font]))).values()],
    pictures: [...new Map(slides.flatMap((s) => s.pictures.map((one) => [one.ref, one]))).values()],
    width: Math.max(1, Math.round(width * scale)),
    height: Math.round(height * scale),
  };
};

/** The slides `ids` of `pkg` as one picture to attach, and `notes`: what to know of them
 * besides, each sentence after a space. */
export const drawSlides = Effect.fn(function* (
  pages: Pages,
  pkg: PptxPackage,
  ids: readonly string[],
) {
  const library = yield* SlidesLibrary;
  const measurer = yield* library.measurer;
  const host = createStoreAutomationHost(openStore(pkg), { measurer });
  const many = ids.length > 1;
  // A folder of its own, as an export's: the deck's goes with the deck.
  const media = library.folder(`look-${randomUUID()}`);
  const painted: Painted[] = [];
  const slides: { id: string; number: number; fingerprint: string }[] = [];
  const overflowing: string[] = [];
  const missing: string[] = [];
  let placeheld = false;
  const image = yield* Effect.gen(function* () {
    for (const [at, slide] of ids.entries()) {
      // Each slide takes the process a while: what waits goes between them.
      yield* Effect.yieldNow;
      const found = slideById(host, slide);
      const svg =
        found &&
        slideSvg(pkg, found.number - 1, measurer, media, many ? SHEET_WIDTH : LOOK_WIDTH, {
          idPrefix: `look${at}`,
          inline: INLINE_MOST / ids.length,
        });
      if (!svg) return yield* new SlideNotFound({ slide });
      yield* keepPictures(svg.files);
      painted.push(svg);
      const { id, number, handle } = found;
      slides.push({ id, number, fingerprint: fingerprintOf(pkg, id) ?? "" });
      const on = many ? ` of slide ${id}` : "";
      for (const thing of flatten(thingsOf(host, handle, { measures: true }))) {
        placeheld ||= PLACEHELD.has(thing.type);
        if (thing.missing) missing.push(`thing ${thing.id}${on}`);
        if (thing.overflows) overflowing.push(`thing ${thing.id}${on} (${thing.overflows})`);
      }
    }
    const [first, ...rest] = painted;
    if (!first) return yield* new SlideNotFound({ slide: "" });
    return yield* pages.draw({ ...sheetOf([first, ...rest]), pngMost: PNG_MOST });
  }).pipe(Effect.ensuring(Effect.promise(() => rm(media, { recursive: true, force: true }))));
  if (image.length > ATTACH_MOST)
    return yield* new SlideDrawFailed({ reason: "the picture is too large to send" });
  return {
    part: { image, mimeType: image[0] === 0xff ? "image/jpeg" : "image/png" },
    slides,
    notes: [
      many ? " For small text, look at one slide." : "",
      placeheld
        ? " Charts, diagrams and media show as placeholders here; PowerPoint draws them."
        : "",
      missing.length
        ? ` The picture file is missing for ${named(missing)}: give it one with replacePicture.`
        : "",
      overflowing.length
        ? ` Text overflows ${named(overflowing)}, or will in PowerPoint, which may set it a little wider than this picture: shorten it or give the box more room.`
        : "",
    ].join(""),
  };
});
