// @vitest-environment jsdom
// Slides in the hand: the slides are the page, one alone a tap away with its words edited in
// place, the deck's agent asked from the bar, and only what is near the screen drawn.
import { testClient, testFrame, testPeers, testWindowPort } from "@matter/testing";
import { act, type ReactNode, useState } from "react";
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

/** What `followFinger` gives the engine is the press it held, its finger with it. */
const stubPress = () =>
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      constructor(type: string, press: PointerEvent) {
        super(type, press);
        const { pointerId, pointerType, isPrimary } = press;
        Object.assign(this, { pointerId, pointerType, isPrimary });
      }
    },
  );
/** A finger's event, the first one's or another's. */
const touchOf = (type: string, pointerId: number, at?: MouseEventInit) =>
  Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, ...at }), {
    pointerId,
    pointerType: "touch",
    isPrimary: pointerId === 1,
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

const commentOn = (slide = ""): CommentRecord => ({
  ...{ id: "c1", deck: "d1", slide, body: "Say how many", at },
  ...{ version: 1, by: "person", status: "open", replies: [] },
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
  const window = peers.window(frame.wrap(place(client)));
  await act(async () => root.render(window.element));
  await settle();
  return { port, frame, slides: slideIds(bytes), went: window.navigationRequests };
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
const write = (at: HTMLInputElement | HTMLTextAreaElement | null | undefined, words: string) =>
  act(async () => {
    if (!at) throw new Error("no field");
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), "value")?.set?.call(at, words);
    at.dispatchEvent(new Event("input", { bubbles: true }));
  });
/** Sends what is asked in the bar. */
const send = async () => {
  await press(named("Ask"));
  await settle();
};
/** Does what the head's menu calls `label`. */
const choose = (frame: ReturnType<typeof testFrame>, label: string) =>
  act(async () => {
    const act = frame
      .actions()
      .more.flat()
      .find((each) => each.label === label);
    if (!act || !("onSelect" in act)) throw new Error(`no ${label}`);
    act.onSelect();
  });
/** Scrolls the column to slide `first`, each of them 200 high: jsdom lays nothing out. */
const scrolledTo = (first: number) => {
  column()?.dispatchEvent(new Event("scroll"));
  return vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    const at = [...(column()?.children ?? [])].indexOf(this);
    return at < 0 ? new DOMRect(0, 0, 360, 600) : new DOMRect(0, (at - first) * 200, 360, 200);
  });
};
const sheet = () =>
  document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea[aria-label^="On "]');
const field = () =>
  host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ask for a change"]');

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
  await write(field(), "Shorter, please");
  await send();
  expect(port.callsOf(Decks.comment)).toEqual([
    { deck: "d1", slide: slides[2], body: "Shorter, please" },
  ]);
  expect(port.callsOf(Decks.handOff)).toEqual([
    { deck: "d1", seen: "a1", to: "agent", selected: { slide: slides[2] } },
  ]);
  expect(field()?.value).toBe("");
});

it("the slide in sight is the one commented on and the one the agent is told of", async () => {
  const { port, frame, slides } = await inHand(deckPlace, {
    deck: record({ agent }),
    commentsOn: (slides) => [commentOn(slides[0])],
  });
  port.on(Decks.comment, () => new Promise<never>(() => {}));
  port.on(Decks.handOff, () => {});
  const layout = scrolledTo(1);
  await choose(frame, "Hand to agent");
  expect(port.callsOf(Decks.handOff)).toMatchObject([{ selected: { slide: slides[1] } }]);
  await choose(frame, "Comment on this slide");
  await write(sheet(), "Name the harbour");
  await press(named("Comment"));
  expect(port.callsOf(Decks.comment)).toEqual([
    { deck: "d1", slide: slides[1], body: "Name the harbour" },
  ]);
  layout.mockRestore();
  await press(named("Cancel"));
});

