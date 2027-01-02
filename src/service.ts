// The contract between the backend, the window and agents. `Decks` is the window's, `Pages`
// the asks Matter's page answers (pictures of slides), `Tools` the agents'.
import { defineCommands, defineService, GLUON_LIMITS } from "@matter/sdk";
import * as Schema from "effect/Schema";
import { views } from "../ui/views.js";
import {
  CreateCardInput,
  CreateCardResult,
  deckRef,
  EditCardInput,
  EditCardResult,
  ImportCardInput,
  ImportCardResult,
  LookInput,
  LookResult,
  next,
  slideRef,
} from "./card-schemas.js";
import {
  AgentChanged,
  AgentGone,
  CommentNotFound,
  DeckNotFound,
  EditRefused,
  EditUnkept,
  ExportUnfit,
  FileExists,
  FileMissing,
  FileTooLarge,
  FileUnreadable,
  FileUnwritable,
  NoOpenComments,
  NotADeck,
  NotAFile,
  NothingToDo,
  PageUnanswered,
  PathNotAbsolute,
  PathOnNetwork,
  SlideChanged,
  SlideDrawFailed,
  SlideNotFound,
  SlidesUnread,
  ThingNotFound,
  VersionNotFound,
} from "./errors.js";
import {
  AttachedGluon,
  Body,
  CommentRecord,
  DeckLive,
  DeckName,
  GluonPointer,
  HeldGluons,
  Library,
  PersonEdit,
  Reason,
  Region,
  Selection,
  SlidePreview,
  SvgPicture,
  VersionNumber,
} from "./model.js";

/** How long a call that reads or writes a whole deck may take. */
const DECK_WORK = "2 minutes";
/** The most edits one gesture sends. The time and memory to apply them grow with the square of
 * how many: moving 1,000 things takes a second, moving 3,000 a quarter of a minute. */
const GESTURE_MOST = 1000;

const path = Schema.String.check(Schema.isMinCodePoints(1));
const deckId = { deck: Schema.String };
const fileErrors = [
  PathNotAbsolute,
  PathOnNetwork,
  FileMissing,
  NotAFile,
  FileTooLarge,
  FileUnreadable,
  NotADeck,
] as const;

/** What the window reads and does: the decks, each one's bytes as its store opened them this
 * run and its commits since, in order; and the person's own acts on decks, versions and
 * comments. An edit names things by the file's ids and sets each to a value; a batch carries
 * a change id, so one sent twice changes the deck once. */
