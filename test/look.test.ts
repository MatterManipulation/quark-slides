// Slide SVG previews: repeated pictures are charged per emitted use so the serialized SVG stays
// within the inline budget and Matter's 4 MiB call-answer limit.
import { randomFillSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { PNG } from "pngjs";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { SlidesLibrary } from "../src/library.js";
import { PICTURE_FILE, pictureOf, slideSvg } from "../src/look.js";
import type { PictureAsk } from "../src/service.js";
import { drawSlides, sheetOf } from "../src/sheet.js";
import { loadMeasurer } from "../src/text.js";
import { packagedFiles } from "./packaged-files.js";
import { fixture, scratch } from "./support.js";

const BLANK = join(import.meta.dirname, "../assets/blank.pptx");

/** An incompressible PNG of roughly 1.5 MiB. */
const bigPng = () => {
  const png = new PNG({ width: 640, height: 620 });
  randomFillSync(png.data);
  return PNG.sync.write(png, { deflateLevel: 0 });
};

it.effect("three uses of a 1.5 MiB photo stay within the inline budget and under 4 MiB", () =>
  Effect.gen(function* () {
    const measurer = yield* loadMeasurer(yield* packagedFiles());
    const parsed = readPptx(new Uint8Array(readFileSync(BLANK)));
    if (!parsed.ok) throw new Error("blank deck failed to parse");
    const store = openStore(parsed.pkg);
    const host = createStoreAutomationHost(store, { measurer });
    const photo = bigPng();
    expect(photo.byteLength).toBeGreaterThan(1.4 * 1024 * 1024);
    expect(photo.byteLength).toBeLessThan(1.8 * 1024 * 1024);
    const base64 = Buffer.from(photo).toString("base64");

    const done = host.execute({
      operations: [
        { op: "addSlide" },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "picture", base64 },
          box: { left: 20, top: 20, width: 200, height: 200 },
        },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "picture", base64 },
          box: { left: 240, top: 20, width: 200, height: 200 },
        },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "picture", base64 },
          box: { left: 460, top: 20, width: 200, height: 200 },
        },
      ],
    });
    if (!done.ok) throw new Error(JSON.stringify(done.results));

    const painted = slideSvg(store.package, 0, measurer, "/media");
    expect(painted).toBeDefined();
    if (!painted) return;

    // Only the first use fits inside the 2 MiB inline budget; the remaining two go out as file refs.
    expect(Buffer.byteLength(painted.svg, "utf8")).toBeLessThan(3.5 * 1024 * 1024);
    const inlineCount = (painted.svg.match(/href="data:image\/png;base64,/g) ?? []).length;
    const fileCount = (painted.svg.match(new RegExp(`href="${PICTURE_FILE}`, "g")) ?? []).length;
    expect(inlineCount).toBe(1);
    expect(fileCount).toBe(2);
    expect(painted.files).toHaveLength(1);
    expect(painted.files[0]?.bytes.byteLength).toBe(photo.byteLength);
    expect(painted.pictures).toEqual([
      expect.objectContaining({ mime: "image/png", path: painted.files[0]?.path }),
    ]);
    expect(painted.svg).toContain(`href="${painted.pictures[0]?.ref}"`);
  }).pipe(Effect.scoped),
);

it.effect(
  "a picture's ask names every face its SVG draws text in, with the file that holds it",
  () =>
    Effect.gen(function* () {
      // The page loads only the faces the ask names before it draws: a face the SVG uses but the
      // ask leaves out draws in a fallback (Tardigrades' 130 pt bold "40%" beside Courier text).
      const measurer = yield* loadMeasurer(yield* packagedFiles());
      const parsed = readPptx(new Uint8Array(readFileSync(BLANK)));
      if (!parsed.ok) throw new Error("blank deck failed to parse");
      const store = openStore(parsed.pkg);
      const host = createStoreAutomationHost(store, { measurer });
      const box = (text: string, top: number, font: Record<string, unknown>) => ({
        op: "addShape" as const,
        container: { result: 0 },
        shape: { kind: "textBox" as const, text },
        box: { left: 20, top, width: 600 },
        font,
      });
      const done = host.execute({
        operations: [
          { op: "addSlide" },
          box("40%", 20, { name: "Arial", size: 130, bold: true }),
          box("07 — HOW", 200, { name: "Courier New", size: 12, bold: true }),
          box("Found in 2016", 240, { name: "Courier New", size: 13, italic: true }),
          box("Tardigrades", 280, { name: "Times New Roman", size: 20 }),
        ],
      });
      if (!done.ok) throw new Error(JSON.stringify(done.results));
      const painted = slideSvg(store.package, 0, measurer, "/media");
      if (!painted) throw new Error("no picture");
      const used = new Set(
        [...painted.svg.matchAll(/font-family="([^",]+)/g)].map(([, family]) => family),
      );
      expect(used.size).toBe(4);
      expect(new Set(painted.fonts.map(({ family }) => family))).toEqual(used);
      expect(painted.fonts.map(({ file }) => file).sort()).toEqual([
        "LiberationMono-Bold.ttf",
        "LiberationMono-Italic.ttf",
        "LiberationSans-Bold.ttf",
        "LiberationSerif-Regular.ttf",
      ]);
    }).pipe(Effect.scoped),
);

/** A package's slides after `operations`, and what draws them with no library's lane: taking it
 * fails. `asked` holds what the page was asked, which answers `answer`. */
