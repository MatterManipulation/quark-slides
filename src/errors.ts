// The failures a caller of Slides can act on. Each class owns its words.
import { CodedError } from "@matter/sdk";
import * as Schema from "effect/Schema";

export class DeckNotFound extends CodedError<DeckNotFound>()("DECK_NOT_FOUND", {
  fields: {
    deck: Schema.String,
    /** The ids of the decks that share the name given, when several do. */
    sharing: Schema.optionalKey(Schema.Array(Schema.String)),
  },
  message: ({ sharing }) =>
    sharing ? "Several decks have that name." : "That deck isn't in Slides.",
  agentGuidance: ({ deck, sharing }) =>
    sharing
      ? `${sharing.length} decks are named "${deck}": ${sharing.join(", ")}. Give the id of the one you mean; matter_slides_decks tells them apart.`
      : `No deck is "${deck}". matter_slides_decks lists each deck's id and name.`,
}) {}

export class SlideNotFound extends CodedError<SlideNotFound>()("SLIDE_NOT_FOUND", {
  fields: { slide: Schema.String },
  message: "That slide isn't in the deck.",
  agentGuidance: ({ slide }) =>
    `No slide has the id "${slide}". matter_slides_outline lists each slide's id.`,
}) {}

export class ThingNotFound extends CodedError<ThingNotFound>()("THING_NOT_FOUND", {
  fields: { thing: Schema.String },
  message: "That thing isn't on the slide.",
  agentGuidance: ({ thing }) =>
    `No thing on the slide has the id "${thing}". matter_slides_read lists the slide's things.`,
}) {}

export class SlideChanged extends CodedError<SlideChanged>()("SLIDE_CHANGED", {
  fields: { slide: Schema.String },
  message: "That slide changed since it was read.",
  guidance: "Read it again and make the change on what it holds now.",
  agentGuidance: ({ slide }) =>
    `Slide ${slide} changed since you read it, so nothing was written. Read it again with matter_slides_read, then edit with its new fingerprint.`,
}) {}

export class SlidesUnread extends CodedError<SlidesUnread>()("SLIDES_UNREAD", {
  fields: { slides: Schema.Array(Schema.String) },
  message: "The change would touch slides that weren't read first.",
  agentGuidance: ({ slides }) =>
    `These steps change ${slides.length === 1 ? "slide" : "slides"} ${slides.join(", ")}, which \`read\` doesn't name, so nothing was written. Read ${slides.length === 1 ? "it" : "them"} with matter_slides_read, then edit again giving each one's fingerprint in \`read\`.`,
}) {}

export class EditRefused extends CodedError<EditRefused>()("EDIT_REFUSED", {
  fields: {
    operation: Schema.Finite,
    refusal: Schema.String,
    reason: Schema.String,
    /** The step's operation, its `ref` and the fields it takes, for an agent's edit. */
    op: Schema.optionalKey(Schema.String),
    ref: Schema.optionalKey(Schema.String),
    takes: Schema.optionalKey(Schema.String),
  },
  message: "The deck refused that change, so nothing changed.",
  agentGuidance: ({ operation, op, ref, takes, refusal, reason }) =>
    `Step ${operation}${op ? ` (${op}${ref ? ` "${ref}"` : ""})` : ""}: ${reason} (${refusal}).${takes ? ` ${op} takes ${takes}.` : ""} Nothing was written: fix it and send the edit again.`,
}) {}

export class FileMissing extends CodedError<FileMissing>()("FILE_MISSING", {
  fields: { path: Schema.String },
  message: "There's no file at that place.",
  agentGuidance: ({ path }) => `Nothing is at ${path}. Give the absolute path of a file.`,
}) {}

export class PathNotAbsolute extends CodedError<PathNotAbsolute>()("PATH_NOT_ABSOLUTE", {
  fields: { path: Schema.String },
  message: "Give the file's full path.",
  agentGuidance: ({ path }) => `"${path}" isn't absolute. Give the absolute path.`,
}) {}

export class PathOnNetwork extends CodedError<PathOnNetwork>()("PATH_ON_NETWORK", {
  fields: { path: Schema.String },
  message: "Slides opens and saves files on this computer's own disks, not on a network share.",
  agentGuidance: ({ path }) =>
    `${path} is on a network share. Give a path on one of this computer's drives, such as C:\\.`,
}) {}

export class NotADeck extends CodedError<NotADeck>()("NOT_A_DECK", {
  fields: { path: Schema.String },
  message: "That file isn't a PowerPoint deck Slides can open.",
  agentGuidance: ({ path }) =>
    `${path} isn't a .pptx or .potx that Slides can read. Only PowerPoint's own format opens.`,
}) {}

export class FileExists extends CodedError<FileExists>()("FILE_EXISTS", {
  fields: { path: Schema.String },
  message: "A file is already there.",
  agentGuidance: ({ path }) =>
    `${path} exists. Ask the person before writing over it, then give replace: true.`,
}) {}

