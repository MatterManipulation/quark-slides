// A deck open in a window: the editor on the bytes the backend's store opened, with the
// window's copy (`DeckReplica`) attached as its collaboration session, following the backend's
// commits; the person's edits go to the deck's computer through the outbox.
import { createPptxEditor } from "../engine/core/src/editor/pptx-editor.ts";
import type { PptxEditorInstance } from "../engine/core/src/editor/pptx-editor-types.ts";
import type { FontSource } from "../engine/core/src/layout/index.ts";
import { readPptx } from "../engine/core/src/store/index.ts";
import type { DeckLive, PersonEdit } from "../src/model.js";
import { outbox, type Send } from "./outbox.js";
import { DeckReplica } from "./replica.js";
import { translate } from "./words.js";

let windows = 0;

/** What a window holds of one deck for as long as it shows it. */
export class OpenDeck {
  readonly editor: PptxEditorInstance;
  readonly replica: DeckReplica;
  readonly deck: string;
  readonly on: string;
  readonly bytes: Uint8Array;
  /** The epoch the backend is at: another than `epoch` while its bytes are on their way. */
  heard: string;
  #send: Send;
  #offAnswers: () => void;

  constructor(input: {
    deck: string;
    on: string;
    epoch: string;
    bytes: Uint8Array;
    faces: readonly FontSource[];
    send: Send;
  }) {
    this.deck = input.deck;
    this.on = input.on;
    this.bytes = input.bytes;
    this.heard = input.epoch;
    this.#send = input.send;
    const read = readPptx(input.bytes);
    if (!read.ok) throw new Error("The deck's bytes don't read");
    windows += 1;
    this.replica = new DeckReplica({
      deck: input.deck,
      epoch: input.epoch,
      revision: 0,
      base: read.pkg,
      sessionId: `window-${Date.now().toString(36)}-${windows}-${Math.random().toString(36).slice(2)}`,
      outlet: {
        pending: () => outbox.pending(this.on, this.deck),
        put: (edits: readonly PersonEdit[]) => outbox.put(this.on, this.deck, edits, this.#send),
      },
    });
    this.editor = createPptxEditor({
      modules: [{ id: "collaboration", collaboration: { session: this.replica } }],
      fonts: [...input.faces] as never,
      substitutes: false,
      zoom: "fit",
      autoCorrect: true,
      translate,
      author: "You",
    });
    this.replica.beforeRebase = () => {
      this.editor.finishOpening();
    };
    // A batch the deck refused: what it would have changed is taken back from the deck. Not
    // while another epoch's bytes are on their way, as the deck here lacks what that epoch
    // took: going on from them takes every part again.
    this.#offAnswers = outbox.answered((on, deck, _batch, ok) => {
      if (on === this.on && deck === this.deck && !ok && this.heard === this.epoch)
        this.replica.rebase([]);
    });
  }

  /** The send to use from now on: the same lasting call, as the page gives it. */
  set send(send: Send) {
    this.#send = send;
  }

  /** Opens the deck in the editor, at slide `start` (its index). */
  async open(start = 0) {
    return this.editor.load(this.bytes.slice(), { startSlide: start });
  }

  /** The store of the backend's this follows. */
  get epoch() {
    return this.replica.epoch;
  }

  /** The backend's deck now, another epoch's from the `bytes` its store opened; false when it
   * can't be followed from here. */
  follow(live: DeckLive, bytes?: Uint8Array): boolean {
    const read = bytes && readPptx(bytes);
    if (read && !read.ok) return false;
    return this.replica.follow(live.epoch, live.revision, live.changes, read?.pkg);
  }

  destroy() {
    this.#offAnswers();
    this.editor.destroy();
    this.replica.destroy();
  }
}
