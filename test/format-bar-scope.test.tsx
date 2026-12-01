// @vitest-environment jsdom
// FormatBar labels match what the engine does at a collapsed caret: inside a word it formats
// the word immediately; at a word edge or in space it arms for what you type next.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { createPptxEditor } from "../engine/core/src/editor/pptx-editor.ts";
import { buildPptx, para, run, shape } from "../engine/fixtures/builder.ts";
import { FormatBar } from "../ui/FormatBar.js";
import type { OpenDeck } from "../ui/open-deck.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IN = 914_400;

it("labels Bold without the next-typed suffix when the caret sits inside a word, and keeps it at a word edge", async () => {
  const bytes = buildPptx({
    slides: [
      {
        layout: "blank",
        shapes: shape({
          id: 2,
          name: "Title",
          x: IN,
          y: IN,
          cx: 4 * IN,
          cy: IN,
          text: para(run("Hello world")),
        }),
      },
    ],
  });
  const editor = createPptxEditor({ substitutes: false });
  await editor.load(bytes);
  const nodeId = editor.snapshot().shapes?.[0]?.nodeId;
  if (!nodeId) throw new Error("expected a shape");

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const box = { left: 0, top: 0, width: 960, height: 540, points: 1 };
  const open = { editor } as unknown as OpenDeck;

  // Caret inside "Hello" (He|llo): engine bolds the word, so Bold must not say "for what you type next".
  editor.setSelection({
    kind: "text",
    nodeId,
    anchor: { paragraph: 0, offset: 2 },
    focus: { paragraph: 0, offset: 2 },
  });
  const inside = editor.snapshot();
  await act(async () =>
    root.render(<FormatBar open={open} snapshot={inside} box={box} replacePicture={() => {}} />),
  );
  expect(container.querySelector('button[aria-label="Bold"]')).not.toBeNull();
  expect(container.querySelector('button[aria-label="Bold, for what you type next"]')).toBeNull();

  // Caret at the end of "Hello" (Hello|): engine arms the format for what you type next.
  editor.setSelection({
    kind: "text",
    nodeId,
    anchor: { paragraph: 0, offset: 5 },
    focus: { paragraph: 0, offset: 5 },
  });
  const edge = editor.snapshot();
  await act(async () =>
    root.render(<FormatBar open={open} snapshot={edge} box={box} replacePicture={() => {}} />),
  );
  expect(
    container.querySelector('button[aria-label="Bold, for what you type next"]'),
  ).not.toBeNull();

  await act(async () => root.unmount());
  container.remove();
  editor.destroy();
});

it("keeps the 60-swatch text colour picker inside a 720 px workspace when opened near the right edge", async () => {
  const bytes = buildPptx({
    slides: [
      {
        layout: "blank",
        shapes: shape({
          id: 2,
          name: "RightBox",
          x: 6 * IN,
          y: IN,
          cx: 3 * IN,
          cy: IN,
          text: para(run("Edge text")),
        }),
      },
    ],
  });
  const editor = createPptxEditor({ substitutes: false });
  await editor.load(bytes);
  const nodeId = editor.snapshot().shapes?.[0]?.nodeId;
  if (!nodeId) throw new Error("expected a shape");
  editor.setSelection({ kind: "shapes", nodeIds: [nodeId] });
  const snap = editor.snapshot();

  const workspace = document.createElement("div");
  workspace.className = "slides-workspace";
  workspace.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 720, bottom: 860, width: 720, height: 860 }) as DOMRect;
  document.body.append(workspace);
  const root = createRoot(workspace);
  const box = { left: 40, top: 200, width: 640, height: 360, points: 640 / 720 };
  const open = { editor } as unknown as OpenDeck;

  await act(async () =>
    root.render(<FormatBar open={open} snapshot={snap} box={box} replacePicture={() => {}} />),
  );

  const colourBtn = workspace.querySelector<HTMLButtonElement>('button[aria-label="Text colour"]');
  if (!colourBtn) throw new Error("expected Text colour button");
  const wrap = colourBtn.closest<HTMLElement>(".slides-colour-at");
  if (!wrap) throw new Error("expected .slides-colour-at");
  // Simulate the colour button sitting near the right edge of the 720 px window.
  const btnRect = {
    left: 610,
    top: 260,
    right: 636,
    bottom: 286,
    width: 26,
    height: 26,
  } as DOMRect;
  colourBtn.getBoundingClientRect = () => btnRect;
  wrap.getBoundingClientRect = () => btnRect;

  // Mock offsetWidth/offsetHeight on the popover panel once mounted.
  const origOffsetW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
  const origOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return this.classList?.contains("slides-colours") ? 223 : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("slides-colours") ? 140 : 0;
    },
  });
  try {
    await act(async () => colourBtn.click());
    const panel = workspace.querySelector<HTMLElement>(".slides-colours");
    if (!panel) throw new Error("expected .slides-colours popover");
    const leftOffset = Number.parseFloat(panel.style.left);
    expect(Number.isFinite(leftOffset)).toBe(true);
    // Screen right edge of the 223 px popover must stay inside 720 - 8 = 712 px.
    expect(btnRect.left + leftOffset + 223).toBeLessThanOrEqual(712);
    expect(btnRect.left + leftOffset).toBeGreaterThanOrEqual(8);
  } finally {
    if (origOffsetW) Object.defineProperty(HTMLElement.prototype, "offsetWidth", origOffsetW);
    if (origOffsetH) Object.defineProperty(HTMLElement.prototype, "offsetHeight", origOffsetH);
  }

  await act(async () => root.unmount());
  workspace.remove();
  editor.destroy();
});