export const Decks = defineService("decks", {
  state: Library,
  /** A deck as it changes: the store this run opened and each change since. */
  deck: { input: deckId, state: DeckLive, errors: [DeckNotFound] },
  /** The file of the bytes the deck's store opened from this run (`epoch`), for the window to
   * fetch (`client.fileUrl`): a deck can be far larger than a call's answer. */
  source: {
    input: deckId,
    output: Schema.Struct({ epoch: Schema.String, path: Schema.String }),
    errors: [DeckNotFound],
    timeout: DECK_WORK,
  },
  /** The person's edits, in order, as one change. One of a thing that can't keep refuses itself
   * alone, one of a slide the rest of the batch too; the others stay. A `changeId` sent again (its answer was
   * lost) changes nothing and answers as the first time did. Kept or refused, it answers where
   * the deck is, whose feed then has all it kept. */
  edit: {
    input: {
      ...deckId,
      changeId: Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(128)),
      edits: Schema.Array(PersonEdit).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(GESTURE_MOST),
      ),
    },
    output: Schema.Struct({ epoch: Schema.String, revision: Schema.Int }),
    errors: [DeckNotFound, EditUnkept],
    timeout: DECK_WORK,
  },
  saveVersion: {
    input: { ...deckId, note: Schema.optionalKey(Body) },
    output: Schema.Struct({ version: VersionNumber }),
    errors: [DeckNotFound],
    timeout: DECK_WORK,
  },
  /** A kept version's file, for the window to fetch (`client.fileUrl`). */
  version: {
    input: { ...deckId, version: VersionNumber },
    output: Schema.Struct({ path: Schema.String }),
    errors: [DeckNotFound, VersionNotFound],
    timeout: DECK_WORK,
  },
  /** A kept version's slide marks by slide id (`slideMarks`), which a window compares its own
   * slides' with: far less than the version's file. */
  versionMarks: {
    input: { ...deckId, version: VersionNumber },
    output: Schema.Record(Schema.String, Schema.String),
    errors: [DeckNotFound, VersionNotFound],
    timeout: DECK_WORK,
  },
  /** Makes the deck a kept version again, once the person says yes; what it was is kept. */
  restore: {
    input: { ...deckId, version: VersionNumber },
    output: Schema.Struct({ version: VersionNumber }),
    errors: [DeckNotFound, VersionNotFound],
    timeout: DECK_WORK,
  },
  /** A lightweight SVG preview of one slide (or the first) for gluon tiles and tool cards. */
  preview: {
    input: { deck: Schema.String, slide: Schema.optionalKey(Schema.String) },
    output: SlidePreview,
    errors: [DeckNotFound, SlideNotFound],
    timeout: DECK_WORK,
  },
  /** One chunk of a picture file `slideSvg` wrote in a deck's media folder, for another
   * computer's cover where `client.fileUrl` reaches only the window's own computer. */
  media: {
    input: {
      ...deckId,
      name: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
      offset: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    },
    output: Schema.Struct({
      base64: Schema.String,
      next: Schema.optionalKey(Schema.Int),
    }),
    errors: [DeckNotFound, FileMissing, FileTooLarge, FileUnreadable],
    timeout: DECK_WORK,
  },
  /** Renames a deck. */
  rename: {
    input: { deck: Schema.String, name: DeckName },
    output: Schema.Struct({ id: Schema.String, name: Schema.String }),
    errors: [DeckNotFound],
  },
  /** Removes a deck and its comments and files. */
  remove: {
    input: deckId,
    output: Schema.Struct({ id: Schema.String, name: Schema.String }),
    errors: [DeckNotFound],
  },
  /** A comment of the person's, optionally carrying attached gluons. */
  comment: {
    input: {
      deck: Schema.String,
      slide: Schema.String,
      thing: Schema.optionalKey(Schema.String),
      region: Schema.optionalKey(Region),
      body: Body,
      gluons: Schema.optionalKey(HeldGluons),
    },
    output: CommentRecord,
    errors: [DeckNotFound, SlideNotFound, ThingNotFound],
    timeout: DECK_WORK,
  },
  /** A reply of the person's on a comment. */
  reply: {
    input: { comment: Schema.String, body: Body },
    output: CommentRecord,
    errors: [CommentNotFound],
  },
  /** Resolves or reopens a comment. */
  setCommentStatus: {
    input: { comment: Schema.String, status: Schema.Literals(["open", "resolved"]) },
    errors: [CommentNotFound],
  },
  /** Makes a new blank deck and opens it in Slides' window (for the palette's "New deck"). */
  newDeck: {
    output: Schema.Struct({ id: Schema.String, name: Schema.String }),
    timeout: DECK_WORK,
  },
  /** Hands a deck with open comments over to its latest agent or Matter's own agent. */
  handOff: {
    input: {
      deck: Schema.String,
      seen: Schema.NullOr(Schema.String),
      to: Schema.Literals(["agent", "matter"]),
      selected: Schema.optionalKey(Selection),
      gluons: Schema.optionalKey(HeldGluons),
      note: Schema.optionalKey(Body),
    },
    errors: [DeckNotFound, SlideNotFound, NoOpenComments, AgentGone, AgentChanged],
    timeout: DECK_WORK,
  },
  /** Takes a handed-off deck back before an agent finishes. */
  takeBack: {
    input: deckId,
    errors: [DeckNotFound],
  },
  /** Person creates a deck (blank or from a picked/placed template file on this computer),
   * on one slide of its first layout. */
  createDeck: {
    input: { name: DeckName, template: Schema.optionalKey(path) },
    output: Schema.Struct({ id: Schema.String, name: Schema.String }),
    errors: [...fileErrors],
    timeout: DECK_WORK,
  },
  /** Person imports a `.pptx`/`.potx` picked (`client.pickFile`) or placed (`client.placeFile`). */
  importFile: {
    input: { path, name: Schema.optionalKey(DeckName) },
    output: Schema.Struct({ id: Schema.String, name: Schema.String, slides: Schema.Int }),
    errors: [...fileErrors],
    timeout: DECK_WORK,
  },
  /** Person exports a deck to a path from `client.pickSaveFile` (works across computers/phone). */
  exportFile: {
    input: {
      deck: Schema.String,
      path,
      replace: Schema.optionalKey(Schema.Boolean),
    },
    output: Schema.Struct({ path: Schema.String, version: VersionNumber }),
    errors: [DeckNotFound, PathNotAbsolute, PathOnNetwork, FileExists, FileUnwritable],
    timeout: DECK_WORK,
  },
  /** Path of the deck's `.pptx` (or kept version) in `dataDir` for `client.openPath`/`fileUrl`. */
  deckPath: {
    input: { deck: Schema.String, version: Schema.optionalKey(VersionNumber) },
    output: Schema.Struct({ path: Schema.String, version: VersionNumber }),
    errors: [DeckNotFound, VersionNotFound],
  },
});

