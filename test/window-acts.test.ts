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
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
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
} from "../engine/core/src/store/index.ts";
import { packageIntegrity } from "../engine/fixtures/package-integrity.ts";
import type { PersonEdit } from "../src/model.js";
import { partNow, thingsOf } from "../src/person-edits.js";
import { Decks, Tools } from "../src/service.js";
import { DeckReplica } from "../ui/replica.js";
import { addSteps, duplicateSteps } from "../ui/slide-steps.js";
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
const windowOn = Effect.fn(function* (quark: Effect.Success<ReturnType<typeof yes>>, deck: string) {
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
      const { editor, replica, saved } = yield* windowOn(quark, deck);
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
      const { editor, replica, saved } = yield* windowOn(quark, deck);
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
      const { editor, replica, saved } = yield* windowOn(quark, deck);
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
