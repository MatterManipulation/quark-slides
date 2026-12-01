// The fitted zoom: the whole slide inside the room the surface has, whatever its shape.

import { describe, expect, test } from 'vitest';
import { fitScale } from '../surface-view.ts';

/** A 16:9 slide, 1280 x 720 px at 100 %. */
const WIDE = { width: 12_192_000, height: 6_858_000 };
/** A 4:3 slide, 960 x 720 px at 100 %. */
const FOUR_THREE = { width: 9_144_000, height: 6_858_000 };

/** The slide's drawn size at `zoom`, in px. */
const drawn = (slide: typeof WIDE, zoom: number) => ({
  width: (slide.width / 9_525) * zoom,
  height: (slide.height / 9_525) * zoom,
});

describe('fitScale', () => {
  test('a wide room fits the slide to its height', () => {
    // A phone held sideways: 800 x 300 of room.
    const zoom = fitScale({ width: 800, height: 300 }, WIDE);
    expect(drawn(WIDE, zoom).height).toBeCloseTo(300);
    expect(drawn(WIDE, zoom).width).toBeLessThanOrEqual(800);
  });

  test('a tall room fits the slide to its width', () => {
    // A phone held upright: 366 x 500 of room.
    const zoom = fitScale({ width: 366, height: 500 }, WIDE);
    expect(drawn(WIDE, zoom).width).toBeCloseTo(366);
    expect(drawn(WIDE, zoom).height).toBeLessThanOrEqual(500);
  });

  test('a short room keeps the whole slide in it, however short', () => {
    // A stage squeezed by bands around it: 120 px tall. A floor would cut the slide off.
    for (const height of [120, 60, 20]) {
      const zoom = fitScale({ width: 800, height }, WIDE);
      expect(drawn(WIDE, zoom).height).toBeLessThanOrEqual(height + 0.001);
      expect(drawn(WIDE, zoom).height).toBeCloseTo(height);
    }
  });

  test('the slide shape decides which side binds', () => {
    const room = { width: 640, height: 480 };
    expect(drawn(FOUR_THREE, fitScale(room, FOUR_THREE)).height).toBeCloseTo(480);
    expect(drawn(WIDE, fitScale(room, WIDE)).width).toBeCloseTo(640);
  });

  test('a room with nothing left still answers a zoom that draws', () => {
    const zoom = fitScale({ width: 0, height: -10 }, WIDE);
    expect(zoom).toBeGreaterThan(0);
    expect(Number.isFinite(zoom)).toBe(true);
  });
});
