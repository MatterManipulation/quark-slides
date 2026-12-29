// What the person does from the window, through the backend as Matter runs it: edits by the
// file's ids, the slide list's moves, deletes and duplicates, notes, comments that stay on
// their slide, and decks made, renamed and deleted.

import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "@effect/vitest";
import { runQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PNG } from "pngjs";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { deckSections } from "../engine/core/src/automation/commands/slide-sections.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { copyShapes } from "../engine/core/src/editor/clipboard.ts";
import { createPptxEditor } from "../engine/core/src/editor/pptx-editor.ts";
import {
  type PptxPackage,
  presentationInfo,
  readPptx,
  relationshipsOf,
  relsPartName,
  relTarget,
  serializeXmlPart,
  writePptx,
} from "../engine/core/src/store/index.ts";
import { withoutNotesMaster } from "../engine/fixtures/builder.ts";
import { packageIntegrity } from "../engine/fixtures/package-integrity.ts";
import { nextEpoch } from "../src/decks.js";
import type { PersonEdit } from "../src/model.js";
import { editsOf, partNow, slideMark, slideMarks, thingsOf } from "../src/person-edits.js";
import { Decks, Tools } from "../src/service.js";
import { outbox, type Send } from "../ui/outbox.js";
import { DeckReplica } from "../ui/replica.js";
import { addSteps, deleteSteps, duplicateSteps } from "../ui/slide-steps.js";
import { edit, fill, fixture, layoutId, quarkFolder, scratch } from "./support.js";

const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const yes = () => runQuark({ folder: quarkFolder, answer: () => "confirmed" });

it("names each store after the last, even when the clock is set back", () => {
  const first = nextEpoch();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 3_600_000);
  const next = [nextEpoch(), nextEpoch()];
  clock.mockRestore();
  expect([first, ...next].sort()).toEqual([first, ...next]);
});

/** A deck of three slides with titles, and the window's view of its first slide. */
const threeSlides = (quark: Effect.Success<ReturnType<typeof yes>>) =>
  Effect.gen(function* () {
    const made = yield* quark.agent.call(Tools.create, { name: "Plan" });
    const layout = layoutId(made.layouts, "Title Only");
    yield* edit(quark, made.deck, [
      { op: "addSlide", layoutId: layout },
      { op: "addSlide", layoutId: layout },
      { op: "addSlide", layoutId: layout },
    ]);
    const { slides } = yield* quark.agent.call(Tools.outline, { deck: made.deck });
    for (const [at, slide] of slides.entries())
      yield* fill(quark, made.deck, slide.id, `Slide ${at + 1}`);
    return { deck: made.deck, slides: slides.map((slide) => slide.id) };
  });

/** The fixture `name` with files of it changed, in `folder`. */
const withFiles = (name: string, folder: string, files: Record<string, (was: string) => string>) =>
  Effect.promise(async () => {
    const entries = unzipSync(new Uint8Array(readFileSync(fixture(name))));
    for (const [at, change] of Object.entries(files))
      entries[at] = strToU8(change(strFromU8(entries[at] ?? new Uint8Array())));
    const file = join(folder, name);
    await writeFile(file, zipSync(entries));
    return file;
  });

/** The fixture `name` with PowerPoint's own id (p14:creationId) on its first slide, in `folder`. */
const withCreationId = (name: string, folder: string) =>
  withFiles(name, folder, {
    "ppt/slides/slide1.xml": (xml) =>
      xml.replace(
        "</p:sld>",
        '<p:extLst><p:ext uri="{BB962C8B-B14F-4D97-AF65-F5344CB8AC3E}">' +
          '<p14:creationId xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" val="100"/>' +
          "</p:ext></p:extLst></p:sld>",
      ),
  });

/** What `packageIntegrity` says of the deck's file, whatever its slides' parts are named. */
const issuesOf = (quark: { dataDir: string }, deck: string) =>
  Effect.sync(() =>
    packageIntegrity(
      new Uint8Array(readFileSync(join(quark.dataDir, "decks", deck, "deck.pptx"))),
    ).issues.map((issue) => issue.replace(/slide\d+\.xml/, "slide")),
  );

/** A window's session on `base`, which numbers what it makes as a window does. */
const windowOn = (base: PptxPackage) =>
  new DeckReplica({
    deck: "deck",
    epoch: "e1",
    revision: 0,
    base,
    outlet: { pending: () => [], put: () => {} },
    sessionId: "window-1",
  });

/** The deck's file as it is now, opened as the window opens it. */
const shown = (quark: { dataDir: string }, deck: string) =>
  Effect.sync(() => {
    const read = readPptx(
      new Uint8Array(readFileSync(join(quark.dataDir, "decks", deck, "deck.pptx"))),
    );
    if (!read.ok) throw new Error("reads");
    return openStore(read.pkg).package;
  });

