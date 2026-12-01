// Each deck as a gluon of kind `held-deck`, by its id: held in another quark (beside a Code
// thread, on a Draw board, in a project), drawn there by `ui/DeckGluon.tsx`.
// Note: the kit shares one view namespace for places and gluon kinds, and Slides' window place
// is already `deck`, so the gluon kind is `held-deck` (as Draw's `board` / `held-board`).
import { GLUON_LIMITS } from "@matter/sdk";
import { Gluons, type Handlers } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { presentationInfo } from "../engine/core/src/store/index.ts";
import { liveOf, type Open } from "./decks.js";
import { SlidesLibrary } from "./library.js";
import {
  type CommentRecord,
  type DeckRecord,
  handoffLine,
  type Library,
  newestFirst,
  UNTITLED,
} from "./model.js";

export const HELD_DECK = "held-deck";
export const DeckGluon = Gluons.of(HELD_DECK);

/** `text` as one line of a gluon: control characters and line breaks as spaces, cut to `max`. */
const oneLine = (text: string, max: number, empty: string) =>
  Array.from(text.replace(/\s|\p{Cc}/gu, " ").trim())
    .slice(0, max)
    .join("") || empty;

const counted = (n: number, singular: string, plural: string) =>
  n === 1 ? `1 ${singular}` : `${n} ${plural}`;

/** What a deck says of itself to whoever holds it: its title and one line of state
 * (slides count, open comments when any, and hand-off state when active). */
export const described = (
  deck: Readonly<DeckRecord>,
  comments: readonly Readonly<CommentRecord>[],
  slideCount = deck.slideCount,
) => {
  const openComments = comments.filter(
    (comment) => comment.deck === deck.id && comment.status === "open",
  ).length;
  const parts: string[] = [];
  if (slideCount !== undefined) {
    parts.push(slideCount === 0 ? "Empty" : counted(slideCount, "slide", "slides"));
  }
  if (openComments > 0) parts.push(counted(openComments, "open comment", "open comments"));
  if (deck.handoff) parts.push(handoffLine(deck.handoff));
  const status = parts.length
    ? oneLine(parts.join(" · "), GLUON_LIMITS.status, parts[0] ?? "Deck")
    : undefined;
  return {
    title: oneLine(deck.name, GLUON_LIMITS.title, UNTITLED),
    ...(status ? { status } : {}),
  };
};

/** Finds decks by name, newest first; describes each deck or `{ gone: true }` when removed. */
export const deckHolders = (open: Open) =>
  Effect.gen(function* () {
    const { store, serial } = yield* SlidesLibrary;
    return {
      find: Effect.fn(function* ({ query, limit }) {
        const words = (query ?? "").trim().toLowerCase();
        const library = yield* store.get;
        const matches = newestFirst(library.decks).filter(
          (deck) => !words || deck.name.toLowerCase().includes(words),
        );
        return {
          items: matches
            .slice(0, limit)
            .map((deck) => ({ id: deck.id, title: described(deck, library.comments).title })),
          more: matches.length > limit,
        };
      }),
      describe: Effect.fn(function* ({ id }) {
        const library = yield* store.get;
        const deck = library.decks.find((each) => each.id === id);
        if (!deck) return { gone: true as const };
        let slideCount = deck.slideCount;
        if (slideCount === undefined) {
          const live = yield* serial(liveOf(open, deck));
          slideCount = presentationInfo(live.store.package).slides.length;
        }
        return described(deck, library.comments, slideCount);
      }),
    } satisfies Handlers<typeof DeckGluon, SlidesLibrary>;
  });

const descriptions = (library: Readonly<Library>): ReadonlyMap<string, string> =>
  new Map(
    library.decks.map((deck) => [deck.id, JSON.stringify(described(deck, library.comments))]),
  );

/** Tells Matter whenever any deck appears, goes, or changes what `describe` says of it. */
export const announceGluonChanges = Effect.gen(function* () {
  const { store } = yield* SlidesLibrary;
  const first = descriptions(yield* store.get);
  yield* store.changes.pipe(
    Stream.mapAccum(
      () => first,
      (before, library) => {
        const now = descriptions(library);
        const ids = new Set([...before.keys(), ...now.keys()]);
        return [now, [...ids].filter((id) => before.get(id) !== now.get(id))] as const;
      },
    ),
    Stream.runForEach((id) => Gluons.changed(HELD_DECK, id)),
    Effect.forkScoped,
  );
});
