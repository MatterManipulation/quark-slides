import { ActionMenu, Button, Tooltip, useActionMenu, useFinger, useInHand } from "@matter/ui";
import {
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { EditorSnapshot } from "../engine/core/src/contracts/index.ts";
import type { Region } from "../src/model.js";
import { followFinger } from "./hand/finger.js";
import { MinusIcon, PlusIcon } from "./icons.js";
import type { OpenDeck } from "./open-deck.js";

/** EMU in a point. */
export const EMU_PER_POINT = 12_700;

/** Keys the slide takes from the engine: typing and moving in text, Delete, Escape, and the
 * system's own clipboard and select-all. Every other key with Ctrl, Cmd or Alt, Tab, and the
 * arrows when no text is open, are the window's (`DeckPlace`) or nothing's. */
export function engineMayHave(event: KeyboardEvent, inText: boolean): boolean {
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key;
  if (key === "Tab") return false;
  if (mod) {
    const letter = key.toLowerCase();
    if (["c", "v", "x", "a"].includes(letter) && !event.altKey) return true;
    if (letter === "z" || letter === "y" || letter === "d") return false;
    // Word moves and deletes in text.
    return inText && (key.startsWith("Arrow") || key === "Backspace" || key === "Delete");
  }
  if (event.altKey)
    return inText && (key.startsWith("Arrow") || key === "Backspace" || key === "Delete");
  if (
    !inText &&
    (key.startsWith("Arrow") ||
      key === "PageUp" ||
      key === "PageDown" ||
      key === "Home" ||
      key === "End")
  )
    return false;
  return true;
}

/** The slide, drawn and edited by the engine's surface, on a recessed stage; what floats on it
 * (comment pins, the format bar) is `over`, laid over the slide's own box. */
export function Stage({
  open,
  snapshot,
  readOnly,
  over,
  drawing,
  onRegion,
  hearKey,
  onBox,
  zoom = true,
}: {
  open: OpenDeck;
  snapshot: EditorSnapshot;
  readOnly: boolean;
  /** The zoom control over the stage's corner; false where the deck's row holds it. */
  zoom?: boolean;
  /** Slides' own keys pressed on the slide, which reach it before the engine: true when taken. */
  hearKey(event: KeyboardEvent): boolean;
  over: (box: SlideBox) => ReactNode;
  /** Comment mode: a press marks a point, a drag a region. */
  drawing: boolean;
  onRegion(region: Region): void;
  /** How large the slide is drawn, each time that changes: what is drawn beside it is as large. */
  onBox?(box: { readonly width: number; readonly height: number } | undefined): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Omit<SlideBox, "points">>();
  const finger = useFinger();
  const hear = useEffectEvent(hearKey);

  useLayoutEffect(() => {
    const at = host.current;
    if (!at) return;
    open.editor.attach(at);
    return () => open.editor.detach();
  }, [open]);

  const hand = useInHand();
  useEffect(() => {
    if (hand && host.current) return followFinger(host.current, open.editor);
  }, [hand, open]);

  useEffect(() => {
    open.editor.setMode(readOnly ? "view" : "edit");
  }, [open, readOnly]);

  // Keys the engine would take that aren't Slides' are stopped before it hears them.
  useEffect(() => {
    const at = host.current;
    if (!at) return;
    const filter = (event: KeyboardEvent) => {
      const inText = open.editor.snapshot().selection.kind === "text";
      if (engineMayHave(event, inText)) return;
      event.stopPropagation();
      if (hear(event)) event.preventDefault();
    };
    at.addEventListener("keydown", filter, true);
    return () => at.removeEventListener("keydown", filter, true);
  }, [open]);

  // Where the slide is drawn, in the stage's own pixels, as it moves, is zoomed and scrolls.
  useEffect(() => {
    const at = host.current;
    if (!at) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const slide = at.querySelector<SVGElement>(".pptx-surface__slide");
        if (!slide) return setBox(undefined);
        const stage = at.getBoundingClientRect();
        const rect = slide.getBoundingClientRect();
        const next = {
          left: rect.left - stage.left,
          top: rect.top - stage.top,
          width: rect.width,
          height: rect.height,
        };
        setBox((now) =>
          now &&
          Math.abs(now.left - next.left) < 0.5 &&
          Math.abs(now.top - next.top) < 0.5 &&
          Math.abs(now.width - next.width) < 0.5
            ? now
            : next,
        );
      });
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(at);
    at.addEventListener("scroll", measure);
    const watched = new MutationObserver(measure);
    watched.observe(at, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "width", "height", "viewBox"],
    });
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      at.removeEventListener("scroll", measure);
      watched.disconnect();
    };
  }, [open]);

  const { width, height } = box ?? {};
  const told = useEffectEvent((size: Parameters<NonNullable<typeof onBox>>[0]) => onBox?.(size));
  useEffect(
    () => told(width !== undefined && height !== undefined ? { width, height } : undefined),
    [width, height],
  );

  const slideWidth = snapshot.slideWidth / EMU_PER_POINT;
  const slideHeight = snapshot.slideHeight / EMU_PER_POINT;

  return (
    <div className="slides-stage" data-finger={finger || undefined}>
      <div
        ref={host}
        className="slides-surface"
        data-drawing={drawing || undefined}
        data-fit={snapshot.fitZoom || undefined}
        data-selected={snapshot.selection.kind === "none" ? undefined : snapshot.selection.kind}
      />
      {box && (
        <div
          className="slides-over"
          style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        >
          {over({ ...box, points: box.width / slideWidth })}
          {drawing && (
            <RegionDrawer
              width={slideWidth}
              height={slideHeight}
              scale={box.width / slideWidth}
              style={cutAtStage(box)}
              onRegion={onRegion}
            />
          )}
        </div>
      )}
      {zoom && snapshot.slides.length > 0 && <Zoom open={open} snapshot={snapshot} />}
    </div>
  );
}