it.effect(
  "the person's text edit keeps, sent again after an agent's edit sets nothing again, and an Undo of a thing an agent changed is refused",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const [first] = slides;
      if (!first) throw new Error("slides");
      const read = yield* quark.agent.call(Tools.read, { deck, slide: first });
      const title = read.things[0];
      if (!title) throw new Error("a title");
      const pkg = yield* shown(quark, deck);
      const part = thingsOf(pkg, partOf(pkg, first)).find((each) => each.id === title.id);
      const before = partNow(pkg, { slide: first, thing: title.id, aspect: "text" });
      if (!part || !before) throw new Error("its text");
      // The person's text: the title's body with other words.
      const to = JSON.parse(JSON.stringify(before).replace("Slide 1", "Board review"));
      const edits = [
        { kind: "thing" as const, slide: first, thing: title.id, aspect: "text" as const, to },
      ];
      const once = yield* quark.call(Decks.edit, { deck, changeId: "typed-1", edits });
      const after = yield* quark.agent.call(Tools.read, { deck, slide: first });
      expect(after.things[0]?.text).toBe("Board review");

      // An agent writes the same title, then the window's call goes again (its answer was
      // lost): it sets nothing, even after a restart, and answers where the deck is now.
      yield* fill(quark, deck, first, "The agent's title");
      const live = yield* quark.follow(Decks.deck, { deck });
      const { epoch, revision } = yield* live.until((value) => value.revision > once.revision);
      const twice = yield* quark.call(Decks.edit, { deck, changeId: "typed-1", edits });
      expect(twice).toEqual({ epoch, revision });
      expect(epoch).toBe(once.epoch);
      yield* quark.restart;
      const later = yield* quark.call(Decks.edit, { deck, changeId: "typed-1", edits });
      expect(later.epoch > epoch).toBe(true);
      expect(later.revision).toBe(0);
      expect((yield* quark.agent.call(Tools.read, { deck, slide: first })).things[0]?.text).toBe(
        "The agent's title",
      );

      // The person's Undo of their edit is refused, and a retry of it answers the same.
      const undo = { deck, changeId: "undo-1", edits: [{ ...edits[0], to: before, expect: to }] };
      const refused = yield* quark.call(Decks.edit, undo as never).pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
      const again = yield* quark.call(Decks.edit, undo as never).pipe(Effect.flip);
      expect(again).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
      const kept = yield* quark.agent.call(Tools.read, { deck, slide: first });
      expect(kept.things[0]?.text).toBe("The agent's title");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "words typed before and after an edit of a thing that is gone stay, and that edit alone is refused",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const typed = (slide: string | undefined, words: string, thing?: string) =>
        Effect.gen(function* () {
          if (!slide) throw new Error("slides");
          const [title] = (yield* quark.agent.call(Tools.read, { deck, slide })).things;
          if (!title) throw new Error("a title");
          const pkg = yield* shown(quark, deck);
          const now = partNow(pkg, { slide, thing: title.id, aspect: "text" });
          const to = JSON.parse(JSON.stringify(now).replace(/Slide \d/, words));
          return {
            kind: "thing" as const,
            slide,
            thing: thing ?? title.id,
            aspect: "text" as const,
            to,
          };
        });
      const edits = [
        yield* typed(slides[0], "Before it"),
        yield* typed(slides[1], "Nowhere", "999"),
        yield* typed(slides[2], "After it"),
      ];
      const refused = yield* quark
        .call(Decks.edit, { deck, changeId: "around", edits })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "thing-gone" });
      const { slides: now } = yield* quark.agent.call(Tools.outline, { deck });
      expect(now.map((slide) => slide.title)).toEqual(["Before it", "Slide 2", "After it"]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a gesture of more than 500 things goes out as one batch, set once though its answer is lost, and its Undo leaves only what someone changed",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const slide = slides[0] ?? "";
      const things = Effect.map(shown(quark, deck), (pkg) => thingsOf(pkg, partOf(pkg, slide)));
      const id = (yield* things)[0]?.id ?? "";
      const title = partNow(yield* shown(quark, deck), { slide, thing: id, aspect: "whole" });
      const pasted = Array.from({ length: 600 }, (_, at) => ({
        kind: "thing" as const,
        slide,
        thing: String(1000 + at),
        aspect: "whole" as const,
        at: 1 + at,
        to: JSON.parse(JSON.stringify(title).replace(`"value":"${id}"`, `"value":"${1000 + at}"`)),
      }));

      // The first answer is lost on its way, after the deck took the batch.
      const run = Effect.runPromiseWith(yield* Effect.context<never>());
      const asked: Parameters<Send>[0][] = [];
      const send: Send = async (input) => {
        asked.push(input);
        const ran = await run(
          quark.call(Decks.edit, input).pipe(
            Effect.match({
              onSuccess: (value) => ({ outcome: "answered" as const, ok: true as const, value }),
              onFailure: (problem) => ({
                outcome: "answered" as const,
                ok: false as const,
                problem,
              }),
            }),
          ),
        );
        return asked.length === 1
          ? { outcome: "unknown", problem: { message: "The call was cut." } as never }
          : ran;
      };
      outbox.reset();
      outbox.put("here", deck, pasted, send);
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          const { out, waiting } = outbox.lane("here", deck);
          expect([out, waiting]).toEqual([undefined, []]);
        }, 60_000),
      );
      expect(outbox.lane("here", deck).refused).toBeUndefined();
      expect(asked.map(({ edits }) => edits.length)).toEqual([600, 600]);
      expect(asked[1]?.changeId).toBe(asked[0]?.changeId);
      expect(yield* things).toHaveLength(601);

      // Someone else changes the last thing: the Undo takes all the others away.
      const last = { kind: "thing" as const, slide, thing: "1599", aspect: "text" as const };
      yield* quark.call(Decks.edit, { deck, changeId: "else", edits: [{ ...last, to: null }] });
      const undo = pasted.map(({ at: _at, to, ...rest }) => ({ ...rest, to: null, expect: to }));
      const refused = yield* quark
        .call(Decks.edit, { deck, changeId: "undo-1", edits: undo })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
      expect((yield* things).map((each) => each.id)).toEqual([id, "1599"]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "the slide list moves, duplicates, deletes and brings back slides by their ids, and comments stay on theirs",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const [a, b, c] = slides;
      if (!a || !b || !c) throw new Error("slides");
      const said = yield* quark.call(Decks.comment, { deck, slide: c, body: "Shorter, please" });

      yield* quark.call(Decks.edit, {
        deck,
        changeId: "c1",
        edits: [{ kind: "move", slide: c, to: 0 }],
      });
      const ids = () =>
        quark.agent
          .call(Tools.outline, { deck })
          .pipe(Effect.map((o) => o.slides.map((s) => s.id)));
      expect(yield* ids()).toEqual([c, a, b]);
      // The comment is still on its slide, now first.
      const comments = yield* quark.agent.call(Tools.comments, { deck });
      expect(comments.comments).toEqual([
        expect.objectContaining({ id: said.id, slide: c, slideNumber: 1 }),
      ]);

      // Duplicate as a slide of the window's choosing, twice: one copy.
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "c2",
        edits: [{ kind: "duplicate", slide: a, as: "9001" }],
      });
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "c3",
        edits: [{ kind: "duplicate", slide: a, as: "9001" }],
      });
      expect(yield* ids()).toEqual([c, a, "9001", b]);

      // Delete, then bring back: the same id, the comment with it.
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "c4",
        edits: [{ kind: "delete", slide: c }],
      });
      expect(yield* ids()).toEqual([a, "9001", b]);
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "c5",
        edits: [{ kind: "restore", slide: c, at: 0 }],
      });
      expect(yield* ids()).toEqual([c, a, "9001", b]);
      const back = yield* quark.agent.call(Tools.comments, { deck });
      expect(back.comments).toEqual([expect.objectContaining({ slide: c, slideNumber: 1 })]);
      const restored = yield* quark.agent.call(Tools.read, { deck, slide: c });
      expect(restored.things[0]?.text).toBe("Slide 3");

      // Notes, set and set again to the same.
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "c6",
        edits: [{ kind: "notes", slide: a, text: "Say hello" }],
      });
      const noted = yield* quark.agent.call(Tools.read, { deck, slide: a });
      expect(noted.notes).toBe("Say hello");
      const stale = yield* quark
        .call(Decks.edit, {
          deck,
          changeId: "c7",
          edits: [{ kind: "notes", slide: a, text: "Older", expect: "Something else" }],
        })
        .pipe(Effect.flip);
      expect(stale).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "the first note in a deck with no notes master is kept with the words typed beside it, and undone",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const made = yield* threeSlides(quark);
      const file = join(yield* scratch, "bare.pptx");
      const bytes = readFileSync(join(quark.dataDir, "decks", made.deck, "deck.pptx"));
      yield* Effect.promise(() => writeFile(file, withoutNotesMaster(new Uint8Array(bytes))));
      const { deck } = yield* quark.agent.call(Tools.import, { path: file });
      const pkg = yield* shown(quark, deck);
      expect(presentationInfo(pkg).notesMasterPart).toBeUndefined();
      const [slide = ""] = made.slides;
      const [title] = thingsOf(pkg, partOf(pkg, slide));
      const text = { slide, thing: title?.id ?? "", aspect: "text" as const };
      const to = JSON.parse(JSON.stringify(partNow(pkg, text)).replace("Slide 1", "Board review"));
      const note = { kind: "notes" as const, slide };
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "first-note",
        edits: [
          { kind: "thing", ...text, to },
          { ...note, text: "Say hello", expect: "" },
        ],
      });
      const kept = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(kept.things[0]?.text).toBe("Board review");
      expect(kept.notes).toBe("Say hello");
      expect(presentationInfo(yield* shown(quark, deck)).notesMasterPart).toBeDefined();
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "undo-note",
        edits: [{ ...note, text: "", expect: "Say hello" }],
      });
      const undone = yield* quark.agent.call(Tools.read, { deck, slide });
      expect(undone.notes ?? "").toBe("");
      expect(undone.things[0]?.text).toBe("Board review");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "notes on a notes slide that doesn't read are refused alone, and the words around them are kept",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const made = yield* threeSlides(quark);
      const [slide = "", second = ""] = made.slides;
      const note = { kind: "notes" as const, slide };
      yield* quark.call(Decks.edit, {
        deck: made.deck,
        changeId: "note",
        edits: [{ ...note, text: "Old" }],
      });
      const bytes = readFileSync(join(quark.dataDir, "decks", made.deck, "deck.pptx"));
      const files = unzipSync(new Uint8Array(bytes));
      const broken = Object.keys(files).filter((name) => /notesSlide\d+\.xml$/.test(name));
      expect(broken).toHaveLength(1);
      for (const name of broken) files[name] = strToU8("<p:notes><broken");
      const file = join(yield* scratch, "broken.pptx");
      yield* Effect.promise(() => writeFile(file, zipSync(files)));
      const { deck } = yield* quark.agent.call(Tools.import, { path: file });
      const pkg = yield* shown(quark, deck);
      const typed = (on: string, from: string, words: string) => {
        const [title] = thingsOf(pkg, partOf(pkg, on));
        const text = { slide: on, thing: title?.id ?? "", aspect: "text" as const };
        const to = JSON.parse(JSON.stringify(partNow(pkg, text)).replace(from, words));
        return { kind: "thing" as const, ...text, to };
      };
      const edits = [
        typed(slide, "Slide 1", "Before"),
        { ...note, text: "Say", expect: "" },
        { ...note, text: "Say hello", expect: "Say" },
        typed(second, "Slide 2", "After"),
      ];
      const sends = quark.call(Decks.edit, { deck, changeId: "typed", edits }).pipe(Effect.flip);
      // Sent again, it answers the same.
      for (const refusal of [yield* sends, yield* sends])
        expect(refusal).toMatchObject({ code: "EDIT_UNKEPT", why: "taken" });
      const words = (yield* quark.agent.call(Tools.outline, { deck })).slides;
      expect(words.map((each) => each.title)).toEqual(["Before", "After", "Slide 3"]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "Undo of Duplicate takes the copy away while it is as made, and is refused once an agent edited it",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const [a, b] = slides;
      if (!a || !b) throw new Error("slides");
      const ids = () =>
        quark.agent
          .call(Tools.outline, { deck })
          .pipe(Effect.map((o) => o.slides.map((s) => s.id)));
      const send = (changeId: string, edits: readonly unknown[]) =>
        quark.call(Decks.edit, { deck, changeId, edits: edits as never });

      // As made: Undo takes the copy away.
      const once = duplicateSteps(yield* shown(quark, deck), [a]);
      yield* send("dup-a", once.forward);
      const [copy] = (yield* ids()).filter((id) => !slides.includes(id));
      if (!copy) throw new Error("a copy");
      yield* send("undo-a", once.back);
      expect(yield* ids()).toEqual(slides);

      // An agent writes on the copy: Undo leaves it.
      const twice = duplicateSteps(yield* shown(quark, deck), [b]);
      yield* send("dup-b", twice.forward);
      const [made] = (yield* ids()).filter((id) => !slides.includes(id));
      if (!made) throw new Error("a copy");
      yield* fill(quark, deck, made, "The agent's copy");
      const refused = yield* send("undo-b", twice.back).pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
      expect(yield* ids()).toContain(made);

      // An agent changes only the copy's speaker notes: Undo leaves it.
      const beforeNotes = yield* ids();
      const noted = duplicateSteps(yield* shown(quark, deck), [a]);
      yield* send("dup-notes", noted.forward);
      const [withNotes] = (yield* ids()).filter((id) => !beforeNotes.includes(id));
      if (!withNotes) throw new Error("a copy");
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: withNotes } },
        { op: "setSlideNotes", slide: { result: 0 }, text: "Agent speaker notes" },
      ]);
      const notesRefused = yield* send("undo-notes", noted.back).pipe(Effect.flip);
      expect(notesRefused).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
      expect(yield* ids()).toContain(withNotes);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it("a slide's mark is the same however its pictures are numbered, and moves with a picture's bytes, its place and the notes", () => {
  const picture = (shade: number) => {
    const png = new PNG({ width: 2, height: 2 });
    png.data.fill(shade);
    return PNG.sync.write(png).toString("base64");
  };
  /** A slide with a picture for each of `shades`, whose relationship ids count from `first`; `link`
   * writes each picture's own attribute and a second one beside it. */
  const deck = (shades: readonly number[], first: number, notes = "Say hello", link = "$&") => {
    const read = readPptx(
      new Uint8Array(readFileSync(join(import.meta.dirname, "../assets/blank.pptx"))),
    );
    if (!read.ok) throw new Error("reads");
    const store = openStore(read.pkg);
    const slide = { result: 0 };
    const made = createStoreAutomationHost(store).execute({
      operations: [
        { op: "addSlide" },
        { op: "setSlideNotes", slide, text: notes },
        ...shades.map((shade) => ({
          op: "addShape" as const,
          container: slide,
          shape: { kind: "picture" as const, base64: picture(shade) },
        })),
      ],
    });
    if (!made.ok) throw new Error(JSON.stringify(made.results));
    const files = unzipSync(writePptx(store.package));
    for (const name of Object.keys(files).filter((each) => /slides\/(_rels\/)?slide1\./.test(each)))
      files[name] = strToU8(
        strFromU8(files[name] ?? new Uint8Array())
          .replace(/"rId(\d+)"/g, (_, id) => `"rId${first + Number(id)}"`)
          .replace(/r:embed=("rId\d+")/g, link),
      );
    const again = readPptx(zipSync(files));
    if (!again.ok) throw new Error("reads again");
    const id = presentationInfo(again.pkg).slides[0]?.sldId ?? "";
    const mark = slideMark(again.pkg, id);
    expect(mark).toEqual(expect.any(String));
    return mark;
  };
  const mark = deck([10, 200], 0);
  expect(deck([10, 200], 40)).toBe(mark);
  expect(deck([10, 201], 0)).not.toBe(mark);
  expect(deck([200, 10], 0)).not.toBe(mark);
  expect(deck([10, 200], 0, "Say goodbye")).not.toBe(mark);
  const linked = deck([10, 200], 0, "Say hello", 'r:embed=$1 r:link="rId99"');
  expect(deck([10, 200], 0, "Say hello", 'r:link="rId99" r:embed=$1')).toBe(linked);
  expect(deck([10, 200], 0, "Say hello", 'r:link=$1 r:embed="rId99"')).not.toBe(linked);
});

