// What an agent is told of things inside groups: they read as any other thing, their boxes on
// the slide, their overflow flagged, and an edit reaches them through the group.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { unzipSync, zipSync } from "fflate";
import { Pages, Tools } from "../src/service.js";
import { edit, layoutId, type Running, scratch, slides } from "./support.js";

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const pixel = (folder: string) =>
  Effect.promise(async () => {
    const path = join(folder, "pixel.png");
    await writeFile(path, Buffer.from(PIXEL, "base64"));
    return path;
  });

/** A text box of a fixed height, in Arial 20. */
const words = (ref: string, text: string, left: number, top: number, height: number) => ({
  op: "addShape",
  container: { ref: "s" },
  shape: { kind: "textBox", text },
  box: { left, top, width: 300, height },
  textFrame: { autoSize: "none" },
  font: { name: "Arial", size: 20 },
  ref,
});

const group = (ref: string, ...shapes: string[]) => ({
  op: "group",
  shapes: shapes.map((each) => ({ ref: each })),
  ref,
});

/** A new deck with one Blank slide and the steps done on it: each ref's id. */
const made = (quark: Running, name: string, steps: Record<string, unknown>[]) =>
  Effect.gen(function* () {
    const { deck, layouts } = yield* quark.agent.call(Tools.create, { name });
    const { results } = yield* edit(quark, deck, [
      { op: "addSlide", layoutId: layoutId(layouts, "Blank"), ref: "s" },
      ...steps,
    ]);
    const idOf = (ref: string) => (results?.[ref] as { id: string } | undefined)?.id ?? "";
    return { deck, slide: results?.s as string, idOf };
  });

/** What look says of a slide, its picture drawn as one pixel. */
const summaryOf = (quark: Running, deck: string, slide: string) =>
  Effect.gen(function* () {
    const looking = yield* Effect.forkChild(
      quark.agent.call(Tools.look, { deck, slides: [slide] }),
    );
    const { pictures } = yield* quark.until(Pages.asks, ({ pictures }) => pictures.length > 0);
    yield* quark.call(Pages.drew, { ask: pictures[0]?.id ?? "", png: PIXEL });
    return (yield* Fiber.join(looking)).summary;
  });

