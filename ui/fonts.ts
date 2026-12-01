// The faces Slides carries, read in the window from the files the package carries beside its
// bundle (`./files/`), and HarfBuzz from there too: nothing is fetched from elsewhere. Read once
// for the page's life; the editor and the window's own pictures both draw with them.
import {
  createHarfBuzzMeasurer,
  type FontSource,
  initializeHarfBuzz,
  setHarfBuzzWasmUrl,
} from "../engine/core/src/layout/index.ts";
import { registerFontFaces } from "../engine/core/src/output/font-faces.ts";
import { FACE_FILES, faceOf, HARFBUZZ } from "../src/faces.js";

/** A carried file, beside the window's bundle. */
export const carried = (file: string) => new URL(`./files/${file}`, import.meta.url);

let faces: Promise<readonly FontSource[]> | undefined;
/** The carried faces, with their bytes. */
export const carriedFaces = (): Promise<readonly FontSource[]> => {
  faces ??= Promise.all(
    FACE_FILES.map(async (file) => {
      const response = await fetch(carried(file));
      if (!response.ok) throw new Error(`The font ${file} didn't load (${response.status})`);
      return faceOf(file, new Uint8Array(await response.arrayBuffer()));
    }),
  );
  return faces;
};

let shaping: Promise<void> | undefined;
/** HarfBuzz, from the carried binary. Its place is read once a page. */
export const harfBuzz = (): Promise<void> => {
  shaping ??= (() => {
    setHarfBuzzWasmUrl(carried(HARFBUZZ));
    return initializeHarfBuzz();
  })();
  return shaping;
};

type Measurer = ReturnType<typeof createHarfBuzzMeasurer>;
let measuring: Promise<Measurer> | undefined;
/** A measurer over the carried faces, its faces registered with the page under their ids, so
 * what the window paints itself draws with the bytes it measured. */
export const pageMeasurer = (): Promise<Measurer> => {
  measuring ??= (async () => {
    await harfBuzz();
    const measurer = createHarfBuzzMeasurer([...(await carriedFaces())]);
    await registerFontFaces(document, measurer.faces).ready;
    return measurer;
  })();
  return measuring;
};

const registered = new Set<string>();
/** Registers the carried file `file` with the page under `family`, as the backend's pictures
 * name their faces. */
export const registerFace = async (family: string, file: string) => {
  if (registered.has(family)) return;
  registered.add(family);
  const response = await fetch(carried(file));
  if (!response.ok) return;
  const face = new FontFace(family, await response.arrayBuffer());
  await face.load().catch(() => undefined);
  document.fonts.add(face);
};
