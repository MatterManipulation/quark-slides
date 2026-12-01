// @vitest-environment jsdom
// Presenter view accepts touch swipes and taps on the current slide, matching the slide show.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { testClient, testPeers, testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { readPptx, writePptx } from "../engine/core/src/store/index.ts";
import type { Library } from "../src/model.js";
import { Decks } from "../src/service.js";
import { PresenterPlace } from "../ui/Present.js";
import { views } from "../ui/views.js";

vi.mock("../ui/painter.js", () => ({
  paintedSlide: async () => document.createElementNS("http://www.w3.org/2000/svg", "svg"),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const threeSlideDeck = () => {
  const blank = new Uint8Array(readFileSync(join(import.meta.dirname, "../assets/blank.pptx")));
  const read = readPptx(blank);
  if (!read.ok) throw new Error("blank reads");
  const store = openStore(read.pkg);
  createStoreAutomationHost(store).execute({
    operations: [{ op: "addSlide" }, { op: "addSlide" }, { op: "addSlide" }],
  });
  return writePptx(packageForSave(store.package));
};

it("Presenter view advances and goes back on swipes and taps on the current slide", async () => {
  const bytes = threeSlideDeck();
  vi.stubGlobal("fetch", async () => new Response(bytes));

  const at = "2026-11-27T00:00:00.000Z";
  const library: Library = {
    decks: [
      {
        id: "d1",
        name: "Demo",
        at,
        updatedAt: at,
        slideCount: 3,
        versions: [{ n: 1, at, by: "person", reason: "created", changedSlides: [] }],
      },
    ],
    comments: [],
  };
  const port = testWindowPort();
  port.on(Decks.source, () => ({ epoch: "e1", path: "/deck.pptx" }));
  port.set(Decks.state, library);
  port.set(Decks.deck, { epoch: "e1", revision: 0, changes: [] }, { deck: "d1" });

  const client = testClient({
    fileUrl: (path: string) => `local-file://${path}`,
  });
  const peers = testPeers([{ name: "This computer", port }], { views });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(peers.window(<PresenterPlace client={client} params={{ id: "d1" }} />).element);
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  expect(container.textContent).toContain("Slide 1 of 3");
  const now = container.querySelector<HTMLElement>(".slides-presenter-now");
  if (!now) throw new Error("expected .slides-presenter-now");
  now.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 360, bottom: 202, width: 360, height: 202 }) as DOMRect;

  // Swipe left -> Slide 2 of 3.
  await act(async () => {
    now.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 280, clientY: 100 }));
    now.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 120, clientY: 102 }));
  });
  expect(container.textContent).toContain("Slide 2 of 3");

  // Swipe right -> Slide 1 of 3.
  await act(async () => {
    now.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }));
    now.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 260, clientY: 98 }));
  });
  expect(container.textContent).toContain("Slide 1 of 3");

  // Tap right two-thirds -> Slide 2 of 3 (pointerdown + pointerup + click, as a real tap).
  await act(async () => {
    now.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 260, clientY: 100 }));
    now.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 260, clientY: 100 }));
    now.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 260, clientY: 100 }));
  });
  expect(container.textContent).toContain("Slide 2 of 3");

  // Tap left third -> Slide 1 of 3.
  await act(async () => {
    now.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 60, clientY: 100 }));
    now.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 60, clientY: 100 }));
    now.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 60, clientY: 100 }));
  });
  expect(container.textContent).toContain("Slide 1 of 3");

  await act(async () => root.unmount());
  container.remove();
});
