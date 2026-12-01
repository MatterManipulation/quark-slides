// What the engine writes for a title placeholder an agent restyles to a big size, on the blank
// deck's "Title Only" layout. LibreOffice (24.2) shrinks a slide's text to fit whenever the
// slide's own `a:bodyPr` holds `a:normAutofit`, whatever its `fontScale` (a 140 pt title stored
// at 90 % drew at 87 pt), and draws it at its size under `a:noAutofit` or with no autofit
// element; PowerPoint draws the stored `fontScale`. So `setTextFrame {autoSize: "none"}` must
// leave `a:noAutofit` alone in the slide's `a:bodyPr`, also after later text and font writes.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { strFromU8, unzipSync } from "fflate";
import type {
  AutomationHost,
  AutomationOperation,
  AutomationValue,
} from "../engine/core/src/automation/index.ts";
import { createServerAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { loadMeasurer } from "../src/text.ts";
import { packagedFiles } from "./packaged-files.ts";

const BLANK = join(import.meta.dirname, "../assets/blank.pptx");

const run = (host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] => {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(`The batch was refused: ${JSON.stringify(response.results)}`);
  return response.results.map((result) =>
    result.status === "ok" ? result.value : { kind: "null" as const },
  );
};

const handleOf = (value: AutomationValue | undefined) => {
  if (value?.kind !== "handle") throw new Error(`Not a handle: ${JSON.stringify(value)}`);
  return value.handle;
};

/** The `a:bodyPr` of the slide's title placeholder, as the saved file spells it. */
const titleBodyPr = (host: AutomationHost): string => {
  const saved = host.save();
  if (!saved.ok) throw new Error(`The deck didn't save: ${saved.error.code}`);
  const part = unzipSync(saved.bytes)["ppt/slides/slide1.xml"];
  if (!part) throw new Error("The deck has no first slide");
  const slide = strFromU8(part);
  const title = slide.slice(slide.indexOf('<p:ph type="title"/>'));
  return /<a:bodyPr\b[^>]*?(?:\/>|>.*?<\/a:bodyPr>)/.exec(title)?.[0] ?? "";
};

it.effect("a title set to no autofit keeps a:noAutofit, the one LibreOffice draws at size", () =>
  Effect.gen(function* () {
    const measurer = yield* loadMeasurer(yield* packagedFiles());
    const bytes = new Uint8Array(yield* Effect.promise(() => readFile(BLANK)));
    const opened = createServerAutomationHost(bytes, { measurer });
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    const host = opened.host;
    const [, layout, info] = run(host, [
      { op: "getMaster", key: { index: 0 } },
      { op: "getLayout", master: { result: 0 }, key: { index: 4 } },
      { op: "readLayout", layout: { result: 1 } },
    ]);
    expect(info).toMatchObject({ layout: { name: "Title Only" } });
    const [, shape] = run(host, [
      { op: "addSlide", layout: handleOf(layout) },
      { op: "getShape", container: { result: 0 }, key: { index: 0 } },
    ]);
    const title = handleOf(shape);
    // Text that overflows the box at 140 pt: the master's `a:normAutofit` shrinks it, and the
    // engine writes that on the slide, as PowerPoint does.
    run(host, [
      { op: "setText", shape: title, text: "Quarterly results ahead" },
      { op: "setShape", shape: title, props: { left: 40, top: 20, width: 880, height: 160 } },
      { op: "setFont", shape: title, font: { size: 140, name: "Arial" } },
      { op: "setParagraph", shape: title, paragraph: { alignment: "l" } },
    ]);
    expect(titleBodyPr(host)).toBe('<a:bodyPr><a:normAutofit fontScale="90000"/></a:bodyPr>');

    run(host, [{ op: "setTextFrame", shape: title, props: { autoSize: "none" } }]);
    expect(titleBodyPr(host)).toBe("<a:bodyPr><a:noAutofit/></a:bodyPr>");
    // Later writes re-fit nothing under `a:noAutofit`.
    run(host, [
      { op: "setText", shape: title, text: "Quarterly results ahead of plan" },
      { op: "setFont", shape: title, font: { size: 140 } },
    ]);
    expect(titleBodyPr(host)).toBe("<a:bodyPr><a:noAutofit/></a:bodyPr>");
    host.dispose();
  }).pipe(Effect.scoped),
);
