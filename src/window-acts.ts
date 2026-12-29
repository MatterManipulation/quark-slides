// What the person does from Slides' window, in the backend: their edits of a deck by the
// file's ids, through the one door (`commit`), and the acts on decks, versions and comments.
// An edit sets a thing, notes or a slide's place to a value, and a batch is applied once by
// its change id (`commitOnce`): the window's lasting call may send one again after an agent's
// edit, which it must not set back.
import { Person } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import { CommandRefusal, OpBatch } from "../engine/core/src/automation/commands/op-batch.ts";
import { deleteSlidesAt } from "../engine/core/src/automation/commands/slide-commands.ts";
import { importSlides } from "../engine/core/src/automation/commands/slide-import.ts";
import { normalizePresentation } from "../engine/core/src/automation/commands/slide-sections.ts";
import type { AutomationHost } from "../engine/core/src/automation/index.ts";
import { type PptxPackage, presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { savedPictureParts } from "../engine/core/src/store/package/saved-pictures.ts";
import {
  commit,
  commitOnce,
  type Deleted,
  find,
  keepVersion,
  type Live,
  type Open,
  readVersionBytes,
  restoreDeck,
  versionFile,
} from "./decks.js";
import { EditUnkept, type UnkeptWhy, VersionNotFound } from "./errors.js";
import { SlidesLibrary } from "./library.js";
import type { PersonEdit } from "./model.js";
import { slideMark, slideMarks, type ThingEdit, thingOps } from "./person-edits.js";

/** Who the window's acts are by, as comments and versions say it. */
export const PERSON = "You";
/** How wide a deck's cover is drawn for the list, in the SVG's own pixels. */
const _COVER_WIDTH = 480;

type Why = typeof UnkeptWhy.Type;

const slideIds = (live: Live) =>
  presentationInfo(live.store.package).slides.map((slide) => slide.sldId);

/** The slides `gone` as `pkg` has them, for Undo to bring back as they are. */
const deleted = (pkg: PptxPackage, gone: ReadonlySet<string>): Deleted => {
  const batch = new OpBatch(pkg);
  normalizePresentation(batch);
  const { slides } = presentationInfo(batch.pkg);
  const others = slides.flatMap(({ sldId }, at) => (gone.has(sldId) ? [] : [at]));
  if (others.length > 0) deleteSlidesAt(batch, others);
  // The parts that leaves, each as it is here: deleting the others drops the links to them.
  // A map of its own, as an edited package reads through the whole deck's, and without the
  // pictures replaced since.
  const parts = new Map([...pkg.parts].filter(([name]) => batch.pkg.parts.has(name)));
  return { deck: { parts: new Map(savedPictureParts({ parts })) }, slides };
};

type EditOf<K extends PersonEdit["kind"]> = Extract<PersonEdit, { kind: K }>;
type Run = (ops: Parameters<Live["store"]["transact"]>[0]) => void;

/** Deletes slides as one, each kept for Undo with its links to the others: all, or none when
 * someone changed one. */
const deleteAll = (
  live: Live,
  run: Run,
  edits: readonly EditOf<"delete">[],
  trash: Map<string, Deleted>,
): Why | undefined => {
  const pkg = live.store.package;
  const ids = slideIds(live);
  const there = edits.filter(({ slide }) => ids.includes(slide));
  if (there.length === 0) return undefined;
  if (there.some(({ slide, expect }) => expect !== undefined && slideMark(pkg, slide) !== expect))
    return "changed";
  const gone = new Set(there.map(({ slide }) => slide));
  const kept = deleted(pkg, gone);
  const batch = live.batch();
  normalizePresentation(batch);
  const { slides } = presentationInfo(batch.pkg);
  deleteSlidesAt(
    batch,
    slides.flatMap(({ sldId }, at) => (gone.has(sldId) ? [at] : [])),
    0,
  );
  run(batch.ops);
  for (const id of gone) trash.set(id, kept);
  return undefined;
};

/** Brings deleted slides back as one, those deleted together with their links to each other:
 * all that are kept, or none when one can't. One this person's delete didn't take, as another
 * deleted it first, stays away. */
const restoreAll = (
  live: Live,
  run: Run,
  edits: readonly EditOf<"restore">[],
  trash: Map<string, Deleted>,
): Why | undefined => {
  const ids = slideIds(live);
  // A slide of this id while the deleted one is still kept is another slide: say so.
  if (edits.some(({ slide }) => ids.includes(slide) && trash.has(slide))) return "taken";
  // The order they'd give one after another, those that stay away in it too, as places count
  // them. Slides of two deletions can come mixed, and go in by deletion.
  const order = [...ids];
  const deletions = new Map<Deleted, string[]>();
  for (const { slide, at } of edits) {
    if (order.includes(slide)) continue;
    order.splice(at, 0, slide);
    const kept = trash.get(slide);
    if (kept) deletions.set(kept, [...(deletions.get(kept) ?? []), slide]);
  }
  if (order.length === ids.length) return undefined;
  if (deletions.size === 0) return "lost";
  const batch = live.batch();
  normalizePresentation(batch);
  const here = new Set(ids);
  for (const [kept, back] of deletions) {
    const now = new Map(presentationInfo(batch.pkg).slides.map((s) => [s.sldId, s.partName]));
    const held = presentationInfo(kept.deck).slides.map(({ sldId }) => sldId);
    const at = back.map((slide) => {
      const before = order.slice(0, order.indexOf(slide)).filter((id) => here.has(id));
      here.add(slide);
      return before.length;
    });
    try {
      importSlides(batch, {
        source: kept.deck,
        slides: back.map((id) => held.indexOf(id)),
        formatting: "useDestinationTheme",
        back: {
          at,
          links: new Map(
            kept.slides.flatMap(({ sldId, partName }) => {
              const part = now.get(sldId);
              return part ? [[partName, part]] : [];
            }),
          ),
        },
      });
    } catch (cause) {
      if (cause instanceof CommandRefusal) return "lost";
      throw cause;
    }
  }
  run(batch.ops);
  for (const { slide } of edits) trash.delete(slide);
  return undefined;
};

/** Runs one op on the slide `id`, which the deck takes: a refusal is a bug, and fails the
 * change whole. */
const onSlide = (host: AutomationHost, id: string, op: Record<string, unknown>) => {
  const done = host.execute({
    operations: [{ op: "getSlide", key: { id } }, { ...op, slide: { result: 0 } } as never],
  });
  if (!done.ok)
    throw new Error(
      `The deck refused ${String(op.op)}: ${JSON.stringify(done.results).slice(0, 500)}`,
    );
  return done.results[1];
};

/** Sets the notes of slide `at`, or says why not: "taken" where the deck can't hold them, as
 * when the notes slide's XML can't be read. */
const keepNotes = (
  live: Live,
  { slide, text, expect }: Extract<PersonEdit, { kind: "notes" }>,
  at: number,
): Why | undefined => {
  if (at < 0) return "slide-gone";
  const now = notesText(live.store.package, at);
  if (now === text) return undefined;
  if (expect !== undefined && now !== expect) return "changed";
  const done = live.host.execute({
    operations: [
      { op: "getSlide", key: { id: slide } },
      { op: "setSlideNotes", slide: { result: 0 }, text },
    ],
  });
  return done.ok ? undefined : "taken";
};

/** Gives the slide made last (`made`, its id now) the id `as`, where none has it. */
const renameSlide = (live: Live, made: string, as: string) => {
  const ref = presentationInfo(live.store.package).slides.find((slide) => slide.sldId === made);
  if (!ref || made === as) return;
  const done = live.store.transact(
    [
      {
        op: "setAttribute",
        part: presentationInfo(live.store.package).presentationPart,
        node: ref.nodeId,
        name: { ns: "", local: "id" },
        value: as,
      },
    ],
    { label: "person", recordsHistory: false },
  );
  if (!done.ok) throw new Error(`A slide's id didn't take: ${done.rejection.code}`);
};

/** A slide's id is a number PowerPoint takes (256 up to 2^31 − 1). */
const isSlideId = (id: string) => /^\d+$/.test(id) && Number(id) >= 256 && Number(id) < 2 ** 31;

/** Applies the person's edits in order on the deck's store, inside `commit`. An edit of a thing
 * that can't keep refuses itself alone: words typed before or after it stay. A slide's edit that
 * can't keep refuses the rest too, which may be of that slide. Slides deleted or brought back one
 * after another go as one. Answers the first refusal. */
const applyEdits = (live: Live, edits: readonly PersonEdit[], trash: Map<string, Deleted>) => {
  const run: Run = (ops) => {
    if (ops.length === 0) return;
    const done = live.store.transact(ops, { label: "person", recordsHistory: false });
    if (!done.ok) throw new Error(`The deck refused the person's edit: ${done.rejection.code}`);
  };
  // Runs of thing edits, of deletes and of restores each go as one transaction.
  let waiting: PersonEdit[] = [];
  let refused: Why | undefined;
  const keep = (some: readonly ThingEdit[]) => {
    const made = thingOps(live.store.package, some);
    if (!("unkept" in made)) run(made.ops);
    else if (some.length > 1) for (const edit of some) keep([edit]);
    else refused ??= made.unkept;
  };
  const flush = (): Why | undefined => {
    const now = waiting;
    waiting = [];
    const things = now.filter((edit) => edit.kind === "thing");
    if (things.length > 0) keep(things);
    const gone = now.filter((edit) => edit.kind === "delete");
    if (gone.length > 0) return deleteAll(live, run, gone, trash);
    const back = now.filter((edit) => edit.kind === "restore");
    return back.length > 0 ? restoreAll(live, run, back, trash) : undefined;
  };
  for (const edit of edits) {
    if (waiting[0] && waiting[0].kind !== edit.kind) {
      const stopped = flush();
      if (stopped) return refused ?? stopped;
    }
    if (edit.kind === "thing" || edit.kind === "delete" || edit.kind === "restore") {
      waiting.push(edit);
      continue;
    }
    const ids = slideIds(live);
    if (edit.kind === "add") {
      if (ids.includes(edit.as)) continue;
      if (!isSlideId(edit.as)) return "taken";
      const done = live.host.execute({ operations: [{ op: "addSlide" }] });
      if (!done.ok) throw new Error("A slide didn't add");
      const made = slideIds(live).find((id) => !ids.includes(id));
      if (made) renameSlide(live, made, edit.as);
      continue;
    }
    const at = ids.indexOf(edit.slide);
    switch (edit.kind) {
      case "notes": {
        // Refused, they refuse themselves alone: nothing after them rests on them.
        const why = keepNotes(live, edit, at);
        refused ??= why;
        break;
      }
      case "move": {
        if (at < 0) return "slide-gone";
        const to = Math.min(edit.to, ids.length - 1);
        if (at === to) break;
        if (edit.expect !== undefined && at !== edit.expect) return "changed";
        onSlide(live.host, edit.slide, { op: "moveSlide", index: to });
        break;
      }
      case "duplicate": {
        if (ids.includes(edit.as)) break;
        if (at < 0) return "slide-gone";
        if (!isSlideId(edit.as)) return "taken";
        onSlide(live.host, edit.slide, { op: "duplicateSlide" });
        const made = slideIds(live).find((id) => !ids.includes(id));
        if (made) renameSlide(live, made, edit.as);
        break;
      }
    }
  }
  const stopped = flush();
  return refused ?? stopped;
};

export const makeWindowActs = (open: Open) =>
  Effect.gen(function* () {
    const trashOf = (deck: string) => {
      const known = open.trashes.get(deck);
      if (known) return known;
      const made = new Map<string, Deleted>();
      open.trashes.set(deck, made);
      return made;
    };
    const { serial, folder } = yield* SlidesLibrary;

    const edit = Effect.fn(function* ({
      deck: ref,
      changeId,
      edits,
    }: {
      deck: string;
      changeId: string;
      edits: readonly PersonEdit[];
    }) {
      const deck = yield* find(ref);
      const done = yield* serial(
        commitOnce(open, deck, changeId, (live) =>
          commit(open, deck, live, (now) => applyEdits(now, edits, trashOf(deck.id))).pipe(
            Effect.map(({ result }) => result),
          ),
        ),
      );
      const { epoch, revision } = done;
      if (done.unkept) return yield* new EditUnkept({ why: done.unkept, epoch, revision });
      return { epoch, revision };
    });

    const saveVersion = Effect.fn(function* ({ deck: ref, note }: { deck: string; note?: string }) {
      const deck = yield* find(ref);
      const kept = yield* serial(
        keepVersion(deck, { reason: "asked", by: PERSON, ...(note ? { note } : {}) }),
      );
      return { version: kept.n };
    });

    const version = Effect.fn(function* ({
      deck: ref,
      version: n,
    }: {
      deck: string;
      version: number;
    }) {
      const deck = yield* find(ref);
      if (!deck.versions.some((each) => each.n === n))
        return yield* new VersionNotFound({ deck: deck.id, version: n });
      return { path: versionFile(folder(deck.id), n) };
    });

    /** Each deck's marks of the version last asked for, which never change: worked out one at a
     * time, off the library's lane, so windows that ask together read the file once. */
    const marked = new Map<string, { version: number; marks: Record<string, string> }>();
    const marking = yield* Semaphore.make(1);
    const versionMarks = Effect.fn(function* ({
      deck: ref,
      version: n,
    }: {
      deck: string;
      version: number;
    }) {
      const deck = yield* find(ref);
      const known = marked.get(deck.id);
      if (known?.version === n) return known.marks;
      const read = readPptx(yield* readVersionBytes(deck, n));
      if (!read.ok) return yield* new VersionNotFound({ deck: deck.id, version: n });
      const marks = slideMarks(read.pkg);
      marked.set(deck.id, { version: n, marks });
      return marks;
    }, marking.withPermit);

    const restore = Effect.fn(function* ({
      deck: ref,
      version: n,
    }: {
      deck: string;
      version: number;
    }) {
      const deck = yield* find(ref);
      const bytes = yield* readVersionBytes(deck, n);
      yield* Person.confirm({
        title: `Restore version ${n} of ${deck.name}?`,
        rows: [{ label: "Kept", value: "The deck as it is now, as a version of its own" }],
        confirmLabel: "Restore",
      });
      return yield* restoreDeck(open, deck, n, bytes, PERSON);
    });

    return { edit, saveVersion, version, versionMarks, restore };
  });
