import { type QuarkClient, useCall } from "@matter/sdk/window";
import { useInHand } from "@matter/ui";
import { useContext, useEffect, useRef, useState } from "react";
import type { DeckRecord, SlidePreview } from "../src/model.js";
import { Decks } from "../src/service.js";
import type { PictureSource } from "./deck-files.js";
import { SeenContext } from "./hand/still.js";
import { SlideSvg } from "./SlideSvg.js";

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const SHA256 = /^[0-9a-f]{64}$/;

/** A deck's first slide, as the list shows it, drawn again when the deck changes and it is seen. When `client`
 * is omitted (another computer's deck under `<On>`), large pictures come from that computer's
 * backend (`Decks.media`) rather than the window's own computer's file client. */
export function Cover({
  client,
  deck,
}: {
  client: Pick<QuarkClient, "fileUrl"> | undefined;
  deck: DeckRecord;
}) {
  const load = useCall(Decks.preview, { latest: true });
  const media = useCall(Decks.media);
  const [preview, setPreview] = useState<SlidePreview>();
  const stamp = `${deck.updatedAt ?? deck.at}:${deck.slideCount ?? ""}`;
  const seen = useContext(SeenContext);
  /** The deck as the cover has it. */
  const covered = useRef<string>(undefined);
  useEffect(() => {
    if (!seen || covered.current === `${deck.id}:${stamp}`) return;
    let active = true;
    void load.run({ deck: deck.id }).then((ran) => {
      if (!active || !ran.ok) return;
      covered.current = `${deck.id}:${stamp}`;
      setPreview(ran.value);
    });
    return () => {
      active = false;
    };
  }, [deck.id, stamp, seen, load.run]);
  const source: PictureSource = client ?? {
    async readPicture(path) {
      const name = path.split(/[\\/]/).at(-1) ?? "";
      if (!SHA256.test(name)) return undefined;
      const chunks: Uint8Array[] = [];
      let total = 0;
      let offset: number | undefined;
      for (;;) {
        const ran = await media.run({
          deck: deck.id,
          name,
          ...(offset !== undefined ? { offset } : {}),
        });
        if (!ran.ok) return undefined;
        const part = fromBase64(ran.value.base64);
        chunks.push(part);
        total += part.length;
        if (ran.value.next === undefined) break;
        offset = ran.value.next;
      }
      const out = new Uint8Array(total);
      let at = 0;
      for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
      }
      return out;
    },
  };
  const hand = useInHand();
  const empty = preview !== undefined && (preview.slideCount === 0 || !preview.svg);
  return (
    <div className="slides-cover" data-empty={empty || undefined} aria-hidden="true">
      {preview && !empty && <SlideSvg client={source} preview={preview} alt="" />}
      {/* In the hand the cover is all there is to see of a deck: a blank slide's white. */}
      {hand && empty && (
        <svg viewBox="0 0 16 9" aria-hidden="true">
          <rect width="16" height="9" fill="#fff" />
        </svg>
      )}
    </div>
  );
}