it.effect(
  "a group reads with what it holds, groups, tables and pictures too, and its overflow is flagged",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const path = yield* pixel(yield* scratch);
      const { deck, slide, idOf } = yield* made(quark, "Nested", [
        words("tight", "2048\n4096\n8192", 48, 48, 40),
        words("roomy", "Seven of eight", 48, 120, 60),
        group("inner", "tight", "roomy"),
        {
          op: "addShape",
          container: { ref: "s" },
          shape: { kind: "table", rows: 1, columns: 2, values: [["a", "b"]] },
          box: { left: 400, top: 48, width: 200 },
          ref: "table",
        },
        {
          op: "addShape",
          container: { ref: "s" },
          shape: { kind: "picture", path },
          box: { left: 400, top: 200, width: 50, height: 50 },
          ref: "picture",
        },
        group("outer", "inner", "table", "picture"),
      ]);
      const read = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(read.things).toMatchObject([
        {
          id: idOf("outer"),
          type: "group",
          things: [
            {
              id: idOf("inner"),
              type: "group",
              things: [
                {
                  id: idOf("tight"),
                  text: "2048\n4096\n8192",
                  box: [48, 48, 300, 40],
                  overflows: expect.stringMatching(/^height: [\d.]+ pt short$/),
                },
                { id: idOf("roomy"), text: "Seven of eight", box: [48, 120, 300, 60] },
              ],
            },
            { id: idOf("table"), type: "table", cells: [["a", "b"]] },
            { id: idOf("picture"), type: "image", box: [400, 200, 50, 50] },
          ],
        },
      ]);
      expect(read.next).toContain("Text overflows its box");
      expect(JSON.stringify(read)).not.toContain("missing");
      // A comment sits on a thing at any depth.
      yield* quark.agent.call(Tools.comment, { deck, slide, thing: idOf("tight"), body: "Cut?" });
      const { comments } = yield* quark.agent.call(Tools.comments, { deck });
      expect(comments).toMatchObject([{ slide, thing: idOf("tight"), body: "Cut?" }]);
      expect(yield* summaryOf(quark, deck, slide)).toContain(
        `Text overflows thing ${idOf("tight")} (height: `,
      );
      const replaced = yield* edit(quark, deck, [
        { op: "replaceFont", from: "Arial", to: "Times New Roman", ref: "faces" },
      ]);
      expect(replaced.results?.faces).toMatchObject({
        flagged: [{ slide, number: 1, things: [idOf("tight")] }],
      });
      // From what read gives to an edit: each group is the container of what it holds.
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        { op: "getShape", container: { ref: "s" }, key: { id: idOf("outer") }, ref: "o" },
        { op: "getShape", container: { ref: "o" }, key: { id: idOf("inner") }, ref: "i" },
        { op: "getShape", container: { ref: "i" }, key: { id: idOf("tight") }, ref: "t" },
        { op: "setText", shape: { ref: "t" }, text: "2048" },
      ]);
      const after = yield* quark.agent.call(Tools.read, { deck, slide });
      const tight = after.things[0]?.things?.[0]?.things?.[0];
      expect(tight?.text).toBe("2048");
      expect(tight?.overflows).toBeUndefined();
      // A hidden group draws nothing, so nothing in it overflows.
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        { op: "getShape", container: { ref: "s" }, key: { id: idOf("outer") }, ref: "o" },
        { op: "getShape", container: { ref: "o" }, key: { id: idOf("table") }, ref: "t" },
        { op: "setShape", shape: { ref: "t" }, props: { top: 530 } },
      ]);
      expect(yield* summaryOf(quark, deck, slide)).toContain(`thing ${idOf("table")} (height: `);
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        { op: "getShape", container: { ref: "s" }, key: { id: idOf("outer") }, ref: "o" },
        { op: "setShape", shape: { ref: "o" }, props: { visible: false } },
      ]);
      expect(yield* summaryOf(quark, deck, slide)).not.toContain("overflows");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "in a scaled group, boxes read and set in slide points, and text overflows its scaled box",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide, idOf } = yield* made(quark, "Scaled", [
        words("a", "2048\n4096", 100, 100, 80),
        words("b", "Rest", 100, 220, 80),
        group("g", "a", "b"),
        {
          op: "setShape",
          shape: { ref: "g" },
          props: { left: 20, top: 40, width: 150, height: 100 },
        },
      ]);
      const inside = Effect.map(
        quark.agent.call(Tools.read, { deck, slide }),
        ({ things }) => things[0]?.things,
      );
      expect(yield* inside).toMatchObject([
        { id: idOf("a"), box: [20, 40, 150, 40], overflows: expect.stringContaining("pt short") },
        { id: idOf("b"), box: [20, 100, 150, 40] },
      ]);
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        { op: "getShape", container: { ref: "s" }, key: { id: idOf("g") }, ref: "g" },
        { op: "getShape", container: { ref: "g" }, key: { id: idOf("a") }, ref: "a" },
        {
          op: "setShape",
          shape: { ref: "a" },
          props: { left: 30, top: 10, width: 160, height: 80 },
        },
      ]);
      const [a, b] = (yield* inside) ?? [];
      expect(a?.box).toEqual([30, 10, 160, 80]);
      expect(a?.overflows).toBeUndefined();
      expect(b?.box).toEqual([20, 100, 150, 40]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a slide of 150 things in groups reads within an agent's 64 KB",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const at = Array.from({ length: 150 }, (_, n) => n);
      const { deck, slide } = yield* made(quark, "Many", [
        ...at.map((n) =>
          words(`t${n}`, `Box ${n}: seven of eight survive`, (n % 3) * 310, n * 3, 40),
        ),
        ...at
          .filter((n) => n % 10 === 0)
          .map((n) => group(`g${n}`, ...at.slice(n, n + 10).map((each) => `t${each}`))),
      ]);
      const read = yield* quark.agent.call(Tools.read, { deck, slide, full: true, lines: true });
      expect(read.things.flatMap((each) => each.things ?? [])).toHaveLength(150);
      expect(Buffer.byteLength(JSON.stringify(read))).toBeLessThan(64 * 1024);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a slide whose groups hold too much for one answer reads without it, and each group by its id",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* made(quark, "Dots", []);
      const at = Array.from({ length: 240 }, (_, n) => n);
      const groups: { id: string; dots: string[] }[] = [];
      // A group an edit: one edit takes 500 steps at most.
      for (const top of [0, 120, 240]) {
        const { results } = yield* edit(quark, deck, [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          ...at.map((n) => ({
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "geometric", geometry: "ellipse" },
            box: { left: (n % 40) * 20, top: top + Math.floor(n / 40) * 20, width: 10, height: 10 },
            ref: `d${n}`,
          })),
          group("g", ...at.map((n) => `d${n}`)),
        ]);
        const idOf = (ref: string) => (results?.[ref] as { id: string } | undefined)?.id ?? "";
        groups.push({ id: idOf("g"), dots: at.map((n) => idOf(`d${n}`)) });
      }
      const read = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(read.things).toMatchObject(
        groups.map(({ id }) => ({ id, type: "group", holds: 240 })),
      );
      expect(read.things.some((each) => "things" in each)).toBe(false);
      expect(read.next).toContain("read each with `group`");
      const [, second] = groups;
      const one = yield* quark.agent.call(Tools.read, { deck, slide, group: second?.id ?? "" });
      expect(one.fingerprint).toBe(read.fingerprint);
      expect(one.things.map(({ id }) => id)).toEqual(second?.dots);
      expect(one.things[0]).toMatchObject({ type: "geometricShape", box: [0, 120, 10, 10] });
      expect(one.next).not.toContain("left out");
      expect(
        yield* Effect.flip(quark.agent.call(Tools.read, { deck, slide, group: "9999" })),
      ).toMatchObject({ _tag: "THING_NOT_FOUND" });
    }).pipe(Effect.scoped),
  { timeout: 240_000 },
);