it("words begun for the agent stay with their slide, whatever the bar does meanwhile", async () => {
  const { port, frame, slides } = await inHand(deckPlace, { deck: record({ agent }) });
  port.on(Decks.comment, () => new Promise<never>(() => {}));
  await write(field(), "Shorter");
  await choose(frame, "Comment on a part");
  expect(field()).toBeNull();
  await act(async () => frame.back());
  expect(field()?.value).toBe("Shorter");
  // Another slide has words of its own, and these are still about the first.
  await press(column()?.children[2]?.querySelector("button"));
  expect(field()?.value).toBe("");
  await act(async () => frame.back());
  await press(column()?.children[0]?.querySelector("button"));
  await send();
  expect(port.callsOf(Decks.comment)).toEqual([{ deck: "d1", slide: slides[0], body: "Shorter" }]);
  await write(field(), "");
});

it("words begun on a slide alone aren't written over from the column", async () => {
  const { frame } = await inHand(deckPlace, { deck: record({ agent }) });
  const openSlide = (at: number) => press(column()?.children[at]?.querySelector("button"));
  const tapField = () => act(async () => field()?.focus());
  await openSlide(0);
  await tapField();
  await write(field(), "Shorter");
  await act(async () => frame.back());
  await openSlide(1);
  await tapField();
  await write(field(), "Bluer");
  await act(async () => frame.back());
  const layout = scrolledTo(1);
  expect(field()?.value).toBe("Bluer");
  await write(field(), "");
  // Back up at the first slide with the keyboard still open, its own words are in the bar.
  layout.mockRestore();
  const top = scrolledTo(0);
  await act(async () => {
    column()?.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  expect(field()?.value).toBe("Shorter");
  top.mockRestore();
  await write(field(), "");
});

it("a request erased, or sent, leaves the field to the slide in sight", async () => {
  const { port, slides } = await inHand(deckPlace, { deck: record({ agent }) });
  port.on(Decks.comment, ({ deck, slide, body }) => ({
    ...{ id: "c1", deck, slide, body, at },
    ...{ version: 1, by: "person", status: "open" as const, replies: [] },
  }));
  port.on(Decks.handOff, () => {});
  await act(async () => field()?.focus());
  await write(field(), "Shorter");
  // Erased and written anew at another slide, without leaving the field.
  let layout = scrolledTo(2);
  await write(field(), "");
  await write(field(), "Bluer");
  layout.mockRestore();
  // Sent from another slide than its own, it leaves the next one to that.
  layout = scrolledTo(1);
  await send();
  await write(field(), "Warmer");
  await send();
  layout.mockRestore();
  expect(port.callsOf(Decks.comment)).toEqual([
    { deck: "d1", slide: slides[2], body: "Bluer" },
    { deck: "d1", slide: slides[1], body: "Warmer" },
  ]);
});

it("Back keeps a comment begun, words and place, until it is sent or cancelled", async () => {
  const { frame } = await inHand(deckPlace);
  await choose(frame, "Comment on this slide");
  await write(sheet(), "Name the harbour");
  await act(async () => frame.back());
  expect(sheet()).toBeNull();
  await choose(frame, "Comment on this slide");
  expect(sheet()?.value).toBe("Name the harbour");
  await press(named("Cancel"));
  await choose(frame, "Comment on this slide");
  expect(sheet()?.value).toBe("");
});

it("a deck come back to at a slide, as from presenting, has it at the top of the column", async () => {
  // The third slide is partly in sight from the top: being in sight is not enough.
  const layout = scrolledTo(0);
  await inHand((client) => <DeckPlace client={client} params={{ id: "d1", slide: "258" }} />);
  expect(column()?.scrollTop).toBe(400);
  layout.mockRestore();
});

it("Present starts at the slide the deck came back to, also near its end, until the person scrolls", async () => {
  // Three slides, 200 high each, in a column of 350: it scrolls no farther than 250, where the
  // second is the first in sight.
  let top = 0;
  const heard = () => column()?.dispatchEvent(new Event("scroll"));
  const mocks = [
    vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => top),
    // As in a browser, the page's own scrolling is heard too, a moment later.
    vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((to) => {
      top = Math.min(250, to);
      queueMicrotask(heard);
    }),
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const at = [...(column()?.children ?? [])].indexOf(this);
      return at < 0 ? new DOMRect(0, 0, 360, 350) : new DOMRect(0, at * 200 - top, 360, 200);
    }),
  ];
  const { frame, slides, went } = await inHand((client) => (
    <DeckPlace client={client} params={{ id: "d1", slide: "258" }} />
  ));
  const present = async () => {
    const lead = frame.actions().dock;
    if (!lead || !("onSelect" in lead)) throw new Error("no Present");
    await act(async () => lead.onSelect?.());
    return went.at(-1);
  };
  /** Begins a comment on slide `index` from its menu, which goes nowhere, and cancels it. */
  const commentAt = async (index: number) => {
    const slide = column()?.children[index]?.querySelector("button");
    await act(async () => slide?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })));
    await press(named("Comment on this slide"));
    expect(sheet()).not.toBeNull();
    await press(named("Cancel"));
  };
  expect(top).toBe(250);
  expect(await present()).toMatchObject({ view: "present", params: { slide: slides[2] } });
  await commentAt(0);
  expect(await present()).toMatchObject({ view: "present", params: { slide: slides[2] } });
  top = 240;
  await act(async () => heard());
  expect(await present()).toMatchObject({ view: "present", params: { slide: slides[1] } });
  await commentAt(2);
  expect(await present()).toMatchObject({ view: "present", params: { slide: slides[1] } });
  for (const mock of mocks) mock.mockRestore();
});

