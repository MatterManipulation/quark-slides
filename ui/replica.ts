// A deck in the window: a copy that follows the backend, and the person's own Undo.
//
// Two stores. `confirmed` is the backend's deck as committed: opened from the bytes the
// backend's store opened (`Decks.source`) and replayed with its commits, node ids and all
// (`follow`). The editor's own store is what the person sees: `confirmed` with the person's
// edits that are on their way (the outbox's) applied again on it. The person edits the
// editor's store directly, as they type and drag; each commit is read as edits of things by
// the file's ids (`editsOf`) and put in the outbox. When a commit of the backend arrives,
// the parts it touched, and every part the person changed since, are taken again from
// `confirmed` with what is on its way applied (`rebase`), as a difference in place: a thing
// whose part comes out the same keeps its nodes, so the open text keeps its caret and a
// selection stays.
//
// Undo and Redo are the person's own, through the editor's hook for a collaboration session
// (`EditorCollaborationSession.undo`): each gesture keeps each thing's part before and after;
// Undo puts the "before" back where the thing is still as the gesture left it, and is refused
// where someone else changed it since. An agent's change is never in it.

import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import type {
  CollaborationDocumentPort,
  CollaborationLocalTransaction,
  CollaborationParticipant,
  CollaborationStatus,
  CollaborationStatusSnapshot,
  EditorCollaborationSession,
} from "../engine/core/src/editor/modules.ts";
import {
  diffPackages,
  type NodeSpec,
  type PackagePart,
  type PptxDocumentStore,
  type PptxOp,
  type PptxPackage,
  presentationInfo,
} from "../engine/core/src/store/index.ts";
import type { Change, PersonEdit } from "../src/model.js";
import {
  editsOf,
  partNow,
  picturesOf,
  sameSpec,
  slideMark,
  slidePartOf,
  specKey,
  type ThingEdit,
  thingOps,
  thingsOf,
} from "../src/person-edits.js";
import type { DeckAt } from "./outbox.js";

/** What is on its way to the backend, and where it goes. */
export interface Outlet {
  /** Every edit of the person's on its way, oldest first. */
  pending(): readonly PersonEdit[];
  /** Puts the person's edits on their way. */
  put(edits: readonly PersonEdit[]): void;
}

/** One thing's part a gesture changed: before the gesture, and as it left it. */
interface Touched {
  readonly key: string;
  readonly slide: string;
  readonly thing: string;
  readonly aspect: ThingEdit["aspect"];
  readonly before: NodeSpec | null;
  /** Where a thing a gesture removed stood, or one it made went, to put it there again: among
   * the slide's things or those of the group `in`. */
  readonly at: number | undefined;
  readonly in: string | undefined;
  readonly beforeMedia: ThingEdit["media"];
  after: NodeSpec | null;
  afterMedia: ThingEdit["media"];
}

/** One step of the person's Undo. */
type Gesture =
  | { readonly kind: "things"; readonly touched: Map<string, Touched> }
  | {
      readonly kind: "edits";
      /** What the gesture did, and what puts it back. */
      readonly forward: readonly PersonEdit[];
      readonly back: readonly PersonEdit[];
    };

const keyOf = (edit: Pick<ThingEdit, "slide" | "thing" | "aspect">) =>
  `${edit.slide} ${edit.thing} ${edit.aspect}`;

const READY: CollaborationStatusSnapshot = Object.freeze({
  status: "ready",
  reason: undefined,
  lastFailure: undefined,
});

/** Words for what Undo couldn't do, said once in the window. */
export const UNDO_REFUSED = "Someone else changed that since, so Undo leaves it.";

export class DeckReplica implements EditorCollaborationSession {
  readonly documentId: string;
  readonly sessionId: string;
  readonly identity = { actorId: "person", name: "You", role: "human" as const };
  readonly attached_: { port: CollaborationDocumentPort | null } = { port: null };
  confirmed: PptxDocumentStore;
  #epoch: string;
  #revision: number;
  /** The furthest the backend answered an edit of the person's at. */
  #accepted: DeckAt = { epoch: "", revision: 0 };
  #outlet: Outlet;
  #undo: Gesture[] = [];
  #redo: Gesture[] = [];
  /** Parts the person changed since they were last taken from `confirmed`, or that were taken
   * with an edit on its way applied. */
  #dirty = new Set<string>();
  #listeners = new Set<() => void>();
  /** While the replica itself writes the editor's store. */
  #writing = 0;
  #said: string | undefined;
  /** Runs before the editor's store is taken again: the editor opens what it hasn't yet. */
  beforeRebase: (() => void) | undefined;

