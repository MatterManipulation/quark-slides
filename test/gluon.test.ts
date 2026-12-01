// Each deck as a gluon (`held-deck`): found by name newest first, described with slide count and
// open comments, announced live on every change and removal, attached to deck-changing tools, and
// comments carrying attached gluons.
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import type { GluonState } from "@matter/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { DeckGluon, HELD_DECK } from "../src/gluon.js";
import { Decks, Tools } from "../src/service.js";
import { edit, fill, fixture, layoutId, scratch, slides } from "./support.js";

it.effect(
  "a deck is a gluon: found by name newest first, described with slide count and open comments, updated live, and gone once removed",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const first = yield* quark.agent.call(Tools.create, { name: "Quarterly review" });
      const second = yield* quark.agent.call(Tools.create, { name: "Board update" });

      const all = yield* quark.searchGluons("slides", { limit: 10 });
      expect(all.items).toMatchObject([
        { kind: HELD_DECK, id: second.deck, title: "Board update" },
        { kind: HELD_DECK, id: first.deck, title: "Quarterly review" },
      ]);
      expect((yield* quark.searchGluons("slides", { limit: 1 })).more).toBe(true);
      expect(
        (yield* quark.searchGluons("slides", { query: "quarterly", limit: 10 })).items.map(
          (item) => item.id,
        ),
      ).toEqual([first.deck]);

      expect(yield* quark.call(DeckGluon.describe, { id: first.deck })).toEqual({
        title: "Quarterly review",
        status: "Empty",
      });

      const [held] = (yield* quark.searchGluons("slides", { query: "quarterly", limit: 1 })).items;
      if (!held) throw new Error("Expected gluon for deck");
      const heard = (expected: (state: GluonState | null) => boolean) =>
        Effect.gen(function* () {
          const done = yield* Deferred.make<void>();
          yield* quark.watchGluon(held, (state) => {
            if (expected(state)) Deferred.doneUnsafe(done, Effect.void);
          });
          return done;
        });

      const twoSlides = yield* heard(
        (state) => state?.type === "described" && state.description.status === "2 slides",
      );
      const layout = layoutId(first.layouts, "Title Only");
      yield* edit(quark, first.deck, [
        { op: "addSlide", layoutId: layout },
        { op: "addSlide", layoutId: layout },
      ]);
      yield* Deferred.await(twoSlides);

      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: first.deck })).slides;
      if (!slide) throw new Error("Expected added slide");

      const withComment = yield* heard(
        (state) =>
          state?.type === "described" && state.description.status === "2 slides · 1 open comment",
      );
      yield* quark.call(Decks.comment, {
        deck: first.deck,
        slide: slide.id,
        body: "Tighten the opening.",
      });
      yield* Deferred.await(withComment);

      const renamed = yield* heard(
        (state) => state?.type === "described" && state.description.title === "Q4 review",
      );
      yield* quark.call(Decks.rename, { deck: first.deck, name: "Q4 review" });
      yield* Deferred.await(renamed);

      const gone = yield* heard((state) => state?.type === "gone");
      yield* quark.call(Decks.remove, { deck: first.deck });
      yield* Deferred.await(gone);
      expect(yield* quark.call(DeckGluon.describe, { id: first.deck })).toEqual({ gone: true });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "tools that create, import, edit, version or export a deck attach its gluon, and comments carry attached gluons",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;

      const created = yield* quark.agent.mcp("matter_slides_create", { name: "Launch" });
      const createdJson = JSON.parse(
        created.content[0]?.type === "text" ? created.content[0].text : "{}",
      ) as { deck: string; layouts: { id: string; name: string }[] };
      expect(created._meta).toMatchObject({
        "matter/gluons": [{ kind: HELD_DECK, id: createdJson.deck }],
      });

      const edited = yield* quark.agent.mcp("matter_slides_edit", {
        deck: createdJson.deck,
        read: [],
        operations: [{ op: "addSlide", layoutId: layoutId(createdJson.layouts, "Title Only") }],
      });
      expect(edited._meta).toMatchObject({
        "matter/gluons": [{ kind: HELD_DECK, id: createdJson.deck }],
      });

      const saved = yield* quark.agent.mcp("matter_slides_save_version", {
        deck: createdJson.deck,
        note: "First slide",
      });
      expect(saved._meta).toMatchObject({
        "matter/gluons": [{ kind: HELD_DECK, id: createdJson.deck }],
      });

      const exported = yield* quark.agent.mcp("matter_slides_export", {
        deck: createdJson.deck,
        path: join(folder, "launch.pptx"),
      });
      expect(exported._meta).toMatchObject({
        "matter/gluons": [{ kind: HELD_DECK, id: createdJson.deck }],
      });

      const imported = yield* quark.agent.mcp("matter_slides_import", {
        path: fixture("sample.pptx"),
        name: "Imported sample",
      });
      const importedJson = JSON.parse(
        imported.content[0]?.type === "text" ? imported.content[0].text : "{}",
      ) as { deck: string };
      expect(imported._meta).toMatchObject({
        "matter/gluons": [{ kind: HELD_DECK, id: importedJson.deck }],
      });

      // Comments carry gluons attached by the person or an agent and surface them in comments().
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: createdJson.deck })).slides;
      if (!slide) throw new Error("Expected slide");
      yield* fill(quark, createdJson.deck, slide.id, "Opening slide");

      const [refDeck] = (yield* quark.searchGluons("slides", {
        query: "Imported sample",
        limit: 1,
      })).items;
      if (!refDeck) throw new Error("Expected gluon for imported deck");

      yield* quark.call(Decks.comment, {
        deck: createdJson.deck,
        slide: slide.id,
        body: "Use the layout from this deck.",
        gluons: [
          {
            quark: { id: "slides", installation: refDeck.quark.installation, title: "Slides" },
            kind: HELD_DECK,
            id: importedJson.deck,
            title: "Imported sample",
          },
        ],
      });
      yield* quark.agent.call(Tools.comment, {
        deck: createdJson.deck,
        slide: slide.id,
        body: "Referencing the same deck from an agent.",
        gluons: [{ quark: "slides", kind: HELD_DECK, id: importedJson.deck }],
      });

      const listed = yield* quark.agent.call(Tools.comments, { deck: createdJson.deck });
      expect(listed.comments).toHaveLength(2);
      expect(listed.comments[0]?.gluons).toEqual([
        { quark: "slides", kind: HELD_DECK, id: importedJson.deck, title: "Imported sample" },
      ]);
      expect(listed.comments[1]?.gluons).toEqual([
        { quark: "slides", kind: HELD_DECK, id: importedJson.deck, title: "Imported sample" },
      ]);

      // Preview returns live SVG for gluon tiles and updates after an edit.
      const preview = yield* quark.call(Decks.preview, { deck: createdJson.deck });
      expect(preview).toMatchObject({
        deck: createdJson.deck,
        name: "Launch",
        slideCount: 1,
        slideId: slide.id,
        slideNumber: 1,
      });
      expect(preview.svg).toContain(">Opening slide<");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
