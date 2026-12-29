import { defineQuark, implement, State, Windows } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { presentationInfo } from "../engine/core/src/store/index.ts";
import { views } from "../ui/views.js";
import { addComment, reply, setStatus } from "./comments.js";
import {
  addDeck,
  blankDeck,
  deckPathOf,
  deleteDeck,
  feedOf,
  find,
  liveOf,
  makeOpen,
  nameOfFile,
  previewOf,
  readDeckFile,
  readDeckMedia,
  renameDeck,
} from "./decks.js";
import { exportTo } from "./export.js";
import { announceGluonChanges, DeckGluon, deckHolders } from "./gluon.js";
import { handOff, hearGone, takeBack } from "./handoff.js";
import { SlidesLibrary } from "./library.js";
import { makePages } from "./look.js";
import { UNTITLED } from "./model.js";
import { publishPalette } from "./palette.js";
import { commands, Decks, Pages, Tools } from "./service.js";
import { makeTools } from "./tools.js";
import { makeWindowActs } from "./window-acts.js";

export default defineQuark({
  services: [Decks, Pages, Tools, DeckGluon],
  commands,
  // The files `quark.json` carries, beside the backend's bundle.
  provide: SlidesLibrary.layer(new URL("./files/", import.meta.url)),
  start: Effect.gen(function* () {
    const { store, serial } = yield* SlidesLibrary;
    const open = yield* makeOpen;
    const pages = yield* makePages;
    const acts = yield* makeWindowActs(open);
    yield* announceGluonChanges;
    yield* hearGone;
    yield* publishPalette(open);
    return [
      implement(Decks, {
        state: store,
        deck: Effect.fn(function* ({ deck: ref }) {
          const deck = yield* find(ref);
          yield* serial(liveOf(open, deck));
          const feed = yield* feedOf(open, deck.id);
          const state = yield* State.memory(Decks.deck, yield* SubscriptionRef.get(feed));
          return {
            state,
            // A change sends only what differs, so an edit never sends the earlier ones again.
            work: Stream.runForEach(SubscriptionRef.changes(feed), (value) =>
              state.change((draft) => {
                // Within an epoch changes are only added; a new epoch starts the list again.
                const kept = draft.epoch === value.epoch ? draft.changes.length : 0;
                draft.changes.length = kept;
                for (const change of value.changes.slice(kept))
                  draft.changes.push({ ...change, ops: [...change.ops] });
                draft.epoch = value.epoch;
                draft.revision = value.revision;
                if (value.show) draft.show = value.show;
                else delete draft.show;
              }),
            ),
          };
        }),
        source: Effect.fn(function* ({ deck: ref }) {
          const deck = yield* find(ref);
          const live = yield* serial(liveOf(open, deck));
          return { epoch: live.epoch, path: live.source };
        }),
        ...acts,
        preview: ({ deck, slide }) => previewOf(open, deck, slide),
        media: ({ deck, name, offset }) => readDeckMedia(deck, name, offset),
        rename: ({ deck, name }) =>
          Effect.map(renameDeck(deck, name), ({ id, name: renamed }) => ({ id, name: renamed })),
        remove: ({ deck }) => deleteDeck(open, deck),
        comment: Effect.fn(function* ({ deck: ref, slide, thing, region, body, gluons }) {
          const deck = yield* find(ref);
          return yield* addComment(
            open,
            deck,
            {
              slide,
              ...(thing !== undefined ? { thing } : {}),
              ...(region ? { region } : {}),
              body,
              ...(gluons ? { gluons } : {}),
            },
            "person",
          );
        }),
        reply: ({ comment, body }) => reply(comment, body, "person"),
        setCommentStatus: ({ comment, status }) => setStatus(comment, status),
        newDeck: Effect.fn(function* () {
          // The same deck as the window's New deck: one slide to write on.
          const deck = yield* addDeck(yield* blankDeck, {
            name: UNTITLED,
            by: "person",
            reason: "created",
            empty: true,
            titled: true,
          });
          yield* Windows.open(views.deck, { id: deck.id });
          return { id: deck.id, name: deck.name };
        }),
        handOff: ({ deck, seen, to, selected, gluons, note }) =>
          handOff(open, deck, {
            seen,
            to,
            ...(selected ? { selected } : {}),
            ...(gluons ? { gluons } : {}),
            ...(note ? { note } : {}),
          }),
        takeBack: ({ deck }) => Effect.asVoid(takeBack(deck)),
        createDeck: Effect.fn(function* ({ name, template }) {
          const bytes = template ? yield* readDeckFile(template) : yield* blankDeck;
          const deck = yield* addDeck(bytes, {
            name,
            by: "person",
            reason: "created",
            empty: true,
            titled: true,
          });
          return { id: deck.id, name: deck.name };
        }),
        importFile: Effect.fn(function* ({ path, name }) {
          const bytes = yield* readDeckFile(path);
          const deck = yield* addDeck(bytes, {
            name: name ?? nameOfFile(path),
            by: "person",
            reason: "imported",
            empty: false,
          });
          const live = yield* serial(liveOf(open, deck));
          return {
            id: deck.id,
            name: deck.name,
            slides: presentationInfo(live.store.package).slides.length,
          };
        }),
        exportFile: Effect.fn(function* ({ deck: ref, path, replace }) {
          const deck = yield* find(ref);
          const { version } = yield* exportTo(
            deck,
            { path, ...(replace !== undefined ? { replace } : {}) },
            "person",
          );
          return { path, version };
        }),
        deckPath: ({ deck, version }) => deckPathOf(deck, version),
      }),
      implement(Pages, pages.handlers),
      implement(DeckGluon, yield* deckHolders(open)),
      makeTools(open, pages),
    ];
  }),
});