  constructor(input: {
    deck: string;
    epoch: string;
    revision: number;
    base: PptxPackage;
    outlet: Outlet;
    sessionId: string;
  }) {
    this.documentId = input.deck;
    this.sessionId = input.sessionId;
    this.confirmed = openStore(input.base);
    this.#epoch = input.epoch;
    this.#revision = input.revision;
    this.#outlet = input.outlet;
  }

  get epoch() {
    return this.#epoch;
  }
  get revision() {
    return this.#revision;
  }
  /** The backend answered an edit of the person's, at `at`. */
  accept({ epoch = "", revision = 0 }: Partial<DeckAt>) {
    if (reaches({ epoch, revision }, this.#accepted)) this.#accepted = { epoch, revision };
  }
  /** Whether the deck at `at` has every edit the backend answered, which its feed can bring
   * after the answer. Until `confirmed` does, a part taken from it loses the person's words. */
  caughtUp(at: DeckAt = this) {
    return reaches(at, this.#accepted);
  }
  /** Whether the editor may have other than `confirmed` with no edit on its way to say why. */
  get astray() {
    return this.#dirty.size > 0 && this.#outlet.pending().length === 0;
  }
  /** What Undo or Redo last couldn't do, until the next step or the person puts it away. */
  get said() {
    return this.#said;
  }
  /** Puts away what Undo said. */
  hush() {
    if (this.#said === undefined) return;
    this.#said = undefined;
    this.#notify();
  }

  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
  #notify() {
    for (const listener of this.#listeners) listener();
  }

  // ---- The session the editor attaches -------------------------------------------------------

  status(): CollaborationStatus {
    return "ready";
  }
  statusSnapshot() {
    return READY;
  }
  subscribeStatus() {
    return () => {};
  }
  get attached() {
    return this.attached_.port !== null;
  }
  participants(): readonly CollaborationParticipant[] {
    return [{ ...this.identity, isLocal: true }];
  }
  subscribeParticipants() {
    return () => {};
  }
  attach(port: CollaborationDocumentPort) {
    this.attached_.port = port;
    const off = port.subscribeLocal((tx) => this.#local(tx));
    // What waits in the outbox from before shows at once.
    this.rebase(this.#outlet.pending().flatMap(partsOfEdit(this.confirmed.package)));
    return () => {
      off();
      this.attached_.port = null;
    };
  }
  destroy() {
    this.#listeners.clear();
  }
  canUndo() {
    return this.#undo.length > 0;
  }
  canRedo() {
    return this.#redo.length > 0;
  }
  undo() {
    return this.#step(this.#undo, this.#redo, true);
  }
  redo() {
    return this.#step(this.#redo, this.#undo, false);
  }

  // ---- The person's edits ----------------------------------------------------------------------

  /** A commit of the person's in the editor: its edits of things go out, and are one step of
   * Undo, or the next frame of the step being made (typing a word, a drag). */
  #local(tx: CollaborationLocalTransaction) {
    if (this.#writing > 0 || tx.origin !== "user") return;
    for (const part of tx.parts) this.#dirty.add(part);
    const edits = editsOf(tx.before, tx.after, tx.parts);
    if (edits.length === 0) return;
    this.#outlet.put(edits);
    const last = this.#undo.at(-1);
    const gesture =
      tx.merged && last?.kind === "things" ? last : { kind: "things" as const, touched: new Map() };
    for (const edit of edits) {
      const key = keyOf(edit);
      const had = gesture.touched.get(key);
      if (had) {
        had.after = edit.to;
        had.afterMedia = edit.media;
        continue;
      }
      const part = slidePartOf(tx.before, edit.slide);
      const stood = part
        ? thingsOf(tx.before, part).find((each) => each.id === edit.thing)
        : undefined;
      const before = partNow(tx.before, edit) ?? null;
      gesture.touched.set(key, {
        key,
        slide: edit.slide,
        thing: edit.thing,
        aspect: edit.aspect,
        before,
        at: stood ? stood.index : edit.at,
        in: stood ? stood.group : edit.in,
        beforeMedia: before ? picturesOf(tx.before, edit.slide, before) : undefined,
        after: edit.to,
        afterMedia: edit.media,
      });
    }
    if (gesture !== last) this.#push(gesture);
    this.#said = undefined;
    this.#notify();
  }

  /** The person's edits made outside the editor (notes, the slide list), with what puts them
   * back, as one step of Undo. Each side carries in `expect` what the deck is before it. */
  act(forward: readonly PersonEdit[], back: readonly PersonEdit[]) {
    if (forward.length === 0) return;
    this.#outlet.put(forward);
    this.#push({ kind: "edits", forward, back });
    this.#said = undefined;
    this.#notify();
  }

  #push(gesture: Gesture) {
    this.#undo.push(gesture);
    this.#redo = [];
  }

  /** Undo (`back`) or Redo the last step of `from`, onto `to`: refused, and kept, where the
   * deck isn't as the step left it. */
  #step(from: Gesture[], to: Gesture[], back: boolean): boolean {
    const gesture = from.at(-1);
    if (!gesture) return false;
    const now = this.shown;
    let edits: PersonEdit[];
    if (gesture.kind === "things") {
      const touched = [...gesture.touched.values()];
      const still = touched.every((each) => {
        const part = slidePartOf(now, each.slide);
        const expected = back ? each.after : each.before;
        const expectedMedia = back ? each.afterMedia : each.beforeMedia;
        return part
          ? sameSpec(now, part, partNow(now, each), expected, expectedMedia)
          : specKey(partNow(now, each)) === specKey(expected);
      });
      if (!still) return this.#refuse();
      edits = touched.map((each) => thingStep(each, back));
    } else {
      if (!editsHold(this.confirmed.package, back ? gesture.back : gesture.forward))
        return this.#refuse();
      edits = [...(back ? gesture.back : gesture.forward)];
    }
    // A step the deck can't take is refused before it moves: its slide or group is gone. While
    // a slide is on its way back or being made, the backend tells.
    const things = edits.filter((edit): edit is ThingEdit => edit.kind === "thing");
    const coming = this.#outlet
      .pending()
      .some(({ kind }) => kind === "restore" || kind === "add" || kind === "duplicate");
    if (!coming && "unkept" in thingOps(now, things)) return this.#refuse();
    from.pop();
    to.push(gesture);
    this.#said = undefined;
    if (things.length) this.#write(things);
    this.#outlet.put(edits);
    this.#notify();
    return true;
  }

  #refuse() {
    this.#said = UNDO_REFUSED;
    this.#notify();
    return false;
  }

  /** The deck as the person sees it, with their edits on their way: the editor's store, or
   * `confirmed` before one is attached. */
  get shown(): PptxPackage {
    return this.attached_.port?.package() ?? this.confirmed.package;
  }

  /** Applies thing edits to the editor's store, outside its history and the outbox. */
  #write(edits: readonly ThingEdit[]) {
    const port = this.attached_.port;
    if (!port) return;
    const made = thingOps(port.package(), edits);
    if ("unkept" in made) return;
    for (const op of made.ops) this.#dirty.add(op.part);
    this.#apply(port, made.ops);
  }

  #apply(port: CollaborationDocumentPort, ops: readonly PptxOp[]): boolean {
    if (ops.length === 0) return true;
    this.#writing += 1;
    try {
      return port.applyRemote(ops, "follow").ok;
    } finally {
      this.#writing -= 1;
    }
  }

  // ---- Following the backend -------------------------------------------------------------------

  /** The backend's commits since the last one taken, in order; the editor's store takes the
   * parts they touched again. Another epoch (the backend's store opened again) is followed from
   * the package it opened, `base`: every part is taken again, and Undo stays, as it names the
   * file's ids. False when they don't follow on (another epoch without its `base`, a gap, a
   * refusal): the deck opens again from its source. */
  follow(epoch: string, revision: number, changes: readonly Change[], base?: PptxPackage): boolean {
    const parts = new Set<string>();
    if (base) {
      for (const pkg of [base, this.shown]) for (const part of pkg.parts.keys()) parts.add(part);
      this.confirmed = openStore(base);
      this.#epoch = epoch;
      this.#revision = 0;
    }
    if (epoch !== this.#epoch) return false;
    if (revision <= this.#revision && !base) return true;
    const fresh = changes.filter((change) => change.revision > this.#revision);
    if (revision > this.#revision && fresh[0]?.revision !== this.#revision + 1) return false;
    for (const change of fresh) {
      const done = this.confirmed.transact(change.ops, { origin: "remote" });
      if (!done.ok) return false;
      this.#revision = change.revision;
      for (const op of change.ops) parts.add(op.part);
    }
    // Before the editor is attached, its store is the bytes it opens: these parts are taken
    // again once it is.
    if (!this.attached_.port) for (const part of parts) this.#dirty.add(part);
    else if (!this.rebase([...parts]) && base) return false;
    this.#notify();
    return true;
  }

  /** Takes `parts`, and every part the person changed since, again from `confirmed` with the
   * edits on their way applied, in the editor's store. False when it can't take them. */
  rebase(parts: readonly string[]): boolean {
    const port = this.attached_.port;
    if (!port) return false;
    this.beforeRebase?.();
    const pending = this.#outlet
      .pending()
      .filter((edit): edit is ThingEdit => edit.kind === "thing");
    const wanted = new Set([...parts, ...this.#dirty]);
    this.#dirty.clear();
    const scratch = openStoreOver(this.confirmed.package);
    // Each edit on its way applies on its own: one that can't keep any more is left out.
    for (const edit of pending) {
      const made = thingOps(scratch.package, [edit]);
      if ("unkept" in made) continue;
      if (made.ops.length && scratch.transact(made.ops, { origin: "remote" }).ok)
        for (const op of made.ops) this.#dirty.add(op.part);
    }
    for (const part of this.#dirty) wanted.add(part);
    const shown = port.package();
    const target = mixed(shown, scratch.package, wanted);
    const diff = diffPackages(shown, target);
    return diff.ok && this.#apply(port, diff.ops);
  }

  /** The slide ids in order, as the backend holds them. */
  slideOrder(): string[] {
    return presentationInfo(this.confirmed.package).slides.map((slide) => slide.sldId);
  }
}

/** Whether a deck at `at` is as far as `to`: epochs sort in the order their stores opened. */
const reaches = (at: DeckAt, to: DeckAt) =>
  at.epoch > to.epoch || (at.epoch === to.epoch && at.revision >= to.revision);

/** A store over a package to try edits on, which nothing else sees. */
const openStoreOver = (pkg: PptxPackage) => openStore(pkg);

/** `shown` with `parts` as `from` has them: present, or gone. */
const mixed = (shown: PptxPackage, from: PptxPackage, parts: ReadonlySet<string>): PptxPackage => {
  const out = new Map<string, PackagePart>(shown.parts);
  for (const part of parts) {
    const there = from.parts.get(part);
    if (there) out.set(part, there);
    else out.delete(part);
  }
  return { parts: out };
};

/** The parts an edit on its way touches, to show it when a deck opens. */
const partsOfEdit = (pkg: PptxPackage) => (edit: PersonEdit) => {
  const part = edit.kind === "thing" ? slidePartOf(pkg, edit.slide) : undefined;
  return part ? [part] : [];
};

/** The edit that takes a thing's part back (Undo) or forward (Redo), checked against what
 * the gesture left. */
const thingStep = (each: Touched, back: boolean): ThingEdit => {
  const to = back ? each.before : each.after;
  const media = back ? each.beforeMedia : each.afterMedia;
  const expect = back ? each.after : each.before;
  const expectMedia = back ? each.afterMedia : each.beforeMedia;
  return {
    kind: "thing",
    slide: each.slide,
    thing: each.thing,
    aspect: each.aspect,
    to,
    expect,
    ...(each.aspect === "whole" && to && each.at !== undefined ? { at: each.at } : {}),
    ...(each.aspect === "whole" && to && each.in !== undefined ? { in: each.in } : {}),
    ...(media && to ? { media } : {}),
    ...(expectMedia && expect ? { expectMedia } : {}),
  };
};

/** Whether the deck is as a step's edits expect it: each one's `expect`, where it has one. */
const editsHold = (pkg: PptxPackage, edits: readonly PersonEdit[]): boolean => {
  const order = presentationInfo(pkg).slides.map((slide) => slide.sldId);
  return edits.every((edit) => {
    switch (edit.kind) {
      case "notes": {
        const at = order.indexOf(edit.slide);
        return at >= 0 && (edit.expect === undefined || notesText(pkg, at) === edit.expect);
      }
      case "move":
        return edit.expect === undefined || order.indexOf(edit.slide) === edit.expect;
      // One that's gone already is as the step leaves it.
      case "delete":
        return (
          edit.expect === undefined ||
          !order.includes(edit.slide) ||
          slideMark(pkg, edit.slide) === edit.expect
        );
      default:
        return true;
    }
  });
};
