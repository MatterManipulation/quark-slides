// The person's edits that haven't reached their deck's computer yet, kept for the life of the
// page rather than any window's: closing a deck or a window loses nothing unsent, and a deck
// opens again with what waits for it shown in place (`DeckReplica` applies it on what the
// backend holds). As Draw's outbox, it is kept by the computer's `on` (its installation of
// Slides for the page's life), then by deck, and sends one batch at a time per computer with
// that computer's lasting call (`useLastingCall`), which waits while the computer is away.
//
// Each batch carries a `changeId` it keeps across retries, and the deck's computer applies a
// `changeId` once (`Decks.edit`): an answer of `unknown` (it may have run) sends it again,
// once, without setting again what an agent changed meanwhile; unknown again, it is said, so
// a failure that repeats never goes in a loop. A batch that went out goes again as it was,
// never merged into another. A batch the deck refuses
// (`EDIT_UNKEPT`) is dropped and said; one that surely didn't run is kept and said, with Try
// saving again.
import type { Lasted } from "@matter/sdk/window";
import type { DeckLive, PersonEdit } from "../src/model.js";

/** A place in a deck's feed: a store of the backend's, and its revision. */
export type DeckAt = Pick<DeckLive, "epoch" | "revision">;

/** Hears a batch answered: `ok` false is one the deck refused; `at` is where the deck was. */
type Answered = (on: string, deck: string, batch: Batch, ok: boolean, at: Partial<DeckAt>) => void;

/** A computer's edit call, as `useLastingCall(Decks.edit)` gives it. */
export type Send = (input: {
  deck: string;
  changeId: string;
  edits: readonly PersonEdit[];
}) => Promise<Lasted<DeckAt, Problem & Partial<DeckAt> & { readonly code?: string }>>;

/** What the deck's lane says to the window. */
export interface Problem {
  readonly message: string;
  readonly guidance?: string | undefined;
}

export interface Batch {
  readonly id: number;
  readonly edits: readonly PersonEdit[];
  /** Given when it first goes out, and kept for every time it goes again. */
  readonly changeId?: string;
}

/** One deck's edits on their way, oldest first: the one out, then those waiting. */
export interface Lane {
  readonly out: Batch | undefined;
  readonly waiting: readonly Batch[];
  /** The last batch didn't send and waits for Try saving again. */
  readonly failed: Problem | undefined;
  /** A batch the deck refused, said once until the next edit. */
  readonly refused: Problem | undefined;
}

const EMPTY: Lane = { out: undefined, waiting: [], failed: undefined, refused: undefined };
/** The most edits waiting batches merge into. One gesture's go whole, however many. */
const BATCH_MOST = 500;

interface Computer {
  readonly lanes: Map<string, Lane>;
  send: Send | undefined;
  /** The deck whose batch is out, if one is. */
  sending: string | undefined;
  /** That batch was answered `unknown` once and went again. */
  again: boolean;
}

const computers = new Map<string, Computer>();
const listeners = new Set<() => void>();
const answers = new Set<Answered>();
let nextBatch = 1;

const computerOf = (on: string): Computer => {
  const found = computers.get(on);
  if (found) return found;
  const made: Computer = { lanes: new Map(), send: undefined, sending: undefined, again: false };
  computers.set(on, made);
  return made;
};

const laneOf = (on: string, deck: string): Lane => computers.get(on)?.lanes.get(deck) ?? EMPTY;

const notify = () => {
  for (const listener of listeners) listener();
};

const set = (on: string, deck: string, lane: Lane) => {
  const { lanes } = computerOf(on);
  const idle = !lane.out && lane.waiting.length === 0 && !lane.failed && !lane.refused;
  if (idle) lanes.delete(deck);
  else lanes.set(deck, lane);
  notify();
};

/** Edits of one thing's part in a row, with no Undo between, are one: the last. */
const coalesced = (edits: readonly PersonEdit[]): PersonEdit[] => {
  const out: PersonEdit[] = [];
  for (const edit of edits) {
    const last = out.at(-1);
    if (
      last?.kind === "thing" &&
      edit.kind === "thing" &&
      last.expect === undefined &&
      edit.expect === undefined &&
      last.at === undefined &&
      last.slide === edit.slide &&
      last.thing === edit.thing &&
      last.aspect === edit.aspect
    )
      out[out.length - 1] = edit;
    else if (
      last?.kind === "notes" &&
      edit.kind === "notes" &&
      last.expect === undefined &&
      edit.expect === undefined &&
      last.slide === edit.slide
    )
      out[out.length - 1] = edit;
    else out.push(edit);
  }
  return out;
};

