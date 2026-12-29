import { type QuarkClient, useComputer, useLastingCall, useRead } from "@matter/sdk/window";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { resolveSlide } from "../engine/core/src/cascade/index.ts";
import type { EditorSnapshot } from "../engine/core/src/contracts/index.ts";
import type { FontSource } from "../engine/core/src/layout/index.ts";
import { type PptxPackage, presentationInfo } from "../engine/core/src/store/index.ts";
import { Decks } from "../src/service.js";
import { DeckFileFailed, deckBytes, withFiles } from "./deck-files.js";
import { carriedFaces, harfBuzz } from "./fonts.js";
import { OpenDeck } from "./open-deck.js";
import { outbox } from "./outbox.js";

/** What a window has of a deck while it opens it. */
export type DeckOpening =
  | { readonly kind: "opening" }
  | { readonly kind: "failed"; readonly problem: { message: string; guidance?: string } }
  | {
      readonly kind: "ready";
      readonly open: OpenDeck;
      /** The backend's last change, which `open` follows once its pictures are fetched. */
      readonly latest: string;
      readonly show?: { readonly slide: string; readonly id: string };
    };

let faces: readonly FontSource[] | undefined;
let facesProblem: string | undefined;

/** The deck `deck` open in this window, following the backend, until the window leaves it.
 * When the backend's store opened again (a new epoch), the editor goes on from the bytes it
 * opened, so the person keeps their place; where it can't, the deck opens anew. */
