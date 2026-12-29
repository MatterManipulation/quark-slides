// What the person does from Slides' window, in the backend: their edits of a deck by the
// file's ids, through the one door (`commit`), and the acts on decks, versions and comments.
// An edit sets a thing, notes or a slide's place to a value, and a batch is applied once by
// its change id (`commitOnce`): the window's lasting call may send one again after an agent's
// edit, which it must not set back.
import { Person } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import type { AutomationHost } from "../engine/core/src/automation/index.ts";
import { presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import {
  commit,
  commitOnce,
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

/** Deleted slides of this run, by id, so Undo brings one back whole, its id and comments
 * kept: each as the one-slide deck the engine exports. */
export type Trash = Ref.Ref<ReadonlyMap<string, string>>;
export const makeTrash = Ref.make<ReadonlyMap<string, string>>(new Map());

const slideIds = (live: Live) =>
  presentationInfo(live.store.package).slides.map((slide) => slide.sldId);

/** Runs one op on the slide `id` (its `slide`, or `slides` for an export), which the deck
 * takes: a refusal is a bug, and fails the change whole. */
const onSlide = (host: AutomationHost, id: string, op: Record<string, unknown>) => {
  const target = op.op === "exportSlides" ? { slides: [{ result: 0 }] } : { slide: { result: 0 } };
  const done = host.execute({
    operations: [{ op: "getSlide", key: { id } }, { ...op, ...target } as never],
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
 * can't keep refuses the rest too, which may be of that slide. Answers the first refusal. */
const applyEdits = (live: Live, edits: readonly PersonEdit[], trash: Map<string, string>) => {
  const run = (ops: Parameters<Live["store"]["transact"]>[0]) => {
    if (ops.length === 0) return;
    const done = live.store.transact(ops, { label: "person", recordsHistory: false });
    if (!done.ok) throw new Error(`The deck refused the person's edit: ${done.rejection.code}`);
  };
  // Runs of thing edits go as one transaction.
  let things: ThingEdit[] = [];
  let refused: Why | undefined;
  const keep = (some: readonly ThingEdit[]) => {
    const made = thingOps(live.store.package, some);
    if (!("unkept" in made)) run(made.ops);
    else if (some.length > 1) for (const edit of some) keep([edit]);
    else refused ??= made.unkept;
  };
  const flush = () => {
    keep(things);
    things = [];
  };
  for (const edit of edits) {
    if (edit.kind === "thing") {
      things.push(edit);
      continue;
    }
    flush();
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
      case "delete": {
        if (at < 0) break;
        if (edit.expect !== undefined && slideMark(live.store.package, edit.slide) !== edit.expect)
          return "changed";
        const exported = onSlide(live.host, edit.slide, { op: "exportSlides" });
        if (exported?.status === "ok" && exported.value.kind === "base64")
          trash.set(edit.slide, exported.value.base64);
        onSlide(live.host, edit.slide, { op: "deleteSlide" });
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
      case "restore": {
        // A slide of this id while the deleted one is still kept is another slide: say so.
        if (at >= 0) {
          if (trash.has(edit.slide)) return "taken";
          break;
        }
        const kept = trash.get(edit.slide);
        if (!kept) return "lost";
        const after = ids[Math.min(edit.at, ids.length) - 1];
        const done = live.host.execute({
          operations: [
            {
              op: "insertSlides",
              base64: kept,
              options: {
                formatting: "useDestinationTheme",
                ...(after ? { targetSlideId: after } : {}),
              },
            },
          ],
        });
        if (!done.ok) throw new Error("A deleted slide didn't come back");
        const made = slideIds(live).find((id) => !ids.includes(id));
        if (made) renameSlide(live, made, edit.slide);
        trash.delete(edit.slide);
        break;
      }
    }
  }
  flush();
  return refused;
};

export const makeWindowActs = (open: Open) =>
  Effect.gen(function* () {
    /** Each deck's slides the person deleted this run, by slide id, for Undo to bring back: a
     * deck and its duplicate share slide ids. */
    const trashes = new Map<string, Map<string, string>>();
    const trashOf = (deck: string) => {
      const known = trashes.get(deck);
      if (known) return known;
      const made = new Map<string, string>();
      trashes.set(deck, made);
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
