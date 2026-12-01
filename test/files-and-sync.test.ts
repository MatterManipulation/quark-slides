// Files: the window's import, export and paths for local, remote computer and phone, and a
// deck the person makes.
import { randomFillSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { unzipSync, zipSync } from "fflate";
import { PNG } from "pngjs";
import { readPptx } from "../engine/core/src/store/index.ts";
import { Decks, Tools } from "../src/service.js";
import { fixture, layoutId, quarkFolder, scratch, slides } from "./support.js";

it.effect(
  "window file doors import, export, and expose dataDir paths for openPath/fileUrl across devices",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;

      // Person creates a blank deck, imports a deck, exports it, and reads its stored path.
      const created = yield* quark.call(Decks.createDeck, {
        name: "Blank deck",
      });
      expect(created.name).toBe("Blank deck");

      const imported = yield* quark.call(Decks.importFile, {
        path: fixture("sample.pptx"),
        name: "Client update",
      });
      expect(imported).toMatchObject({ name: "Client update", slides: 5 });

      const out = join(folder, "client-update.pptx");
      const exported = yield* quark.call(Decks.exportFile, {
        deck: imported.id,
        path: out,
      });
      expect(exported).toEqual({ path: out, version: 1 });
      const exportedBytes = new Uint8Array(yield* Effect.promise(() => readFile(out)));
      expect(readPptx(exportedBytes).ok).toBe(true);

      // Overwriting asks for replace: true; with replace: true it succeeds.
      const refused = yield* quark
        .call(Decks.exportFile, { deck: imported.id, path: out })
        .pipe(Effect.flip);
      expect(refused.code).toBe("FILE_EXISTS");
      const replaced = yield* quark.call(Decks.exportFile, {
        deck: imported.id,
        path: out,
        replace: true,
      });
      expect(replaced.path).toBe(out);

      // deckPath returns the file in dataDir for client.openPath / client.fileUrl on phone/remote.
      const currentPath = yield* quark.call(Decks.deckPath, { deck: imported.id });
      expect(currentPath.path).toContain(quark.dataDir);
      expect(currentPath.version).toBe(1);
      const v1Path = yield* quark.call(Decks.deckPath, { deck: imported.id, version: 1 });
      expect(v1Path.path).toContain("v1.pptx");
      const missingVersion = yield* quark
        .call(Decks.deckPath, { deck: imported.id, version: 99 })
        .pipe(Effect.flip);
      expect(missingVersion.code).toBe("VERSION_NOT_FOUND");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a deck the person makes starts on one slide, from a template too",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const blank = yield* quark.call(Decks.createDeck, { name: "Blank" });
      const templated = yield* quark.call(Decks.createDeck, {
        name: "From a template",
        template: fixture("sample.pptx"),
      });
      for (const made of [blank, templated]) {
        const { slides: each } = yield* quark.agent.call(Tools.outline, { deck: made.id });
        expect(each).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

/** A PNG of noise, `side` pixels square, which no compression shrinks. */
const noisePng = (side: number) => {
  const png = new PNG({ width: side, height: side });
  randomFillSync(png.data);
  return PNG.sync.write(png, { deflateLevel: 0 });
};

/** A deck of `mb` megabytes: blank.pptx with a picture of noise beside its parts. */
const bigDeck = (mb: number) => {
  const files = unzipSync(new Uint8Array(readFileSync(join(quarkFolder, "assets/blank.pptx"))));
  files["ppt/media/noise.png"] = new Uint8Array(
    noisePng(Math.ceil(Math.sqrt((mb * 1024 * 1024) / 4))),
  );
  return zipSync(files, { level: 0 });
};

it.effect(
  "a deck far past a call's answer opens from its file, and a picture added later travels as a file",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const folder = yield* scratch;
      const big = join(folder, "big.pptx");
      yield* Effect.promise(() => writeFile(big, bigDeck(60)));
      const imported = yield* quark.call(Decks.importFile, { path: big });
      const live = yield* quark.follow(Decks.deck, { deck: imported.id });

      // The window reads where the bytes the store opened are, and they are the deck's.
      const source = yield* quark.call(Decks.source, { deck: imported.id });
      expect(source.path).toContain(quark.dataDir);
      const opened = new Uint8Array(yield* Effect.promise(() => readFile(source.path)));
      expect(opened.length).toBeGreaterThan(60 * 1024 * 1024);
      expect(readPptx(opened).ok).toBe(true);

      // An agent adds a 2 MB picture: the feed names its file, never its bytes.
      const picture = join(folder, "noise.png");
      const bytes = noisePng(720);
      yield* Effect.promise(() => writeFile(picture, bytes));
      const { layouts } = yield* quark.agent.call(Tools.outline, { deck: imported.id });
      yield* quark.agent.call(Tools.edit, {
        deck: imported.id,
        read: [],
        operations: [
          { op: "addSlide", layoutId: layoutId(layouts, "Blank"), ref: "s" },
          { op: "addShape", container: { ref: "s" }, shape: { kind: "picture", path: picture } },
        ] as never,
      });
      const followed = yield* live.until((value) => value.changes.length > 0);
      const added = followed.changes
        .flatMap((change) => change.ops)
        .filter((op) => op.op === "addPart" && op.part.startsWith("/ppt/media/"));
      expect(added).toEqual([
        { op: "addPart", part: expect.any(String), file: expect.any(String) },
      ]);
      const file = (added[0] as { file: string }).file;
      expect(file).toContain(quark.dataDir);
      // Decks.media serves hashed files from the deck's media folder in chunks (for remote covers).
      const hash = file.split(/[\\/]/).at(-1) ?? "";
      const chunks: Buffer[] = [];
      let offset: number | undefined;
      for (;;) {
        const chunk = yield* quark.call(Decks.media, {
          deck: imported.id,
          name: hash,
          ...(offset !== undefined ? { offset } : {}),
        });
        chunks.push(Buffer.from(chunk.base64, "base64"));
        if (chunk.next === undefined) break;
        offset = chunk.next;
      }
      expect(chunks.length).toBeGreaterThan(1);
      expect(new Uint8Array(Buffer.concat(chunks))).toEqual(
        new Uint8Array(yield* Effect.promise(() => readFile(file))),
      );
      // The file holds the part as the deck now keeps it.
      const kept = readPptx(
        new Uint8Array(
          yield* Effect.promise(() =>
            readFile(join(quark.dataDir, "decks", imported.id, "deck.pptx")),
          ),
        ),
      );
      const part = kept.ok ? kept.pkg.parts.get((added[0] as { part: string }).part) : undefined;
      expect(part?.kind === "binary" && part.bytes.length).toBeGreaterThan(bytes.length - 64);
      expect(part?.kind === "binary" && new Uint8Array(part.bytes)).toEqual(
        new Uint8Array(yield* Effect.promise(() => readFile(file))),
      );
      expect(JSON.stringify(followed).length).toBeLessThan(64 * 1024);

      // The source still answers the bytes the store opened, not the deck changed since.
      const again = yield* quark.call(Decks.source, { deck: imported.id });
      expect(again).toEqual(source);
      expect((yield* Effect.promise(() => readFile(source.path))).length).toBe(opened.length);
    }).pipe(Effect.scoped),
  { timeout: 180_000 },
);
