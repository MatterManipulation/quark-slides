// What Slides keeps and sends: decks, their versions and comments (`library.json`), and the
// store operations of each committed change, which a window replays. Each deck's `.pptx` is a file of
// its own in the data folder (`library.ts`).
import { GLUON_LIMITS, gluonKey, gluonRefSchema } from "@matter/sdk";
import * as Schema from "effect/Schema";
import type { ClipboardRelationship } from "../engine/core/src/contracts/index.ts";
import { Body, DeckName, given } from "./card-schemas.js";

export { Body, DeckName, given };

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const VersionNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** Gluons attached to a comment or hand-off: each once, up to Matter's limit. */
export const HeldGluons = Schema.Array(gluonRefSchema)
  .check(Schema.isMaxLength(GLUON_LIMITS.carried))
  .check(
    Schema.makeFilter((gluons) => new Set(gluons.map(gluonKey)).size === gluons.length, {
      message: "Each gluon goes once.",
    }),
  );
export type HeldGluons = typeof HeldGluons.Type;

/** A gluon as an agent names it from `matter_gluons`. */
export const GluonPointer = Schema.Struct({
  quark: gluonRefSchema.fields.quark.fields.id,
  kind: gluonRefSchema.fields.kind,
  id: gluonRefSchema.fields.id,
}).annotate({
  description: "A gluon as matter_gluons names it: its quark's id, its kind and id.",
});
export type GluonPointer = typeof GluonPointer.Type;

/** An attached gluon as an agent reads it: owner's quark id, never installation id. */
export const AttachedGluon = Schema.Struct({
  quark: Schema.String,
  kind: Schema.String,
  id: Schema.String,
  title: Schema.String,
});
export type AttachedGluon = typeof AttachedGluon.Type;

/** Converts stored gluon refs to the agent-facing pointer shape. */
export const attachedGluonsOut = (gluons: readonly (typeof gluonRefSchema.Type)[]) =>
  gluons.map((gluon) => ({
    quark: gluon.quark.id,
    kind: gluon.kind,
    id: gluon.id,
    title: gluon.title,
  }));

const agentKnown = {
  /** What Matter tells it by: for the life of its conversation, or its client's session. */
  id: Schema.String,
  /** Matter said it is gone for good: its conversation was deleted, or its client left. */
  gone: Schema.optionalKey(Schema.Literal(true)),
};

/** An agent as Matter stamped a call of its (`Call.agent`), without how it may work. */
export const AgentRecord = Schema.Union([
  Schema.Struct({ ...agentKnown, kind: Schema.Literal("matter"), name: Schema.String }),
  Schema.Struct({
    ...agentKnown,
    kind: Schema.Literal("quark"),
    name: Schema.String,
    quark: Schema.Struct({ id: Schema.String, title: Schema.String }),
  }),
  Schema.Struct({
    ...agentKnown,
    kind: Schema.Literal("outside"),
    name: Schema.optionalKey(Schema.String),
  }),
]);
export type AgentRecord = typeof AgentRecord.Type;

/** An agent's name and qualifier (`rest`) for people: never lets an outside client masquerade. */
export const agentNamed = (agent: Readonly<AgentRecord>): { name: string; rest: string } =>
  agent.kind === "quark"
    ? { name: agent.name, rest: ` in ${agent.quark.title}` }
    : agent.kind === "outside"
      ? { name: agent.name ?? "An agent", rest: " outside Matter" }
      : { name: agent.name, rest: "" };

export const agentName = (agent: Readonly<AgentRecord>) => {
  const { name, rest } = agentNamed(agent);
  return name + rest;
};

/** Matter's own agent, as Matter names it: a hand-off with no agent goes to it. */
export const MATTER_AGENT_NAME = "Matter";

/** What the person had selected when handing a deck over. */
export const Selection = Schema.Struct({
  slide: Schema.String,
  thing: Schema.optionalKey(Schema.String),
});
export type Selection = typeof Selection.Type;

