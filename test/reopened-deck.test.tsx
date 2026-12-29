// @vitest-environment jsdom
// A deck open in a window while the backend opens its store again (a new epoch, after a long
// run's changes): the person keeps their place, and every edit lands once.

import { testClient, testFailure, testPeers, testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import {
  canonicalFingerprint,
  type PptxPackage,
  presentationInfo,
  readPptx,
  type StoreChange,
  writePptx,
} from "../engine/core/src/store/index.ts";
import { buildPptx, para, run, shape } from "../engine/fixtures/builder.ts";
import { EditUnkept } from "../src/errors.js";
import type { Change } from "../src/model.js";
import { type ThingEdit, thingOps } from "../src/person-edits.js";
import { Decks } from "../src/service.js";
import type { OpenDeck } from "../ui/open-deck.js";
import { outbox } from "../ui/outbox.js";
import { DeckReplica } from "../ui/replica.js";
import { type DeckOpening, useOpenDeck } from "../ui/use-deck.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../ui/fonts.js", () => ({ carriedFaces: async () => [], harfBuzz: async () => {} }));

beforeEach(() => outbox.reset());
afterEach(() => {
  outbox.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const IN = 914_400;
/** Two slides, each a title (id 2) and a body (id 3). */
const twoSlides = () =>
  buildPptx({
    media: [{ name: "logo.png", contentType: "image/png", bytes: new Uint8Array(3) }],
    slides: ["One", "Two"].map((name) => ({
      layout: "blank" as const,
      shapes: [2, 3]
        .map((id) =>
          shape({
            id,
            name: `${name} ${id}`,
            x: IN,
            y: id * IN,
            cx: 4 * IN,
            cy: IN,
            text: para(run(`${name} ${id === 2 ? "title" : "body"}`)),
          }),
        )
        .join(""),
    })),
  });

const pkgOf = (bytes: Uint8Array) => {
  const read = readPptx(bytes);
  if (!read.ok) throw new Error("reads");
  return read.pkg;
};

/** The deck's computer: one store and its feed, which opens again from what it saved. */
function backendOver(first: Uint8Array) {
  const port = testWindowPort();
  const files = new Map<string, Uint8Array>();
  const applied = new Map<string, number>();
  let run = 0;
  let store = openStore(pkgOf(first));
  let changes: Change[] = [];
  let stop = () => {};
  /** Holds the next edit's answer once it ran, then loses it. */
  let losing: Promise<void> | undefined;
  let answering = Promise.resolve();
  let garbled = false;
  let quiet = false;
  let arriving = Promise.resolve();
  const at = () => ({ epoch: `e${run}`, revision: store.revision });
  const tell = () => {
    if (!quiet) port.set(Decks.deck, { ...at(), changes: [...changes] }, { deck: "d1" });
  };
  const opens = (bytes: Uint8Array) => {
    stop();
    run += 1;
    files.set(`/opened-e${run}.pptx`, bytes);
    store = openStore(pkgOf(bytes));
    changes = [];
    stop = store.subscribe((change: StoreChange) => {
      const ops = (change.ops ?? []).map((op) => {
        if (op.op !== "addPart" || !("base64" in op)) return op;
        const file = `/media${op.part}`;
        files.set(file, Buffer.from(op.base64 ?? "", "base64"));
        return { op: op.op, part: op.part, file };
      });
      changes.push({ revision: change.toRevision, ops: ops as never });
    });
    tell();
  };
  opens(first);
  port.on(Decks.source, () => ({ epoch: `e${run}`, path: `/opened-e${run}.pptx` }));
  port.on(Decks.edit, async ({ changeId, edits }) => {
    if (!applied.has(changeId)) {
      const made = thingOps(store.package, edits as readonly ThingEdit[]);
      if ("unkept" in made) throw new EditUnkept({ why: made.unkept, ...at() });
      if (made.ops.length) store.transact(made.ops, { label: "person", recordsHistory: false });
      applied.set(changeId, store.revision);
      tell();
    }
    if (losing) {
      const lost = losing;
      losing = undefined;
      await lost;
      const message = "It may have run.";
      throw testFailure({ code: "UNEXPECTED", message, detail: { mayHaveRun: true } });
    }
    const took = at();
    await answering;
    return took;
  });
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/media")) await arriving;
    const bytes = garbled ? new Uint8Array(9) : files.get(new URL(url).pathname);
    garbled = false;
    return bytes ? new Response(bytes.slice()) : new Response(null, { status: 404 });
  });
  return {
    port,
    pkg: () => store.package,
    reopens: () => opens(writePptx(packageForSave(store.package))),
    /** The answer is lost when the function this gives is called. */
    loseNextAnswer() {
      let lose = () => {};
      losing = new Promise((resolve) => {
        lose = resolve;
      });
      return lose;
    },
    /** What the deck's computer tells of its commits waits until the function this gives runs:
     * an edit's answer comes first. */
    holdsFeed() {
      quiet = true;
      return () => {
        quiet = false;
        tell();
      };
    },
    /** As `holdsFeed`, for the pictures its commits add. */
    holdsPictures() {
      let arrive = () => {};
      arriving = new Promise((resolve) => {
        arrive = resolve;
      });
      return arrive;
    },
    agentAddsPicture() {
      const part = "/ppt/media/new.png";
      const done = store.transact([{ op: "addPart", part, base64: "AAEC" }], { label: "agent" });
      if (!done.ok) throw new Error(`the agent's picture: ${JSON.stringify(done.rejection)}`);
      tell();
    },
    /** Each edit runs and is told in the feed; its answer waits. */
    holdsAnswers() {
      let answer = () => {};
      answering = new Promise((resolve) => {
        answer = resolve;
      });
      return answer;
    },
    garbleNextFile: () => {
      garbled = true;
    },
    agentDeletes(slide: number, id: string) {
      const key = { id: presentationInfo(store.package).slides[slide]?.sldId ?? "" };
      const done = createStoreAutomationHost(store, { label: "agent" }).execute({
        operations: [
          { op: "getSlide", key },
          { op: "getShape", container: { result: 0 }, key: { id } },
          { op: "deleteShape", shape: { result: 1 } },
        ],
      });
      if (!done.ok) throw new Error("the agent's edit");
      tell();
    },
    agentWrites(slide: number, id: string, text: string) {
      const key = { id: presentationInfo(store.package).slides[slide]?.sldId ?? "" };
      const done = createStoreAutomationHost(store, { label: "agent" }).execute({
        operations: [
          { op: "getSlide", key },
          { op: "getShape", container: { result: 0 }, key: { id } },
          { op: "setText", shape: { result: 1 }, text },
        ],
      });
      if (!done.ok) throw new Error("the agent's edit");
      tell();
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 12; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
};

/** A window on the deck, the caret after "Two" in the second slide's body. */
async function windowOn(backend: ReturnType<typeof backendOver>) {
  const kinds: DeckOpening["kind"][] = [];
  let now: DeckOpening = { kind: "opening" };
  const client = testClient({ fileUrl: (path) => `http://deck${path}` });
  const Shown = () => {
    now = useOpenDeck(client, "d1", 0);
    if (kinds.at(-1) !== now.kind) kinds.push(now.kind);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const peers = testPeers([{ name: "Here", port: backend.port }], { views });
  await act(async () => root.render(peers.window(<Shown />).element));
  await settle();
  const open = (): OpenDeck => {
    if (now.kind !== "ready") throw new Error(`the deck is ${now.kind}`);
    return now.open;
  };
  /** The person moves the title of the slide shown, which an agent just deleted. */
  const movesTitle = () =>
    act(async () => {
      const { editor } = open();
      const caret = editor.snapshot().selection;
      const title = editor.snapshot().shapes?.[1]?.nodeId ?? "";
      editor.setSelection({ kind: "shapes", nodeIds: [title] });
      expect(editor.exec({ type: "nudge", dx: IN, dy: 0 })).toMatchObject({ ok: true });
      editor.setSelection(caret);
    });
  const { editor } = open();
  editor.goToSlide(1);
  const nodeId = editor.snapshot().shapes?.[0]?.nodeId ?? "";
  const at = { paragraph: 0, offset: 3 };
  editor.setSelection({ kind: "text", nodeId, anchor: at, focus: at });
  return {
    kinds,
    open,
    movesTitle,
    types: (text: string) =>
      act(async () => {
        for (const char of text)
          expect(open().editor.input("text", char)).toMatchObject({ ok: true });
      }),
    leaves: () => act(async () => root.unmount()),
  };
}

/** What a slide's thing says. */
const said = (pkg: PptxPackage, slide: number, id: string) => {
  const host = createStoreAutomationHost(openStore(pkg));
  const done = host.execute({
    operations: [
      { op: "getSlide", key: { id: presentationInfo(pkg).slides[slide]?.sldId ?? "" } },
      { op: "getShape", container: { result: 0 }, key: { id } },
      { op: "readText", shape: { result: 1 } },
    ],
  });
  const text = done.results[2];
  return text?.status === "ok" && text.value.kind === "text" ? text.value.text : undefined;
};

/** Every part as written, whatever its node ids. */
const written = (pkg: PptxPackage) =>
  Object.fromEntries(
    [...pkg.parts].map(([name, part]) => [
      name,
      part.kind === "xml"
        ? canonicalFingerprint(part.xml)
        : Buffer.from(part.bytes).toString("hex"),
    ]),
  );

it("keeps the caret, the slide and Undo when the deck opens again while the person types", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { editor } = window.open();
  await window.types(" more");
  await settle();
  const caret = editor.snapshot().selection;

  // The person types on, and an agent writes, before the store's new bytes are here.
  const arrive = backend.port.hold(Decks.source);
  const send = backend.port.hold(Decks.edit);
  await act(async () => backend.reopens());
  await act(async () => backend.agentWrites(0, "2", "An agent's title"));
  await window.types("!");
  await act(async () => arrive());
  await settle();
  const at = { paragraph: 0, offset: 9 };
  expect(window.kinds).toEqual(["opening", "ready"]);
  expect(window.open().editor).toBe(editor);
  expect(editor.snapshot()).toMatchObject({
    currentSlide: 1,
    selection: { ...caret, anchor: at, focus: at },
  });
  expect(said(window.open().replica.shown, 0, "2")).toBe("An agent's title");

  await act(async () => send());
  await settle();
  expect(said(backend.pkg(), 1, "3")).toBe("Two more! body");
  expect(written(window.open().replica.shown)).toEqual(written(backend.pkg()));

  // Undo takes back what was typed on either side of the opening, and nothing of the agent's.
  await act(async () => {
    while (window.open().replica.canUndo())
      expect(editor.exec({ type: "undo" })).toMatchObject({ ok: true });
  });
  await settle();
  expect(outbox.lane("Here", "d1").refused).toBeUndefined();
  expect([said(backend.pkg(), 1, "3"), said(backend.pkg(), 0, "2")]).toEqual([
    "Two body",
    "An agent's title",
  ]);
  await window.leaves();
});

it("lands an edit once when the deck opens again before its answer comes, and the answer is lost", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { editor } = window.open();
  const nodeId = editor.snapshot().shapes?.[0]?.nodeId ?? "";
  const lose = backend.loseNextAnswer();
  await act(async () => {
    editor.setSelection({ kind: "shapes", nodeIds: [nodeId] });
    expect(editor.exec({ type: "duplicate" })).toMatchObject({ ok: true });
  });
  await settle();
  const { selection } = editor.snapshot();
  await act(async () => backend.reopens());
  await settle();
  expect(window.open().epoch).toBe("e2");
  expect(outbox.pending("Here", "d1")).toHaveLength(1);
  expect(editor.snapshot()).toMatchObject({ currentSlide: 1, selection });
  await act(async () => lose());
  await settle();

  expect(backend.port.callsOf(Decks.edit)).toHaveLength(2);
  expect(outbox.pending("Here", "d1")).toEqual([]);
  expect(editor.snapshot().shapes).toHaveLength(3);
  expect(window.open().editor).toBe(editor);
  expect(written(window.open().replica.shown)).toEqual(written(backend.pkg()));

  // The answer the second time is one the new epoch reaches: a refused edit is taken back.
  backend.port.fail(Decks.edit, new EditUnkept({ why: "changed", epoch: "e2", revision: 0 }));
  await act(async () => {
    editor.setSelection({ kind: "shapes", nodeIds: [nodeId] });
    expect(editor.exec({ type: "nudge", dx: IN, dy: 0 })).toMatchObject({ ok: true });
  });
  await settle();
  expect(written(window.open().replica.shown)).toEqual(written(backend.pkg()));
  await window.leaves();
});

it("loses nothing the deck took, or typed since, when it refuses an edit before the new bytes are here", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { replica } = window.open();
  const arrive = backend.port.hold(Decks.source);
  await act(async () => backend.reopens());
  await window.types(" more");
  await settle();
  expect(said(backend.pkg(), 1, "3")).toBe("Two more body");

  await act(async () => backend.agentDeletes(1, "2"));
  await window.movesTitle();
  await settle();
  expect(outbox.lane("Here", "d1").refused).toBeDefined();
  expect(said(replica.shown, 1, "3")).toBe("Two more body");

  await window.types("!");
  await settle();
  await act(async () => arrive());
  await settle();
  expect(window.kinds).toEqual(["opening", "ready"]);
  expect(said(backend.pkg(), 1, "3")).toBe("Two more! body");
  expect(written(replica.shown)).toEqual(written(backend.pkg()));

  // Once on the new bytes, a refused edit is taken back at once, as ever.
  backend.port.fail(Decks.edit, new EditUnkept({ why: "changed", epoch: "e2", revision: 0 }));
  await window.types("?");
  await settle();
  expect(written(replica.shown)).toEqual(written(backend.pkg()));
  await window.leaves();
});

