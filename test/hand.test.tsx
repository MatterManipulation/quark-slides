// @vitest-environment jsdom
// Slides in the hand: the slides are the page, one alone a tap away with its words edited in
// place, the deck's agent asked from the bar, and only what is near the screen drawn.
import { testClient, testFrame, testPeers, testWindowPort } from "@matter/testing";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPptxEditor } from "../engine/core/src/editor/pptx-editor.ts";
import { presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { buildPptx, para, run, shape } from "../engine/fixtures/builder.ts";
import type { CommentRecord, DeckRecord } from "../src/model.js";
import { Decks } from "../src/service.js";
import { DeckPlace } from "../ui/DeckPlace.js";
import { DecksPlace } from "../ui/DecksPlace.js";
import { followFinger } from "../ui/hand/finger.js";
import { HandLayout } from "../ui/hand/HandLayout.js";
import { PresentPlace } from "../ui/Present.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../ui/fonts.js", () => ({
  carriedFaces: async () => [],
  harfBuzz: async () => {},
  pageMeasurer: async () => ({}),
}));
vi.mock("../ui/painter.js", () => ({
  paintedSlide: async () => document.createElementNS("http://www.w3.org/2000/svg", "svg"),
}));

const IN = 914_400;
const deckOf = (count: number) =>
  buildPptx({
    slides: Array.from({ length: count }, (_, at) => ({
      layout: "blank" as const,
      shapes: shape({
        id: 2,
        name: "Title",
        x: IN,
        y: IN,
        cx: 6 * IN,
        cy: IN,
        text: para(run(`Slide ${at + 1} says`)),
      }),
    })),
  });
const slideIds = (bytes: Uint8Array) => {
  const read = readPptx(bytes);
  if (!read.ok) throw new Error("reads");
  return presentationInfo(read.pkg).slides.map((slide) => slide.sldId);
};

/** How many of the slides drawn first are near the screen: the rest never come near. */
let near = 40;
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  near = 40;
  let watched = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(readonly seen: (entries: readonly { isIntersecting: boolean }[]) => void) {}
      observe() {
        watched += 1;
        const isIntersecting = watched <= near;
        queueMicrotask(() => act(() => this.seen([{ isIntersecting }])));
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const at = "2026-12-30T00:00:00.000Z";
const agent = { id: "a1", kind: "matter", name: "Matter's agent" } as const;
const record = (over: Partial<DeckRecord> = {}): DeckRecord => ({
  id: "d1",
  name: "Harbour, spring launch",
  at,
  updatedAt: at,
  slideCount: 3,
  versions: [{ n: 1, at, by: "person", reason: "created", changedSlides: [] }],
  ...over,
});

const settle = async () => {
  for (let i = 0; i < 12; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
};

/** `place` in the hand, over a deck of `count` slides. */
async function inHand(
  place: (client: ReturnType<typeof testClient>) => ReactNode,
  {
    deck = record(),
    count = 3,
    commentsOn = (_slides: readonly string[]): CommentRecord[] => [],
  } = {},
) {
  const bytes = deckOf(count);
  vi.stubGlobal("fetch", async () => new Response(bytes.slice()));
  const port = testWindowPort();
  port.on(Decks.source, () => ({ epoch: "e1", path: "/deck.pptx" }));
  port.on(Decks.preview, () => new Promise<never>(() => {}));
  port.on(Decks.versionMarks, () => ({}));
  port.on(Decks.comment, () => new Promise<never>(() => {}));
  port.set(Decks.state, { decks: [deck], comments: commentsOn(slideIds(bytes)) });
  port.set(Decks.deck, { epoch: "e1", revision: 0, changes: [] }, { deck: "d1" });
  const client = testClient({ fileUrl: (path) => `http://deck${path}` });
  const frame = testFrame({ hand: true });
  const peers = testPeers([{ name: "Here", port }], { views });
  await act(async () => root.render(peers.window(frame.wrap(place(client))).element));
  await settle();
  return { port, frame, slides: slideIds(bytes) };
}
const deckPlace = (client: ReturnType<typeof testClient>) => (
  <DeckPlace client={client} params={{ id: "d1" }} />
);
const column = () => host.querySelector<HTMLElement>(".slides-column");
const alone = () =>
  host.querySelector(".slides-pager-page:not([inert])")?.getAttribute("aria-label");
const press = (element: Element | null | undefined) =>
  act(async () => {
    if (!element) throw new Error("nothing to press");
    (element as HTMLElement).click();
  });
const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Ask for a change"]');

it("a deck is its slides under each other, with no toolbar, strip or notes round them", async () => {
  const { frame } = await inHand(deckPlace);
  expect(column()?.children).toHaveLength(3);
  expect(host.querySelector(".slides-top, .slides-strip, .slides-zoom, .slides-notes")).toBeNull();
  expect(frame.actions().dock?.label).toBe("Present");
});

it("a long deck draws the slides near the screen and no other", async () => {
  near = 5;
  await inHand(deckPlace, { count: 40 });
  expect(column()?.children).toHaveLength(40);
  expect(column()?.querySelectorAll(".slides-thumb")).toHaveLength(5);
});

it("a tap has a slide alone, live, and Back gives the slides back", async () => {
  const { frame } = await inHand(deckPlace);
  await press(column()?.children[1]?.querySelector("button"));
  expect(alone()).toBe("Slide 2 of 3");
  expect(host.querySelectorAll(".pptx-surface")).toHaveLength(1);
  expect(column()?.hasAttribute("inert")).toBe(true);
  expect(await act(async () => frame.back())).toBe("closed");
  expect(host.querySelector(".slides-pager")).toBeNull();
  expect(column()?.hasAttribute("inert")).toBe(false);
});

it("asking for a change comments on the slide the person is at and hands the deck over", async () => {
  const { port, slides } = await inHand(deckPlace, { deck: record({ agent }) });
  port.on(Decks.comment, ({ deck, slide, body }) => ({
    ...{ id: "c1", deck, slide, body, at },
    ...{ version: 1, by: "person", status: "open" as const, replies: [] },
  }));
  port.on(Decks.handOff, () => {});
  await press(column()?.children[2]?.querySelector("button"));
  const asked = field();
  if (!asked) throw new Error("no field");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      asked,
      "Shorter, please",
    );
    asked.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    asked.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();
  expect(port.callsOf(Decks.comment)).toEqual([
    { deck: "d1", slide: slides[2], body: "Shorter, please" },
  ]);
  expect(port.callsOf(Decks.handOff)).toEqual([
    { deck: "d1", seen: "a1", to: "agent", selected: { slide: slides[2] } },
  ]);
  expect(field()?.value).toBe("");
});

/** The deck in its layout, whose page beside has the comments and versions. */
const laidOut = (client: ReturnType<typeof testClient>) => (
  <HandLayout client={client} place={{ view: "deck", params: { id: "d1" } }}>
    {deckPlace(client)}
  </HandLayout>
);
const named = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (each) => (each.getAttribute("aria-label") ?? each.textContent ?? "").trim() === name,
  );

