// What the person does from the window, through the backend as Matter runs it: edits by the
// file's ids, the slide list's moves, deletes and duplicates, notes, comments that stay on
// their slide, and decks made, renamed and deleted.

import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { runQuark } from "@matter/testing";
import * as Effect from "effect/Effect";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PNG } from "pngjs";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { createPptxEditor } from "../engine/core/src/editor/pptx-editor.ts";
import {
  type PptxPackage,
  presentationInfo,
  readPptx,
  writePptx,
} from "../engine/core/src/store/index.ts";
import { editsOf, partNow, slideMark, thingsOf } from "../src/person-edits.js";
import { Decks, Tools } from "../src/service.js";
import { DeckReplica } from "../ui/replica.js";
import { addSteps, deleteSteps, duplicateSteps } from "../ui/slide-steps.js";
import { edit, fill, layoutId, quarkFolder, scratch } from "./support.js";

const yes = () => runQuark({ folder: quarkFolder, answer: () => "confirmed" });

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
      // lost): it answers as the first time and sets nothing, even after a restart.
      yield* fill(quark, deck, first, "The agent's title");
      const twice = yield* quark.call(Decks.edit, { deck, changeId: "typed-1", edits });
      expect(twice.revision).toBe(once.revision);
      yield* quark.restart;
      yield* quark.call(Decks.edit, { deck, changeId: "typed-1", edits });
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
      // Add a PowerPoint p14:creationId to slide 1 so duplication must mint a fresh one.
      const entries = unzipSync(
        new Uint8Array(readFileSync(join(import.meta.dirname, "../engine/fixtures/sample.pptx"))),
      );
      const slide1 = strFromU8(entries["ppt/slides/slide1.xml"] ?? new Uint8Array());
      entries["ppt/slides/slide1.xml"] = strToU8(
        slide1.replace(
          "</p:sld>",
          '<p:extLst><p:ext uri="{BB962C8B-B14F-4D97-AF65-F5344CB8AC3E}">' +
            '<p14:creationId xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" val="100"/>' +
            "</p:ext></p:extLst></p:sld>",
        ),
      );
      const file = join(folder, "with-creation-id.pptx");
      yield* Effect.promise(() => writeFile(file, zipSync(entries)));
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
      const { deck } = yield* threeSlides(quark);
      const kept = yield* quark.call(Decks.saveVersion, { deck, note: "First draft" });
      expect(kept.version).toBeGreaterThan(1);
      const version = yield* quark.call(Decks.version, { deck, version: kept.version });
      const read = readPptx(new Uint8Array(readFileSync(version.path)));
      expect(read.ok && presentationInfo(read.pkg).slides.length).toBe(3);
      const missing = yield* quark.call(Decks.version, { deck, version: 99 }).pipe(Effect.flip);
      expect(missing).toMatchObject({ code: "VERSION_NOT_FOUND" });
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