/** The person's hand-off to an agent, until the next version or hand-back. */
export const HandoffRecord = Schema.Struct({
  at: Schema.String,
  /** Whom it was handed to: the deck's agent then; none, Matter's own. */
  to: Schema.optionalKey(AgentRecord),
  /** When an agent took the feedback. */
  pickedUp: Schema.optionalKey(Schema.String),
  /** Who took it, as Matter stamped the call. */
  picker: Schema.optionalKey(AgentRecord),
  /** Who took it, by name alone, when the caller had no agent stamp. */
  pickedUpBy: Schema.optionalKey(Schema.String),
  /** What was selected in Slides when the person handed it over. */
  selected: Schema.optionalKey(Selection),
  /** Gluons the person attached to the hand-off. */
  gluons: Schema.optionalKey(HeldGluons),
  /** An optional short note the person gave with the hand-off. */
  note: Schema.optionalKey(Schema.String),
});
export type HandoffRecord = typeof HandoffRecord.Type;

/** Whom a hand-off goes to, by name: Matter's own agent without one. */
export const whom = (agent: Readonly<AgentRecord> | undefined) =>
  agent ? agentName(agent) : MATTER_AGENT_NAME;

/** Where a hand-off stands: waiting, picked up, or held by a gone agent. */
export const handoffState = ({ to, pickedUp, picker }: Readonly<HandoffRecord>) =>
  (pickedUp ? picker?.gone : to?.gone) ? "gone" : pickedUp ? "picked" : "waiting";

/** Whether an agent has a deck, in one plain line. */
export const handoffLine = ({ to, pickedUp, picker, pickedUpBy }: Readonly<HandoffRecord>) => {
  if (pickedUp) {
    const name = picker ? agentName(picker) : (pickedUpBy ?? whom(to));
    return picker?.gone ? `${name} is gone` : `${name} is revising it`;
  }
  if (to?.gone) return `${agentName(to)} is gone`;
  return to?.kind === "outside"
    ? `Handed to ${agentName(to)}: it reads your comments if it asks again`
    : `Handed to ${whom(to)}`;
};

/** Why a version was kept. */
export const Reason = Schema.Literals([
  "created",
  "imported",
  "asked",
  "export",
  "hand-off",
  "comment",
  "restored",
]);
export type Reason = typeof Reason.Type;

export const VersionRecord = Schema.Struct({
  n: VersionNumber,
  at: Schema.String,
  by: Schema.String,
  reason: Reason,
  note: Schema.optionalKey(Schema.String),
  /** The slides (`p:sldId/@id`) the version changed or added since the one before. */
  changedSlides: Schema.Array(Schema.String),
});
export type VersionRecord = typeof VersionRecord.Type;

export const DeckRecord = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  at: Schema.String,
  versions: Schema.Array(VersionRecord),
  /** When the deck was last changed (slides edited, renamed, or a version kept). */
  updatedAt: Schema.optionalKey(Schema.String),
  /** Number of slides currently in the deck, kept in sync on add/edit/import. */
  slideCount: Schema.optionalKey(count),
  /** The highest slide id the deck has held, one deleted since included: a new slide takes an
   * id above it, so no slide takes a deleted one's comments or Undo. */
  slideIdsAbove: Schema.optionalKey(Schema.Int),
  /** The agent that made its latest agent version; none for a deck only the person made. */
  agent: Schema.optionalKey(AgentRecord),
  /** Active hand-off to an agent, cleared when finished or taken back. */
  handoff: Schema.optionalKey(HandoffRecord),
  /** When an agent last read comments: comments made after it are flagged new. */
  lastPickup: Schema.optionalKey(Schema.String),
  /** Previous pickup time before `lastPickup`. */
  priorPickup: Schema.optionalKey(Schema.String),
});
export type DeckRecord = typeof DeckRecord.Type;

/** What a deck without a name is called. */
export const UNTITLED = "Untitled deck";

