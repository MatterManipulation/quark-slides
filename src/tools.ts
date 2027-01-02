// What agents call: each tool over the decks, and the one line a person approves each by.

import { basename, dirname } from "node:path";
import { type GluonRef, gluonKey, QUARK_LIMITS } from "@matter/sdk";
import {
  Call,
  callLine,
  type Describers,
  Gluons,
  implement,
  Person,
  Windows,
} from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import type { Json } from "effect/Schema";
import { imageType } from "../engine/core/src/automation/commands/fill-commands.ts";
import { MAX_IMAGE_BYTES } from "../engine/core/src/automation/commands/shape-commands.ts";
import { imageSize, presentationInfo } from "../engine/core/src/store/index.ts";
import { views } from "../ui/views.js";
import { caller } from "./callers.js";
import { addComment, commentOf, reply, setStatus } from "./comments.js";
import {
  addDeck,
  blankDeck,
  commit,
  deleteDeck,
  duplicateDeck,
  find,
  keepPictures,
  keepVersion,
  liveOf,
  mediaFolder,
  nameOfFile,
  type Open,
  readDeckFile,
  readRegularFile,
  readVersionBytes,
  renameDeck,
  restoreDeck,
  showSlide,
  slideCountOf,
  slidesTouched,
} from "./decks.js";
import {
  EditRefused,
  ExportUnfit,
  NothingToDo,
  SlideChanged,
  SlideNotFound,
  SlidesUnread,
  ThingNotFound,
} from "./errors.js";
import { exportPictures, exportTo } from "./export.js";
import { HELD_DECK } from "./gluon.js";
import { clearHandoff, handOverNext, notifyHandoffDone, pickUp, takeBack } from "./handoff.js";
import { SlidesLibrary } from "./library.js";
import type { makePages } from "./look.js";
import { slideSvg } from "./look.js";
import { attachedGluonsOut, type DeckRecord, type GluonPointer, whom } from "./model.js";
import { operationOf } from "./operations.js";
import {
  ask,
  facesOf,
  fingerprintOf,
  fingerprintsOf,
  flatten,
  layoutsOf,
  notesOf,
  sizeOf,
  slideById,
  slidesChanged,
  slidesOf,
  thingsOf,
} from "./reads.js";
import { type Thing, Tools } from "./service.js";
import {
  answerOf,
  checkSteps,
  exactSpacingCaution,
  exactSpacings,
  fieldList,
  filesOf,
  type StepRefused,
  spacingSizes,
  toEngine,
} from "./steps.js";

type Pages = Effect.Success<typeof makePages>;

/** The kinds of thing a picture of a slide draws as a placeholder. */
const PLACEHELD = new Set(["chart", "diagram", "ole", "media"]);

/** The most bytes of outline an import answers: a tool with a card sends its answer twice, in at
 * most 64 KiB, and a card's data is at most 32 KiB. Hundreds of slides fit. */
const OUTLINE_MOST = 24 * 1024;
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** Who called: the agent by the name Matter gives it. */
export const callerName = Effect.map(caller, ({ name }) => name);

/** The most bytes a read answers: Matter's limit, less what it wraps an answer in. */
const READ_MOST = QUARK_LIMITS.agentResultBytes - 1024;

/** A read as Matter takes it from an agent's call: past its limit, without what groups hold. */
const fitting = <A extends { readonly things: readonly Thing[]; readonly next: string }>(
  answer: A,
) =>
  !answer.things.some(({ things }) => things) || bytesOf(answer) <= READ_MOST
    ? answer
    : {
        ...answer,
        things: answer.things.map(({ things, ...thing }) =>
          things ? { ...thing, holds: things.length } : thing,
        ),
        next: `Too much for one answer, so what groups hold is left out: read each with \`group\`, its id. ${answer.next}`,
      };

/** Attaches the deck's gluon to an agent's tool call so Matter shows it under the reply. */
const attachDeck = (id: string) => Call.attach({ gluon: { kind: HELD_DECK, id } });

/** Resolves agent-named gluon pointers via Matter, deduplicated by key. */
const resolveGluons = Effect.fn(function* (pointers: readonly GluonPointer[] | undefined) {
  if (!pointers?.length) return undefined;
  const resolved: GluonRef[] = [];
  const seen = new Set<string>();
  for (const pointer of pointers) {
    const ref = yield* Gluons.named(pointer);
    const key = gluonKey(ref);
    if (!seen.has(key)) {
      seen.add(key);
      resolved.push(ref);
    }
  }
  return resolved;
});

