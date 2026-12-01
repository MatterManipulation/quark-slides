// @vitest-environment jsdom
// Two-finger touch pinch zooms the slide around the fingers' midpoint, cancels any single-finger
// drag started by the first finger, clamps at ZOOM_MAX, and snaps back to `fit` when pinched out
// to or below the room's fitted scale (so room/orientation changes keep refitting).
import { describe, expect, test } from 'vitest';
import { buildPptx, para, run, shape } from '../../../../fixtures/builder.ts';
import { createPptxEditor } from '../pptx-editor.ts';
import { fitScale } from '../surface-view.ts';
import { ZOOM_MAX, ZOOM_MIN, pinchZoom } from '../zoom.ts';

const resizeCallbacks: Array<() => void> = [];
globalThis.ResizeObserver = class {
  readonly #cb: () => void;
  constructor(cb: () => void) {
    this.#cb = cb;
    resizeCallbacks.push(cb);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    const i = resizeCallbacks.indexOf(this.#cb);
    if (i >= 0) resizeCallbacks.splice(i, 1);
  }
} as unknown as typeof ResizeObserver;

const triggerResize = () => {
  for (const cb of [...resizeCallbacks]) cb();
};

const IN = 914_400;

function pointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  pointerId: number,
  clientX: number,
  clientY: number,
): PointerEvent {
  // jsdom does not implement PointerEvent constructor; MouseEvent + defined pointer fields matches.
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  return event as unknown as PointerEvent;
}

function sizeHost(host: HTMLElement, width: number, height: number): void {
  Object.defineProperty(host, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(host, 'clientHeight', { configurable: true, value: height });
  host.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: width, bottom: height, width, height }) as DOMRect;
}

describe('touch pinch-to-zoom on SlideSurface', () => {
  test('pinching in zooms past fit, clamps at ZOOM_MAX, snaps back to fit, and cancels any drag', async () => {
    const bytes = buildPptx({
      slides: [
        {
          layout: 'blank',
          shapes: shape({
            id: 2,
            name: 'Box',
            x: 2 * IN,
            y: 2 * IN,
            cx: 4 * IN,
            cy: 2 * IN,
            text: para(run('Pinch me')),
          }),
        },
      ],
    });
    const editor = createPptxEditor({ substitutes: false, zoom: 'fit' });
    await editor.load(bytes);

    // Phone upright room: 390 x 560, 12px padding each side -> 366 x 536 room.
    const host = document.createElement('div');
    sizeHost(host, 390, 560);
    document.body.append(host);

    editor.attach(host);
    const root = host.querySelector<HTMLElement>('.pptx-surface')!;
    const stage = host.querySelector<HTMLElement>('.pptx-surface__stage')!;
    root.style.paddingLeft = '12px';
    root.style.paddingRight = '12px';
    root.style.paddingTop = '12px';
    root.style.paddingBottom = '12px';
    triggerResize();

    const slide = { width: editor.snapshot().slideWidth, height: editor.snapshot().slideHeight };
    const uprightFit = fitScale({ width: 390 - 24, height: 560 - 24 }, slide);
    expect(editor.snapshot().fitZoom).toBe(true);
    expect(editor.snapshot().zoom).toBeCloseTo(uprightFit, 3);

    const revBefore = editor.session!.store.revision;

    // Two fingers land 100 px apart on the slide stage (first finger starts a shape press).
    stage.dispatchEvent(pointer('pointerdown', 1, 145, 280));
    stage.dispatchEvent(pointer('pointerdown', 2, 245, 280));

    // Spread fingers to 250 px apart (2.5x): zoom increases and leaves fitZoom.
    document.dispatchEvent(pointer('pointermove', 1, 70, 280));
    document.dispatchEvent(pointer('pointermove', 2, 320, 280));
    expect(editor.snapshot().fitZoom).toBe(false);
    expect(editor.snapshot().zoom).toBeCloseTo(uprightFit * 2.5, 2);

    // Spread very wide: clamps at ZOOM_MAX.
    document.dispatchEvent(pointer('pointermove', 1, -1000, 280));
    document.dispatchEvent(pointer('pointermove', 2, 2000, 280));
    expect(editor.snapshot().zoom).toBe(ZOOM_MAX);
    expect(editor.snapshot().fitZoom).toBe(false);

    // Pinch back together to 80 px (below fit): snaps cleanly back to fitZoom = true.
    document.dispatchEvent(pointer('pointermove', 1, 155, 280));
    document.dispatchEvent(pointer('pointermove', 2, 235, 280));
    expect(editor.snapshot().fitZoom).toBe(true);
    expect(editor.snapshot().zoom).toBeCloseTo(uprightFit, 3);

    // Lift both fingers: no accidental shape edit happened.
    document.dispatchEvent(pointer('pointerup', 1, 155, 280));
    document.dispatchEvent(pointer('pointerup', 2, 235, 280));
    expect(editor.session!.store.revision).toBe(revBefore);

    // Rotating to phone sideways (rail room: 640 x 320) still refits automatically because fitZoom is true.
    sizeHost(host, 640, 320);
    triggerResize();
    const railFit = fitScale({ width: 640 - 24, height: 320 - 24 }, slide);
    expect(editor.snapshot().fitZoom).toBe(true);
    expect(editor.snapshot().zoom).toBeCloseTo(railFit, 3);

    editor.destroy();
    host.remove();
  });

  test('pinchZoom respects fit snap, starting below fit, and ZOOM_MIN/ZOOM_MAX bounds', () => {
    // At fit, tiny jitter or pinching out snaps to fit; pinching in scales past fit.
    expect(pinchZoom(0.4, 1.01, 0.4)).toBe('fit');
    expect(pinchZoom(0.4, 0.7, 0.4)).toBe('fit');
    expect(pinchZoom(0.4, 2, 0.4)).toBeCloseTo(0.8, 5);
    expect(pinchZoom(0.4, 20, 0.4)).toBe(ZOOM_MAX);
    // Starting below fit (zoomed out via menu): pinching in moves smoothly without jumping to fit.
    expect(pinchZoom(0.25, 1.5, 0.8)).toBeCloseTo(0.375, 5);
    expect(pinchZoom(0.25, 0.2, 0.8)).toBe(ZOOM_MIN);
  });
});
