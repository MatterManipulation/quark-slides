// Shared Effect schemas for tool call cards (used by both `ui/views.ts` and `src/service.ts`,
// keeping both in lockstep with no circular imports; imports only `effect/Schema`).
import * as Schema from "effect/Schema";

/** Text a person or an agent gives: something besides spaces, at most `most` characters. */
export const given = (most: number, annotations: { description?: string } = {}) =>
  Schema.String.annotate(annotations).check(
    Schema.isPattern(/\S/, { message: "Give some text." }),
    Schema.isMaxCodePoints(most),
  );

export const DeckName = given(200, { description: "The deck's name, for people." });
export const Body = given(4000, { description: "What to say, in plain words." });

const path = Schema.String.check(Schema.isMinCodePoints(1));
export const deckRef = Schema.String.check(Schema.isMinCodePoints(1)).annotate({
  description: "The deck's id, or its name.",
});
export const slideRef = Schema.String.check(Schema.isMinCodePoints(1)).annotate({
  description: "The slide's id, from matter_slides_outline.",
});
export const fingerprint = Schema.String.annotate({
  description:
    "The slide's `fingerprint` as you last read it, which any change of the slide moves.",
});
export const slideNow = Schema.Struct({ id: Schema.String, fingerprint: Schema.String });
export const next = Schema.String.annotate({ description: "What to do next." });
const editOperation = Schema.Record(Schema.String, Schema.Json).annotate({
  description: "A step: {op, ...its fields, ref?}. operations.md beside the skill lists each.",
});

export const CreateCardInput = Schema.Struct({
  name: DeckName,
  template: Schema.optionalKey(path).annotate({
    description:
      "The absolute path of a .potx or .pptx whose layouts, theme and fonts to use; blank otherwise.",
  }),
});
export const CreateCardResult = Schema.Struct({
  deck: Schema.String,
  size: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  layouts: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  next,
});

export const ImportCardInput = Schema.Struct({
  path: path.annotate({ description: "The absolute path of a .pptx or .potx." }),
  name: Schema.optionalKey(DeckName),
});
/** What an outline says of a deck, and of each slide. */
export const outlineFields = {
  size: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  layouts: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
};
export const outlinedSlide = {
  id: Schema.String,
  fingerprint: Schema.String,
  title: Schema.String,
  hidden: Schema.optionalKey(Schema.Literal(true)),
  openComments: Schema.optionalKey(Schema.Int),
};
export const ImportCardResult = Schema.Struct({
  deck: Schema.String,
  slides: Schema.Int,
  outline: Schema.optionalKey(
    Schema.Struct({ ...outlineFields, slides: Schema.Array(Schema.Struct(outlinedSlide)) }),
  ),
  next,
});

export const EditCardInput = Schema.Struct({
  deck: deckRef,
  read: Schema.optionalKey(Schema.Array(Schema.Struct({ slide: slideRef, fingerprint }))).annotate({
    description:
      "Each existing slide the operations change, as you read it: a change to one it doesn't name is refused. Optional only when they change no existing slide.",
  }),
  operations: Schema.Array(editOperation)
    .check(Schema.isMinLength(1), Schema.isMaxLength(500))
    .annotate({
      description:
        "Steps run in order as one change, all or none. `ref: name` names a step's answer; a later step points at it with {ref: name}.",
    }),
});
export const EditCardResult = Schema.Struct({
  results: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Json).annotate({
      description:
        "What steps answered, by ref (else index): a new thing's {id, slide}, a new slide's id, a read's value.",
    }),
  ),
  changedSlides: Schema.Array(slideNow),
  next,
});

/** What `look` takes and answers: it has no card, as Matter shows the picture it attaches. */
export const LookInput = Schema.Struct({
  deck: deckRef,
  slides: Schema.Array(slideRef)
    .check(Schema.isMinLength(1), Schema.isMaxLength(8))
    .annotate({ description: "One slide, drawn large, or up to 8, two across in this order." }),
});
export const LookResult = Schema.Struct({
  deck: Schema.String,
  slides: Schema.Array(
    Schema.Struct({ id: Schema.String, number: Schema.Int, fingerprint: Schema.String }),
  ),
  summary: Schema.String,
});
