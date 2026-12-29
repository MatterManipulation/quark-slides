import { type QuarkClient, useComputer, useRead } from "@matter/sdk/window";
import { ListState } from "@matter/ui";
import { type CSSProperties, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type PptxPackage, presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { slideMarks } from "../src/person-edits.js";
import { Decks } from "../src/service.js";
import { DeckFileFailed, deckBytes } from "./deck-files.js";
import { paintedSlide } from "./painter.js";

type Client = Pick<QuarkClient, "fileUrl">;
type VersionRead = { pkg: PptxPackage } | { problem: { message: string } } | undefined;

/** A kept version of the deck, read from its file: its package, or why not. */
function useVersion(client: Client, deck: string, version: number): VersionRead {
  const read = useRead(Decks.version, { deck, version });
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
 * those it lacked. While `behind`, the deck lacks changes that version may have: what was said
 * before stands. */
export function useChangedSince(
  deck: string,
  latest: number | undefined,
  now: PptxPackage,
  behind: boolean,
) {
  const read = useRead(
    Decks.versionMarks,
    latest === undefined ? undefined : { deck, version: latest },
  );
  // A read lost with the connection is asked for once more: now, or when the deck's computer is
  // back.
  const reached = useComputer()?.reached;
  const retried = useRef(false);
  const again = useEffectEvent(() => read.again());
  useEffect(() => {
    if (read.kind === "ready" || reached === false) retried.current = false;
    else if (read.kind === "failed" && !retried.current) {
      retried.current = true;
      again();
    }
  }, [read.kind, reached]);
  const marks = read.kind === "ready" ? read.value : undefined;
  const before = useRef<ReadonlySet<string>>(new Set());
  const changed = useMemo(() => {
    if (behind) return before.current;
    if (!marks) return new Set<string>();
    const changed = Object.entries(slideMarks(now)).filter(
      ([slide, mark]) => marks[slide] !== mark,
    );
    return new Set(changed.map(([slide]) => slide));
  }, [marks, now, behind]);
  useEffect(() => {
    before.current = changed;
  }, [changed]);
  return changed;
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
