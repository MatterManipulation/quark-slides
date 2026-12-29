// The palette index: decks by name first (newest first), then slides by their text opening the
// deck at that slide; plus "Import a deck…" and "New deck" commands with no shortcuts.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { PALETTE_LIMITS } from "@matter/sdk";
import * as Effect from "effect/Effect";
import { test } from "vitest";
import type { Library } from "../src/model.js";
import { paletteOf } from "../src/palette.js";
import type { SlideText } from "../src/reads.js";
import { commands, Decks, Tools } from "../src/service.js";
import { edit, fill, layoutId, slides } from "./support.js";

const deck = (id: string, name: string, at: string, slideCount: number) => ({
  id,
  name,
  at,
  updatedAt: at,
  slideCount,
  versions: [{ n: 1, at, by: "person", reason: "created" as const, changedSlides: [] }],
});

test("paletteOf lists every deck newest first before every slide, and keeps entries within limits", () => {
  const library: Library = {
    decks: [
      deck("old", "Q2 roadmap", "2026-11-01T10:00:00.000Z", 1),
      deck("new", "Launch plan", "2026-11-02T10:00:00.000Z", 2),
    ],
    comments: [
      {
        id: "c1",
        deck: "new",
        version: 1,
        slide: "s1",
        body: "Check numbers",
        by: "person",
        at: "2026-11-02T11:00:00.000Z",
        status: "open",
        replies: [],
      },
    ],
  };
  const slidesByDeck = new Map<string, readonly SlideText[]>([
    [
      "new",
      [
        { id: "s1", number: 1, title: "Launch overview", text: "Launch overview Revenue targets" },
        { id: "s2", number: 2, title: "", text: "Timeline milestones Q4 rollout" },
      ],
    ],
    ["old", [{ id: "o1", number: 1, title: "Recap", text: "Recap" }]],
  ]);

  const entries = paletteOf(library, slidesByDeck);
  expect(entries.map((entry) => [entry.kind, entry.title, entry.target])).toEqual([
    ["Deck", "Launch plan", { kind: "place", view: "deck", params: { id: "new" } }],
    ["Deck", "Q2 roadmap", { kind: "place", view: "deck", params: { id: "old" } }],
    [
      "Slide",
      "Launch overview",
      { kind: "place", view: "deck", params: { id: "new", slide: "s1" } },
    ],
    [
      "Slide",
      "Timeline milestones Q4 rollout",
      { kind: "place", view: "deck", params: { id: "new", slide: "s2" } },
    ],
    ["Slide", "Recap", { kind: "place", view: "deck", params: { id: "old", slide: "o1" } }],
  ]);
  expect(entries[0]?.detail).toBe("2 slides · 1 open comment");
  expect(entries[2]?.detail).toBe("Launch plan · Slide 1 — Revenue targets");

  // Entry cap never drops decks before slides and never exceeds PALETTE_LIMITS.entries.
  const manySlides: SlideText[] = Array.from({ length: 600 }, (_, i) => ({
    id: `slide-${i}`,
    number: i + 1,
    title: `Slide ${i + 1}`,
    text: `Slide ${i + 1} content`,
  }));
  const capped = paletteOf(
    { decks: [deck("big", "Big deck", "2026-11-03T00:00:00.000Z", 600)], comments: [] },
    new Map([["big", manySlides]]),
  );
  expect(capped.length).toBeLessThanOrEqual(PALETTE_LIMITS.entries);
  expect(capped[0]?.kind).toBe("Deck");
});

test("commands declare Import a deck… and New deck with no keyboard shortcuts", () => {
  expect(commands.importDeck).toMatchObject({
    spec: {
      title: "Import a deck…",
      keys: [],
      open: { view: { name: "decks" }, params: { choose: true } },
    },
  });
  expect(commands.newDeck).toMatchObject({
    spec: {
      title: "New deck",
      keys: [],
    },
  });
});