it.effect(
  "a long slide without groups reads whole, and isn't told its groups were left out",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* made(quark, "Long", [words("text", "Short", 48, 48, 60)]);
      const sizeOf = (answer: unknown) => Buffer.byteLength(JSON.stringify(answer));
      const before = yield* quark.agent.call(Tools.read, { deck, slide });
      // Between the size a slide with groups is cut at and the most Matter takes.
      const notes = "n".repeat(65_000 - sizeOf({ ...before, notes: "" }));
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        { op: "setSlideNotes", slide: { ref: "s" }, text: notes },
      ]);
      const read = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(sizeOf(read)).toBeGreaterThan(64_512);
      expect(read.notes).toBe(notes);
      expect(read.next).not.toContain("left out");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a picture whose file the deck doesn't hold says so, and takes a new one",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides("confirmed");
      const folder = yield* scratch;
      const path = yield* pixel(folder);
      const from = yield* made(quark, "Whole", [
        {
          op: "addShape",
          container: { ref: "s" },
          shape: { kind: "picture", path },
          box: { left: 48, top: 48, width: 50, height: 50 },
          ref: "picture",
        },
        words("text", "Rest", 48, 120, 60),
        group("g", "picture", "text"),
      ]);
      const whole = join(folder, "whole.pptx");
      yield* quark.agent.call(Tools.export, { deck: from.deck, path: whole });
      const broken = join(folder, "broken.pptx");
      yield* Effect.promise(async () => {
        const files = Object.entries(unzipSync(new Uint8Array(await readFile(whole))));
        const kept = files.filter(([name]) => !name.startsWith("ppt/media/"));
        expect(kept.length).toBeLessThan(files.length);
        await writeFile(broken, zipSync(Object.fromEntries(kept)));
      });
      const { deck } = yield* quark.agent.call(Tools.import, { path: broken });
      const slide = (yield* quark.agent.call(Tools.outline, { deck })).slides[0]?.id ?? "";
      const id = from.idOf("picture");
      const read = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(read.things[0]?.things?.[0]).toMatchObject({ id, type: "image", missing: true });
      expect(yield* summaryOf(quark, deck, slide)).toContain(
        `The picture file is missing for thing ${id}:`,
      );
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        { op: "getShape", container: { ref: "s" }, key: { id: from.idOf("g") }, ref: "g" },
        { op: "getShape", container: { ref: "g" }, key: { id }, ref: "p" },
        { op: "replacePicture", shape: { ref: "p" }, path },
      ]);
      expect(yield* summaryOf(quark, deck, slide)).not.toContain("missing");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
