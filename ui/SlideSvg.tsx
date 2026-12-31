// Lightweight SVG rendering for slide previews in gluon tiles and tool cards.
// Inlines packaged fonts via @font-face (cached per file) and draws into an isolated <img>.
import { useEffect, useEffectEvent, useState } from "react";
import type { SlidePreview } from "../src/model.js";
import { inlinePictures, type PictureSource } from "./deck-files.js";

const NO_PICTURES: SlidePreview["pictures"] = [];
const fontCache = new Map<string, Promise<string>>();

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
};

const loadFontRule = (family: string, file: string): Promise<string> => {
  const key = `${family}\0${file}`;
  const cached = fontCache.get(key);
  if (cached) return cached;
  const loading = fetch(new URL(`./files/${file}`, import.meta.url))
    .then(async (response) => {
      if (!response.ok) return "";
      const type = file.endsWith(".otf") ? "font/otf" : "font/ttf";
      const data = base64(new Uint8Array(await response.arrayBuffer()));
      return `@font-face{font-family:"${family}";src:url(data:${type};base64,${data});}`;
    })
    .catch(() => "");
  fontCache.set(key, loading);
  return loading;
};

/** Draws a SlidePreview's SVG into an isolated, aspect-fitted image. */
export function SlideSvg({
  client,
  preview,
  alt,
}: {
  client: PictureSource;
  preview: SlidePreview;
  alt: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // The SVG names its faces, so the same SVG is the same picture, though every answer lists them
  // anew. One with pictures kept as files is built at each answer: one that didn't load may now.
  const files = preview.pictures.length > 0 ? preview.pictures : NO_PICTURES;
  const parts = useEffectEvent((svg: string, pictures: SlidePreview["pictures"]) =>
    Promise.all([
      inlinePictures(client, svg, pictures),
      Promise.all(preview.fonts.map(({ family, file }) => loadFontRule(family, file))),
    ]),
  );

  useEffect(() => {
    if (!preview.svg) {
      setSrc(null);
      setLoaded(false);
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    void parts(preview.svg, files).then(([rawSvg, rules]) => {
      if (cancelled) return;
      const style = rules.some(Boolean) ? `<style>${rules.join("")}</style>` : "";
      const full = style ? rawSvg.replace(/^(<svg[^>]*>)/, `$1${style}`) : rawSvg;
      url = URL.createObjectURL(new Blob([full], { type: "image/svg+xml" }));
      setSrc(url);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [preview.svg, files]);

  if (!src) return null;
  // WebKit paints an SVG on its way before its faces are ready, without the words, and not again
  // once they are: its first paint waits until it is whole.
  return (
    <img
      className="slides-preview-img"
      style={loaded ? undefined : { visibility: "hidden" }}
      onLoad={() => setLoaded(true)}
      onError={() => setLoaded(true)}
      src={src}
      alt={alt}
      width={preview.width}
      height={preview.height}
    />
  );
}