it("loses nothing the deck took when it refuses an edit before the window hears of the new epoch", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { replica } = window.open();
  const hears = backend.holdsFeed();
  backend.reopens();
  await window.types(" more");
  await settle();
  backend.agentDeletes(1, "2");
  await window.movesTitle();
  await settle();
  expect(outbox.lane("Here", "d1").refused).toBeDefined();
  expect(said(replica.shown, 1, "3")).toBe("Two more body");

  await window.types("!");
  await settle();
  await act(async () => hears());
  await settle();
  expect(window.kinds).toEqual(["opening", "ready"]);
  expect(said(backend.pkg(), 1, "3")).toBe("Two more! body");
  expect(written(replica.shown)).toEqual(written(backend.pkg()));
  await window.leaves();
});

it("loses nothing the deck took while an earlier change's picture is on its way", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { replica } = window.open();
  const arrive = backend.holdsPictures();
  await act(async () => backend.agentAddsPicture());
  await window.types(" more");
  await settle();
  backend.agentDeletes(1, "2");
  await window.movesTitle();
  await settle();
  expect(outbox.lane("Here", "d1").refused).toBeDefined();
  expect(said(replica.shown, 1, "3")).toBe("Two more body");

  await window.types("!");
  await settle();
  await act(async () => arrive());
  await settle();
  expect(said(backend.pkg(), 1, "3")).toBe("Two more! body");
  expect(written(replica.shown)).toEqual(written(backend.pkg()));
  await window.leaves();
});