/** A slide to draw: its SVG, the font files its text names by face id, and the picture's
 * size in pixels. */
export const PictureAsk = Schema.Struct({
  id: Schema.String,
  svg: Schema.String,
  fonts: Schema.Array(Schema.Struct({ family: Schema.String, file: Schema.String })),
  pictures: Schema.Array(SvgPicture),
  width: Schema.Int,
  height: Schema.Int,
  /** The most bytes it may be as a PNG: a larger one is drawn as a JPEG. Without it, always a PNG. */
  pngMost: Schema.optionalKey(Schema.Int),
});
export type PictureAsk = typeof PictureAsk.Type;

/** What the backend asks of Matter's page, which has a canvas: each picture waits in
 * `asks` until the page's Controller answers it. */
export const Pages = defineService("pages", {
  asks: Schema.Struct({ pictures: Schema.Array(PictureAsk) }),
  /** The picture, a base64 PNG, or JPEG where `pngMost` lets it. */
  drew: { input: { ask: Schema.String, png: Schema.String } },
  failed: { input: { ask: Schema.String, message: Schema.String } },
});

// What agents call.
const deckSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  slides: Schema.Int,
  latestVersion: VersionNumber,
  openComments: Schema.Int,
});
const plainThing = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  box: Schema.Array(Schema.Finite).annotate({
    description: "[left, top, width, height] in points.",
  }),
  placeholder: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  cells: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
  fill: Schema.optionalKey(Schema.String),
  line: Schema.optionalKey(Schema.String),
  color: Schema.optionalKey(
    Schema.String.annotate({ description: "Its text's colour, when all of it has one." }),
  ),
  mixed: Schema.optionalKey(
    Schema.Literal(true).annotate({
      description:
        "True when runs differ in font, size, weight or colour (setText flattens runs; use span or replaceText).",
    }),
  ),
  valign: Schema.optionalKey(
    Schema.String.annotate({ description: "Vertical alignment when not top (ctr, b, …)." }),
  ),
  indent: Schema.optionalKey(
    Schema.Struct({
      left: Schema.optionalKey(Schema.Finite),
      firstLine: Schema.optionalKey(Schema.Finite),
    }).annotate({ description: "Paragraph indents in points when non-zero." }),
  ),
  overflows: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Why its text overflows, or may in PowerPoint: `height: 6 pt short`, `width: a line within 1 pt of the edge`.",
    }),
  ),
  lines: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description: "Its text's lines as Slides breaks them.",
    }),
  ),
  name: Schema.optionalKey(Schema.String),
  font: Schema.optionalKey(Schema.String),
  rotation: Schema.optionalKey(Schema.Finite),
  hidden: Schema.optionalKey(Schema.Literal(true)),
  alt: Schema.optionalKey(Schema.String),
  missing: Schema.optionalKey(
    Schema.Literal(true).annotate({
      description: "True when the picture's file isn't in the deck.",
    }),
  ),
});
type PlainThing = typeof plainThing.Type;
export interface Thing extends PlainThing {
  readonly things?: readonly Thing[];
  readonly holds?: number;
}
const thing: Schema.Codec<Thing> = Schema.Struct({
  ...plainThing.fields,
  things: Schema.optionalKey(
    Schema.Array(Schema.suspend((): Schema.Codec<Thing> => thing)).annotate({
      description: "What a group holds, boxes on the slide too.",
    }),
  ),
  holds: Schema.optionalKey(
    Schema.Int.annotate({ description: "How many things a group holds, when they're left out." }),
  ),
});
const full = Schema.optionalKey(Schema.Boolean);
const commentOut = Schema.Struct({
  id: Schema.String,
  version: VersionNumber,
  slide: Schema.String,
  slideNumber: Schema.optionalKey(Schema.Int).annotate({
    description: "Where the slide is now, from 1; absent when it was deleted.",
  }),
  thing: Schema.optionalKey(Schema.String),
  region: Schema.optionalKey(Region),
  body: Schema.String,
  by: Schema.String,
  at: Schema.String,
  status: Schema.Literals(["open", "resolved"]),
  new: Schema.optionalKey(Schema.Literal(true)),
  replies: Schema.Array(Schema.Struct({ by: Schema.String, body: Schema.String })),
  gluons: Schema.optionalKey(Schema.Array(AttachedGluon)),
});

