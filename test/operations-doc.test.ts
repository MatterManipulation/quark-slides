// `skills/slides/operations.md` is what `OPERATIONS` says, so the reference can't drift from
// what an edit takes. `UPDATE_OPERATIONS=1` writes it again. And each example runs as an agent
// sends it, on a deck where the slide, thing, table, layout, master or section it points at is
// real, so an example aimed at the wrong kind of target fails here.
import { readFileSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { EditRefused } from "../src/errors.js";
import { OPERATIONS, type Operation, operationOf } from "../src/operations.js";
import { operationsDoc } from "../src/operations-doc.js";
import { Tools } from "../src/service.js";
import { checkSteps } from "../src/steps.js";
import { edit, layoutId, scratch, slides } from "./support.js";

const file = join(import.meta.dirname, "../skills/slides/operations.md");

/** A one-pixel PNG, for the examples that name a picture's file. */
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

it("operations.md is written from the operations an edit takes", () => {
  if (process.env.UPDATE_OPERATIONS) writeFileSync(file, operationsDoc());
  expect(readFileSync(file, "utf8")).toBe(operationsDoc());
});

it("the skill's everyday steps are ones an edit takes, each with the fields it needs", () => {
  const skill = readFileSync(join(import.meta.dirname, "../skills/slides/SKILL.md"), "utf8");
  const steps = skill.split("## Steps")[1]?.split("\n## ")[0] ?? "";
  const example = /^`(\[\{"op".*\])`$/m.exec(steps)?.[1] ?? "";
  expect(checkSteps(JSON.parse(example))).toMatchObject({ ok: true });

  const lines = steps.split("\n").filter((line) => line.startsWith("- "));
  const named = lines.flatMap((line) => line.replace(/^- [^:]+: /, "").split(" · "));
  expect(named.length).toBeGreaterThan(20);
  for (const step of named) {
    const [, op = "", rest = ""] = /^`(\w+)` ?(.*)$/.exec(step) ?? [];
    const operation = operationOf(op);
    expect(operation, step).toBeDefined();
    // Its fields alone: what each takes stands in code, braces or brackets, or after `;`.
    const [bare = ""] = rest.replace(/`[^`]*`|\{[^}]*\}|\([^)]*\)/g, "").split(";");
    const fields = bare.match(/\w+\*?/g)?.filter((word) => word !== "or") ?? [];
    const takes = Object.entries(operation?.fields ?? {});
    expect(takes.map(([name]) => name)).toEqual(
      expect.arrayContaining(fields.map((name) => name.replace("*", ""))),
    );
    expect(fields.filter((name) => name.endsWith("*")).sort(), step).toEqual(
      takes
        .filter(([, { required }]) => required)
        .map(([name]) => `${name}*`)
        .sort(),
    );
  }

  const paragraph = OPERATIONS.setParagraph.fields.paragraph?.fields ?? {};
  const shapes = { ...OPERATIONS.addShape.fields, paragraph: { fields: paragraph } };
  for (const [, name = "", held = ""] of steps.matchAll(/(?:^| · )`(\w+)`[^{·]*\{([^}]*)\}/gm)) {
    const known = (shapes as Record<string, { fields?: object }>)[name]?.fields;
    if (!known) continue;
    for (const field of held.replace(/\([^)]*\)/g, "").match(/\w+/g) ?? [])
      expect(Object.keys(known), `${name}.${field}`).toContain(field);
  }
});

/** The names an example points at that steps before it must make. */
const pointedAt = (example: Operation["example"]) => {
  const refs = JSON.stringify(example).match(/"ref":"[^"]+"/g) ?? [];
  const own = (example as { ref?: string }).ref;
  return [...new Set(refs.map((ref) => ref.slice(7, -1)))].filter((ref) => ref !== own);
};

/** The example with each file it names as `png`, a real picture. */
const withFile = (value: unknown, png: string): unknown => {
  if (typeof value === "string") return value.startsWith("/abs/") ? png : value;
  if (Array.isArray(value)) return value.map((each) => withFile(each, png));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, withFile(each, png)]));
};

/** The thing `t` an example of `operation` needs, when a text box won't do. */
const thingFor = (operation: Operation, png: string): Record<string, unknown> | undefined => {
  if (operation.group === "Tables")
    return {
      op: "addShape",
      container: { ref: "s" },
      shape: {
        kind: "table",
        rows: 3,
        columns: 3,
        values: [
          ["a", "b", "c"],
          ["d", "e", "f"],
          ["g", "h", "i"],
        ],
      },
      box: { left: 48, top: 48, width: 600 },
      ref: "t",
    };
  if (operation.example.op === "replacePicture")
    return {
      op: "addShape",
      container: { ref: "s" },
      shape: { kind: "picture", path: png },
      box: { left: 48, top: 48, width: 100 },
      ref: "t",
    };
  if (operation.example.op === "readAdjustments" || operation.example.op === "setAdjustment")
    return {
      op: "addShape",
      container: { ref: "s" },
      shape: { kind: "geometric", geometry: "roundRect" },
      box: { left: 48, top: 48, width: 200, height: 100 },
      ref: "t",
    };
  return undefined;
};

/** The steps that make `name` for an example of `operation`, on a deck whose Blank layout is
 * `blank`, with `png` a picture file. */
const making = (
  name: string,
  operation: Operation,
  blank: string,
  png: string,
): Record<string, unknown>[] => {
  const slide =
    operation.example.op === "getShape"
      ? { op: "getSlide", key: { id: "256" }, ref: "s" }
      : { op: "addSlide", layoutId: blank, ref: "s" };
  const text = (ref: string, top: number) => ({
    op: "addShape",
    container: { ref: "s" },
    shape: { kind: "textBox", text: "Seven of eight survive\nThe eighth went home" },
    box: { left: 48, top, width: 400 },
    ref,
  });
  switch (name) {
    case "s":
      return [slide];
    case "s2":
      return [{ op: "addSlide", layoutId: blank, ref: "s2" }];
    case "t":
      return [thingFor(operation, png) ?? text("t", 48)];
    case "u":
      return [text("u", 200)];
    case "g":
      return [{ op: "group", shapes: [{ ref: "t" }, { ref: "u" }], ref: "g" }];
    case "m":
      return [{ op: "getMaster", key: { index: 0 }, ref: "m" }];
    case "layout":
      return [{ op: "getSlideLayout", slide: { ref: "s" }, ref: "layout" }];
    case "sec":
      return [
        { op: "addSection", name: "Opening", slide: { ref: "s" } },
        { op: "addSection", name: "Results", slide: { ref: "s2" } },
        { op: "getSection", key: { index: 1 }, ref: "sec" },
      ];
    default:
      throw new Error(`No steps make "${name}"`);
  }
};

/** The names whose steps a name's steps point at. */
const NEEDS: Record<string, string[]> = {
  t: ["s"],
  u: ["s"],
  g: ["s", "t", "u"],
  layout: ["s"],
  sec: ["s", "s2"],
};

it.effect(
  "each operation's example runs on what it points at",
  () =>
    Effect.gen(function* () {
      const folder = yield* scratch;
      const png = join(folder, "picture.png");
      yield* Effect.promise(() => writeFile(png, Buffer.from(PIXEL, "base64")));
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Examples" });
      const blank = layoutId(made.layouts, "Blank");
      // Slide 256, which `getSlide`'s example finds, with thing 5 that `getShape`'s finds.
      const fixture = yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: blank, ref: "s" },
        ...[0, 1, 2, 3].map((at) => ({
          op: "addShape",
          container: { ref: "s" },
          shape: { kind: "geometric", geometry: "rect" },
          box: { left: 48 + at * 120, top: 48, width: 100, height: 100 },
          ref: `thing${at}`,
        })),
      ]);
      expect(fixture.results?.s).toBe("256");
      expect(fixture.results?.thing3).toEqual({ id: "5", slide: "256" });

      const refused: string[] = [];
      for (const [name, operation] of Object.entries(OPERATIONS) as [string, Operation][]) {
        const order: string[] = [];
        const add = (ref: string) => {
          if (order.includes(ref) || ref === (operation.example as { ref?: string }).ref) return;
          for (const need of NEEDS[ref] ?? []) add(need);
          order.push(ref);
        };
        for (const ref of pointedAt(operation.example)) add(ref);
        const before = order.flatMap((ref) => making(ref, operation, blank, png));
        const steps = [...before, withFile(operation.example, png) as Record<string, unknown>];
        const checked = checkSteps(steps);
        if (!checked.ok) {
          refused.push(`${name}: ${checked.refused.reason}`);
          continue;
        }
        const ran = yield* Effect.flip(edit(quark, made.deck, steps)).pipe(
          Effect.map((failure) =>
            failure instanceof EditRefused
              ? `${name}: ${failure.reason} (${failure.refusal})`
              : `${name}: ${failure._tag}`,
          ),
          Effect.orElseSucceed(() => undefined),
        );
        if (ran) refused.push(ran);
      }
      expect(refused).toEqual([]);
    }),
  { timeout: 120_000 },
);
