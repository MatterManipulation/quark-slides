// @vitest-environment jsdom
// Notices that are no state: a failure put away by its close, or going by itself after a few
// seconds; the part of a slide being commented on, drawn while the comment is written; and a
// hand-off nobody picks up, said rather than waited on with dots.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { resolveSlide } from "../engine/core/src/cascade/index.ts";
import { collaborationPort } from "../engine/core/src/editor/modules.ts";
import { presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import type { CommentRecord, HandoffRecord } from "../src/model.js";
import { Pins } from "../ui/Comments.js";
import { Said } from "../ui/DeckPlace.js";
import { Dismissable, FLEETING_MS } from "../ui/Dismissable.js";
import { UNHEARD_MS, useUnheard } from "../ui/HandOff.js";
import type { OpenDeck } from "../ui/open-deck.js";
import { DeckReplica, UNDO_REFUSED } from "../ui/replica.js";
import { drawingIdOf, thingBoxes } from "../ui/use-deck.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A failure line kept in the test's own state, as the window keeps one. */
const shown = async (fleeting: boolean) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let problem: { message: string } | undefined = { message: "That isn't a PowerPoint deck." };
  const draw = () =>
    root.render(
      <Dismissable
        problem={problem}
        fleeting={fleeting}
        dismiss={() => {
          problem = undefined;
          draw();
        }}
      />,
    );
  await act(async () => draw());
  return { container, root };
};

it("a fleeting notice goes by itself after a few seconds", async () => {
  const { container, root } = await shown(true);
  expect(container.textContent).toContain("That isn't a PowerPoint deck.");
  await act(async () => vi.advanceTimersByTime(FLEETING_MS - 100));
  expect(container.textContent).toContain("That isn't a PowerPoint deck.");
  await act(async () => vi.advanceTimersByTime(200));
  expect(container.textContent).toBe("");
  await act(async () => root.unmount());
});

it("a notice is put away by its close, and one that isn't fleeting stays until then", async () => {
  const { container, root } = await shown(false);
  await act(async () => vi.advanceTimersByTime(FLEETING_MS * 3));
  expect(container.textContent).toContain("That isn't a PowerPoint deck.");
  const close = container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
  await act(async () => close?.click());
  expect(container.textContent).toBe("");
  await act(async () => root.unmount());
});

it("the part of the slide a comment is being written on stays drawn", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const box = { left: 0, top: 0, width: 960, height: 540, points: 1 };
  const draw = (marked?: { left: number; top: number; width: number; height: number }) =>
    root.render(
      <Pins
        comments={[]}
        box={box}
        things={new Map()}
        picked={undefined}
        marked={marked}
        onPick={() => {}}
      />,
    );
  await act(async () => draw({ left: 100, top: 50, width: 200, height: 80 }));
  const region = container.querySelector<HTMLElement>("[data-marked]");
  expect(region?.style.left).toBe("100px");
  expect(region?.style.width).toBe("200px");
  await act(async () => draw(undefined));
  expect(container.querySelector("[data-marked]")).toBeNull();
  await act(async () => root.unmount());
});

it("a comment's dot sits on its thing inside a scaled group in a group", async () => {
  const file = readFileSync(join(import.meta.dirname, "../assets/blank.pptx"));
  const parsed = readPptx(new Uint8Array(file));
  if (!parsed.ok) throw new Error("blank deck failed to parse");
  const store = openStore(parsed.pkg);
  const dot = (left: number, top: number) => ({
    op: "addShape" as const,
    container: { result: 0 },
    shape: { kind: "geometric" as const, geometry: "rect" },
    box: { left, top, width: 100, height: 100 },
  });
  const done = createStoreAutomationHost(store).execute({
    operations: [
      { op: "addSlide" },
      dot(100, 100),
      dot(300, 300),
      dot(500, 300),
      { op: "group", shapes: [{ result: 1 }, { result: 2 }] },
      { op: "group", shapes: [{ result: 4 }, { result: 3 }] },
      // 500 × 300 at 100, 100 becomes 250 × 150 at 200, 50: all in it halves.
      {
        op: "setShape",
        shape: { result: 5 },
        props: { left: 200, top: 50, width: 250, height: 150 },
      },
      { op: "readShape", shape: { result: 2 } },
    ],
  });
  if (!done.ok) throw new Error(JSON.stringify(done.results));
  const read = done.results.at(-1);
  if (read?.status !== "ok" || read.value.kind !== "shape") throw new Error("no shape");
  const { id, left, top, width } = read.value.shape;
  expect([left, top, width]).toEqual([300, 150, 50]);
  const comment: CommentRecord = {
    id: "c",
    deck: "d",
    version: 1,
    slide: "256",
    thing: id,
    body: "Here",
    by: "Planner",
    at: "2026-11-27T00:00:00.000Z",
    status: "open",
    replies: [],
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <Pins
        comments={[comment]}
        box={{ left: 0, top: 0, width: 960, height: 540, points: 1 }}
        things={thingBoxes(store.package, 0)}
        picked={undefined}
        marked={undefined}
        onPick={() => {}}
      />,
    ),
  );
  const pin = container.querySelector<HTMLElement>(".slides-pin");
  expect([pin?.style.left, pin?.style.top]).toEqual(["350px", "150px"]);
  await act(async () => root.unmount());
});

