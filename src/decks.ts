// Decks: each one's `.pptx` in its folder, opened this run as the engine's store with an
// automation host over it, and the one door every change takes (`commit`). A change is the
// engine's own operations through the store's `transact`, in the library's lane; the deck's
// file is written after each one, every part it didn't touch keeping its bytes.
import { createHash, randomUUID } from "node:crypto";
import {
  copyFile,
  link,
  mkdir,
  open as openFile,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { partNameKey } from "@eigenpal/ooxml-core";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { OpBatch } from "../engine/core/src/automation/commands/op-batch.ts";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import { createAutomationHost } from "../engine/core/src/automation/host.ts";
import type {
  AutomationBatchRequest,
  AutomationBatchResponse,
  AutomationHost,
} from "../engine/core/src/automation/index.ts";
import { MAX_IMPORT_BYTES } from "../engine/core/src/automation/plan-import.ts";
import { highestSlideId, storeAutomationPort } from "../engine/core/src/automation/server-host.ts";
import { slideDependencies } from "../engine/core/src/editor/slide-dependencies.ts";
import {
  attr,
  CONTENT_TYPES_PART,
  diffPackages,
  elements,
  type PptxDocumentStore,
  type PptxOp,
  type PptxPackage,
  presentationInfo,
  REL,
  readPptx,
  relationshipsOf,
  relsPartName,
  type StoreChange,
} from "../engine/core/src/store/index.ts";
import { diskPath } from "./disk-path.js";
import {
  DeckNotFound,
  FileMissing,
  FileTooLarge,
  FileUnreadable,
  NotADeck,
  NotAFile,
  SlideNotFound,
  UnkeptWhy,
  VersionNotFound,
} from "./errors.js";
import { SlidesLibrary } from "./library.js";
import { type PictureFile, slideSvg } from "./look.js";
import type { AgentRecord, Change, DeckLive, DeckRecord, Reason } from "./model.js";
import { SlidePreview } from "./model.js";
import { isTemplate, type Opened, onlyDiffering, opened, writeKeeping } from "./package-bytes.js";
import type { Measurer } from "./text.js";

/** A deck open this run. */
export interface Live {
  /** Names the store this run opened; a window replays `feed`'s changes on its bytes. */
  readonly epoch: string;
  /** The file of the deck's bytes as the store opened them, for windows to fetch: a deck's
   * bytes are too large for a call's answer. */
  readonly source: string;
  /** The deck's file as opened or last saved, which the next save copies untouched parts from. */
  readonly saved: Ref.Ref<Opened>;
  readonly store: PptxDocumentStore;
  readonly host: AutomationHost;
  /** A batch over the deck as it is, whose new parts and slides take names and ids none had. */
  readonly batch: () => OpBatch;
  /** Runs a batch on `host` whose commit `admit` decides on, seeing the deck as it is and as
   * the batch staged it: refused, nothing is published; admitted, that staged deck is. */
  readonly executeAdmitted: (
    request: AutomationBatchRequest,
    admit: (before: PptxPackage, next: PptxPackage) => boolean,
  ) => AutomationBatchResponse;
}

/** Past this many changes in one run, the deck's store opens again from its file, so the
 * changes a window replays stay few. */
const MOST_CHANGES = 1000;

const MAIN_DECK =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
const MAIN_TEMPLATE = "presentationml.template.main+xml";

export const deckFile = (folder: string) => join(folder, "deck.pptx");
/** The bytes a store opened this run, beside the deck: `opened-<epoch>.pptx`. */
const openedFile = (folder: string, epoch: string) => join(folder, `opened-${epoch}.pptx`);
/** The binary parts this run's changes added, by their bytes' hash, which a window fetches
 * rather than taking them in the feed. */
export const mediaFolder = (folder: string) => join(folder, "media");

/** Writes the pictures a slide's SVG names that aren't there yet (`slideSvg`). */
export const keepPictures = (files: readonly PictureFile[]) =>
  Effect.forEach(
    files,
    (file) =>
      Effect.flatMap(
        Effect.promise(() =>
          mkdir(dirname(file.path), { recursive: true }).then(() =>
            stat(file.path).then(
              () => true,
              () => false,
            ),
          ),
        ),
        (there) => (there ? Effect.void : writeWhole(file.path, file.bytes)),
      ),
    { discard: true },
  );
export const versionFile = (folder: string, n: number) => join(folder, `v${n}.pptx`);
const appliedFile = (folder: string) => join(folder, "applied.json");
/** How many recent idempotency keys are kept per deck on disk for safe outbox retries. */
const APPLIED_RING_MAX = 64;

const AppliedChangeSchema = Schema.Struct({
  changeId: Schema.String,
  revision: Schema.Int,
  /** Why the change stopped part way, the edits before it kept: answered again on a retry. */
  unkept: Schema.optionalKey(UnkeptWhy),
});
type AppliedChange = typeof AppliedChangeSchema.Type;
type Unkept = typeof UnkeptWhy.Type;
const AppliedChangesJson = Schema.fromJsonString(Schema.Array(AppliedChangeSchema));

/** Writes `bytes` whole or not at all: a reader never sees half a deck. */
const writeWhole = (path: string, bytes: Uint8Array) =>
  Effect.promise(async () => {
    const part = `${path}.${randomUUID()}.part`;
    try {
      await writeFile(part, bytes);
      await rename(part, path);
    } catch (error) {
      await rm(part, { force: true }).catch(() => {});
      throw error;
    }
  });

/** A deck by its id, or by a name only it has. */
export const find = Effect.fn(function* (ref: string) {
  const { store } = yield* SlidesLibrary;
  const { decks } = yield* store.get;
  const byId = decks.find((deck) => deck.id === ref);
  if (byId) return byId;
  const named = decks.filter((deck) => deck.name.toLowerCase() === ref.trim().toLowerCase());
  if (named.length === 1 && named[0]) return named[0];
  return yield* new DeckNotFound({
    deck: ref,
    ...(named.length ? { sharing: named.map(({ id }) => id) } : {}),
  });
});

const READ_CHUNK = 64 * 1024;

/** Reads a regular file named by a caller, enforcing `limit` bytes before and during reading
 * so an untrusted path (FIFO, device, or oversized file) never blocks or exhausts memory. */
export const readRegularFile = Effect.fn(function* (path: string, limit: number) {
  yield* diskPath(path);
  const mapFsError = (cause: unknown) =>
    cause instanceof Error && "code" in cause && cause.code === "ENOENT"
      ? new FileMissing({ path })
      : new FileUnreadable({ path, cause });
  const info = yield* Effect.tryPromise({ try: () => stat(path), catch: mapFsError });
  if (!info.isFile()) return yield* new NotAFile({ path });
  if (info.size > limit) return yield* new FileTooLarge({ path, limit });
  const read = yield* Effect.tryPromise({
    try: async () => {
      const handle = await openFile(path, "r");
      try {
        const opened = await handle.stat();
        if (!opened.isFile()) return "not-a-file" as const;
        if (opened.size > limit) return "too-large" as const;
        const chunks: Uint8Array[] = [];
        let total = 0;
        const buf = Buffer.allocUnsafe(Math.min(Math.max(opened.size, 1), READ_CHUNK));
        while (true) {
          const { bytesRead } = await handle.read(buf, 0, buf.length, null);
          if (bytesRead === 0) break;
          total += bytesRead;
          if (total > limit) return "too-large" as const;
          chunks.push(Uint8Array.from(buf.subarray(0, bytesRead)));
        }
        return new Uint8Array(Buffer.concat(chunks, total));
      } finally {
        await handle.close();
      }
    },
    catch: mapFsError,
  });
  if (read === "not-a-file") return yield* new NotAFile({ path });
  if (read === "too-large") return yield* new FileTooLarge({ path, limit });
  return read;
});

/** The bytes of a deck file someone named, refused unless it is a deck the engine reads. */
export const readDeckFile = Effect.fn(function* (path: string) {
  // Protects backend memory before parsing, matching the engine's own import cap.
  const bytes = yield* readRegularFile(path, MAX_IMPORT_BYTES);
  if (!readPptx(bytes).ok) return yield* new NotADeck({ path });
  return bytes;
});

/** The live decks of this run, and each deck's feed, which outlives its store reopening. */
export interface Open {
  readonly decks: Ref.Ref<ReadonlyMap<string, Live>>;
  readonly feeds: Ref.Ref<ReadonlyMap<string, SubscriptionRef.SubscriptionRef<DeckLive>>>;
  readonly applied: Ref.Ref<ReadonlyMap<string, readonly AppliedChange[]>>;
  /** Each deck's slides the person deleted this run, by slide id, for Undo to bring back whole:
   * a deck and its duplicate share slide ids. */
  readonly trashes: Map<string, Map<string, Deleted>>;
}

/** Slides deleted together: their deck with them alone, and every slide it had then, which
 * they may link to. */
export interface Deleted {
  readonly deck: PptxPackage;
  readonly slides: readonly { readonly sldId: string; readonly partName: string }[];
}

export const makeOpen = Effect.gen(function* () {
  return {
    decks: yield* Ref.make<ReadonlyMap<string, Live>>(new Map()),
    feeds: yield* Ref.make<ReadonlyMap<string, SubscriptionRef.SubscriptionRef<DeckLive>>>(
      new Map(),
    ),
    applied: yield* Ref.make<ReadonlyMap<string, readonly AppliedChange[]>>(new Map()),
    trashes: new Map(),
  } satisfies Open;
});

/** Agents' host over the deck's one store: the server's port, but its commits keep no undo
 * history, as no one undoes in the backend's store, and text is measured with HarfBuzz. */
const hostOver = (store: PptxDocumentStore, measurer: Measurer, slideIdsAbove?: number) => {
  const port = storeAutomationPort(store, {
    measurer,
    ...(slideIdsAbove !== undefined ? { slideIdsAbove } : {}),
  });
  // Set only for the one synchronous batch `executeAdmitted` runs.
  let admit: ((before: PptxPackage, next: PptxPackage) => boolean) | undefined;
  const host = createAutomationHost({
    port: {
      ...port,
      apply(ops) {
        const before = store.revision;
        const done = store.transact(ops, {
          label: "agent",
          recordsHistory: false,
          ...(admit ? { admit } : {}),
        });
        if (!done.ok) return { ok: false, reason: done.rejection.code };
        return { ok: true, changed: store.revision !== before };
      },
    },
    capabilities: {
      document: true,
      save: true,
      events: true,
      selection: false,
      images: false,
      autofit: true,
    },
  });
  const executeAdmitted: Live["executeAdmitted"] = (request, check) => {
    admit = check;
    try {
      return host.execute(request);
    } finally {
      admit = undefined;
    }
  };
  return { host, executeAdmitted, batch: () => port.batch(store.package) };
};

/** A store over `bytes`, which the caller already knows read. */
const storeOf = (bytes: Uint8Array) => {
  const read = readPptx(bytes);
  return read.ok
    ? Effect.succeed(openStore(read.pkg))
    : Effect.die(new Error(`A kept deck didn't read: ${read.error.reason}`));
};

/** That store and a host over it. */
const openBytes = Effect.fn(function* (
  bytes: Uint8Array,
  epoch = randomUUID(),
  source = "",
  slideIdsAbove?: number,
) {
  const { measurer } = yield* SlidesLibrary;
  const store = yield* storeOf(bytes);
  const { host, executeAdmitted, batch } = hostOver(store, yield* measurer, slideIdsAbove);
  return {
    epoch,
    source,
    saved: yield* Ref.make(opened(store.package, bytes)),
    store,
    host,
    executeAdmitted,
    batch,
  } satisfies Live;
});

/** The deck's feed, which a window follows. */
export const feedOf = Effect.fn(function* (open: Open, deck: string) {
  const feeds = yield* Ref.get(open.feeds);
  const have = feeds.get(deck);
  if (have) return have;
  const made = yield* SubscriptionRef.make<DeckLive>({ epoch: "", revision: 0, changes: [] });
  yield* Ref.update(open.feeds, (all) => new Map(all).set(deck, made));
  return made;
});

let lastEpoch = 0;
/** Names a store as it opens. Within a run, names sort in the order the stores opened, even if
 * the clock is set back: a window tells an older store's late answer by it. */
export const nextEpoch = () => {
  lastEpoch = Math.max(Date.now(), lastEpoch + 1);
  return `${lastEpoch}-${randomUUID()}`;
};

/** The deck open this run, opened from its file the first time. Run in the lane. */
export const liveOf = Effect.fn(function* (open: Open, deck: DeckRecord) {
  const have = (yield* Ref.get(open.decks)).get(deck.id);
  if (have) return have;
  const { folder } = yield* SlidesLibrary;
  const at = folder(deck.id);
  const epoch = nextEpoch();
  const source = openedFile(at, epoch);
  // The file the store opens is kept as it is for the run: a link to the deck's file (which
  // each commit replaces, never writes into), or a copy where links can't be made. What
  // earlier runs opened, and the media their changes added, go.
  const bytes = yield* Effect.promise(async () => {
    for (const name of await readdir(at))
      if (name.startsWith("opened-")) await rm(join(at, name), { force: true });
    await rm(mediaFolder(at), { recursive: true, force: true });
    await link(deckFile(at), source).catch(() => copyFile(deckFile(at), source));
    return readFile(source);
  });
  const live = yield* openBytes(new Uint8Array(bytes), epoch, source, deck.slideIdsAbove);
  yield* Ref.update(open.decks, (all) => new Map(all).set(deck.id, live));
  yield* SubscriptionRef.update(yield* feedOf(open, deck.id), (prev) => ({
    ...prev,
    epoch: live.epoch,
    revision: live.store.revision,
    changes: [],
  }));
  return live;
});

/** How many slides `deck` has: its record's count, or the deck's own where the record has none. */
export const slideCountOf = Effect.fn(function* (open: Open, deck: DeckRecord) {
  if (deck.slideCount !== undefined) return deck.slideCount;
  const { serial } = yield* SlidesLibrary;
  const live = yield* serial(liveOf(open, deck));
  return presentationInfo(live.store.package).slides.length;
});

/** Tells any open window of `deck` to move to `slide`, each call with a fresh id so even a
 * repeated ask for the same slide moves back there. */
export const showSlide = Effect.fn(function* (open: Open, deck: string, slide: string) {
  const feed = yield* feedOf(open, deck);
  yield* SubscriptionRef.update(feed, (value) => ({
    ...value,
    show: { slide, id: randomUUID() },
  }));
});

/** What one change committed: the store's changes it made, in order. */
const committing = <A>(store: PptxDocumentStore, run: () => A) => {
  const made: StoreChange[] = [];
  const stop = store.subscribe((change) => made.push(change));
  try {
    return { result: run(), made };
  } finally {
    stop();
  }
};

/** The one door: runs `run` on the deck's store, then records what it committed in the
 * deck's feed and writes the deck's file. Run in the lane. */
export const commit = Effect.fn(function* <A>(
  open: Open,
  deck: DeckRecord,
  live: Live,
  run: (live: Live) => A,
) {
  const heldBefore = highestSlideId(live.store.package);
  const { result, made } = committing(live.store, () => run(live));
  if (made.length === 0) return { result, parts: [] as string[] };
  const { folder, store } = yield* SlidesLibrary;
  const changes: Change[] = [];
  for (const change of made)
    changes.push({
      revision: change.toRevision,
      ops: yield* Effect.forEach(change.ops ?? [], (op) => fileMedia(folder(deck.id), op)),
    });
  const { bytes, saved } = writeKeeping(
    yield* Ref.get(live.saved),
    packageForSave(live.store.package),
  );
  yield* writeWhole(deckFile(folder(deck.id)), bytes);
  yield* Ref.set(live.saved, saved);
  const slideCount = presentationInfo(live.store.package).slides.length;
  const held = Math.max(heldBefore, highestSlideId(live.store.package));
  const updatedAt = new Date().toISOString();
  yield* store.change((draft) => {
    const kept = draft.decks.find((each) => each.id === deck.id);
    if (kept) {
      kept.slideCount = slideCount;
      kept.updatedAt = updatedAt;
      kept.slideIdsAbove = Math.max(kept.slideIdsAbove ?? 0, held);
    }
  });
  const feed = yield* feedOf(open, deck.id);
  const now = yield* SubscriptionRef.updateAndGet(feed, (value) => ({
    ...value,
    epoch: live.epoch,
    revision: live.store.revision,
    changes: [...value.changes, ...changes],
  }));
  // A long run's changes: the next use opens the store again from the file, a new epoch.
  if (now.changes.length > MOST_CHANGES)
    yield* Ref.update(open.decks, (all) => {
      const left = new Map(all);
      left.delete(deck.id);
      return left;
    });
  return { result, parts: [...new Set(made.flatMap((change) => change.parts))] };
});

/** A binary part an op adds, as its file in the deck's media folder: the feed carries its
 * path, so a picture of any size never travels in a window's state. */
const fileMedia = Effect.fn(function* (at: string, op: Change["ops"][number]) {
  if (op.op !== "addPart" || !("base64" in op) || op.base64 === undefined) return op;
  const bytes = Buffer.from(op.base64, "base64");
  const file = join(mediaFolder(at), createHash("sha256").update(bytes).digest("hex"));
  const there = yield* Effect.promise(() =>
    mkdir(mediaFolder(at), { recursive: true }).then(() =>
      stat(file).then(
        () => true,
        () => false,
      ),
    ),
  );
  if (!there) yield* writeWhole(file, bytes);
  return { op: "addPart" as const, part: op.part, file };
});

/** The slides (`p:sldId/@id`) of `pkg` that `parts` changed: a slide reads its own part, its
 * notes, its layout, master and theme, their pictures and media, and the deck's table styles
 * (`slideDependencies`), so a theme's change is every slide's. The presentation part and its
 * relationships change whenever a slide is added or moved, which changes no other slide. A
 * slide `before` lacked is new. */
export const slidesTouched = (
  pkg: PptxPackage,
  parts: readonly string[],
  before?: PptxPackage,
): string[] => {
  const info = presentationInfo(pkg);
  const whole = new Set(
    [info.presentationPart, relsPartName(info.presentationPart)].map(partNameKey),
  );
  const touched = new Set(parts.map(partNameKey).filter((part) => !whole.has(part)));
  const had = before
    ? new Set(presentationInfo(before).slides.map((slide) => slide.sldId))
    : undefined;
  return info.slides.flatMap((slide, index) => {
    if (had && !had.has(slide.sldId)) return [slide.sldId];
    const reads: string[] = [];
    slideDependencies(pkg, index, reads);
    if (slide.notesPart) reads.push(slide.notesPart);
    return reads.some((part) => touched.has(partNameKey(part))) ? [slide.sldId] : [];
  });
};

/** Whether every slide the deck's relationships name reads as one. */
const readsEverySlide = (pkg: PptxPackage) => {
  const { presentationPart, slides } = presentationInfo(pkg);
  const named = relationshipsOf(pkg, presentationPart).filter((rel) => rel.type === REL.slide);
  return named.length === slides.length;
};

/** The slides `next` changed or added since `before`. Parts both files hold alike aren't read,
 * unless a slide or the presentation can't be told without them. */
export const changedSlides = (before: Uint8Array, next: Uint8Array): string[] => {
  const differing = onlyDiffering(before, next);
  if (differing?.length === 0) return [];
  let [a, b] = (differing ?? [before, next]).map((bytes) => readPptx(bytes));
  if (differing && !(a.ok && b.ok && readsEverySlide(a.pkg) && readsEverySlide(b.pkg)))
    [a, b] = [readPptx(before), readPptx(next)];
  if (!a.ok || !b.ok) return [];
  const diff = diffPackages(a.pkg, b.pkg);
  return slidesTouched(b.pkg, diff.ok ? diff.parts : [...b.pkg.parts.keys()], a.pkg);
};

/** Keeps the deck's file as its next version, unless `reuse` and the latest is the same. */
export const keepVersion = Effect.fn(function* (
  deck: DeckRecord,
  version: { reason: Reason; by: string; note?: string; reuse?: boolean; agent?: AgentRecord },
) {
  const { store, folder } = yield* SlidesLibrary;
  const at = folder(deck.id);
  const now = yield* Effect.promise(() => readFile(deckFile(at)));
  const current = (yield* store.get).decks.find((each) => each.id === deck.id) ?? deck;
  const latest = current.versions.at(-1);
  const before = latest
    ? yield* Effect.promise(() => readFile(versionFile(at, latest.n)))
    : undefined;
  if (latest && version.reuse && before && Buffer.compare(before, now) === 0) return latest;
  const stamp = new Date().toISOString();
  const record = {
    n: (latest?.n ?? 0) + 1,
    at: stamp,
    by: version.by,
    reason: version.reason,
    ...(version.note ? { note: version.note } : {}),
    changedSlides: before ? changedSlides(before, now) : [],
  };
  yield* writeWhole(versionFile(at, record.n), now);
  yield* store.change((draft) => {
    const kept = draft.decks.find((each) => each.id === deck.id);
    if (kept) {
      kept.versions.push(record);
      kept.updatedAt = stamp;
      if (version.agent) kept.agent = { ...version.agent };
    }
  });
  return record;
});

/** The ops that make a template's main part a presentation's, as PowerPoint opens a
 * template: a deck of it is a `.pptx`. */
const asPresentation = (pkg: PptxPackage): PptxOp[] => {
  const types = pkg.parts.get(CONTENT_TYPES_PART);
  if (types?.kind !== "xml") return [];
  return elements(types.xml.root)
    .filter(
      (el) =>
        el.local === "Override" &&
        (attr(el, "ContentType") ?? "").toLowerCase().endsWith(MAIN_TEMPLATE),
    )
    .map((el) => ({
      op: "setAttribute" as const,
      part: CONTENT_TYPES_PART,
      node: el.id,
      name: { ns: "", local: "ContentType" },
      value: MAIN_DECK,
    }));
};

/** A new deck of `bytes`: a template's made a presentation, and with `empty` its slides
 * deleted. Its first version is the deck as made. */
export const addDeck = Effect.fn(function* (
  bytes: Uint8Array,
  deck: {
    name: string;
    by: string;
    reason: Reason;
    /** Its slides go: a template's layouts, theme and fonts stay. */
    empty: boolean;
    /** A deck the person makes starts on one slide of the first layout, to write on. */
    titled?: true;
    agent?: AgentRecord;
  },
) {
  const { store, folder, serial } = yield* SlidesLibrary;
  const live = yield* openBytes(bytes);
  const convert = isTemplate(bytes) ? asPresentation(live.store.package) : [];
  if (convert.length) {
    const done = live.store.transact(convert, { label: "deck" });
    if (!done.ok)
      return yield* Effect.die(new Error(`A template didn't convert: ${done.rejection.code}`));
  }
  if (deck.empty) {
    const slides = presentationInfo(live.store.package).slides.map((slide) => slide.sldId);
    const deleted = live.host.execute({
      operations: slides.flatMap((id, at) => [
        { op: "getSlide" as const, key: { id } },
        { op: "deleteSlide" as const, slide: { result: at * 2 } },
      ]),
    });
    if (!deleted.ok)
      return yield* Effect.die(
        new Error(`A template's slides didn't delete: ${deleted.results.length} results`),
      );
  }
  if (deck.titled) {
    const added = live.host.execute({ operations: [{ op: "addSlide" }] });
    if (!added.ok) return yield* Effect.die(new Error("A new deck's first slide didn't add"));
  }
  const stamp = new Date().toISOString();
  const slideCount = presentationInfo(live.store.package).slides.length;
  const record: DeckRecord = {
    id: randomUUID(),
    name: deck.name,
    at: stamp,
    updatedAt: stamp,
    slideCount,
    ...(deck.agent ? { agent: { ...deck.agent } } : {}),
    versions: [{ n: 1, at: stamp, by: deck.by, reason: deck.reason, changedSlides: [] }],
  };
  const at = folder(record.id);
  const first =
    convert.length || deck.empty || deck.titled
      ? writeKeeping(yield* Ref.get(live.saved), packageForSave(live.store.package)).bytes
      : bytes;
  yield* Effect.promise(() => mkdir(at, { recursive: true }));
  yield* serial(
    Effect.gen(function* () {
      yield* writeWhole(deckFile(at), first);
      yield* writeWhole(versionFile(at, 1), first);
      yield* store.change((draft) => {
        draft.decks.unshift({
          ...record,
          ...(record.agent ? { agent: { ...record.agent } } : {}),
          versions: record.versions.map((v) => ({ ...v, changedSlides: [] })),
        });
      });
    }).pipe(Effect.onError(() => Effect.promise(() => rm(at, { recursive: true, force: true })))),
  );
  return record;
});

/** Renames a deck in place. */
export const renameDeck = Effect.fn(function* (ref: string, name: string) {
  const { store, serial } = yield* SlidesLibrary;
  return yield* serial(
    Effect.gen(function* () {
      const deck = yield* find(ref);
      const previous = deck.name;
      const next = name.trim();
      const updatedAt = new Date().toISOString();
      yield* store.change((draft) => {
        const kept = draft.decks.find((each) => each.id === deck.id);
        if (kept) {
          kept.name = next;
          kept.updatedAt = updatedAt;
        }
      });
      return { id: deck.id, name: next, previous };
    }),
  );
});

/** Copies a deck into a new deck with its current slides and assets. */
export const duplicateDeck = Effect.fn(function* (
  open: Open,
  ref: string,
  options: { name?: string; by: string; agent?: AgentRecord },
) {
  const { folder, serial } = yield* SlidesLibrary;
  const source = yield* find(ref);
  const bytes = yield* serial(
    Effect.gen(function* () {
      yield* liveOf(open, source);
      return new Uint8Array(yield* Effect.promise(() => readFile(deckFile(folder(source.id)))));
    }),
  );
  const name = options.name?.trim() || `${source.name} copy`;
  const copy = yield* addDeck(bytes, {
    name,
    by: options.by,
    reason: "created",
    empty: false,
    ...(options.agent ? { agent: options.agent } : {}),
  });
  const live = yield* serial(liveOf(open, copy));
  return {
    id: copy.id,
    name: copy.name,
    slides: presentationInfo(live.store.package).slides.length,
  };
});

/** Reads a kept version's `.pptx` bytes, or fails `VersionNotFound`. */
export const readVersionBytes = Effect.fn(function* (deck: DeckRecord, n: number) {
  const { folder } = yield* SlidesLibrary;
  if (!deck.versions.some((each) => each.n === n))
    return yield* new VersionNotFound({ deck: deck.id, version: n });
  return new Uint8Array(
    yield* Effect.tryPromise({
      try: () => readFile(versionFile(folder(deck.id), n)),
      catch: () => new VersionNotFound({ deck: deck.id, version: n }),
    }),
  );
});

/** Restores `deck` to kept version `n`, keeping what it is now as a version first. */
export const restoreDeck = Effect.fn(function* (
  open: Open,
  deck: DeckRecord,
  n: number,
  bytes: Uint8Array,
  by: string,
  agent?: AgentRecord,
) {
  const { serial } = yield* SlidesLibrary;
  return yield* serial(
    Effect.gen(function* () {
      const current = yield* find(deck.id);
      // What it is now is kept first, so a restore is undone by restoring that.
      yield* keepVersion(current, {
        reason: "asked",
        by,
        reuse: true,
        ...(agent ? { agent } : {}),
      });
      const live = yield* liveOf(open, current);
      const read = readPptx(bytes);
      if (!read.ok) return yield* new VersionNotFound({ deck: current.id, version: n });
      const diff = diffPackages(live.store.package, read.pkg);
      if (!diff.ok) return yield* new VersionNotFound({ deck: current.id, version: n });
      yield* commit(open, current, live, (now) => {
        const done = now.store.transact(diff.ops, {
          label: "restore",
          exact: true,
          recordsHistory: false,
        });
        if (!done.ok) throw new Error(`A version didn't restore: ${done.rejection.code}`);
      });
      const kept = yield* keepVersion(current, {
        reason: "restored",
        by,
        note: `Version ${n}, restored`,
        ...(agent ? { agent } : {}),
      });
      return { version: kept.n };
    }),
  );
});

/** Removes a deck, its comments, its live store, and its files on disk. */
export const deleteDeck = Effect.fn(function* (open: Open, ref: string) {
  const { store, folder, serial } = yield* SlidesLibrary;
  return yield* serial(
    Effect.gen(function* () {
      const deck = yield* find(ref);
      yield* store.change((draft) => {
        // Taken out in place: a new list would send every window the whole library.
        for (let at = draft.decks.length - 1; at >= 0; at--)
          if (draft.decks[at]?.id === deck.id) draft.decks.splice(at, 1);
        for (let at = draft.comments.length - 1; at >= 0; at--)
          if (draft.comments[at]?.deck === deck.id) draft.comments.splice(at, 1);
      });
      yield* Ref.update(open.decks, (all) => {
        const left = new Map(all);
        left.delete(deck.id);
        return left;
      });
      yield* Ref.update(open.feeds, (all) => {
        const left = new Map(all);
        left.delete(deck.id);
        return left;
      });
      yield* Ref.update(open.applied, (all) => {
        const left = new Map(all);
        left.delete(deck.id);
        return left;
      });
      open.trashes.delete(deck.id);
      yield* Effect.promise(() => rm(folder(deck.id), { recursive: true, force: true }));
      return { id: deck.id, name: deck.name };
    }),
  );
});

const loadApplied = Effect.fn(function* (open: Open, deckId: string) {
  const cached = (yield* Ref.get(open.applied)).get(deckId);
  if (cached) return cached;
  const { folder } = yield* SlidesLibrary;
  const path = appliedFile(folder(deckId));
  const raw = yield* Effect.tryPromise(() => readFile(path, "utf8")).pipe(
    Effect.catch(() => Effect.succeed(undefined)),
  );
  const loaded =
    raw === undefined
      ? []
      : yield* Schema.decodeUnknownEffect(AppliedChangesJson)(raw).pipe(
          Effect.catch(() => Effect.succeed<readonly AppliedChange[]>([])),
        );
  yield* Ref.update(open.applied, (all) => new Map(all).set(deckId, loaded));
  return loaded;
});

/** Runs a person's change once across retries (`useLastingCall` sends one again when its
 * answer was lost): a `changeId` already applied, in this run or before a restart, applies
 * nothing and answers as it did, so a retry never sets again what an agent changed since. The
 * answer's `epoch` and `revision` are where the deck is now, which has the change: the store
 * that took it may be gone. `run` commits the change and answers why it stopped part way, if
 * it did. Runs in the library's lane. */
export const commitOnce = Effect.fn(function* <E, R>(
  open: Open,
  deck: DeckRecord,
  changeId: string,
  run: (live: Live) => Effect.Effect<Unkept | undefined, E, R>,
) {
  const { folder } = yield* SlidesLibrary;
  const history = yield* loadApplied(open, deck.id);
  const previous = history.find((each) => each.changeId === changeId);
  const live = yield* liveOf(open, deck);
  const { epoch } = live;
  if (previous) return { ...previous, epoch, revision: live.store.revision };
  const unkept = yield* run(live);
  const entry: AppliedChange = {
    changeId,
    revision: live.store.revision,
    ...(unkept ? { unkept } : {}),
  };
  const next = [...history, entry].slice(-APPLIED_RING_MAX);
  const encoded = yield* Schema.encodeEffect(AppliedChangesJson)(next).pipe(Effect.orDie);
  yield* writeWhole(appliedFile(folder(deck.id)), Buffer.from(encoded, "utf8"));
  yield* Ref.update(open.applied, (all) => new Map(all).set(deck.id, next));
  return { ...entry, epoch };
});

/** The path of a deck's `.pptx` (or a kept version's `v<n>.pptx`) inside `dataDir`, so
 * `client.openPath` and `client.fileUrl` work from any device or connected computer. */
export const deckPathOf = Effect.fn(function* (ref: string, version?: number) {
  const { folder } = yield* SlidesLibrary;
  const deck = yield* find(ref);
  if (version === undefined) {
    return { path: deckFile(folder(deck.id)), version: deck.versions.at(-1)?.n ?? 1 };
  }
  const found = deck.versions.find((each) => each.n === version);
  if (!found) return yield* new VersionNotFound({ deck: deck.id, version });
  return { path: versionFile(folder(deck.id), found.n), version: found.n };
});

const PREVIEW_WIDTH = 640;
/** Raw bytes per `Decks.media` chunk (~2 MB base64, safely under Matter's 4 MB answer limit). */
const MEDIA_CHUNK = 1_500_000;

/** Reads one chunk of a hashed picture file from `deck`'s media folder, for another computer's
 * cover where `client.fileUrl` only serves the window's own computer. */
export const readDeckMedia = Effect.fn(function* (ref: string, name: string, offset = 0) {
  const { folder } = yield* SlidesLibrary;
  const deck = yield* find(ref);
  const path = join(mediaFolder(folder(deck.id)), name);
  const mapFsError = (cause: unknown) =>
    cause instanceof Error && "code" in cause && cause.code === "ENOENT"
      ? new FileMissing({ path })
      : new FileUnreadable({ path, cause });
  const read = yield* Effect.tryPromise({
    try: async () => {
      const handle = await openFile(path, "r");
      try {
        const info = await handle.stat();
        if (!info.isFile()) return "missing" as const;
        if (info.size > MAX_IMPORT_BYTES) return "too-large" as const;
        if (offset >= info.size) return { base64: "" };
        const take = Math.min(MEDIA_CHUNK, info.size - offset);
        const buf = Buffer.allocUnsafe(take);
        let filled = 0;
        while (filled < take) {
          const { bytesRead } = await handle.read(buf, filled, take - filled, offset + filled);
          if (bytesRead === 0) break;
          filled += bytesRead;
        }
        const next = offset + filled;
        return {
          base64: buf.subarray(0, filled).toString("base64"),
          ...(next < info.size ? { next } : {}),
        };
      } finally {
        await handle.close();
      }
    },
    catch: mapFsError,
  });
  if (read === "missing") return yield* new FileMissing({ path });
  if (read === "too-large") return yield* new FileTooLarge({ path, limit: MAX_IMPORT_BYTES });
  return read;
});

/** A deck's cover as last drawn, beside the deck. */
const coverFile = (folder: string) => join(folder, "cover.json");
const KeptCoverJson = Schema.fromJsonString(
  Schema.Struct({ stamp: Schema.String, preview: SlidePreview }),
);

/** What a cover is drawn from: the deck's file, by its own number, time and size (each save is a
 * new file, so two of one size within a clock's tick differ), and this build of Slides, by its
 * folder, which Matter names by the hash of all it holds (a version number can outlive a change
 * of how slides are painted). */
const coverStamp = Effect.fn(function* (deck: string) {
  const { files, folder } = yield* SlidesLibrary;
  const { ino, mtimeNs, size } = yield* Effect.tryPromise(() =>
    stat(deckFile(folder(deck)), { bigint: true }),
  );
  return `${ino}:${mtimeNs}:${size}:${files.href}`;
});

/** The cover kept for `deck`, if it is still that deck's; one that doesn't read is drawn again. */
const keptCover = Effect.fn(
  function* (deck: DeckRecord) {
    const { folder } = yield* SlidesLibrary;
    const raw = yield* Effect.tryPromise(() => readFile(coverFile(folder(deck.id)), "utf8"));
    const { stamp, preview } = yield* Schema.decodeUnknownEffect(KeptCoverJson)(raw);
    return stamp === (yield* coverStamp(deck.id)) ? { ...preview, name: deck.name } : undefined;
  },
  Effect.orElseSucceed(() => undefined),
);

/** Draws `deck`'s cover and keeps it, but for one whose pictures are files, which opening the
 * deck removes, or one of an open deck whose last change didn't reach its file. In the lane. */
const drawCover = Effect.fn(function* <E, R>(
  open: Open,
  deck: string,
  draw: Effect.Effect<SlidePreview, E, R>,
) {
  const { folder } = yield* SlidesLibrary;
  const stamp = yield* Effect.orDie(coverStamp(deck));
  const preview = yield* draw;
  const live = (yield* Ref.get(open.decks)).get(deck);
  const unwritten =
    live &&
    live.store.revision !== (yield* SubscriptionRef.get(yield* feedOf(open, deck))).revision;
  if (preview.pictures.length > 0 || unwritten) return preview;
  yield* Schema.encodeEffect(KeptCoverJson)({ stamp, preview }).pipe(
    Effect.flatMap((json) => writeWhole(coverFile(folder(deck)), Buffer.from(json, "utf8"))),
    Effect.catchCause((cause) => Effect.logWarning("A deck's cover wasn't kept", cause)),
  );
  return preview;
});

/** A lightweight SVG preview of one slide (the named slide, or the first, the deck's cover) for
 * gluons and cards. */
export const previewOf = Effect.fn(function* (
  open: Open,
  ref: string,
  slideId?: string,
): Effect.fn.Return<SlidePreview, DeckNotFound | SlideNotFound, SlidesLibrary> {
  const { serial, measurer, folder } = yield* SlidesLibrary;
  const deck = yield* find(ref);
  const isCover = slideId === undefined;
  const draw = Effect.gen(function* () {
    // A deck opened for its cover alone would stay in memory for the run.
    const live = isCover ? (yield* Ref.get(open.decks)).get(deck.id) : yield* liveOf(open, deck);
    const file = Effect.promise(() => readFile(deckFile(folder(deck.id))));
    const { package: pkg } =
      live?.store ?? (yield* Effect.flatMap(file, (bytes) => storeOf(new Uint8Array(bytes))));
    const info = presentationInfo(pkg);
    const slideCount = info.slides.length;
    if (slideCount === 0) {
      if (slideId !== undefined) return yield* new SlideNotFound({ slide: slideId });
      return {
        deck: deck.id,
        name: deck.name,
        slideCount: 0,
        fonts: [],
        pictures: [],
        width: PREVIEW_WIDTH,
        height: Math.round((PREVIEW_WIDTH * 9) / 16),
      };
    }
    const index = isCover ? 0 : info.slides.findIndex((slide) => slide.sldId === slideId);
    if (index < 0) return yield* new SlideNotFound({ slide: slideId ?? "" });
    const target = info.slides[index];
    const painted = slideSvg(
      pkg,
      index,
      yield* measurer,
      mediaFolder(folder(deck.id)),
      PREVIEW_WIDTH,
    );
    if (!painted || !target) return yield* new SlideNotFound({ slide: slideId ?? "" });
    // Opening the deck later would remove the pictures written here.
    if (painted.files.length > 0) yield* liveOf(open, deck);
    yield* keepPictures(painted.files);
    return {
      deck: deck.id,
      name: deck.name,
      slideCount,
      slideId: target.sldId,
      slideNumber: index + 1,
      svg: painted.svg,
      fonts: painted.fonts,
      pictures: painted.pictures,
      width: painted.width,
      height: painted.height,
    };
  });
  const kept = isCover ? yield* keptCover(deck) : undefined;
  if (kept) return kept;
  // A deck deleted while this waited for the lane is found no more.
  const drawn = isCover ? drawCover(open, deck.id, draw) : draw;
  return yield* serial(Effect.andThen(find(deck.id), drawn));
});

/** The name a file gives a deck: its own name, without the extension. */
export const nameOfFile = (path: string) => basename(path, extname(path)) || "Untitled deck";

/** The blank deck the package carries. */
export const blankDeck = Effect.gen(function* () {
  const { files } = yield* SlidesLibrary;
  return new Uint8Array(yield* Effect.promise(() => readFile(new URL("blank.pptx", files))));
});
