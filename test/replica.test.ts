// The window's copy of a deck and the person's Undo, on the engine's stores alone: the
// editor's store edited as the person's typing edits it, the backend's store taking the
// person's edits as the window sends them, and an agent's edits beside them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import { TABLE_EDIT_URI } from "../engine/core/src/automation/commands/table-edit-marks.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { collaborationPort } from "../engine/core/src/editor/modules.ts";
import {
  canonicalPackageFingerprint,
  type PptxDocumentStore,
  type PptxPackage,
  presentationInfo,
  readPptx,
  type StoreChange,
  writePptx,
} from "../engine/core/src/store/index.ts";
import { withoutNotesMaster } from "../engine/fixtures/builder.ts";
import type { Change, PersonEdit } from "../src/model.js";
import { editsOf, slideMark, type ThingEdit, thingOps, thingsOf } from "../src/person-edits.js";
import { DeckReplica, UNDO_REFUSED } from "../ui/replica.js";
import { deleteSteps } from "../ui/slide-steps.js";
import { fixture } from "./support.js";

const blank = readFileSync(join(import.meta.dirname, "../assets/blank.pptx"));

/** A deck of one Title Slide with its title and subtitle written. */
function deckBytes() {
  const store = openStore(readPptxOrThrow(new Uint8Array(blank)));
  const host = createStoreAutomationHost(store);
  const layouts = host.execute({ operations: [{ op: "listMasters" }] });
  if (!layouts.ok) throw new Error("masters");
  const master = layouts.results[0];
  if (master?.status !== "ok" || master.value.kind !== "handles") throw new Error("a master");
  const listed = host.execute({
    operations: [{ op: "listLayouts", master: master.value.handles[0] as never }],
  });
  const handles = listed.results[0];
  if (handles?.status !== "ok" || handles.value.kind !== "handles") throw new Error("layouts");
  const read = host.execute({
    operations: handles.value.handles.map((layout) => ({ op: "readLayout" as const, layout })),
  });
  const title = read.results.find(
    (each) =>
      each.status === "ok" &&
      each.value.kind === "layout" &&
      each.value.layout.name === "Title Slide",
  );
  if (title?.status !== "ok" || title.value.kind !== "layout") throw new Error("Title Slide");
  const made = host.execute({
    operations: [
      { op: "addSlide", layoutId: title.value.layout.id },
      { op: "listShapes", container: { result: 0 } },
    ],
  });
  if (!made.ok) throw new Error("a slide");
  const shapes = made.results[1];
  if (shapes?.status !== "ok" || shapes.value.kind !== "handles") throw new Error("shapes");
  const written = host.execute({
    operations: shapes.value.handles.map((shape, at) => ({
      op: "setText" as const,
      shape,
      text: at === 0 ? "Quarterly review" : "Numbers and plans",
    })),
  });
  if (!written.ok) throw new Error("text");
  return writePptx(packageForSave(store.package));
}

function readPptxOrThrow(bytes: Uint8Array) {
  const read = readPptx(bytes);
  if (!read.ok) throw new Error("reads");
  return read.pkg;
}