it.effect(
  "a slide is deleted right after a picture on it was replaced or pasted, before the answer or after it",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const png = (shade: number) => {
        const made = new PNG({ width: 2, height: 2 });
        made.data.fill(shade);
        return new Uint8Array(PNG.sync.write(made));
      };
      const path = join(yield* scratch, "photo.png");
      yield* Effect.promise(() => writeFile(path, png(10)));
      const acts = [
        { type: "replaceImage", shade: 200, answered: false },
        { type: "replaceImage", shade: 10, answered: true },
        { type: "insertImage", shade: 90, answered: false },
      ] as const;
      for (const [at, { type, shade, answered }] of acts.entries()) {
        const slide = slides[at] ?? "";
        yield* edit(quark, deck, [
          { op: "getSlide", key: { id: slide }, ref: "s" },
          { op: "addShape", container: { ref: "s" }, shape: { kind: "picture", path } },
        ]);
        // The window numbers the new picture its own way. The slide is the deck's first by now.
        const pkg = yield* shown(quark, deck);
        const picture = thingsOf(pkg, partOf(pkg, slide)).at(-1);
        const editor = createPptxEditor({
          modules: [{ id: "collaboration", collaboration: { session: windowOn(pkg) } }],
          substitutes: false,
        });
        yield* Effect.promise(() => editor.load(writePptx(pkg)));
        editor.setSelection({ kind: "shapes", nodeIds: [picture?.el.id ?? ""] });
        const before = editor.session?.store.package ?? pkg;
        const size = { mime: "image/png", width: 2, height: 2 };
        expect(editor.exec({ type, bytes: png(shade), ...size }).ok).toBe(true);
        const after = editor.session?.store.package ?? pkg;
        const edits = editsOf(before, after, [partOf(after, slide)]);
        expect(edits).toHaveLength(1);
        const { forward } = deleteSteps(after, [slide]);
        editor.destroy();
        const batches = answered ? [edits, forward] : [[...edits, ...forward]];
        for (const [n, batch] of batches.entries())
          yield* quark.call(Decks.edit, { deck, changeId: `${slide}-${n}`, edits: batch });
      }
      const left = yield* quark.agent.call(Tools.outline, { deck });
      expect(left.slides).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "Undo of Duplicate works on a PowerPoint slide whose duplication mints a fresh creationId",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const folder = yield* scratch;
      // Slide 1 has PowerPoint's p14:creationId, so duplication must mint a fresh one.
      const file = yield* withCreationId("sample.pptx", folder);
      const imported = yield* quark.call(Decks.importFile, { path: file, name: "CreationId" });
      const deck = imported.id;
      const before = (yield* quark.agent.call(Tools.outline, { deck })).slides.map((s) => s.id);
      const first = before[0];
      if (!first) throw new Error("a slide");
      const steps = duplicateSteps(yield* shown(quark, deck), [first]);
      yield* quark.call(Decks.edit, { deck, changeId: "dup-cid", edits: steps.forward as never });
      const after = (yield* quark.agent.call(Tools.outline, { deck })).slides.map((s) => s.id);
      expect(after).toHaveLength(before.length + 1);
      yield* quark.call(Decks.edit, { deck, changeId: "undo-cid", edits: steps.back as never });
      expect((yield* quark.agent.call(Tools.outline, { deck })).slides.map((s) => s.id)).toEqual(
        before,
      );
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a deck with no slide gets its first from the window, and Undo takes it away until an agent writes on it",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const made = yield* quark.agent.call(Tools.create, { name: "Nothing yet" });
      const ids = () =>
        quark.agent
          .call(Tools.outline, { deck: made.deck })
          .pipe(Effect.map((o) => o.slides.map((s) => s.id)));
      const send = (changeId: string, edits: readonly unknown[]) =>
        quark.call(Decks.edit, { deck: made.deck, changeId, edits: edits as never });
      expect(yield* ids()).toEqual([]);

      const once = addSteps(yield* shown(quark, made.deck));
      yield* send("add-1", once.forward);
      const [first] = yield* ids();
      expect(once.forward).toEqual([{ kind: "add", as: first }]);
      yield* send("undo-1", once.back);
      expect(yield* ids()).toEqual([]);

      // An agent writes on the slide added: Undo leaves it.
      const twice = addSteps(yield* shown(quark, made.deck));
      yield* send("add-2", twice.forward);
      const [second] = yield* ids();
      if (!second) throw new Error("a slide");
      yield* fill(quark, made.deck, second, "The agent's title");
      const refused = yield* send("undo-2", twice.back).pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
      expect(yield* ids()).toEqual([second]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "the person keeps a version of a deck and reads it back",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const kept = yield* quark.call(Decks.saveVersion, { deck, note: "First draft" });
      expect(kept.version).toBeGreaterThan(1);
      const version = yield* quark.call(Decks.version, { deck, version: kept.version });
      const read = readPptx(new Uint8Array(readFileSync(version.path)));
      expect(read.ok && presentationInfo(read.pkg).slides.length).toBe(3);
      const missing = yield* quark.call(Decks.version, { deck, version: 99 }).pipe(Effect.flip);
      expect(missing).toMatchObject({ code: "VERSION_NOT_FOUND" });

      // What a window compares its slides with to dot those changed since: the version's
      // marks, which stay the version's while the deck changes.
      const marks = () => quark.call(Decks.versionMarks, { deck, version: kept.version });
      expect(yield* marks()).toEqual(slideMarks(yield* shown(quark, deck)));
      yield* fill(quark, deck, slides[1] ?? "", "Changed since");
      const now = slideMarks(yield* shown(quark, deck));
      const then = yield* marks();
      expect(slides.map((slide) => then[slide] === now[slide])).toEqual([true, false, true]);
      const none = yield* quark.call(Decks.versionMarks, { deck, version: 99 }).pipe(Effect.flip);
      expect(none).toMatchObject({ code: "VERSION_NOT_FOUND" });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const partOf = (pkg: Parameters<typeof thingsOf>[0], slide: string) =>
  presentationInfo(pkg).slides.find((each) => each.sldId === slide)?.partName ?? "";

it.effect(
  "Undo of a deleted slide brings back that deck's own, though its duplicate shares the slide's id",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const c = slides[2] ?? "";
      const copy = yield* quark.agent.call(Tools.duplicate, { deck, name: "Plan copy" });
      yield* fill(quark, copy.deck, c, "The copy's");
      for (const [at, each] of [deck, copy.deck].entries())
        yield* quark.call(Decks.edit, {
          deck: each,
          changeId: `gone-${at}`,
          edits: [{ kind: "delete", slide: c }],
        });
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "back",
        edits: [{ kind: "restore", slide: c, at: 2 }],
      });
      const restored = yield* quark.agent.call(Tools.read, { deck, slide: c });
      expect(restored.things[0]?.text).toBe("Slide 3");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a slide added after the last was deleted never takes its id, across a restart, and an Undo that can't bring it back says so",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const last = slides[2] ?? "";
      const said = yield* quark.call(Decks.comment, { deck, slide: last, body: "Cut this" });
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "gone",
        edits: [{ kind: "delete", slide: last }],
      });
      // An agent's new slide takes a new id, so the comment stays off it, and Undo brings the
      // deleted one back.
      yield* edit(quark, deck, [{ op: "addSlide" }]);
      const ids = () =>
        quark.agent
          .call(Tools.outline, { deck })
          .pipe(Effect.map((o) => o.slides.map((s) => s.id)));
      const added = (yield* ids()).at(-1) ?? "";
      expect(Number(added)).toBeGreaterThan(Number(last));
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "back",
        edits: [{ kind: "restore", slide: last, at: 2 }],
      });
      expect((yield* quark.agent.call(Tools.read, { deck, slide: last })).things[0]?.text).toBe(
        "Slide 3",
      );

      // Deleted again, then Slides starts again: the next new slide still takes neither id.
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "gone-again",
        edits: [
          { kind: "delete", slide: added },
          { kind: "delete", slide: last },
        ],
      });
      yield* quark.restart;
      yield* edit(quark, deck, [{ op: "addSlide" }]);
      const after = (yield* ids()).at(-1) ?? "";
      expect(Number(after)).toBeGreaterThan(Math.max(Number(last), Number(added)));
      const comments = yield* quark.agent.call(Tools.comments, { deck });
      expect(comments.comments.find((each) => each.id === said.id)?.slide).toBe(last);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "an Undo of a deleted slide whose id another slide took since is refused, said",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { deck, slides } = yield* threeSlides(quark);
      const last = slides[2] ?? "";
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "gone",
        edits: [{ kind: "delete", slide: last }],
      });
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "taken",
        edits: [{ kind: "add", as: last }],
      });
      const refused = yield* quark
        .call(Decks.edit, {
          deck,
          changeId: "back",
          edits: [{ kind: "restore", slide: last, at: 2 }],
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "taken" });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

