// What the quark's tests share: the running quark, and an agent's edits of it.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import { Tools } from "../src/service.js";

export const quarkFolder = join(import.meta.dirname, "..");
export const fixture = (name: string) => join(import.meta.dirname, "../engine/fixtures", name);

/** Slides built and run as Matter runs it; `answer` is the person's to each card. */
export const slides = (answer?: "confirmed" | "cancelled") =>
  runQuark({ folder: quarkFolder, ...(answer ? { answer: () => answer } : {}) });
export type Running = Effect.Success<ReturnType<typeof slides>>;

/** A folder for files a test writes, removed when its scope ends. */
export const scratch = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "slides-test-"))),
  (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
);

/** The id of the layout named `name` in an outline's or a new deck's layouts. */
export const layoutId = (layouts: readonly { id: string; name: string }[], name: string) => {
  const found = layouts.find((layout) => layout.name === name);
  if (!found) throw new Error(`No layout ${name}`);
  return found.id;
};

/** Every slide of the deck as an agent reads it now, for an edit's `read`. */
export const readAll = (quark: Running, deck: string) =>
  quark.agent
    .call(Tools.outline, { deck })
    .pipe(
      Effect.map(({ slides }) => slides.map(({ id, fingerprint }) => ({ slide: id, fingerprint }))),
    );

/** An agent's edit, having read every slide the deck has now. */
export const edit = (quark: Running, deck: string, operations: Record<string, unknown>[]) =>
  Effect.flatMap(readAll(quark, deck), (read) =>
    quark.agent.call(Tools.edit, { deck, read, operations: operations as never }),
  );

/** Gives the title and the first body placeholder of `slide` the text. */
export const fill = (quark: Running, deck: string, slide: string, title: string, body?: string) =>
  Effect.gen(function* () {
    const read = yield* quark.agent.call(Tools.read, { deck, slide });
    const titled = read.things.find(
      (thing) => thing.placeholder === "title" || thing.placeholder === "ctrTitle",
    );
    const bodied = read.things.find((thing) => thing.placeholder !== undefined && thing !== titled);
    const ops: Record<string, unknown>[] = [{ op: "getSlide", key: { id: slide } }];
    if (titled) {
      ops.push({ op: "getShape", container: { result: 0 }, key: { id: titled.id } });
      ops.push({ op: "setText", shape: { result: ops.length - 1 }, text: title });
    }
    if (bodied && body !== undefined) {
      ops.push({ op: "getShape", container: { result: 0 }, key: { id: bodied.id } });
      ops.push({ op: "setText", shape: { result: ops.length - 1 }, text: body });
    }
    return yield* quark.agent.call(Tools.edit, {
      deck,
      read: [{ slide, fingerprint: read.fingerprint }],
      operations: ops as never,
    });
  });
