/** Where the deck's slide list goes, by the room the deck has:
 * - `side`: a list beside the slide, the window's sidebar (room both across and down);
 * - `strip`: a row under the slide (narrow and tall: a phone upright, a narrow window);
 * - `rail`: a narrow column beside the slide, with the deck's row one compact line and notes and
 *   zoom off the stage (short and wide: a phone on its side, a short window), so the slide has
 *   all the height there is. */
export type Layout = "side" | "strip" | "rail";

/** Below this height a room wider than tall is short: a band under the slide (notes, a strip)
 * would leave the slide less than half of it. */
export const SHORT = 520;

/** At this width and below, a list beside the slide would squeeze it: the strip goes under. */
export const NARROW = 760;

/** At this width and below (or on a compact page or short rail), the top row has no room for a
 * worded Hand to agent button or its handed-off text: it becomes an icon with its words in a
 * popover. */
export const TIGHT = 560;

/** Whether the hand-off control in the deck's top row should be a compact icon button with its
 * words in a popover. */
export function compactHandOff(room: { width: number; height: number }, compact: boolean): boolean {
  return compact || room.width <= TIGHT || layoutFor(room, compact) === "rail";
}

/** The layout for a room `width` by `height` CSS pixels; `compact` when Matter's page is a
 * phone's (one window fills it), where a side list would open as a drawer over the slide. */
export function layoutFor(room: { width: number; height: number }, compact: boolean): Layout {
  if (room.height < SHORT && room.width > room.height) return "rail";
  if (compact || room.width <= NARROW) return "strip";
  return "side";
}

/** The layout after the room changes to `room`: while the person types (a field in the deck has
 * the focus), the one `now` stays, so a keyboard rising over a phone upright never moves the field
 * being typed in to another place. */
export function nextLayout(
  now: Layout | undefined,
  room: { width: number; height: number },
  compact: boolean,
  typing: boolean,
): Layout {
  return now !== undefined && typing ? now : layoutFor(room, compact);
}