it.live(
  "palette publishes decks and slide text live, opens a deck at the chosen slide, and New deck opens a new deck",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Strategy" });
      const layout = layoutId(made.layouts, "Title and Content");
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layout },
        { op: "addSlide", layoutId: layout },
      ]);
      const [first, second] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!first || !second) throw new Error("Expected two slides");
      yield* fill(quark, made.deck, first.id, "Executive summary", "Key numbers");
      yield* fill(quark, made.deck, second.id, "Risks", "Supply chain mitigation");

      // Wait until the background palette fiber publishes the updated slide text.
      const waitEntries = Effect.gen(function* () {
        for (let attempt = 0; attempt < 600; attempt++) {
          const found = quark.palette.entries;
          if (found.some((entry) => entry.title === "Risks")) return found;
          yield* Effect.sleep("50 millis");
        }
        return quark.palette.entries;
      });
      const entries = yield* waitEntries;
      const deckIdx = entries.findIndex((entry) => entry.id === `deck:${made.deck}`);
      const slideIdx = entries.findIndex((entry) => entry.id === `slide:${made.deck}:${second.id}`);
      expect(deckIdx).toBeGreaterThanOrEqual(0);
      expect(slideIdx).toBeGreaterThan(deckIdx);
      expect(entries[slideIdx]).toMatchObject({
        title: "Risks",
        kind: "Slide",
        detail: "Strategy · Slide 2 — Supply chain mitigation",
      });

      // Running the slide palette entry opens the deck at that exact slide.
      yield* quark.palette.run(`slide:${made.deck}:${second.id}`);
      expect(quark.opened.at(-1)).toMatchObject({
        view: "deck",
        props: { id: made.deck, slide: second.id },
      });

      // Running the "New deck" command's method creates the window's blank deck, one slide to
      // write on, and opens it.
      const created = yield* quark.call(Decks.newDeck);
      expect(created.name).toBe("Untitled deck");
      expect((yield* quark.agent.call(Tools.outline, { deck: created.id })).slides).toHaveLength(1);
      expect(quark.opened.at(-1)).toMatchObject({
        view: "deck",
        props: { id: created.id },
      });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.live(
  "Slides starts and lists its decks before it has read them, and Ctrl+K finds them and their slides after",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const older = yield* quark.agent.call(Tools.create, { name: "Older" });
      const made = yield* quark.agent.call(Tools.create, { name: "Strategy" });
      const layout = layoutId(made.layouts, "Title Only");
      yield* edit(quark, older.deck, [{ op: "addSlide", layoutId: layout }]);
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layout },
        { op: "addSlide", layoutId: layout },
      ]);
      const [first] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!first) throw new Error("Expected a slide");
      yield* fill(quark, made.deck, first.id, "Executive summary");

      // One deck's file can't be read until this test writes it, and the other's record is from
      // before records kept a count. The new name tells this start's index from the last one's.
      const file = join(quark.dataDir, "decks", made.deck, "deck.pptx");
      const bytes = readFileSync(file);
      rmSync(file);
      execFileSync("mkfifo", [file]);
      const library = join(quark.dataDir, "library.json");
      const kept = JSON.parse(readFileSync(library, "utf8"));
      for (const each of kept.data.decks) {
        if (each.id === made.deck) each.name = "Strategy 2027";
        else delete each.slideCount;
      }
      // Older decks fill the index with those two's slides: the first one's file never answers.
      const at = "2020-01-01T00:00:00.000Z";
      for (let n = 0; n < PALETTE_LIMITS.entries - 5; n++)
        kept.data.decks.push({ id: `old${n}`, name: `Old ${n}`, at, slideCount: 1, versions: [] });
      mkdirSync(join(quark.dataDir, "decks", "old0"));
      execFileSync("mkfifo", [join(quark.dataDir, "decks", "old0", "deck.pptx")]);
      writeFileSync(library, JSON.stringify(kept));
      yield* quark.restart;
      expect(
        (yield* quark.agent.call(Tools.decks)).decks
          .slice(0, 2)
          .map(({ name, slides }) => [name, slides]),
      ).toEqual([
        ["Strategy 2027", 2],
        ["Older", 1],
      ]);

      yield* Effect.promise(() => writeFile(file, bytes));
      const found = () =>
        quark.palette.entries.find((entry) => entry.id === `slide:${made.deck}:${first.id}`);
      for (let tries = 0; tries < 600 && !found()?.detail?.includes("2027"); tries++)
        yield* Effect.sleep("50 millis");
      expect(found()).toMatchObject({
        title: "Executive summary",
        detail: "Strategy 2027 · Slide 1",
      });
      expect(quark.palette.entries.map((entry) => entry.title)).toContain("Older");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

test("a slide's words in the palette are cut after a whole word, and its detail goes on from there", () => {
  const words = Array.from({ length: 60 }, (_, at) => `word${at}`).join(" ");
  const library: Library = {
    decks: [deck("d", "Field notes", "2026-11-01T10:00:00.000Z", 1)],
    comments: [],
  };
  const entries = paletteOf(
    library,
    new Map([["d", [{ id: "256", number: 1, title: "", text: words }]]]),
  );
  const slide = entries.find((entry) => entry.kind === "Slide");
  const all = words.split(" ");
  // Each shown word is whole: the title's last word and the detail's first are the text's own.
  const shown = slide?.title.replace(/…$/, "").split(" ") ?? [];
  expect(slide?.title.endsWith("…")).toBe(true);
  expect(shown).toEqual(all.slice(0, shown.length));
  const detailWords = (slide?.detail ?? "").split(" — ")[1]?.replace(/…$/, "").split(" ") ?? [];
  expect(detailWords[0]).toBe(all[shown.length]);
  expect(all).toEqual(expect.arrayContaining(detailWords));
});
