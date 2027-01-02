// What an agent meets making a deck: named steps and the ids they answer, refusals that say
// what an operation takes, reads that show colours and cells, and the deck-wide acts.
import { randomFillSync } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { unzipSync } from "fflate";
import { PNG } from "pngjs";
import { DeckNotFound, EditRefused } from "../src/errors.js";
import { Pages, Tools } from "../src/service.js";
import { fixture, layoutId, type Running, readAll, scratch, slides } from "./support.js";

/** A one-pixel PNG, and a two-by-one one: another picture with another aspect. */
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const WIDE =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mP8z8DwHwQYGBgAJPsD/bw0yp4AAAAASUVORK5CYII=";

const writePng = (folder: string, name: string, base64: string) =>
  Effect.promise(async () => {
    const { writeFile } = await import("node:fs/promises");
    const path = join(folder, name);
    await writeFile(path, Buffer.from(base64, "base64"));
    return path;
  });

/** A new deck with one Blank slide, and that slide's id. */
const blankSlide = (quark: Running, name: string) =>
  Effect.gen(function* () {
    const made = yield* quark.agent.call(Tools.create, { name });
    const added = yield* quark.agent.call(Tools.edit, {
      deck: made.deck,
      read: yield* readAll(quark, made.deck),
      operations: [{ op: "addSlide", layoutId: layoutId(made.layouts, "Blank"), ref: "s" }],
    });
    return { deck: made.deck, layouts: made.layouts, slide: added.results?.s as string };
  });

/** The refusal of an edit that must be refused for one of its steps. */
const refusal = (quark: Running, deck: string, operations: Record<string, unknown>[]) =>
  Effect.flip(
    quark.agent.call(Tools.edit, { deck, read: [], operations: operations as never }),
  ).pipe(
    Effect.map((failure) => {
      if (!(failure instanceof EditRefused)) throw new Error(`Refused ${failure._tag}`);
      return failure;
    }),
  );