/** Everything the slide `id` holds in its deck's file: its place, notes, and each part it names
 * (its chart with the workbook, pictures, its comments' words), by what the part is. */
const heldBy = (pkg: Parameters<typeof thingsOf>[0], id: string) => {
  const at = presentationInfo(pkg).slides.findIndex((slide) => slide.sldId === id);
  const named = (part: string): [string, unknown][] =>
    relationshipsOf(pkg, part).flatMap(({ type, target }): [string, unknown][] => {
      const kind = type.split("/").at(-1) ?? "";
      const held = target ? pkg.parts.get(target) : undefined;
      if (!target || !held || ["slideLayout", "notesSlide"].includes(kind)) return [];
      const inside =
        held.kind === "xml"
          ? serializeXmlPart(held.xml).replace(/<[^>]*>/g, "")
          : Buffer.from(held.bytes).toString("hex");
      return [[kind, inside], ...named(target)];
    });
  return { at, notes: notesText(pkg, at), parts: named(partOf(pkg, id)) };
};

it.effect(
  "a slide deleted and brought back has its place, notes, chart with its workbook, picture and comments",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const picture = join(yield* scratch, "dot.png");
      yield* Effect.promise(() => writeFile(picture, PIXEL_PNG));
      const { id: deck } = yield* quark.call(Decks.importFile, {
        path: fixture("slide-structure.pptx"),
      });
      const [slide = "", next = ""] = (yield* quark.agent.call(Tools.outline, {
        deck,
      })).slides.map((each) => each.id);
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: slide } },
        { op: "setSlideNotes", slide: { result: 0 }, text: "Say this slowly" },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "picture", path: picture },
        },
      ]);
      const before = heldBy(yield* shown(quark, deck), slide);
      expect(before.parts.map(([kind]) => kind).sort()).toEqual([
        "chart",
        "comments",
        "image",
        "package",
      ]);

      yield* quark.call(Decks.edit, {
        deck,
        changeId: "gone",
        edits: [{ kind: "delete", slide }],
      });
      const without = yield* shown(quark, deck);
      expect(presentationInfo(without).slides[0]?.sldId).toBe(next);
      expect([...without.parts.keys()].filter((name) => name.includes("/charts/"))).toEqual([]);

      yield* quark.call(Decks.edit, {
        deck,
        changeId: "back",
        edits: [{ kind: "restore", slide, at: 0 }],
      });
      expect(heldBy(yield* shown(quark, deck), slide)).toEqual(before);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a slide brought back is as it was, its link to another slide and PowerPoint's id with it, so Redo takes it away again",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const path = yield* withCreationId("hyperlinks.pptx", yield* scratch);
      const { id: deck } = yield* quark.call(Decks.importFile, { path });
      const before = yield* shown(quark, deck);
      const ids = presentationInfo(before).slides.map((slide) => slide.sldId);
      const [slide = ""] = ids;
      const { forward, back } = deleteSteps(before, [slide]);
      const send = (changeId: string, edits: typeof forward) =>
        quark.call(Decks.edit, { deck, changeId, edits });
      // The fixture's first slide has empty `r:id`s, which go and come back with it.
      const issues = issuesOf(quark, deck);
      const untouched = yield* issues;
      yield* send("gone", forward);
      expect(yield* issues).toEqual([]);
      yield* send("back", back);
      expect(yield* issues).toEqual(untouched);
      const after = yield* shown(quark, deck);
      expect(slideMark(after, slide)).toBe(slideMark(before, slide));
      expect(partOf(after, ids[2] ?? "")).toBe(
        relationshipsOf(after, partOf(after, slide)).find(({ type }) => type.endsWith("/slide"))
          ?.target,
      );
      yield* send("gone again", forward);
      expect(presentationInfo(yield* shown(quark, deck)).slides).toHaveLength(ids.length - 1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS_2018 = "http://schemas.microsoft.com/office/2018/10/relationships";
const P188 = "http://schemas.microsoft.com/office/powerpoint/2018/8/main";
/** A relationships part with one more. */
const related = (id: string, type: string, target: string) => (xml: string) =>
  xml.replace(
    "</Relationships>",
    `<Relationship Id="${id}" Type="${type}" Target="${target}"/></Relationships>`,
  );

it.effect(
  "a slide with a threaded comment and an embedded control comes back with both",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const author = "{BBBBBBBB-1111-4222-8333-444444444444}";
      const comment = "ppt/comments/modernComment_1.xml";
      const control = "ppt/activeX/activeX1.xml";
      const path = yield* withFiles("hyperlinks.pptx", yield* scratch, {
        "[Content_Types].xml": (xml) =>
          xml.replace(
            "</Types>",
            `<Override PartName="/${comment}" ContentType="application/vnd.ms-powerpoint.comments+xml"/>` +
              '<Override PartName="/ppt/authors.xml" ContentType="application/vnd.ms-powerpoint.authors+xml"/>' +
              `<Override PartName="/${control}" ContentType="application/vnd.ms-office.activeX+xml"/></Types>`,
          ),
        "ppt/_rels/presentation.xml.rels": related("rIdA", `${RELS_2018}/authors`, "authors.xml"),
        "ppt/authors.xml": () =>
          `<p188:authorLst xmlns:p188="${P188}"><p188:author id="${author}" name="Ana" initials="A" userId="Ana" providerId="None"/></p188:authorLst>`,
        "ppt/slides/_rels/slide2.xml.rels": (xml) =>
          related(
            "rIdO",
            `${RELS}/control`,
            "../activeX/activeX1.xml",
          )(related("rIdC", `${RELS_2018}/comments`, "../comments/modernComment_1.xml")(xml)),
        // As PowerPoint names the slide's comment list on the slide.
        "ppt/slides/slide2.xml": (xml) =>
          xml.replace(
            "</p:sld>",
            `<p:extLst><p:ext uri="{6950BFC3-D8DA-4A85-94F7-54DA5524770B}"><p188:commentRel xmlns:p188="${P188}" r:id="rIdC"/></p:ext></p:extLst></p:sld>`,
          ),
        [comment]: () =>
          `<p188:cmLst xmlns:p188="${P188}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p188:cm id="{AAAAAAAA-1111-4222-8333-444444444444}" authorId="${author}" created="2026-01-01T00:00:00.000"><p188:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Say more</a:t></a:r></a:p></p188:txBody></p188:cm></p188:cmLst>`,
        [control]: () => '<ax:ocx xmlns:ax="http://schemas.microsoft.com/office/2006/activeX"/>',
      });
      const { id: deck } = yield* quark.call(Decks.importFile, { path });
      const pkg = yield* shown(quark, deck);
      const slide = presentationInfo(pkg).slides[1]?.sldId ?? "";
      const before = heldBy(pkg, slide);
      expect(before.parts.map(([kind]) => kind)).toEqual(["comments", "control"]);
      const issues = yield* issuesOf(quark, deck);
      const { forward, back } = deleteSteps(pkg, [slide]);
      yield* quark.call(Decks.edit, { deck, changeId: "gone", edits: forward });
      yield* quark.call(Decks.edit, { deck, changeId: "back", edits: back });
      const after = yield* shown(quark, deck);
      expect(heldBy(after, slide)).toEqual(before);
      expect(slideMark(after, slide)).toBe(slideMark(pkg, slide));
      expect(yield* issuesOf(quark, deck)).toEqual(issues);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "slides that link to each other are deleted together, come back linked, and Redo takes them away again; one changed since keeps them all",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const path = yield* withFiles("hyperlinks.pptx", yield* scratch, {
        // Slide 1 links to slide 3 already; now slide 3 to slide 1 too.
        "ppt/slides/_rels/slide3.xml.rels": related("rIdBack", `${RELS}/slide`, "slide1.xml"),
        "ppt/slides/slide3.xml": (xml) =>
          xml.replace(
            /<a:rPr([^>]*)><\/a:rPr>/,
            '<a:rPr$1><a:hlinkClick r:id="rIdBack" action="ppaction://hlinksldjump"/></a:rPr>',
          ),
      });
      const { id: deck } = yield* quark.call(Decks.importFile, { path });
      const before = yield* shown(quark, deck);
      const order = (pkg: typeof before) => presentationInfo(pkg).slides.map(({ sldId }) => sldId);
      const [a = "", b = "", c = ""] = order(before);
      const linkOf = (pkg: typeof before, slide: string) =>
        relationshipsOf(pkg, partOf(pkg, slide)).find(({ type }) => type.endsWith("/slide"))
          ?.target;
      const { forward, back } = deleteSteps(before, [a, c]);
      const send = (changeId: string, edits: typeof forward) =>
        quark.call(Decks.edit, { deck, changeId, edits });
      const issues = yield* issuesOf(quark, deck);
      for (const round of ["1", "2"]) {
        yield* send(`gone ${round}`, forward);
        expect(order(yield* shown(quark, deck))).toEqual([b]);
        yield* send(`back ${round}`, back);
        const after = yield* shown(quark, deck);
        expect(order(after)).toEqual([a, b, c]);
        expect([a, c].map((id) => slideMark(after, id))).toEqual(
          [a, c].map((id) => slideMark(before, id)),
        );
        expect([linkOf(after, a), linkOf(after, c)]).toEqual([partOf(after, c), partOf(after, a)]);
        expect(yield* issuesOf(quark, deck)).toEqual(issues);
      }
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: c } },
        { op: "setSlideNotes", slide: { result: 0 }, text: "Changed since" },
      ]);
      const refused = yield* send("gone 3", forward).pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "changed" });
      expect(order(yield* shown(quark, deck))).toEqual([a, b, c]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "Undo brings back what a deletion took, in its place and section, without a slide an agent deleted first, and slides of two deletions sent at once in order",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { id: deck } = yield* quark.call(Decks.importFile, {
        path: fixture("slide-structure.pptx"),
      });
      const before = yield* shown(quark, deck);
      const order = Effect.map(shown(quark, deck), (pkg) =>
        presentationInfo(pkg).slides.map(({ sldId }) => sldId),
      );
      const all = yield* order;
      const [a = "", b = "", c = "", d = ""] = all;
      const send = (changeId: string, edits: ReturnType<typeof deleteSteps>["back"]) =>
        quark.call(Decks.edit, { deck, changeId, edits });

      // The first slide of the second section, by itself.
      const alone = deleteSteps(before, [c]);
      yield* send("c gone", alone.forward);
      yield* send("c back", alone.back);
      expect(deckSections(yield* shown(quark, deck))).toEqual(deckSections(before));

      // Two deletions, their slides back in one change.
      const both = deleteSteps(before, [a, c]);
      yield* send("a and c gone", both.forward);
      yield* send("b gone", deleteSteps(before, [b]).forward);
      expect(yield* order).toEqual([d]);
      yield* send("all back", deleteSteps(before, [a, b, c]).back);
      expect(yield* order).toEqual(all);
      expect(deckSections(yield* shown(quark, deck))).toEqual(deckSections(before));

      // An agent deletes one of the two first: the other comes back, where it was.
      const { forward, back } = deleteSteps(before, [b, c]);
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: b } },
        { op: "deleteSlide", slide: { result: 0 } },
      ]);
      yield* send("c gone, b not there", forward);
      expect(yield* order).toEqual([a, d]);
      yield* send("c back, b not", back);
      expect(yield* order).toEqual([a, c, d]);
      expect(slideMark(yield* shown(quark, deck), c)).toBe(slideMark(before, c));
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "an Undo that can't bring a slide back, or has none of them left, is refused as lost and changes nothing",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      // Slide 2's comments don't read, so they can't be copied.
      const path = yield* withFiles("hyperlinks.pptx", yield* scratch, {
        "[Content_Types].xml": (xml) =>
          xml.replace(
            "</Types>",
            '<Override PartName="/ppt/comments/comment1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.comments+xml"/></Types>',
          ),
        "ppt/slides/_rels/slide2.xml.rels": related(
          "rIdC",
          `${RELS}/comments`,
          "../comments/comment1.xml",
        ),
        "ppt/comments/comment1.xml": () => "not XML",
      });
      const { id: deck } = yield* quark.call(Decks.importFile, { path });
      const before = yield* shown(quark, deck);
      const [a = "", b = "", c = ""] = presentationInfo(before).slides.map(({ sldId }) => sldId);
      const file = Effect.sync(() =>
        readFileSync(join(quark.dataDir, "decks", deck, "deck.pptx")).toString("base64"),
      );
      const { forward, back } = deleteSteps(before, [a, b]);
      yield* quark.call(Decks.edit, { deck, changeId: "gone", edits: forward });
      const without = yield* file;
      const undo = (changeId: string, edits: typeof back) =>
        quark.call(Decks.edit, { deck, changeId, edits });
      const lost = { code: "EDIT_UNKEPT", why: "lost" };
      expect(yield* undo("back", back).pipe(Effect.flip)).toMatchObject(lost);
      expect((yield* file) === without).toBe(true);

      // The one that can still does, by itself.
      yield* undo("a back", [{ kind: "restore", slide: a, at: 0 }]);
      const after = presentationInfo(yield* shown(quark, deck)).slides.map(({ sldId }) => sldId);
      expect(after).toEqual([a, c]);

      // Slides starts again: what it kept is gone.
      yield* quark.call(Decks.edit, {
        deck,
        changeId: "a gone",
        edits: [{ kind: "delete", slide: a }],
      });
      yield* quark.restart;
      const restarted = yield* file;
      expect(yield* undo("back again", back).pipe(Effect.flip)).toMatchObject(lost);
      expect((yield* file) === restarted).toBe(true);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const engineDeck = (name: string) => join(import.meta.dirname, `../engine/fixtures/${name}.pptx`);

