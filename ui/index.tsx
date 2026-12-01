import { defineUi } from "@matter/sdk/window";
import { Controller } from "./Controller.js";
import { DeckGluon } from "./DeckGluon.js";
import { DeckPlace } from "./DeckPlace.js";
import { DecksPlace } from "./DecksPlace.js";
import { PresenterPlace, PresentPlace } from "./Present.js";
import { DeckCreatedCard, DeckEditedCard, DeckImportedCard } from "./SlideCard.js";
import "./styles/surface.css";
import "./styles/window.css";
import "./integration.css";
import { views } from "./views.js";

export default defineUi({
  views,
  components: {
    decks: DecksPlace,
    deck: DeckPlace,
    present: PresentPlace,
    presenter: PresenterPlace,
    "held-deck": DeckGluon,
    "deck-created": DeckCreatedCard,
    "deck-imported": DeckImportedCard,
    "deck-edited": DeckEditedCard,
  },
  Controller,
});