it("a tap on a comment has its slide alone, and Resolve is under its words", async () => {
  const { port } = await inHand(laidOut, {
    commentsOn: (slides) => [
      {
        ...{ id: "c1", deck: "d1", slide: slides[2] ?? "", body: "Say how many", at },
        ...{ version: 1, by: "person", status: "open", replies: [] },
      },
    ],
  });
  port.on(Decks.setCommentStatus, () => new Promise<never>(() => {}));
  await press(document.querySelector(".slides-comment-open"));
  await settle();
  expect(alone()).toBe("Slide 3 of 3");
  await press(named("Resolve"));
  expect(port.callsOf(Decks.setCommentStatus)).toEqual([{ comment: "c1", status: "resolved" }]);
});

it("the versions are rows whose tap compares, with the bar keeping one by name", async () => {
  const { port } = await inHand(laidOut);
  port.on(Decks.saveVersion, () => new Promise<never>(() => {}));
  expect(document.querySelector('input[aria-label="What this version is"]')).toBeNull();
  await press(
    [...document.querySelectorAll(".slides-panel-tabs label")]
      .find((each) => each.textContent === "Versions")
      ?.querySelector("input"),
  );
  await settle();
  const name = document.querySelector<HTMLInputElement>('input[aria-label="What this version is"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(name, "Spring");
    name?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press(named("Keep version"));
  expect(port.callsOf(Decks.saveVersion)).toEqual([{ deck: "d1", note: "Spring" }]);
  await press(document.querySelector(".matter-hand-row button"));
  await settle();
  expect(document.querySelector(".slides-live[data-comparing]")).not.toBeNull();
});

it("a deck no agent made has no field to ask in", async () => {
  await inHand(deckPlace);
  expect(field()).toBeNull();
});

it("the decks have New deck in the bar and the other ways in the head's menu", async () => {
  const { frame } = await inHand((client) => <DecksPlace client={client} params={{}} />);
  const { dock, more } = frame.actions();
  expect(dock?.label).toBe("New deck");
  expect(more.flat().map((act) => act.label)).toEqual(["Import a deck…", "New from a template…"]);
  expect(host.querySelector(".slides-decks-ways, .slides-deck-more")).toBeNull();
});

it("a swipe up in the show has the slide's notes, and Back puts them away", async () => {
  const { frame } = await inHand((client) => (
    <PresentPlace client={client} params={{ id: "d1" }} />
  ));
  const show = host.querySelector(".slides-show");
  await act(async () => {
    show?.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, clientX: 180, clientY: 600 }),
    );
    show?.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 184, clientY: 300 }));
  });
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "No notes for this slide",
  );
  await act(async () => frame.back());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("a finger that swipes moves nothing on the slide; one that taps words has the caret there", async () => {
  const editor = createPptxEditor({ zoom: 1 });
  const stage = host.appendChild(document.createElement("div"));
  editor.attach(stage);
  await editor.load(deckOf(1));
  const drawn = stage.querySelector<HTMLElement>(".pptx-surface__stage");
  if (!drawn) throw new Error("no slide");
  const width = editor.snapshot().slideWidth / 9525;
  drawn.getBoundingClientRect = () => new DOMRect(0, 0, width, (width * 9) / 16);
  const off = followFinger(stage, editor);
  const finger = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
    Object.assign(event, { pointerId: 1, pointerType: "touch", isPrimary: true });
    drawn.dispatchEvent(event);
  };
  vi.stubGlobal("PointerEvent", MouseEvent);
  const before = editor.snapshot().shapes?.[0];

  finger("pointerdown", 150, 130);
  finger("pointermove", 90, 132);
  finger("pointerup", 60, 134);
  expect(editor.snapshot().selection.kind).toBe("none");
  expect(editor.snapshot().shapes?.[0]).toEqual(before);

  finger("pointerdown", 150, 130);
  finger("pointerup", 151, 130);
  expect(editor.snapshot().selection).toMatchObject({ kind: "text", nodeId: before?.nodeId });
  off();
  editor.destroy();
});
