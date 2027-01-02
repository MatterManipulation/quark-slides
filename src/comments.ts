// Comments: on a slide by its id, which a slide keeps when it moves, and on a thing of it by
// the thing's id or on a region of it, in the deck's latest version; with replies, open or
// resolved.
import { randomUUID } from "node:crypto";
import type { GluonRef } from "@matter/sdk";
import * as Effect from "effect/Effect";
import { keepVersion, liveOf, type Open } from "./decks.js";
import { CommentNotFound, SlideNotFound, ThingNotFound } from "./errors.js";
import { SlidesLibrary } from "./library.js";
import type { CommentRecord, DeckRecord, Region } from "./model.js";
import { slidePartOf, thingsOf } from "./person-edits.js";
import { slideById } from "./reads.js";

export const addComment = Effect.fn(function* (
  open: Open,
  deck: DeckRecord,
  on: {
    slide: string;
    thing?: string;
    region?: Region;
    body: string;
    gluons?: readonly GluonRef[];
  },
  by: string,
) {
  const { store, serial } = yield* SlidesLibrary;
  return yield* serial(
    Effect.gen(function* () {
      const live = yield* liveOf(open, deck);
      const slide = slideById(live.host, on.slide);
      if (!slide) return yield* new SlideNotFound({ slide: on.slide });
      if (on.thing !== undefined) {
        const pkg = live.store.package;
        const things = thingsOf(pkg, slidePartOf(pkg, slide.id) ?? "");
        if (!things.some(({ id }) => id === on.thing))
          return yield* new ThingNotFound({ thing: on.thing });
      }
      const version = yield* keepVersion(deck, { reason: "comment", by, reuse: true });
      const gluons = on.gluons?.length
        ? on.gluons.map((gluon) => ({ ...gluon, quark: { ...gluon.quark } }))
        : undefined;
      const comment: CommentRecord = {
        id: randomUUID(),
        deck: deck.id,
        version: version.n,
        slide: on.slide,
        ...(on.thing !== undefined ? { thing: on.thing } : {}),
        ...(on.region ? { region: on.region } : {}),
        body: on.body,
        by,
        at: new Date().toISOString(),
        status: "open",
        replies: [],
        ...(gluons ? { gluons } : {}),
      };
      yield* store.change((draft) => {
        draft.comments.push({
          ...comment,
          ...(comment.region ? { region: { ...comment.region } } : {}),
          ...(gluons
            ? { gluons: gluons.map((gluon) => ({ ...gluon, quark: { ...gluon.quark } })) }
            : {}),
          replies: [],
        });
      });
      return comment;
    }),
  );
});

/** A comment as it is now. */
export const commentOf = Effect.fn(function* (id: string) {
  const { store } = yield* SlidesLibrary;
  const found = (yield* store.get).comments.find((comment) => comment.id === id);
  return found ?? (yield* new CommentNotFound({ comment: id }));
});

export const reply = Effect.fn(function* (id: string, body: string, by: string) {
  const { store, serial } = yield* SlidesLibrary;
  return yield* serial(
    Effect.gen(function* () {
      yield* commentOf(id);
      yield* store.change((draft) => {
        draft.comments
          .find((comment) => comment.id === id)
          ?.replies.push({ by, body, at: new Date().toISOString() });
      });
      return yield* commentOf(id);
    }),
  );
});

export const setStatus = Effect.fn(function* (id: string, status: "open" | "resolved") {
  const { store, serial } = yield* SlidesLibrary;
  yield* serial(
    Effect.gen(function* () {
      yield* commentOf(id);
      yield* store.change((draft) => {
        const comment = draft.comments.find((each) => each.id === id);
        if (comment) comment.status = status;
      });
    }),
  );
});