it.effect(
  "steps name their answers, a later step points at them, and each new thing answers its id",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Refs" });
      expect(made.size).toEqual({ width: 960, height: 540 });
      const done = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: yield* readAll(quark, made.deck),
        operations: [
          { op: "addSlide", layoutId: layoutId(made.layouts, "Blank"), ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "Seven of eight" },
            box: { left: 48, top: 48, width: 400 },
            ref: "title",
          },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "geometric", geometry: "rect" },
          },
          { op: "setFont", shape: { ref: "title" }, font: { size: 40, color: "#FF5A1F" } },
          { op: "readText", shape: { ref: "title" }, ref: "words" },
        ],
      });
      const slide = done.results?.s as string;
      expect(done.results).toEqual({
        s: slide,
        title: { id: "2", slide },
        "2": { id: "3", slide },
        words: "Seven of eight",
      });
      // The next call names them by those ids.
      const read = yield* quark.agent.call(Tools.read, { deck: made.deck, slide });
      expect(read.things.map(({ id, color }) => ({ id, color }))).toEqual([
        { id: "2", color: "#FF5A1F" },
        { id: "3", color: undefined },
      ]);
      // A step that points at a name no earlier step has is refused before anything runs.
      const unnamed = yield* refusal(quark, made.deck, [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        { op: "deleteShape", shape: { ref: "t" } },
      ]);
      expect(unnamed).toMatchObject({ _tag: "EDIT_REFUSED", operation: 1, op: "deleteShape" });
      expect(unnamed.reason).toContain('"t"');
      expect((yield* quark.agent.call(Tools.read, { deck: made.deck, slide })).things).toHaveLength(
        2,
      );
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a field an operation doesn't take is refused by name, with the fields it takes",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Fields");
      const find = [
        { op: "getSlide", key: { id: slide }, ref: "s" },
        {
          op: "addShape",
          container: { ref: "s" },
          shape: { kind: "textBox", text: "x" },
          ref: "t",
        },
      ];
      const margin = yield* refusal(quark, deck, [
        ...find,
        { op: "setTextFrame", shape: { ref: "t" }, props: { marginLeft: 0 } },
      ]);
      expect(margin).toMatchObject({ _tag: "EDIT_REFUSED", operation: 2, op: "setTextFrame" });
      expect(margin.reason).toContain('"marginLeft"');
      expect(margin.reason).toContain("leftMargin");
      // A picture is swapped with replacePicture: setShape takes no path.
      const swap = yield* refusal(quark, deck, [
        ...find,
        { op: "setShape", shape: { ref: "t" }, props: { path: "/a.png" } },
      ]);
      expect(swap.reason).toContain('"path"');
      const missing = yield* refusal(quark, deck, [
        ...find,
        { op: "setTableSize", shape: { ref: "t" }, index: 0, size: 100 },
      ]);
      expect(missing.reason).toBe("give target");
      expect(missing.takes).toBe("shape, target, index, size, ref");
      const unknown = yield* refusal(quark, deck, [{ op: "setColour" }]);
      expect(unknown.reason).toBe('there\'s no operation "setColour"');
      // The engine's own refusal names the step and what its operation takes.
      const engine = yield* refusal(quark, deck, [
        ...find,
        { op: "setFont", shape: { ref: "t" }, font: { size: 12 }, span: { start: 0, length: 9 } },
      ]);
      expect(engine).toMatchObject({
        operation: 2,
        op: "setFont",
        takes: "shape, font, span, cell, ref",
      });
      expect((yield* quark.agent.call(Tools.read, { deck, slide })).things).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a read gives colours, a table's cells, and no overflow for a shape without text",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Read");
      yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "geometric", geometry: "rect" },
            box: { left: 48, top: 100, width: 400, height: 1 },
            ref: "rule",
          },
          { op: "setFill", shape: { ref: "rule" }, fill: { kind: "solid", color: "#E10600" } },
          { op: "setLine", shape: { ref: "rule" }, line: { visible: false } },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: {
              kind: "table",
              rows: 2,
              columns: 2,
              values: [
                ["a", "b"],
                ["c", "d"],
              ],
            },
            box: { left: 48, top: 200, width: 600 },
          },
        ],
      });
      const read = yield* quark.agent.call(Tools.read, { deck, slide });
      const [rule, table] = read.things;
      expect(rule).toEqual({
        id: "2",
        type: "geometricShape",
        box: [48, 100, 400, 1],
        fill: "#E10600",
      });
      expect(table).toMatchObject({
        type: "table",
        cells: [
          ["a", "b"],
          ["c", "d"],
        ],
      });
      expect(table?.box[2]).toBe(600);
      expect(read.next).not.toContain("overflows");
      const full = yield* quark.agent.call(Tools.read, { deck, slide, full: true });
      expect(Object.keys(full.things[0] ?? {})).toContain("name");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a value an operation doesn't take is refused with what to give, and every one the engine takes runs",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Values");
      const shape = { ref: "t" };
      const add = (kind: Record<string, string | number>) => ({
        op: "addShape",
        container: { ref: "s" },
        shape: kind,
        ref: "t",
      });
      const found = { op: "getSlide", key: { id: slide }, ref: "s" };
      const text = [found, add({ kind: "textBox", text: "x" })];
      const line = [found, add({ kind: "line", connector: "straight" })];
      const table = [found, add({ kind: "table", rows: 1, columns: 1 })];
      const why = (steps: Record<string, unknown>[]) =>
        Effect.map(refusal(quark, deck, steps), ({ reason }) => reason);
      const paragraph = (given: Record<string, unknown>) => [
        ...text,
        { op: "setParagraph", shape, paragraph: given },
      ];
      const frame = (props: Record<string, unknown>) => [
        ...text,
        { op: "setTextFrame", shape, props },
      ];
      const outline = (given: Record<string, unknown>) => [
        ...line,
        { op: "setLine", shape, line: given },
      ];
      expect(yield* why(paragraph({ bulletType: "bullet" }))).toBe(
        'paragraph.bulletType can\'t be "bullet". It is one of none, char, autonum',
      );
      expect(yield* why(paragraph({ alignment: "center" }))).toContain("one of l, ctr, r, just");
      expect(yield* why(frame({ verticalAlignment: "middle" }))).toContain("one of t, ctr, b");
      expect(yield* why(frame({ autoSize: "fit" }))).toContain("one of none, normal, shape");
      expect(yield* why(outline({ dashStyle: "dashed" }))).toContain("one of solid, dot, dash");
      for (const end of ["head", "tail"])
        expect(yield* why(outline({ [end]: "circle" }))).toContain("stealth, oval, diamond");
      expect(
        yield* why([...table, { op: "styleTable", shape, style: { rules: "grid" } }]),
      ).toContain("one of none, horizontal, all");
      // Too many to list: a few common ones.
      const geometry = yield* why([
        found,
        add({ kind: "geometric", geometry: "roundedRectangle" }),
      ]);
      expect(geometry).toBe(
        'shape.geometry can\'t be "roundedRectangle". It is a preset shape: rect, roundRect, ellipse, triangle, line, …',
      );
      expect(yield* why([...table, { op: "setText", shape, text: "x" }])).toContain("give cell");
      const folder = yield* scratch;
      const notes = join(folder, "notes.png");
      yield* Effect.promise(() => writeFile(notes, "not a picture"));
      const pictured = yield* refusal(quark, deck, [found, add({ kind: "picture", path: notes })]);
      expect(pictured).toMatchObject({ operation: 1, op: "addShape", ref: "t" });
      expect(pictured.reason).toContain(notes);

      // The rarer values the docs leave out still run.
      const ran = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          ...text,
          ...["justLow", "dist", "thaiDist", "ctr"].map((alignment) => ({
            op: "setParagraph",
            shape,
            paragraph: { alignment, bulletType: "char" },
          })),
          { op: "setTextFrame", shape, props: { verticalAlignment: "ctrCentered" } },
          { op: "setLine", shape, line: { dashStyle: "sysDashDotDot", style: "tri" } },
          { op: "readParagraph", shape, ref: "p" },
        ],
      });
      expect(ran.results?.p).toMatchObject({ alignment: "ctr", bulletType: "char" });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a name several decks have answers their ids, and a version that isn't there where to find them",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const one = yield* quark.agent.call(Tools.create, { name: "Twin" });
      const two = yield* quark.agent.call(Tools.create, { name: "twin" });
      const twins = yield* Effect.flip(quark.agent.call(Tools.outline, { deck: "twin" }));
      if (!(twins instanceof DeckNotFound)) throw new Error(`Refused ${twins._tag}`);
      expect(twins.message).toBe("Several decks have that name.");
      expect([...(twins.sharing ?? [])].sort()).toEqual([one.deck, two.deck].sort());
      expect(twins.agentGuidance).toContain(one.deck);
      expect(twins.agentGuidance).toContain(two.deck);
      const none = yield* Effect.flip(quark.agent.call(Tools.outline, { deck: "triplet" }));
      expect(none).toMatchObject({ message: "That deck isn't in Slides." });
      const gone = yield* Effect.flip(
        quark.agent.call(Tools.restore, { deck: one.deck, version: 9 }),
      );
      expect(gone).toMatchObject({
        code: "VERSION_NOT_FOUND",
        agentGuidance: expect.stringContaining("matter_slides_versions"),
      });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "replaceText given a thing changes that thing only, and replaceColor the whole deck",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, layouts, slide } = yield* blankSlide(quark, "Replace");
      const tag = (s: string) => ({
        op: "addShape",
        container: { ref: s },
        shape: { kind: "textBox", text: "OBS. 06" },
      });
      const made = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "one" },
          { op: "addSlide", layoutId: layoutId(layouts, "Blank"), ref: "two" },
          { ...tag("one"), ref: "a" },
          { ...tag("two"), ref: "b" },
          { op: "setFont", shape: { ref: "a" }, font: { color: "#7FB8B0" } },
          { op: "setFill", shape: { ref: "b" }, fill: { kind: "solid", color: "#7fb8b0" } },
        ],
      });
      const a = made.results?.a as { id: string; slide: string };
      const replaced = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: a.slide }, ref: "s" },
          { op: "getShape", container: { ref: "s" }, key: { id: a.id }, ref: "t" },
          { op: "replaceText", query: "06", replacement: "04", shape: { ref: "t" }, ref: "n" },
          { op: "replaceColor", from: "#7FB8B0", to: "#A3D6CC", ref: "colours" },
        ],
      });
      // One tag's text; the colour wherever it was set (a run and its paragraph's end, a fill).
      expect(replaced.results).toEqual({ n: 1, colours: 3 });
      const two = made.results?.two as string;
      expect((yield* quark.agent.call(Tools.read, { deck, slide: slide })).things[0]).toMatchObject(
        {
          text: "OBS. 04",
          color: "#A3D6CC",
        },
      );
      expect((yield* quark.agent.call(Tools.read, { deck, slide: two })).things[0]).toMatchObject({
        text: "OBS. 06",
        fill: "#A3D6CC",
      });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "outline lists the fonts a deck uses, and replaceFont changes one in one step, naming flagged slides",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Faces");
      const made = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "Seven of eight" },
            box: { left: 48, top: 48, width: 400 },
            font: { name: "Cambria", size: 20 },
          },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "table", rows: 1, columns: 2 },
            box: { left: 48, top: 120, width: 400 },
            ref: "table",
          },
          { op: "setTableCell", shape: { ref: "table" }, row: 0, column: 0, text: "Rest" },
          { op: "setTableCell", shape: { ref: "table" }, row: 0, column: 1, text: "Arm" },
          {
            op: "setFont",
            shape: { ref: "table" },
            cell: { row: 0, column: 0 },
            font: { name: "Cambria" },
          },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "2048\n4096\n8192" },
            box: { left: 48, top: 300, width: 300, height: 40 },
            textFrame: { autoSize: "none" },
            font: { name: "Arial", size: 20 },
            ref: "tight",
          },
        ],
      });
      const outlined = yield* quark.agent.call(Tools.outline, { deck, full: true });
      expect(outlined.fonts).toContainEqual({
        name: "Cambria",
        boxes: 2,
        slides: [1],
        exact: false,
      });
      expect(outlined.fonts).toContainEqual({ name: "Arial", boxes: 1, slides: [1], exact: true });
      const replaced = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [{ op: "replaceFont", from: "Cambria", to: "Times New Roman", ref: "faces" }],
      });
      const tight = (made.results?.tight as { id: string } | undefined)?.id ?? "";
      expect(replaced.results?.faces).toMatchObject({
        flagged: [{ slide, number: 1, things: [tight] }],
      });
      expect(
        (replaced.results?.faces as { changed: number } | undefined)?.changed ?? 0,
      ).toBeGreaterThanOrEqual(2);
      const after = yield* quark.agent.call(Tools.outline, { deck, full: true });
      expect(after.fonts?.map((face) => face.name)).not.toContain("Cambria");
      expect(after.fonts).toContainEqual({
        name: "Times New Roman",
        boxes: 2,
        slides: [1],
        exact: true,
      });
      // Without full, no fonts.
      expect((yield* quark.agent.call(Tools.outline, { deck })).fonts).toBeUndefined();
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a picture swaps in place, a background takes a file, and one picture is stored once",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;
      const pixel = yield* writePng(folder, "pixel.png", PIXEL);
      const wide = yield* writePng(folder, "wide.png", WIDE);
      const { deck, layouts, slide } = yield* blankSlide(quark, "Pictures");
      const placed = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "one" },
          { op: "addSlide", layoutId: layoutId(layouts, "Blank"), ref: "two" },
          {
            op: "setBackground",
            owner: { ref: "one" },
            background: { kind: "picture", path: pixel },
          },
          {
            op: "addShape",
            container: { ref: "one" },
            shape: { kind: "picture", path: pixel },
            box: { left: 100, top: 100, width: 200, height: 200 },
            ref: "p",
          },
          { op: "setShape", shape: { ref: "p" }, props: { altTextDescription: "A dot" } },
          { op: "addShape", container: { ref: "two" }, shape: { kind: "picture", path: pixel } },
        ],
      });
      const p = placed.results?.p as { id: string };
      yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          { op: "getShape", container: { ref: "s" }, key: { id: p.id }, ref: "p" },
          { op: "replacePicture", shape: { ref: "p" }, path: wide },
        ],
      });
      const [swapped] = (yield* quark.agent.call(Tools.read, { deck, slide, full: true })).things;
      // Another aspect fits inside the old box, centred; id and alt text stay.
      expect(swapped).toMatchObject({
        id: p.id,
        type: "image",
        alt: "A dot",
        box: [100, 150, 200, 100],
      });
      const out = join(folder, "pictures.pptx");
      yield* quark.agent.call(Tools.export, { deck, path: out });
      const media = Object.keys(
        unzipSync(new Uint8Array(yield* Effect.promise(() => readFile(out)))),
      ).filter((name) => name.startsWith("ppt/media/"));
      // The dot (background and slide two's picture) once, and the wide picture.
      expect(media).toHaveLength(2);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a deck made from a template that has slides starts with none",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, {
        name: "From sample",
        template: fixture("sample.pptx"),
      });
      expect((yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "look only reads, and export keeps slides as pictures: one as a file, all in a folder, never over files unasked",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides("confirmed");
      const folder = yield* scratch;
      const { deck, slide } = yield* blankSlide(quark, "Shots");
      yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          {
            op: "addSlide",
            layoutId: layoutId((yield* quark.agent.call(Tools.outline, { deck })).layouts, "Blank"),
          },
        ],
      });
      // look takes no path: nothing it does needs the person's yes.
      const listed = new Map((yield* quark.tools).map((tool) => [tool.name, tool]));
      expect(Object.keys(listed.get("matter_slides_look")?.inputSchema.properties ?? {})).toEqual([
        "deck",
        "slides",
      ]);
      /** The page draws each picture asked of it, until `count` were. */
      const drawEach = (count: number) =>
        Effect.gen(function* () {
          for (let n = 0; n < count; n++) {
            const { pictures } = yield* quark.until(
              Pages.asks,
              ({ pictures }) => pictures.length > 0,
            );
            yield* quark.call(Pages.drew, { ask: pictures[0]?.id ?? "", png: PIXEL });
          }
        });
      const exporting = (input: Record<string, unknown>) =>
        Effect.forkChild(quark.agent.call(Tools.export, { deck, ...input } as never));

      const one = join(folder, "first.png");
      const single = yield* exporting({ as: "png", slide, path: one });
      yield* drawEach(1);
      expect(yield* Fiber.join(single)).toMatchObject({ path: one, pictures: 1 });
      expect((yield* Effect.promise(() => stat(one))).size).toBe(
        Buffer.from(PIXEL, "base64").length,
      );
      expect(yield* quark.agent.describe(Tools.export, { deck, as: "png", slide, path: one })).toBe(
        `Export a slide's picture of Shots to ${one}`,
      );

      const all = join(folder, "all");
      const every = yield* exporting({ as: "png", path: all });
      yield* drawEach(2);
      expect(yield* Fiber.join(every)).toMatchObject({ path: all, pictures: 2 });
      expect((yield* Effect.promise(() => readdir(all))).sort()).toEqual(["01.png", "02.png"]);
      expect(
        yield* quark.agent.describe(Tools.export, { deck, as: "png", path: all, replace: true }),
      ).toBe(`Export the slides' pictures of Shots over ${all}`);

      // Files there stay, unless replace says so.
      const there = yield* Effect.flip(
        quark.agent.call(Tools.export, { deck, as: "png", path: all }),
      );
      expect(there).toMatchObject({ _tag: "FILE_EXISTS" });
      const unfit = yield* Effect.flip(
        quark.agent.call(Tools.export, { deck, as: "png", slide, path: all }),
      );
      expect(unfit).toMatchObject({ _tag: "EXPORT_UNFIT" });
      expect(quark.asked).toEqual([]);
      const again = yield* exporting({ as: "png", path: all, replace: true });
      yield* drawEach(2);
      expect(yield* Fiber.join(again)).toMatchObject({ pictures: 2 });
      // Writing over them asked the person first, naming each file.
      expect(quark.asked.map(({ input }) => input)).toEqual([
        expect.objectContaining({
          title: "Replace 2 files?",
          rows: [{ label: "Folder", value: all }],
          details: { label: "Files", items: [{ body: "01.png\n02.png", code: true }] },
        }),
      ]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "pictures of every slide are of the deck as it was asked for, though it is edited and deleted meanwhile, and stop when given up",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides("confirmed");
      const folder = yield* scratch;
      const { deck, layouts, slide } = yield* blankSlide(quark, "Shots");
      // Too large to go inside a slide's SVG: the page reads it from a file.
      const photo = join(folder, "photo.png");
      const png = new PNG({ width: 1000, height: 800 });
      randomFillSync(png.data);
      yield* Effect.promise(() => writeFile(photo, PNG.sync.write(png, { deflateLevel: 0 })));
      const words = (text: string) => ({
        op: "addShape",
        container: { ref: "s" },
        shape: { kind: "textBox", text },
        box: { left: 20, top: 20, width: 400 },
      });
      const added = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "addSlide", layoutId: layoutId(layouts, "Blank"), ref: "s" },
          { op: "addShape", container: { ref: "s" }, shape: { kind: "picture", path: photo } },
          words("Asked"),
        ] as never,
      });
      const last = added.results?.s as string;
      const exporting = (name: string) =>
        Effect.forkChild(
          quark.agent.call(Tools.export, { deck, as: "png", path: join(folder, name) }),
        );
      const asked = Effect.map(
        quark.until(Pages.asks, ({ pictures }) => pictures.length > 0),
        ({ pictures }) => pictures[0],
      );

      // Writing over a file asks the person, which makes the call a task: cancelled, it stops.
      const stopped = join(folder, "stopped");
      yield* Effect.promise(() => mkdir(stopped));
      yield* writePng(stopped, "01.png", WIDE);
      const begun = yield* quark.agent.mcp("matter_slides_export", {
        deck,
        as: "png",
        path: stopped,
        replace: true,
      });
      const { task } = JSON.parse(begun.content[0]?.type === "text" ? begun.content[0].text : "");
      const given = yield* asked;
      yield* quark.call(Pages.drew, { ask: given?.id ?? "", png: PIXEL });
      yield* quark.until(
        Pages.asks,
        ({ pictures }) => pictures.length > 0 && pictures[0]?.id !== given?.id,
      );
      yield* quark.cancelTask(task);
      yield* quark.until(Pages.asks, ({ pictures }) => pictures.length === 0);
      expect(yield* Effect.promise(() => readdir(stopped))).toEqual(["01.png"]);

      const every = yield* exporting("all");
      const first = yield* asked;
      yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: last }, ref: "s" },
          words("Later"),
          { op: "getSlide", key: { id: slide }, ref: "gone" },
          { op: "deleteSlide", slide: { ref: "gone" } },
        ] as never,
      });
      yield* quark.agent.call(Tools.remove, { deck });
      yield* quark.call(Pages.drew, { ask: first?.id ?? "", png: PIXEL });
      const { pictures } = yield* quark.until(
        Pages.asks,
        ({ pictures }) => pictures.length > 0 && pictures[0]?.id !== first?.id,
      );
      expect(pictures[0]?.svg).toContain("Asked");
      expect(pictures[0]?.svg).not.toContain("Later");
      const file = pictures[0]?.pictures[0]?.path ?? "";
      expect((yield* Effect.promise(() => stat(file))).size).toBeGreaterThan(2 * 1024 * 1024);
      yield* quark.call(Pages.drew, { ask: pictures[0]?.id ?? "", png: PIXEL });
      expect(yield* Fiber.join(every)).toMatchObject({ pictures: 2 });
      expect(yield* Effect.promise(() => readdir(join(folder, "all")))).toHaveLength(2);
      // Nothing of the export or the deck stays behind.
      expect(yield* Effect.promise(() => readdir(join(quark.dataDir, "decks")))).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "look and read say when text fits here with less room than PowerPoint may need",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Tight");
      // 144.5 pt of Arial 20 digits in a growing box with half a point to spare
      // (`powerpoint-text.test.ts`): PowerPoint's kerning may take it and wrap a second line.
      const before = yield* quark.agent.call(Tools.read, { deck, slide });
      const made = yield* quark.agent.call(Tools.edit, {
        deck,
        read: [{ slide, fingerprint: before.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "2048 4096 8192" },
            box: { left: 48, top: 48, width: 144.5 + 14.4 + 0.5 },
            font: { name: "Arial", size: 20 },
            ref: "tight",
          },
        ],
      });
      const id = (made.results?.tight as { id: string } | undefined)?.id ?? "";
      const read = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(read.things.find((thing) => thing.id === id)?.overflows).toBe(
        "width: a line within 1 pt of the edge",
      );
      expect(read.next).toContain("or will in PowerPoint");
      const looking = yield* Effect.forkChild(
        quark.agent.call(Tools.look, { deck, slides: [slide] }),
      );
      const { pictures } = yield* quark.until(Pages.asks, ({ pictures }) => pictures.length > 0);
      yield* quark.call(Pages.drew, { ask: pictures[0]?.id ?? "", png: PIXEL });
      expect((yield* Fiber.join(looking)).summary).toContain(
        `Text overflows thing ${id} (width: a line within 1 pt of the edge)`,
      );
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
it.effect(
  "exact line spacing is set, with a caution naming the multiple that looks the same everywhere",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Spacing");
      const before = yield* quark.agent.call(Tools.read, { deck, slide });
      const exactly = (points: number) => ({ lineSpacingRule: "exactly", lineSpacing: points });
      const set = yield* quark.agent.call(Tools.edit, {
        deck,
        read: [{ slide, fingerprint: before.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "Seven of eight" },
            box: { left: 48, top: 48, width: 400 },
            font: { name: "Arial", size: 36 },
            ref: "t",
          },
          { op: "setParagraph", shape: { ref: "t" }, paragraph: exactly(40) },
          { op: "readParagraph", shape: { ref: "t" }, ref: "spacing" },
        ],
      });
      // 40 ÷ (1.2 × 36): the size read after the steps, through the step's own ref.
      expect(set.next).toContain("lineSpacing 0.93 with rule multiple");
      expect(set.results?.spacing).toMatchObject({ lineSpacing: 40, lineSpacingRule: "exactly" });
      // Several steps, one size given inline: each named.
      const again = yield* quark.agent.call(Tools.edit, {
        deck,
        read: [{ slide, fingerprint: set.changedSlides[0]?.fingerprint ?? "" }],
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "Two" },
            box: { left: 48, top: 200, width: 400 },
            font: { size: 20 },
            paragraph: exactly(30),
          },
          {
            op: "setTitle",
            slide: { ref: "s" },
            text: "Title",
            font: { size: 50 },
            paragraph: exactly(60),
          },
        ],
      });
      expect(again.next).toContain("with rule multiple, lineSpacing 1.25 for step 1, 1 for step 2");
      expect(again.next.match(/too far apart/g)).toHaveLength(1);
      // Multiples draw the same everywhere: no caution.
      const plain = yield* quark.agent.call(Tools.edit, {
        deck,
        read: [{ slide, fingerprint: again.changedSlides[0]?.fingerprint ?? "" }],
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "getShape",
            container: { ref: "s" },
            key: { id: (set.results?.t as { id: string } | undefined)?.id ?? "" },
            ref: "t",
          },
          { op: "setParagraph", shape: { ref: "t" }, paragraph: { lineSpacing: 0.9 } },
        ],
      });
      expect(plain.next).not.toContain("Google Slides");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
