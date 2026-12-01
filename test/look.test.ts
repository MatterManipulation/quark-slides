// Slide SVG previews: repeated pictures are charged per emitted use so the serialized SVG stays
// within the inline budget and Matter's 4 MiB call-answer limit.
import { randomFillSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { PNG } from "pngjs";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { readPptx } from "../engine/core/src/store/index.ts";
import { PICTURE_FILE, slideSvg } from "../src/look.js";
import { loadMeasurer } from "../src/text.js";
import { packagedFiles } from "./packaged-files.js";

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