it("keeps what the deck took when an older change lands after its answer", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { replica } = window.open();
  const arrive = backend.holdsPictures();
  await act(async () => backend.agentAddsPicture());
  const hears = backend.holdsFeed();
  await window.types(" more");
  await settle();
  await act(async () => arrive());
  await settle();
  expect(said(replica.shown, 1, "3")).toBe("Two more body");
  await window.types("!");
  await act(async () => hears());
  await settle();
  expect(said(backend.pkg(), 1, "3")).toBe("Two more! body");
  expect(written(replica.shown)).toEqual(written(backend.pkg()));
  await window.leaves();
});

it("waits for the feed, asking nothing more, when the deck's file is of a later epoch than it", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const arrive = backend.port.hold(Decks.source);
  await act(async () => backend.reopens());
  const hears = backend.holdsFeed();
  await act(async () => backend.reopens());
  await act(async () => arrive());
  await settle();
  expect(backend.port.callsOf(Decks.source)).toHaveLength(2);
  await act(async () => hears());
  await settle();
  expect(window.open().epoch).toBe("e3");
  expect(window.kinds).toEqual(["opening", "ready"]);
  await window.leaves();
});

it("never waits for an older epoch than the one it is on", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  await act(async () => backend.reopens());
  await settle();
  const { replica } = window.open();
  replica.accept({ epoch: "e1", revision: 9 });
  expect(replica.caughtUp()).toBe(true);
  replica.accept({ epoch: "e2", revision: 1 });
  replica.accept({ epoch: "e1", revision: 9 });
  expect(replica.caughtUp()).toBe(false);
  await act(async () => backend.agentWrites(0, "2", "An agent's title"));
  await settle();
  expect(replica.caughtUp()).toBe(true);
  await window.leaves();
});

