// The format bar sits off the box a thing covers as drawn, turned by its rotation.
import { expect, it } from "vitest";
import { placeColours, turnedBox } from "../ui/FormatBar.js";

it("takes a turned thing's drawn box, not its unturned one", () => {
  const wide = { x: 100, y: 400, cx: 800, cy: 100, rot: 0 };
  expect(turnedBox(wide)).toEqual({ x: 100, y: 400, cx: 800, cy: 100 });
  // Turned a quarter, the wide bar stands tall: its top is 350 higher.
  const stood = turnedBox({ ...wide, rot: 90 });
  expect(stood.y).toBeCloseTo(50);
  expect(stood.cy).toBeCloseTo(800);
  expect(stood.x).toBeCloseTo(450);
});

it("clamps the colour popover inside the window bounds horizontally and flips above near the bottom", () => {
  const bounds = { left: 0, top: 0, right: 720, bottom: 600 };
  const panel = { width: 223, height: 140 };
  // Near right edge: shifts left so right edge lands at 720 - 8 = 712.
  const rightAnchor = { left: 610, top: 200, right: 636, bottom: 226 };
  const shifted = placeColours(rightAnchor, { left: 610, top: 200 }, panel, bounds);
  expect(610 + shifted.left + panel.width).toBe(712);
  expect(200 + shifted.top).toBe(232);

  // Near bottom edge: flips above anchor.
  const bottomAnchor = { left: 200, top: 520, right: 226, bottom: 546 };
  const flipped = placeColours(bottomAnchor, { left: 200, top: 520 }, panel, bounds);
  expect(520 + flipped.top + panel.height).toBe(514);
});
