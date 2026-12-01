import { type QuarkClient, useRead } from "@matter/sdk/window";
import { ListState } from "@matter/ui";
import { type CSSProperties, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type PptxPackage, presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { slideMark } from "../src/person-edits.js";
import { Decks } from "../src/service.js";
import { DeckFileFailed, deckBytes } from "./deck-files.js";
import { paintedSlide } from "./painter.js";

type Client = Pick<QuarkClient, "fileUrl">;
type VersionRead = { pkg: PptxPackage } | { problem: { message: string } } | undefined;

/** A kept version of the deck, read from its file: its package, or why not. */
function useVersion(client: Client, deck: string, version: number | undefined): VersionRead {
  const read = useRead(Decks.version, version === undefined ? undefined : { deck, version });
  const path = read.kind === "ready" ? read.value.path : undefined;
  const [got, setGot] = useState<{ path: string; read: VersionRead }>();
  const fileUrl = useEffectEvent((at: string) => client.fileUrl(at));
  useEffect(() => {
    if (!path) return;
    let live = true;
    void deckBytes({ fileUrl }, path).then(
      (bytes) => {
        const opened = readPptx(bytes);
        if (!live) return;
        setGot({
          path,
          read: opened.ok
            ? { pkg: opened.pkg }
            : { problem: { message: "That version doesn't read." } },
        });
      },
      (error: unknown) => {
        if (!live) return;
        const message = error instanceof DeckFileFailed ? error.message : String(error);
        setGot({ path, read: { problem: { message } } });
      },
    );
    return () => {
      live = false;
    };
  }, [path]);
  if (read.kind === "failed")
    return { problem: read.problem ?? { message: "That version didn't read." } };
  return got && got.path === path ? got.read : undefined;
}

/** The slides changed since the deck's latest kept version: those whose part differs, and
 * those it lacked. */
export function useChangedSince(
  client: Client,
  deck: string,
  latest: number | undefined,
  now: PptxPackage,
) {
  const version = useVersion(client, deck, latest);
  const kept = version && "pkg" in version ? version.pkg : undefined;
  const marks = useMemo(() => {
    if (!kept) return undefined;
    return new Map(
      presentationInfo(kept).slides.map((slide) => [slide.sldId, slideMark(kept, slide.sldId)]),
    );
  }, [kept]);
  return useMemo(() => {
    const changed = new Set<string>();
    if (!marks) return changed;
    for (const slide of presentationInfo(now).slides)
      if (marks.get(slide.sldId) !== slideMark(now, slide.sldId)) changed.add(slide.sldId);
    return changed;
  }, [marks, now]);
}

/** Slide `slide` as version `version` kept it, painted to look at beside the slide shown. */
export function VersionSlide({
  client,
  deck,
  version,
  slide,
  size,
}: {
  client: Client;
  deck: string;
  version: number;
  slide: string;
  /** The size the slide beside it is drawn at, which this one takes. */
  size: { readonly width: number; readonly height: number } | undefined;
}) {
  const read = useVersion(client, deck, version);
  const frame = useRef<HTMLDivElement>(null);
  const pkg = read && "pkg" in read ? read.pkg : undefined;
  const index = pkg ? presentationInfo(pkg).slides.findIndex((each) => each.sldId === slide) : -1;
  useEffect(() => {
    const at = frame.current;
    if (!at || !pkg || index < 0) return;
    let live = true;
    void paintedSlide(pkg, index).then((svg) => {
      if (live && svg) at.replaceChildren(svg);
    });
    return () => {
      live = false;
    };
  }, [pkg, index]);
  const info = pkg ? presentationInfo(pkg) : undefined;
  // Drawn as the stage draws the slide beside it, at its size, with the same edge and shadow:
  // the two are one size. Before the stage says its size, fitted to the same room.
  const ratio = info ? info.width / info.height : 16 / 9;
  return (
    <figure className="slides-compare" style={{ "--slides-ratio": ratio } as CSSProperties}>
      {read && "problem" in read ? (
        <ListState className="slides-compare-state" tone="danger">
          {read.problem?.message ?? "That version didn't read."}
        </ListState>
      ) : !pkg ? (
        <ListState className="slides-compare-state" tone="loading">
          Opening v{version}…
        </ListState>
      ) : index < 0 ? (
        <ListState className="slides-compare-state">This slide isn't in v{version}.</ListState>
      ) : (
        <div
          className="slides-compare-fit"
          style={size ? { width: size.width, height: size.height } : undefined}
        >
          <span className="slides-compare-label">v{version}</span>
          <div
            ref={frame}
            className="slides-compare-slide"
            role="img"
            aria-label={`The slide as v${version} kept it`}
          />
        </div>
      )}
    </figure>
  );
}
