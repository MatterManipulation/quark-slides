// @vitest-environment jsdom
// The speaker notes field: notes the deck refused (someone changed them meanwhile) stay in the
// field, said once, and the next save expects the deck's notes, so it keeps.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import {
  presentationInfo,
  readPptx,
  type StoreChange,
  writePptx,
} from "../engine/core/src/store/index.ts";
import type { Change, PersonEdit } from "../src/model.js";
import { NOTES_REFUSED, Notes } from "../ui/Notes.js";
import { outbox, type Send } from "../ui/outbox.js";
import { DeckReplica } from "../ui/replica.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pkgOf = (bytes: Uint8Array) => {
  const read = readPptx(bytes);
  if (!read.ok) throw new Error("reads");
  return read.pkg;
};

/** A deck of one slide, its notes "Old". */
const deckBytes = () => {
  const store = openStore(
    pkgOf(new Uint8Array(readFileSync(join(import.meta.dirname, "../assets/blank.pptx")))),
  );
  const done = createStoreAutomationHost(store).execute({
    operations: [{ op: "addSlide" }, { op: "setSlideNotes", slide: { result: 0 }, text: "Old" }],
  });
  if (!done.ok) throw new Error("a slide");
  return writePptx(packageForSave(store.package));
};

type Asked = { input: Parameters<Send>[0]; answer: (ran: Awaited<ReturnType<Send>>) => void };

beforeEach(() => outbox.reset());
afterEach(() => outbox.reset());