export function useOpenDeck(
  client: Pick<QuarkClient, "fileUrl">,
  deck: string,
  startSlide: number,
): DeckOpening {
  const computer = useComputer();
  const on = computer?.on ?? "";
  const live = useRead(Decks.deck, { deck });
  const source = useRead(Decks.source, { deck });
  const send = useLastingCall(Decks.edit);
  const [ready, setReady] = useState(faces !== undefined);
  const [opened, setOpen] = useState<OpenDeck>();
  const open = opened?.deck === deck && opened.on === on ? opened : undefined;
  /** The bytes of a new epoch, until the open deck goes on from them. */
  const [next, setNext] = useState<{ readonly epoch: string; readonly bytes: Uint8Array }>();
  const [problem, setProblem] = useState<string | undefined>(facesProblem);
  const [unread, setUnread] = useState<string>();
  const got = useRef(new Map<string, string>());

  useEffect(() => {
    if (faces) return;
    let live = true;
    void Promise.all([carriedFaces(), harfBuzz()]).then(
      ([loaded]) => {
        faces = loaded;
        if (live) setReady(true);
      },
      (error: unknown) => {
        facesProblem = error instanceof Error ? error.message : String(error);
        if (live) setProblem(facesProblem);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const value =
    live.kind === "ready" ? live.value : live.kind === "loading" ? live.last : undefined;
  const file = source.kind === "ready" ? source.value : undefined;
  const epoch = value?.epoch;
  // The source answers the store it opened; a feed of a later store reads it anew. One ahead of
  // the feed waits for it.
  const stale = file !== undefined && epoch !== undefined && file.epoch < epoch;
  const again = useEffectEvent(() => source.again());
  useEffect(() => {
    if (stale) again();
  }, [stale]);

  const start = useEffectEvent(() => startSlide);
  const fileUrl = useEffectEvent((path: string) => client.fileUrl(path));
  const fetched = useEffectEvent((path: string) => deckBytes({ fileUrl }, path));
  const isOpen = useEffectEvent(() => open !== undefined);
  useEffect(() => {
    if (!ready || !faces || !file || file.epoch !== epoch) return;
    let live = true;
    setUnread(undefined);
    got.current = new Map();
    void fetched(file.path)
      .then((bytes) => {
        if (!live || !faces) return;
        if (isOpen()) return setNext({ epoch: file.epoch, bytes });
        const made = new OpenDeck({ deck, on, epoch: file.epoch, bytes, faces, send });
        setOpen(made);
        void made.open(start());
      })
      .catch((error: unknown) => {
        if (live) setUnread(error instanceof DeckFileFailed ? error.message : String(error));
      });
    return () => {
      live = false;
    };
  }, [ready, file, epoch, deck, on, send]);
  useEffect(() => () => opened?.destroy(), [opened]);

  // What follows on: the pictures a change names as files come first, then it is replayed.
  const followed = useEffectEvent(
    (
      now: OpenDeck,
      changes: Awaited<ReturnType<typeof withFiles>>,
      of: typeof value,
      bytes: Uint8Array | undefined,
    ) => {
      // The deck took an edit since `of`: what the feed brings next has it.
      if (!of || !now.replica.caughtUp(of)) return;
      if (bytes) setNext(undefined);
      if (now.follow({ ...of, changes }, bytes)) return;
      setOpen(undefined);
      source.again();
    },
  );
  useEffect(() => {
    if (!open || !value) return;
    open.send = send;
    // Another epoch's changes wait for the bytes they are of.
    const bytes =
      open.epoch !== value.epoch && next?.epoch === value.epoch ? next.bytes : undefined;
    if (open.epoch !== value.epoch && !bytes) return;
    let live = true;
    const from = bytes ? 0 : open.replica.revision;
    void withFiles({ fileUrl }, value.changes, from, got.current).then(
      (changes) => {
        if (live) followed(open, changes, value, bytes);
      },
      (error: unknown) => {
        if (live) setUnread(error instanceof DeckFileFailed ? error.message : String(error));
      },
    );
    return () => {
      live = false;
    };
  }, [open, value, next, send]);

  if (problem)
    return {
      kind: "failed",
      problem: { message: "Slides couldn't load its fonts.", guidance: problem },
    };
  if (unread) return { kind: "failed", problem: { message: unread } };
  if (live.kind === "failed") return { kind: "failed", problem: live.problem };
  if (source.kind === "failed") return { kind: "failed", problem: source.problem };
  if (!open) return { kind: "opening" };
  return {
    kind: "ready",
    open,
    latest: value ? `${value.epoch} ${value.revision}` : "",
    ...(value?.show ? { show: value.show } : {}),
  };
}

/** The editor's snapshot, live. */
export function useSnapshot(open: OpenDeck): EditorSnapshot {
  return useSyncExternalStore(
    (listener) => open.editor.subscribe(listener),
    () => open.editor.snapshot(),
  );
}

/** The replica's epoch and revision, live: moves when the backend's commits land. */
export function useReplica(open: OpenDeck) {
  return useSyncExternalStore(
    (listener) => open.replica.subscribe(listener),
    () => `${open.replica.epoch} ${open.replica.revision}`,
  );
}

/** What Undo or Redo last couldn't do, live. */
export function useReplicaSaid(open: OpenDeck) {
  return useSyncExternalStore(
    (listener) => open.replica.subscribe(listener),
    () => open.replica.said,
  );
}

/** The deck's edits on their way, live. */
export function useLane(on: string, deck: string) {
  return useSyncExternalStore(outbox.subscribe, () => outbox.lane(on, deck));
}

/** The slide ids of `pkg`, in order. */
export const slideIdsOf = (pkg: PptxPackage) =>
  presentationInfo(pkg).slides.map((slide) => slide.sldId);

/** Where each thing of slide `index` is, by its `p:cNvPr/@id`, in EMU. */
export const thingBoxes = (pkg: PptxPackage, index: number) => {
  const slide = resolveSlide(pkg, index);
  const boxes = new Map<string, { x: number; y: number; cx: number; cy: number }>();
  for (const el of slide?.elements ?? [])
    if (el.layer === "slide" && el.drawingId)
      boxes.set(el.drawingId, { x: el.xfrm.x, y: el.xfrm.y, cx: el.xfrm.cx, cy: el.xfrm.cy });
  return boxes;
};

/** The `p:cNvPr/@id` of the element with node id `nodeId` on slide `index`. */
export const drawingIdOf = (pkg: PptxPackage, index: number, nodeId: string) =>
  resolveSlide(pkg, index)?.elements.find((el) => el.nodeId === nodeId)?.drawingId;