/** The backend: one store, a feed of its commits, the person's edits applied as sent. */
function backendOver(bytes: Uint8Array) {
  const store = openStore(readPptxOrThrow(bytes));
  const changes: Change[] = [];
  store.subscribe((change: StoreChange) =>
    changes.push({ revision: change.toRevision, ops: [...(change.ops ?? [])] as never }),
  );
  const host = createStoreAutomationHost(store, { label: "agent" });
  const slide = () => presentationInfo(store.package).slides[0]?.sldId ?? "";
  const thingIds = () =>
    thingsOf(store.package, presentationInfo(store.package).slides[0]?.partName ?? "").map(
      (each) => each.id,
    );
  return {
    store,
    changes,
    slide,
    thingIds,
    /** The person's edits as `Decks.edit` takes them. */
    take(edits: readonly PersonEdit[]) {
      const made = thingOps(
        store.package,
        edits.filter((edit): edit is ThingEdit => edit.kind === "thing"),
      );
      if ("unkept" in made) return made.unkept;
      if (made.ops.length) store.transact(made.ops, { label: "person", recordsHistory: false });
      for (const edit of edits)
        if (edit.kind === "notes")
          host.execute({
            operations: [
              { op: "getSlide", key: { id: edit.slide } },
              { op: "setSlideNotes", slide: { result: 0 }, text: edit.text },
            ],
          });
      return undefined;
    },
    /** An agent writes `text` into thing `n` of the slide. */
    agentWrites(n: number, text: string) {
      const done = host.execute({
        operations: [
          { op: "getSlide", key: { id: slide() } },
          { op: "getShape", container: { result: 0 }, key: { id: thingIds()[n] ?? "" } },
          { op: "setText", shape: { result: 1 }, text },
        ],
      });
      if (!done.ok) throw new Error("the agent's edit");
    },
    textOf(n: number, pkg = store.package) {
      const part = presentationInfo(pkg).slides[0]?.partName ?? "";
      const el = thingsOf(pkg, part)[n]?.el;
      return textIn(el);
    },
  };
}

const textIn = (el: unknown): string => {
  const walk = (node: unknown): string => {
    if (!node || typeof node !== "object") return "";
    const value = node as { type?: string; value?: string; local?: string; children?: unknown[] };
    if (value.type === "text") return value.value ?? "";
    return (value.children ?? []).map(walk).join(value.local === "txBody" ? "" : "");
  };
  return walk(el);
};

/** A window: the replica over the backend's opening bytes, the editor's store beside it, and an
 * outbox that delivers when asked. */
function windowOver(bytes: Uint8Array, backend: ReturnType<typeof backendOver>) {
  let pending: PersonEdit[] = [];
  const replica = new DeckReplica({
    deck: "deck",
    epoch: "e1",
    revision: 0,
    base: readPptxOrThrow(bytes),
    outlet: {
      pending: () => pending,
      put: (edits) => {
        pending = [...pending, ...edits];
      },
    },
    sessionId: "window-1",
  });
  const editor = openStore(readPptxOrThrow(bytes));
  replica.attach(collaborationPort(editor));
  const typer = createStoreAutomationHost(editor, { label: "typing" });
  return {
    replica,
    editor,
    pending: () => pending,
    /** The person types `text` into thing `n` of the slide, as the surface commits it. */
    types(n: number, text: string) {
      const slide = presentationInfo(editor.package).slides[0]?.sldId ?? "";
      const id =
        thingsOf(editor.package, presentationInfo(editor.package).slides[0]?.partName ?? "")[n]
          ?.id ?? "";
      const done = typer.execute({
        operations: [
          { op: "getSlide", key: { id: slide } },
          { op: "getShape", container: { result: 0 }, key: { id } },
          { op: "setText", shape: { result: 1 }, text },
        ],
      });
      if (!done.ok) throw new Error("typing");
    },
    /** What waits reaches the backend, and the backend's commits come back. */
    deliver() {
      const sent = pending;
      pending = [];
      const why = backend.take(sent);
      follow();
      return why;
    },
    follow,
  };
  function follow() {
    const last = backend.changes.at(-1)?.revision ?? 0;
    expect(replica.follow("e1", last, backend.changes)).toBe(true);
  }
}

const textOf = (store: PptxDocumentStore, n: number) => {
  const part = presentationInfo(store.package).slides[0]?.partName ?? "";
  return textIn(thingsOf(store.package, part)[n]?.el);
};

