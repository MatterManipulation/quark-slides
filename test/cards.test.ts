// @vitest-environment jsdom
// Live cards for tool calls: create, import and edit declare cards with structured outputs
// well within Matter's 32 KB card data limit, and live preview updates as the deck changes. Look
// has none: Matter shows the picture it attaches, once. A drawn card asks only while it is in sight.
import { expect, it } from "@effect/vitest";
import { QUARK_LIMITS } from "@matter/sdk";
import { testClient, testFailure, testWindowPort } from "@matter/testing";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, vi } from "vitest";
import { Decks, Pages } from "../src/service.js";
import { DeckEditedCard } from "../ui/SlideCard.js";
import { fill, fixture, layoutId, slides } from "./support.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

it.effect(
  "create, import and edit declare MCP App cards with compact structured results and live previews, and look only its picture",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const listed = yield* quark.tools;
      const byName = new Map(listed.map((tool) => [tool.name, tool]));
      expect(byName.get("matter_slides_create")?._meta).toMatchObject({
        ui: { resourceUri: "ui://matter/slides/deck-created" },
      });
      expect(byName.get("matter_slides_import")?._meta).toMatchObject({
        ui: { resourceUri: "ui://matter/slides/deck-imported" },
      });
      expect(byName.get("matter_slides_edit")?._meta).toMatchObject({
        ui: { resourceUri: "ui://matter/slides/deck-edited" },
      });
      expect(byName.get("matter_slides_look")?._meta?.ui).toBeUndefined();

      const created = yield* quark.agent.mcp("matter_slides_create", { name: "Card deck" });
      expect(created.structuredContent).toBeDefined();
      expect(JSON.stringify(created.structuredContent).length).toBeLessThan(
        QUARK_LIMITS.cardDataBytes,
      );
      const { deck, layouts } = created.structuredContent as {
        deck: string;
        layouts: { id: string; name: string }[];
      };

      const edited = yield* quark.agent.mcp("matter_slides_edit", {
        deck,
        read: [],
        operations: [{ op: "addSlide", layoutId: layoutId(layouts, "Title Only") }],
      });
      expect(edited.structuredContent).toBeDefined();
      const { changedSlides } = edited.structuredContent as {
        changedSlides: { id: string; fingerprint: string }[];
      };
      const slideId = changedSlides[0]?.id;
      if (!slideId) throw new Error("Expected added slide id");

      // Preview updates live when the deck changes.
      const before = yield* quark.call(Decks.preview, { deck, slide: slideId });
      expect(before.slideCount).toBe(1);
      yield* fill(quark, deck, slideId, "Live card title");
      const after = yield* quark.call(Decks.preview, { deck, slide: slideId });
      expect(after.svg).toContain(">Live card title<");

      // look answers what it saw, and the picture is attached for the agent.
      const looking = yield* Effect.forkChild(
        quark.agent.mcp("matter_slides_look", { deck, slides: [slideId] }),
      );
      const { pictures } = yield* quark.until(Pages.asks, ({ pictures }) => pictures.length > 0);
      const [ask] = pictures;
      if (!ask) throw new Error("Expected picture ask");
      yield* quark.call(Pages.drew, { ask: ask.id, png: PIXEL });
      const looked = yield* Fiber.join(looking);
      const [answer] = looked.content;
      expect(JSON.parse(answer?.type === "text" ? answer.text : "{}")).toMatchObject({
        deck,
        slides: [{ id: slideId, number: 1 }],
      });
      expect(looked.content).toContainEqual(
        expect.objectContaining({ type: "image", mimeType: "image/png", data: PIXEL }),
      );

      // import returns structured content too.
      const imported = yield* quark.agent.mcp("matter_slides_import", {
        path: fixture("sample.pptx"),
      });
      expect(imported.structuredContent).toMatchObject({ slides: 5 });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

let cleanUp = async () => {};
afterEach(async () => {
  await cleanUp();
  cleanUp = async () => {};
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An edit's card over a deck whose slide says `words`: `edit` changes the deck, `see` scrolls
 * the card into sight or out of it, `pictures` are the pictures built for it so far. */
async function drawnCard() {
  let words = "First";
  let edits = 0;
  let scrolled = (_seen: boolean) => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(heard: (seen: { isIntersecting: boolean }[]) => void) {
        scrolled = (seen) => heard([{ isIntersecting: seen }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const pictures: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    pictures.push(blob as Blob);
    return `blob:test/${pictures.length}`;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

  const port = testWindowPort();
  const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, edits)).toISOString();
  const tell = () =>
    port.set(Decks.state, {
      decks: [{ id: "d", name: "North", at: at(), updatedAt: at(), slideCount: 1, versions: [] }],
      comments: [],
    });
  const answers = () => ({
    deck: "d",
    name: "North",
    slideCount: 1,
    slideId: "256",
    slideNumber: 1,
    svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>${words}</text></svg>`,
    fonts: [],
    pictures: [],
    width: 640,
    height: 360,
  });
  port.on(Decks.preview, answers);
  tell();

  const container = document.createElement("div");
  const root = createRoot(container);
  cleanUp = () => act(async () => root.unmount());
  const card = createElement(DeckEditedCard, {
    client: testClient(),
    input: { deck: "d", read: [], operations: [] },
    result: { changedSlides: [{ id: "256", fingerprint: "f" }], results: {} },
    caller: { kind: "outside" },
    callTool: async () => ({}),
  } as unknown as Parameters<typeof DeckEditedCard>[0]);
  await act(async () => root.render(port.window(card).element));
  const settle = () => act(async () => void (await new Promise((done) => setImmediate(done))));
  await settle();
  return {
    port,
    answers,
    container,
    pictures,
    settle,
    asked: () => port.callsOf(Decks.preview).length,
    see: async (seen: boolean) => {
      await act(async () => scrolled(seen));
      await settle();
    },
    edit: async (next = words) => {
      words = next;
      edits += 1;
      await act(async () => tell());
      await settle();
    },
  };
}

it("a card out of sight asks nothing, and shows its slide as it is now once seen", async () => {
  const card = await drawnCard();
  await card.edit("Second");
  expect(card.asked()).toBe(0);

  await card.see(true);
  expect(card.asked()).toBe(1);
  expect(await card.pictures.at(-1)?.text()).toContain("Second");

  await card.see(false);
  await card.edit("Third");
  await card.edit("Fourth");
  expect(card.asked()).toBe(1);
  await card.see(true);
  expect(card.asked()).toBe(2);
  expect(await card.pictures.at(-1)?.text()).toContain("Fourth");
});

it("a card whose slide didn't change keeps its picture when the deck changes", async () => {
  const card = await drawnCard();
  await card.see(true);
  await card.edit();
  expect(card.asked()).toBe(2);
  expect(card.pictures).toHaveLength(1);
  await card.edit("Second");
  expect(card.pictures).toHaveLength(2);
});

it("a card whose preview was refused asks again until its slide is drawn", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const card = await drawnCard();
  card.port.on(Decks.preview, () => {
    throw testFailure({ code: "QUARK_BUSY", message: "Slides has too many calls running" });
  });
  await card.see(true);
  expect(card.container.querySelector("img")).toBeNull();
  expect(card.container.textContent).toContain("Drawing slide…");

  card.port.on(Decks.preview, card.answers);
  await act(async () => void vi.advanceTimersByTime(2000));
  await card.settle();
  expect(card.container.querySelector("img")).not.toBeNull();
});
