// Live cards shown under tool calls in conversations: creating, importing, editing, and looking
// at slides. In Matter each card follows the deck live; in outside MCP App clients it falls back
// to the call's structured input and result.

import type { QuarkClient } from "@matter/sdk/window";
import { type CardPropsOf, useCall, useComputer, useLive } from "@matter/sdk/window";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { DeckRecord, SlidePreview } from "../src/model.js";
import { Decks } from "../src/service.js";
import { SlideSvg } from "./SlideSvg.js";
import type { views } from "./views.js";
import "./integration.css";

/** What passes by itself: Matter refused the ask for too many at once, or it was cut off. A card
 * in sight then asks again; any other failure waits for the deck to change. */
const PASSES = new Set(["QUARK_BUSY", "ABORTED", "COMPUTER_AWAY", "COMPUTER_DIDNT_ANSWER"]);
const ASK_AGAIN_MS = 2000;

const countLabel = (slides: number | undefined) =>
  slides === undefined
    ? ""
    : slides === 0
      ? "No slides yet"
      : slides === 1
        ? "1 slide"
        : `${slides} slides`;

const findDeck = (decks: readonly DeckRecord[], ref: string): DeckRecord | undefined => {
  const byId = decks.find((deck) => deck.id === ref);
  if (byId) return byId;
  const lower = ref.trim().toLowerCase();
  const named = decks.filter((deck) => deck.name.toLowerCase() === lower);
  return named.length === 1 ? named[0] : undefined;
};

/** Whether `at` is scrolled into view, in a window that isn't minimized or behind another tab. A
 * conversation keeps every card it drew, and each one follows its deck. */
function useInSight(at: RefObject<HTMLElement | null>) {
  const [onScreen, setOnScreen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (!at.current || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((seen) =>
      setOnScreen(seen.at(-1)?.isIntersecting === true),
    );
    watch.observe(at.current);
    return () => watch.disconnect();
  }, [at]);
  return onScreen;
}

/** Live card body rendered inside Matter, following deck changes and drawing the target slide. */
function LiveDeckCard({
  client,
  deckRef,
  slideId,
  fallbackTitle,
  openSlide,
}: {
  client: Pick<QuarkClient, "fileUrl">;
  deckRef: string;
  slideId?: string;
  fallbackTitle: string;
  openSlide: (deck: string, slide?: string) => void;
}) {
  const { decks } = useLive(Decks.state);
  const deck = findDeck(decks, deckRef);
  if (!deck) {
    return (
      <div className="slides-card">
        <div className="slides-card-head">
          <span className="slides-card-title">{fallbackTitle}</span>
        </div>
        <p className="slides-card-empty">This deck was removed from Slides.</p>
      </div>
    );
  }
  return (
    <LiveDeckCardBody
      client={client}
      deck={deck}
      {...(slideId !== undefined ? { slideId } : {})}
      openSlide={openSlide}
    />
  );
}