it.effect(
  "an edit that sets exact spacing on text it then shortens keeps, its caution never failing it",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Shortened");
      const before = yield* quark.agent.call(Tools.read, { deck, slide });
      const set = yield* quark.agent.call(Tools.edit, {
        deck,
        read: [{ slide, fingerprint: before.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "Seven of eight" },
            box: { left: 48, top: 48, width: 400 },
            ref: "t",
          },
          {
            op: "setParagraph",
            shape: { ref: "t" },
            span: { start: 9, length: 5 },
            paragraph: { lineSpacingRule: "exactly", lineSpacing: 40 },
          },
          { op: "setText", shape: { ref: "t" }, text: "Seven" },
          { op: "readText", shape: { ref: "t" }, ref: "text" },
        ],
      });
      expect(set.results?.text).toBe("Seven");
      // The size the span had can't be read now: the caution gives the rule instead.
      expect(set.next).toContain("lineSpacing 40 ÷ (1.2 × its text's size) with rule multiple");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
it.effect(
  "read says why a box is flagged, flags a line that would break at another word, and gives lines",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Reasons");
      const before = yield* quark.agent.call(Tools.read, { deck, slide });
      // Arial 20 digits: "2048 4096 8192" is 144.5 pt. With half a point to spare it ends the
      // first of two lines; a point narrower, "8192" moves down and there are still two lines.
      const fixed = { autoSize: "none", leftMargin: 0, rightMargin: 0 };
      const box = (top: number, width: number, height: number) => ({
        left: 48,
        top,
        width,
        height,
      });
      const made = yield* quark.agent.call(Tools.edit, {
        deck,
        read: [{ slide, fingerprint: before.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "2048 4096 8192 1024" },
            box: box(48, 145, 200),
            textFrame: fixed,
            font: { name: "Arial", size: 20 },
            ref: "edge",
          },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "2048\n4096\n8192" },
            box: box(300, 300, 40),
            textFrame: fixed,
            font: { name: "Arial", size: 20 },
            ref: "short",
          },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "2048 4096 8192 1024" },
            box: box(400, 160, 200),
            textFrame: fixed,
            font: { name: "Arial", size: 20 },
            ref: "roomy",
          },
          { op: "readTextFit", shape: { ref: "short" }, ref: "fit" },
        ],
      });
      const idOf = (ref: string) => (made.results?.[ref] as { id: string } | undefined)?.id;
      const fit = made.results?.fit as { textHeight: number; availableHeight: number };
      const read = yield* quark.agent.call(Tools.read, { deck, slide, lines: true });
      const thing = (ref: string) => read.things.find((each) => each.id === idOf(ref));
      expect(thing("edge")).toMatchObject({
        overflows: "width: a line within 1 pt of the edge",
        lines: ["2048 4096 8192", "1024"],
      });
      const short = Math.ceil((fit.textHeight - fit.availableHeight) * 10) / 10;
      expect(short).toBeGreaterThan(20);
      expect(thing("short")).toMatchObject({
        overflows: `height: ${short} pt short`,
        lines: ["2048", "4096", "8192"],
      });
      expect(thing("roomy")?.overflows).toBeUndefined();
      expect(thing("roomy")?.lines).toEqual(["2048 4096 8192", "1024"]);
      // Without the ask, no lines.
      const plain = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(plain.things.some((each) => "lines" in each)).toBe(false);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
