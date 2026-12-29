// A deck's file after one change: what the change didn't touch is copied from the file as
// opened or last saved, however that file's archive was made, and the deck opens again.
import { randomFillSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate, zipSync } from "fflate";
import { expect, it } from "vitest";
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { packageForSave } from "../engine/core/src/automation/commands/save-repair.ts";
import {
  type Element,
  presentationInfo,
  readPptx,
  shapeTreeOf,
  specOf,
} from "../engine/core/src/store/index.ts";
import { opened, writeKeeping } from "../src/package-bytes.js";
import { fixture } from "./support.js";

const deck = new Uint8Array(readFileSync(fixture("pictures.pptx")));
const picture = "ppt/media/image1.png";
const slide = "ppt/slides/slide1.xml";

/** The file `bytes` becomes once the first thing on its first slide has moved. */
const moved = (bytes: Uint8Array) => {
  const read = readPptx(bytes);
  if (!read.ok) throw new Error(`The deck didn't open: ${read.error.reason}`);
  const store = openStore(read.pkg);
  const from = opened(store.package, bytes);
  const part = presentationInfo(store.package).slides[0].partName;
  const holder = store.package.parts.get(part);
  if (holder?.kind !== "xml") throw new Error("The first slide has a tree");
  const offset = (at: Element): Element | undefined =>
    at.local === "off" && at.attrs.some((attr) => attr.value !== "0")
      ? at
      : at.children.flatMap((child) => (child.type === "element" ? (offset(child) ?? []) : []))[0];
  const node = offset(holder.xml.root)?.id;
  if (node === undefined) throw new Error("The first slide has a thing with a place");
  store.transact([
    { op: "setAttribute", part, node, name: { ns: "", local: "x" }, value: "700001" },
  ]);
  return writeKeeping(from, packageForSave(store.package)).bytes;
};

// A save leaves out a picture no slide shows, and its relationship; the store keeps both.
it("a picture deleted, saved and brought back is in the next save, every other part as it was", () => {
  // The deck's XML as another program spells it, which the engine's writer wouldn't.
  const before = Object.fromEntries(
    Object.entries(unzipSync(deck)).map(([name, bytes]) => [
      name,
      /\.(xml|rels)$/.test(name) ? strToU8(strFromU8(bytes).replaceAll("/>", " />")) : bytes,
    ]),
  );
  const file = zipSync(before);
  const read = readPptx(file);
  if (!read.ok) throw new Error(`The deck didn't open: ${read.error.reason}`);
  const store = openStore(read.pkg);
  const part = `/${slide}`;
  const tree = shapeTreeOf(store.package, part);
  if (!tree) throw new Error("The first slide has things");
  const pictures = tree.children.flatMap((each, index) =>
    each.type === "element" && each.kind === "pic" ? [{ each, index }] : [],
  );
  store.transact(pictures.map(({ each }) => ({ op: "removeNode", part, node: each.id })));
  const without = writeKeeping(opened(read.pkg, file), packageForSave(store.package));
  expect(unzipSync(without.bytes)[picture]).toBeUndefined();
  // The next save copies the changed slide's entry from this one, whatever it holds.
  const entries = new Map(without.saved.entries).set(part, strToU8("copied"));
  const next = writeKeeping({ ...without.saved, entries }, packageForSave(store.package));
  expect(strFromU8(unzipSync(next.bytes)[slide])).toBe("copied");

  store.transact(
    pictures.map(({ each, index }) => ({
      op: "insertNode",
      part,
      parent: tree.id,
      index,
      spec: specOf(each),
    })),
  );
  const back = unzipSync(writeKeeping(without.saved, packageForSave(store.package)).bytes);
  expect(Object.keys(back).sort()).toEqual(Object.keys(before).sort());
  expect(
    Object.keys(back).filter((name) => Buffer.compare(back[name], before[name]) !== 0),
  ).toEqual([slide]);
});

/** The central directory's records: each entry's name, where its record starts, its checksum. */
const records = (zip: Uint8Array) => {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let at = view.getUint32(zip.length - 6, true);
  return Array.from({ length: view.getUint16(zip.length - 12, true) }, () => {
    const start = at;
    const length = view.getUint16(at + 28, true);
    at += 46 + length + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const name = new TextDecoder().decode(zip.subarray(start + 46, start + 46 + length));
    return { name, start, checksum: view.getUint32(start + 16, true) };
  });
};

/** The deck as a program that streams its zip writes it: sizes after each entry's data. */
const streamed = () => {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((_, chunk) => chunks.push(chunk));
  for (const [name, bytes] of Object.entries(unzipSync(deck))) {
    const entry = new ZipDeflate(name);
    zip.add(entry);
    entry.push(bytes, true);
  }
  zip.end();
  return new Uint8Array(Buffer.concat(chunks));
};

/** `bytes` with one byte of `entry`'s directory record, `at` its start, made wrong. */
const mislabelled = (bytes: Uint8Array, entry: string, at: number) => {
  const start = records(bytes).find(({ name }) => name === entry)?.start;
  if (start === undefined) throw new Error(`The deck has ${entry}`);
  bytes[start + at] ^= 0xff;
  return bytes;
};
const withFolder = () => zipSync({ ...unzipSync(deck), "ppt/": new Uint8Array() });

it.each([
  ["with sizes after the data", streamed],
  ["with a wrong checksum", () => mislabelled(deck.slice(), picture, 16)],
  ["with a folder packed an unknown way", () => mislabelled(withFolder(), "ppt/", 10)],
])("a change to a deck zipped %s keeps every other part's bytes", (_, made) => {
  const saved = moved(made());
  const before = unzipSync(deck);
  const after = unzipSync(saved);
  expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
  expect(
    Object.keys(after).filter((name) => Buffer.compare(after[name], before[name]) !== 0),
  ).toEqual([slide]);
  const entries = records(saved);
  expect(entries[0].name).toBe("[Content_Types].xml");
  for (const { name, checksum } of entries) expect(checksum, name).toBe(crc32(after[name]));
});

// Deflated, a blank bitmap is a thousandth of its size, which the reader refuses as a zip bomb.
const blank = new Uint8Array(40_000_000);
it.each([
  ["stored whole", { [picture]: [blank, { level: 0 }] as const }],
  // The save drops the photo, whose size let the deck open.
  [
    "beside a photo no slide uses",
    { [picture]: blank, "ppt/media/photo.png": randomFillSync(new Uint8Array(400_000)) },
  ],
])("a deck with a blank bitmap %s opens again after a change", (_, parts) => {
  const saved = moved(zipSync({ ...unzipSync(deck), ...parts } as Parameters<typeof zipSync>[0]));
  expect(readPptx(saved).ok).toBe(true);
  expect(Buffer.compare(unzipSync(saved)[picture], blank)).toBe(0);
});