function LiveDeckCardBody({
  client,
  deck,
  slideId,
  openSlide,
}: {
  client: Pick<QuarkClient, "fileUrl">;
  deck: DeckRecord;
  slideId?: string;
  openSlide: (deck: string, slide?: string) => void;
}) {
  const load = useCall(Decks.preview, { latest: true });
  const [drawn, setDrawn] = useState<{ stamp: string; preview?: SlidePreview | undefined }>();
  const preview = drawn?.preview;
  const card = useRef<HTMLDivElement>(null);
  const stamp = `${deck.id}:${deck.updatedAt ?? deck.at}:${deck.slideCount ?? ""}:${deck.versions.length}`;
  // Out of sight it keeps the picture it has, and asks for its slide as it is once seen again.
  const stale = drawn ? drawn.stamp !== stamp : deck.slideCount !== 0;
  const asks = useInSight(card) && stale;

  useEffect(() => {
    if (!asks) return;
    let active = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const ran = await load.run({
        deck: deck.id,
        ...(slideId !== undefined ? { slide: slideId } : {}),
      });
      if (!active) return;
      if (ran.ok) setDrawn({ stamp, preview: ran.value });
      else if (ran.problem?.code === "SLIDE_NOT_FOUND")
        setDrawn((last) => ({ stamp, preview: last?.preview }));
      else if (ran.problem && PASSES.has(ran.problem.code)) again = setTimeout(ask, ASK_AGAIN_MS);
    };
    void ask();
    return () => {
      active = false;
      clearTimeout(again);
    };
  }, [asks, deck.id, slideId, stamp, load.run]);

  const count = preview?.slideCount ?? deck.slideCount;
  const meta =
    preview?.slideNumber !== undefined && count !== undefined
      ? `Slide ${preview.slideNumber} of ${count}`
      : countLabel(count);
  const none = count === 0 ? "No slides yet." : drawn && "That slide isn't in the deck.";

  return (
    <div className="slides-card" ref={card}>
      <div className="slides-card-head">
        <span className="slides-card-title" title={deck.name}>
          {deck.name}
        </span>
        {meta && <span className="slides-card-meta">{meta}</span>}
      </div>
      {preview?.svg ? (
        <button
          type="button"
          className="slides-held-stage slides-card-stage"
          aria-label={`Open ${deck.name} in Slides`}
          onClick={() => openSlide(deck.id, preview.slideId ?? slideId)}
        >
          <SlideSvg
            client={client}
            preview={preview}
            alt={`${deck.name}, slide ${preview.slideNumber ?? 1}`}
          />
        </button>
      ) : (
        <p className="slides-card-empty" data-drawing={none ? undefined : ""}>
          {none ?? "Drawing slide…"}
        </p>
      )}
    </div>
  );
}

export function DeckCreatedCard({
  client,
  input,
  result,
  callTool,
}: CardPropsOf<typeof views, "deck-created">) {
  const inMatter = useComputer() !== undefined;
  if (!inMatter) {
    return (
      <div className="slides-card">
        <div className="slides-card-head">
          <span className="slides-card-title">{input.name}</span>
          <span className="slides-card-meta">{result.layouts.length} layouts</span>
        </div>
      </div>
    );
  }
  return (
    <LiveDeckCard
      client={client}
      deckRef={result.deck}
      fallbackTitle={input.name}
      openSlide={(deck, slide) =>
        void callTool("show", { deck, ...(slide ? { slide } : {}) }).catch(() => {})
      }
    />
  );
}

export function DeckImportedCard({
  client,
  input,
  result,
  callTool,
}: CardPropsOf<typeof views, "deck-imported">) {
  const inMatter = useComputer() !== undefined;
  const fallbackName = input.name ?? input.path.split(/[\\/]/).at(-1) ?? "Imported deck";
  if (!inMatter) {
    return (
      <div className="slides-card">
        <div className="slides-card-head">
          <span className="slides-card-title">{fallbackName}</span>
          <span className="slides-card-meta">{countLabel(result.slides)}</span>
        </div>
      </div>
    );
  }
  return (
    <LiveDeckCard
      client={client}
      deckRef={result.deck}
      fallbackTitle={fallbackName}
      openSlide={(deck, slide) =>
        void callTool("show", { deck, ...(slide ? { slide } : {}) }).catch(() => {})
      }
    />
  );
}

export function DeckEditedCard({
  client,
  input,
  result,
  callTool,
}: CardPropsOf<typeof views, "deck-edited">) {
  const inMatter = useComputer() !== undefined;
  const targetSlide = result.changedSlides[0]?.id;
  if (!inMatter) {
    const changed = result.changedSlides.length;
    return (
      <div className="slides-card">
        <div className="slides-card-head">
          <span className="slides-card-title">{input.deck}</span>
          <span className="slides-card-meta">
            {changed === 0
              ? "No slides changed"
              : changed === 1
                ? "1 slide updated"
                : `${changed} slides updated`}
          </span>
        </div>
      </div>
    );
  }
  return (
    <LiveDeckCard
      client={client}
      deckRef={input.deck}
      {...(targetSlide !== undefined ? { slideId: targetSlide } : {})}
      fallbackTitle={input.deck}
      openSlide={(deck, slide) =>
        void callTool("show", { deck, ...(slide ? { slide } : {}) }).catch(() => {})
      }
    />
  );
}
