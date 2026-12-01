import { readFile } from "node:fs/promises";
import * as Effect from "effect/Effect";
import {
  createHarfBuzzMeasurer,
  initializeHarfBuzz,
  type RegisteredFace,
  setHarfBuzzWasmUrl,
  type TextMeasurer,
} from "../engine/core/src/layout/index.ts";
import { FACE_FILES, faceOf, HARFBUZZ } from "./faces.js";

/** A measurer over the carried faces, which paint names by each face's id. */
export type Measurer = TextMeasurer & { readonly faces: readonly RegisteredFace[] };

/** A measurer over the faces Slides carries, shaped by HarfBuzz, both read from `files`: the
 * package's folder of carried files. Nothing is fetched. A file missing there is a broken
 * package, so it fails as a defect. HarfBuzz reads its binary's place once per process: load
 * one measurer per run, as a later call can't move it to another folder. */
export const loadMeasurer = (files: URL): Effect.Effect<Measurer> =>
  Effect.promise(async () => {
    setHarfBuzzWasmUrl(new URL(HARFBUZZ, files));
    await initializeHarfBuzz();
    const sources = await Promise.all(
      FACE_FILES.map(async (file) =>
        faceOf(file, new Uint8Array(await readFile(new URL(file, files)))),
      ),
    );
    return createHarfBuzzMeasurer(sources);
  });

/** The carried file of the face paint names `id`, or undefined for another face. */
export const fileOfFace = (measurer: Measurer, id: string): string | undefined => {
  const at = measurer.faces.findIndex((face) => face.id === id);
  return at >= 0 ? FACE_FILES[at] : undefined;
};