it("a slide asked for a second time is gone to again", async () => {
  let ask: (slide?: string) => void = () => {};
  const Asked = ({ client }: { client: ReturnType<typeof testClient> }) => {
    const [slide, setSlide] = useState<string | undefined>("258");
    ask = setSlide;
    return <DeckPlace client={client} params={{ id: "d1", ...(slide ? { slide } : {}) }} />;
  };
  await inHand((client) => <Asked client={client} />);
  await act(async () => ask(undefined));
  await press(column()?.children[0]?.querySelector("button"));
  expect(alone()).toBe("Slide 1 of 3");
  await act(async () => ask("258"));
  expect(alone()).toBe("Slide 3 of 3");
});

it("each time an agent shows a slide the column goes to it, also the one shown last", async () => {
  const went: Element[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    went.push(this);
  };
  const { port, slides } = await inHand(deckPlace);
  const show = async (id: string) => {
    went.length = 0;
    await act(async () =>
      port.set(
        Decks.deck,
        { epoch: "e1", revision: 0, changes: [], show: { slide: slides[0] ?? "", id } },
        { deck: "d1" },
      ),
    );
    await settle();
    return went.includes(column()?.children[0] as Element);
  };
  expect(await show("s1")).toBe(true);
  expect(await show("s2")).toBe(true);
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
    commentsOn: (slides) => [commentOn(slides[2])],
  });
  port.on(Decks.setCommentStatus, () => new Promise<never>(() => {}));
  await press(document.querySelector(".slides-comment-open"));
  await settle();
  expect(alone()).toBe("Slide 3 of 3");
  await press(named("Resolve"));
  expect(port.callsOf(Decks.setCommentStatus)).toEqual([{ comment: "c1", status: "resolved" }]);
});

it("+ on the comments' page is about the slide in sight, wherever the column was scrolled", async () => {
  const { port, slides } = await inHand(laidOut);
  const layout = scrolledTo(1);
  await press(named("Comment on the slide"));
  await write(sheet(), "Name the harbour");
  await press(named("Comment"));
  expect(port.callsOf(Decks.comment)).toEqual([
    { deck: "d1", slide: slides[1], body: "Name the harbour" },
  ]);
  layout.mockRestore();
  await press(named("Cancel"));
});