it("takes a refused edit back after an agent's change was followed meanwhile", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const send = backend.port.hold(Decks.edit);
  await window.types("!");
  await act(async () => backend.agentWrites(0, "2", "An agent's title"));
  await settle();
  backend.port.fail(Decks.edit, new EditUnkept({ why: "changed", epoch: "e1", revision: 1 }));
  await act(async () => send());
  await settle();
  expect(outbox.lane("Here", "d1").refused).toBeDefined();
  expect(written(window.open().replica.shown)).toEqual(written(backend.pkg()));
  await window.leaves();
});

it("shows an agent's newer text once the person's older edit of the box is answered", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { editor, replica } = window.open();
  const answers = backend.holdsAnswers();
  await window.types("!");
  await settle();
  await act(async () => backend.agentWrites(1, "3", "Two, says the agent"));
  await settle();
  expect(said(replica.shown, 1, "3")).toBe("Two! body");
  const caret = editor.snapshot().selection;
  await act(async () => answers());
  await settle();
  expect(said(replica.shown, 1, "3")).toBe("Two, says the agent");
  expect(editor.snapshot().selection).toEqual(caret);

  // The next key is typed on the agent's text.
  await window.types("?");
  await settle();
  expect(said(backend.pkg(), 1, "3")).toBe("Two,? says the agent");
  await window.leaves();
});

