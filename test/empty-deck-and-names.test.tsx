// @vitest-environment jsdom
// A 0-slide deck shows no zoom control; a deck's name in the Decks list wraps to two lines before cutting.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { createPptxEditor } from "../engine/core/src/editor/pptx-editor.ts";
import { buildPptx } from "../engine/fixtures/builder.ts";
import type { OpenDeck } from "../ui/open-deck.js";
import { Stage, ZoomMenu } from "../ui/Stage.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

it("hides the zoom toolbar and compact zoom menu on a 0-slide deck and shows them once a slide exists", async () => {
  const emptyBytes = buildPptx({ slides: [] });
  const oneSlideBytes = buildPptx({ slides: [{ layout: "blank", shapes: "" }] });

  const editor = createPptxEditor({ substitutes: false });
  await editor.load(emptyBytes);
  const emptySnap = editor.snapshot();
  expect(emptySnap.slides).toHaveLength(0);

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const open = { editor } as unknown as OpenDeck;

  await act(async () =>
    root.render(
      <>
        <Stage
          open={open}
          snapshot={emptySnap}
          readOnly={false}
          zoom
          hearKey={() => false}
          drawing={false}
          onRegion={() => {}}
          over={() => null}
        />
        <ZoomMenu open={open} snapshot={emptySnap} />
      </>,
    ),
  );
  expect(container.querySelector('[role="toolbar"][aria-label="Zoom"]')).toBeNull();
  expect(container.querySelector('button[aria-label^="Zoom"]')).toBeNull();

  await editor.load(oneSlideBytes);
  const oneSnap = editor.snapshot();
  expect(oneSnap.slides).toHaveLength(1);
  await act(async () =>
    root.render(
      <>
        <Stage
          open={open}
          snapshot={oneSnap}
          readOnly={false}
          zoom
          hearKey={() => false}
          drawing={false}
          onRegion={() => {}}
          over={() => null}
        />
        <ZoomMenu open={open} snapshot={oneSnap} />
      </>,
    ),
  );
  expect(container.querySelector('[role="toolbar"][aria-label="Zoom"]')).not.toBeNull();
  expect(container.querySelector('button[aria-label^="Zoom "]')).not.toBeNull();

  await act(async () => root.unmount());
  container.remove();
  editor.destroy();
});

it("wraps a deck card's name to two lines before truncating", () => {
  const css = readFileSync(join(import.meta.dirname, "../ui/styles/window.css"), "utf8");
  const style = document.createElement("style");
  style.textContent = css;
  const button = document.createElement("button");
  button.className = "slides-deck-name";
  button.textContent = "A very long quarterly presentation title that wraps across two lines";
  document.head.append(style);
  document.body.append(button);
  try {
    const computed = getComputedStyle(button);
    expect(computed.whiteSpace).not.toBe("nowrap");
    expect(computed.overflow).toBe("hidden");
    const rules = [...(style.sheet?.cssRules ?? [])].filter(
      (r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText === ".slides-deck-name",
    );
    expect(rules.length).toBeGreaterThan(0);
    const ruleText = rules.map((r) => r.cssText).join("\n");
    expect(ruleText).toContain("line-clamp: 2");
  } finally {
    button.remove();
    style.remove();
  }
});
