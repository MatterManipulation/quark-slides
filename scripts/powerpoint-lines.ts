// Sets PowerPoint's lines beside Slides' for each text box and table cell of a deck, from the
// facts `powerpoint-check.ps1` brought back, and prints only the boxes whose lines differ, then
// one verdict line. `powerpoint-check.sh` bundles and runs it after each check:
//
//   node powerpoint-lines.mjs <packaged folder> <deck.pptx> <deck.facts.json>
//
// Lines are compared without the spaces and breaks they end with: PowerPoint's carry a wrapped
// line's trailing space and its paragraph mark, which move nothing.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import * as Effect from "effect/Effect";
import type { ResolvedSlide } from "../engine/core/src/cascade/index.ts";
import { resolveSlide } from "../engine/core/src/cascade/index.ts";
import { lineTexts, textFitOf } from "../engine/core/src/layout/autofit.ts";
import {
  type LayoutItem,
  layoutSlide,
  type TextMeasurer,
} from "../engine/core/src/layout/index.ts";
import { presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { loadMeasurer } from "../src/text.ts";

/** One text box's lines (a table cell's, with its row and column from 1), on slide `slide`. */
export interface BoxLines {
  readonly slide: number;
  readonly id: string;
  readonly cell?: readonly [number, number];
  readonly lines: readonly string[];
}

const keyOf = ({ slide, id, cell }: BoxLines) =>
  `${slide}#${id}${cell ? `@${cell.join(",")}` : ""}`;
const trimmed = (lines: readonly string[]) => lines.map((line) => line.trimEnd());

/** The boxes in PowerPoint's facts (`<deck>.facts.json`, as PowerShell writes it). */
export const powerPointLines = (facts: string): BoxLines[] => {
  const parsed: unknown = JSON.parse(facts.replace(/^﻿/, ""));
  const rows = (Array.isArray(parsed) ? parsed : [parsed]) as {
    slide: number;
    id: number | string;
    cell?: [number, number];
    text?: { lines?: string[] | string };
  }[];
  return rows.flatMap((row) => {
    const lines = row.text?.lines;
    if (lines === undefined) return [];
    return [
      {
        slide: row.slide,
        id: String(row.id),
        ...(row.cell ? { cell: [row.cell[0], row.cell[1]] as const } : {}),
        // PowerShell writes a one-item list as its item.
        lines: Array.isArray(lines) ? lines : [lines],
      },
    ];
  });
};

/** The slide's own text boxes and cells, through its groups, as Slides lays them out. */
const slideLines = (slide: ResolvedSlide, measurer: TextMeasurer): BoxLines[] => {
  const number = slide.index + 1;
  const walk = (items: readonly LayoutItem[]): BoxLines[] =>
    items.flatMap((item): BoxLines[] => {
      if (item.element.partName !== slide.partName) return [];
      const id = item.element.drawingId ?? "";
      if (item.kind === "group") return walk(item.children);
      if (item.kind === "frame")
        return (item.table?.cells ?? []).map(({ cell, text }) => ({
          slide: number,
          id,
          cell: [cell.row + 1, cell.col + 1] as const,
          lines: lineTexts(cell.text, text),
        }));
      if (item.kind !== "shape") return [];
      const fit = textFitOf(item, measurer);
      return fit ? [{ slide: number, id, lines: fit.lines }] : [];
    });
  return walk(layoutSlide(slide, measurer).items);
};

/** Each slide's text boxes and cells of the deck in `bytes`, as Slides breaks their lines. */
export const slidesLines = (bytes: Uint8Array, measurer: TextMeasurer): BoxLines[] => {
  const read = readPptx(bytes);
  if (!read.ok) throw new Error(`The deck didn't open: ${JSON.stringify(read.error)}`);
  return presentationInfo(read.pkg).slides.flatMap((_, index) => {
    const slide = resolveSlide(read.pkg, index);
    return slide ? slideLines(slide, measurer) : [];
  });
};

/** The boxes PowerPoint and Slides break differently, and how many lines differ in all. */
export const compareLines = (powerPoint: readonly BoxLines[], slides: readonly BoxLines[]) => {
  const ours = new Map(slides.map((box) => [keyOf(box), trimmed(box.lines)]));
  let lines = 0;
  let differ = 0;
  const boxes = powerPoint.flatMap((box) => {
    const theirs = trimmed(box.lines);
    const mine = ours.get(keyOf(box)) ?? [];
    lines += theirs.length;
    let off = 0;
    for (let at = 0; at < Math.max(theirs.length, mine.length); at++)
      if (theirs[at] !== mine[at]) off += 1;
    differ += off;
    return off ? [{ box, powerPoint: theirs, slides: mine }] : [];
  });
  return { boxes, lines, differ };
};

/** What the check prints for a deck: each box that differs, then the verdict. */
export const report = (deck: string, compared: ReturnType<typeof compareLines>): string[] => [
  ...compared.boxes.flatMap(({ box, powerPoint, slides }) => [
    `${deck} slide ${box.slide} thing ${box.id}${box.cell ? ` cell ${box.cell.join(",")}` : ""}:`,
    `  PowerPoint: ${JSON.stringify(powerPoint)}`,
    `  Slides:     ${JSON.stringify(slides)}`,
  ]),
  `${deck}: lines that differ: ${compared.differ} (of ${compared.lines})`,
];

const main = async ([files, deck, facts]: string[]) => {
  if (!files || !deck || !facts) throw new Error("usage: powerpoint-lines <files> <deck> <facts>");
  const measurer = await Effect.runPromise(
    loadMeasurer(pathToFileURL(files.endsWith("/") ? files : `${files}/`)),
  );
  const compared = compareLines(
    powerPointLines(await readFile(facts, "utf8")),
    slidesLines(new Uint8Array(await readFile(deck)), measurer),
  );
  process.stdout.write(`${report(basename(deck, ".pptx"), compared).join("\n")}\n`);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2));
