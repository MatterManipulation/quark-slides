import { useRef } from "react";

/** The left edge over a slide alone, where a finger that goes across is the page's, for Back:
 * Matter leaves one to whatever is scrolled across under it, as the slides are from the second on,
 * so this lies beside them and not in them. A tap here is given to what it covers. */
export function PageEdge() {
  const pressed = useRef<PointerEvent>(undefined);
  return (
    <span
      className="slides-edge"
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
