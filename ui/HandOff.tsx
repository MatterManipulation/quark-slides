import { useCall } from "@matter/sdk/window";
import { Button, Icon, ProblemNotice, Tooltip, usePopover, Working } from "@matter/ui";
import { useEffect, useRef, useState } from "react";
import {
  agentName,
  type DeckRecord,
  type HandoffRecord,
  handoffLine,
  handoffState,
  type Selection,
  whom,
} from "../src/model.js";
import { Decks } from "../src/service.js";
import { Dismissable } from "./Dismissable.js";
import { openComments as openCommentsWord } from "./words.js";

const WORD = { waiting: "Handed", picked: "Revising", gone: "Gone" } as const;

/** The deck's hand-off as every place that offers it reads it: whom it goes to, why it can't go
 * yet, where it stands in words, and its two acts. */
export function useHandOff(
  deck: DeckRecord,
  openComments: number,
  selected: Selection | undefined,
) {
  const handing = useCall(Decks.handOff);
  const taking = useCall(Decks.takeBack);
  const { handoff } = deck;
  const unheard = useUnheard(handoff);
  const agent = deck.agent && !deck.agent.gone ? deck.agent : undefined;
  return {
    handing,
    taking,
    unheard,
    to: agent ? agentName(agent) : "Matter's agent",
    why: openComments === 0 ? "Comment on what should change first" : undefined,
    // Matter keeps a message for its agent until one runs: past a while unheard, the window
    // says so in place of the dots, rather than turn them for nothing.
    line:
      handoff &&
      (unheard
        ? `${whom(handoff.to)} hasn't picked it up yet. Check an agent is set up in Matter, or take it back.`
        : handoffLine(handoff)),
    moving:
      handoff !== undefined &&
      handoffState(handoff) !== "gone" &&
      !unheard &&
      handoff.to?.kind !== "outside",
    send: (on = selected) =>
      handing.run({
        deck: deck.id,
        seen: deck.agent?.id ?? null,
        to: agent ? "agent" : "matter",
        ...(on ? { selected: on } : {}),
      }),
    takeBack: () => taking.run({ deck: deck.id }),
  };
}

/** Hand to agent, as PDF's: to the agent that made the deck's latest agent version, or Matter's
 * own when it has none or that one is gone, with what is selected and the open comments. While an
 * agent has it, a word in its place and Take back. On small rooms (`compact`), an icon button
 * with a small mark for its state and its words and action in a popover. */
