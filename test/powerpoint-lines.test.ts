import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { compareLines, powerPointLines, report, slidesLines } from "../scripts/powerpoint-lines.ts";
import { loadMeasurer } from "../src/text.ts";
import { packagedFiles } from "./packaged-files.ts";

const SAMPLE = join(import.meta.dirname, "../engine/fixtures/sample.pptx");

it.effect("the PowerPoint check prints only boxes whose lines differ, past trailing spaces", () =>
  Effect.gen(function* () {
    const measurer = yield* loadMeasurer(yield* packagedFiles());
    const bytes = new Uint8Array(yield* Effect.promise(() => readFile(SAMPLE)));
    const ours = slidesLines(bytes, measurer);
    expect(ours.filter((box) => box.lines.length > 1).length).toBeGreaterThan(0);
    // PowerPoint's facts as PowerShell writes them: a BOM, a wrapped line's trailing space and
    // its paragraph mark, and a one-line list as its item.
    const facts = ours.map(({ slide, id, cell, lines }) => ({
      slide,
      id: Number(id),
      ...(cell ? { cell } : {}),
      text: { lines: lines.length === 1 ? `${lines[0]}\r` : lines.map((line) => `${line} `) },
    }));
    const same = compareLines(powerPointLines(`﻿${JSON.stringify(facts)}`), ours);
    expect(same.boxes).toEqual([]);
    expect(same.lines).toBe(ours.reduce((n, box) => n + box.lines.length, 0));
    expect(report("sample", same)).toEqual([`sample: lines that differ: 0 (of ${same.lines})`]);
    // A word that moves to the next line changes two lines of one box.
    const at = facts.findIndex((box) => Array.isArray(box.text.lines));
    const moved = ours[at]?.lines ?? [];
    const words = (moved[0] ?? "").split(" ");
    const wrapped = [
      words.slice(0, -1).join(" "),
      `${words.at(-1)} ${moved[1]}`,
      ...moved.slice(2),
    ];
    const changed = facts.map((box, i) => (i === at ? { ...box, text: { lines: wrapped } } : box));
    const differs = compareLines(powerPointLines(JSON.stringify(changed)), ours);
    expect(differs.differ).toBe(2);
    const printed = report("sample", differs);
    expect(printed).toHaveLength(4);
    expect(printed[1]).toBe(`  PowerPoint: ${JSON.stringify(wrapped)}`);
    expect(printed.at(-1)).toBe(`sample: lines that differ: 2 (of ${differs.lines})`);
  }).pipe(Effect.scoped),
);