export class FileUnwritable extends CodedError<FileUnwritable>()("FILE_UNWRITABLE", {
  fields: { path: Schema.String, cause: Schema.Defect() },
  message: "Slides couldn't write the file there.",
  agentGuidance: ({ path }) =>
    `Writing ${path} failed. Check the folder exists and can be written.`,
}) {}

export class FileUnreadable extends CodedError<FileUnreadable>()("FILE_UNREADABLE", {
  fields: { path: Schema.String, cause: Schema.Defect() },
  message: "Slides couldn't read that file.",
}) {}

export class NotAFile extends CodedError<NotAFile>()("NOT_A_FILE", {
  fields: { path: Schema.String },
  message: "That path isn't a regular file.",
  agentGuidance: ({ path }) => `${path} isn't a regular file. Give the absolute path of a file.`,
}) {}

export class FileTooLarge extends CodedError<FileTooLarge>()("FILE_TOO_LARGE", {
  fields: { path: Schema.String, limit: Schema.Int },
  message: "That file is too large for Slides to read.",
  agentGuidance: ({ path, limit }) =>
    `${path} is over the ${Math.round(limit / (1024 * 1024))} MB limit, so Slides didn't read it.`,
}) {}

export class CommentNotFound extends CodedError<CommentNotFound>()("COMMENT_NOT_FOUND", {
  fields: { comment: Schema.String },
  message: "That comment isn't there anymore.",
  agentGuidance: ({ comment }) =>
    `No comment has the id "${comment}". matter_slides_comments lists them.`,
}) {}

export class NothingToDo extends CodedError<NothingToDo>()("NOTHING_TO_DO", {
  message: "Give a reply, or say whether to resolve it.",
}) {}

export class PageUnanswered extends CodedError<PageUnanswered>()("PAGE_UNANSWERED", {
  message: "Slides couldn't draw the slide: Matter's window didn't answer.",
  agentGuidance:
    "Pictures are drawn by Matter's own window on this computer, which didn't answer in time. Read the slide with matter_slides_read instead, or try again.",
}) {}

export class SlideDrawFailed extends CodedError<SlideDrawFailed>()("SLIDE_DRAW_FAILED", {
  fields: { reason: Schema.String },
  message: "Slides couldn't draw the slide.",
  agentGuidance: ({ reason }) =>
    `Matter's window couldn't draw the slide (${reason}). Read the slide with matter_slides_read instead, or check its images and fonts.`,
}) {}

export class ExportUnfit extends CodedError<ExportUnfit>()("EXPORT_UNFIT", {
  fields: { need: Schema.String },
  message: "Slides can't export that there.",
  guidance: "Choose another name or place for it.",
  agentGuidance: ({ need }) => need,
}) {}

/** Why the person's edit didn't keep, in a word: its slide or thing gone, a thing someone
 * else changed since (an Undo or Redo), a new thing's id taken, or a slide gone for good. */
export const UnkeptWhy = Schema.Literals(["slide-gone", "thing-gone", "changed", "taken", "lost"]);

export class EditUnkept extends CodedError<EditUnkept>()("EDIT_UNKEPT", {
  // Where the deck is: it may have kept the batch's edits before the refused one.
  fields: { why: UnkeptWhy, epoch: Schema.String, revision: Schema.Int },
  message: ({ why }) =>
    why === "changed"
      ? "Someone else changed that since, so it stays as it is."
      : why === "slide-gone"
        ? "That slide isn't in the deck anymore."
        : why === "thing-gone"
          ? "That isn't on the slide anymore."
          : why === "lost"
            ? "That slide can't come back now: Slides restarted since it was deleted, or can't copy all it holds."
            : "That change didn't keep: something else took its place.",
}) {}

export class NoOpenComments extends CodedError<NoOpenComments>()("NO_OPEN_COMMENTS", {
  message: "Add an open comment before handing the deck to an agent.",
  guidance: "Leave a comment on what you want changed, then hand it over.",
}) {}

export class AgentGone extends CodedError<AgentGone>()("AGENT_GONE", {
  fields: { agent: Schema.String },
  message: ({ agent }) => `${agent} is gone.`,
  guidance: "Hand it to Matter's agent instead, or ask another agent to read your comments.",
}) {}

export class AgentChanged extends CodedError<AgentChanged>()("AGENT_CHANGED", {
  message: "Another agent made a version meanwhile.",
  guidance: "Hand it over again: the button names the agent now.",
}) {}

export class VersionNotFound extends CodedError<VersionNotFound>()("VERSION_NOT_FOUND", {
  fields: { deck: Schema.String, version: Schema.Int },
  message: ({ version }) => `There is no version ${version} of that deck.`,
  agentGuidance: "matter_slides_versions lists the versions the deck keeps.",
}) {}