export function HandOff({
  deck,
  openComments,
  selected,
  compact = false,
}: {
  deck: DeckRecord;
  openComments: number;
  selected: Selection | undefined;
  /** An icon with its state as a small mark and its words in a popover: small rooms. */
  compact?: boolean;
}) {
  const hand = useHandOff(deck, openComments, selected);
  const { handing, taking, unheard, to, why, moving } = hand;
  /** The hand-off failure the person put away, or that went by itself. */
  const [dismissed, setDismissed] = useState<unknown>();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  usePopover(
    [trigger, popover],
    compact && popoverOpen,
    () => setPopoverOpen(false),
    () => {
      setPopoverOpen(false);
      trigger.current?.focus();
    },
  );
  const handoff = deck.handoff;
  const sendHandOff = async () => {
    const ran = await hand.send();
    if (ran.ok) setPopoverOpen(false);
  };
  const sendTakeBack = async () => {
    const ran = await hand.takeBack();
    if (ran.ok) setPopoverOpen(false);
  };

  if (compact) {
    const state = handoff ? handoffState(handoff) : undefined;
    const line = hand.line ?? why ?? `Hand the open comments to ${to}`;
    const statusLabel =
      handoff && state ? (unheard ? "Not picked up yet" : WORD[state]) : "Hand to agent";
    const markState =
      handoff === undefined ? undefined : state === "gone" ? "danger" : unheard ? "warn" : "active";
    return (
      <span className="slides-handoff" data-compact>
        <span className="slides-handoff-btn">
          <Tooltip label={line}>
            <Button
              ref={trigger}
              size="xs"
              {...(!handoff && why === undefined ? { variant: "primary" as const } : {})}
              busy={handing.busy || taking.busy}
              icon={<Icon name="agent" />}
              aria-label={statusLabel}
              aria-expanded={popoverOpen}
              active={popoverOpen}
              onClick={() => setPopoverOpen((shown) => !shown)}
            />
          </Tooltip>
          {markState && (
            <span className="slides-handoff-mark" data-state={markState} aria-hidden="true" />
          )}
        </span>
        {popoverOpen && (
          <div
            ref={popover}
            className="slides-handoff-popover"
            role="dialog"
            aria-label="Hand to agent"
          >
            {handoff ? (
              <>
                <span className="slides-handoff-state" role="status">
                  {moving && <Working label={line} />}
                  {statusLabel}
                </span>
                <p className="slides-handoff-detail">{line}</p>
                <div className="slides-handoff-acts">
                  <Button size="xs" busy={taking.busy} onClick={() => void sendTakeBack()}>
                    Take back
                  </Button>
                </div>
                <ProblemNotice problem={taking.problem} />
              </>
            ) : why ? (
              <p className="slides-handoff-detail">{why}</p>
            ) : (
              <>
                <p className="slides-handoff-detail">
                  Hand {openCommentsWord(openComments)} to {to}.
                </p>
                <div className="slides-handoff-acts">
                  <Button
                    size="xs"
                    variant="primary"
                    busy={handing.busy}
                    onClick={() => void sendHandOff()}
                  >
                    Hand to agent
                  </Button>
                </div>
                <ProblemNotice problem={handing.problem} />
              </>
            )}
          </div>
        )}
      </span>
    );
  }

  if (handoff) {
    const state = handoffState(handoff);
    const line = hand.line ?? "";
    return (
      <span className="slides-handoff">
        <Tooltip label={line}>
          <span className="slides-handoff-state" role="status" aria-label={line}>
            {moving && <Working label={line} />}
            {unheard ? "Not picked up yet" : WORD[state]}
          </span>
        </Tooltip>
        <Button size="xs" variant="ghost" busy={taking.busy} onClick={() => void sendTakeBack()}>
          Take back
        </Button>
        <ProblemNotice problem={taking.problem} />
      </span>
    );
  }
  return (
    <span className="slides-handoff">
      <Tooltip label={why ?? `Hand the open comments to ${to}`}>
        <Button
          size="xs"
          // Filled only when there is something to hand over: at rest it stays quiet.
          {...(why === undefined ? { variant: "primary" as const } : {})}
          busy={handing.busy}
          disabled={why !== undefined}
          onClick={() => void sendHandOff()}
        >
          Hand to agent
        </Button>
      </Tooltip>
      <Dismissable
        problem={handing.problem === dismissed ? undefined : handing.problem}
        dismiss={() => setDismissed(handing.problem)}
        fleeting
      />
    </span>
  );
}

/** How long a hand-off waits unheard before the window says so. */
export const UNHEARD_MS = 20_000;

/** Whether `handoff` is still waiting on an agent inside Matter and has waited past `UNHEARD_MS`
 * without being picked up. A hand-off whose agent is gone stays gone. */
export function useUnheard(handoff: Readonly<HandoffRecord> | undefined) {
  const waiting =
    handoff && handoffState(handoff) === "waiting" && handoff.to?.kind !== "outside"
      ? handoff.at
      : undefined;
  const [unheard, setUnheard] = useState<string>();
  useEffect(() => {
    if (waiting === undefined) return;
    const left = Date.parse(waiting) + UNHEARD_MS - Date.now();
    if (left <= 0) return setUnheard(waiting);
    const timer = setTimeout(() => setUnheard(waiting), left);
    return () => clearTimeout(timer);
  }, [waiting]);
  return waiting !== undefined && unheard === waiting;
}
