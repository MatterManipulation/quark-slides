// Hand to agent: the person hands a deck with open comments to the agent that made its latest
// agent version (or Matter's own agent), carrying the deck's gluon, open comments, selection,
// and attached gluons. Ends when an agent saves a version (or replies with unchanged: true),
// telling the person once.
import { AGENT_MESSAGE_MAX, type CallAgent, type GluonRef, gluonKey } from "@matter/sdk";
import { Agents, Palette, Person } from "@matter/sdk/backend";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { views } from "../ui/views.js";
import { find, keepVersion, liveOf, type Open } from "./decks.js";
import { AgentChanged, AgentGone, DeckNotFound, NoOpenComments, SlideNotFound } from "./errors.js";
import { HELD_DECK } from "./gluon.js";
import { SlidesLibrary, type Store } from "./library.js";

type DeckDraft = Parameters<Parameters<Store["change"]>[0]>[0]["decks"][number];

import {
  type AgentRecord,
  agentName,
  type CommentRecord,
  type DeckRecord,
  type Selection,
} from "./model.js";
import { announce } from "./notify.js";
import { slideById } from "./reads.js";

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

const fitCodePoints = (text: string, max: number) => {
  const points = Array.from(text);
  return points.length <= max ? text : `${points.slice(0, max - 1).join("")}…`;
};

const changeDeck = Effect.fn(function* (id: string, mutate: (deck: DeckDraft) => void) {
  const { store } = yield* SlidesLibrary;
  let found = false;
  yield* store.change((draft) => {
    const kept = draft.decks.find((each) => each.id === id);
    if (kept) {
      mutate(kept);
      found = true;
    }
  });
  if (!found) return yield* new DeckNotFound({ deck: id });
});

/** Resolves whom the person chose while verifying the deck's agent hasn't drifted or gone. */
const chosen = Effect.fn(function* (
  deck: Readonly<DeckRecord>,
  choice: { readonly seen: string | null; readonly to: "agent" | "matter" },
) {
  const agent = deck.agent;
  if ((agent?.id ?? null) !== choice.seen) return yield* new AgentChanged();
  if (choice.to === "matter") return undefined;
  if (!agent) return yield* new AgentChanged();
  const unsaved = yield* Ref.get((yield* SlidesLibrary).goneUnsaved);
  if (agent.gone || unsaved.has(agent.id)) return yield* new AgentGone({ agent: agentName(agent) });
  return agent;
});

/** Tells `to` in its own conversation, Matter's agent without one; an outside agent waits. */
const tell = (to: Readonly<AgentRecord> | undefined, text: string) => {
  if (!to || to.kind === "matter") return Agents.tell("matter", text);
  if (to.kind === "outside") return Effect.void;
  const agent: CallAgent = { ...to, access: "asks" };
  return Agents.tell(agent, text).pipe(
    Effect.catchIf(
      (refused) => refused.code === "AGENT_GONE",
      () => Effect.fail(new AgentGone({ agent: agentName(to) })),
    ),
  );
};

/** Collects deduplicated gluons attached to a hand-off and the deck's open comments. */
const collectGluons = (
  deck: Readonly<DeckRecord>,
  openComments: readonly Readonly<CommentRecord>[],
): GluonRef[] => {
  const out: GluonRef[] = [];
  const seen = new Set<string>();
  const add = (list: readonly GluonRef[] | undefined) => {
    for (const gluon of list ?? []) {
      const key = gluonKey(gluon);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(gluon);
      }
    }
  };
  add(deck.handoff?.gluons);
  for (const comment of openComments) add(comment.gluons);
  return out;
};

/** The message Matter tells the receiving agent, bounded to `AGENT_MESSAGE_MAX` (1,000 chars).
 * Line 1 is shown to the person; the rest carries the deck's gluon, selection, attached gluons
 * and instructions for picking up and finishing the round. */
export function handOffMessage(
  deck: Readonly<DeckRecord>,
  comments: readonly Readonly<CommentRecord>[],
  selectedNumber?: number,
): string {
  const open = comments.filter((comment) => comment.deck === deck.id && comment.status === "open");
  const title = fitCodePoints(deck.name.replace(/\s|\p{Cc}/gu, " ").trim() || "Untitled deck", 160);
  const lines = [
    `${title} was handed over for revision: ${open.length} open comment${open.length === 1 ? "" : "s"}.`,
    `Deck gluon: {quark: "slides", kind: "${HELD_DECK}", id: "${deck.id}"}.`,
  ];
  const selected = deck.handoff?.selected;
  if (selected) {
    const slidePart = selectedNumber
      ? `slide ${selected.slide} (slide ${selectedNumber})`
      : `slide ${selected.slide}`;
    const thingPart = selected.thing ? `, thing ${selected.thing}` : "";
    lines.push(`Selected: ${slidePart}${thingPart}.`);
  }
  const attached = collectGluons(deck, open);
  if (attached.length) {
    const pointers = attached
      .slice(0, 6)
      .map((gluon) => `{quark: "${gluon.quark.id}", kind: "${gluon.kind}", id: "${gluon.id}"}`)
      .join(", ");
    const more = attached.length > 6 ? ` (+${attached.length - 6} more)` : "";
    lines.push(`Attached items: ${pointers}${more}.`);
  }
  if (deck.handoff?.note) {
    lines.push(`Note: ${fitCodePoints(deck.handoff.note.replace(/\s+/g, " ").trim(), 160)}`);
  }
  lines.push(
    `Read them with matter_slides_comments({deck: "${deck.id}"}). It is yours until matter_slides_save_version hands it back (with replies, or unchanged: true and a note).`,
  );
  return fitCodePoints(lines.join("\n"), AGENT_MESSAGE_MAX);
}

