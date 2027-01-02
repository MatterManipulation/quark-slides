import {
  Button,
  Icon,
  ModalBackdrop,
  ModalPanel,
  Tooltip,
  useInHand,
  usePopover,
} from "@matter/ui";
import { useLayoutEffect, useRef, useState } from "react";
import type { EditorCommand, EditorSnapshot } from "../engine/core/src/contracts/index.ts";
import { BoldIcon, ColourIcon, ItalicIcon, LargerIcon, PictureIcon, SmallerIcon } from "./icons.js";
import { deleteKey, withMod } from "./keys.js";
import type { OpenDeck } from "./open-deck.js";
import { EMU_PER_POINT, type SlideBox } from "./Stage.js";

/** The box a thing covers as drawn, turned by its rotation: the bar sits off it, never over
 * its turned corners. EMU. */
export function turnedBox(thing: { x: number; y: number; cx: number; cy: number; rot: number }) {
  const turn = (thing.rot * Math.PI) / 180;
  const cx = Math.abs(thing.cx * Math.cos(turn)) + Math.abs(thing.cy * Math.sin(turn));
  const cy = Math.abs(thing.cx * Math.sin(turn)) + Math.abs(thing.cy * Math.cos(turn));
  return { x: thing.x + (thing.cx - cx) / 2, y: thing.y + (thing.cy - cy) / 2, cx, cy };
}

/** How far above the selection the bar floats, in pixels. */
const GAP = 8;
/** How tall the bar is, at most. */
const HEIGHT = 40;

/** The person's light formatting, floating over what is selected (`FormatActs`). */
export function FormatBar({
  open,
  snapshot,
  box,
  replacePicture,
}: {
  open: OpenDeck;
  snapshot: EditorSnapshot;
  box: SlideBox;
  replacePicture(): void;
}) {
  const { selection, geometry } = snapshot;
  if (selection.kind !== "text" && selection.kind !== "shapes") return null;
  if (!geometry) return null;
  const scale = box.points / EMU_PER_POINT;
  const seen = turnedBox(geometry);
  // Beside what is selected, and never past the stage's top or left where that is scrolled out.
  const left = Math.max(0, -box.left, Math.min(box.width - 40, seen.x * scale));
  const top = seen.y * scale;
  const below = top < 56;
  return (
    <div
      className="slides-format"
      role="toolbar"
      aria-label="Format"
      data-below={below || undefined}
      style={{
        left,
        top: below
          ? Math.max((seen.y + seen.cy) * scale + GAP, -box.top)
          : Math.max(top - GAP, HEIGHT - box.top),
      }}
      onPointerDown={(event) => event.preventDefault()}
    >
      <FormatActs open={open} snapshot={snapshot} replacePicture={replacePicture} />
    </div>
  );
}

/** What the person does to what is selected: bold, italic, a size step, a colour of the deck's
 * theme, and for a selected thing Duplicate, Delete and, for a picture, Replace picture. Nothing
 * else: the agent does the rest. */
export function FormatActs({
  open,
  snapshot,
  replacePicture,
}: {
  open: OpenDeck;
  snapshot: EditorSnapshot;
  replacePicture(): void;
}) {
  const hand = useInHand();
  const { selection, format } = snapshot;
  const run = (command: EditorCommand) => {
    open.editor.exec(command);
    open.editor.focus();
  };
  const hasText = format !== null;
  const picture = !!snapshot.image;
  // At a collapsed caret outside a word (at an edge, in space, or in an empty paragraph) the
  // engine arms the format for what you type next; inside a word it formats the word immediately.
  const arming = format?.caretScope === "next";
  const named = (label: string) => (arming ? `${label}, for what you type next` : label);
  return (
    <>
      {hasText && (
        <>
          <Tooltip label={named("Bold")}>
            <Button
              size="xs"
              aria-label={named("Bold")}
              aria-pressed={format?.bold ?? false}
              active={format?.bold ?? false}
              icon={<BoldIcon />}
              onClick={() => run({ type: "toggleBold" })}
            />
          </Tooltip>
          <Tooltip label={named("Italic")}>
            <Button
              size="xs"
              aria-label={named("Italic")}
              aria-pressed={format?.italic ?? false}
              active={format?.italic ?? false}
              icon={<ItalicIcon />}
              onClick={() => run({ type: "toggleItalic" })}
            />
          </Tooltip>
          <Tooltip label={named("Smaller text")}>
            <Button
              size="xs"
              aria-label={named("Smaller text")}
              icon={<SmallerIcon />}
              onClick={() => run({ type: "stepFontSize", direction: -1 })}
            />
          </Tooltip>
          {!hand && (
            <span className="slides-format-size" role="status" aria-label="Text size">
              {format?.fontSize ? `${Math.round(format.fontSize * 10) / 10}` : "–"}
            </span>
          )}
          <Tooltip label={named("Larger text")}>
            <Button
              size="xs"
              aria-label={named("Larger text")}
              icon={<LargerIcon />}
              onClick={() => run({ type: "stepFontSize", direction: 1 })}
            />
          </Tooltip>
          <Colours open={open} snapshot={snapshot} run={run} label={named("Text colour")} />
        </>
      )}
      {selection.kind === "shapes" && (
        <>
          {hasText && !hand && <span className="slides-format-rule" aria-hidden="true" />}
          {picture && (
            <Tooltip label="Replace picture">
              <Button
                size="xs"
                aria-label="Replace picture"
                icon={<PictureIcon />}
                onClick={replacePicture}
              />
            </Tooltip>
          )}
          <Tooltip label="Duplicate" shortcut={withMod("D")}>
            <Button
              size="xs"
              aria-label="Duplicate"
              icon={<Icon name="copy" />}
              onClick={() => run({ type: "duplicate" })}
            />
          </Tooltip>
          <Tooltip label="Delete" shortcut={deleteKey}>
            <Button
              size="xs"
              aria-label="Delete"
              icon={<Icon name="delete" />}
              onClick={() => run({ type: "delete" })}
            />
          </Tooltip>
        </>
      )}
    </>
  );
}

