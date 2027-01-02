// A picture of a slide. The backend lays the slide out with HarfBuzz and paints it as SVG,
// as the engine's own slide export does (`editor/export-image.ts`), its pictures as files
// beside the deck that the page fetches and puts inline: a slide of large photos is far more
// than a call's answer or a state carries;
// the process has no canvas, so Matter's page draws the SVG to a PNG: each ask waits in
// `Pages.asks` until the window's Controller answers it, as Draw's pictures do.
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { State } from "@matter/sdk/backend";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { resolveSlide } from "../engine/core/src/cascade/index.ts";
import { layoutSlide } from "../engine/core/src/layout/index.ts";
// From their own modules: the output lane's index also holds the page's font loading.
import { paintSlide } from "../engine/core/src/output/paint.ts";
import {
  createSvgDocument,
  elementsWithAttribute,
  serializeSvgElement,
} from "../engine/core/src/output/svg-document.ts";
import { type PptxPackage, relTarget } from "../engine/core/src/store/index.ts";
import { PageUnanswered, SlideDrawFailed } from "./errors.js";
import type { SvgPicture } from "./model.js";
import { Pages, type PictureAsk } from "./service.js";
import { fileOfFace, type Measurer } from "./text.js";

/** How wide a picture is drawn, in pixels; its height follows the slide. */
export const LOOK_WIDTH = 1280;
/** How long a picture waits for the page. */
const PICTURE_WAIT = "30 seconds";
/** The largest picture the page may hand back. */
const PICTURE_MAX_BYTES = 8 * 1024 * 1024;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
};

/** How many bytes of pictures a slide's SVG carries inline; past them, pictures go as files.
 * Inline, a picture draws wherever the SVG goes (another computer's list of decks); as a file,
 * only where the deck's computer's files are read. A call's answer is 4 MB at most. */
export const INLINE_MOST = 2 * 1024 * 1024;

/** How an SVG names a picture kept as a file: this and the picture's name. The window resolves
 * only the names `slideSvg` lists in `pictures`, never one it finds in the SVG. */
export const PICTURE_FILE = "slides-file:";

/** A picture of a slide's SVG, to be written at `path` before the SVG is drawn. */
export interface PictureFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** Each picture's file name: its bytes' hash, worked out once per part's bytes. */
const named = new WeakMap<Uint8Array, string>();
const nameOf = (bytes: Uint8Array) => {
  const known = named.get(bytes);
  if (known) return known;
  const made = createHash("sha256").update(bytes).digest("hex");
  named.set(bytes, made);
  return made;
};

/** Slide `index` of `pkg` as an SVG standing alone but for its fonts, which it names by face
 * id, and its pictures past `INLINE_MOST`, which it names as files in `folder`
 * (`PICTURE_FILE`): the page inlines both. A picture of another type (a metafile) draws as the engine's placeholder. */
export function slideSvg(
  pkg: PptxPackage,
  index: number,
  measurer: Measurer,
  folder: string,
  width = LOOK_WIDTH,
  /** What its ids start with, so slides in one SVG don't share any; and the bytes it may carry. */
  { idPrefix = "look", inline = INLINE_MOST } = {},
) {
  const slide = resolveSlide(pkg, index);
  if (!slide) return undefined;
  const layout = layoutSlide(slide, measurer);
  const height = Math.max(1, Math.round((width * layout.slide.height) / layout.slide.width));
  const files = new Map<string, Uint8Array>();
  const pictures = new Map<string, SvgPicture>();
  const encoded = new Map<Uint8Array, string>();
  const inlined = new Map<string, { readonly mime: string; readonly bytes: Uint8Array }>();
  const charged = new Map<string, number>();
  let room = inline;
  const fileRef = (mime: string, bytes: Uint8Array) => {
    const path = join(folder, nameOf(bytes));
    const ref = `${PICTURE_FILE}${nameOf(bytes)}`;
    files.set(path, bytes);
    pictures.set(ref, { ref, mime, path });
    return ref;
  };
  const svg = paintSlide(createSvgDocument(), layout, {
    images: (source, rId) => {
      const target = relTarget(pkg, source, rId);
      const part = target ? pkg.parts.get(target) : undefined;
      const mime = MIME[(target ?? "").split(".").at(-1)?.toLowerCase() ?? ""];
      if (part?.kind !== "binary" || !mime) return undefined;
      if (part.bytes.length <= room) {
        room -= part.bytes.length;
        let url = encoded.get(part.bytes);
        if (!url) {
          url = `data:${mime};base64,${Buffer.from(part.bytes).toString("base64")}`;
          encoded.set(part.bytes, url);
          inlined.set(url, { mime, bytes: part.bytes });
        }
        charged.set(url, (charged.get(url) ?? 0) + 1);
        return url;
      }
      return fileRef(mime, part.bytes);
    },
    idPrefix,
    hitTargets: false,
  });
  // A tiled fill repeats one returned URL across several <image> elements: charge every extra
  // emitted use against the remaining inline budget too, moving overflow uses to files.
  const emitted = new Map<string, number>();
  for (const el of elementsWithAttribute(svg, "href")) {
    const href = el.getAttribute("href");
    const entry = href ? inlined.get(href) : undefined;
    if (!href || !entry) continue;
    const count = (emitted.get(href) ?? 0) + 1;
    emitted.set(href, count);
    if (count <= (charged.get(href) ?? 0)) continue;
    if (entry.bytes.length <= room) {
      room -= entry.bytes.length;
    } else {
      el.setAttribute("href", fileRef(entry.mime, entry.bytes));
    }
  }
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  const fonts = new Map<string, string>();
  for (const el of elementsWithAttribute(svg, "font-family")) {
    const id = (el.getAttribute("font-family") ?? "").split(",")[0]?.trim() ?? "";
    const file = fileOfFace(measurer, id);
    if (file) fonts.set(id, file);
  }
  return {
    svg: serializeSvgElement(svg),
    fonts: [...fonts].map(([family, file]) => ({ family, file })),
    width,
    height,
    files: [...files].map(([path, bytes]): PictureFile => ({ path, bytes })),
    pictures: [...pictures.values()],
  };
}