/** Where the slide is, and how many pixels a point is. */
export interface SlideBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly points: number;
}

/** Cuts what is marked on the slide where the slide is scrolled out, at the stage's top and left:
 * the deck's row and the slide list are there. */
export const cutAtStage = ({ left, top }: Pick<SlideBox, "left" | "top">) =>
  left < 0 || top < 0
    ? { clipPath: `inset(${Math.max(0, -top)}px -100vmax -100vmax ${Math.max(0, -left)}px)` }
    : undefined;

const MIN_REGION = 6;

/** A press marks a small region; a drag the region it covers. In points from the slide's top
 * left. */
function RegionDrawer({
  width,
  height,
  scale,
  style,
  onRegion,
}: {
  width: number;
  height: number;
  scale: number;
  style: CSSProperties | undefined;
  onRegion(region: Region): void;
}) {
  const [from, setFrom] = useState<{ x: number; y: number }>();
  const [to, setTo] = useState<{ x: number; y: number }>();
  const at = (event: ReactPointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(width, (event.clientX - rect.left) / scale)),
      y: Math.max(0, Math.min(height, (event.clientY - rect.top) / scale)),
    };
  };
  const shown = from && to ? boxOf(from, to) : undefined;
  return (
    <div
      className="slides-drawer"
      style={style}
      role="presentation"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = at(event);
        setFrom(point);
        setTo(point);
      }}
      onPointerMove={(event) => {
        if (from) setTo(at(event));
      }}
      onPointerUp={(event) => {
        if (!from) return;
        const end = at(event);
        const region = boxOf(from, end);
        setFrom(undefined);
        setTo(undefined);
        onRegion(
          region.width < MIN_REGION && region.height < MIN_REGION
            ? {
                left: Math.max(0, end.x - MIN_REGION),
                top: Math.max(0, end.y - MIN_REGION),
                width: MIN_REGION * 2,
                height: MIN_REGION * 2,
              }
            : region,
        );
      }}
    >
      {shown && (
        <div
          className="slides-drawn"
          style={{
            left: shown.left * scale,
            top: shown.top * scale,
            width: shown.width * scale,
            height: shown.height * scale,
          }}
        />
      )}
    </div>
  );
}

const boxOf = (a: { x: number; y: number }, b: { x: number; y: number }): Region => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  width: Math.max(1, Math.abs(a.x - b.x)),
  height: Math.max(1, Math.abs(a.y - b.y)),
});

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/** The zoom steps either side of `now`: undefined at the end of the range. */
const stepsFrom = (now: number) => ({
  out: [...ZOOMS].reverse().find((zoom) => zoom < now - 0.01),
  into: ZOOMS.find((zoom) => zoom > now + 0.01),
});

/** The zoom as one button in the deck's row, for a short window: the zoom now, which opens
 * Zoom in, Zoom out and Fit to the window. */
export function ZoomMenu({ open, snapshot }: { open: OpenDeck; snapshot: EditorSnapshot }) {
  const menu = useActionMenu();
  if (snapshot.slides.length === 0) return null;
  const { out, into } = stepsFrom(snapshot.zoom);
  const shown = `${Math.round(snapshot.zoom * 100)}%`;
  return (
    <>
      <Tooltip label="Zoom">
        <Button
          {...menu.button}
          size="xs"
          className="slides-zoom-level"
          aria-label={`Zoom ${shown}${snapshot.fitZoom ? ", fitted" : ""}`}
          active={menu.open}
        >
          {shown}
        </Button>
      </Tooltip>
      <ActionMenu
        menu={menu}
        label="Zoom"
        groups={[
          [
            {
              label: "Zoom in",
              onSelect: () => into !== undefined && open.editor.setZoom(into),
              disabled: into === undefined ? "As close as it goes" : undefined,
            },
            {
              label: "Zoom out",
              onSelect: () => out !== undefined && open.editor.setZoom(out),
              disabled: out === undefined ? "As far as it goes" : undefined,
            },
          ],
          [
            {
              label: "Fit to the window",
              pressed: snapshot.fitZoom,
              onSelect: () => open.editor.setZoom("fit"),
            },
          ],
        ]}
      />
    </>
  );
}

/** Zoom out, the zoom now (press to fit), zoom in. */
function Zoom({ open, snapshot }: { open: OpenDeck; snapshot: EditorSnapshot }) {
  const now = snapshot.zoom;
  const { out, into } = stepsFrom(now);
  return (
    <div className="slides-zoom" role="toolbar" aria-label="Zoom">
      <Tooltip label="Zoom out">
        <Button
          size="xs"
          aria-label="Zoom out"
          icon={<MinusIcon />}
          disabled={out === undefined}
          onClick={() => out !== undefined && open.editor.setZoom(out)}
        />
      </Tooltip>
      <Tooltip label={snapshot.fitZoom ? "Fitted to the window" : "Fit to the window"}>
        <Button
          size="xs"
          className="slides-zoom-level"
          aria-label={
            snapshot.fitZoom
              ? `Zoom ${Math.round(now * 100)}%, fitted`
              : `Zoom ${Math.round(now * 100)}%, fit to the window`
          }
          onClick={() => open.editor.setZoom("fit")}
        >
          {Math.round(now * 100)}%
        </Button>
      </Tooltip>
      <Tooltip label="Zoom in">
        <Button
          size="xs"
          aria-label="Zoom in"
          icon={<PlusIcon />}
          disabled={into === undefined}
          onClick={() => into !== undefined && open.editor.setZoom(into)}
        />
      </Tooltip>
    </div>
  );
}
