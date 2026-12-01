import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const root = join(import.meta.dirname, "..");
const Manifest = Schema.Struct({ files: Schema.Array(Schema.String) });

/** A folder laid out as the built package lays out `quark.json`'s `files`: each at its file
 * name alone. `skip` leaves those names out. Removed when the scope ends. */
export const packagedFiles = (skip: readonly string[] = []) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const { files } = Schema.decodeUnknownSync(Manifest)(
        JSON.parse(await readFile(join(root, "quark.json"), "utf8")),
      );
      const folder = await mkdtemp(join(tmpdir(), "slides-files-"));
      for (const file of files)
        if (!skip.includes(basename(file)))
          await copyFile(join(root, file), join(folder, basename(file)));
      return folder;
    }),
    (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
  ).pipe(Effect.map((folder) => pathToFileURL(`${folder}/`)));