/** The page's picture as bytes, or why it isn't one. */
export const pictureOf = (png: string): Uint8Array | string => {
  const data = new Uint8Array(Buffer.from(png, "base64"));
  if (data.length > PICTURE_MAX_BYTES) return "a picture too large";
  if (![PNG, JPEG].some((type) => type.every((byte, index) => data[index] === byte)))
    return "a picture that isn't a PNG or JPEG";
  return data;
};

/** The asks waiting on the page, and the answer each waits for. */
export const makePages = Effect.gen(function* () {
  const asks = yield* State.memory(Pages.asks, { pictures: [] });
  const waiting = yield* Ref.make<
    ReadonlyMap<string, Deferred.Deferred<Uint8Array, SlideDrawFailed>>
  >(new Map());
  const settle = (
    id: string,
    done: (answer: Deferred.Deferred<Uint8Array, SlideDrawFailed>) => Effect.Effect<boolean>,
  ) =>
    Effect.flatMap(Ref.get(waiting), (all) => {
      const answer = all.get(id);
      return answer ? Effect.asVoid(done(answer)) : Effect.void;
    });

  /** The picture of `slide`, drawn by the page, or a coded failure when it fails or times out. */
  const draw = (slide: Omit<PictureAsk, "id">) =>
    Effect.gen(function* () {
      const id = randomUUID();
      const answer = yield* Deferred.make<Uint8Array, SlideDrawFailed>();
      return yield* Effect.acquireUseRelease(
        Effect.andThen(
          Ref.update(waiting, (all) => new Map(all).set(id, answer)),
          asks.change((draft) => {
            draft.pictures.push({
              id,
              ...slide,
              fonts: [...slide.fonts],
              pictures: [...slide.pictures],
            });
          }),
        ),
        () =>
          Deferred.await(answer).pipe(
            Effect.timeoutOrElse({
              duration: PICTURE_WAIT,
              orElse: () => Effect.fail(new PageUnanswered()),
            }),
          ),
        () =>
          Effect.andThen(
            Ref.update(waiting, (all) => {
              const left = new Map(all);
              left.delete(id);
              return left;
            }),
            asks.change((draft) => {
              draft.pictures = draft.pictures.filter((each) => each.id !== id);
            }),
          ),
      );
    });

  return {
    draw,
    handlers: {
      asks,
      drew: ({ ask, png }: { ask: string; png: string }) =>
        settle(ask, (answer) => {
          const picture = pictureOf(png);
          return typeof picture === "string"
            ? Deferred.fail(
                answer,
                new SlideDrawFailed({ reason: `Matter's window answered ${picture}` }),
              )
            : Deferred.succeed(answer, picture);
        }),
      failed: ({ ask, message }: { ask: string; message: string }) =>
        settle(ask, (answer) =>
          Deferred.fail(
            answer,
            new SlideDrawFailed({ reason: message.slice(0, 500) || "drawing failed" }),
          ),
        ),
    },
  };
});
