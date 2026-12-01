// @vitest-environment jsdom
// A comment's gluons: a row each with its name and quark, folding open into its owner's box.
import { testGluons } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { CommentGluons } from "../ui/Comments.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const board = {
  quark: { id: "draw", installation: "draw-1", title: "Draw" },
  kind: "board",
  id: "b1",
  title: "Launch plan",
};

/** Matter's page as a window has it: the owner's box says whose it draws. */
const gluons = testGluons({
  Box: ({ gluon }) => <p>Box of {gluon.title}</p>,
});

it("shows each gluon a comment holds, opening into its owner's box", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(gluons.wrap(<CommentGluons gluons={[board]} />)));
  const row = [...container.querySelectorAll("button")].find((each) =>
    each.textContent?.includes("Launch plan"),
  );
  expect(row?.textContent).toContain("Draw");
  expect(container.textContent).not.toContain("Box of Launch plan");
  await act(async () => row?.click());
  expect(row?.getAttribute("aria-expanded")).toBe("true");
  expect(container.textContent).toContain("Box of Launch plan");
  await act(async () => root.unmount());
});
