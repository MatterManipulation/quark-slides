// A finger on the slide in the hand. The engine takes a press as it lands, as a mouse's: it
// selects what is under it and starts to drag it, so a swipe to the next slide would move a text
// box. Here a finger's press waits until it lifts: a tap, or a swipe the browser scrolls with.

import type { EditorSelection } from "../../engine/core/src/contracts/index.ts";
import type { PptxEditorInstance } from "../../engine/core/src/editor/pptx-editor-types.ts";
import { itemById, pointAt } from "../../engine/core/src/editor/surface.ts";
import { hitItem, inText } from "../../engine/core/src/editor/surface-hit.ts";
import type { SlideLayout } from "../../engine/core/src/layout/index.ts";

/** How far a finger moves before it is no tap, in pixels. */
const SLOP = 10;
/** What the engine draws to be dragged. */
const HANDLES =
  "[data-handle], [data-adjust-handle], [data-crop-handle], [data-table-handle], [data-diagram-handle]";

interface Point {
  readonly x: number;
  readonly y: number;
}

/** The words under `at`, as a caret in them, also in a group's: undefined where a tap there is on
 * no words. In EMU. */
export function caretUnder(
  layout: SlideLayout,
  at: Point,
  zoom: number,
): Extract<EditorSelection, { kind: "text" }> | undefined {
  let id = hitItem(layout, at, zoom);
  let item = id ? itemById(layout, id) : undefined;
  while (item?.kind === "group") {
    id = hitItem(layout, at, zoom, item.element.nodeId);
    item = id ? itemById(layout, id) : undefined;
  }
  if (!id || !item || !inText(item, at, zoom)) return undefined;
  const point = pointAt(item, at.x, at.y);
  return point && { kind: "text", nodeId: id, anchor: point, focus: point };
}

/** Whether `selection` holds the thing with id `id`. */
const holds = (selection: EditorSelection, id: string | undefined) =>
  id !== undefined &&
  (selection.kind === "shapes"
    ? selection.nodeIds.includes(id)
    : selection.kind !== "none" && selection.nodeId === id);

/** Follows a finger on the slide drawn in `host`, until the answer is called: a tap on words puts
 * the caret there, one elsewhere is the engine's press, and what moves scrolls. What is selected
 * already is the engine's from the start (a handle, a drag, a text selection), and so are two
 * fingers, which pinch. */
export function followFinger(host: HTMLElement, editor: PptxEditorInstance): () => void {
  /** The finger's press the engine hasn't heard of. */
  let held: PointerEvent | undefined;
  /** The first finger down is one it hasn't heard of, though it may be a swipe by now. */
  let unheard = false;
  let giving = false;
  const give = (press: PointerEvent, on = press.target) => {
    giving = true;
    on?.dispatchEvent(new PointerEvent("pointerdown", press));
    giving = false;
  };
  const under = (event: PointerEvent) => {
    const { currentSlide, zoom, selection } = editor.snapshot();
    const layout = editor.session?.layout(currentSlide);
    const stage = host.querySelector(".pptx-surface__stage")?.getBoundingClientRect();
    if (!layout || !stage?.width) return undefined;
    const scale = layout.slide.width / stage.width;
    const at = { x: (event.clientX - stage.left) * scale, y: (event.clientY - stage.top) * scale };
    return { layout, at, zoom, selection };
  };
  const down = (event: PointerEvent) => {
    if (giving || event.pointerType !== "touch") return;
    if (held) {
      // The first finger's press selects what is under it, which a pinch doesn't mean; nor does
      // it mean a button there, so the slide has it.
      give(held, host.querySelector(".pptx-surface__stage"));
      editor.setSelection({ kind: "none" });
      held = undefined;
      unheard = false;
      return;
    }
    if (!event.isPrimary) {
      // Beside a finger that swipes, a second alone would be a press of its own.
      if (unheard) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    unheard = false;
    const there = under(event);
    if (!there) return;
    const { layout, at, zoom, selection } = there;
    if (
      selection.kind !== "none" &&
      ((event.target as Element).closest(HANDLES) || holds(selection, hitItem(layout, at, zoom)))
    )
      return;
    // No mouse event follows it either, whose focus would take the keyboard away.
    event.preventDefault();
    event.stopPropagation();
    held = event;
    unheard = true;
  };
  /** A first finger beside the slide, as at the page's edge, is one the engine hasn't heard of. */
  const beside = (event: PointerEvent) => {
    if (event.isPrimary && !host.contains(event.target as Node))
      unheard = event.pointerType === "touch";
  };
  const move = (event: PointerEvent) => {
    if (held && Math.hypot(event.clientX - held.clientX, event.clientY - held.clientY) > SLOP)
      held = undefined;
  };
  const up = () => {
    const press = held;
    held = undefined;
    const there = press && under(press);
    if (!there) return;
    const caret = caretUnder(there.layout, there.at, there.zoom);
    if (!caret) return give(press);
    editor.setSelection(caret);
    editor.focus();
  };
  const cancel = () => {
    held = undefined;
  };
  /** Two fingers are never a scroll. */
  const pinch = (event: TouchEvent) => {
    if (event.touches.length > 1 && event.cancelable) event.preventDefault();
  };
  host.ownerDocument.addEventListener("pointerdown", beside, true);
  host.addEventListener("pointerdown", down, true);
  host.addEventListener("pointermove", move, true);
  host.addEventListener("pointerup", up, true);
  host.addEventListener("pointercancel", cancel, true);
  host.addEventListener("touchstart", pinch, { passive: false });
  return () => {
    host.ownerDocument.removeEventListener("pointerdown", beside, true);
    host.removeEventListener("pointerdown", down, true);
    host.removeEventListener("pointermove", move, true);
    host.removeEventListener("pointerup", up, true);
    host.removeEventListener("pointercancel", cancel, true);
    host.removeEventListener("touchstart", pinch);
  };
}
