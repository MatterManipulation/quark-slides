import { Button, Icon, TextAreaField, Tooltip } from "@matter/ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import type { PersonEdit } from "../src/model.js";
import type { OpenDeck } from "./open-deck.js";
import { outbox } from "./outbox.js";

/** How long typing pauses before the notes go to the deck. */
const QUIET_MS = 600;

/** Said when the deck refused the person's notes: someone changed them meanwhile. */
export const NOTES_REFUSED = "These notes changed meanwhile, so yours aren't saved yet.";
/** Said when the deck refused them though the notes it has are those they were typed on. */
export const NOTES_UNKEPT =
  "These notes couldn't be saved. They stay here until you leave the slide.";

/** The slide's notes as the deck will hold them once the person's edits on their way land:
 * what the next edit of them expects. Computed, never kept, so a refused edit leaves it the
 * deck's own. */
const notesAhead = (
  open: Pick<OpenDeck, "on" | "deck" | "replica">,
  slide: string,
  index: number,
) => {
  const mine = outbox
    .pending(open.on, open.deck)
    .findLast((edit) => edit.kind === "notes" && edit.slide === slide);
  return mine?.kind === "notes" ? mine.text : notesText(open.replica.confirmed.package, index);
};

/** The slide's speaker notes, under the slide, written in place: what the person types goes
 * to the deck as they pause and when they leave the field, each time one step of Undo, and
 * each against the notes it was typed on, so it never goes over a change from elsewhere made
 * meanwhile. While they type, such a change waits; once they leave, the field shows the
 * deck's. Notes the deck refused stay in the field, said, and go over the deck's notes with
 * the next edit. */
export function Notes({
  open,
  slide,
  index,
  revision,
  shut,
  setShut,
}: {
  open: Pick<OpenDeck, "on" | "deck" | "replica">;
  slide: string;
  index: number;
  /** The backend's revision, which moves when the deck's notes may have. */
  revision: number;
  shut: boolean;
  setShut(shut: boolean): void;
}) {
  const stored = notesText(open.replica.confirmed.package, index);
  const [draft, setDraft] = useState<string>();
  const [typing, setTyping] = useState(false);
  /** The first of the person's notes the deck refused, until the next go out: those sent on top
   * of them before the answer are refused for that alone. */
  const [refused, setRefused] = useState<PersonEdit | false>(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The notes the draft is typed on: what its next send expects. */
  const base = useRef<string>(undefined);
  /** The draft as it last went out, which leaving the field doesn't send again. */
  const sent = useRef<string>(undefined);
  /** What was typed and hasn't gone out yet, with the slide it was typed for. */
  const unsent = useRef<{ slide: string; index: number; text: string }>(undefined);
  const shown = draft ?? stored;

  useEffect(() => {
    // Once the deck holds what was typed, or the person left with nothing left to send and
    // nothing on its way, the field shows the deck's again.
    if (draft === undefined || typing) return;
    const done =
      draft === sent.current &&
      !refused &&
      !outbox
        .pending(open.on, open.deck)
        .some((edit) => edit.kind === "notes" && edit.slide === slide);
    if (stored !== draft && !done) return;
    setDraft(undefined);
    base.current = undefined;
    sent.current = undefined;
  }, [stored, draft, typing, refused, open.on, open.deck, slide]);
  // Another slide: what was typed for the last one and not sent yet goes first, against the
  // notes it was typed on, and the field starts afresh.
  const leave = useEffectEvent(() => {
    const left = unsent.current;
    if (left) send(left.text, left);
    setDraft(undefined);
    setRefused(false);
    base.current = undefined;
    sent.current = undefined;
  });
  useEffect(() => () => leave(), [slide]);
  // The deck refused a batch with these notes in it: the field keeps the person's, said here
  // rather than as the deck's own refusal line.
  useEffect(
    () =>
      outbox.answered((on, deck, batch, ok) => {
        if (ok || on !== open.on || deck !== open.deck) return;
        const mine = batch.edits.find((edit) => edit.kind === "notes" && edit.slide === slide);
        if (!mine) return;
        outbox.dismiss(on, deck);
        setRefused((first) => first || mine);
        // The next edit is typed on the deck's notes as they are then.
        base.current = undefined;
      }),
    [open.on, open.deck, slide],
  );
  // The deck's notes are read anew as its revision moves.
  void revision;

  const send = (text: string, on: { slide: string; index: number } = { slide, index }) => {
    clearTimeout(timer.current);
    unsent.current = undefined;
    if (text === sent.current) return;
    const before = base.current ?? notesAhead(open, on.slide, on.index);
    if (text === before) return;
    setRefused(false);
    base.current = text;
    sent.current = text;
    open.replica.act(
      [{ kind: "notes", slide: on.slide, text, expect: before }],
      [{ kind: "notes", slide: on.slide, text: before, expect: text }],
    );
  };

  return (
    <section className="slides-notes" data-shut={shut || undefined} aria-label="Speaker notes">
      <div className="slides-notes-head">
        <Tooltip label={shut ? "Show speaker notes" : "Hide speaker notes"}>
          <Button
            size="xs"
            variant="ghost"
            className="slides-notes-toggle"
            aria-expanded={!shut}
            onClick={() => setShut(!shut)}
          >
            <Icon name={shut ? "chevronUp" : "chevronDown"} className="slides-glyph-12" />
            Notes
          </Button>
        </Tooltip>
      </div>
      {!shut && (
        <TextAreaField
          className="slides-notes-field"
          aria-label={`Speaker notes for slide ${index + 1}`}
          placeholder="Add speaker notes"
          value={shown}
          noResize
          onChange={(event) => {
            const text = event.currentTarget.value;
            base.current ??= notesAhead(open, slide, index);
            unsent.current = { slide, index, text };
            setDraft(text);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => send(text), QUIET_MS);
          }}
          onFocus={() => setTyping(true)}
          onBlur={() => {
            setTyping(false);
            if (draft !== undefined) send(draft);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // Escape leaves the field, and only that: a panel the notes are in stays open.
            event.stopPropagation();
            event.currentTarget.blur();
          }}
        />
      )}
      {!shut && refused && (
        <p className="slides-notes-said" role="status">
          {refused.kind === "notes" && refused.expect === stored ? NOTES_UNKEPT : NOTES_REFUSED}
        </p>
      )}
    </section>
  );
}