/** Hands `ref` over for revision: waits for at least one open comment, keeps a hand-off version,
 * saves the hand-off state, and tells the chosen agent. Rolls back on tell failure. */
export const handOff = Effect.fn(function* (
  open: Open,
  ref: string,
  input: {
    readonly seen: string | null;
    readonly to: "agent" | "matter";
    readonly selected?: Selection;
    readonly gluons?: readonly GluonRef[];
    readonly note?: string;
  },
) {
  const library = yield* SlidesLibrary;
  const at = yield* nowIso;
  const { deckId, agent, selectedNumber } = yield* library.serial(
    Effect.gen(function* () {
      const deck = yield* find(ref);
      const allComments = (yield* library.store.get).comments;
      const hasOpen = allComments.some(
        (comment) => comment.deck === deck.id && comment.status === "open",
      );
      if (!hasOpen) return yield* new NoOpenComments();
      const agent = yield* chosen(deck, { seen: input.seen, to: input.to });
      let selectedNumber: number | undefined;
      if (input.selected) {
        const live = yield* liveOf(open, deck);
        const slide = slideById(live.host, input.selected.slide);
        if (!slide) return yield* new SlideNotFound({ slide: input.selected.slide });
        selectedNumber = slide.number;
      }
      yield* keepVersion(deck, { reason: "hand-off", by: "person", reuse: true });
      yield* changeDeck(deck.id, (kept) => {
        kept.handoff = {
          at,
          ...(agent ? { to: { ...agent } } : {}),
          ...(input.selected ? { selected: { ...input.selected } } : {}),
          ...(input.gluons?.length
            ? {
                gluons: input.gluons.map((gluon) => ({
                  ...gluon,
                  quark: { ...gluon.quark },
                })),
              }
            : {}),
          ...(input.note ? { note: input.note } : {}),
        };
      });
      return { deckId: deck.id, agent, selectedNumber };
    }),
  );

  const deck = yield* find(deckId);
  const comments = (yield* library.store.get).comments;
  yield* tell(agent, handOffMessage(deck, comments, selectedNumber)).pipe(
    Effect.tapError((refused) =>
      Effect.andThen(
        agent && refused.code === "AGENT_GONE" ? goneHeard(agent.id) : Effect.void,
        changeDeck(deckId, (kept) => {
          if (kept.handoff?.at === at) delete kept.handoff;
        }).pipe(Effect.catchTag("DECK_NOT_FOUND", () => Effect.void)),
      ),
    ),
  );
});

/** Marks agents `ids` gone wherever stored on any deck. */
const markGone = Effect.fn(function* (ids: ReadonlySet<string>) {
  const { store } = yield* SlidesLibrary;
  const marked = (agent: Readonly<AgentRecord> | undefined) =>
    agent !== undefined && ids.has(agent.id);
  const { decks } = yield* store.get;
  const touched = decks.some(
    (each) => marked(each.agent) || marked(each.handoff?.to) || marked(each.handoff?.picker),
  );
  if (!touched) return;
  yield* store.change((draft) => {
    for (const kept of draft.decks) {
      if (kept.agent && marked(kept.agent)) kept.agent = { ...kept.agent, gone: true };
      const handoff = kept.handoff;
      if (!handoff) continue;
      kept.handoff = {
        ...handoff,
        ...(handoff.to && marked(handoff.to) ? { to: { ...handoff.to, gone: true } } : {}),
        ...(handoff.picker && marked(handoff.picker)
          ? { picker: { ...handoff.picker, gone: true } }
          : {}),
      };
    }
  });
});

