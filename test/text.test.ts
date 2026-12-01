import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { isApproximateMeasurer } from "../engine/core/src/layout/text/approximate.ts";
import { loadMeasurer } from "../src/text.ts";
import { packagedFiles } from "./packaged-files.ts";

it.effect("HarfBuzz measures text with the faces the package carries", () =>
  Effect.gen(function* () {
    const measurer = yield* loadMeasurer(yield* packagedFiles());
    expect(isApproximateMeasurer(measurer)).toBe(false);
    // A deck's Calibri is measured with Carlito, and Arial with Liberation Sans: each made to
    // the advance widths of the font it stands for, in 2048ths of an em (Calibri's H, e, l, l,
    // o are 1276, 1019, 470, 470 and 1080; Arial's 1479, 1139, 455, 455 and 1139).
    const calibri = measurer.resolve({ family: "Calibri", bold: false, italic: false });
    const arial = measurer.resolve({ family: "Arial", bold: false, italic: false });
    const width = (face: typeof calibri) =>
      Array.from(measurer.advances(face, "Hello")).reduce((sum, each) => sum + each, 0);
    expect(width(calibri) * 2048).toBeCloseTo(4315, 6);
    expect(width(arial) * 2048).toBeCloseTo(4667, 6);
  }).pipe(Effect.scoped),
);
