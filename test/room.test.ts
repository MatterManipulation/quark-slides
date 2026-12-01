// Where the deck's parts go, by the room the window has across and down.
import { describe, expect, it } from "vitest";
import { compactHandOff, layoutFor, nextLayout } from "../ui/room.js";

/** The deck window's room on each device, as Matter leaves it (its title pill, the system bars). */
const ROOMS = {
  phoneSideways: { width: 825, height: 334 },
  smallPhoneSideways: { width: 692, height: 288 },
  phoneUpright: { width: 390, height: 700 },
  shortDesktop: { width: 1200, height: 430 },
  desktop: { width: 1440, height: 860 },
  narrowDesktop: { width: 720, height: 860 },
} as const;

describe("layoutFor", () => {
  it("puts the slides in a rail beside the slide when the room is short and wide", () => {
    expect(layoutFor(ROOMS.phoneSideways, true)).toBe("rail");
    expect(layoutFor(ROOMS.smallPhoneSideways, true)).toBe("rail");
    expect(layoutFor(ROOMS.shortDesktop, false)).toBe("rail");
  });

  it("puts the slides in a strip under the slide when the room is narrow and tall", () => {
    expect(layoutFor(ROOMS.phoneUpright, true)).toBe("strip");
    expect(layoutFor(ROOMS.narrowDesktop, false)).toBe("strip");
  });

  it("keeps the slide list at the side in a room with both", () => {
    expect(layoutFor(ROOMS.desktop, false)).toBe("side");
  });

  it("follows the room when a phone turns", () => {
    const upright = { width: 390, height: 760 };
    const sideways = { width: upright.height, height: upright.width };
    expect(layoutFor(upright, true)).toBe("strip");
    expect(layoutFor(sideways, true)).toBe("rail");
  });

  it("gives a compact page that is neither short nor narrow the strip, never a drawer", () => {
    // A tablet upright: one window fills Matter's page, whose side list would cover the slide.
    expect(layoutFor({ width: 820, height: 1100 }, true)).toBe("strip");
  });

  it("decides a short room by its height, whatever its width", () => {
    expect(layoutFor({ width: 1600, height: 519 }, false)).toBe("rail");
    expect(layoutFor({ width: 1600, height: 520 }, false)).toBe("side");
  });

  it("gives a short room that is also narrower than tall the strip", () => {
    // Taller than wide, a strip under the slide leaves it more room than a rail beside it.
    expect(layoutFor({ width: 300, height: 400 }, false)).toBe("strip");
  });
});

describe("nextLayout", () => {
  // An Android phone upright, and the same with its keyboard up: wider than tall, and short.
  const upright = { width: 360, height: 620 };
  const keyboardUp = { width: 360, height: 330 };

  it("keeps the layout while the person types, whatever the keyboard leaves", () => {
    expect(nextLayout("strip", keyboardUp, true, true)).toBe("strip");
  });

  it("follows the room again once nobody types", () => {
    expect(nextLayout("strip", keyboardUp, true, false)).toBe("rail");
    expect(nextLayout("rail", upright, true, false)).toBe("strip");
  });

  it("lays out a room seen for the first time, typing or not", () => {
    expect(nextLayout(undefined, upright, true, true)).toBe("strip");
  });
});

describe("compactHandOff", () => {
  it("turns Hand to agent into an icon+popover on phones, short rails, and narrow tiles, not wide rooms", () => {
    expect(compactHandOff(ROOMS.phoneUpright, true)).toBe(true);
    expect(compactHandOff(ROOMS.phoneSideways, true)).toBe(true);
    expect(compactHandOff(ROOMS.smallPhoneSideways, true)).toBe(true);
    expect(compactHandOff(ROOMS.shortDesktop, false)).toBe(true);
    expect(compactHandOff({ width: 500, height: 860 }, false)).toBe(true);
    expect(compactHandOff(ROOMS.narrowDesktop, false)).toBe(false);
    expect(compactHandOff(ROOMS.desktop, false)).toBe(false);
  });
});