it.effect(
  "a layout's title styled once is every slide's on it",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Layouts" });
      const titleOnly = layoutId(made.layouts, "Title Only");
      const found = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: yield* readAll(quark, made.deck),
        operations: [
          { op: "getMaster", key: { index: 0 }, ref: "m" },
          { op: "getLayout", master: { ref: "m" }, key: { id: titleOnly }, ref: "layout" },
          { op: "listShapes", container: { ref: "layout" }, ref: "things" },
        ],
      });
      const [title] = (found.results?.things ?? []) as { id: string }[];
      yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: yield* readAll(quark, made.deck),
        operations: [
          { op: "getMaster", key: { index: 0 }, ref: "m" },
          { op: "getLayout", master: { ref: "m" }, key: { id: titleOnly }, ref: "layout" },
          { op: "getShape", container: { ref: "layout" }, key: { id: title?.id ?? "" }, ref: "t" },
          { op: "setFont", shape: { ref: "t" }, font: { name: "Arial", size: 60, bold: true } },
          { op: "addSlide", layoutId: titleOnly, ref: "s" },
          { op: "getShape", container: { ref: "s" }, key: { index: 0 }, ref: "st" },
          { op: "setText", shape: { ref: "st" }, text: "Seven of eight survive" },
        ],
      });
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      expect(slide?.title).toBe("Seven of eight survive");
      const read = yield* quark.agent.call(Tools.read, {
        deck: made.deck,
        slide: slide?.id ?? "",
        full: true,
      });
      expect(read.things[0]?.font).toBe("Arial 60 bold");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "masters answer their ids, as a layout names its master",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Masters");
      const done = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "listMasters", ref: "masters" },
          { op: "getMaster", key: { index: 0 }, ref: "m" },
          { op: "readMaster", master: { ref: "m" }, ref: "master" },
          { op: "getSlide", key: { id: slide }, ref: "s" },
          { op: "getSlideLayout", slide: { ref: "s" }, ref: "l" },
          { op: "readLayout", layout: { ref: "l" }, ref: "layout" },
        ],
      });
      const { masters, master, layout } = done.results as {
        masters: unknown;
        master: { id: string };
        layout: { master: unknown };
      };
      expect(master.id).toMatch(/^\d+$/);
      expect(masters).toEqual([master.id]);
      expect(layout.master).toBe(master.id);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "applyLayout puts new placeholders in front of Blank shapes and answers their ids; setTitle sets or promotes a title in one step",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, layouts, slide } = yield* blankSlide(quark, "Titles");
      const titleOnly = layoutId(layouts, "Title Only");
      const blank = layoutId(layouts, "Blank");

      // Full-bleed shape on a Blank slide, then switch to Title Only via layoutId:
      // the added title placeholder lands at the front (after the backdrop) and answers its id.
      const switched = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "geometric", geometry: "rect" },
            box: { left: 0, top: 0, width: 960, height: 540 },
            ref: "backdrop",
          },
          { op: "applyLayout", slide: { ref: "s" }, layoutId: titleOnly, ref: "added" },
        ],
      });
      const added = switched.results?.added as { id: string; slide: string; placeholder: string }[];
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({ slide, placeholder: "title" });
      const readAfterLayout = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(readAfterLayout.things.map((thing) => thing.id)).toEqual([
        (switched.results?.backdrop as { id?: string } | undefined)?.id,
        added[0]?.id,
      ]);

      // setTitle updates the existing title placeholder in place (no duplicate).
      const updated = yield* quark.agent.call(Tools.edit, {
        deck,
        read: [{ slide, fingerprint: readAfterLayout.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          { op: "setTitle", slide: { ref: "s" }, text: "First slide title", ref: "t" },
        ],
      });
      expect(updated.results?.t).toEqual({ id: added[0]?.id, slide });
      expect((yield* quark.agent.call(Tools.outline, { deck })).slides[0]?.title).toBe(
        "First slide title",
      );

      // setTitle on a Blank slide creates a real title at the front in one step.
      const second = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "addSlide", layoutId: blank, ref: "s2" },
          {
            op: "addShape",
            container: { ref: "s2" },
            shape: { kind: "geometric", geometry: "rect" },
            box: { left: 0, top: 0, width: 960, height: 540 },
            ref: "bg2",
          },
          {
            op: "setTitle",
            slide: { ref: "s2" },
            text: "Blank slide real title",
            box: { left: 48, top: 40, width: 800, height: 60 },
            font: { name: "Arial", size: 36, bold: true, color: "#112233" },
            ref: "t2",
          },
        ],
      });
      const s2 = second.results?.s2 as string;
      const t2 = second.results?.t2 as { id: string; slide: string };
      expect(t2.slide).toBe(s2);
      const read2 = yield* quark.agent.call(Tools.read, { deck, slide: s2, full: true });
      expect(read2.things.map((thing) => thing.id)).toEqual([
        (second.results?.bg2 as { id?: string } | undefined)?.id,
        t2.id,
      ]);
      expect(read2.things[1]).toMatchObject({
        placeholder: "title",
        text: "Blank slide real title",
        color: "#112233",
        font: "Arial 36 bold",
      });

      // setTitle with `shape` promotes an existing styled text box on Blank into the slide title.
      const third = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "addSlide", layoutId: blank, ref: "s3" },
          {
            op: "addShape",
            container: { ref: "s3" },
            shape: { kind: "textBox", text: "Existing headline" },
            box: { left: 60, top: 50, width: 700, height: 70 },
            ref: "h",
          },
          { op: "setTitle", slide: { ref: "s3" }, shape: { ref: "h" }, ref: "promoted" },
        ],
      });
      const s3 = third.results?.s3 as string;
      expect(third.results?.promoted).toEqual(third.results?.h);
      const outline = yield* quark.agent.call(Tools.outline, { deck });
      expect(outline.slides.map((each) => each.title)).toEqual([
        "First slide title",
        "Blank slide real title",
        "Existing headline",
      ]);
      expect((yield* quark.agent.call(Tools.read, { deck, slide: s3 })).things[0]).toMatchObject({
        placeholder: "title",
        text: "Existing headline",
      });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "addShape takes inline style, read flags valign/indent/mixed only when present, and deck-only edits say Deck updated",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { deck, slide } = yield* blankSlide(quark, "Polish");

      // Inline styling on addShape (fill, line, textFrame, font, paragraph) in one step.
      yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "Plain top-aligned box" },
            box: { left: 48, top: 40, width: 400, height: 40 },
            fill: { kind: "solid", color: "#F8FAFC" },
            line: { color: "#CBD5E1", weight: 1 },
            textFrame: { autoSize: "none", leftMargin: 0, rightMargin: 0 },
            font: { name: "Arial", size: 18, color: "#0F172A" },
            paragraph: { alignment: "l" },
            ref: "plain",
          },
          {
            op: "addShape",
            container: { ref: "s" },
            shape: { kind: "textBox", text: "Bottom indented mixed" },
            box: { left: 48, top: 120, width: 400, height: 100 },
            textFrame: { autoSize: "none", verticalAlignment: "b" },
            font: { name: "Arial", size: 16, color: "#111111" },
            paragraph: { leftIndent: 24, firstLineIndent: -12 },
            ref: "trapped",
          },
          {
            op: "setFont",
            shape: { ref: "trapped" },
            span: { start: 0, length: 6 },
            font: { bold: true, color: "#CC0000" },
          },
        ],
      });

      const read = yield* quark.agent.call(Tools.read, { deck, slide, full: true });
      const plain = read.things[0];
      const trapped = read.things[1];
      expect(plain).toMatchObject({
        text: "Plain top-aligned box",
        fill: "#F8FAFC",
        line: "#CBD5E1",
        color: "#0F172A",
        font: "Arial 18",
      });
      // Ordinary top-aligned, unindented, single-style boxes emit none of the trap flags.
      expect(plain?.valign).toBeUndefined();
      expect(plain?.indent).toBeUndefined();
      expect(plain?.mixed).toBeUndefined();

      expect(trapped).toMatchObject({
        text: "Bottom indented mixed",
        valign: "b",
        indent: { left: 24, firstLine: -12 },
        mixed: true,
      });

      // Deck-only edit (setProperties) answers "Deck updated (no slide changed)."
      const props = yield* quark.agent.call(Tools.edit, {
        deck,
        read: yield* readAll(quark, deck),
        operations: [{ op: "setProperties", properties: { title: "Polish deck" } }],
      });
      expect(props.changedSlides).toEqual([]);
      expect(props.next).toBe("Deck updated (no slide changed).");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "matter_slides_edit accepts omitted read (default none) when adding slides",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "No read needed" });
      const blank = layoutId(made.layouts, "Blank");

      // Omit `read` completely over MCP: must succeed instead of failing INVALID_INPUT.
      const mcp = yield* quark.agent.mcp("matter_slides_edit", {
        deck: made.deck,
        operations: [{ op: "addSlide", layoutId: blank, ref: "s1" }],
      });
      expect(mcp.isError).not.toBe(true);
      const text = mcp.content
        .filter((part): part is { type: "text"; text: string } => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      expect(text).not.toContain("INVALID_INPUT");

      // And typed call without `read` works too.
      const direct = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        operations: [{ op: "addSlide", layoutId: blank, ref: "s2" }],
      });
      expect(direct.changedSlides).toHaveLength(1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