/** Decks newest first, by latest change or version time. */
export const newestFirst = (decks: readonly Readonly<DeckRecord>[]) =>
  [...decks].sort((a, b) =>
    (b.updatedAt ?? b.versions.at(-1)?.at ?? b.at).localeCompare(
      a.updatedAt ?? a.versions.at(-1)?.at ?? a.at,
    ),
  );

/** A part of a slide, in points from its top left. */
export const Region = Schema.Struct({
  left: Schema.Finite,
  top: Schema.Finite,
  width: Schema.Finite.check(Schema.isGreaterThan(0)),
  height: Schema.Finite.check(Schema.isGreaterThan(0)),
});
export type Region = typeof Region.Type;

export const Reply = Schema.Struct({ by: Schema.String, body: Schema.String, at: Schema.String });

/** A comment on a version: on a slide, by the slide's id, which stays when the slide moves;
 * on a thing of it, by the thing's id; or on a region of it. May carry gluons the person attached. */
export const CommentRecord = Schema.Struct({
  id: Schema.String,
  deck: Schema.String,
  version: VersionNumber,
  slide: Schema.String,
  thing: Schema.optionalKey(Schema.String),
  region: Schema.optionalKey(Region),
  body: Schema.String,
  by: Schema.String,
  at: Schema.String,
  status: Schema.Literals(["open", "resolved"]),
  replies: Schema.Array(Reply),
  gluons: Schema.optionalKey(HeldGluons),
});
export type CommentRecord = typeof CommentRecord.Type;

export const Library = Schema.Struct({
  decks: Schema.Array(DeckRecord),
  comments: Schema.Array(CommentRecord),
});
export type Library = typeof Library.Type;

// The store's operations (`engine/core/src/store/store/ops.ts`), as a commit made them.
const name = Schema.String.check(Schema.isMaxCodePoints(1024));
const attr = Schema.Struct({
  ns: name,
  local: name,
  prefix: Schema.optionalKey(name),
  value: Schema.String,
});
export interface NodeSpec {
  readonly ns: string;
  readonly local: string;
  readonly prefix?: string;
  readonly attrs?: readonly (typeof attr.Type)[];
  readonly nsDecls?: readonly { readonly prefix: string; readonly uri: string }[];
  readonly children?: readonly (NodeSpec | { readonly text: string })[];
}
export const NodeSpecSchema: Schema.Codec<NodeSpec> = Schema.Struct({
  ns: name,
  local: name,
  prefix: Schema.optionalKey(name),
  attrs: Schema.optionalKey(Schema.Array(attr)),
  nsDecls: Schema.optionalKey(Schema.Array(Schema.Struct({ prefix: name, uri: name }))),
  children: Schema.optionalKey(
    Schema.Array(
      Schema.Union([
        Schema.Struct({ text: Schema.String }),
        Schema.suspend((): Schema.Codec<NodeSpec> => NodeSpecSchema),
      ]),
    ),
  ),
});
const at = { part: name };
const index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const Op = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("setAttribute"),
    ...at,
    node: name,
    name: Schema.Struct({ ns: name, local: name, prefix: Schema.optionalKey(name) }),
    value: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ op: Schema.Literal("setText"), ...at, node: name, text: Schema.String }),
  Schema.Struct({
    op: Schema.Literal("insertNode"),
    ...at,
    parent: name,
    index,
    spec: NodeSpecSchema,
  }),
  Schema.Struct({ op: Schema.Literal("removeNode"), ...at, node: name }),
  Schema.Struct({ op: Schema.Literal("moveNode"), ...at, node: name, parent: name, index }),
  Schema.Struct({
    op: Schema.Literal("addPart"),
    ...at,
    xml: Schema.optionalKey(Schema.String),
    base64: Schema.optionalKey(Schema.String),
  }),
  /** A binary part added, as the file in the deck's folder that holds its bytes. */
  Schema.Struct({ op: Schema.Literal("addPart"), ...at, file: Schema.String }),
  Schema.Struct({ op: Schema.Literal("removePart"), ...at }),
]);
export type Op = typeof Op.Type;

