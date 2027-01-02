import { useEffect, useRef, useState } from "react";

/** The left edge over a slide alone, where a finger that goes across is the page's, for Back:
 * Matter leaves one to whatever is scrolled across under it, as the slides are from the second on,
 * so this lies beside them and not in them. A tap here is given to what it covers. It is for a
 * finger alone: while one that came down elsewhere is down, the edge is the slide's, as for a
 * pinch. */
export function PageEdge() {
  const edge = useRef<HTMLSpanElement>(null);
  const pressed = useRef<PointerEvent>(undefined);
  const [away, setAway] = useState(false);
  useEffect(() => {
    /** The fingers down since one came down elsewhere. */
    const fingers = new Set<number>();
    const down = ({ pointerType, pointerId, isPrimary, target }: PointerEvent) => {
      // One it has is `followFinger`'s, giving the engine the press it held.
      if (pointerType !== "touch" || fingers.has(pointerId)) return;
      if (isPrimary) fingers.clear();
      // With a second finger it is no tap.
      else pressed.current = undefined;
      if (isPrimary ? target !== edge.current : fingers.size > 0) fingers.add(pointerId);
      setAway(fingers.size > 0);
    };
    const up = ({ pointerId }: PointerEvent) => {
      if (fingers.delete(pointerId)) setAway(fingers.size > 0);
    };
    document.addEventListener("pointerdown", down, true);
    // Heard last, as such a press is given while its finger lifts too.
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
    };
  }, []);
  return (
    <span
      ref={edge}
      className="slides-edge"
      // Let go of, it stays on the page: come back as a finger lifts from a button, it would be
      // something new to press, and an iPhone then takes the tap for a hover, with no click.
      style={away ? { pointerEvents: "none" } : undefined}
      aria-hidden="true"
      onPointerDown={(event) => {
        // No mouse event follows, whose focus would take the keyboard away.
        event.preventDefault();
        pressed.current = event.nativeEvent;
      }}
      onClick={({ currentTarget, clientX, clientY, nativeEvent }) => {
        const press = pressed.current;
        const covered = document
          .elementsFromPoint(clientX, clientY)
          .find((each) => each !== currentTarget);
        if (!press || !covered) return;
        covered.dispatchEvent(new PointerEvent("pointerdown", press));
        covered.dispatchEvent(new PointerEvent("pointerup", press));
        covered.dispatchEvent(new MouseEvent("click", nativeEvent));
      }}
    />
  );
}