it("a slide opened, or swiped to, is whole again after another was looked at closer", async () => {
  const { frame } = await inHand(deckPlace);
  const surface = () => host.querySelector<HTMLElement>(".slides-surface");
  const fitted = () => surface()?.hasAttribute("data-fit");
  const closer = async () => {
    await act(async () => {
      const wheel = new WheelEvent("wheel", { ctrlKey: true, deltaY: -200, cancelable: true });
      surface()?.dispatchEvent(wheel);
    });
    expect(fitted()).toBe(false);
  };
  await press(column()?.children[0]?.querySelector("button"));
  await closer();
  const pager = host.querySelector(".slides-pager");
  Object.defineProperties(pager, { clientWidth: { value: 360 }, scrollLeft: { value: 360 } });
  await act(async () => {
    pager?.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
  expect(alone()).toBe("Slide 2 of 3");
  expect(fitted()).toBe(true);
  await closer();
  await act(async () => frame.back());
  await press(column()?.children[1]?.querySelector("button"));
  expect(fitted()).toBe(true);
});

it("the left edge of a slide alone is the page's, for Back, and a tap there still the slide's", async () => {
  await inHand(deckPlace);
  await press(column()?.querySelectorAll("button")[1]);
  const pager = host.querySelector(".slides-pager");
  const edge = host.querySelector<HTMLElement>(".slides-edge");
  // Matter's Back passes by a finger on what was scrolled across, as the pager is.
  expect(edge && pager?.contains(edge)).toBe(false);

  const under = host.querySelector(".slides-live .pptx-surface__stage");
  if (!edge || !under) throw new Error("no edge over a slide");
  const heard: string[] = [];
  for (const type of ["pointerdown", "pointerup", "click"])
    under.addEventListener(type, (event) => {
      const { clientX, clientY } = event as MouseEvent;
      heard.push(`${type} ${clientX},${clientY}`);
    });
  document.elementsFromPoint = () => [edge, under];
  vi.stubGlobal("PointerEvent", MouseEvent);
  const finger = (type: string) => {
    const at = { bubbles: true, cancelable: true, clientX: 12, clientY: 90 };
    const event = new MouseEvent(type, at);
    edge.dispatchEvent(event);
    return event;
  };
  // One that goes across ends in no click: the slide hears nothing of it.
  expect(finger("pointerdown").defaultPrevented).toBe(true);
  finger("pointerup");
  expect(heard).toEqual([]);
  finger("click");
  expect(heard).toEqual(["pointerdown 12,90", "pointerup 12,90", "click 12,90"]);
  Reflect.deleteProperty(document, "elementsFromPoint");
});

it("the edge lets go while a finger is on the slide, so a second there pinches, until all are up", async () => {
  await inHand(deckPlace);
  await press(column()?.querySelector("button"));
  const edge = host.querySelector<HTMLElement>(".slides-edge");
  const letsGo = () => edge?.style.pointerEvents === "none";
  const slide = host.querySelector(".slides-live .pptx-surface__stage");
  if (!edge || !slide) throw new Error("no edge over a slide");
  slide.getBoundingClientRect = () => new DOMRect(0, 0, 960, 540);
  stubPress();
  const given = vi.fn();
  slide.addEventListener("pointerdown", given);
  const finger = (type: string, pointerId: number, on: Element) =>
    act(async () => {
      on.dispatchEvent(touchOf(type, pointerId));
    });
  // The engine is given the first finger's press as the second lands: neither is a new finger.
  await finger("pointerdown", 1, slide);
  expect(letsGo()).toBe(true);
  await finger("pointerdown", 2, slide);
  expect(given).toHaveBeenCalledTimes(2);
  await finger("pointerup", 1, slide);
  expect(letsGo()).toBe(true);
  await finger("pointercancel", 2, slide);
  expect(letsGo()).toBe(false);

  // Nor is a tap's, given as it lifts.
  given.mockClear();
  await finger("pointerdown", 1, slide);
  expect(letsGo()).toBe(true);
  await finger("pointerup", 1, slide);
  expect(given).toHaveBeenCalledOnce();
  expect(letsGo()).toBe(false);
});

it("a tap beside the edge, as on Back, puts nothing new on the page, which an iPhone takes for a hover", async () => {
  await inHand(deckPlace);
  await press(column()?.querySelector("button"));
  const edge = host.querySelector(".slides-edge");
  const added: Node[] = [];
  const watched = new MutationObserver((changes) => {
    for (const { addedNodes } of changes) added.push(...addedNodes);
  });
  watched.observe(document, { childList: true, subtree: true });
  for (const type of ["pointerdown", "pointerup"])
    await act(async () => {
      document.body.dispatchEvent(touchOf(type, 1));
    });
  watched.disconnect();
  expect(edge).not.toBeNull();
  expect(added).toEqual([]);
  expect(host.querySelector(".slides-edge")).toBe(edge);
});

it("a pinch that starts at the edge leaves the slide as it is, also once it lifts", async () => {
  await inHand(deckPlace);
  await press(column()?.querySelector("button"));
  const edge = host.querySelector(".slides-edge");
  const slide = host.querySelector(".slides-live .pptx-surface__stage");
  if (!edge || !slide) throw new Error("no edge over a slide");
  const heard: string[] = [];
  for (const type of ["pointerdown", "click"]) slide.addEventListener(type, () => heard.push(type));
  document.elementsFromPoint = () => [edge, slide];
  vi.stubGlobal("PointerEvent", MouseEvent);
  const finger = (type: string, pointerId: number, on: Element) =>
    act(async () => {
      on.dispatchEvent(touchOf(type, pointerId));
    });
  await finger("pointerdown", 1, edge);
  await finger("pointerdown", 2, slide);
  expect(host.querySelector(".slides-edge")).toBe(edge);
  await finger("pointerup", 2, slide);
  await finger("pointerup", 1, edge);
  await finger("click", 1, edge);
  expect(heard).toEqual([]);
  Reflect.deleteProperty(document, "elementsFromPoint");
});

it("a part is marked from the slide's very edge", async () => {
  const { frame } = await inHand(deckPlace);
  await press(column()?.querySelector("button"));
  expect(host.querySelector(".slides-edge")).not.toBeNull();
  await choose(frame, "Comment on a part");
  expect(host.querySelector(".slides-edge")).toBeNull();
});

it("a part is marked where it is drawn, also on a slide zoomed and scrolled", async () => {
  const { port, frame, slides } = await inHand(deckPlace);
  await press(column()?.children[0]?.querySelector("button"));
  const surface = host.querySelector<HTMLElement>(".slides-surface");
  let scrolled = 0;
  Object.defineProperty(surface, "scrollLeft", { get: () => scrolled });
  // Twice as wide as the screen; the overlay stands where it is told, from the stage's corner.
  const layout = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    if (this.matches(".pptx-surface__slide")) return new DOMRect(-scrolled, 0, 720, 405);
    const over = this.closest<HTMLElement>(".slides-over");
    return over
      ? new DOMRect(Number.parseFloat(over.style.left), Number.parseFloat(over.style.top), 720, 405)
      : new DOMRect(0, 0, 360, 600);
  });
  scrolled = 200;
  await act(async () => {
    surface?.dispatchEvent(new Event("scroll"));
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  await choose(frame, "Comment on a part");
  await settle();
  Element.prototype.setPointerCapture ??= () => {};
  const drawer = host.querySelector(".slides-drawer");
  for (const [type, spot] of [
    ["pointerdown", 100],
    ["pointermove", 172],
    ["pointerup", 172],
  ] as const)
    await act(async () => {
      drawer?.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: spot, clientY: spot }));
    });
  await write(sheet(), "Name the harbour");
  await press(named("Comment"));
  // The slide is 960 points wide at 720 pixels, and 200 of them are out of sight to the left.
  expect(port.callsOf(Decks.comment)).toMatchObject([
    {
      slide: slides[0],
      region: { left: expect.closeTo(400), top: expect.closeTo(133.33), width: 96 },
    },
  ]);
  layout.mockRestore();
  await press(named("Cancel"));
});

