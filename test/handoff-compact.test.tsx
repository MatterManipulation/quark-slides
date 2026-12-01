// @vitest-environment jsdom
// Compact HandOff on small rooms: one icon button with a small state mark in the top row,
// its words and actions in a popover that stays clear of the deck name.
import { testPeers, testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { DeckRecord } from "../src/model.js";
import { HandOff } from "../ui/HandOff.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = "2026-11-27T00:00:00.000Z";
const baseDeck: DeckRecord = {
  id: "d1",
  name: "Untitled deck",
  at,
  updatedAt: at,
  slideCount: 1,
  versions: [{ n: 1, at, by: "person", reason: "created", changedSlides: [] }],
};

it("compact HandOff when handed renders only an icon button with a mark, and shows words and Take back in a popover", async () => {
  const port = testWindowPort();
  const peers = testPeers([{ name: "This computer", port }], { views });
  const handed: DeckRecord = {
    ...baseDeck,
    handoff: { at: new Date(Date.now() - 30_000).toISOString() },
  };

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      peers.window(<HandOff deck={handed} openComments={1} selected={undefined} compact />).element,
    );
  });

  // In the top row itself, no bulky "Not picked up yet" or "Take back" text crowds the deck name.
  expect(container.textContent?.trim()).toBe("");
  const trigger = container.querySelector<HTMLButtonElement>("button");
  expect(trigger).not.toBeNull();
  expect(container.querySelector(".slides-handoff-mark")).not.toBeNull();

  // Pressing the icon button opens the popover with the status words and Take back.
  await act(async () => trigger?.click());
  const dialog = container.querySelector('[role="dialog"]');
  if (!dialog) throw new Error("expected popover dialog");
  expect(dialog.textContent).toContain("Not picked up yet");
  const takeBack = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === "Take back",
  );
  expect(takeBack).toBeDefined();
  await act(async () => takeBack?.click());
  expect(port.calls.some((c) => c.member === "takeBack")).toBe(true);

  await act(async () => root.unmount());
  container.remove();
});

it("compact HandOff when not handed shows a popover with the reason when no comments exist, or Hand to agent when ready", async () => {
  const port = testWindowPort();
  const peers = testPeers([{ name: "This computer", port }], { views });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      peers.window(<HandOff deck={baseDeck} openComments={0} selected={undefined} compact />)
        .element,
    );
  });
  expect(container.textContent?.trim()).toBe("");
  const trigger = container.querySelector<HTMLButtonElement>("button");
  expect(trigger?.disabled).toBe(false);
  await act(async () => trigger?.click());
  expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
    "Comment on what should change first",
  );

  await act(async () => {
    root.render(
      peers.window(<HandOff deck={baseDeck} openComments={2} selected={undefined} compact />)
        .element,
    );
  });
  const dialog = container.querySelector('[role="dialog"]');
  const handBtn = [...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (b) => b.textContent?.trim() === "Hand to agent",
  );
  expect(handBtn).toBeDefined();
  await act(async () => handBtn?.click());
  expect(port.calls.some((c) => c.member === "handOff")).toBe(true);

  await act(async () => root.unmount());
  container.remove();
});