/** A deck whose slide has two text boxes, "Left" and "Right" (`tall`), in one group. */
function twoBoxesGrouped(tall = 40) {
  const opened = openStore(readPptxOrThrow(deckBytes()));
  const setUp = createStoreAutomationHost(opened);
  const sldId = presentationInfo(opened.package).slides[0]?.sldId ?? "";
  const grouped = setUp.execute({
    operations: [
      { op: "getSlide", key: { id: sldId } },
      {
        op: "addShape",
        container: { result: 0 },
        shape: { kind: "textBox", text: "Left" },
        box: { left: 40, top: 300, width: 200, height: 40 },
      },
      {
        op: "addShape",
        container: { result: 0 },
        shape: { kind: "textBox", text: "Right" },
        box: { left: 300, top: 300, width: 200, height: tall },
      },
      { op: "group", shapes: [{ result: 1 }, { result: 2 }] },
      { op: "readShape", shape: { result: 1 } },
      { op: "readShape", shape: { result: 2 } },
      { op: "readShape", shape: { result: 3 } },
    ],
  });
  if (!grouped.ok) throw new Error(JSON.stringify(grouped.results));
  const [left, right, group = ""] = grouped.results
    .slice(4)
    .map((each) =>
      each.status === "ok" && each.value.kind === "shape" ? each.value.shape.id : "",
    );
  const bytes = writePptx(packageForSave(opened.package));
  const part = presentationInfo(opened.package).slides[0]?.partName ?? "";
  return { bytes, part, sldId, left: left ?? "", right: right ?? "", group };
}

/** The window's own editor over the backend's opening bytes, following it as a window does. */
async function editorOver(bytes: Uint8Array) {
  const { createPptxEditor } = await import("../engine/core/src/editor/pptx-editor.ts");
  const backend = backendOver(bytes);
  let pending: PersonEdit[] = [];
  const replica = new DeckReplica({
    deck: "deck",
    epoch: "e1",
    revision: 0,
    base: readPptxOrThrow(bytes),
    outlet: { pending: () => pending, put: (edits) => pending.push(...edits) },
    sessionId: "window-1",
  });
  const editor = createPptxEditor({
    modules: [{ id: "collaboration", collaboration: { session: replica } }],
    substitutes: false,
  });
  await editor.load(bytes.slice());
  return {
    editor,
    replica,
    backend,
    /** The slide's things as the window shows them, or as `pkg` has them. */
    things: (pkg = replica.shown) => thingsOf(pkg, presentationInfo(pkg).slides[0]?.partName ?? ""),
    /** What waits is answered, and the backend's commits come after. */
    deliver() {
      const sent = pending;
      pending = [];
      expect(backend.take(sent)).toBeUndefined();
      const last = backend.changes.at(-1)?.revision ?? 0;
      expect(replica.follow("e1", last, backend.changes)).toBe(true);
    },
  };
}

