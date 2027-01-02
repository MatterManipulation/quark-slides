import { readFile, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { MAX_IMAGE_BYTES } from "../engine/core/src/automation/commands/shape-commands.ts";
import { MAX_IMPORT_BYTES } from "../engine/core/src/automation/plan-import.ts";
import {
  attr,
  CONTENT_TYPES_PART,
  elements,
  normalizePartName,
  readPptx,
  relationshipsOf,
} from "../engine/core/src/store/index.ts";
import { Tools } from "../src/service.js";
import { edit, fill, fixture, layoutId, scratch, slides } from "./support.js";

/** A one-pixel PNG for picture tests. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const words = "Agents make the deck; the person directs it. ".repeat(6).trim();

it.effect(
  "a blank deck made and changed by an agent exports, and imports back the same",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;
      const made = yield* quark.agent.call(Tools.create, { name: "Plan" });
      expect(made.layouts.map((layout) => layout.name)).toEqual([
        "Title Slide",
        "Title and Content",
        "Section Header",
        "Two Content",
        "Title Only",
        "Blank",
      ]);
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Slide") },
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title and Content") },
      ]);
      const [first, second] = (yield* quark.agent.call(Tools.outline, { deck: "Plan" })).slides;
      if (!first || !second) throw new Error("Two slides were added");
      yield* fill(quark, made.deck, first.id, "Launch plan", "Q3");
      yield* fill(quark, made.deck, second.id, "Steps", "Build\nShip");
      // A text box three inches (216 pt) wide: HarfBuzz in the built backend wraps the words
      // into nine lines of 18 pt at 1.2, and the box grows to them and its insets.
      yield* edit(quark, made.deck, [
        { op: "getSlide", key: { id: second.id } },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "textBox", text: words },
          box: { left: 72, top: 72, width: 216 },
        },
      ]);
      const read = yield* quark.agent.call(Tools.read, { deck: made.deck, slide: second.id });
      expect(read.things.find((thing) => thing.text === words)?.box).toEqual([72, 72, 216, 201.6]);
      // Paragraphs read back as the lines they were written.
      expect(read.things.map((thing) => thing.text)).toContain("Build\nShip");
      const outline = yield* quark.agent.call(Tools.outline, { deck: made.deck, full: true });
      expect(outline.slides.map(({ layout, title }) => ({ layout, title }))).toEqual([
        { layout: "Title Slide", title: "Launch plan" },
        { layout: "Title and Content", title: "Steps" },
      ]);

      const out = join(folder, "plan.pptx");
      const exportedMeta = yield* quark.agent.call(Tools.export, { deck: made.deck, path: out });
      const exported = new Uint8Array(yield* Effect.promise(() => readFile(out)));
      expect(exportedMeta).toMatchObject({
        version: 2,
        bytes: exported.byteLength,
      });
      const again = yield* quark.agent.call(Tools.import, { path: out, name: "Plan again" });
      // What every agent asks for next comes with it.
      const {
        size,
        layouts,
        slides: outlined,
      } = yield* quark.agent.call(Tools.outline, {
        deck: again.deck,
      });
      expect(again.outline).toEqual({ size, layouts, slides: outlined });
      expect(again.slides).toBe(outlined.length);
      const back = join(folder, "again.pptx");
      yield* quark.agent.call(Tools.export, { deck: again.deck, path: back });
      expect(new Uint8Array(yield* Effect.promise(() => readFile(back)))).toEqual(exported);
      const reread = yield* quark.agent.call(Tools.outline, { deck: again.deck, full: true });
      expect(
        reread.slides.map(({ id, layout, title, things }) => ({ id, layout, title, things })),
      ).toEqual(
        outline.slides.map(({ id, layout, title, things }) => ({ id, layout, title, things })),
      );
      // A second export over the same path asks first.
      const refused = yield* Effect.flip(
        quark.agent.call(Tools.export, { deck: made.deck, path: out }),
      );
      expect(refused).toMatchObject({ _tag: "FILE_EXISTS" });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "updating a deck keeps every part it didn't change byte for byte",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;
      const source = fixture("sample.pptx");
      const { deck } = yield* quark.agent.call(Tools.import, { path: source });
      const { slides: all } = yield* quark.agent.call(Tools.outline, { deck });
      const second = all[1];
      if (!second) throw new Error("The sample has slides");
      const read = yield* quark.agent.call(Tools.read, { deck, slide: second.id });
      const worded = read.things.find((thing) => thing.text);
      if (!worded) throw new Error("The sample's second slide has text");
      yield* edit(quark, deck, [
        { op: "getSlide", key: { id: second.id } },
        { op: "getShape", container: { result: 0 }, key: { id: worded.id } },
        { op: "setText", shape: { result: 1 }, text: "New words" },
      ]);
      const out = join(folder, "updated.pptx");
      yield* quark.agent.call(Tools.export, { deck, path: out });
      const before = unzipSync(new Uint8Array(yield* Effect.promise(() => readFile(source))));
      const after = unzipSync(new Uint8Array(yield* Effect.promise(() => readFile(out))));
      expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
      const changed = Object.keys(after).filter(
        (name) =>
          Buffer.compare(Buffer.from(after[name] ?? []), Buffer.from(before[name] ?? [])) !== 0,
      );
      expect(changed).toEqual(["ppt/slides/slide2.xml"]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "paths given by an agent must be regular files within the byte limit before reading",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;
      const made = yield* quark.agent.call(Tools.create, { name: "Limits" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Blank") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");

      // A directory (not a regular file) is refused with NOT_A_FILE on import, create and edit.
      expect(yield* Effect.flip(quark.agent.call(Tools.import, { path: folder }))).toMatchObject({
        _tag: "NOT_A_FILE",
        path: folder,
      });
      expect(
        yield* Effect.flip(quark.agent.call(Tools.create, { name: "From dir", template: folder })),
      ).toMatchObject({ _tag: "NOT_A_FILE", path: folder });
      expect(
        yield* Effect.flip(
          edit(quark, made.deck, [
            { op: "getSlide", key: { id: slide.id } },
            {
              op: "addShape",
              container: { result: 0 },
              shape: { kind: "picture", path: folder },
              box: { left: 72, top: 72, width: 72, height: 72 },
            },
          ]),
        ),
      ).toMatchObject({ _tag: "NOT_A_FILE", path: folder });

      // Oversized sparse files are refused with FILE_TOO_LARGE before reading.
      const bigDeck = join(folder, "huge.pptx");
      const bigPic = join(folder, "huge.png");
      yield* Effect.promise(async () => {
        await writeFile(bigDeck, "");
        await truncate(bigDeck, MAX_IMPORT_BYTES + 1);
        await writeFile(bigPic, "");
        await truncate(bigPic, MAX_IMAGE_BYTES + 1);
      });
      expect(yield* Effect.flip(quark.agent.call(Tools.import, { path: bigDeck }))).toMatchObject({
        _tag: "FILE_TOO_LARGE",
        path: bigDeck,
        limit: MAX_IMPORT_BYTES,
      });
      expect(
        yield* Effect.flip(quark.agent.call(Tools.create, { name: "Huge", template: bigDeck })),
      ).toMatchObject({ _tag: "FILE_TOO_LARGE", path: bigDeck, limit: MAX_IMPORT_BYTES });
      expect(
        yield* Effect.flip(
          edit(quark, made.deck, [
            { op: "getSlide", key: { id: slide.id } },
            {
              op: "addShape",
              container: { result: 0 },
              shape: { kind: "picture", path: bigPic },
              box: { left: 72, top: 72, width: 72, height: 72 },
            },
          ]),
        ),
      ).toMatchObject({ _tag: "FILE_TOO_LARGE", path: bigPic, limit: MAX_IMAGE_BYTES });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "deleting the last use of an imported picture leaves no dangling relationship or content type",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;
      const pic = join(folder, "dot.png");
      yield* Effect.promise(() => writeFile(pic, PIXEL_PNG));

      // Build a deck containing a picture, then add a content-type Override for that image so
      // both relationship and content-type cleanup are exercised on import -> delete -> export.
      const made = yield* quark.agent.call(Tools.create, { name: "With pic" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Blank") },
      ]);
      const [s0] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!s0) throw new Error("A slide was added");
      yield* edit(quark, made.deck, [
        { op: "getSlide", key: { id: s0.id } },
        {
          op: "addShape",
          container: { result: 0 },
          shape: { kind: "picture", path: pic },
          box: { left: 72, top: 72, width: 72, height: 72 },
        },
      ]);
      const seedPath = join(folder, "seed.pptx");
      yield* quark.agent.call(Tools.export, { deck: made.deck, path: seedPath });
      const seedEntries = unzipSync(
        new Uint8Array(yield* Effect.promise(() => readFile(seedPath))),
      );
      const imageEntry = Object.keys(seedEntries).find((name) => name.startsWith("ppt/media/"));
      if (!imageEntry) throw new Error("Expected an image part in the exported deck");
      const ctRaw = strFromU8(seedEntries["[Content_Types].xml"] ?? new Uint8Array());
      seedEntries["[Content_Types].xml"] = strToU8(
        ctRaw.replace(
          "</Types>",
          `<Override PartName="/${imageEntry}" ContentType="image/png"/></Types>`,
        ),
      );
      const withOverride = join(folder, "with-override.pptx");
      yield* Effect.promise(() => writeFile(withOverride, zipSync(seedEntries)));

      // Import the deck with its picture, delete the picture, and export.
      const imported = yield* quark.agent.call(Tools.import, { path: withOverride });
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: imported.deck })).slides;
      if (!slide) throw new Error("Imported deck has a slide");
      const read = yield* quark.agent.call(Tools.read, { deck: imported.deck, slide: slide.id });
      const picture = read.things.find((thing) => thing.type === "image");
      if (!picture) throw new Error("Expected imported picture on the slide");
      yield* quark.agent.call(Tools.edit, {
        deck: imported.deck,
        read: [{ slide: slide.id, fingerprint: read.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide.id } },
          { op: "getShape", container: { result: 0 }, key: { id: picture.id } },
          { op: "deleteShape", shape: { result: 1 } },
        ],
      });
      const outPath = join(folder, "cleaned.pptx");
      yield* quark.agent.call(Tools.export, { deck: imported.deck, path: outPath });
      const outBytes = new Uint8Array(yield* Effect.promise(() => readFile(outPath)));
      const parsed = readPptx(outBytes);
      if (!parsed.ok) throw new Error(`Exported deck failed to parse: ${parsed.error.reason}`);

      // The image part is gone.
      expect(parsed.pkg.parts.has(`/${imageEntry}`)).toBe(false);
      // No relationship in the saved package points to a missing part.
      for (const name of parsed.pkg.parts.keys()) {
        const relMatch = /^(.*)\/_rels\/([^/]+)\.rels$/i.exec(name);
        const source =
          name === "/_rels/.rels" ? "/" : relMatch ? `${relMatch[1]}/${relMatch[2]}` : undefined;
        if (!source) continue;
        for (const rel of relationshipsOf(parsed.pkg, source)) {
          if (!rel.external && rel.target) {
            expect(parsed.pkg.parts.has(rel.target)).toBe(true);
          }
        }
      }
      // No content-type Override points to a missing part.
      const ctPart = parsed.pkg.parts.get(CONTENT_TYPES_PART);
      if (ctPart?.kind !== "xml") throw new Error("Missing content types");
      for (const el of elements(ctPart.xml.root)) {
        if (el.local !== "Override") continue;
        const partName = attr(el, "PartName");
        const norm = partName ? normalizePartName(partName) : undefined;
        if (norm?.ok) expect(parsed.pkg.parts.has(norm.partName)).toBe(true);
      }
      // The saved deck re-imports cleanly.
      const reimported = yield* quark.agent.call(Tools.import, {
        path: outPath,
        name: "Cleaned again",
      });
      expect(reimported.slides).toBe(1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "saving an imported deck with duplicate identical pictures merges them to one media part and export reports its byte size",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;
      const pic = join(folder, "tex.png");
      yield* Effect.promise(() => writeFile(pic, PIXEL_PNG));

      // Make a 2-slide deck with a picture on slide 1, then manually duplicate its media part
      // and give slide 2 its own copy of the exact same bytes to mimic an un-deduplicated import.
      const made = yield* quark.agent.call(Tools.create, { name: "Seed" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Blank"), ref: "s1" },
        { op: "addSlide", layoutId: layoutId(made.layouts, "Blank"), ref: "s2" },
        {
          op: "addShape",
          container: { ref: "s1" },
          shape: { kind: "picture", path: pic },
          box: { left: 20, top: 20, width: 100, height: 100 },
        },
        {
          op: "addShape",
          container: { ref: "s2" },
          shape: { kind: "picture", path: pic },
          box: { left: 20, top: 20, width: 100, height: 100 },
        },
      ]);
      const seedPath = join(folder, "seed-dup.pptx");
      yield* quark.agent.call(Tools.export, { deck: made.deck, path: seedPath });
      const entries = unzipSync(new Uint8Array(yield* Effect.promise(() => readFile(seedPath))));
      const mediaEntry = Object.keys(entries).find((name) => name.startsWith("ppt/media/"));
      if (!mediaEntry) throw new Error("Expected a media part");
      const mediaBytes = entries[mediaEntry];
      if (!mediaBytes) throw new Error("Expected media bytes");
      const dupMedia = "ppt/media/dup-copy.png";
      entries[dupMedia] = new Uint8Array(mediaBytes);
      const s2Rels = entries["ppt/slides/_rels/slide2.xml.rels"];
      if (!s2Rels) throw new Error("Expected slide2 rels");
      entries["ppt/slides/_rels/slide2.xml.rels"] = strToU8(
        strFromU8(s2Rels).replace(mediaEntry.replace("ppt/", "../"), "../media/dup-copy.png"),
      );
      const dupPath = join(folder, "imported-dup.pptx");
      yield* Effect.promise(() => writeFile(dupPath, zipSync(entries)));

      // Import the bloated deck, touch slide 1 so a save runs, and export.
      const imported = yield* quark.agent.call(Tools.import, { path: dupPath, name: "Imported" });
      const [s1] = (yield* quark.agent.call(Tools.outline, { deck: imported.deck })).slides;
      if (!s1) throw new Error("Expected slide 1");
      yield* edit(quark, imported.deck, [
        { op: "getSlide", key: { id: s1.id }, ref: "s1" },
        { op: "setTitle", slide: { ref: "s1" }, text: "Deduplicated" },
      ]);
      const outPath = join(folder, "slim.pptx");
      const exported = yield* quark.agent.call(Tools.export, {
        deck: imported.deck,
        path: outPath,
      });
      const outBytes = new Uint8Array(yield* Effect.promise(() => readFile(outPath)));
      expect(exported.bytes).toBe(outBytes.byteLength);
      const outEntries = unzipSync(outBytes);
      const outMedia = Object.keys(outEntries).filter((name) => name.startsWith("ppt/media/"));
      expect(outMedia).toHaveLength(1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "an agent's export over a file asks the person, naming it, and keeps the file on a no",
  () =>
    Effect.gen(function* () {
      const folder = yield* scratch;
      const out = join(folder, "plan.pptx");
      yield* Effect.promise(() => writeFile(out, "the person's own file"));
      const no = yield* slides("cancelled");
      const made = yield* no.agent.call(Tools.create, { name: "Plan" });
      const declined = yield* Effect.flip(
        no.agent.call(Tools.export, { deck: made.deck, path: out, replace: true }),
      );
      expect(declined).toMatchObject({ code: "DECLINED" });
      expect(no.asked.map(({ input }) => input)).toEqual([
        expect.objectContaining({
          title: "Replace plan.pptx?",
          rows: [{ label: "File", value: out }],
        }),
      ]);
      expect(yield* Effect.promise(() => readFile(out, "utf8"))).toBe("the person's own file");
      // A new file asks nothing beyond the call's approval.
      const fresh = join(folder, "fresh.pptx");
      yield* no.agent.call(Tools.export, { deck: made.deck, path: fresh, replace: true });
      expect(no.asked).toHaveLength(1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "an edit that changes a slide its read doesn't name is refused whole, naming it, and adding slides needs no read",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Guarded" });
      const blank = layoutId(made.layouts, "Blank");
      const added = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        operations: [
          { op: "addSlide", layoutId: blank, ref: "a" },
          { op: "addSlide", layoutId: blank, ref: "b" },
        ],
      });
      const a = added.results?.a as string;
      const b = added.results?.b as string;
      const seen = yield* quark.agent.call(Tools.read, { deck: made.deck, slide: a });
      const box = (slide: string) => [
        { op: "getSlide", key: { id: slide }, ref: `s${slide}` },
        {
          op: "addShape",
          container: { ref: `s${slide}` },
          shape: { kind: "textBox", text: "Hello" },
          box: { left: 48, top: 48, width: 200 },
        },
      ];
      const refused = yield* Effect.flip(
        quark.agent.call(Tools.edit, {
          deck: made.deck,
          read: [{ slide: a, fingerprint: seen.fingerprint }],
          operations: [...box(a), ...box(b)] as never,
        }),
      );
      expect(refused).toMatchObject({ code: "SLIDES_UNREAD", slides: [b] });
      // Nothing was written: slide a is as it was read.
      const again = yield* quark.agent.call(Tools.read, { deck: made.deck, slide: a });
      expect(again.fingerprint).toBe(seen.fingerprint);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "an edit is guarded by the run that commits it: one its new slide's id makes work can't change an unread slide",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Once" });
      const blank = layoutId(made.layouts, "Blank");
      const added = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        operations: [
          { op: "addSlide", layoutId: blank, ref: "a" },
          { op: "addSlide", layoutId: blank, ref: "b" },
        ],
      });
      const a = added.results?.a as string;
      const b = added.results?.b as string;
      yield* edit(quark, made.deck, [
        { op: "getSlide", key: { id: b }, ref: "b" },
        { op: "deleteSlide", slide: { ref: "b" } },
      ]);
      // The new slide takes the id after b's, which the deck has issued; a step finds it by
      // that id, and another changes slide a, which the edit doesn't name as read.
      const next = String(Number(b) + 1);
      const refused = yield* Effect.flip(
        quark.agent.call(Tools.edit, {
          deck: made.deck,
          operations: [
            { op: "addSlide", layoutId: blank },
            { op: "getSlide", key: { id: next }, ref: "n" },
            {
              op: "addShape",
              container: { ref: "n" },
              shape: { kind: "textBox", text: "New" },
              box: { left: 48, top: 48, width: 200 },
            },
            { op: "getSlide", key: { id: a }, ref: "a" },
            {
              op: "addShape",
              container: { ref: "a" },
              shape: { kind: "textBox", text: "Unseen" },
              box: { left: 48, top: 48, width: 200 },
            },
          ] as never,
        }),
      );
      expect(refused).toMatchObject({ code: "SLIDES_UNREAD", slides: [a] });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