/** Every part `id` of `part` leads to, whole: its kind and bytes, then what those lead to. */
const hangingOn = (pkg: PptxPackage, part: string, id: string): string[] => {
  const rel = relationshipsOf(pkg, part).find((each) => each.id === id);
  const target = rel?.target ?? "";
  const there = pkg.parts.get(target);
  if (!rel || !there) return [rel?.externalTarget ?? "nothing"];
  const bytes = there.kind === "binary" ? Buffer.from(there.bytes).toString("base64") : "xml";
  return [
    `${rel.type} ${bytes}`,
    ...relationshipsOf(pkg, target).flatMap((each) => hangingOn(pkg, target, each.id)),
  ];
};
const idIn = (el: unknown) =>
  /"local":"id","prefix":"r","value":"([^"]+)"/.exec(JSON.stringify(el))?.[1] ?? "";

/** A window's editor on `deck`, whose edits go to the backend and come back as its commits. */
const chartWindowOn = Effect.fn(function* (
  quark: Effect.Success<ReturnType<typeof yes>>,
  deck: string,
) {
  const live = yield* quark.follow(Decks.deck, { deck });
  const { epoch, path } = yield* quark.call(Decks.source, { deck });
  const bytes = new Uint8Array(readFileSync(path));
  const read = readPptx(bytes);
  if (!read.ok) throw new Error("reads");
  let pending: PersonEdit[] = [];
  let sent = 0;
  const replica = new DeckReplica({
    deck,
    epoch,
    revision: 0,
    base: read.pkg,
    outlet: { pending: () => pending, put: (edits) => pending.push(...edits) },
    sessionId: "window-1",
  });
  const editor = createPptxEditor({
    modules: [{ id: "collaboration", collaboration: { session: replica } }],
    substitutes: false,
  });
  yield* Effect.promise(() => editor.load(bytes.slice()));
  /** The saved deck once what waits is answered: whole, by every rule of the format. */
  const saved = Effect.gen(function* () {
    const edits = pending;
    pending = [];
    sent += 1;
    const { revision } = yield* quark.call(Decks.edit, { deck, changeId: `w${sent}`, edits });
    const { changes } = yield* live.until((value) => value.revision === revision);
    // The parts a commit adds come as files, which the window fetches.
    const fetched = changes.map((change) => ({
      ...change,
      ops: change.ops.map((op) =>
        "file" in op
          ? { op: op.op, part: op.part, base64: readFileSync(op.file).toString("base64") }
          : op,
      ),
    }));
    expect(replica.follow(epoch, revision, fetched)).toBe(true);
    const bytes = readFileSync(join(quark.dataDir, "decks", deck, "deck.pptx"));
    // A jump to the next slide names no relationship: its id is empty.
    const { issues } = packageIntegrity(new Uint8Array(bytes));
    expect(issues.filter((each) => !each.endsWith("missing relationship "))).toEqual([]);
    return yield* shown(quark, deck);
  });
  return { editor, replica, saved };
});

