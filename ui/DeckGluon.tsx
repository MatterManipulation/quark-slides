// A deck held in another quark (beside a Code thread, on a Draw board, in a project, or
// under a conversation message): a quiet read-only view that follows the deck live, fitted,
// without controls, opening the deck in Slides on a tap, and staying drawn if the deck goes.
import type { GluonProps, QuarkClient } from "@matter/sdk/window";
import { useCall, useLive } from "@matter/sdk/window";
import { Button, Icon, ListState, Tooltip } from "@matter/ui";
import { useEffect, useState } from "react";
import type { DeckRecord, SlidePreview } from "../src/model.js";
import { Decks } from "../src/service.js";
import { SlideSvg } from "./SlideSvg.js";
import type { views } from "./views.js";
import "./integration.css";

const slidesLabel = (count: number | undefined) =>
  count === undefined ? "" : count === 0 ? "Empty" : count === 1 ? "1 slide" : `${count} slides`;

export function DeckGluon({ id, client, place, framed, open }: GluonProps<typeof views>) {
  const { decks } = useLive(Decks.state);
  const deck = decks.find((each) => each.id === id);
  if (!deck) return <ListState>This deck was removed from Slides.</ListState>;
  return (
    <div className="slides-held" data-place={place} data-framed={framed ? "true" : "false"}>
      {/* Unframed, the holder names the deck itself (Draw's tile, a Projects box): the head says
          only what it doesn't, so the name isn't said twice. */}
      {!framed && (
        <header className="slides-held-head">
          <span className="slides-held-meta">{slidesLabel(deck.slideCount)}</span>
          <Tooltip label="Open in Slides">
            <Button
              size="sm"
              aria-label="Open in Slides"
              icon={<Icon name="ownWindow" />}
              onClick={() => open("deck", { id: deck.id })}
            />
          </Tooltip>
        </header>
      )}
      <button
        type="button"
        className="slides-held-stage"
        aria-label={`Open ${deck.name} in Slides`}
        onClick={() => open("deck", { id: deck.id })}
      >
        <LiveDeckPreview client={client} deck={deck} />
      </button>
    </div>
  );
}

function LiveDeckPreview({
  client,
  deck,
}: {
  client: Pick<QuarkClient, "fileUrl">;
  deck: DeckRecord;
}) {
  const load = useCall(Decks.preview, { latest: true });
  const [preview, setPreview] = useState<SlidePreview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const stamp = `${deck.updatedAt ?? deck.at}:${deck.slideCount ?? ""}:${deck.versions.length}`;

  useEffect(() => {
    let active = true;
    void load.run({ deck: deck.id }).then((result) => {
      if (!active) return;
      if (result.ok) {
        setPreview(result.value);
        setFailed(null);
      } else if (result.problem) {
        setFailed(result.problem.message);
      }
    });
    return () => {
      active = false;
    };
  }, [deck.id, stamp, load.run]);

  if (failed) return <ListState tone="danger">{failed}</ListState>;
  if (!preview) return <ListState tone="loading">Loading slide…</ListState>;
  if (preview.slideCount === 0 || !preview.svg) return <ListState>No slides yet</ListState>;
  return (
    <SlideSvg
      client={client}
      preview={preview}
      alt={`${deck.name}, slide ${preview.slideNumber ?? 1}`}
    />
  );
}