/** The batches from the oldest that never went out, as one with a new `changeId`. */
const merged = (fresh: readonly Batch[]) => {
  const taken: PersonEdit[] = [];
  let count = 0;
  while (count < fresh.length) {
    const next = fresh[count];
    if (!next || next.changeId) break;
    if (taken.length > 0 && taken.length + next.edits.length > BATCH_MOST) break;
    taken.push(...next.edits);
    count += 1;
  }
  const batch: Batch = { id: nextBatch++, edits: coalesced(taken), changeId: crypto.randomUUID() };
  return { batch, count };
};

/** Sends the computer's next batch, unless one is out: what waits for one deck, as one. */
function pump(on: string) {
  const computer = computers.get(on);
  if (!computer || computer.sending !== undefined || !computer.send) return;
  for (const [deck, lane] of computer.lanes) {
    if (lane.out || lane.failed || lane.waiting.length === 0) continue;
    const [first] = lane.waiting;
    const { batch, count } = first?.changeId ? { batch: first, count: 1 } : merged(lane.waiting);
    computer.sending = deck;
    set(on, deck, { ...lane, out: batch, waiting: lane.waiting.slice(count) });
    send(on, deck, batch);
    return;
  }
}

function send(on: string, deck: string, batch: Batch) {
  const computer = computerOf(on);
  const call = computer.send;
  if (!call) return;
  if (!batch.changeId) return;
  void call({ deck, changeId: batch.changeId, edits: batch.edits }).then((ran) =>
    answer(on, deck, batch, ran),
  );
}

function answer(on: string, deck: string, batch: Batch, ran: Awaited<ReturnType<Send>>) {
  const computer = computerOf(on);
  const lane = laneOf(on, deck);
  if (lane.out?.id !== batch.id) return;
  if (ran.outcome === "unknown" && !computer.again) {
    // It may have run: sending it again is safe.
    computer.again = true;
    send(on, deck, batch);
    return;
  }
  computer.again = false;
  computer.sending = undefined;
  if (ran.outcome === "answered") {
    const refused = ran.ok
      ? undefined
      : { message: ran.problem.message, guidance: ran.problem.guidance };
    set(on, deck, { ...lane, out: undefined, refused: refused ?? lane.refused });
    for (const heard of answers) heard(on, deck, batch, ran.ok, ran.ok ? ran.value : ran.problem);
  } else {
    // It surely didn't run, or it is unknown again: it waits, said, for Try saving again.
    set(on, deck, {
      ...lane,
      out: undefined,
      waiting: [batch, ...lane.waiting],
      failed: { message: ran.problem.message, guidance: ran.problem.guidance },
    });
  }
  pump(on);
}

export const outbox = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  answered(listener: Answered) {
    answers.add(listener);
    return () => {
      answers.delete(listener);
    };
  },
  lane: laneOf,
  /** Every edit on its way to the deck, oldest first. */
  pending(on: string, deck: string): PersonEdit[] {
    const lane = laneOf(on, deck);
    return [...(lane.out?.edits ?? []), ...lane.waiting.flatMap((batch) => batch.edits)];
  },
  /** The person's edits of a deck, sent with the computer's call. */
  put(on: string, deck: string, edits: readonly PersonEdit[], call: Send) {
    if (edits.length === 0) return;
    const computer = computerOf(on);
    computer.send = call;
    const lane = laneOf(on, deck);
    set(on, deck, {
      ...lane,
      refused: undefined,
      waiting: [...lane.waiting, { id: nextBatch++, edits }],
    });
    pump(on);
  },
  /** The person asks to send what failed again. */
  retry(on: string, deck: string) {
    const lane = laneOf(on, deck);
    set(on, deck, { ...lane, failed: undefined });
    pump(on);
  },
  /** The refusal was read. */
  dismiss(on: string, deck: string) {
    set(on, deck, { ...laneOf(on, deck), refused: undefined });
  },
  /** A fresh page: tests start each from it. */
  reset() {
    computers.clear();
    nextBatch = 1;
    notify();
  },
};
