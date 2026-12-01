import { expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { loadMeasurer } from "../src/text.ts";
import { packagedFiles } from "./packaged-files.ts";

// A file of its own: HarfBuzz reads its binary's place once per process.
it.effect("HarfBuzz loads only from the carried files", () =>
  Effect.gen(function* () {
    const files = yield* packagedFiles(["harfbuzz.wasm"]);
    const exit = yield* Effect.exit(loadMeasurer(files));
    if (Exit.isSuccess(exit)) throw new Error("HarfBuzz loaded without its carried binary");
    expect(String(Cause.squash(exit.cause))).toContain("HarfBuzz WASM binary could not be loaded");
  }).pipe(Effect.scoped),
);
