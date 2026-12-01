import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type {
  AutomationHost,
  AutomationOperation,
  AutomationValue,
} from "../engine/core/src/automation/index.ts";
import { createServerAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { layoutAdvance } from "../engine/core/src/layout/text/text-layout.ts";
import { loadMeasurer } from "../src/text.ts";
import { packagedFiles } from "./packaged-files.ts";

/** Lines PowerPoint 16 drew, one a row: font, bold, italic, size in points, kerned, width in
 * points, text. The width is the narrowest text area that held the text on one line, found
 * through PowerPoint's object model by narrowing a text box until the line wrapped. Kerned lines
 * kern at a threshold of 12 pt. */
const LINES = join(import.meta.dirname, "powerpoint-widths.tsv");

const linesOf = (file: string) =>
  file
    .split("\n")
    .filter((row) => row && !row.startsWith("#"))
    .map((row) => {
      const [family = "", bold, italic, size, kerning, width, text = ""] = row.split("\t");
      return {
        family,
        bold: bold === "1",
        italic: italic === "1",
        size: Number(size),
        kerning: kerning === "1",
        width: Number(width),
        text,
      };
    });
const SAMPLE = join(import.meta.dirname, "../engine/fixtures/sample.pptx");
const EMU_PER_PT = 12_700;

it.effect("a line is as wide as PowerPoint draws it, kerning aside", () =>
  Effect.gen(function* () {
    const measurer = yield* loadMeasurer(yield* packagedFiles());
    const lines = linesOf(yield* Effect.promise(() => readFile(LINES, "utf8")));
    expect(lines.length).toBe(176);
    const off = lines.map(({ family, bold, italic, size, kerning, text, width }) => {
      const face = measurer.resolve({ family, bold, italic });
      let drawn = 0;
      for (const em of measurer.advances(face, text, { kerning }))
        drawn += layoutAdvance(em, size) / EMU_PER_PT;
      return { family, kerning, text, size, off: Math.abs(drawn - width) };
    });
    // Unkerned, every line is exact: Carlito, Liberation Sans, Serif and Mono keep the widths of
    // Calibri, Arial, Times New Roman and Courier New, each glyph rounded to 1/8 pt.
    expect(off.filter((line) => !line.kerning && line.off > 0.001)).toEqual([]);
    // Kerned, PowerPoint rounds the pairs apart from the advances: within 1/8 pt a line, and
    // within 1.25 pt for Calibri, whose pairs Carlito does not share. `read` allows for it.
    expect(
      off.filter((line) => line.kerning && line.off > (line.family === "Calibri" ? 1.25 : 0.125)),
    ).toEqual([]);
  }).pipe(Effect.scoped),
);

const open = (bytes: Uint8Array, options: Parameters<typeof createServerAutomationHost>[1]) => {
  const opened = createServerAutomationHost(bytes, options);
  if (!opened.ok) throw new Error(`The deck didn't open: ${JSON.stringify(opened.error)}`);
  return opened.host;
};

const run = (host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] => {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(`The batch was refused: ${JSON.stringify(response.results)}`);
  return response.results.map((result) =>
    result.status === "ok" ? result.value : { kind: "null" as const },
  );
};

// Digits and spaces, which no face here kerns: at 20 pt each digit of Arial (Liberation Sans)
// is 11.125 pt and each space 5.5 pt as laid out, so the line is 144.5 pt.
const DIGITS = "2048 4096 8192";
const LINE = 144.5;
const INSETS = 2 * 7.2;

/** Whether `read` says a growing text box of `family` overflows when its text area is `width`. */
const overflowsAt = (host: AutomationHost, family: string, width: number) => {
  const [, , fit] = run(host, [
    { op: "addSlide" },
    {
      op: "addShape",
      container: { result: 0 },
      shape: { kind: "textBox", text: DIGITS },
      box: { left: 72, top: 72, width: width + INSETS },
      font: { name: family, size: 20 },
    },
    { op: "readTextFit", shape: { result: 1 } },
  ]);
  if (fit?.kind !== "textFit") throw new Error("Unexpected read");
  return fit.textFit.overflows;
};

it.effect("read flags a box PowerPoint may wrap past, with more room for a stand-in face", () =>
  Effect.gen(function* () {
    const measurer = yield* loadMeasurer(yield* packagedFiles());
    const bytes = new Uint8Array(yield* Effect.promise(() => readFile(SAMPLE)));
    const host = open(bytes, { measurer });
    // Arial is matched: the line fits with half a point to spare, which PowerPoint's kerning
    // may take, so the grown box may get a second line there; two points is room enough.
    expect(overflowsAt(host, "Arial", LINE + 0.5)).toBe(true);
    expect(overflowsAt(host, "Arial", LINE + 2)).toBe(false);
    // Georgia is drawn with Liberation Sans, whose widths are not Georgia's: a box needs a
    // tenth of its line to spare.
    expect(overflowsAt(host, "Georgia", LINE * 1.05)).toBe(true);
    expect(overflowsAt(host, "Georgia", LINE * 1.15)).toBe(false);
    // So is Cambria: Caladea, made for it, measures most characters at other widths.
    const caladea = measurer.resolve({ family: "Cambria", bold: false, italic: false });
    let cambria = 0;
    for (const em of measurer.advances(caladea, DIGITS))
      cambria += layoutAdvance(em, 20) / EMU_PER_PT;
    expect(overflowsAt(host, "Cambria", cambria * 1.05)).toBe(true);
    expect(overflowsAt(host, "Cambria", cambria * 1.15)).toBe(false);
    host.dispose();
  }).pipe(Effect.scoped),
);
