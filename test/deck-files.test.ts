// A window's deck files: the pictures a change names as files are fetched once and replayed
// as the engine takes them, and a file that doesn't come is said plainly.
import { afterEach, expect, it, vi } from "vitest";
import type { Change } from "../src/model.js";
import { DeckFileFailed, inlinePictures, withFiles } from "../ui/deck-files.js";

afterEach(() => vi.unstubAllGlobals());

const client = { fileUrl: (path: string) => `matter-file://${path}` };
const change = (revision: number, file: string): Change => ({
  revision,
  ops: [{ op: "addPart", part: `/ppt/media/image${revision}.png`, file }],
});

it("fetches each picture a change names once, and replays it as bytes", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return new Response(new Uint8Array([1, 2, 3]));
  });
  const got = new Map<string, string>();
  const changes = [
    change(1, "/deck/media/a"),
    change(2, "/deck/media/a"),
    change(3, "/deck/media/b"),
  ];
  const full = await withFiles(client, changes, 1, got);
  expect(full.map((each) => each.revision)).toEqual([2, 3]);
  expect(full[0]?.ops).toEqual([{ op: "addPart", part: "/ppt/media/image2.png", base64: "AQID" }]);
  expect(asked).toEqual(["matter-file:///deck/media/a", "matter-file:///deck/media/b"]);
  await withFiles(client, changes, 1, got);
  expect(asked).toHaveLength(2);
});

it("says plainly when a file doesn't come", async () => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  await expect(withFiles(client, [change(1, "/gone")], 0, new Map())).rejects.toBeInstanceOf(
    DeckFileFailed,
  );
});

it("reads only the pictures the backend listed, never a path a deck's own text names", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return new Response(new Uint8Array([1, 2, 3]));
  });
  const listed = `slides-file:${"b".repeat(64)}`;
  const planted = `slides-file:image/png;${encodeURIComponent("/home/someone/.ssh/id_ed25519")}`;
  const svg = `<svg><text>${planted}</text><image href="${listed}"/></svg>`;
  const drawn = await inlinePictures(client, svg, [
    { ref: listed, mime: "image/png", path: "/data/decks/d1/media/b" },
  ]);
  expect(asked).toEqual(["matter-file:///data/decks/d1/media/b"]);
  expect(drawn).toContain('href="data:image/png;base64,AQID"');
  expect(drawn).toContain(planted);
});
