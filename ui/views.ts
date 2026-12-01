import { defineViews } from "@matter/sdk/window";
import * as Schema from "effect/Schema";
import {
  CreateCardInput,
  CreateCardResult,
  EditCardInput,
  EditCardResult,
  ImportCardInput,
  ImportCardResult,
} from "../src/card-schemas.js";

const deckAt = Schema.Struct({ id: Schema.String, slide: Schema.optionalKey(Schema.String) });

/** The window's places: the decks; one deck at a slide; that deck's slide show, alone on
 * black, and its presenter view; each deck as a gluon (`held-deck`); and the live cards drawn
 * under tool calls where a picture says more than words. */
export const views = defineViews({
  /** `choose` asks for a `.pptx` to import as the window arrives: the palette's "Import a deck…". */
  decks: {
    title: "Decks",
    params: Schema.Struct({ choose: Schema.optionalKey(Schema.Literal(true)) }),
  },
  deck: { title: "Deck", parent: "decks", params: deckAt },
  present: { title: "Slide show", params: deckAt },
  presenter: { title: "Presenter view", params: deckAt },
  "held-deck": { title: "Deck", gluon: { place: "deck" } },
  "deck-created": {
    title: "Deck created",
    card: { input: CreateCardInput, result: CreateCardResult },
  },
  "deck-imported": {
    title: "Deck imported",
    card: { input: ImportCardInput, result: ImportCardResult },
  },
  "deck-edited": {
    title: "Deck updated",
    card: { input: EditCardInput, result: EditCardResult },
  },
});
