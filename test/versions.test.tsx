// @vitest-environment jsdom
// The versions panel: a restore the person declined says nothing; each Restore names its version.
// And the slide list's dots, on the slides changed since the last version.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Declined } from "@matter/sdk";
import { testClient, testFailure, testPeers, testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { presentationInfo, readPptx, writePptx } from "../engine/core/src/store/index.ts";
import type { Change, DeckRecord } from "../src/model.js";
import { slideMarks } from "../src/person-edits.js";
import { Decks } from "../src/service.js";
import { DeckPlace } from "../ui/DeckPlace.js";
import { said, Versions } from "../ui/Versions.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The files beside the window's bundle: no text is measured here.
vi.mock("../ui/fonts.js", () => ({ carriedFaces: async () => [], harfBuzz: async () => {} }));
afterEach(() => vi.unstubAllGlobals());

/** A one-pixel PNG. */
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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

it("dots the slides changed since the last version, and fetches no version's file for it", async () => {
  const pkgOf = (bytes: Uint8Array) => {
    const read = readPptx(bytes);
    if (!read.ok) throw new Error("reads");
    return read.pkg;
  };
  // The backend's deck: two slides, its commits, and its versions' files.
  const store = openStore(
    pkgOf(new Uint8Array(readFileSync(join(import.meta.dirname, "../assets/blank.pptx")))),
  );
  const host = createStoreAutomationHost(store);
  const run = (...operations: Record<string, unknown>[]) => {
    const done = host.execute({ operations: operations as never });
    if (!done.ok) throw new Error(JSON.stringify(done.results));
  };
  run({ op: "addSlide" }, { op: "addSlide" });
  const file = () => writePptx(packageForSave(store.package));
  const source = file();
  const versions = [source];
  const opened = store.revision;
  const changes: Change[] = [];
  store.subscribe((change) => {
    // The feed names an added picture by its file, which the window fetches.
    const ops = (change.ops ?? []).map((op) =>
      op.op === "addPart" && "base64" in op ? { op: op.op, part: op.part, file: "/photo" } : op,
    );
    changes.push({ revision: change.toRevision - opened, ops: ops as never });
  });

  const fetched: string[] = [];
  let send = () => {};
  const sent = new Promise<void>((resolve) => {
    send = resolve;
  });
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(String(url));
    if (String(url).endsWith("/photo")) {
      await sent;
      return new Response(Buffer.from(PIXEL, "base64"));
    }
    return new Response(source as BodyInit);
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const port = testWindowPort();
  const tell = () => {
    const kept = versions.map((_, i) => ({ ...deck.versions[0], n: i + 1 }) as never);
    port.set(Decks.state, { decks: [{ ...deck, versions: kept }], comments: [] });
    const revision = store.revision - opened;
    port.set(Decks.deck, { epoch: "e1", revision, changes: [...changes] }, { deck: "d1" });
  };
  port.on(Decks.source, () => ({ epoch: "e1", path: "/opened.pptx" }));
  port.on(Decks.version, ({ version }) => ({ path: `/v${version}.pptx` }));
  const answerMarks = () =>
    port.on(Decks.versionMarks, ({ version }) =>
      slideMarks(pkgOf(versions[version - 1] ?? new Uint8Array())),
    );
  answerMarks();
  tell();

  const client = testClient({ fileUrl: (path) => `local-file://${path}` });
  const peers = testPeers([{ name: "This computer", port }], { views });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(peers.window(<DeckPlace client={client} params={{ id: "d1" }} />).element),
  );
  /** Waits for the list to show these slides, each with a dot or not. */
  const dots = (expected: boolean[]) =>
    vi.waitFor(async () => {
      await act(async () => {});
      const labels = [...container.querySelectorAll(".slides-list [aria-label^='Slide ']")].map(
        (slide) => slide.getAttribute("aria-label") ?? "",
      );
      expect(labels.map((label) => label.includes("changed since"))).toEqual(expected);
    });
  const change = async (...operations: Record<string, unknown>[]) => {
    run(...operations);
    await act(async () => tell());
  };
  const keep = async () => {
    versions.push(file());
    await act(async () => tell());
  };
  const ids = presentationInfo(store.package).slides.map((slide) => slide.sldId);
  const slideAt = (index: number) => ({ op: "getSlide", key: { id: ids[index] } });

  await dots([false, false]);
  await change(slideAt(0), { op: "setSlideHidden", slide: { result: 0 }, hidden: true });
  await dots([true, false]);
  await change(slideAt(1), { op: "setSlideNotes", slide: { result: 0 }, text: "Say this" });
  await dots([true, true]);
  await keep();
  await dots([false, false]);
  await change({ op: "addSlide", index: 0 });
  await dots([true, false, false]);

  // A version kept with a change whose picture is still on its way: the dots wait for it.
  const shape = { kind: "picture", base64: PIXEL };
  run(slideAt(1), { op: "addShape", container: { result: 0 }, shape });
  await keep();
  await vi.waitFor(() => expect(fetched).toContain("local-file:///photo"), 5000);
  await dots([true, false, false]);
  send();
  await dots([false, false, false]);

  // A version kept as the connection dropped: its marks are asked for again once it is back.
  const back = peers.away("This computer");
  port.fail(Decks.versionMarks, { code: "UNREACHED", message: "Away." });
  await keep();
  await dots([false, false, false]);
  answerMarks();
  await act(async () => back());
  await change(slideAt(0), { op: "setSlideHidden", slide: { result: 0 }, hidden: false });
  await dots([false, true, false]);

  // The connection dropped and came back before the failure was told.
  let asks = 0;
  let lose = () => {};
  const lost = new Promise<void>((resolve) => {
    lose = resolve;
  });
  port.on(Decks.versionMarks, async ({ version }) => {
    asks += 1;
    if (asks === 1) {
      await lost;
      throw testFailure({ code: "UNREACHED", message: "Away." });
    }
    return slideMarks(pkgOf(versions[version - 1] ?? new Uint8Array()));
  });
  await keep();
  const again = peers.away("This computer");
  await act(async () => again());
  await act(async () => lose());
  await change(slideAt(1), { op: "setSlideNotes", slide: { result: 0 }, text: "And this" });
  await dots([false, false, true]);
  expect(asks).toBe(2);
  await act(async () => root.unmount());
  expect(fetched).toEqual(["local-file:///opened.pptx", "local-file:///photo"]);
});
