// Live cards for tool calls: create, import and edit declare cards with structured outputs
// well within Matter's 32 KB card data limit, and live preview updates as the deck changes. Look
// has none: Matter shows the picture it attaches, once.
import { expect, it } from "@effect/vitest";
import { QUARK_LIMITS } from "@matter/sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Decks, Pages } from "../src/service.js";
import { fill, fixture, layoutId, slides } from "./support.js";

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
        quark.agent.mcp("matter_slides_look", { deck, slide: slideId }),
      );
      const { pictures } = yield* quark.until(Pages.asks, ({ pictures }) => pictures.length > 0);
      const [ask] = pictures;
      if (!ask) throw new Error("Expected picture ask");
      yield* quark.call(Pages.drew, { ask: ask.id, png: PIXEL });
      const looked = yield* Fiber.join(looking);
      const [answer] = looked.content;
      expect(JSON.parse(answer?.type === "text" ? answer.text : "{}")).toMatchObject({
        deck,
        slide: slideId,
        number: 1,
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