const drawing = Effect.fn(function* (
  operations: Record<string, unknown>[],
  from = BLANK,
  answer: Uint8Array = new Uint8Array(Buffer.from("89504e470d0a1a0a", "hex")),
) {
  const measurer = yield* loadMeasurer(yield* packagedFiles());
  const parsed = readPptx(new Uint8Array(readFileSync(from)));
  if (!parsed.ok) throw new Error("the deck failed to parse");
  const store = openStore(parsed.pkg);
  const done = createStoreAutomationHost(store, { measurer }).execute({
    operations: operations as never,
  });
  if (!done.ok) throw new Error(JSON.stringify(done.results));
  const folder = yield* scratch;
  const asked: Omit<PictureAsk, "id">[] = [];
  const library = {
    folder: (name: string) => join(folder, name),
    measurer: Effect.succeed(measurer),
    serial: () => Effect.die("the library's lane was taken"),
  };
  return {
    pkg: store.package,
    ids: presentationInfo(store.package).slides.map(({ sldId }) => sldId),
    measurer,
    folder,
    library,
    asked,
    pages: {
      draw: (ask: Omit<PictureAsk, "id">) =>
        Effect.sync(() => {
          asked.push(ask);
          return answer;
        }),
    },
  };
});
const over = (library: object) => Effect.provideService(SlidesLibrary, library as never);
/** Where each slide sits on a sheet. */
const places = (svg: string) =>
  [...svg.matchAll(/<svg x="(\d+)" y="(\d+)"/g)].map(([, x, y]) => [Number(x), Number(y)]);
const pictured = (at: number) => [
  { op: "addSlide" },
  {
    op: "addShape",
    container: { result: at },
    shape: { kind: "picture", base64: Buffer.from(SHARED).toString("base64") },
    box: { left: 20, top: 20, width: 200, height: 200 },
  },
];
const SHARED = bigPng();

it.effect("a sheet sets slides two across in order, sharing a picture's file but no SVG id", () =>
  Effect.gen(function* () {
    const { pkg, ids, library, pages, asked, folder } = yield* drawing([
      ...pictured(0),
      ...pictured(2),
      ...pictured(4),
    ]);
    const { slides, notes } = yield* drawSlides(pages, pkg, ids).pipe(over(library));
    expect(slides.map(({ number }) => number)).toEqual([1, 2, 3]);
    expect(notes).toContain("look at one slide");
    const [ask] = asked;
    expect(ask).toMatchObject({ width: 1288, height: 728 });
    expect(places(ask?.svg ?? "")).toEqual([
      [0, 0],
      [648, 0],
      [0, 368],
    ]);
    // One file, named once, for the three slides that show it, and gone once drawn.
    expect(ask?.pictures).toHaveLength(1);
    expect(ask?.svg.split(`href="${ask.pictures[0]?.ref}"`)).toHaveLength(4);
    expect(readdirSync(folder)).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("slides with gradients and clips keep their own on a sheet", () =>
  Effect.gen(function* () {
    const { pkg, ids, library, pages, asked } = yield* drawing([], fixture("gradients.pptx"));
    const [first = ""] = ids;
    yield* drawSlides(pages, pkg, [first, first]).pipe(over(library));
    const made = [...(asked[0]?.svg ?? "").matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
    expect(made.length).toBeGreaterThan(1);
    expect(new Set(made).size).toBe(made.length);
  }).pipe(Effect.scoped),
);

it("a sheet follows its slides' shape, and a very tall picture is drawn smaller whole", () => {
  const slide = (width: number, height: number) => ({
    svg: `<svg viewBox="0 0 1 1" width="${width}" height="${height}"></svg>`,
    fonts: [],
    pictures: [],
    files: [],
    width,
    height,
  });
  expect(sheetOf([slide(640, 480), slide(640, 480)])).toMatchObject({ width: 1288, height: 480 });
  const tall = slide(640, 905);
  const sheet = sheetOf([tall, tall, tall, tall, tall, tall, tall, tall]);
  expect(sheet).toMatchObject({ width: 707, height: 2000 });
  expect(sheet.svg).toContain('viewBox="0 0 1288 3644"');
  expect(places(sheet.svg).at(-1)).toEqual([648, 2739]);
  expect(sheetOf([slide(1280, 5120)])).toMatchObject({ width: 500, height: 2000 });
});

it.effect("a picture past what an answer holds isn't attached, and a JPEG says it is one", () =>
  Effect.gen(function* () {
    const jpeg = new Uint8Array(Buffer.from("ffd8ffe0", "hex"));
    expect(pictureOf(Buffer.from(jpeg).toString("base64"))).toEqual(jpeg);
    const small = yield* drawing([{ op: "addSlide" }], BLANK, jpeg);
    const { part } = yield* drawSlides(small.pages, small.pkg, small.ids).pipe(over(small.library));
    expect(part).toEqual({ image: jpeg, mimeType: "image/jpeg" });
    // The page is told when to draw one.
    expect(small.asked[0]?.pngMost).toBe(1024 * 1024);
    const large = yield* drawing([{ op: "addSlide" }], BLANK, new Uint8Array(3 * 1024 * 1024));
    expect(
      yield* Effect.flip(drawSlides(large.pages, large.pkg, large.ids).pipe(over(large.library))),
    ).toMatchObject({ _tag: "SLIDE_DRAW_FAILED" });
  }).pipe(Effect.scoped),
);