it.effect(
  "a chart cut and pasted, or duplicated, is saved with its workbook as a chart of its own, and Undo and Redo keep it",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { id: deck } = yield* quark.call(Decks.importFile, { path: engineDeck("chart-data") });
      const { editor, replica, saved } = yield* chartWindowOn(quark, deck);
      const part = presentationInfo(replica.shown).slides[0]?.partName ?? "";
      const charts = (pkg: PptxPackage) =>
        thingsOf(pkg, part)
          .filter((each) => each.el.local === "graphicFrame")
          .map(({ el }) => ({
            part: relTarget(pkg, part, idIn(el)),
            holds: hangingOn(pkg, part, idIn(el)),
          }));
      const start = charts(replica.shown);
      const chart = thingsOf(replica.shown, part).find((each) => each.el.local === "graphicFrame");
      if (!chart || !editor.session) throw new Error("a chart");
      expect(start[0]?.holds.length).toBeGreaterThan(1);
      const payload = copyShapes(replica.shown, part, [chart.el], editor.session.id);
      if (!payload) throw new Error("a copy");

      editor.setSelection({ kind: "shapes", nodeIds: [chart.el.id] });
      expect(editor.exec({ type: "delete" }).ok).toBe(true);
      expect(charts(yield* saved)).toHaveLength(start.length - 1);
      expect(editor.exec({ type: "paste", payload }).ok).toBe(true);
      const pasted = charts(yield* saved);
      expect(pasted.at(-1)?.holds).toEqual(start[0]?.holds);

      const copy = thingsOf(replica.shown, part).at(-1);
      editor.setSelection({ kind: "shapes", nodeIds: [copy?.el.id ?? ""] });
      expect(editor.exec({ type: "duplicate" }).ok).toBe(true);
      const twice = charts(yield* saved);
      expect(twice.map(({ holds }) => holds)).toEqual([
        ...pasted.map(({ holds }) => holds),
        start[0]?.holds,
      ]);
      expect(new Set(twice.map((each) => each.part)).size).toBe(twice.length);

      for (const _ of [1, 2, 3]) {
        expect(replica.undo()).toBe(true);
        yield* saved;
      }
      expect(charts(yield* shown(quark, deck)).map(({ holds }) => holds)).toEqual(
        start.map(({ holds }) => holds),
      );
      for (const _ of [1, 2, 3]) {
        expect(replica.redo()).toBe(true);
        yield* saved;
      }
      const redone = charts(yield* shown(quark, deck));
      expect(redone.map(({ holds }) => holds)).toEqual(twice.map(({ holds }) => holds));
      expect(new Set(redone.map((each) => each.part)).size).toBe(redone.length);
      editor.destroy();
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "links go along with a pasted text, which is refused, said, once a slide it leads to is gone",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const { id: deck } = yield* quark.call(Decks.importFile, { path: engineDeck("hyperlinks") });
      const { editor, replica, saved } = yield* chartWindowOn(quark, deck);
      const part = presentationInfo(replica.shown).slides[0]?.partName ?? "";
      const linked = thingsOf(replica.shown, part).find((each) => idIn(each.el));
      if (!linked || !editor.session) throw new Error("a link");
      const payload = copyShapes(replica.shown, part, [linked.el], editor.session.id);
      if (!payload) throw new Error("a copy");
      expect(editor.exec({ type: "paste", payload }).ok).toBe(true);
      const pkg = yield* saved;
      const copy = thingsOf(pkg, part).at(-1);
      expect(hangingOn(pkg, part, idIn(copy?.el))).toEqual(
        hangingOn(replica.confirmed.package, part, idIn(linked.el)),
      );

      // Someone deletes the slide one of the links leads to before the next paste arrives.
      const leads = relationshipsOf(pkg, part).filter((rel) => rel.type.endsWith("/slide"));
      const gone = presentationInfo(pkg).slides.filter((slide) =>
        leads.some(({ target }) => target === slide.partName),
      );
      expect(gone.length).toBeGreaterThan(0);
      expect(editor.exec({ type: "paste", payload }).ok).toBe(true);
      const deleted = gone.map(({ sldId }) => ({ kind: "delete" as const, slide: sldId }));
      yield* quark.call(Decks.edit, { deck, changeId: "gone", edits: deleted });
      expect(yield* saved.pipe(Effect.flip)).toMatchObject({ code: "EDIT_UNKEPT", why: "taken" });
      expect(thingsOf(yield* shown(quark, deck), part)).toHaveLength(thingsOf(pkg, part).length);
      editor.destroy();
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a chart whose workbook is a file elsewhere, or has macros, is duplicated with parts of its own; an older window's picture is kept, and its chart refused",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const files = unzipSync(new Uint8Array(readFileSync(engineDeck("chart-data"))));
      const change = (name: string, from: RegExp, to: string) => {
        const text = strFromU8(files[name] ?? new Uint8Array());
        expect(text).toMatch(from);
        files[name] = strToU8(text.replace(from, to));
      };
      change(
        "ppt/charts/_rels/chart1.xml.rels",
        /Target="[^"]*"/,
        'Target="file:///C:/Books/Sales.xlsx" TargetMode="External"',
      );
      change(
        "[Content_Types].xml",
        /<\/Types>/,
        '<Override PartName="/ppt/embeddings/Workbook2.xlsx" ContentType="application/vnd.ms-excel.sheet.macroEnabled.12"/></Types>',
      );
      const path = join(yield* scratch, "books.pptx");
      yield* Effect.promise(() => writeFile(path, zipSync(files)));
      const { id: deck } = yield* quark.call(Decks.importFile, { path });
      const { editor, replica, saved } = yield* chartWindowOn(quark, deck);
      for (const { partName } of presentationInfo(replica.shown).slides) {
        const frames = (pkg: PptxPackage) =>
          thingsOf(pkg, partName).filter((each) => each.el.local === "graphicFrame");
        const [chart] = frames(replica.shown);
        if (!chart) continue;
        const index = presentationInfo(replica.shown).slides.findIndex(
          (slide) => slide.partName === partName,
        );
        editor.goToSlide(index);
        editor.setSelection({ kind: "shapes", nodeIds: [chart.el.id] });
        expect(editor.exec({ type: "duplicate" }).ok).toBe(true);
        const pkg = yield* saved;
        const ids = frames(pkg).map(({ el }) => idIn(el));
        const parts = ids.map((id) => relTarget(pkg, partName, id) ?? "");
        expect(new Set(parts).size).toBe(ids.length);
        // The copy's workbook is where the first one's is, as the file says it.
        const addresses = parts.flatMap((name) => {
          const rels = pkg.parts.get(relsPartName(name));
          const text = rels?.kind === "xml" ? serializeXmlPart(rels.xml) : "";
          return /Target="([^"]*)" TargetMode="External"/.exec(text)?.[1] ?? [];
        });
        if (index === 0) expect(addresses).toEqual(ids.map(() => "file:///C:/Books/Sales.xlsx"));
        expect(new Set(ids.map((id) => hangingOn(pkg, partName, id).join())).size).toBeLessThan(
          ids.length,
        );
      }

      const pkg = yield* shown(quark, deck);
      const [{ sldId = "", partName = "" } = {}] = presentationInfo(pkg).slides;
      const [chart] = thingsOf(pkg, partName).filter((each) => each.el.local === "graphicFrame");
      const to = partNow(pkg, { slide: sldId, thing: chart?.id ?? "", aspect: "whole" }) ?? null;
      const named = JSON.parse(JSON.stringify(to).replaceAll(`"${idIn(chart?.el)}"`, '"rId900"'));
      const older = (thing: string, contentType: string) => ({
        kind: "thing" as const,
        slide: sldId,
        thing,
        aspect: "whole" as const,
        at: 0,
        to: JSON.parse(
          JSON.stringify(named).replace(`"value":"${chart?.id}"`, `"value":"${thing}"`),
        ),
        media: { rId900: { base64: "iVBORw0KGgo=", contentType } },
      });
      yield* quark.call(Decks.edit, { deck, changeId: "o1", edits: [older("900", "image/png")] });
      const refused = yield* quark
        .call(Decks.edit, {
          deck,
          changeId: "o2",
          edits: [older("901", "application/octet-stream")],
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ code: "EDIT_UNKEPT", why: "taken" });
      editor.destroy();
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "an edit that carries what a deck can't hold is refused, and what it names is never a part of the deck's own",
  () =>
    Effect.gen(function* () {
      const quark = yield* yes();
      const path = engineDeck("chart-data");
      const { id: deck } = yield* quark.call(Decks.importFile, { path });
      const before = yield* shown(quark, deck);
      const [{ sldId = "", partName = "" } = {}] = presentationInfo(before).slides;
      const [chart] = thingsOf(before, partName).filter((each) => each.el.local === "graphicFrame");
      const to = partNow(before, { slide: sldId, thing: chart?.id ?? "", aspect: "whole" });
      const kind = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
      const held = {
        base64: Buffer.from("<a/>").toString("base64"),
        contentType: "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
        type: `${kind}/chart`,
        part: "/ppt/charts/chart1.xml",
      };
      const bare = { base64: "", contentType: "" };
      let sent = 0;
      const send = (carried: object) => {
        sent += 1;
        const thing = String(900 + sent);
        const text = JSON.stringify(to)
          .replaceAll(`"${idIn(chart?.el)}"`, '"rId900"')
          .replace(`"value":"${chart?.id}"`, `"value":"${thing}"`);
        return quark.call(Decks.edit, {
          deck,
          changeId: `c${sent}`,
          edits: [
            {
              kind: "thing",
              slide: sldId,
              thing,
              aspect: "whole",
              at: 0,
              to: JSON.parse(text),
              media: { rId900: carried as typeof held },
            },
          ],
        });
      };
      const deep = (levels: number): object =>
        levels === 0
          ? held
          : { ...held, relationships: [{ ...(deep(levels - 1) as typeof held), id: "rId1" }] };
      for (const carried of [
        { ...held, contentType: "a\u0001b" },
        { ...held, relationships: [{ ...bare, id: "rId1", type: `${kind}/x`, target: "" }] },
        {
          ...held,
          relationships: [{ ...bare, id: "rId1", type: `${kind}/x`, target: "javascript:a()" }],
        },
        { ...bare, type: `${kind}/hyperlink`, target: "java\tscript:a()" },
        { ...bare, type: `${kind}/chart`, part: "/ppt/charts/chart99.xml" },
        { ...bare, type: `${kind}/slideLayout`, part: "/ppt/slideLayouts/slideLayout99.xml" },
        { ...bare, type: `${kind}/slide`, part: "/ppt/presentation.xml" },
        deep(300),
      ])
        expect(yield* send(carried).pipe(Effect.flip)).toMatchObject({
          code: "EDIT_UNKEPT",
          why: "taken",
        });
      expect([...(yield* shown(quark, deck)).parts.keys()]).toEqual([...before.parts.keys()]);

      const layout = [...before.parts.keys()].find((name) => /slideLayout\d+\.xml$/.test(name));
      yield* send({
        ...held,
        part: "/ppt/vbaProject.bin",
        relationships: [{ ...bare, id: "rId1", type: `${kind}/slideLayout`, part: layout }],
      });
      yield* send({ ...held, part: "/ppt/charts/_rels/chart1.xml.rels" });
      const after = yield* shown(quark, deck);
      const added = [...after.parts.keys()].filter((name) => !before.parts.has(name));
      expect(added.sort()).toEqual([
        "/ppt/embeddings/_rels/part1.bin.rels",
        "/ppt/embeddings/part1.bin",
        "/ppt/embeddings/part2.bin",
      ]);
      expect(relationshipsOf(after, "/ppt/embeddings/part1.bin")[0]?.target).toBe(layout);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