const openComments = (
  comments: readonly { deck: string; status: string; slide: string }[],
  deck: string,
) => comments.filter((comment) => comment.deck === deck && comment.status === "open");

/** The disk path an `addShape` picture operation of the window's reads, if any. An agent's
 * steps name their files through `checkSteps`. */
const picturePath = (operation: Record<string, unknown>): string | undefined => {
  const shape = operation.shape;
  return operation.op === "addShape" &&
    typeof shape === "object" &&
    shape !== null &&
    "kind" in shape &&
    shape.kind === "picture" &&
    "path" in shape &&
    typeof shape.path === "string"
    ? shape.path
    : undefined;
};

/** A picture the window gives as a file: `{kind: "picture", path}` becomes the base64 the
 * protocol takes. */
export const withPictures = Effect.fn(function* (operations: readonly Record<string, unknown>[]) {
  const out: Record<string, unknown>[] = [];
  for (const operation of operations) {
    const path = picturePath(operation);
    if (path !== undefined) {
      // Protects backend memory before encoding, matching the engine's own image cap.
      const bytes = yield* readRegularFile(path, MAX_IMAGE_BYTES);
      out.push({
        ...operation,
        shape: {
          kind: "picture",
          base64: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"),
        },
      });
    } else out.push(operation);
  }
  return out;
});

/** The refusal of a step before any runs. */
const notRun = ({ step, op, ...why }: StepRefused) => {
  const operation = operationOf(op);
  const known = operation ? { op, takes: fieldList(operation) } : {};
  return new EditRefused({ operation: step, refusal: "not run", ...why, ...known });
};

