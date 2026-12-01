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
import { loadMeasurer } from "../src/text.ts";
import { packagedFiles } from "./packaged-files.ts";

/** EigenPal's sample deck: five slides in Calibri. */
const SAMPLE = join(import.meta.dirname, "../engine/fixtures/sample.pptx");

const open = (bytes: Uint8Array, options: Parameters<typeof createServerAutomationHost>[1]) => {
  const opened = createServerAutomationHost(bytes, options);
  if (!opened.ok) throw new Error(`The deck didn't open: ${JSON.stringify(opened.error)}`);
  return opened.host;
};

/** Runs a batch that must commit whole, and answers each operation's value. */
const run = (host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] => {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(`The batch was refused: ${JSON.stringify(response.results)}`);
  return response.results.map((result) =>
    result.status === "ok" ? result.value : { kind: "null" as const },
  );
};

const words = "Agents make the deck; the person directs it. ".repeat(6).trim();

it.effect(
  "a deck opened in the backend takes a slide and a text box, measured by HarfBuzz, and reads back",
  () =>
    Effect.gen(function* () {
      const measurer = yield* loadMeasurer(yield* packagedFiles());
      const bytes = new Uint8Array(yield* Effect.promise(() => readFile(SAMPLE)));
      const host = open(bytes, { measurer });
      expect(host.capabilities.autofit).toBe(true);

      // A text box three inches (216 pt) wide: the words wrap, and its height grows to hold them.
      const [, box, fit, shape] = run(host, [
        { op: "addSlide" },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "textBox", text: words },
          box: { left: 72, top: 72, width: 216 },
        },
        { op: "readTextFit", shape: { result: 1 } },
        { op: "readShape", shape: { result: 1 } },
      ]);
      expect(box?.kind).toBe("handle");
      expect(fit).toMatchObject({
        kind: "textFit",
        textFit: { overflows: false, substitutedFonts: [] },
      });
      if (fit?.kind !== "textFit" || shape?.kind !== "shape") throw new Error("Unexpected reads");
      // Carlito's widths wrap the words into nine lines of 18 pt at 1.2, and the box grows to
      // them and its insets of 3.6 pt above and below.
      expect(fit.textFit.textHeight).toBeCloseTo(9 * 18 * 1.2, 6);
      expect(shape.shape.height).toBeCloseTo(9 * 18 * 1.2 + 2 * 3.6, 6);

      const saved = host.save();
      if (!saved.ok) throw new Error(`The deck didn't save: ${saved.error.code}`);
      host.dispose();

      // Read back from the written bytes, as another program would.
      const reopened = open(saved.bytes, {});
      const [slides, , shapes] = run(reopened, [
        { op: "listSlides" },
        { op: "getSlide", key: { index: 5 } },
        { op: "listShapes", container: { result: 1 } },
      ]);
      expect(slides).toMatchObject({ kind: "handles", handles: { length: 6 } });
      const added = shapes?.kind === "handles" ? shapes.handles.at(-1) : undefined;
      if (!added) throw new Error("The new slide has no shapes");
      expect(
        run(reopened, [
          { op: "readText", shape: added },
          { op: "readShape", shape: added },
        ]),
      ).toMatchObject([
        { kind: "text", text: words },
        { kind: "shape", shape: { height: shape.shape.height, width: 216 } },
      ]);
    }).pipe(Effect.scoped),
);