/** One committed change of a deck in this run: its revision after, and the operations as the
 * store committed them. */
export const Change = Schema.Struct({
  revision: count,
  ops: Schema.Array(Op),
});
export type Change = typeof Change.Type;

/** A deck as a window follows it: the store it opened this run (`epoch`, whose bytes
 * `source` answers) and every change since, in order. Replaying them on those bytes gives
 * the deck now, with the store's own node ids. */
export const DeckLive = Schema.Struct({
  epoch: Schema.String,
  revision: count,
  changes: Schema.Array(Change),
  /** Last slide `matter_slides_show` asked an open window of this deck to show. */
  show: Schema.optionalKey(Schema.Struct({ slide: Schema.String, id: Schema.String })),
});
export type DeckLive = typeof DeckLive.Type;

// The person's edits, as the window sends them (`src/person-edits.ts` applies a thing's).
const slideId = Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(64));
const CarriedSchema: Schema.Codec<ClipboardRelationship> = Schema.Struct({
  id: name,
  type: name,
  part: Schema.String,
  contentType: Schema.String,
  base64: Schema.String,
  target: Schema.optionalKey(Schema.String),
  relationships: Schema.optionalKey(
    Schema.Array(Schema.suspend((): Schema.Codec<ClipboardRelationship> => CarriedSchema)),
  ),
});
const mediaMap = Schema.Record(Schema.String, CarriedSchema);
export const ThingEditSchema = Schema.Struct({
  kind: Schema.Literal("thing"),
  slide: slideId,
  thing: slideId,
  aspect: Schema.Literals(["text", "box", "whole"]),
  to: Schema.NullOr(NodeSpecSchema),
  at: Schema.optionalKey(index),
  in: Schema.optionalKey(slideId),
  expect: Schema.optionalKey(Schema.NullOr(NodeSpecSchema)),
  media: Schema.optionalKey(mediaMap),
  expectMedia: Schema.optionalKey(mediaMap),
});
/** One edit of the person's: a thing's part set, a slide's notes, a slide moved, deleted,
 * duplicated as a slide of a given id, a deleted slide brought back, or a first slide added to
 * a deck that has none (`as` its id). An Undo or Redo carries
 * `expect`, what it must still be. */
export const PersonEdit = Schema.Union([
  ThingEditSchema,
  Schema.Struct({
    kind: Schema.Literal("notes"),
    slide: slideId,
    text: Schema.String.check(Schema.isMaxCodePoints(100_000)),
    expect: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("move"),
    slide: slideId,
    to: index,
    expect: Schema.optionalKey(index),
  }),
  Schema.Struct({
    kind: Schema.Literal("delete"),
    slide: slideId,
    /** The slide's mark (`slideMark`) as the person's gesture left it. */
    expect: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("duplicate"), slide: slideId, as: slideId }),
  Schema.Struct({ kind: Schema.Literal("restore"), slide: slideId, at: index }),
  Schema.Struct({ kind: Schema.Literal("add"), as: slideId }),
]);
export type PersonEdit = typeof PersonEdit.Type;

/** A picture a slide's SVG names as a file (`ref`), as the backend issued it for that deck:
 * a window resolves only these, so a deck's own text can never name a file to read. */
export const SvgPicture = Schema.Struct({
  ref: Schema.String,
  mime: Schema.String,
  path: Schema.String,
});
export type SvgPicture = typeof SvgPicture.Type;

/** A slide's lightweight SVG preview for gluon tiles and tool cards. */
export const SlidePreview = Schema.Struct({
  deck: Schema.String,
  name: Schema.String,
  slideCount: count,
  slideId: Schema.optionalKey(Schema.String),
  slideNumber: Schema.optionalKey(Schema.Int),
  svg: Schema.optionalKey(Schema.String),
  fonts: Schema.Array(Schema.Struct({ family: Schema.String, file: Schema.String })),
  pictures: Schema.Array(SvgPicture),
  width: Schema.Int,
  height: Schema.Int,
});
export type SlidePreview = typeof SlidePreview.Type;
