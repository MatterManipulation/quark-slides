import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { readPptx, writePptx } from "../engine/core/src/store/index.ts";
import { Decks, Pages, Tools } from "../src/service.js";
import { edit, fill, fixture, layoutId, slides } from "./support.js";

/** A one-pixel PNG, as the page answers a picture. */
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

it.effect(
  "an agent looks at a slide the page draws, and is shown it",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Look" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Slide") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");
      yield* fill(quark, made.deck, slide.id, "Hello");
      const looking = yield* Effect.forkChild(
        quark.agent.mcp("matter_slides_look", { deck: made.deck, slides: [slide.id] }),
      );
      const { pictures } = yield* quark.until(Pages.asks, ({ pictures }) => pictures.length > 0);
      const [ask] = pictures;
      if (!ask) throw new Error("The page was asked");
      // The title is drawn in Carlito, the face the deck's Calibri is measured with.
      expect(ask).toMatchObject({ width: 1280, height: 720 });
      expect(ask.fonts.map((font) => font.file)).toContain("Carlito-Regular.ttf");
      expect(ask.svg).toContain(">Hello<");
      yield* quark.call(Pages.drew, { ask: ask.id, png: PIXEL });
      const result = yield* Fiber.join(looking);
      expect(result.isError).not.toBe(true);
      expect(result.content).toContainEqual(
        expect.objectContaining({ type: "image", mimeType: "image/png", data: PIXEL }),
      );
      expect((yield* quark.read(Pages.asks)).pictures).toEqual([]);

      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Slide") },
      ]);
      const [, second] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!second) throw new Error("A second slide was added");
      const live = yield* quark.follow(Decks.deck, { deck: made.deck });

      yield* quark.agent.call(Tools.show, { deck: made.deck, slide: slide.id });
      const firstOpen = quark.opened.at(-1);
      expect(firstOpen).toMatchObject({ view: "deck", props: { id: made.deck } });
      expect(firstOpen?.props).not.toHaveProperty("slide");
      const firstJump = yield* live.until((value) => value.show?.slide === slide.id);
      expect(firstJump.show?.slide).toBe(slide.id);

      yield* quark.agent.call(Tools.show, { deck: made.deck, slide: second.id });
      const secondOpen = quark.opened.at(-1);
      // Same place params as the first open so Matter moves the open window instead of opening a second one.
      expect(secondOpen?.props).toEqual(firstOpen?.props);
      const secondJump = yield* live.until((value) => value.show?.slide === second.id);
      expect(secondJump.show?.slide).toBe(second.id);
      expect(secondJump.show?.id).not.toBe(firstJump.show?.id);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a window replays a deck's commits on the bytes its store opened from, node ids and all",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Shared" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Only") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");
      const [title] = (yield* quark.agent.call(Tools.read, { deck: made.deck, slide: slide.id }))
        .things;
      if (!title) throw new Error("The slide has its title");
      yield* fill(quark, made.deck, slide.id, "First words");

      const live = yield* quark.follow(Decks.deck, { deck: made.deck });
      const { epoch, path } = yield* quark.call(Decks.source, { deck: made.deck });
      const read = readPptx(new Uint8Array(readFileSync(path)));
      if (!read.ok) throw new Error("The source reads");
      const store = openStore(read.pkg);
      const before = yield* live.until((value) => value.epoch === epoch && value.revision === 2);
      yield* fill(quark, made.deck, slide.id, "Then these");
      const followed = yield* live.until((value) => value.epoch === epoch && value.revision === 3);
      expect(followed.changes.map((change) => change.revision)).toEqual([1, 2, 3]);
      // Only the new change was sent: the ones before are the very objects the window had.
      expect(followed.changes[0]).toBe(before.changes[0]);
      expect(followed.changes[1]).toBe(before.changes[1]);
      // A window that opens now has them all.
      const late = yield* quark.follow(Decks.deck, { deck: made.deck });
      expect(yield* late.until(() => true)).toEqual(followed);
      for (const change of followed.changes)
        expect(store.transact(change.ops, { origin: "remote", exact: true }).ok).toBe(true);
      // The title the window replayed to is the backend's, found by the same node ids.
      const said = createStoreAutomationHost(store).execute({
        operations: [
          { op: "getSlide", key: { id: slide.id } },
          { op: "getShape", container: { result: 0 }, key: { id: title.id } },
          { op: "readText", shape: { result: 1 } },
        ],
      });
      expect(said.results[2]).toEqual({
        status: "ok",
        value: { kind: "text", text: "Then these" },
      });
      expect(store.revision).toBe(followed.revision);
      const shown = readPptx(writePptx(store.package));
      expect(shown.ok).toBe(true);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a window has every change of a long run, then only the new ones once the deck opens again",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const { id: deck } = yield* quark.call(Decks.importFile, { path: fixture("sample.pptx") });
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck })).slides;
      if (!slide) throw new Error("The deck has slides");
      const live = yield* quark.follow(Decks.deck, { deck });
      const { epoch } = yield* quark.call(Decks.source, { deck });
      // The slide moved down and up in turn, `count` times in one call: as many changes at once.
      let moved = 0;
      const move = (changeId: string, count: number) =>
        quark.call(Decks.edit, {
          deck,
          changeId,
          edits: Array.from({ length: count }, () => ({
            kind: "move" as const,
            slide: slide.id,
            to: ++moved % 2,
          })),
        });
      const upTo = (last: number) => Array.from({ length: last }, (_, at) => at + 1);

      yield* move("a", 500);
      yield* move("b", 500);
      yield* move("c", 1);
      const long = yield* live.until((value) => value.revision === 1001);
      expect(long.epoch).toBe(epoch);
      expect(long.changes.map((change) => change.revision)).toEqual(upTo(1001));

      // Past 1,000 changes the next edit opens the deck again.
      yield* move("d", 3);
      const again = yield* live.until((value) => value.epoch !== epoch && value.revision === 3);
      expect(again.changes.map((change) => change.revision)).toEqual(upTo(3));
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "each act an agent asks to do reads as one line",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Board update" });
      expect(yield* quark.agent.describe(Tools.create, { name: "Board update" })).toBe(
        "Make the deck Board update",
      );
      expect(
        yield* quark.agent.describe(Tools.create, {
          name: "Board update",
          template: "/tmp/brand.potx",
        }),
      ).toBe("Make the deck Board update from /tmp/brand.potx");
      expect(yield* quark.agent.describe(Tools.import, { path: "/tmp/q3.pptx" })).toBe(
        "Open /tmp/q3.pptx as a deck",
      );
      expect(yield* quark.agent.describe(Tools.import, { path: "/tmp/q3.pptx", name: "Q3" })).toBe(
        "Open /tmp/q3.pptx as Q3",
      );
      expect(
        yield* quark.agent.describe(Tools.edit, {
          deck: made.deck,
          read: [],
          operations: [{ op: "addSlide" }, { op: "addSlide" }],
        }),
      ).toBe("Change Board update (2 operations)");
      expect(
        yield* quark.agent.describe(Tools.edit, {
          deck: made.deck,
          read: [],
          operations: [
            {
              op: "addShape",
              container: { result: 0 },
              shape: { kind: "picture", path: "/tmp/chart.png" },
              box: { left: 0, top: 0, width: 100, height: 100 },
            },
            {
              op: "addShape",
              container: { result: 0 },
              shape: { kind: "picture", path: "/tmp/logo.png" },
              box: { left: 100, top: 0, width: 100, height: 100 },
            },
          ],
        }),
      ).toBe("Change Board update (2 operations, reading /tmp/chart.png, /tmp/logo.png)");
      expect(
        yield* quark.agent.describe(Tools.export, { deck: made.deck, path: "/tmp/board.pptx" }),
      ).toBe("Export Board update to /tmp/board.pptx");
      expect(yield* quark.agent.describe(Tools.show, { deck: "Board update" })).toBe(
        "Show Board update",
      );

      // Reply approval lines match each single act and never misdescribe a combined call.
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Only") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");
      const { comment } = yield* quark.agent.call(Tools.comment, {
        deck: made.deck,
        slide: slide.id,
        body: "Note",
      });
      expect(yield* quark.agent.describe(Tools.reply, { comment, body: "Done" })).toBe(
        "Reply to a comment on Board update",
      );
      expect(yield* quark.agent.describe(Tools.reply, { comment, resolve: true })).toBe(
        "Resolve a comment on Board update",
      );
      expect(yield* quark.agent.describe(Tools.reply, { comment, resolve: false })).toBe(
        "Open a comment again on Board update",
      );
      expect(
        yield* quark.agent.describe(Tools.reply, { comment, body: "Done", resolve: true }),
      ).toBe("Reply to and resolve a comment on Board update");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a drawing failure reported by the page returns a coded failure with guidance",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Draw fail" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Slide") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");

      const looking = yield* Effect.forkChild(
        Effect.flip(quark.agent.call(Tools.look, { deck: made.deck, slides: [slide.id] })),
      );
      const { pictures } = yield* quark.until(Pages.asks, ({ pictures }) => pictures.length > 0);
      const [ask] = pictures;
      if (!ask) throw new Error("The page was asked");
      yield* quark.call(Pages.failed, {
        ask: ask.id,
        message: "font Carlito-Regular.ttf failed to load",
      });
      const failed = yield* Fiber.join(looking);
      expect(failed).toMatchObject({
        _tag: "SLIDE_DRAW_FAILED",
        reason: "font Carlito-Regular.ttf failed to load",
      });
      expect((yield* quark.read(Pages.asks)).pictures).toEqual([]);

      // Over MCP, the agent receives the coded failure and its guidance, not an internal defect.
      const mcpLooking = yield* Effect.forkChild(
        quark.agent.mcp("matter_slides_look", { deck: made.deck, slides: [slide.id] }),
      );
      const { pictures: again } = yield* quark.until(
        Pages.asks,
        ({ pictures }) => pictures.length > 0,
      );
      const [ask2] = again;
      if (!ask2) throw new Error("The page was asked again");
      yield* quark.call(Pages.failed, { ask: ask2.id, message: "image decode failed" });
      const mcpResult = yield* Fiber.join(mcpLooking);
      expect(mcpResult.isError).not.toBe(true);
      const text = mcpResult.content
        .filter((part): part is { type: "text"; text: string } => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      expect(text).toContain("SLIDE_DRAW_FAILED");
      expect(text).toContain("matter_slides_read");
      expect((yield* quark.read(Pages.asks)).pictures).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
