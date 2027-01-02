// What Matter's page does for the backend, which has no canvas: a slide's SVG drawn to a PNG.
// The SVG names each font by its face id; the page reads those faces from the files the
// package carries and puts them inline, as an image loads nothing from the page.
import type { QuarkClient } from "@matter/sdk/window";
import type { PictureAsk } from "../src/service.js";
import { inlinePictures } from "./deck-files.js";

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
};

const faceRule = async ({ family, file }: PictureAsk["fonts"][number]) => {
  const response = await fetch(new URL(`./files/${file}`, import.meta.url));
  if (!response.ok) throw new Error(`The font ${file} didn't load (${response.status})`);
  const type = file.endsWith(".otf") ? "font/otf" : "font/ttf";
  const data = base64(new Uint8Array(await response.arrayBuffer()));
  return `@font-face{font-family:"${family}";src:url(data:${type};base64,${data});}`;
};

/** The slide drawn at its size, as a base64 PNG, or a JPEG where the PNG is past `pngMost`. */
export async function draw(client: Pick<QuarkClient, "fileUrl">, ask: PictureAsk): Promise<string> {
  const rules = await Promise.all(ask.fonts.map(faceRule));
  const style = `<style>${rules.join("")}</style>`;
  const pictured = await inlinePictures(client, ask.svg, ask.pictures);
  const svg = pictured.replace(/^(<svg[^>]*>)/, `$1${style}`);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image(ask.width, ask.height);
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = ask.width;
    canvas.height = ask.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas to draw on");
    context.drawImage(image, 0, 0, ask.width, ask.height);
    const kept = (type: string, quality?: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    const png = await kept("image/png");
    const large = png && ask.pngMost !== undefined && png.size > ask.pngMost;
    const blob = large ? await kept("image/jpeg", 0.8) : png;
    if (!blob) throw new Error("The canvas made no picture");
    return base64(new Uint8Array(await blob.arrayBuffer()));
  } finally {
    URL.revokeObjectURL(url);
  }
}
