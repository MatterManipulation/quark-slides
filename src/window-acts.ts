// What the person does from Slides' window, in the backend: their edits of a deck by the
// file's ids, through the one door (`commit`), and the acts on decks, versions and comments.
// An edit sets a thing, notes or a slide's place to a value, and a batch is applied once by
// its change id (`commitOnce`): the window's lasting call may send one again after an agent's
// edit, which it must not set back.
import { Person } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import { OpBatch } from "../engine/core/src/automation/commands/op-batch.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import { deleteSlidesAt } from "../engine/core/src/automation/commands/slide-commands.ts";
import { importSlides } from "../engine/core/src/automation/commands/slide-import.ts";
import { normalizePresentation } from "../engine/core/src/automation/commands/slide-sections.ts";
import type { AutomationHost } from "../engine/core/src/automation/index.ts";
import {
  type PptxPackage,
  presentationInfo,
  relationshipsOf,
} from "../engine/core/src/store/index.ts";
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
import { slideMark, type ThingEdit, thingOps } from "./person-edits.js";

/** Who the window's acts are by, as comments and versions say it. */
export const PERSON = "You";
/** How wide a deck's cover is drawn for the list, in the SVG's own pixels. */
const _COVER_WIDTH = 480;

type Why = typeof UnkeptWhy.Type;

const slideIds = (live: Live) =>
  presentationInfo(live.store.package).slides.map((slide) => slide.sldId);

/** The deleted slide `id` as `pkg` has it, for Undo to bring back as it is. */
const deleted = (pkg: PptxPackage, id: string): Deleted => {
  const batch = new OpBatch(pkg);
  normalizePresentation(batch);
  const { slides } = presentationInfo(batch.pkg);
  const others = slides.flatMap(({ sldId }, at) => (sldId === id ? [] : [at]));
  if (others.length > 0) deleteSlidesAt(batch, others.reverse());
  // The parts that leaves, each as it is here: deleting the others drops the links to them.
  // A map of its own, as an edited package reads through the whole deck's.
  const parts = new Map([...pkg.parts].filter(([name]) => batch.pkg.parts.has(name)));
  const linked = relationshipsOf(pkg, slides.find(({ sldId }) => sldId === id)?.partName ?? "");
  return {
    // As a save writes it: no emptied comment list, which can't be brought back, and no
    // picture replaced since.
    deck: { parts: new Map(savedPictureParts(packageForSave({ parts }))) },
    links: slides.filter(({ partName }) => linked.some(({ target }) => target === partName)),
  };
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

/** Applies the person's edits in order on the deck's store, inside `commit`: the first that
 * can't keep refuses the rest, the earlier ones staying. */
const applyEdits = (live: Live, edits: readonly PersonEdit[], trash: Map<string, Deleted>) => {
  const run = (ops: Parameters<Live["store"]["transact"]>[0]) => {
    if (ops.length === 0) return;
    const done = live.store.transact(ops, { label: "person", recordsHistory: false });
    if (!done.ok) throw new Error(`The deck refused the person's edit: ${done.rejection.code}`);
  };
  // Runs of thing edits go as one transaction.
  let things: ThingEdit[] = [];
  const flush = (): Why | undefined => {
    if (things.length === 0) return undefined;
    const made = thingOps(live.store.package, things);
    things = [];
    if ("unkept" in made) return made.unkept;
    run(made.ops);
    return undefined;
  };
  for (const edit of edits) {
    if (edit.kind === "thing") {
      things.push(edit);
      continue;
    }
    const stopped = flush();
    if (stopped) return stopped;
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
        if (at < 0) return "slide-gone";
        const now = notesText(live.store.package, at);
        if (now === edit.text) break;
        if (edit.expect !== undefined && now !== edit.expect) return "changed";
        onSlide(live.host, edit.slide, { op: "setSlideNotes", text: edit.text });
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
        trash.set(edit.slide, deleted(live.store.package, edit.slide));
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
        const batch = live.batch();
        normalizePresentation(batch);
        const { slides } = presentationInfo(batch.pkg);
        importSlides(batch, {
          source: kept.deck,
          slides: [0],
          after: Math.min(edit.at, ids.length) - 1,
          formatting: "useDestinationTheme",
          back: {
            links: new Map(
              kept.links.flatMap(({ sldId, partName }) => {
                const now = slides.find((slide) => slide.sldId === sldId);
                return now ? [[partName, now.partName]] : [];
              }),
            ),
          },
        });
        run(batch.ops);
        const made = slideIds(live).find((id) => !ids.includes(id));
        if (made) renameSlide(live, made, edit.slide);
        trash.delete(edit.slide);
        break;
      }
    }
  }
  return flush();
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
      if (done.unkept) return yield* new EditUnkept({ why: done.unkept });
      return { revision: done.revision };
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

    return { edit, saveVersion, version, restore };
  });