/** A rectangle in viewport pixels. */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Offsets the colour popover relative to its `.slides-colour-at` anchor so the whole swatch
 * grid stays inside `bounds` (the Slides workspace / window), flipping above when cramped below. */
export function placeColours(
  anchor: Rect,
  wrap: { readonly left: number; readonly top: number },
  panel: { readonly width: number; readonly height: number },
  bounds: Rect,
  gap = 6,
  margin = 8,
): { left: number; top: number } {
  const minLeft = bounds.left + margin;
  const maxLeft = Math.max(minLeft, bounds.right - margin - panel.width);
  const screenLeft = Math.max(minLeft, Math.min(anchor.left, maxLeft));

  const minTop = bounds.top + margin;
  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - gap - panel.height;
  const screenTop =
    belowTop + panel.height <= bounds.bottom - margin
      ? belowTop
      : aboveTop >= minTop
        ? aboveTop
        : Math.max(minTop, bounds.bottom - margin - panel.height);

  return { left: screenLeft - wrap.left, top: screenTop - wrap.top };
}

/** The deck's own colours: its theme's, as the slide draws them, each kept as the theme's so
 * it follows the theme. */
function Colours({
  snapshot,
  run,
  label,
}: {
  open: OpenDeck;
  snapshot: EditorSnapshot;
  run(command: EditorCommand): void;
  label: string;
}) {
  const hand = useInHand();
  const [shown, setShown] = useState(false);
  const [place, setPlace] = useState<{ left: number; top: number }>();
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  usePopover(
    [button, panel],
    shown && !hand,
    () => setShown(false),
    () => {
      setShown(false);
      button.current?.focus();
    },
  );
  useLayoutEffect(() => {
    if (!shown) {
      setPlace(undefined);
      return;
    }
    const update = () => {
      const btn = button.current;
      const box = wrap.current;
      const pop = panel.current;
      if (!btn || !box || !pop) return;
      const bounds = box.closest(".slides-workspace")?.getBoundingClientRect() ?? {
        left: 0,
        top: 0,
        right: window.innerWidth,
        bottom: window.innerHeight,
      };
      setPlace(
        placeColours(
          btn.getBoundingClientRect(),
          box.getBoundingClientRect(),
          { width: pop.offsetWidth, height: pop.offsetHeight },
          bounds,
        ),
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [shown]);
  const rows = snapshot.themeColors;
  const now = snapshot.format?.color?.toLowerCase();
  const grid = (
    <>
      {rows.map((row) => (
        <div key={row.map((swatch) => swatch.color).join(" ")} className="slides-colour-row">
          {row.map((swatch) => (
            <button
              key={`${swatch.slot}-${swatch.shift}`}
              type="button"
              role="menuitem"
              className="slides-colour"
              aria-label={
                swatch.shift === 0
                  ? swatch.slot
                  : `${swatch.slot}, ${swatch.shift > 0 ? "lighter" : "darker"} ${Math.abs(swatch.shift)}%`
              }
              data-chosen={swatch.color.toLowerCase() === now || undefined}
              style={{ background: swatch.color }}
              onClick={() => {
                setShown(false);
                run({
                  type: "setTextColor",
                  color: {
                    theme: swatch.slot,
                    ...(swatch.shift ? { shift: swatch.shift } : {}),
                  },
                });
              }}
            />
          ))}
        </div>
      ))}
      {rows.length === 0 && (
        <span className="slides-colour-none">This deck has no theme colours.</span>
      )}
    </>
  );
  return (
    <span ref={wrap} className="slides-colour-at">
      <Tooltip label={label}>
        <Button
          ref={button}
          size="xs"
          aria-label={label}
          aria-expanded={shown}
          active={shown}
          icon={<ColourIcon swatch={snapshot.format?.color} />}
          onClick={() => setShown((open) => !open)}
        />
      </Tooltip>
      {shown && hand && (
        <ModalBackdrop onClose={() => setShown(false)}>
          <ModalPanel width="narrow" className="slides-colours-sheet" aria-label={label}>
            {grid}
          </ModalPanel>
        </ModalBackdrop>
      )}
      {shown && !hand && (
        <div
          ref={panel}
          className="slides-colours"
          role="menu"
          aria-label="Text colour"
          style={place ? { left: place.left, top: place.top } : undefined}
        >
          {grid}
        </div>
      )}
    </span>
  );
}