export const makeTools = (open: Open, pages: Pages) => {
  const decks = Effect.fn(function* () {
    const { store } = yield* SlidesLibrary;
    const library = yield* store.get;
    const listed = [];
    for (const deck of library.decks) {
      listed.push({
        id: deck.id,
        name: deck.name,
        slides: yield* slideCountOf(open, deck),
        latestVersion: deck.versions.at(-1)?.n ?? 1,
        openComments: openComments(library.comments, deck.id).length,
      });
    }
    return {
      decks: listed,
      next: listed.length
        ? "matter_slides_outline reads a deck's slides."
        : "No decks yet: matter_slides_create makes one, matter_slides_import brings in a file.",
    };
  });

  const create = Effect.fn(function* ({ name, template }: { name: string; template?: string }) {
    const by = yield* caller;
    const bytes = template ? yield* readDeckFile(template) : yield* blankDeck;
    const deck = yield* addDeck(bytes, {
      name,
      by: by.name,
      reason: "created",
      empty: true,
      ...(by.agent ? { agent: by.agent } : {}),
    });
    const { serial } = yield* SlidesLibrary;
    const live = yield* serial(liveOf(open, deck));
    yield* attachDeck(deck.id);
    return {
      deck: deck.id,
      size: sizeOf(live.host),
      layouts: layoutsOf(live.host),
      next: "Add slides with matter_slides_edit: {op: 'addSlide', layoutId, ref}.",
    };
  });

  const importFile = Effect.fn(function* ({ path, name }: { path: string; name?: string }) {
    const by = yield* caller;
    const bytes = yield* readDeckFile(path);
    const deck = yield* addDeck(bytes, {
      name: name ?? nameOfFile(path),
      by: by.name,
      reason: "imported",
      empty: false,
      ...(by.agent ? { agent: by.agent } : {}),
    });
    const { serial } = yield* SlidesLibrary;
    const live = yield* serial(liveOf(open, deck));
    yield* attachDeck(deck.id);
    // Deleted meanwhile, it has no outline; the import still happened.
    const whole = yield* outline({ deck: deck.id }).pipe(
      Effect.catchTag("DECK_NOT_FOUND", () => Effect.succeed(undefined)),
    );
    const listed = whole && bytesOf(whole) <= OUTLINE_MOST ? whole : undefined;
    return {
      deck: deck.id,
      slides: presentationInfo(live.store.package).slides.length,
      ...(listed
        ? { outline: { size: listed.size, layouts: listed.layouts, slides: listed.slides } }
        : {}),
      next: listed?.next ?? "matter_slides_outline reads its slides.",
    };
  });

  const outline = Effect.fn(function* ({ deck: ref, full }: { deck: string; full?: boolean }) {
    const { store, serial } = yield* SlidesLibrary;
    const deck = yield* find(ref);
    const comments = openComments((yield* store.get).comments, deck.id);
    return yield* serial(
      Effect.gen(function* () {
        const live = yield* liveOf(open, deck);
        const slides = slidesOf(live.host, live.store.package).map(
          ({ hidden, id, fingerprint, title, number, layout, things }) => {
            const open = comments.filter((comment) => comment.slide === id).length;
            return {
              id,
              fingerprint,
              title,
              ...(hidden ? { hidden: true as const } : {}),
              ...(open ? { openComments: open } : {}),
              ...(full ? { number, layout, things } : {}),
            };
          },
        );
        return {
          size: sizeOf(live.host),
          layouts: layoutsOf(live.host),
          slides,
          ...(full ? { fonts: facesOf(live.store.package) } : {}),
          next: slides.length
            ? "matter_slides_read reads a slide's things; matter_slides_look shows it."
            : "No slides yet: add one with matter_slides_edit, {op: 'addSlide', layoutId}.",
        };
      }),
    );
  });

  const read = Effect.fn(function* ({
    deck: ref,
    slide,
    full,
    lines,
    group,
  }: {
    deck: string;
    slide: string;
    full?: boolean;
    lines?: boolean;
    group?: string;
  }) {
    const { serial } = yield* SlidesLibrary;
    const deck = yield* find(ref);
    return yield* serial(
      Effect.gen(function* () {
        const live = yield* liveOf(open, deck);
        const found = slideById(live.host, slide);
        if (!found) return yield* new SlideNotFound({ slide });
        const [layout] = ask(live.host, [{ op: "getSlideLayout", slide: found.handle }]);
        const layoutName =
          layout?.kind === "handle"
            ? ask(live.host, [{ op: "readLayout", layout: layout.handle }])[0]
            : undefined;
        const all = thingsOf(live.host, found.handle, {
          measures: true,
          ...(full ? { full } : {}),
          ...(lines ? { lines } : {}),
        });
        const one = group === undefined ? undefined : flatten(all).find(({ id }) => id === group);
        if (group !== undefined && !one) return yield* new ThingNotFound({ thing: group });
        const things = one ? (one.things ?? [one]) : all;
        const notes = notesOf(live.host, found.handle);
        return fitting({
          fingerprint: fingerprintOf(live.store.package, found.id) ?? "",
          number: found.number,
          layout: layoutName?.kind === "layout" ? layoutName.layout.name : "",
          things,
          ...(notes ? { notes } : {}),
          next: flatten(things).some((thing) => thing.overflows)
            ? "Text overflows its box, or will in PowerPoint: shorten it or give the box more room, then look."
            : "Change it with matter_slides_edit, giving this fingerprint in read.",
        });
      }),
    );
  });

  /** What look says of text that overflows its box, here or as PowerPoint may wrap it. */
  const overflowNote = (things: readonly { id: string; overflows: string }[]) =>
    things.length === 0
      ? ""
      : ` Text overflows ${things.map(({ id, overflows }) => `thing ${id} (${overflows})`).join(", ")}, or will in PowerPoint, which may set it a little wider than this picture: shorten it or give the box more room.`;

  const look = Effect.fn(function* ({ deck: ref, slide }: { deck: string; slide: string }) {
    const { serial, measurer, folder } = yield* SlidesLibrary;
    const deck = yield* find(ref);
    const painted = yield* serial(
      Effect.gen(function* () {
        const live = yield* liveOf(open, deck);
        const found = slideById(live.host, slide);
        if (!found) return yield* new SlideNotFound({ slide });
        const svg = slideSvg(
          live.store.package,
          found.number - 1,
          yield* measurer,
          mediaFolder(folder(deck.id)),
        );
        if (!svg) return yield* new SlideNotFound({ slide });
        yield* keepPictures(svg.files);
        const things = flatten(thingsOf(live.host, found.handle, { measures: true }));
        return {
          ...svg,
          number: found.number,
          fingerprint: fingerprintOf(live.store.package, found.id) ?? "",
          placeheld: things.some(({ type }) => PLACEHELD.has(type)),
          missing: things.flatMap(({ id, missing }) => (missing ? [`thing ${id}`] : [])),
          overflowing: things.flatMap(({ id, overflows }) =>
            overflows ? [{ id, overflows }] : [],
          ),
        };
      }),
    );
    const { svg, fonts, pictures, width, height } = painted;
    const png = yield* pages.draw({ svg, fonts, pictures, width, height });
    yield* Call.attach({ image: png, mimeType: "image/png" });
    const placeholders = painted.placeheld
      ? " Charts, diagrams and media show as placeholders here; PowerPoint draws them."
      : "";
    const missing = painted.missing.length
      ? ` The picture file is missing for ${painted.missing.join(", ")}: give it one with replacePicture.`
      : "";
    return {
      deck: deck.id,
      slide,
      number: painted.number,
      fingerprint: painted.fingerprint,
      summary: `Slide ${painted.number} of ${deck.name}.${placeholders}${missing}${overflowNote(painted.overflowing)}`,
    };
  });

  const edit = Effect.fn(function* (input: {
    deck: string;
    read?: readonly { slide: string; fingerprint: string }[];
    operations: readonly Record<string, unknown>[];
  }) {
    const { serial } = yield* SlidesLibrary;
    const deck = yield* find(input.deck);
    const checked = checkSteps(input.operations);
    if (!checked.ok) return yield* notRun(checked.refused);
    const bytes = new Map<string, string>();
    for (const [path, step] of checked.files) {
      // Protects backend memory before encoding, matching the engine's own image cap.
      const file = yield* readRegularFile(path, MAX_IMAGE_BYTES);
      if (!imageType(file) || !imageSize(file))
        return yield* notRun({
          ...step,
          reason: `${path} isn't a PNG, JPEG or GIF Slides can read`,
        });
      bytes.set(
        path,
        Buffer.from(file.buffer, file.byteOffset, file.byteLength).toString("base64"),
      );
    }
    const operations = toEngine(input.operations, bytes);
    // Steps that set exact spacing, whose caution names the text's size.
    const spacings = exactSpacings(input.operations, operations);
    return yield* serial(
      Effect.gen(function* () {
        const live = yield* liveOf(open, deck);
        const read = input.read ?? [];
        // What the agent read of each slide is still so: another slide's change refuses nothing.
        const seen = fingerprintsOf(
          live.store.package,
          read.map(({ slide }) => slide),
        );
        for (const { slide, fingerprint } of read) {
          const now = seen.get(slide);
          if (now === undefined) return yield* new SlideNotFound({ slide });
          if (now !== fingerprint) return yield* new SlideChanged({ slide });
        }
        // The batch runs once, and what it staged commits only if every existing slide it
        // changes was read: none is changed unseen.
        const named = new Set(read.map(({ slide }) => slide));
        let unread: string[] = [];
        const order = () => presentationInfo(live.store.package).slides.map((slide) => slide.sldId);
        const before = order();
        const { result, parts } = yield* commit(open, deck, live, (now) =>
          now.executeAdmitted({ operations: operations as never }, (from, next) => {
            unread = slidesChanged(from, next).filter((slide) => !named.has(slide));
            return unread.length === 0;
          }),
        );
        if (unread.length > 0) return yield* new SlidesUnread({ slides: unread });
        const stepOf = (at: number) => {
          const step = input.operations[at] ?? {};
          const op = String(step.op);
          return { op, ref: typeof step.ref === "string" ? step.ref : undefined };
        };
        if (!result.ok) {
          const at = result.results.findIndex((each) => each.status === "error");
          const failed = result.results[at];
          const { op, ref } = stepOf(at);
          const operation = operationOf(op);
          return yield* new EditRefused({
            operation: at,
            refusal: failed?.status === "error" ? failed.error.code : "refused",
            reason: failed?.status === "error" ? failed.error.message : "the deck refused it",
            op,
            ...(ref !== undefined ? { ref } : {}),
            ...(operation ? { takes: fieldList(operation) } : {}),
          });
        }
        const changed = slidesTouched(live.store.package, parts);
        const after = order();
        const numbers = new Map(after.map((id, at) => [id, at + 1]));
        // After a face changes, the slides it reached whose boxes are flagged now, once.
        let flagged: Json | undefined;
        const flaggedNow = () => {
          flagged ??= changed.flatMap((id) => {
            const slide = slideById(live.host, id);
            const things = slide
              ? flatten(thingsOf(live.host, slide.handle, { measures: true })).flatMap((thing) =>
                  thing.overflows ? [thing.id] : [],
                )
              : [];
            return things.length ? [{ slide: id, number: numbers.get(id) ?? 0, things }] : [];
          });
          return flagged;
        };
        const results: Record<string, Json> = {};
        result.results.forEach((each, at) => {
          if (each.status !== "ok") return;
          const { op, ref } = stepOf(at);
          const answer = answerOf(live.host, op, each.value);
          if (answer === undefined) return;
          results[ref ?? String(at)] =
            op === "replaceFont"
              ? { changed: answer as number, flagged: flaggedNow() }
              : (answer as Json);
        });
        yield* attachDeck(deck.id);
        const reordered =
          before.length !== after.length || before.some((id, at) => after[at] !== id);
        const look = changed.length
          ? `Look at ${changed.map((id) => `${id} (number ${numbers.get(id)})`).join(", ")}.`
          : "";
        const caution = exactSpacingCaution(
          spacings,
          spacingSizes(live.host, spacings, result.results),
        );
        const next = reordered
          ? `${look} The slides are now ${after.join(", ")}.`.trim()
          : look || (parts.length ? "Deck updated (no slide changed)." : "Nothing changed.");
        const fingerprints = fingerprintsOf(live.store.package, changed);
        return {
          ...(Object.keys(results).length ? { results } : {}),
          changedSlides: changed.map((id) => ({ id, fingerprint: fingerprints.get(id) ?? "" })),
          next: caution ? `${caution} ${next}` : next,
        };
      }),
    );
  });

  const comment = Effect.fn(function* (input: {
    deck: string;
    slide: string;
    thing?: string;
    region?: { left: number; top: number; width: number; height: number };
    body: string;
    gluons?: readonly GluonPointer[];
  }) {
    const deck = yield* find(input.deck);
    const gluons = yield* resolveGluons(input.gluons);
    const made = yield* addComment(
      open,
      deck,
      {
        slide: input.slide,
        ...(input.thing !== undefined ? { thing: input.thing } : {}),
        ...(input.region ? { region: input.region } : {}),
        body: input.body,
        ...(gluons ? { gluons } : {}),
      },
      yield* callerName,
    );
    return {
      comment: made.id,
      version: made.version,
      next: `The person sees it in Slides, on version ${made.version}.`,
    };
  });

  const replyTo = Effect.fn(function* (input: {
    comment: string;
    body?: string;
    resolve?: boolean;
  }) {
    yield* commentOf(input.comment);
    if (input.body === undefined && input.resolve === undefined) return yield* new NothingToDo();
    if (input.body !== undefined) yield* reply(input.comment, input.body, yield* callerName);
    if (input.resolve !== undefined)
      yield* setStatus(input.comment, input.resolve ? "resolved" : "open");
    const now = yield* commentOf(input.comment);
    return { comment: now.id, status: now.status, replies: now.replies.length };
  });

  const comments = Effect.fn(function* ({
    deck: ref,
    include,
  }: {
    deck: string;
    include?: "open" | "all";
  }) {
    const { store, serial } = yield* SlidesLibrary;
    const by = yield* caller;
    const deck = yield* find(ref);
    const since = deck.lastPickup;
    if (by.agent) yield* pickUp(deck.id, by);
    const freshDeck = yield* find(deck.id);
    const numbers = yield* serial(
      Effect.map(
        liveOf(open, freshDeck),
        (live) =>
          new Map(
            presentationInfo(live.store.package).slides.map((slide, at) => [slide.sldId, at + 1]),
          ),
      ),
    );
    const listed = (yield* store.get).comments
      .filter((each) => each.deck === freshDeck.id && (include === "all" || each.status === "open"))
      .map((each) => {
        const number = numbers.get(each.slide);
        return {
          id: each.id,
          version: each.version,
          slide: each.slide,
          ...(number !== undefined ? { slideNumber: number } : {}),
          ...(each.thing !== undefined ? { thing: each.thing } : {}),
          ...(each.region ? { region: each.region } : {}),
          body: each.body,
          by: each.by,
          at: each.at,
          status: each.status,
          ...(since === undefined || each.at > since ? { new: true as const } : {}),
          replies: each.replies.map(({ by, body }) => ({ by, body })),
          ...(each.gluons?.length ? { gluons: attachedGluonsOut(each.gluons) } : {}),
        };
      })
      .sort((a, b) => (a.slideNumber ?? Infinity) - (b.slideNumber ?? Infinity));
    const handoff = freshDeck.handoff
      ? {
          at: freshDeck.handoff.at,
          to: whom(freshDeck.handoff.to),
          ...(freshDeck.handoff.pickedUp ? { pickedUp: freshDeck.handoff.pickedUp } : {}),
          ...(freshDeck.handoff.selected
            ? {
                selected: {
                  slide: freshDeck.handoff.selected.slide,
                  ...(numbers.get(freshDeck.handoff.selected.slide) !== undefined
                    ? { slideNumber: numbers.get(freshDeck.handoff.selected.slide) }
                    : {}),
                  ...(freshDeck.handoff.selected.thing !== undefined
                    ? { thing: freshDeck.handoff.selected.thing }
                    : {}),
                },
              }
            : {}),
          ...(freshDeck.handoff.gluons?.length
            ? { gluons: attachedGluonsOut(freshDeck.handoff.gluons) }
            : {}),
          ...(freshDeck.handoff.note ? { note: freshDeck.handoff.note } : {}),
        }
      : undefined;
    const nextLine = handoff
      ? listed.length
        ? "Change what they ask, look, then finish with matter_slides_save_version (giving replies to the comments you dealt with, or unchanged: true if nothing needed changing)."
        : "The person handed it to you. Finish with matter_slides_save_version (or unchanged: true with a note)."
      : listed.length
        ? "Change what they ask, look, then reply with matter_slides_reply or finish a round with matter_slides_save_version."
        : "No open comments.";
    return {
      comments: listed,
      ...(handoff ? { handoff } : {}),
      next: nextLine,
    };
  });

  const answerReplies = Effect.fn(function* (
    deckId: string,
    replies:
      | readonly {
          readonly comment: string;
          readonly body?: string;
          readonly resolve?: boolean;
        }[]
      | undefined,
    byName: string,
  ) {
    if (!replies?.length) return { resolved: undefined, skipped: undefined };
    const { store, serial } = yield* SlidesLibrary;
    const resolved: string[] = [];
    const skipped: string[] = [];
    // One write of the library for all of them: each one is the whole file.
    yield* serial(
      store.change((draft) => {
        for (const { comment: id, body, resolve } of replies) {
          const comment = draft.comments.find((each) => each.id === id);
          if (comment?.deck !== deckId) {
            skipped.push(id);
            continue;
          }
          if (body) comment.replies.push({ by: byName, body, at: new Date().toISOString() });
          if (resolve === false) continue;
          comment.status = "resolved";
          resolved.push(id);
        }
      }),
    );
    return {
      resolved,
      skipped: skipped.length ? skipped : undefined,
    };
  });

  const saveVersion = Effect.fn(function* (input: {
    deck: string;
    note: string;
    replies?: readonly {
      readonly comment: string;
      readonly body?: string;
      readonly resolve?: boolean;
    }[];
    unchanged?: boolean;
  }) {
    const { serial } = yield* SlidesLibrary;
    const by = yield* caller;
    const deck = yield* find(input.deck);
    const { resolved, skipped } = yield* answerReplies(deck.id, input.replies, by.name);
    const { version, changedSlides, wasHandedOff, nowDeck } = yield* serial(
      Effect.gen(function* () {
        const current = yield* find(deck.id);
        const wasHandedOff = yield* clearHandoff(current.id);
        if (input.unchanged) {
          const latest = current.versions.at(-1)?.n ?? 1;
          return {
            version: latest,
            changedSlides: [] as string[],
            wasHandedOff,
            nowDeck: yield* find(current.id),
          };
        }
        const kept = yield* keepVersion(current, {
          reason: "asked",
          by: by.name,
          note: input.note,
          ...(by.agent ? { agent: by.agent } : {}),
        });
        return {
          version: kept.n,
          changedSlides: kept.changedSlides,
          wasHandedOff,
          nowDeck: yield* find(current.id),
        };
      }),
    );
    if (wasHandedOff) {
      yield* notifyHandoffDone(nowDeck, {
        version,
        changedSlides,
        byName: by.name,
        note: input.note,
        unchanged: input.unchanged === true,
      });
    }
    yield* attachDeck(nowDeck.id);
    const nextLine = wasHandedOff
      ? `Handed back to the person, who is told if their notifications allow it. ${handOverNext(nowDeck, by.agent)}`
      : input.unchanged
        ? `No new version kept. ${handOverNext(nowDeck, by.agent)}`
        : "Show the person with matter_slides_show, or export it with matter_slides_export.";
    return {
      version,
      changedSlides,
      ...(input.unchanged ? { unchanged: true as const } : {}),
      ...(resolved !== undefined ? { resolved } : {}),
      ...(skipped !== undefined ? { skipped } : {}),
      next: nextLine,
    };
  });

  /** The person's yes to writing over `files`, which are there, each named. */
  const askReplace = (files: readonly string[]) => {
    const [first] = files;
    const one = files.length === 1 && first !== undefined;
    return Person.confirm({
      title: one ? `Replace ${basename(first)}?` : `Replace ${files.length} files?`,
      rows: [
        one ? { label: "File", value: first } : { label: "Folder", value: dirname(first ?? "") },
      ],
      ...(one
        ? {}
        : {
            details: {
              label: "Files",
              items: [{ body: files.map((file) => basename(file)).join("\n"), code: true }],
            },
          }),
      confirmLabel: "Replace",
      danger: true,
    });
  };

  const exportFile = Effect.fn(function* (input: {
    deck: string;
    as?: "pptx" | "png";
    slide?: string;
    path: string;
    replace?: boolean;
  }) {
    const by = yield* caller;
    const deck = yield* find(input.deck);
    const to = { ...input, asks: askReplace };
    if (input.as === "png") {
      const { pictures, bytes } = yield* exportPictures(open, pages, deck, to);
      return {
        path: input.path,
        pictures,
        bytes,
        next: "Tell the person where the pictures are.",
      };
    }
    if (input.slide !== undefined)
      return yield* new ExportUnfit({
        need: "A .pptx is the whole deck: leave out slide, or give as: png for its picture.",
      });
    const { version, bytes } = yield* exportTo(deck, to, by.name, by.agent);
    yield* attachDeck(deck.id);
    return {
      path: input.path,
      version,
      bytes,
      next: "Tell the person where it is. It opens in PowerPoint, and Google Slides imports it.",
    };
  });

  const show = Effect.fn(function* ({ deck: ref, slide }: { deck: string; slide?: string }) {
    const { serial } = yield* SlidesLibrary;
    const deck = yield* find(ref);
    if (slide !== undefined) {
      const live = yield* serial(liveOf(open, deck));
      if (!slideById(live.host, slide)) return yield* new SlideNotFound({ slide });
      yield* showSlide(open, deck.id, slide);
    }
    // Open by deck id alone so Matter reuses an already-open window for this deck instead of
    // opening a second one when the slide changes.
    yield* Windows.open(views.deck, { id: deck.id });
  });

  const rename = Effect.fn(function* ({ deck: ref, name }: { deck: string; name: string }) {
    const renamed = yield* renameDeck(ref, name);
    yield* attachDeck(renamed.id);
    return {
      deck: renamed.id,
      name: renamed.name,
      previous: renamed.previous,
      next: `Renamed to "${renamed.name}".`,
    };
  });

  const remove = Effect.fn(function* ({ deck: ref }: { deck: string }) {
    const deck = yield* find(ref);
    yield* Person.confirm({
      title: `Delete ${deck.name}?`,
      rows: [
        {
          label: "Deleted",
          value: "The deck, its versions and its comments. Exported files stay.",
        },
      ],
      confirmLabel: "Delete deck",
      danger: true,
    });
    const removed = yield* deleteDeck(open, deck.id);
    return {
      deck: removed.id,
      name: removed.name,
      next: `Deleted "${removed.name}".`,
    };
  });

  const duplicate = Effect.fn(function* ({ deck: ref, name }: { deck: string; name?: string }) {
    const by = yield* caller;
    const copy = yield* duplicateDeck(open, ref, {
      ...(name !== undefined ? { name } : {}),
      by: by.name,
      ...(by.agent ? { agent: by.agent } : {}),
    });
    yield* attachDeck(copy.id);
    return {
      deck: copy.id,
      name: copy.name,
      slides: copy.slides,
      next: "matter_slides_outline reads the copy's slides.",
    };
  });

  const versions = Effect.fn(function* ({ deck: ref }: { deck: string }) {
    const deck = yield* find(ref);
    return {
      versions: deck.versions.map((v) => ({
        version: v.n,
        at: v.at,
        by: v.by,
        reason: v.reason,
        ...(v.note !== undefined ? { note: v.note } : {}),
        changedSlides: [...v.changedSlides],
      })),
      next: "matter_slides_restore restores any kept version.",
    };
  });

  const restore = Effect.fn(function* ({
    deck: ref,
    version: n,
  }: {
    deck: string;
    version: number;
  }) {
    const by = yield* caller;
    const deck = yield* find(ref);
    const bytes = yield* readVersionBytes(deck, n);
    const kept = yield* restoreDeck(open, deck, n, bytes, by.name, by.agent);
    yield* attachDeck(deck.id);
    return {
      deck: deck.id,
      version: kept.version,
      restored: n,
      next: `Restored version ${n} as version ${kept.version}. matter_slides_outline reads the slides now.`,
    };
  });

  const takeBackHandoff = Effect.fn(function* ({ deck: ref }: { deck: string }) {
    const deck = yield* find(ref);
    const cleared = yield* takeBack(deck.id);
    return {
      deck: deck.id,
      cleared,
      next: cleared ? "Hand-off cleared." : "No hand-off was active.",
    };
  });

  /** One line per act, from stored names only. */
  const deckName = (ref: string) =>
    find(ref).pipe(
      Effect.map((deck: DeckRecord) => deck.name),
      Effect.catchTag("DECK_NOT_FOUND", () => Effect.succeed(undefined)),
    );
  const describe = {
    create: ({ name, template }) =>
      Effect.succeed(
        template
          ? callLine`Make the deck ${name} from ${template}`
          : callLine`Make the deck ${name}`,
      ),
    import: ({ path, name }) =>
      Effect.succeed(name ? callLine`Open ${path} as ${name}` : callLine`Open ${path} as a deck`),
    edit: Effect.fn(function* ({ deck, operations }) {
      const name = yield* deckName(deck);
      if (!name) return undefined;
      const count = `${operations.length} operation${operations.length === 1 ? "" : "s"}`;
      const pictures = [...filesOf(operations)];
      if (pictures.length === 0) return callLine`Change ${name} (${count})`;
      const parts = ["Change ", ` (${count}, reading `, ...pictures.slice(1).map(() => ", "), ")"];
      return callLine(Object.assign(parts, { raw: parts }), name, ...pictures);
    }),
    comment: Effect.fn(function* ({ deck }) {
      const name = yield* deckName(deck);
      return name ? callLine`Comment on ${name}` : undefined;
    }),
    reply: Effect.fn(function* ({ comment, body, resolve }) {
      if (body === undefined && resolve === undefined) return undefined;
      const found = yield* commentOf(comment).pipe(
        Effect.catchTag("COMMENT_NOT_FOUND", () => Effect.succeed(undefined)),
      );
      const name = found ? yield* deckName(found.deck) : undefined;
      if (!name) return undefined;
      const act =
        body !== undefined
          ? resolve
            ? "Reply to and resolve a comment on"
            : "Reply to a comment on"
          : resolve
            ? "Resolve a comment on"
            : "Open a comment again on";
      return callLine`${act} ${name}`;
    }),
    saveVersion: Effect.fn(function* ({ deck, unchanged, replies }) {
      const name = yield* deckName(deck);
      if (!name) return undefined;
      const count = replies?.length ?? 0;
      const answered = `${count} comment${count === 1 ? "" : "s"}`;
      if (unchanged) {
        return count
          ? callLine`Hand ${name} back and answer ${answered}`
          : callLine`Hand ${name} back, no new version`;
      }
      return count
        ? callLine`Keep ${name} as a new version and answer ${answered}`
        : callLine`Keep ${name} as a new version`;
    }),
    export: Effect.fn(function* ({ deck, as, slide, path, replace }) {
      const name = yield* deckName(deck);
      if (!name) return undefined;
      const what =
        as !== "png" ? name : slide !== undefined ? "a slide's picture" : "the slides' pictures";
      const lead = as === "png" ? `Export ${what} of ` : "Export ";
      const parts = [lead, replace ? " over " : " to ", ""];
      return callLine(Object.assign(parts, { raw: parts }), name, path);
    }),
    show: Effect.fn(function* ({ deck }) {
      const name = yield* deckName(deck);
      return name ? callLine`Show ${name}` : undefined;
    }),
    rename: Effect.fn(function* ({ deck, name: nextName }) {
      const current = yield* deckName(deck);
      return current ? callLine`Rename ${current} to ${nextName.trim()}` : undefined;
    }),
    duplicate: Effect.fn(function* ({ deck, name: copyName }) {
      const current = yield* deckName(deck);
      if (!current) return undefined;
      const as = copyName?.trim() || `${current} copy`;
      return callLine`Duplicate ${current} as ${as}`;
    }),
    restore: Effect.fn(function* ({ deck, version }) {
      const current = yield* deckName(deck);
      return current ? callLine`Restore version ${version} of ${current}` : undefined;
    }),
    takeBack: Effect.fn(function* ({ deck }) {
      const current = yield* deckName(deck);
      return current ? callLine`Take back the hand-off on ${current}` : undefined;
    }),
  } satisfies Describers<typeof Tools, SlidesLibrary>;

  return implement(
    Tools,
    {
      decks,
      create,
      import: importFile,
      outline,
      read,
      look,
      edit,
      comment,
      reply: replyTo,
      comments,
      saveVersion,
      export: exportFile,
      show,
      rename,
      remove,
      duplicate,
      versions,
      restore,
      takeBack: takeBackHandoff,
    },
    { describe },
  );
};
