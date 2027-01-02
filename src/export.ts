// A deck written out: as a `.pptx`, its file as it is, which is also kept as a version; or as
// pictures of its slides, PNGs the page draws as it draws a look.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import * as Effect from "effect/Effect";
import { presentationInfo } from "../engine/core/src/store/index.ts";
import { deckFile, keepPictures, keepVersion, liveOf, type Open, writeWhole } from "./decks.js";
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
 * it is: a new one unless the latest is the same. The version is kept once the file is
 * written whole, in the same turn of the lane, so it is the file's bytes and a failed export
 * keeps none. */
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
      if (there === "folder")
        return yield* new ExportUnfit({
          need: `${path} is a folder: give the path of a .pptx file to write.`,
        });
      if (there && !to.replace) return yield* new FileExists({ path });
      const bytes = yield* Effect.promise(() => readFile(deckFile(folder(deck.id))));
      // A link stays one: the file it names is written.
      const file = yield* Effect.promise(() => realpath(path).catch(() => path));
      yield* writeWhole(file, bytes).pipe(
        Effect.catchDefect((cause) => Effect.fail(new FileUnwritable({ path, cause }))),
      );
      const version = yield* keepVersion(deck, {
        reason: "export",
        by,
        reuse: true,
        ...(agent ? { agent } : {}),
      });
      return { version: version.n, bytes: bytes.byteLength };
    }).pipe(Effect.uninterruptible),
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
  // A package never changes, so this stays the deck as it was when asked, and its slides are
  // drawn outside the lane, one at a time, while the other calls go on.
  const pkg = yield* serial(Effect.map(liveOf(open, deck), (live) => live.store.package));
  const order = presentationInfo(pkg).slides;
  const picked = one ? order.findIndex((slide) => slide.sldId === to.slide) : -1;
  if (one && picked < 0) return yield* new SlideNotFound({ slide: to.slide ?? "" });
  const digits = Math.max(2, String(order.length).length);
  const slides = one
    ? [{ at: picked, file: path }]
    : order.map((_, at) => ({
        at,
        file: join(path, `${String(at + 1).padStart(digits, "0")}.png`),
      }));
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
  // Large pictures wait for the page in a folder of this export's own: the deck's goes with the
  // deck, and is emptied when its store opens again.
  const media = folder(`export-${randomUUID()}`);
  let bytes = 0;
  yield* Effect.gen(function* () {
    for (const { at, file } of slides) {
      const svg = slideSvg(pkg, at, yield* measurer, media);
      if (!svg) return yield* new SlideNotFound({ slide: order[at]?.sldId ?? "" });
      const { files, ...ask } = svg;
      yield* keepPictures(files);
      const picture = yield* pages.draw(ask);
      yield* Effect.tryPromise({
        try: () => writeFile(file, picture),
        catch: (cause) => new FileUnwritable({ path: file, cause }),
      });
      bytes += picture.byteLength;
    }
  }).pipe(Effect.ensuring(Effect.promise(() => rm(media, { recursive: true, force: true }))));
  return { pictures: slides.length, bytes };
});
