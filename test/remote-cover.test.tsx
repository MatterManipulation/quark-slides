// @vitest-environment jsdom
// Another computer's deck cover fetches pictures past the inline budget from that computer,
// never through the window's own computer's file client.
import { testClient, testPeers, testWindowPort } from "@matter/testing";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { Library, SlidePreview } from "../src/model.js";
import { Decks } from "../src/service.js";
import { DecksPlace } from "../ui/DecksPlace.js";
import { views } from "../ui/views.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const HASH = "a".repeat(64);
const REMOTE_PATH = `/tower/data/decks/remote-deck/media/${HASH}`;
const LOCAL_PATH = `/local/data/decks/local-deck/media/${HASH}`;
const BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const EXPECTED_B64 = Buffer.from(BYTES).toString("base64");
const at = "2026-11-27T00:00:00.000Z";

const previewFor = (deck: string, path: string): SlidePreview => ({
  deck,
  name: deck,
  slideCount: 1,
  slideId: "256",
  slideNumber: 1,
  svg: `<svg xmlns="http://www.w3.org/2000/svg"><image href="slides-file:${HASH}"/></svg>`,
  fonts: [],
  pictures: [{ ref: `slides-file:${HASH}`, mime: "image/png", path }],
  width: 640,
  height: 360,
});

const libraryWith = (id: string, name: string): Library => ({
  decks: [
    {
      id,
      name,
      at,
      updatedAt: at,
      slideCount: 1,
      versions: [{ n: 1, at, by: "person", reason: "created", changedSlides: [] }],
    },
  ],
  comments: [],
});

it("fetches another computer's cover pictures from that computer, not the window's own client", async () => {
  const localFileUrls: string[] = [];
  const blobs = new Map<string, Blob>();
  let blobSeq = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
    const id = `blob:test/${++blobSeq}`;
    if (blob instanceof Blob) blobs.set(id, blob);
    return id;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === `local-file://${LOCAL_PATH}`) return new Response(BYTES);
    return new Response("", { status: 404 });
  });

  const local = testWindowPort();
  local.on(Decks.preview, () => previewFor("local-deck", LOCAL_PATH));
  local.set(Decks.state, libraryWith("local-deck", "Local Deck"));

  const remote = testWindowPort();
  remote.on(Decks.preview, () => previewFor("remote-deck", REMOTE_PATH));
  remote.on(Decks.media, ({ offset = 0 }) => {
    const end = Math.min(offset + 4, BYTES.length);
    return {
      base64: Buffer.from(BYTES.subarray(offset, end)).toString("base64"),
      ...(end < BYTES.length ? { next: end } : {}),
    };
  });
  remote.set(Decks.state, libraryWith("remote-deck", "Tower Deck"));

  const client = testClient({
    fileUrl: (path: string) => {
      localFileUrls.push(path);
      return `local-file://${path}`;
    },
  });

  const peers = testPeers(
    [
      { name: "This computer", port: local },
      { name: "Tower", port: remote },
    ],
    { views },
  );
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(peers.window(<DecksPlace client={client} params={{}} />).element);
  });
  // Flush async preview + picture reads.
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  // The window's own client was used for the local cover, never for Tower's path.
  expect(localFileUrls).toContain(LOCAL_PATH);
  expect(localFileUrls).not.toContain(REMOTE_PATH);

  // Tower's backend served its cover's picture chunks; the local backend was never asked.
  const remoteMediaCalls = remote.calls.filter((call) => call.member === "media");
  expect(remoteMediaCalls).toHaveLength(2);
  expect(local.calls.filter((call) => call.member === "media")).toHaveLength(0);

  // Both covers rendered their picture inline into their SVG blob.
  const imgs = [...container.querySelectorAll<HTMLImageElement>("img.slides-preview-img")];
  expect(imgs).toHaveLength(2);
  for (const img of imgs) {
    const svgText = await blobs.get(img.src)?.text();
    expect(svgText).toContain(`data:image/png;base64,${EXPECTED_B64}`);
  }

  await act(async () => root.unmount());
  container.remove();
});
