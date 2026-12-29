// Deck-level tools (rename, duplicate, remove, versions, restore, takeBack) and caller signing
// on comments, replies and hand-off replies.
import { expect, it } from "@effect/vitest";
import { Call } from "@matter/sdk/backend";
import { runQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import { caller } from "../src/callers.js";
import { Decks, Tools } from "../src/service.js";
import { edit, fill, fixture, layoutId, quarkFolder } from "./support.js";

const withAnswer = (answer: "confirmed" | "cancelled") =>
  runQuark({ folder: quarkFolder, answer: () => answer });

it.effect("caller signs with Matter's stamp for every agent kind", () =>
  Effect.gen(function* () {
    const run = (agent: Effect.Success<typeof Call>["agent"]) =>
      caller.pipe(
        Effect.provideService(Call, {
          agent,
          attach: () => Effect.void,
        } as never),
      );
    expect((yield* run({ kind: "matter", id: "m1", name: "Matter", access: "own" })).name).toBe(
      "Matter",
    );
    expect(
      (yield* run({
        kind: "quark",
        id: "q1",
        name: "Slides Quark",
        quark: { id: "code", title: "Code" },
        access: "own",
      })).name,
    ).toBe("Slides Quark in Code");
    expect(
      (yield* run({
        kind: "outside",
        id: "o1",
        session: "s1",
        name: "Cursor",
        access: "own",
      })).name,
    ).toBe("Cursor outside Matter");
    expect((yield* run({ kind: "outside", id: "o2", session: "s2", access: "own" })).name).toBe(
      "An agent outside Matter",
    );
    expect((yield* run(undefined)).name).toBe("An agent");
  }),
);

it.effect(
  "rename, duplicate, versions, restore, takeBack, remove and comment signing work for agents",
  () =>
    Effect.gen(function* () {
      const quark = yield* withAnswer("confirmed");
      const made = yield* quark.agent.call(Tools.create, { name: "draft-slug" });
      const titleOnly = layoutId(made.layouts, "Title Only");
      yield* edit(quark, made.deck, [{ op: "addSlide", layoutId: titleOnly }]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("Expected a slide");
      yield* fill(quark, made.deck, slide.id, "Version one");
      const v2 = yield* quark.agent.call(Tools.saveVersion, {
        deck: made.deck,
        note: "First title",
      });

      // Rename: approval line names old and new name, library updates.
      expect(
        yield* quark.agent.describe(Tools.rename, { deck: made.deck, name: "Launch Deck" }),
      ).toBe("Rename draft-slug to Launch Deck");
      const renamed = yield* quark.agent.call(Tools.rename, {
        deck: made.deck,
        name: "Launch Deck",
      });
      expect(renamed).toMatchObject({
        deck: made.deck,
        previous: "draft-slug",
        name: "Launch Deck",
      });
      expect((yield* quark.agent.call(Tools.decks)).decks.map((d) => d.name)).toEqual([
        "Launch Deck",
      ]);

      // Duplicate: copies slides under new name and defaults to "<name> copy".
      expect(
        yield* quark.agent.describe(Tools.duplicate, { deck: made.deck, name: "Backup" }),
      ).toBe("Duplicate Launch Deck as Backup");
      expect(yield* quark.agent.describe(Tools.duplicate, { deck: made.deck })).toBe(
        "Duplicate Launch Deck as Launch Deck copy",
      );
      const copy = yield* quark.agent.call(Tools.duplicate, { deck: made.deck, name: "Backup" });
      expect(copy).toMatchObject({ name: "Backup", slides: 1 });
      const copyOutline = yield* quark.agent.call(Tools.outline, { deck: copy.deck });
      expect(copyOutline.slides[0]?.title).toBe("Version one");

      // Edit original, list versions, restore earlier version.
      yield* fill(quark, made.deck, slide.id, "Version two");
      const listed = yield* quark.agent.call(Tools.versions, { deck: made.deck });
      expect(listed.versions.map((v) => v.version)).toEqual([1, v2.version]);
      expect(
        yield* quark.agent.describe(Tools.restore, { deck: made.deck, version: v2.version }),
      ).toBe(`Restore version ${v2.version} of Launch Deck`);
      const restored = yield* quark.agent.call(Tools.restore, {
        deck: made.deck,
        version: v2.version,
      });
      expect(restored.restored).toBe(v2.version);
      expect(restored.version).toBeGreaterThan(v2.version);
      expect((yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides[0]?.title).toBe(
        "Version one",
      );

      // Comments and replies sign with the calling agent's stamped name, never "Slides Quark".
      const commented = yield* quark.agent.call(Tools.comment, {
        deck: made.deck,
        slide: slide.id,
        body: "Check tone.",
      });
      yield* quark.agent.call(Tools.reply, { comment: commented.comment, body: "Noted." });
      const thread = (yield* quark.agent.call(Tools.comments, { deck: made.deck })).comments[0];
      expect(thread?.by).toContain("outside Matter");
      expect(thread?.by).not.toBe("Slides Quark");
      expect(thread?.replies[0]?.by).toContain("outside Matter");

      // Take back clears an active hand-off without notifying.
      const deckRecord = (yield* quark.read(Decks.state)).decks.find((d) => d.id === made.deck);
      yield* quark.call(Decks.handOff, {
        deck: made.deck,
        seen: deckRecord?.agent?.id ?? null,
        to: "matter",
      });
      expect(yield* quark.agent.describe(Tools.takeBack, { deck: made.deck })).toBe(
        "Take back the hand-off on Launch Deck",
      );
      expect(yield* quark.agent.call(Tools.takeBack, { deck: made.deck })).toMatchObject({
        deck: made.deck,
        cleared: true,
      });
      expect(yield* quark.agent.call(Tools.takeBack, { deck: made.deck })).toMatchObject({
        deck: made.deck,
        cleared: false,
      });

      // Remove asks the person and deletes the copy.
      const removed = yield* quark.agent.call(Tools.remove, { deck: copy.deck });
      expect(removed).toMatchObject({ deck: copy.deck, name: "Backup" });
      expect(quark.asked.at(-1)?.input.title).toBe("Delete Backup?");
      expect((yield* quark.agent.call(Tools.decks)).decks.map((d) => d.id)).toEqual([made.deck]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "the deck list counts a deck's slides right after every way they change",
  () =>
    Effect.gen(function* () {
      const quark = yield* withAnswer("confirmed");
      const count = (id: string) =>
        Effect.map(
          quark.agent.call(Tools.decks),
          ({ decks }) => decks.find((deck) => deck.id === id)?.slides,
        );
      const made = yield* quark.agent.call(Tools.create, { name: "Counted" });
      expect(yield* count(made.deck)).toBe(0);
      const add = { op: "addSlide", layoutId: layoutId(made.layouts, "Title Only") };
      yield* edit(quark, made.deck, [add, add]);
      expect(yield* count(made.deck)).toBe(2);
      const two = yield* quark.agent.call(Tools.saveVersion, { deck: made.deck, note: "Two" });
      yield* edit(quark, made.deck, [add]);
      expect(yield* count(made.deck)).toBe(3);
      yield* quark.agent.call(Tools.restore, { deck: made.deck, version: two.version });
      expect(yield* count(made.deck)).toBe(2);
      const copy = yield* quark.agent.call(Tools.duplicate, { deck: made.deck });
      expect(yield* count(copy.deck)).toBe(2);

      const path = fixture("sample.pptx");
      const imported = yield* quark.agent.call(Tools.import, { path });
      const outline = yield* quark.agent.call(Tools.outline, { deck: imported.deck });
      expect(outline.slides.length).toBeGreaterThan(0);
      expect(yield* count(imported.deck)).toBe(outline.slides.length);
      const branded = yield* quark.agent.call(Tools.create, { name: "Branded", template: path });
      expect(yield* count(branded.deck)).toBe(0);
      expect(yield* count((yield* quark.call(Decks.newDeck)).id)).toBe(1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "one save answers many of its deck's comments, and a deleted deck takes only its own comments",
  () =>
    Effect.gen(function* () {
      const quark = yield* withAnswer("confirmed");
      const { deck, layouts } = yield* quark.agent.call(Tools.create, { name: "Plan" });
      yield* edit(quark, deck, [{ op: "addSlide", layoutId: layoutId(layouts, "Title Only") }]);
      const { deck: other } = yield* quark.agent.call(Tools.duplicate, { deck, name: "Other" });
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck })).slides;
      if (!slide) throw new Error("Expected a slide");
      const comment = (on: string, body: string) =>
        Effect.map(
          quark.agent.call(Tools.comment, { deck: on, slide: slide.id, body }),
          (made) => made.comment,
        );
      // The two decks' comments lie between each other in the library.
      const twice = yield* comment(deck, "Shorter.");
      const elsewhere = yield* comment(other, "Not this deck's.");
      const open = yield* comment(deck, "Which year?");
      const wordless = yield* comment(deck, "Typo.");
      const alsoElsewhere = yield* comment(other, "Nor this.");

      const saved = yield* quark.agent.call(Tools.saveVersion, {
        deck,
        note: "Answered",
        replies: [
          { comment: twice, body: "Cut to four words." },
          { comment: elsewhere, body: "Wrong deck." },
          { comment: open, body: "2025 or 2026?", resolve: false },
          { comment: "nobody", body: "Hello?" },
          { comment: wordless },
          { comment: twice, body: "And the subtitle." },
        ],
      });
      expect(saved.resolved).toEqual([twice, wordless, twice]);
      expect(saved.skipped).toEqual([elsewhere, "nobody"]);
      const answered = Effect.map(quark.read(Decks.state), ({ comments }) =>
        comments.map(({ id, status, replies }) => [id, status, replies.map(({ body }) => body)]),
      );
      const own = [
        [twice, "resolved", ["Cut to four words.", "And the subtitle."]],
        [open, "open", ["2025 or 2026?"]],
        [wordless, "resolved", []],
      ];
      expect(yield* answered).toEqual([
        own[0],
        [elsewhere, "open", []],
        own[1],
        own[2],
        [alsoElsewhere, "open", []],
      ]);

      yield* quark.agent.call(Tools.remove, { deck: other });
      expect(yield* answered).toEqual(own);
      expect((yield* quark.read(Decks.state)).decks.map(({ id }) => id)).toEqual([deck]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "remove keeps the deck when the person declines",
  () =>
    Effect.gen(function* () {
      const quark = yield* withAnswer("cancelled");
      const made = yield* quark.agent.call(Tools.create, { name: "Keep Me" });
      const declined = yield* Effect.flip(quark.agent.call(Tools.remove, { deck: made.deck }));
      expect(declined).toMatchObject({ code: "DECLINED" });
      expect((yield* quark.agent.call(Tools.decks)).decks.map((d) => d.id)).toEqual([made.deck]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
