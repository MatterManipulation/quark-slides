// @vitest-environment jsdom
// Template chooser title and accessible button name; Linux export overwrite prompt (never twice
// on macOS/Windows) and quiet confirmation line with the exported file's name.
import type { QuarkClient } from "@matter/sdk/window";
import { testClient, testFailure, testPeers, testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Library } from "../src/model.js";
import { Decks } from "../src/service.js";
import { DecksPlace } from "../ui/DecksPlace.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const at = "2026-11-27T00:00:00.000Z";
const oneDeckLibrary: Library = {
  decks: [
    {
      id: "d1",
      name: "tardigrades",
      at,
      updatedAt: at,
      slideCount: 1,
      versions: [{ n: 1, at, by: "person", reason: "created", changedSlides: [] }],
    },
  ],
  comments: [],
};

const makeClient = (overrides: Partial<QuarkClient> = {}) =>
  testClient({
    fileUrl: (path: string) => `local-file://${path}`,
    pickFile: vi.fn(async () => null),
    pickSaveFile: vi.fn(async () => null),
    ...overrides,
  });

const mountDecks = async (port: ReturnType<typeof testWindowPort>, client: QuarkClient) => {
  const peers = testPeers([{ name: "This computer", port }], { views });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(peers.window(<DecksPlace client={client} params={{}} />).element);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
};

it("From a template keeps its label as its accessible name and titles its chooser for templates", async () => {
  const pickFile = vi.fn(async () => null);
  const local = testWindowPort();
  local.set(Decks.state, oneDeckLibrary);
  const { container, unmount } = await mountDecks(local, makeClient({ pickFile }));

  const buttons = [...container.querySelectorAll<HTMLButtonElement>("button")];
  const fromTemplate = buttons.find((b) => b.textContent?.trim() === "From a template");
  const importBtn = buttons.find((b) => b.textContent?.trim() === "Import");
  expect(fromTemplate).toBeDefined();
  // Accessible name must be its label ("From a template"), not the hover tooltip sentence.
  const accName = fromTemplate?.getAttribute("aria-label") ?? fromTemplate?.textContent?.trim();
  expect(accName).toBe("From a template");

  await act(async () => fromTemplate?.click());
  expect(pickFile).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Choose a template", extensions: ["pptx", "potx"] }),
  );

  await act(async () => importBtn?.click());
  expect(pickFile).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Choose a deck", extensions: ["pptx", "potx"] }),
  );

  await unmount();
});

it("on Linux asks once before replacing an existing file on export and shows a quiet line after success", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64)");

  const exportCalls: Array<{ deck: string; path: string; replace?: boolean }> = [];
  const local = testWindowPort();
  local.on(Decks.preview, () => ({
    deck: "d1",
    name: "tardigrades",
    slideCount: 0,
    fonts: [],
    pictures: [],
    width: 640,
    height: 360,
  }));
  local.on(Decks.exportFile, (arg) => {
    exportCalls.push(arg);
    if (!arg.replace) {
      throw testFailure({ code: "FILE_EXISTS", message: "That file already exists." });
    }
    return { path: arg.path, version: 1 };
  });
  local.set(Decks.state, oneDeckLibrary);
  const pickSaveFile = vi.fn(async () => "/home/user/Downloads/tardigrades.pptx");
  const { container, unmount } = await mountDecks(local, makeClient({ pickSaveFile }));

  // Open the deck's menu and trigger Export as .pptx…
  const more = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Options for tardigrades"]',
  );
  expect(more).not.toBeNull();
  await act(async () => more?.click());
  const exportItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes("Export as .pptx"),
  );
  expect(exportItem).toBeDefined();
  await act(async () => exportItem?.click());

  // First call must NOT pass replace: true on Linux.
  expect(exportCalls).toHaveLength(1);
  expect(exportCalls[0]).toEqual({ deck: "d1", path: "/home/user/Downloads/tardigrades.pptx" });

  // Slides asks once itself ("Replace tardigrades.pptx?").
  expect(document.body.textContent).toContain("Replace tardigrades.pptx?");

  // Confirm replacement.
  const replaceBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === "Replace",
  );
  expect(replaceBtn).toBeDefined();
  await act(async () => replaceBtn?.click());

  expect(exportCalls).toHaveLength(2);
  expect(exportCalls[1]).toEqual({
    deck: "d1",
    path: "/home/user/Downloads/tardigrades.pptx",
    replace: true,
  });

  // Quiet confirmation line names the exported file.
  const status = [...container.querySelectorAll<HTMLElement>('[role="status"]')].find((el) =>
    el.textContent?.includes("tardigrades.pptx"),
  );
  expect(status).toBeDefined();

  await unmount();
});

it("on macOS passes replace: true directly without asking twice and shows the exported file name", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)",
  );

  const exportCalls: Array<{ deck: string; path: string; replace?: boolean }> = [];
  const local = testWindowPort();
  local.on(Decks.preview, () => ({
    deck: "d1",
    name: "tardigrades",
    slideCount: 0,
    fonts: [],
    pictures: [],
    width: 640,
    height: 360,
  }));
  local.on(Decks.exportFile, (arg) => {
    exportCalls.push(arg);
    return { path: arg.path, version: 1 };
  });
  local.set(Decks.state, oneDeckLibrary);
  const pickSaveFile = vi.fn(async () => "/Users/sam/Downloads/tardigrades.pptx");
  const { container, unmount } = await mountDecks(local, makeClient({ pickSaveFile }));

  const more = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Options for tardigrades"]',
  );
  await act(async () => more?.click());
  const exportItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) =>
    el.textContent?.includes("Export as .pptx"),
  );
  await act(async () => exportItem?.click());

  expect(exportCalls).toEqual([
    { deck: "d1", path: "/Users/sam/Downloads/tardigrades.pptx", replace: true },
  ]);
  expect(document.body.textContent).not.toContain("Replace tardigrades.pptx?");
  const status = [...container.querySelectorAll<HTMLElement>('[role="status"]')].find((el) =>
    el.textContent?.includes("tardigrades.pptx"),
  );
  expect(status).toBeDefined();

  await unmount();
});