const saveGone = Effect.gen(function* () {
  const library = yield* SlidesLibrary;
  const ids = yield* Ref.get(library.goneUnsaved);
  if (ids.size === 0) return;
  const saved = yield* markGone(ids).pipe(
    Effect.as(true),
    Effect.catch((failed) =>
      Effect.logWarning("Agents gone for good couldn't be saved as gone").pipe(
        Effect.annotateLogs({ code: failed.code }),
        Effect.andThen(
          Person.notify({
            title: "Slides couldn't save that an agent is gone",
            body: "Its decks still name it. Slides saves it once it can write again.",
            key: "agents-gone",
          }).pipe(
            Effect.catch((refused) =>
              Effect.logWarning("That notification was refused").pipe(
                Effect.annotateLogs({ code: refused.code }),
              ),
            ),
          ),
        ),
        Effect.as(false),
      ),
    ),
  );
  if (saved)
    yield* Ref.update(library.goneUnsaved, (now) => new Set([...now].filter((id) => !ids.has(id))));
});

const goneHeard = (id: string) =>
  SlidesLibrary.use(({ goneUnsaved }) =>
    Effect.andThen(
      Ref.update(goneUnsaved, (now) => new Set([...now, id])),
      saveGone,
    ),
  );

/** Follows Matter's agent lifecycle stream so gone agents are marked on their decks. */
export const hearGone = Effect.gen(function* () {
  const library = yield* SlidesLibrary;
  yield* (yield* Agents).changes.pipe(
    Stream.runForEach((change) => ("gone" in change ? goneHeard(change.agent) : Effect.void)),
    Effect.forkScoped,
  );
  yield* library.store.changes.pipe(
    Stream.runForEach(() => saveGone),
    Effect.forkScoped,
  );
});

/** The person (or an agent) takes the deck back before an agent finishes. Answers whether a
 * hand-off was active and cleared. */
export const takeBack = Effect.fn(function* (ref: string) {
  const { serial } = yield* SlidesLibrary;
  return yield* serial(
    Effect.gen(function* () {
      const deck = yield* find(ref);
      return yield* clearHandoff(deck.id);
    }),
  );
});

/** Records that an agent read the deck's comments/feedback, picking up an active hand-off. */
export const pickUp = Effect.fn(function* (
  id: string,
  by: { readonly name: string; readonly agent?: AgentRecord },
) {
  const { serial } = yield* SlidesLibrary;
  const at = yield* nowIso;
  yield* serial(
    changeDeck(id, (kept) => {
      if (kept.lastPickup) kept.priorPickup = kept.lastPickup;
      else delete kept.priorPickup;
      kept.lastPickup = at;
      if (kept.handoff && !kept.handoff.pickedUp)
        kept.handoff = {
          ...kept.handoff,
          pickedUp: at,
          ...(by.agent ? { picker: { ...by.agent } } : { pickedUpBy: by.name }),
        };
    }).pipe(Effect.catchTag("DECK_NOT_FOUND", () => Effect.void)),
  );
});

/** Clears an active hand-off on `id` inside the lane and answers whether one was active. */
export const clearHandoff = Effect.fn(function* (id: string) {
  const { store } = yield* SlidesLibrary;
  let wasHandedOff = false;
  yield* store.change((draft) => {
    const kept = draft.decks.find((each) => each.id === id);
    if (kept?.handoff) {
      wasHandedOff = true;
      delete kept.handoff;
    }
  });
  return wasHandedOff;
});

/** Tells the person ONCE when an agent finishes a hand-off, naming the deck and what changed. */
export const notifyHandoffDone = (
  deck: Readonly<DeckRecord>,
  done: {
    readonly version: number;
    readonly changedSlides: readonly string[];
    readonly byName: string;
    readonly note: string;
    readonly unchanged: boolean;
  },
) => {
  const count = done.changedSlides.length;
  const changes =
    count === 0 ? done.note : `${count} slide${count === 1 ? "" : "s"} changed — ${done.note}`;
  return announce({
    about: deck.name,
    title: (name) =>
      done.unchanged ? `${done.byName} replied about ${name}` : `${name} v${done.version} is ready`,
    body: done.unchanged ? done.note : changes,
    key: `handoff-${deck.id}`,
    place: Palette.open(views.deck, { id: deck.id }),
  });
};

/** Tells the agent whom the person's next hand-over reaches. */
export function handOverNext(
  deck: Readonly<DeckRecord>,
  by: Readonly<AgentRecord> | undefined,
): string {
  const to = deck.agent;
  if (!to) return "When they hand it over, Matter tells its own agent.";
  if (to.gone)
    return `The agent that made its latest version, ${agentName(to)}, is gone: when they hand it over, Matter tells its own agent.`;
  if (to.id === by?.id)
    return to.kind === "outside"
      ? `Matter can't tell an agent outside it when they hand it over: read matter_slides_comments({deck: "${deck.id}"}) when they say they have.`
      : "When they hand it over, Matter tells you here.";
  return to.kind === "outside"
    ? `When they hand it over, it waits for ${agentName(to)}, which made its latest version, or goes to Matter's own agent.`
    : `When they hand it over, Matter tells ${agentName(to)}, the agent that made its latest version.`;
}