it("takes the editor's parts again once for each key, whichever of answer and feed comes first", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const rebases = vi.spyOn(DeckReplica.prototype, "rebase");
  const KEYS = "abcdefghij";
  const typed = async (key: string, answerFirst: boolean) => {
    const hears = answerFirst ? backend.holdsFeed() : () => {};
    await window.types(key);
    await settle();
    await act(async () => hears());
    await settle();
  };
  for (const key of KEYS) await typed(key, false);
  const feedFirst = rebases.mock.calls.length;
  for (const key of KEYS) await typed(key, true);
  const answerFirst = rebases.mock.calls.length - feedFirst;
  await window.types(KEYS);
  await settle();
  const fast = rebases.mock.calls.length - feedFirst - answerFirst;
  expect({ feedFirst, answerFirst }).toEqual({ feedFirst: KEYS.length, answerFirst: KEYS.length });
  expect(fast).toBeLessThan(KEYS.length);
  expect(written(window.open().replica.shown)).toEqual(written(backend.pkg()));
  await window.leaves();
});

it("takes a refused Undo back", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  await window.types("!");
  await settle();
  backend.port.fail(Decks.edit, new EditUnkept({ why: "changed", epoch: "e1", revision: 1 }));
  await act(async () => {
    expect(window.open().editor.exec({ type: "undo" })).toMatchObject({ ok: true });
  });
  await settle();
  expect(outbox.lane("Here", "d1").refused).toBeDefined();
  expect(said(window.open().replica.shown, 1, "3")).toBe("Two! body");
  await window.leaves();
});

it("opens the deck anew when it can't go on from the new bytes, with what was typed", async () => {
  const backend = backendOver(twoSlides());
  const window = await windowOn(backend);
  const { editor } = window.open();
  const send = backend.port.hold(Decks.edit);
  await window.types("!");
  backend.garbleNextFile();
  await act(async () => backend.reopens());
  await settle();
  expect(window.kinds).toEqual(["opening", "ready", "opening", "ready"]);
  expect(window.open().editor).not.toBe(editor);
  expect(said(window.open().replica.shown, 1, "3")).toBe("Two! body");
  await act(async () => send());
  await settle();
  expect(said(backend.pkg(), 1, "3")).toBe("Two! body");
  await window.leaves();
});
