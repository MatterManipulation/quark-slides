// A deck's bytes reach a window as files, never in a call's answer or a state: the bytes the
// backend's store opened (`Decks.source` names the file) and each picture a change adds (the
// change names its file). The window fetches each by its link (`client.fileUrl`), which works
// from any device and from another computer's Matter.
import type { QuarkClient } from "@matter/sdk/window";
import { toBase64 } from "../engine/core/src/automation/commands/base64.ts";
import type { Change, SvgPicture } from "../src/model.js";

/** Why a file of the deck didn't come: said once, in place of the deck. */
export class DeckFileFailed extends Error {}

/** The bytes of the deck's file at `path`, on the deck's computer. */
export async function deckBytes(client: Pick<QuarkClient, "fileUrl">, path: string) {
  const answer = await fetch(client.fileUrl(path)).catch(() => undefined);
  if (!answer?.ok) throw new DeckFileFailed("Slides couldn't read this deck's file.");
  return new Uint8Array(await answer.arrayBuffer());
}

/** Each change after `revision` with the pictures it names as files fetched in: what the
 * engine replays. `got` keeps what was fetched, by file, for calls meanwhile; the caller may
 * clear it once a change is replayed. */
export async function withFiles(
  client: Pick<QuarkClient, "fileUrl">,
  changes: readonly Change[],
  revision: number,
  got: Map<string, string>,
): Promise<Change[]> {
  const fresh = changes.filter((change) => change.revision > revision);
  const files = new Set(
    fresh.flatMap((change) =>
      change.ops.flatMap((op) => (op.op === "addPart" && "file" in op ? [op.file] : [])),
    ),
  );
  const here = new Map<string, string>();
  await Promise.all(
    [...files].map(async (file) => {
      const known = got.get(file) ?? toBase64(await deckBytes(client, file));
      got.set(file, known);
      here.set(file, known);
    }),
  );
  return fresh.map((change) => ({
    ...change,
    ops: change.ops.map((op) =>
      op.op === "addPart" && "file" in op
        ? { op: "addPart", part: op.part, base64: here.get(op.file) ?? "" }
        : op,
    ),
  }));
}

/** Where `inlinePictures` fetches picture files from: a computer's file client, or a reader
 * bound to that computer's backend (for another computer's cover under `<On>`). */
export type PictureSource =
  | Pick<QuarkClient, "fileUrl">
  | { readPicture(path: string): Promise<Uint8Array | undefined> };

/** `svg` with each picture the backend listed for it (`pictures`, `src/look.ts`) fetched and
 * put inline, as an image drawn from an SVG loads nothing. Only those are read: a path written
 * in the SVG itself, which a deck's own text can be, is never read. A picture that doesn't come
 * is left out: the slide draws without it. */
export async function inlinePictures(
  source: PictureSource,
  svg: string,
  pictures: readonly SvgPicture[],
) {
  const named = pictures.filter((picture) => svg.includes(picture.ref));
  if (named.length === 0) return svg;
  const inline = new Map<string, string>();
  const readOne = async ({ ref, mime, path }: SvgPicture) => {
    const bytes = await ("fileUrl" in source
      ? deckBytes(source, path)
      : source.readPicture(path)
    ).catch(() => undefined);
    inline.set(ref, bytes ? `data:${mime};base64,${toBase64(bytes)}` : "");
  };
  if ("fileUrl" in source) {
    await Promise.all(named.map(readOne));
  } else {
    for (const picture of named) await readOne(picture);
  }
  return [...inline].reduce((drawn, [ref, url]) => drawn.replaceAll(ref, url), svg);
}