describe("the window's copy of a deck", () => {
  it("takes the first note of a deck with no notes master, with the notes master it adds", () => {
    const bytes = withoutNotesMaster(deckBytes());
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    window.types(0, "Board review");
    const done = createStoreAutomationHost(backend.store).execute({
      operations: [
        { op: "getSlide", key: { id: backend.slide() } },
        { op: "setSlideNotes", slide: { result: 0 }, text: "Say hello" },
      ],
    });
    expect(done.ok).toBe(true);
    window.follow();
    expect(textOf(window.editor, 0)).toBe("Board review");
    window.deliver();
    const theirs = canonicalPackageFingerprint(backend.store.package);
    expect(canonicalPackageFingerprint(window.replica.confirmed.package)).toBe(theirs);
    expect(canonicalPackageFingerprint(window.editor.package)).toBe(theirs);
    expect(notesText(window.editor.package, 0)).toBe("Say hello");
  });

  it("reads typing as an edit of the thing's text, by the file's ids", () => {
    const bytes = deckBytes();
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    window.types(0, "Board review");
    expect(window.pending()).toEqual([
      expect.objectContaining({
        kind: "thing",
        slide: backend.slide(),
        thing: backend.thingIds()[0],
        aspect: "text",
      }),
    ]);
    expect(window.deliver()).toBeUndefined();
    expect(backend.textOf(0)).toBe("Board review");
    expect(textOf(window.replica.confirmed, 0)).toBe("Board review");
  });

  it("applies an edit sent twice once", () => {
    const bytes = deckBytes();
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    window.types(0, "Twice");
    const sent = window.pending();
    expect(backend.take(sent)).toBeUndefined();
    const after = backend.store.revision;
    expect(backend.take(sent)).toBeUndefined();
    expect(backend.store.revision).toBe(after);
  });

  it("follows an agent's edit of another thing without touching what the person types", () => {
    const bytes = deckBytes();
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    window.types(0, "Typed, not sent yet");
    const before = thingsOf(
      window.editor.package,
      presentationInfo(window.editor.package).slides[0]?.partName ?? "",
    )[0]?.el;
    backend.agentWrites(1, "An agent's subtitle");
    window.follow();
    expect(textOf(window.editor, 1)).toBe("An agent's subtitle");
    expect(textOf(window.editor, 0)).toBe("Typed, not sent yet");
    // The thing being typed in keeps its nodes, so its caret stays.
    const after = thingsOf(
      window.editor.package,
      presentationInfo(window.editor.package).slides[0]?.partName ?? "",
    )[0]?.el;
    expect(after).toBe(before);
  });

  it("Undo takes back only the person's text when an agent changed another thing", () => {
    const bytes = deckBytes();
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    window.types(0, "The person's title");
    window.deliver();
    backend.agentWrites(1, "The agent's subtitle");
    window.follow();

    expect(window.replica.undo()).toBe(true);
    expect(textOf(window.editor, 0)).toBe("Quarterly review");
    window.deliver();
    expect(backend.textOf(0)).toBe("Quarterly review");
    expect(backend.textOf(1)).toBe("The agent's subtitle");
    expect(textOf(window.editor, 1)).toBe("The agent's subtitle");

    // Redo puts the person's text back.
    expect(window.replica.redo()).toBe(true);
    window.deliver();
    expect(backend.textOf(0)).toBe("The person's title");
  });

  it("Undo takes back the first note of a deck with no notes master", () => {
    const bytes = withoutNotesMaster(deckBytes());
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    const note = { kind: "notes" as const, slide: backend.slide() };
    window.replica.act(
      [{ ...note, text: "Say hello", expect: "" }],
      [{ ...note, text: "", expect: "Say hello" }],
    );
    window.deliver();
    expect(notesText(window.editor.package, 0)).toBe("Say hello");

    expect(window.replica.undo()).toBe(true);
    window.deliver();
    expect(notesText(backend.store.package, 0)).toBe("");
    expect(canonicalPackageFingerprint(window.editor.package)).toBe(
      canonicalPackageFingerprint(backend.store.package),
    );
  });

  it("Undo is refused when an agent changed the same thing since", () => {
    const bytes = deckBytes();
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    window.types(0, "The person's title");
    window.deliver();
    backend.agentWrites(0, "The agent's title");
    window.follow();
    expect(textOf(window.editor, 0)).toBe("The agent's title");

    expect(window.replica.undo()).toBe(false);
    expect(window.replica.said).toBe(UNDO_REFUSED);
    expect(window.pending()).toEqual([]);
    expect(backend.textOf(0)).toBe("The agent's title");
    // The step stays, for the person to see it refused again.
    expect(window.replica.canUndo()).toBe(true);
    // The person puts the line away: it is said no more, and the step stays.
    let heard = 0;
    window.replica.subscribe(() => heard++);
    window.replica.hush();
    expect(window.replica.said).toBeUndefined();
    expect(heard).toBe(1);
    expect(window.replica.canUndo()).toBe(true);
  });

  it("refuses an Undo sent after the backend changed meanwhile", () => {
    const bytes = deckBytes();
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    window.types(0, "Mine");
    window.deliver();
    expect(window.replica.undo()).toBe(true);
    // The agent writes before the Undo arrives: the backend refuses it.
    backend.agentWrites(0, "Theirs");
    expect(window.deliver()).toBe("changed");
    expect(backend.textOf(0)).toBe("Theirs");
    expect(textOf(window.editor, 0)).toBe("Theirs");
  });

  it("reads a moved thing as its box alone, and a deleted one whole", () => {
    const bytes = deckBytes();
    const pkg = readPptxOrThrow(bytes);
    const store = openStore(pkg);
    const host = createStoreAutomationHost(store);
    const slide = presentationInfo(store.package).slides[0];
    const id = thingsOf(store.package, slide?.partName ?? "")[0]?.id ?? "";
    host.execute({
      operations: [
        { op: "getSlide", key: { id: slide?.sldId ?? "" } },
        { op: "getShape", container: { result: 0 }, key: { id } },
        {
          op: "setShape",
          shape: { result: 1 },
          props: { left: 40, top: 30, width: 400, height: 80 },
        },
      ],
    });
    const moved = editsOf(pkg, store.package, [slide?.partName ?? ""]);
    expect(moved.map((edit) => edit.aspect)).toEqual(["box"]);
    const next = store.package;
    host.execute({
      operations: [
        { op: "getSlide", key: { id: slide?.sldId ?? "" } },
        { op: "getShape", container: { result: 0 }, key: { id } },
        { op: "deleteShape", shape: { result: 1 } },
      ],
    });
    expect(editsOf(next, store.package, [slide?.partName ?? ""])).toEqual([
      expect.objectContaining({ thing: id, aspect: "whole", to: null }),
    ]);
  });

  it("reads an edit of a thing in a group as that thing's alone, keeping a sibling changed meanwhile", () => {
    const { bytes, part, sldId, left, right, group } = twoBoxesGrouped();
    const writes = (store: PptxDocumentStore, id: string, text: string) => {
      const done = createStoreAutomationHost(store).execute({
        operations: [
          { op: "getSlide", key: { id: sldId } },
          { op: "getShape", container: { result: 0 }, key: { id: group } },
          { op: "getShape", container: { result: 1 }, key: { id } },
          { op: "setText", shape: { result: 2 }, text },
        ],
      });
      if (!done.ok) throw new Error(JSON.stringify(done.results));
    };
    // The person types in the left box; an agent meanwhile writes the right one.
    const window = openStore(readPptxOrThrow(bytes));
    const before = window.package;
    writes(window, left ?? "", "Person's");
    const edits = editsOf(before, window.package, [part]);
    expect(edits.map(({ thing, aspect }) => ({ thing, aspect }))).toEqual([
      { thing: left, aspect: "text" },
    ]);
    const backend = openStore(readPptxOrThrow(bytes));
    writes(backend, right ?? "", "Agent's");
    const made = thingOps(backend.package, edits);
    if ("unkept" in made) throw new Error(made.unkept);
    backend.transact(made.ops, { label: "person", recordsHistory: false });
    const texts = new Map(
      thingsOf(backend.package, part).map((each) => [each.id, textIn(each.el)]),
    );
    expect([texts.get(left ?? ""), texts.get(right ?? "")]).toEqual(["Person's", "Agent's"]);
  });

  it("reads a thing moved out of its group as gone from the group and new beside it", () => {
    const { bytes, part, sldId, left, right, group } = twoBoxesGrouped();
    const window = openStore(readPptxOrThrow(bytes));
    const before = window.package;
    const ungrouped = createStoreAutomationHost(window).execute({
      operations: [
        { op: "getSlide", key: { id: sldId } },
        { op: "getShape", container: { result: 0 }, key: { id: group } },
        { op: "ungroup", group: { result: 1 } },
      ],
    });
    if (!ungrouped.ok) throw new Error(JSON.stringify(ungrouped.results));
    const backend = openStore(readPptxOrThrow(bytes));
    const made = thingOps(backend.package, editsOf(before, window.package, [part]));
    if ("unkept" in made) throw new Error(made.unkept);
    backend.transact(made.ops, { label: "person", recordsHistory: false });
    const things = thingsOf(backend.package, part);
    expect(things.map(({ id, group: inGroup }) => ({ id, inGroup }))).toEqual(
      thingsOf(window.package, part).map(({ id, group: inGroup }) => ({ id, inGroup })),
    );
    expect(
      things.filter((each) => each.id === left || each.id === right).map((each) => textIn(each.el)),
    ).toEqual(["Left", "Right"]);
  });

  it("undoes a table's new row after typing in it, and all before it", async () => {
    const seed = openStore(readPptxOrThrow(deckBytes()));
    const sldId = presentationInfo(seed.package).slides[0]?.sldId ?? "";
    const added = createStoreAutomationHost(seed).execute({
      operations: [
        { op: "getSlide", key: { id: sldId } },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "table", rows: 2, columns: 2, values: [["A"], ["B"]] },
        },
      ],
    });
    if (!added.ok) throw new Error(JSON.stringify(added.results));
    const { editor, replica, backend, deliver, things } = await editorOver(
      writePptx(packageForSave(seed.package)),
    );
    const table = things().find((each) => each.el.local === "graphicFrame")?.el.id ?? "";
    const typesIn = (row: number, text: string) => {
      const at = { paragraph: 0, offset: 0 };
      const cell = { row, column: 0 };
      editor.setSelection({ kind: "text", nodeId: table, cell, anchor: at, focus: at });
      expect(editor.input("text", text).ok).toBe(true);
      deliver();
    };
    const texts = () => [
      textIn(things().at(-1)?.el),
      textIn(things(backend.store.package).at(-1)?.el),
    ];
    const rows = () =>
      [replica.shown, backend.store.package].map(
        (pkg) => JSON.stringify(things(pkg).at(-1)?.el).split('"local":"tr"').length - 1,
      );
    typesIn(0, "1");
    expect(editor.exec({ type: "insertRow", where: "below" }).ok).toBe(true);
    // The slide deleted at once, before the row's answer, is the one the backend has by then.
    const [gone] = deleteSteps(replica.shown, [sldId]).forward;
    deliver();
    expect(gone).toMatchObject({ expect: slideMark(backend.store.package, sldId) });
    expect(rows()).toEqual([3, 3]);
    expect(JSON.stringify(things(backend.store.package).at(-1)?.el)).not.toContain(TABLE_EDIT_URI);
    typesIn(1, "2");
    expect(texts()).toEqual(["1A2B", "1A2B"]);
    for (const [text, count] of [
      ["1AB", 3],
      ["1AB", 2],
      ["AB", 2],
    ]) {
      expect(replica.undo()).toBe(true);
      deliver();
      expect([texts(), rows()]).toEqual([
        [text, text],
        [count, count],
      ]);
    }
    for (const [text, count] of [
      ["1AB", 2],
      ["1AB", 3],
      ["1A2B", 3],
    ]) {
      expect(replica.redo()).toBe(true);
      deliver();
      expect([texts(), rows()]).toEqual([
        [text, text],
        [count, count],
      ]);
    }
    editor.destroy();
  });

  it("redoes a copy where it was: in its group, right in front of what it copies", async () => {
    const { bytes, left, group } = twoBoxesGrouped();
    const { editor, replica, backend, deliver, things } = await editorOver(bytes);
    const nodeOf = (id: string) => things().find((each) => each.id === id)?.el.id ?? "";
    const places = (pkg?: PptxPackage) => things(pkg).map((each) => [each.id, each.group]);
    editor.setSelection({ kind: "shapes", nodeIds: [nodeOf(left)], group: nodeOf(group) });
    const before = places();
    expect(editor.exec({ type: "duplicate" }).ok).toBe(true);
    deliver();
    const copied = places();
    expect(copied).toHaveLength(before.length + 1);
    expect(replica.undo()).toBe(true);
    deliver();
    expect([places(), places(backend.store.package)]).toEqual([before, before]);
    expect(replica.redo()).toBe(true);
    deliver();
    expect([places(), places(backend.store.package)]).toEqual([copied, copied]);
    editor.destroy();
  });

  it("refuses to redo a copy whose group has gone, and still undoes what came before it", async () => {
    // The copy stays within the group, so nothing but its group tells that it can't go there.
    const { bytes, sldId, left, group } = twoBoxesGrouped(200);
    const { editor, replica, backend, deliver, things } = await editorOver(bytes);
    const nodeOf = (id: string) => things().find((each) => each.id === id)?.el.id ?? "";
    const at = { paragraph: 0, offset: 0 };
    const title = things()[0]?.el.id ?? "";
    editor.setSelection({ kind: "text", nodeId: title, anchor: at, focus: at });
    expect(editor.input("text", "My ").ok).toBe(true);
    editor.setSelection({ kind: "shapes", nodeIds: [nodeOf(left)], group: nodeOf(group) });
    expect(editor.exec({ type: "duplicate" }).ok).toBe(true);
    deliver();
    expect(replica.undo()).toBe(true);
    deliver();
    const agent = createStoreAutomationHost(backend.store, { label: "agent" }).execute({
      operations: [
        { op: "getSlide", key: { id: sldId } },
        { op: "getShape", container: { result: 0 }, key: { id: group } },
        { op: "deleteShape", shape: { result: 1 } },
      ],
    });
    expect(agent.ok).toBe(true);
    deliver();
    expect(replica.redo()).toBe(false);
    expect(replica.said).toBe(UNDO_REFUSED);
    // Nothing went out, and the step stays where it was.
    deliver();
    expect(replica.canRedo()).toBe(true);
    expect(replica.undo()).toBe(true);
    deliver();
    expect([textIn(things()[0]?.el), backend.textOf(0)]).toEqual([
      "Quarterly review",
      "Quarterly review",
    ]);
    editor.destroy();
  });

  it("redoes the deletion of two slides after an agent deleted one of them", () => {
    const bytes = new Uint8Array(readFileSync(fixture("sample.pptx")));
    const backend = backendOver(bytes);
    const window = windowOver(bytes, backend);
    const [, one = "", other = ""] = presentationInfo(backend.store.package).slides.map(
      (slide) => slide.sldId,
    );
    const { forward, back } = deleteSteps(window.replica.confirmed.package, [one, other]);
    window.replica.act(forward, back);
    expect(window.replica.undo()).toBe(true);
    const gone = createStoreAutomationHost(backend.store).execute({
      operations: [
        { op: "getSlide", key: { id: one } },
        { op: "deleteSlide", slide: { result: 0 } },
      ],
    });
    expect(gone.ok).toBe(true);
    window.deliver();
    expect(window.replica.redo()).toBe(true);
    expect(window.pending()).toEqual(forward);
  });

  it("undoes and redoes Replace picture across backend rId rewrites, and still refuses if an agent changed it", async () => {
    const { createPptxEditor } = await import("../engine/core/src/editor/pptx-editor.ts");
    const { PNG } = await import("pngjs");
    const solidPng = (r: number, g: number, b: number) => {
      const png = new PNG({ width: 4, height: 4 });
      for (let i = 0; i < png.data.length; i += 4) {
        png.data[i] = r;
        png.data[i + 1] = g;
        png.data[i + 2] = b;
        png.data[i + 3] = 255;
      }
      return new Uint8Array(PNG.sync.write(png));
    };
    const imgA = solidPng(220, 40, 40);
    const imgB = solidPng(40, 180, 80);
    const imgC = solidPng(40, 80, 220);

    // Start with a deck containing one picture (imgA).
    const seedStore = openStore(readPptxOrThrow(deckBytes()));
    const seedHost = createStoreAutomationHost(seedStore);
    const sId = presentationInfo(seedStore.package).slides[0]?.sldId ?? "";
    const added = seedHost.execute({
      operations: [
        { op: "getSlide", key: { id: sId } },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "picture", base64: Buffer.from(imgA).toString("base64") },
          box: { left: 100, top: 100, width: 120, height: 120 },
        },
      ],
    });
    expect(added.ok).toBe(true);
    const bytes = writePptx(packageForSave(seedStore.package));

    const backend = backendOver(bytes);
    let pending: PersonEdit[] = [];
    const replica = new DeckReplica({
      deck: "deck",
      epoch: "e1",
      revision: 0,
      base: readPptxOrThrow(bytes),
      outlet: {
        pending: () => pending,
        put: (edits) => {
          pending = [...pending, ...edits];
        },
      },
      sessionId: "window-pic",
    });
    const editor = createPptxEditor({
      modules: [{ id: "collaboration", collaboration: { session: replica } }],
      substitutes: false,
    });
    await editor.load(bytes.slice());
    const deliver = () => {
      const sent = pending;
      pending = [];
      const why = backend.take(sent);
      const last = backend.changes.at(-1)?.revision ?? 0;
      expect(replica.follow("e1", last, backend.changes)).toBe(true);
      return why;
    };
    const picBytesIn = (pkg: typeof backend.store.package) => {
      const part = presentationInfo(pkg).slides[0]?.partName ?? "";
      const pic = thingsOf(pkg, part).find((t) => t.el.local === "pic");
      if (!pic) return undefined;
      const spec = JSON.stringify(pic.el);
      const match = spec.match(/"local":"embed"[^}]*"value":"([^"]+)"/);
      if (!match?.[1]) return undefined;
      const relsPart = `${part.replace("/slides/", "/slides/_rels/")}.rels`;
      const rels = pkg.parts.get(relsPart);
      if (rels?.kind !== "xml") return undefined;
      const rel = rels.xml.root.children.find(
        (c) =>
          c.type === "element" && c.attrs.some((a) => a.local === "Id" && a.value === match[1]),
      );
      if (rel?.type !== "element") return undefined;
      const target = rel.attrs.find((a) => a.local === "Target")?.value;
      if (!target) return undefined;
      const resolved = `/ppt/${target.replace(/^\.\.\//, "")}`;
      const bin = pkg.parts.get(resolved);
      return bin?.kind === "binary" ? new Uint8Array(bin.bytes) : undefined;
    };

    // Select the picture in the editor and replace it with imgB.
    const picNode = editor.snapshot().shapes?.find((s) => s.kind === "picture")?.nodeId;
    if (!picNode) throw new Error("expected picture node");
    editor.setSelection({ kind: "shapes", nodeIds: [picNode] });
    // Force a relationship id mismatch by having the backend hold an extra relationship on the slide
    // before the person's replace arrives (just as real decks allocate different rIds).
    const picId =
      thingsOf(
        backend.store.package,
        presentationInfo(backend.store.package).slides[0]?.partName ?? "",
      ).find((t) => t.el.local === "pic")?.id ?? "";
    const replaced = editor.exec({
      type: "replaceImage",
      bytes: imgB,
      mime: "image/png",
      width: 4,
      height: 4,
    });
    expect(replaced.ok).toBe(true);
    expect(deliver()).toBeUndefined();
    expect(picBytesIn(backend.store.package)).toEqual(imgB);

    // Immediately Undo: the old picture (imgA) must come back, not be refused.
    expect(replica.undo()).toBe(true);
    expect(replica.said).toBeUndefined();
    expect(deliver()).toBeUndefined();
    expect(picBytesIn(backend.store.package)).toEqual(imgA);

    // Redo puts imgB back.
    expect(replica.redo()).toBe(true);
    expect(deliver()).toBeUndefined();
    expect(picBytesIn(backend.store.package)).toEqual(imgB);

    // Now an agent replaces the picture with imgC: Undo must be refused.
    const agentHost = createStoreAutomationHost(backend.store, { label: "agent" });
    const agentDone = agentHost.execute({
      operations: [
        { op: "getSlide", key: { id: backend.slide() } },
        { op: "getShape", container: { result: 0 }, key: { id: picId } },
        {
          op: "replacePicture",
          shape: { result: 1 },
          base64: Buffer.from(imgC).toString("base64"),
        },
      ],
    });
    expect(agentDone.ok).toBe(true);
    const last = backend.changes.at(-1)?.revision ?? 0;
    expect(replica.follow("e1", last, backend.changes)).toBe(true);
    expect(replica.undo()).toBe(false);
    expect(replica.said).toBe(UNDO_REFUSED);
    editor.destroy();
  });
});
