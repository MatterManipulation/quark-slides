// @vitest-environment jsdom
// The versions panel: a restore the person declined says nothing; each Restore names its version.
import { Declined } from "@matter/sdk";
import { testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import type { DeckRecord } from "../src/model.js";
import { Decks } from "../src/service.js";
import { said, Versions } from "../ui/Versions.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = "2026-11-26T10:00:00.000Z";
const deck: DeckRecord = {
  id: "d1",
  name: "Plan",
  at,
  updatedAt: at,
  slideCount: 1,
  versions: [
    { n: 1, at, by: "person", reason: "created", changedSlides: [] },
    { n: 2, at, by: "person", reason: "asked", changedSlides: [] },
    { n: 3, at, by: "person", reason: "asked", changedSlides: [] },
  ],
};

const drawn = async (error: { code: string; message: string }) => {
  const run = testWindowPort();
  run.fail(Decks.restore, error);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      run.window(<Versions deck={deck} comparing={undefined} onCompare={() => {}} />).element,
    ),
  );
  const restore = (n: number) =>
    container.querySelector<HTMLButtonElement>(`[aria-label="Restore version ${n}"]`);
  return { container, restore, done: () => act(async () => root.unmount()) };
};

it("names each Restore by its version", async () => {
  const { restore, done } = await drawn({ code: "DECLINED", message: "Declined." });
  expect(restore(1)).not.toBeNull();
  expect(restore(2)).not.toBeNull();
  expect(restore(3)).toBeNull();
  await done();
});

it("says nothing when the person declined restoring, and any other failure", () => {
  // As the kit's Declined arrives from Person.confirm's No.
  expect(said(new Declined({}))).toBeUndefined();
  const gone = { code: "VERSION_NOT_FOUND", message: "There is no version 2 of that deck." };
  expect(said(gone)).toBe(gone);
});