it("keeps the person's notes when the deck refused them, and saves them over the deck's next", async () => {
  const bytes = deckBytes();
  const backend = openStore(pkgOf(bytes));
  const changes: Change[] = [];
  backend.subscribe((change: StoreChange) =>
    changes.push({ revision: change.toRevision, ops: [...(change.ops ?? [])] as never }),
  );
  const asked: Asked[] = [];
  const send: Send = (input) => new Promise((answer) => asked.push({ input, answer }));
  const replica = new DeckReplica({
    deck: "deck",
    epoch: "e1",
    revision: 0,
    base: pkgOf(bytes),
    sessionId: "window-1",
    outlet: {
      pending: () => outbox.pending("here", "deck"),
      put: (edits) => outbox.put("here", "deck", edits, send),
    },
  });
  const slide = presentationInfo(replica.confirmed.package).slides[0]?.sldId ?? "";
  const open = { on: "here", deck: "deck", replica };

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = () =>
    root.render(
      <Notes
        open={open}
        slide={slide}
        index={0}
        at={`${replica.epoch} ${replica.revision}`}
        shut={false}
        setShut={() => {}}
      />,
    );
  await act(async () => draw());
  const field = () => container.querySelector("textarea") as HTMLTextAreaElement;
  const write = async (text: string) => {
    await act(async () => {
      field().focus();
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      set?.call(field(), text);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => field().blur());
  };

  await write("Mine");
  const first = asked[0]?.input.edits[0] as PersonEdit;
  expect(first).toMatchObject({ kind: "notes", text: "Mine", expect: "Old" });

  // An agent changed the notes meanwhile: the deck refuses the person's, and the window
  // follows the agent's.
  createStoreAutomationHost(backend, { label: "agent" }).execute({
    operations: [
      { op: "getSlide", key: { id: slide } },
      { op: "setSlideNotes", slide: { result: 0 }, text: "The agent's" },
    ],
  });
  await act(async () => {
    asked[0]?.answer({
      outcome: "answered",
      ok: false,
      problem: { code: "EDIT_UNKEPT", message: "Someone else changed that since." },
    });
    replica.follow("e1", changes.at(-1)?.revision ?? 0, changes);
    draw();
  });
  expect(notesText(replica.confirmed.package, 0)).toBe("The agent's");
  expect(field().value).toBe("Mine");
  expect(container.textContent).toContain(NOTES_REFUSED);
  // Said once, here: the deck's own refusal line isn't said too.
  expect(outbox.lane("here", "deck").refused).toBeUndefined();

  // The next save expects the deck's notes as they are now, so it keeps.
  await write("Mine, again");
  expect(asked[1]?.input.edits[0]).toMatchObject({
    kind: "notes",
    text: "Mine, again",
    expect: "The agent's",
  });
  expect(container.textContent).not.toContain(NOTES_REFUSED);

  // Refused again, then deleted back to the deck's: nothing is left to say.
  const problem = { code: "EDIT_UNKEPT", message: "That change didn't keep." };
  await act(async () => asked[1]?.answer({ outcome: "answered", ok: false, problem }));
  expect(container.textContent).toContain(NOTES_REFUSED);
  await write("The agent's");
  expect(container.textContent).not.toContain(NOTES_REFUSED);
  expect(asked).toHaveLength(2);
  await act(async () => root.unmount());
});

it("leaving the field sends only what wasn't sent yet, against the notes it was typed on", async () => {
  vi.useFakeTimers();
  try {
    const bytes = deckBytes();
    const backend = openStore(pkgOf(bytes));
    const changes: Change[] = [];
    backend.subscribe((change: StoreChange) =>
      changes.push({ revision: change.toRevision, ops: [...(change.ops ?? [])] as never }),
    );
    const asked: Asked[] = [];
    const send: Send = (input) => new Promise((answer) => asked.push({ input, answer }));
    const replica = new DeckReplica({
      deck: "deck",
      epoch: "e1",
      revision: 0,
      base: pkgOf(bytes),
      sessionId: "window-1",
      outlet: {
        pending: () => outbox.pending("here", "deck"),
        put: (edits) => outbox.put("here", "deck", edits, send),
      },
    });
    const slide = presentationInfo(replica.confirmed.package).slides[0]?.sldId ?? "";
    const open = { on: "here", deck: "deck", replica };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const draw = () =>
      root.render(
        <Notes
          open={open}
          slide={slide}
          index={0}
          at={`${replica.epoch} ${replica.revision}`}
          shut={false}
          setShut={() => {}}
        />,
      );
    await act(async () => draw());
    const field = () => container.querySelector("textarea") as HTMLTextAreaElement;
    const type = async (text: string) =>
      act(async () => {
        field().focus();
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        set?.call(field(), text);
        field().dispatchEvent(new Event("input", { bubbles: true }));
      });
    const notesBy = (label: string, text: string) =>
      createStoreAutomationHost(backend, { label }).execute({
        operations: [
          { op: "getSlide", key: { id: slide } },
          { op: "setSlideNotes", slide: { result: 0 }, text },
        ],
      });

    // The person types and pauses: the notes go out, and the deck keeps them.
    await type("Mine");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(asked.map((each) => each.input.edits[0])).toEqual([
      expect.objectContaining({ kind: "notes", text: "Mine", expect: "Old" }),
    ]);
    notesBy("person", "Mine");
    await act(async () => {
      asked[0]?.answer({ outcome: "answered", ok: true, value: { epoch: "e1", revision: 1 } });
      replica.follow("e1", changes.at(-1)?.revision ?? 0, changes);
      draw();
    });
    const lands = async (n: number) => {
      await act(async () => {
        asked[n]?.answer({
          outcome: "answered",
          ok: true,
          value: { epoch: "e1", revision: n + 1 },
        });
        replica.follow("e1", changes.at(-1)?.revision ?? 0, changes);
        draw();
      });
    };
    const agentWrites = async (text: string) => {
      notesBy("agent", text);
      await act(async () => {
        replica.follow("e1", changes.at(-1)?.revision ?? 0, changes);
        draw();
      });
    };
    // An agent changes them while the field still has focus; leaving sends nothing more, as
    // what was typed went out already, and the field shows the agent's.
    await agentWrites("The agent's");
    await act(async () => field().blur());
    expect(asked).toHaveLength(1);
    expect(field().value).toBe("The agent's");

    // Typed on the agent's notes, saved; the agent changes them again meanwhile, and the
    // person types on: leaving sends the rest against the notes it was typed on.
    await type("Second");
    await act(async () => vi.advanceTimersByTime(1000));
    notesBy("person", "Second");
    await lands(1);
    await agentWrites("The agent's again");
    await type("Second, more");
    await act(async () => field().blur());
    expect(asked.map((each) => each.input.edits[0])).toEqual([
      expect.anything(),
      expect.objectContaining({ kind: "notes", text: "Second", expect: "The agent's" }),
      expect.objectContaining({ kind: "notes", text: "Second, more", expect: "Second" }),
    ]);
    await act(async () => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it("keeps saved notes in the field until the window has the change that holds them", async () => {
  const bytes = deckBytes();
  const backend = openStore(pkgOf(bytes));
  const changes: Change[] = [];
  backend.subscribe((change: StoreChange) =>
    changes.push({ revision: change.toRevision, ops: [...(change.ops ?? [])] as never }),
  );
  const asked: Asked[] = [];
  const send: Send = (input) => new Promise((answer) => asked.push({ input, answer }));
  const replica = new DeckReplica({
    deck: "deck",
    epoch: "e1",
    revision: 0,
    base: pkgOf(bytes),
    sessionId: "window-1",
    outlet: {
      pending: () => outbox.pending("here", "deck"),
      put: (edits) => outbox.put("here", "deck", edits, send),
    },
  });
  const off = outbox.answered((_on, _deck, _batch, _ok, at) => replica.accept(at));
  const slide = presentationInfo(replica.confirmed.package).slides[0]?.sldId ?? "";
  const open = { on: "here", deck: "deck", replica };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = () =>
    act(async () =>
      root.render(
        <Notes
          open={open}
          slide={slide}
          index={0}
          at={`${replica.epoch} ${replica.revision}`}
          shut={false}
          setShut={() => {}}
        />,
      ),
    );
  await draw();
  const field = () => container.querySelector("textarea") as HTMLTextAreaElement;
  const type = (text: string) =>
    act(async () => {
      field().focus();
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      set?.call(field(), text);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const leaves = () => act(async () => field().blur());
  const notes = (text: string) =>
    createStoreAutomationHost(backend).execute({
      operations: [
        { op: "getSlide", key: { id: slide } },
        { op: "setSlideNotes", slide: { result: 0 }, text },
      ],
    });
  /** The deck keeps the notes sent last, and its answer comes before its change. */
  const keeps = (text: string) =>
    act(async () => {
      notes(text);
      const value = { epoch: "e1", revision: backend.revision };
      asked.at(-1)?.answer({ outcome: "answered", ok: true, value });
    });

  await type("Mine");
  await leaves();
  await keeps("Mine");
  await act(async () => field().focus());
  await leaves();
  expect(field().value).toBe("Mine");

  // Typed on what was saved, so it keeps.
  await type("Mine, more");
  await leaves();
  expect(asked[1]?.input.edits[0]).toMatchObject({ text: "Mine, more", expect: "Mine" });
  await keeps("Mine, more");
  await act(async () => field().focus());
  await leaves();
  expect(field().value).toBe("Mine, more");

  // The change comes with an agent's after it: the field shows the deck's, though the notes
  // the window had are the same.
  notes("Old");
  replica.follow("e1", backend.revision, changes);
  await draw();
  expect(field().value).toBe("Old");

  // The change and an agent's after it come before the answer: the field shows the deck's as
  // the answer comes, with nothing else to draw it again.
  await type("Third");
  await leaves();
  notes("Third");
  const value = { epoch: "e1", revision: backend.revision };
  notes("The agent's");
  replica.follow("e1", backend.revision, changes);
  await draw();
  expect(field().value).toBe("Third");
  await act(async () => asked.at(-1)?.answer({ outcome: "answered", ok: true, value }));
  expect(field().value).toBe("The agent's");
  off();
  await act(async () => root.unmount());
});

it("moving to another slide sends what was typed, against the notes it was typed on", async () => {
  vi.useFakeTimers();
  try {
    const store = openStore(
      pkgOf(new Uint8Array(readFileSync(join(import.meta.dirname, "../assets/blank.pptx")))),
    );
    createStoreAutomationHost(store).execute({
      operations: [
        { op: "addSlide" },
        { op: "setSlideNotes", slide: { result: 0 }, text: "Old" },
        { op: "addSlide" },
      ],
    });
    const bytes = writePptx(packageForSave(store.package));
    const backend = openStore(pkgOf(bytes));
    const changes: Change[] = [];
    backend.subscribe((change: StoreChange) =>
      changes.push({ revision: change.toRevision, ops: [...(change.ops ?? [])] as never }),
    );
    const asked: Asked[] = [];
    const send: Send = (input) => new Promise((answer) => asked.push({ input, answer }));
    const replica = new DeckReplica({
      deck: "deck",
      epoch: "e1",
      revision: 0,
      base: pkgOf(bytes),
      sessionId: "window-1",
      outlet: {
        pending: () => outbox.pending("here", "deck"),
        put: (edits) => outbox.put("here", "deck", edits, send),
      },
    });
    const [a, b] = presentationInfo(replica.confirmed.package).slides.map((each) => each.sldId);
    const open = { on: "here", deck: "deck", replica };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const draw = (slide: string, index: number) =>
      root.render(
        <Notes
          open={open}
          slide={slide}
          index={index}
          at={`${replica.epoch} ${replica.revision}`}
          shut={false}
          setShut={() => {}}
        />,
      );
    await act(async () => draw(a ?? "", 0));
    const field = () => container.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      field().focus();
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      set?.call(field(), "Mine");
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    // An agent changes the notes while the person types, then shows another slide.
    createStoreAutomationHost(backend, { label: "agent" }).execute({
      operations: [
        { op: "getSlide", key: { id: a } },
        { op: "setSlideNotes", slide: { result: 0 }, text: "The agent's" },
      ],
    });
    await act(async () => {
      replica.follow("e1", changes.at(-1)?.revision ?? 0, changes);
      draw(a ?? "", 0);
    });
    await act(async () => draw(b ?? "", 1));
    expect(asked.map((each) => each.input.edits[0])).toEqual([
      expect.objectContaining({ kind: "notes", slide: a, text: "Mine", expect: "Old" }),
    ]);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(asked).toHaveLength(1);
    expect(field().value).toBe("");
    await act(async () => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});