it("the versions are rows whose tap compares, with the bar keeping one by name", async () => {
  const { port } = await inHand(laidOut);
  port.on(Decks.saveVersion, () => new Promise<never>(() => {}));
  expect(document.querySelector('textarea[aria-label="What this version is"]')).toBeNull();
  await press(
    [...document.querySelectorAll(".slides-panel-tabs label")]
      .find((each) => each.textContent === "Versions")
      ?.querySelector("input"),
  );
  await settle();
  await write(document.querySelector('textarea[aria-label="What this version is"]'), "Spring");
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

/** Slide `bytes` in the engine with a finger followed on it, a pixel for each of its own. */
async function underFinger(bytes: Uint8Array) {
  const editor = createPptxEditor({ zoom: 1 });
  const stage = host.appendChild(document.createElement("div"));
  editor.attach(stage);
  await editor.load(bytes);
  const drawn = stage.querySelector<HTMLElement>(".pptx-surface__stage");
  if (!drawn) throw new Error("no slide");
  const width = editor.snapshot().slideWidth / 9525;
  drawn.getBoundingClientRect = () => new DOMRect(0, 0, width, (width * 9) / 16);
  const off = followFinger(stage, editor);
  const finger = (type: string, x: number, y: number, pointerId = 1, on: Element = drawn) => {
    on.dispatchEvent(touchOf(type, pointerId, { clientX: x, clientY: y }));
  };
  stubPress();
  const done = () => {
    off();
    editor.destroy();
  };
  return { editor, stage, finger, done };
}

it("a finger that swipes moves nothing on the slide; one that taps words has the caret there", async () => {
  const { editor, finger, done } = await underFinger(deckOf(1));
  const before = editor.snapshot().shapes?.[0];

  finger("pointerdown", 150, 130);
  finger("pointermove", 90, 132);
  finger("pointerup", 60, 134);
  expect(editor.snapshot().selection.kind).toBe("none");
  expect(editor.snapshot().shapes?.[0]).toEqual(before);

  finger("pointerdown", 150, 130);
  finger("pointerup", 151, 130);
  expect(editor.snapshot().selection).toMatchObject({ kind: "text", nodeId: before?.nodeId });
  done();
});

it("a second finger that lands once the first has moved takes hold of nothing", async () => {
  const { editor, stage, finger, done } = await underFinger(deckOf(1));
  const before = editor.snapshot().shapes?.[0];
  for (const [x, y] of [
    [150, 130],
    [700, 500],
  ] as const) {
    finger("pointerdown", 400, 400);
    finger("pointermove", 400, 420);
    finger("pointerdown", x, y, 2);
    finger("pointermove", x + 60, y + 60, 2);
    expect(editor.snapshot().selection.kind).toBe("none");
    expect(stage.querySelector(".pptx-surface__marquee")).toBeNull();
    finger("pointerup", x + 60, y + 60, 2);
    finger("pointerup", 400, 420);
  }
  expect(editor.snapshot().shapes?.[0]).toEqual(before);
  done();
});

it("a second finger takes hold of nothing where the first is beside the slide, as at the page's edge", async () => {
  const { editor, finger, done } = await underFinger(deckOf(1));
  const before = editor.snapshot().shapes?.[0];
  finger("pointerdown", 12, 130, 1, host);
  finger("pointerdown", 150, 130, 2);
  finger("pointermove", 210, 190, 2);
  finger("pointerup", 210, 190, 2);
  expect(editor.snapshot().selection.kind).toBe("none");
  expect(editor.snapshot().shapes?.[0]).toEqual(before);
  done();
});

it("a pinch that starts on an insert button comes closer and inserts nothing", async () => {
  const { editor, stage, finger, done } = await underFinger(
    buildPptx({
      slides: [
        {
          layout: "title",
          shapes:
            '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p/></p:txBody></p:sp>',
        },
      ],
    }),
  );
  const button = stage.querySelector("[data-placeholder-insert$='|table']")?.firstElementChild;
  if (!button) throw new Error("no insert button");
  const things = () => editor.snapshot().shapes?.map(({ kind, nodeId }) => [kind, nodeId]);
  const before = things();
  finger("pointerdown", 600, 380, 1, button);
  finger("pointerdown", 700, 380, 2);
  finger("pointermove", 900, 380, 2);
  finger("pointerup", 900, 380, 2);
  finger("pointerup", 600, 380);
  expect(things()).toEqual(before);
  expect(editor.can({ type: "undo" }).ok).toBe(false);
  expect(editor.snapshot().zoom).toBeGreaterThan(1);
  done();
});
