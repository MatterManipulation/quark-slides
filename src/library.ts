// The library: decks, their versions and comments in `library.json`, each deck's `.pptx`
// files beside it in the data folder, and the text measurer. Every change of the library or
// of a deck runs in its one lane (`serial`).
import { join } from "node:path";
import type { StateWriteFailed } from "@matter/sdk";
import { Quark, type QuarkState, State } from "@matter/sdk/backend";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import { Decks } from "./service.js";
import { loadMeasurer, type Measurer } from "./text.js";

export type Store = QuarkState<typeof Decks.state, StateWriteFailed>;

export class SlidesLibrary extends Context.Service<
  SlidesLibrary,
  {
    readonly store: Store;
    /** A deck's folder in the data folder. */
    readonly folder: (deck: string) => string;
    /** The folder of the files the package carries (`quark.json`'s `files`). */
    readonly files: URL;
    /** Runs `work` in the library's one lane: what decides is read there and what writes is
     * written there, one change at a time. */
    readonly serial: <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** HarfBuzz over the carried fonts, loaded the first time text is measured. */
    readonly measurer: Effect.Effect<Measurer>;
    /** Agents Matter said are gone whose decks couldn't be saved as gone yet. */
    readonly goneUnsaved: Ref.Ref<ReadonlySet<string>>;
  }
>()("slides/Library") {
  static readonly layer = (files: URL) =>
    Layer.effect(
      SlidesLibrary,
      Effect.gen(function* () {
        const { dataDir } = yield* Quark;
        const store = yield* State.stored(Decks.state, {
          file: "library.json",
          initial: { decks: [], comments: [] },
        });
        const lane = yield* Semaphore.make(1);
        return {
          store,
          folder: (deck) => join(dataDir, "decks", deck),
          files,
          serial: lane.withPermit,
          measurer: yield* Effect.cached(loadMeasurer(files)),
          goneUnsaved: yield* Ref.make<ReadonlySet<string>>(new Set()),
        };
      }),
    );
}
