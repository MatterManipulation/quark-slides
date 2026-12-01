// A deck written out: as a `.pptx`, its file as it is, which is also kept as a version; or as
// pictures of its slides, PNGs the page draws as it draws a look.
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import * as Effect from "effect/Effect";
import { presentationInfo } from "../engine/core/src/store/index.ts";
import { deckFile, keepPictures, keepVersion, liveOf, mediaFolder, type Open } from "./decks.js";
import { diskPath } from "./disk-path.js";
import { ExportUnfit, FileExists, FileUnwritable, SlideNotFound } from "./errors.js";
import { SlidesLibrary } from "./library.js";
import { type makePages, slideSvg } from "./look.js";
import type { AgentRecord, DeckRecord } from "./model.js";

type Pages = Effect.Success<typeof makePages>;

const isThere = (path: string) =>
  Effect.promise(() =>
    stat(path).then(
      (found) => (found.isDirectory() ? ("folder" as const) : ("file" as const)),
      () => undefined,
    ),
  );

/** How a file is written over: `replace`, and for an agent's call `asks`, the person's yes
 * to the files there by name, asked before the library's lane is taken. */
interface Over<E, R> {
  readonly replace?: boolean;
  readonly asks?: (files: readonly string[]) => Effect.Effect<void, E, R>;
}

/** Writes `deck` to `path`, over a file there only with `replace`, and answers the version
 * it is: a new one unless the latest is the same. */
export const exportTo = Effect.fn(function* <E = never, R = never>(
  deck: DeckRecord,
  to: { path: string } & Over<E, R>,
  by: string,
  agent?: AgentRecord,
) {
  const { path } = to;
  yield* diskPath(path);
  if (to.replace && to.asks && (yield* isThere(path)) === "file") yield* to.asks([path]);
  const { folder, serial } = yield* SlidesLibrary;
  return yield* serial(
    Effect.gen(function* () {
      const there = yield* isThere(path);
      if (there && !to.replace) return yield* new FileExists({ path });
      const version = yield* keepVersion(deck, {
        reason: "export",
        by,
        reuse: true,
        ...(agent ? { agent } : {}),
      });
      yield* Effect.tryPromise({
        try: () => copyFile(deckFile(folder(deck.id)), path),
        catch: (cause) => new FileUnwritable({ path, cause }),
      });
      const info = yield* Effect.tryPromise({
        try: () => stat(path),
        catch: (cause) => new FileUnwritable({ path, cause }),
      });
      return { version: version.n, bytes: info.size };
    }),
  );
});

/** Writes pictures of `deck`'s slides: the slide `to.slide` as the `.png` at `to.path`, or
 * every slide into the folder `to.path` as `01.png`, `02.png`…, over files there only with
 * `replace`. Answers how many it wrote. Each is drawn from the deck as it was when asked. */
export const exportPictures = Effect.fn(function* <E = never, R = never>(
  open: Open,
  pages: Pages,
  deck: DeckRecord,
  to: { path: string; slide?: string } & Over<E, R>,
) {
  const { path } = to;
  yield* diskPath(path);
  const one = to.slide !== undefined;
  const png = extname(path).toLowerCase() === ".png";
  if (one !== png)
    return yield* new ExportUnfit({
      need: one
        ? "With a slide, give the path of a .png file to write."
        : "Without a slide, give a folder for every slide's picture; with one, a .png file.",
    });
  const { serial, measurer, folder } = yield* SlidesLibrary;
  const slides = yield* serial(
    Effect.gen(function* () {
      const live = yield* liveOf(open, deck);
      const order = presentationInfo(live.store.package).slides;
      const picked = one ? order.findIndex((slide) => slide.sldId === to.slide) : -1;
      if (one && picked < 0) return yield* new SlideNotFound({ slide: to.slide ?? "" });
      const indices = one ? [picked] : order.map((_, at) => at);
      const width = String(order.length).length;
      const drawn = [];
      for (const at of indices) {
        const svg = slideSvg(live.store.package, at, yield* measurer, mediaFolder(folder(deck.id)));
        if (!svg) return yield* new SlideNotFound({ slide: order[at]?.sldId ?? "" });
        yield* keepPictures(svg.files);
        const file = one
          ? path
          : join(path, `${String(at + 1).padStart(Math.max(2, width), "0")}.png`);
        drawn.push({ file, svg });
      }
      return drawn;
    }),
  );
  const kind = yield* isThere(path);
  if (!one && kind === "file")
    return yield* new ExportUnfit({ need: `${path} is a file: give a folder.` });
  const there: string[] = [];
  for (const { file } of slides) if (yield* isThere(file)) there.push(file);
  if (there[0] !== undefined && !to.replace) return yield* new FileExists({ path: there[0] });
  if (there.length > 0 && to.asks) yield* to.asks(there);
  if (!one)
    yield* Effect.tryPromise({
      try: () => mkdir(path, { recursive: true }),
      catch: (cause) => new FileUnwritable({ path, cause }),
    });
  let bytes = 0;
  for (const { file, svg } of slides) {
    const { files: _written, ...ask } = svg;
    const picture = yield* pages.draw(ask);
    yield* Effect.tryPromise({
      try: () => writeFile(file, picture),
      catch: (cause) => new FileUnwritable({ path: file, cause }),
    });
    bytes += picture.byteLength;
  }
  return { pictures: slides.length, bytes };
});