it("a comment on what is selected is on it in a group too, and on a group itself", async () => {
  const file = readFileSync(join(import.meta.dirname, "../assets/blank.pptx"));
  const parsed = readPptx(new Uint8Array(file));
  if (!parsed.ok) throw new Error("blank deck failed to parse");
  const store = openStore(parsed.pkg);
  const dot = (left: number) => ({
    op: "addShape" as const,
    container: { result: 0 },
    shape: { kind: "geometric" as const, geometry: "rect" },
    box: { left, top: 100, width: 100, height: 100 },
  });
  const done = createStoreAutomationHost(store).execute({
    operations: [
      { op: "addSlide" },
      dot(100),
      dot(300),
      { op: "group", shapes: [{ result: 1 }, { result: 2 }] },
    ],
  });
  if (!done.ok) throw new Error(JSON.stringify(done.results));
  const group = resolveSlide(store.package, 0)?.elements.find((el) => el.kind === "group");
  if (group?.kind !== "group") throw new Error("no group");
  const [inner] = group.children;
  if (!inner) throw new Error("an empty group");
  const ids = [group, inner].map((el) => drawingIdOf(store.package, 0, el.nodeId));
  expect(ids).toEqual([expect.any(String), inner.drawingId]);
  // Each has its place, so its pin is on it and not in the slide's corner.
  const boxes = thingBoxes(store.package, 0);
  expect(boxes.get(ids[0] ?? "")).toMatchObject({ x: group.xfrm.x, y: group.xfrm.y });
  expect(boxes.has(ids[1] ?? "")).toBe(true);
});

it("a hand-off nobody picks up says so after a while, and one picked up never does", async () => {
  vi.setSystemTime(new Date("2026-11-27T00:00:00.000Z"));
  const container = document.createElement("div");
  const root = createRoot(container);
  const Shown = ({ handoff }: { handoff: HandoffRecord | undefined }) => (
    <span>{useUnheard(handoff) ? "unheard" : "waiting"}</span>
  );
  const at = new Date().toISOString();
  await act(async () => root.render(<Shown handoff={{ at }} />));
  await act(async () => vi.advanceTimersByTime(UNHEARD_MS - 1000));
  expect(container.textContent).toBe("waiting");
  await act(async () => vi.advanceTimersByTime(2000));
  expect(container.textContent).toBe("unheard");
  await act(async () =>
    root.render(<Shown handoff={{ at, pickedUp: new Date().toISOString() }} />),
  );
  expect(container.textContent).toBe("waiting");
  await act(async () => root.unmount());
});

it("a hand-off whose agent is gone stays gone past UNHEARD_MS", async () => {
  vi.setSystemTime(new Date("2026-11-27T00:00:00.000Z"));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const at = new Date().toISOString();
  const goneHandoff: HandoffRecord = {
    at,
    to: { id: "agent-1", kind: "matter", name: "Planner", gone: true },
  };
  const Shown = ({ handoff }: { handoff: HandoffRecord | undefined }) => (
    <span>{useUnheard(handoff) ? "unheard" : "gone"}</span>
  );
  await act(async () => root.render(<Shown handoff={goneHandoff} />));
  await act(async () => vi.advanceTimersByTime(UNHEARD_MS * 2));
  expect(container.textContent).toBe("gone");
  await act(async () => root.unmount());
  container.remove();
});

it("refused-Undo notice in Said leaves on Dismiss click, on hush (slide switch), and after FLEETING_MS", async () => {
  const blank = new Uint8Array(readFileSync(join(import.meta.dirname, "../assets/blank.pptx")));
  const read = readPptx(blank);
  if (!read.ok) throw new Error("blank reads");
  // Make a 1-slide deck so a slide-level edit can be refused on Undo.
  const store = openStore(read.pkg);
  createStoreAutomationHost(store).execute({ operations: [{ op: "addSlide" }] });
  const slideId = presentationInfo(store.package).slides[0]?.sldId ?? "";
  const replica = new DeckReplica({
    deck: "deck-1",
    epoch: "e1",
    revision: 0,
    base: store.package,
    outlet: { pending: () => [], put: () => {} },
    sessionId: "s1",
  });
  replica.attach(collaborationPort(openStore(store.package)));
  const open = { on: "", deck: "deck-1", replica } as unknown as OpenDeck;

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(<Said open={open} deck="deck-1" problem={undefined} dismiss={() => {}} />),
  );
  expect(container.textContent).toBe("");

  // Trigger a refused Undo: act with an expect that doesn't match the current slide.
  const refuseOnce = async () => {
    replica.act(
      [{ kind: "notes", slide: slideId, text: "mine" }],
      [{ kind: "notes", slide: slideId, text: "", expect: "someone-elses-notes" }],
    );
    await act(async () => {
      expect(replica.undo()).toBe(false);
    });
  };

  // 1. Appears on refusal and leaves when clicking × (Dismiss).
  await refuseOnce();
  expect(container.textContent).toContain(UNDO_REFUSED);
  const close = container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
  expect(close).not.toBeNull();
  await act(async () => close?.click());
  expect(container.textContent).toBe("");

  // 2. Appears again and leaves when hush() runs (as on slide/selection change).
  await refuseOnce();
  expect(container.textContent).toContain(UNDO_REFUSED);
  await act(async () => replica.hush());
  expect(container.textContent).toBe("");

  // 3. Appears again and leaves automatically after FLEETING_MS, even across unrelated re-renders.
  await refuseOnce();
  expect(container.textContent).toContain(UNDO_REFUSED);
  await act(async () => vi.advanceTimersByTime(FLEETING_MS / 2));
  await act(async () =>
    root.render(<Said open={open} deck="deck-1" problem={undefined} dismiss={() => {}} />),
  );
  await act(async () => vi.advanceTimersByTime(FLEETING_MS / 2 + 100));
  expect(container.textContent).toBe("");

  await act(async () => root.unmount());
  container.remove();
});
