// The faces Slides carries in `quark.json`'s `files`, which the backend measures text with
// and the window draws it with: one list for both. Nothing here reads files.
import type { FontSource } from "../engine/core/src/layout/index.ts";

/** The families Slides carries, by the stem of their files: open faces made to the advance
 * widths of PowerPoint's own (Carlito for Calibri, Liberation Sans for Arial, …). The engine's
 * `FONT_SUBSTITUTES` maps a deck's font names to these. */
export const FAMILIES = {
  Caladea: "Caladea",
  Carlito: "Carlito",
  LiberationMono: "Liberation Mono",
  LiberationSans: "Liberation Sans",
  LiberationSerif: "Liberation Serif",
  Selawik: "Selawik",
  TeXGyreAdventor: "TeX Gyre Adventor",
} as const;

export const STYLES = {
  Regular: { bold: false, italic: false },
  Bold: { bold: true, italic: false },
  Italic: { bold: false, italic: true },
  BoldItalic: { bold: true, italic: true },
} as const;

/** Each face's file in `quark.json`'s `files`, which the package carries at `files/<name>`:
 * `<family stem>-<style>`. */
export const FACE_FILES = [
  "Caladea-Regular.ttf",
  "Caladea-Bold.ttf",
  "Caladea-Italic.ttf",
  "Caladea-BoldItalic.ttf",
  "Carlito-Regular.ttf",
  "Carlito-Bold.ttf",
  "Carlito-Italic.ttf",
  "Carlito-BoldItalic.ttf",
  "LiberationMono-Regular.ttf",
  "LiberationMono-Bold.ttf",
  "LiberationMono-Italic.ttf",
  "LiberationMono-BoldItalic.ttf",
  "LiberationSans-Regular.ttf",
  "LiberationSans-Bold.ttf",
  "LiberationSans-Italic.ttf",
  "LiberationSans-BoldItalic.ttf",
  "LiberationSerif-Regular.ttf",
  "LiberationSerif-Bold.ttf",
  "LiberationSerif-Italic.ttf",
  "LiberationSerif-BoldItalic.ttf",
  "Selawik-Regular.ttf",
  "Selawik-Bold.ttf",
  "TeXGyreAdventor-Regular.otf",
  "TeXGyreAdventor-Bold.otf",
  "TeXGyreAdventor-Italic.otf",
  "TeXGyreAdventor-BoldItalic.otf",
] as const;

/** HarfBuzz's binary, carried beside the faces. */
export const HARFBUZZ = "harfbuzz.wasm";

/** The face a carried file holds, with its bytes. */
export const faceOf = (file: (typeof FACE_FILES)[number], bytes: Uint8Array): FontSource => {
  const [stem, style] = file.replace(/\.\w+$/, "").split("-") as [
    keyof typeof FAMILIES,
    keyof typeof STYLES,
  ];
  return { family: FAMILIES[stem], ...STYLES[style], bytes, origin: "substitute" };
};