const handoffOut = Schema.Struct({
  at: Schema.String,
  to: Schema.String,
  pickedUp: Schema.optionalKey(Schema.String),
  selected: Schema.optionalKey(
    Schema.Struct({
      slide: Schema.String,
      slideNumber: Schema.optionalKey(Schema.Int),
      thing: Schema.optionalKey(Schema.String),
    }),
  ),
  gluons: Schema.optionalKey(Schema.Array(AttachedGluon)),
  note: Schema.optionalKey(Schema.String),
});

export const Tools = defineService("tools", {
  decks: {
    output: Schema.Struct({ decks: Schema.Array(deckSummary), next }),
    tool: {
      title: "List the decks",
      description: "Lists the decks, newest first: id, name, slides, open comments. Start here.",
      read: true,
    },
  },
  create: {
    input: CreateCardInput.fields,
    output: CreateCardResult,
    errors: [...fileErrors],
    timeout: DECK_WORK,
    tool: {
      title: "Make a deck",
      describes: true,
      card: views["deck-created"],
      description:
        "Makes a deck with no slides, blank or from a template's layouts, theme and fonts; answers its layouts and size. Then add slides with matter_slides_edit.",
    },
  },
  import: {
    input: ImportCardInput.fields,
    output: ImportCardResult,
    errors: [...fileErrors],
    timeout: DECK_WORK,
    tool: {
      title: "Open a deck file",
      describes: true,
      card: views["deck-imported"],
      description:
        "Brings a .pptx or .potx in as a deck to update; the file itself is never written. Then matter_slides_outline it.",
    },
  },
  outline: {
    input: {
      deck: deckRef,
      full: full.annotate({
        description:
          "True adds each slide's number, layout and count of things, and the fonts the deck uses.",
      }),
    },
    output: Schema.Struct({
      size: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
      layouts: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
      slides: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          fingerprint: Schema.String,
          title: Schema.String,
          hidden: Schema.optionalKey(Schema.Literal(true)),
          openComments: Schema.optionalKey(Schema.Int),
          number: Schema.optionalKey(Schema.Int),
          layout: Schema.optionalKey(Schema.String),
          things: Schema.optionalKey(Schema.Int),
        }),
      ),
      fonts: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            boxes: Schema.Int,
            slides: Schema.Array(Schema.Int),
            exact: Schema.Boolean.annotate({
              description:
                "Slides measures it at PowerPoint's widths, so text breaks here as it will there.",
            }),
          }),
        ),
      ),
      next,
    }),
    errors: [DeckNotFound],
    timeout: DECK_WORK,
    tool: {
      title: "Outline a deck",
      description:
        "A deck's slides in order (id, fingerprint, title), its layouts and its size in points. Then matter_slides_read a slide.",
      read: true,
    },
  },
  read: {
    input: {
      deck: deckRef,
      slide: slideRef,
      full: full.annotate({
        description: "True adds each thing's name, font, rotation and alt text.",
      }),
      lines: Schema.optionalKey(Schema.Boolean).annotate({
        description: "True adds each text box's lines, as Slides breaks them.",
      }),
      group: Schema.optionalKey(Schema.String).annotate({
        description: "A group's id: reads only what it holds.",
      }),
    },
    output: Schema.Struct({
      fingerprint: Schema.String,
      number: Schema.Int,
      layout: Schema.String,
      things: Schema.Array(thing),
      notes: Schema.optionalKey(Schema.String),
      next,
    }),
    errors: [DeckNotFound, SlideNotFound, ThingNotFound],
    timeout: DECK_WORK,
    tool: {
      title: "Read a slide",
      description:
        "A slide's things back to front (id, kind, box, text or cells, colours, overflow) and its notes. Then change it with matter_slides_edit.",
      read: true,
    },
  },
  look: {
    input: LookInput.fields,
    output: LookResult,
    errors: [DeckNotFound, SlideNotFound, PageUnanswered, SlideDrawFailed],
    timeout: "1 minute",
    tool: {
      title: "Look at slides",
      description:
        "A picture of one slide, or up to 8 on a sheet, as the person sees them, to check layout and overlap. Look after every edit; matter_slides_export keeps pictures as files.",
      read: true,
    },
  },
  edit: {
    input: EditCardInput.fields,
    output: EditCardResult,
    errors: [
      DeckNotFound,
      SlideNotFound,
      SlideChanged,
      SlidesUnread,
      EditRefused,
      PathNotAbsolute,
      PathOnNetwork,
      FileMissing,
      NotAFile,
      FileTooLarge,
      FileUnreadable,
    ],
    timeout: DECK_WORK,
    tool: {
      title: "Change a deck",
      describes: true,
      card: views["deck-edited"],
      description:
        "Changes a deck in steps, all or none: operations.md beside the skill lists them. Refused whole if a slide it changes isn't in `read`, or changed since. Then look.",
    },
  },
  comment: {
    input: {
      deck: deckRef,
      slide: slideRef,
      thing: Schema.optionalKey(Schema.String).annotate({
        description: "A thing's id on the slide, from matter_slides_read.",
      }),
      region: Schema.optionalKey(Region).annotate({
        description: "A part of the slide, in points from its top left.",
      }),
      body: Body,
      gluons: Schema.optionalKey(
        Schema.Array(GluonPointer).check(Schema.isMaxLength(GLUON_LIMITS.carried)),
      ).annotate({
        description: "Optional gluons from matter_gluons to attach to the comment.",
      }),
    },
    output: Schema.Struct({
      comment: Schema.String,
      version: VersionNumber.annotate({ description: "The kept version the comment is on." }),
      next,
    }),
    errors: [DeckNotFound, SlideNotFound, ThingNotFound],
    timeout: DECK_WORK,
    tool: {
      title: "Comment for the person",
      describes: true,
      description:
        "Leaves the person a comment on a slide, a thing or a part of it, for a question or to point at a change. It sits on the latest version, kept for it if needed.",
    },
  },
  reply: {
    input: {
      comment: Schema.String.annotate({ description: "The comment's id." }),
      body: Schema.optionalKey(Body),
      resolve: Schema.optionalKey(Schema.Boolean).annotate({
        description: "True resolves the comment, false opens it again.",
      }),
    },
    output: Schema.Struct({ comment: Schema.String, status: Schema.String, replies: Schema.Int }),
    errors: [CommentNotFound, NothingToDo],
    tool: {
      title: "Reply to a comment",
      describes: true,
      description:
        "Replies to a comment, resolves it or opens it again, or replies and resolves at once.",
    },
  },
  comments: {
    input: {
      deck: deckRef,
      include: Schema.optionalKey(Schema.Literals(["open", "all"])).annotate({
        description: 'Open comments, unless "all".',
      }),
    },
    output: Schema.Struct({
      comments: Schema.Array(commentOut),
      handoff: Schema.optionalKey(handoffOut),
      next,
    }),
    errors: [DeckNotFound],
    tool: {
      title: "Read the comments",
      description:
        "The comments on a deck in slide order, with attached gluons and any active hand-off (which reading picks up). Finish with matter_slides_save_version.",
      read: true,
    },
  },
  saveVersion: {
    input: {
      deck: deckRef,
      note: Body,
      replies: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            comment: Schema.String.check(Schema.isMinCodePoints(1)),
            body: Schema.optionalKey(Body),
            resolve: Schema.optionalKey(Schema.Boolean),
          }),
        )
          .check(Schema.isMaxLength(200))
          .annotate({
            description: "Answers to comments, each resolved unless resolve is false.",
          }),
      ),
      unchanged: Schema.optionalKey(Schema.Boolean).annotate({
        description:
          "True when nothing needed changing: answers replies, ends the hand-off and tells the person, with no new version.",
      }),
    },
    output: Schema.Struct({
      version: VersionNumber,
      changedSlides: Schema.Array(Schema.String),
      unchanged: Schema.optionalKey(Schema.Literal(true)),
      resolved: Schema.optionalKey(Schema.Array(Schema.String)),
      skipped: Schema.optionalKey(Schema.Array(Schema.String)),
      next,
    }),
    errors: [DeckNotFound],
    timeout: DECK_WORK,
    tool: {
      title: "Keep a version",
      describes: true,
      description:
        "Keeps the deck as its next version with a note, answers replies, and ends any hand-off (telling the person what changed).",
    },
  },
  export: {
    input: {
      deck: deckRef,
      as: Schema.optionalKey(Schema.Literals(["pptx", "png"])).annotate({
        description: "pptx (the default): the deck, kept as a version. png: slide pictures.",
      }),
      slide: Schema.optionalKey(slideRef).annotate({
        description: "With png, the one slide to picture; without it, every slide.",
      }),
      path: path.annotate({
        description:
          "The absolute path to write: a .pptx; with png, a .png for one slide or a folder for every slide (01.png, 02.png…).",
      }),
      replace: Schema.optionalKey(Schema.Boolean).annotate({
        description:
          "True writes over files that are there, once the person says yes to them by name.",
      }),
    },
    output: Schema.Struct({
      path: Schema.String,
      version: Schema.optionalKey(
        VersionNumber.annotate({ description: "The version the .pptx is." }),
      ),
      pictures: Schema.optionalKey(Schema.Int.annotate({ description: "PNG files written." })),
      bytes: Schema.Int.annotate({ description: "Total bytes written." }),
      next,
    }),
    errors: [
      DeckNotFound,
      SlideNotFound,
      PathNotAbsolute,
      PathOnNetwork,
      ExportUnfit,
      FileExists,
      FileUnwritable,
      PageUnanswered,
      SlideDrawFailed,
    ],
    timeout: DECK_WORK,
    tool: {
      title: "Export a deck",
      describes: true,
      description:
        "Writes the deck as a .pptx for PowerPoint and Google Slides, kept as a version, or its slides as PNG pictures.",
    },
  },
  show: {
    input: { deck: deckRef, slide: Schema.optionalKey(slideRef) },
    errors: [DeckNotFound, SlideNotFound],
    tool: {
      title: "Show a slide",
      describes: true,
      description: "Opens the deck in Slides' window for the person, at a slide if given.",
    },
  },
  rename: {
    input: { deck: deckRef, name: DeckName },
    output: Schema.Struct({
      deck: Schema.String,
      name: Schema.String,
      previous: Schema.String,
      next,
    }),
    errors: [DeckNotFound],
    tool: {
      title: "Rename a deck",
      describes: true,
      description:
        "Renames a deck in Slides' library. Use this instead of setProperties when changing the deck's displayed name.",
    },
  },
  remove: {
    input: { deck: deckRef },
    output: Schema.Struct({ deck: Schema.String, name: Schema.String, next }),
    errors: [DeckNotFound],
    tool: {
      title: "Delete a deck",
      destructive: true,
      asks: true,
      description:
        "Deletes a deck, its versions and its comments once the person confirms. Exported files stay.",
    },
  },
  duplicate: {
    input: { deck: deckRef, name: Schema.optionalKey(DeckName) },
    output: Schema.Struct({
      deck: Schema.String,
      name: Schema.String,
      slides: Schema.Int,
      next,
    }),
    errors: [DeckNotFound],
    timeout: DECK_WORK,
    tool: {
      title: "Duplicate a deck",
      describes: true,
      description:
        "Copies a deck into a new deck, keeping all slides and assets. Give a name or omit for '<name> copy'.",
    },
  },
  versions: {
    input: { deck: deckRef },
    output: Schema.Struct({
      versions: Schema.Array(
        Schema.Struct({
          version: VersionNumber,
          at: Schema.String,
          by: Schema.String,
          reason: Reason,
          note: Schema.optionalKey(Schema.String),
          changedSlides: Schema.Array(Schema.String),
        }),
      ),
      next,
    }),
    errors: [DeckNotFound],
    tool: {
      title: "List a deck's versions",
      read: true,
      description:
        "Lists a deck's kept versions (number, author, reason, note, changed slides). Use before matter_slides_restore.",
    },
  },
  restore: {
    input: {
      deck: deckRef,
      version: VersionNumber.annotate({ description: "The version number to restore." }),
    },
    output: Schema.Struct({
      deck: Schema.String,
      version: VersionNumber,
      restored: VersionNumber,
      next,
    }),
    errors: [DeckNotFound, VersionNotFound],
    timeout: DECK_WORK,
    tool: {
      title: "Restore a version",
      describes: true,
      description:
        "Restores a deck to an earlier kept version. Keeps the current deck as a version first so nothing is lost.",
    },
  },
  takeBack: {
    input: { deck: deckRef },
    output: Schema.Struct({ deck: Schema.String, cleared: Schema.Boolean, next }),
    errors: [DeckNotFound],
    tool: {
      title: "Take back a hand-off",
      describes: true,
      description: "Clears an active hand-off on a deck without saving a new version or notifying.",
    },
  },
});

/** Palette commands, with no keyboard shortcuts. */
export const commands = defineCommands({
  importDeck: {
    title: "Import a deck…",
    keys: [],
    inFields: true,
    open: { view: views.decks, params: { choose: true } },
  },
  newDeck: {
    title: "New deck",
    keys: [],
    inFields: true,
    run: Decks.newDeck,
  },
});
