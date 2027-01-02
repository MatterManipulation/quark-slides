// The operations agents send `edit`: each one's fields, what they mean and one example. One
// owner for the edit's check (`steps.ts`) and for `skills/slides/operations.md`, which a test
// writes from this table. Each entry's fields are typed against the engine's own operation, so a
// field the engine adds, renames or drops fails the type check here.
import { END_TYPES } from "../engine/core/src/automation/commands/style-commands.ts";
import type {
  AutomationBackgroundWrite,
  AutomationBox,
  AutomationCellAddress,
  AutomationCellMarginsWrite,
  AutomationCellRange,
  AutomationFillWrite,
  AutomationFontWrite,
  AutomationHeaderFooterWrite,
  AutomationLineWrite,
  AutomationNewShape,
  AutomationOperation,
  AutomationParagraphWrite,
  AutomationPropertiesWrite,
  AutomationShapeWrite,
  AutomationTableLookWrite,
  AutomationTableStyleWrite,
  AutomationTextFrameWrite,
  AutomationTextSpan,
  AutomationTransitionWrite,
} from "../engine/core/src/automation/operations.ts";
import { COMPOUNDS, DASHES } from "../engine/core/src/automation/plan-shapes.ts";
import { RULE_MODES } from "../engine/core/src/automation/plan-table-format.ts";
import { ALIGNMENTS, ANCHORS, AUTOSIZES } from "../engine/core/src/automation/plan-text.ts";
import type { FindOptions } from "../engine/core/src/contracts/find.ts";
import { presetNames } from "../engine/core/src/layout/index.ts";

/** What a field holds. `ref` is a thing or slide an earlier step answered (`{ref: name}`);
 * `path` is a file Slides reads and hands the engine as its bytes. */
export type FieldType =
  | "ref"
  | "refs"
  | "string"
  | "number"
  | "boolean"
  | "object"
  | "list"
  | "path";

export interface Field {
  readonly type: FieldType;
  readonly doc: string;
  readonly required?: true;
  /** It may be null too. */
  readonly nullable?: true;
  /** The only values a string takes: the engine's own list where it has one. */
  readonly values?: readonly string[];
  /** An object's own fields. */
  readonly fields?: Fields;
  /** An object told apart by its `kind`: each kind's fields. */
  readonly kinds?: Readonly<Record<string, Fields>>;
  /** A `path` is sent to the engine under this name, as the file's base64. */
  readonly sends?: string;
  /** A shape many operations share, which operations.md explains once by this name. */
  readonly shared?: string;
}
export type Fields = Readonly<Record<string, Field>>;

/** Each field of `T` but `drop`, each one described: none missing, none extra. */
type FieldsOf<T, Drop extends string = never> = {
  readonly [K in Exclude<keyof T, Drop>]-?: Field;
};
type Op<N extends AutomationOperation["op"]> = Extract<AutomationOperation, { op: N }>;
/** A picture's bytes, which agents give as a file. */
type Pictured<T> = Omit<T, "base64"> & { path: unknown };
/** Each kind of `U` but `pictured`, which Slides takes as a file (`Pictured`). */
type KindsOf<U extends { kind: string }, P extends string = never> = {
  readonly [K in Exclude<U["kind"], P>]?: FieldsOf<Extract<U, { kind: K }>, "kind">;
} & {
  readonly [K in P]: FieldsOf<Pictured<Extract<U, { kind: K }>>, "kind">;
};

export interface Operation<N extends AutomationOperation["op"] = AutomationOperation["op"]> {
  readonly group: Group;
  /** What it does, one line. */
  readonly does: string;
  readonly fields: Fields;
  readonly example: Readonly<Record<string, unknown>> & { readonly op: N };
}

export const GROUPS = [
  "Slides",
  "Things",
  "Text",
  "Fill, line and colour",
  "Tables",
  "Layouts, masters and theme",
  "Deck",
] as const;
type Group = (typeof GROUPS)[number];

const req = (type: FieldType, doc: string, more: Partial<Field> = {}): Field => ({
  type,
  doc,
  required: true,
  ...more,
});
const opt = (type: FieldType, doc: string, more: Partial<Field> = {}): Field => ({
  type,
  doc,
  ...more,
});

/** A string that takes only `values`; its doc is `doc`, else names them, or the first `shown`. */
const oneOf = (values: Iterable<string>, { doc = "", shown = Number.POSITIVE_INFINITY } = {}) => {
  const all = [...values];
  const named = `${all.slice(0, shown).join(", ")}${all.length > shown ? ", …" : "."}`;
  return opt("string", doc || named, { values: all });
};

const SLIDE = req("ref", "");
const SHAPE = req("ref", "");
const OR_NULL = opt("boolean", "True answers null where nothing is found, instead of refusing.");
const COLOR = "`#RRGGBB`";

const box: FieldsOf<AutomationBox> = {
  left: opt("number", "Points from the slide's left edge."),
  top: opt("number", "Points from the slide's top edge."),
  width: opt("number", "Points."),
  height: opt("number", "Points."),
};
const span: FieldsOf<AutomationTextSpan> = {
  start: req("number", "Characters from the start of the text, each paragraph break one."),
  length: req("number", "Characters."),
};
const SPAN = opt("object", "Part of the text; all of it when absent.", {
  fields: span,
  shared: "span",
});
const cell: FieldsOf<AutomationCellAddress> = {
  row: req("number", "From 0."),
  column: req("number", "From 0."),
};
const cellRange: FieldsOf<AutomationCellRange> = {
  row: opt("number", "From 0; omit for whole column(s)."),
  column: opt("number", "From 0; omit for whole row(s)."),
  rowCount: opt("number", "Rows from row; 1 when absent."),
  columnCount: opt("number", "Columns from column; 1 when absent."),
  all: opt("boolean", "True for the whole table."),
};
const CELL = opt("object", "A table cell's text instead of the thing's own.", {
  fields: cell,
  shared: "cell",
});
const CELL_RANGE = opt(
  "object",
  "A table cell or range (row, column, block, or {all: true}) instead of the thing's own.",
  {
    fields: cellRange,
    shared: "cellRange",
  },
);

const shapeKinds: KindsOf<AutomationNewShape, "picture"> = {
  textBox: { text: req("string", "Its text; each line a paragraph.") },
  geometric: {
    geometry: req("string", "A preset shape: rect, roundRect, ellipse, triangle, line, …", {
      values: ["line", ...presetNames()],
    }),
  },
  line: { connector: req("string", "straight, elbow or curve.") },
  picture: {
    path: req("path", "The absolute path of a PNG, JPEG or GIF.", { sends: "base64" }),
  },
  table: {
    rows: req("number", "1 to 75."),
    columns: req("number", "1 to 75."),
    values: opt("list", "Each row's cell texts."),
  },
};

const shapeProps: FieldsOf<AutomationShapeWrite> = {
  ...box,
  name: opt("string", "Its name, for people and for finding it again."),
  rotation: opt("number", "Degrees clockwise."),
  visible: opt("boolean", "False hides it."),
  altTextTitle: opt("string", "Alt text's title."),
  altTextDescription: opt(
    "string",
    "Alt text: what a picture shows, for a reader who can't see it.",
  ),
  isDecorative: opt("boolean", "True marks it decorative: no alt text needed."),
};

const font: FieldsOf<AutomationFontWrite> = {
  name: opt("string", "A font family: design.md lists the safe ones."),
  size: opt("number", "Points."),
  bold: opt("boolean", ""),
  italic: opt("boolean", ""),
  underline: opt("string", "sng, dbl or none."),
  color: opt("string", COLOR),
  strikethrough: opt("boolean", ""),
  doubleStrikethrough: opt("boolean", ""),
  allCaps: opt("boolean", ""),
  smallCaps: opt("boolean", ""),
  superscript: opt("boolean", ""),
  subscript: opt("boolean", ""),
  highlightColor: opt("string", `${COLOR}; null removes it.`, { nullable: true }),
};

const paragraph: FieldsOf<AutomationParagraphWrite> = {
  alignment: oneOf(ALIGNMENTS, { shown: 4 }),
  bulletVisible: opt("boolean", ""),
  bulletType: oneOf(["none", "char", "autonum"]),
  bulletStyle: opt("string", "The character, or an autonum scheme such as arabicPeriod."),
  indentLevel: opt("number", "1 to 9."),
  lineSpacing: opt(
    "number",
    "With rule multiple, lines (1 single, 0.9 tighter); with exactly, points.",
  ),
  lineSpacingRule: opt("string", "multiple or exactly; applied before lineSpacing."),
  spaceBefore: opt("number", "Points."),
  spaceAfter: opt("number", "Points."),
  lineUnitBefore: opt("number", "Lines; not with spaceBefore."),
  lineUnitAfter: opt("number", "Lines; not with spaceAfter."),
  leftIndent: opt("number", "Points."),
  firstLineIndent: opt("number", "Points; negative hangs the first line."),
};

const textFrame: FieldsOf<AutomationTextFrameWrite> = {
  autoSize: oneOf(Object.keys(AUTOSIZES), {
    doc: "none (the box keeps its size), shape (grows to its text) or normal (text shrinks).",
  }),
  leftMargin: opt("number", "Points; 7.2 by default."),
  rightMargin: opt("number", "Points; 7.2 by default."),
  topMargin: opt("number", "Points; 3.6 by default."),
  bottomMargin: opt("number", "Points; 3.6 by default."),
  verticalAlignment: oneOf(Object.keys(ANCHORS), { shown: 3 }),
  wordWrap: opt("boolean", ""),
};

const fillKinds: KindsOf<AutomationFillWrite, "image"> = {
  solid: {
    color: req("string", COLOR),
    transparency: opt("number", "0 to 1."),
  },
  clear: {},
  transparency: { transparency: req("number", "0 to 1, of the solid fill it has.") },
  image: {
    path: req("path", "The absolute path of a PNG, JPEG or GIF, stretched.", { sends: "base64" }),
  },
};

const line: FieldsOf<AutomationLineWrite> = {
  visible: opt("boolean", "False removes the outline."),
  color: opt("string", COLOR),
  weight: opt("number", "Points."),
  dashStyle: oneOf(DASHES, { shown: 4 }),
  style: oneOf(COMPOUNDS, { shown: 2 }),
  transparency: opt("number", "0 to 1."),
  head: oneOf(END_TYPES, { doc: `At its start: ${END_TYPES.join(", ")}.` }),
  tail: oneOf(END_TYPES, { doc: "At its end; as head." }),
};

const backgroundKinds: KindsOf<AutomationBackgroundWrite, "picture"> = {
  solid: { color: opt("string", COLOR), transparency: opt("number", "0 to 1.") },
  picture: {
    path: req("path", "The absolute path of a PNG, JPEG or GIF, stretched to the slide.", {
      sends: "base64",
    }),
    transparency: opt("number", "0 to 1."),
  },
  gradient: { gradientType: opt("string", "linear, circle, rect or shape.") },
  pattern: {
    pattern: opt("string", "A preset pattern."),
    foregroundColor: opt("string", COLOR),
    backgroundColor: opt("string", COLOR),
  },
  follow: {},
  own: {},
  graphicsHidden: { hidden: req("boolean", "True hides the layout's and master's things.") },
};

const tableStyle: FieldsOf<AutomationTableStyleWrite> = {
  firstRow: opt("boolean", "Style the first row as a header."),
  lastRow: opt("boolean", ""),
  firstColumn: opt("boolean", ""),
  lastColumn: opt("boolean", ""),
  bandedRows: opt("boolean", ""),
  bandedColumns: opt("boolean", ""),
  styleName: opt("string", "A table style by name; null removes it.", { nullable: true }),
};

const tableLook: FieldsOf<AutomationTableLookWrite> = {
  headerFill: opt("string", `${COLOR}; null clears row 0 fill.`, { nullable: true }),
  headerColor: opt("string", `Row 0 text colour (${COLOR}).`),
  headerBold: opt("boolean", "Bold on row 0 text."),
  bodyFill: opt("string", `${COLOR}; null clears body fill (and row 0 if headerFill absent).`, {
    nullable: true,
  }),
  bodyColor: opt("string", `Body text colour (${COLOR}; row 0 too if headerColor absent).`),
  bandedFill: opt("string", `${COLOR} for alternating body rows (rows 2, 4, …); null clears.`, {
    nullable: true,
  }),
  bandedColor: opt("string", `Alternating body rows text colour (${COLOR}).`),
  rules: oneOf(RULE_MODES),
  ruleColor: opt("string", `${COLOR}; #CCCCCC when absent.`),
  ruleWidth: opt("number", "Points; 0.75 when absent."),
};

const margins: FieldsOf<AutomationCellMarginsWrite> = {
  left: opt("number", "Points; null for the default.", { nullable: true }),
  right: opt("number", "Points; null for the default.", { nullable: true }),
  top: opt("number", "Points; null for the default.", { nullable: true }),
  bottom: opt("number", "Points; null for the default.", { nullable: true }),
};

const transition: FieldsOf<AutomationTransitionWrite> = {
  kind: opt("string", "fade, push, wipe, split, cut or none."),
  durationMs: opt("number", "10 to 59000."),
  advanceOnClick: opt("boolean", ""),
  advanceAfterMs: opt("number", "Milliseconds; null removes it.", { nullable: true }),
  direction: opt("string", "l, u, r, d (push, wipe); horzIn, horzOut, vertIn, vertOut (split)."),
  throughBlack: opt("boolean", "fade and cut."),
  remove: opt("boolean", "true removes the transition."),
};

const headerFooter: FieldsOf<AutomationHeaderFooterWrite> = {
  slideNumberVisible: opt("boolean", ""),
  footerVisible: opt("boolean", ""),
  footerText: opt("string", "One line."),
  dateVisible: opt("boolean", ""),
  dateText: opt("string", "One line."),
  dateFixed: opt("boolean", "False shows today's date."),
  hideOnTitleSlides: opt("boolean", ""),
};

const properties: FieldsOf<AutomationPropertiesWrite> = {
  title: opt("string", ""),
  subject: opt("string", ""),
  author: opt("string", ""),
  keywords: opt("string", ""),
  comments: opt("string", ""),
  category: opt("string", ""),
  revisionNumber: opt("number", ""),
  company: opt("string", ""),
  manager: opt("string", ""),
};

const find: FieldsOf<FindOptions> = {
  matchCase: opt("boolean", ""),
  wholeWord: opt("boolean", ""),
};

const KEY = req("object", "`{id}` as `read` gives it, or `{index}` from 0.", {
  fields: { id: opt("string", ""), index: opt("number", "From 0.") },
  shared: "key",
});

/** One entry, its fields checked against the engine's operation `N`. */
const op = <N extends AutomationOperation["op"]>(
  group: Group,
  does: string,
  fields: FieldsOf<Op<N>, "op">,
  example: Readonly<Record<string, unknown>> & { readonly op: N },
): Operation<N> => ({ group, does, fields, example });

/** The same, where Slides takes a file for the engine's base64. */
const pictured = <N extends AutomationOperation["op"]>(
  group: Group,
  does: string,
  fields: FieldsOf<Pictured<Op<N>>, "op">,
  example: Readonly<Record<string, unknown>> & { readonly op: N },
): Operation<N> => ({ group, does, fields, example });

const s = { ref: "s" };
const t = { ref: "t" };

/** Every operation an edit may hold, by name. One not here is refused. */
export const OPERATIONS = {
  // Slides
  getSlide: op(
    "Slides",
    "Finds a slide by its id, for later steps.",
    { key: KEY, orNull: OR_NULL },
    { op: "getSlide", key: { id: "256" }, ref: "s" },
  ),
  listSlides: op("Slides", "Answers the slides' ids in order.", {}, { op: "listSlides" }),
  readSlide: op(
    "Slides",
    "Answers a slide's id, position and whether it is hidden.",
    { slide: SLIDE },
    { op: "readSlide", slide: s },
  ),
  addSlide: op(
    "Slides",
    "Adds a slide on a layout; answers its id.",
    {
      layoutId: opt("string", "A layout's id, from outline."),
      index: opt("number", "Its position from 0; the end when absent."),
      layout: opt("ref", "A layout a step found, instead of layoutId."),
      master: opt("ref", "A master a step found."),
      masterId: opt("string", "A master's id."),
    },
    { op: "addSlide", layoutId: "2147483654", ref: "s" },
  ),
  duplicateSlide: op(
    "Slides",
    "Copies a slide, with its notes, right after it; answers the copy's id.",
    { slide: SLIDE },
    { op: "duplicateSlide", slide: s, ref: "copy" },
  ),
  moveSlide: op(
    "Slides",
    "Moves a slide to a position.",
    { slide: SLIDE, index: req("number", "From 0: 0 makes it the first slide.") },
    { op: "moveSlide", slide: s, index: 0 },
  ),
  deleteSlide: op("Slides", "Deletes a slide.", { slide: SLIDE }, { op: "deleteSlide", slide: s }),
  setSlideHidden: op(
    "Slides",
    "Hides a slide from the show, or shows it again.",
    { slide: SLIDE, hidden: req("boolean", "") },
    { op: "setSlideHidden", slide: s, hidden: true },
  ),
  applyLayout: op(
    "Slides",
    "Puts a slide on another layout, keeping its own background; answers the placeholders it added as [{id, slide, placeholder}]. New placeholders go at the front when the slide had none.",
    {
      slide: SLIDE,
      layout: opt("ref", "A layout a step found with getLayout."),
      layoutId: opt("string", "A layout's id, from outline, instead of layout."),
    },
    { op: "applyLayout", slide: s, layout: { ref: "layout" } },
  ),
  setTitle: op(
    "Slides",
    "Sets a slide's real title (for outline, navigator and screen readers) in one step: uses an existing title placeholder, adds one at the front (even on Blank), or promotes an existing shape; answers its {id, slide}.",
    {
      slide: SLIDE,
      text: opt("string", "The title text; required unless promoting shape."),
      shape: opt("ref", "An existing text shape on the slide to make its title."),
      box: opt("object", "Optional box for the title.", { fields: box }),
      font: opt("object", "Optional font for the title.", { fields: font }),
      paragraph: opt("object", "Optional paragraph format.", { fields: paragraph }),
      textFrame: opt("object", "Optional text frame settings.", { fields: textFrame }),
    },
    { op: "setTitle", slide: s, text: "Seven of eight survive", ref: "title" },
  ),
  getSlideLayout: op(
    "Slides",
    "Finds the layout a slide is on.",
    { slide: SLIDE },
    { op: "getSlideLayout", slide: s, ref: "layout" },
  ),
  setSlideNotes: op(
    "Slides",
    "Sets a slide's speaker notes; each line a paragraph.",
    { slide: SLIDE, text: req("string", "") },
    { op: "setSlideNotes", slide: s, text: "Open with the 1960 photo." },
  ),
  readSlideNotes: op(
    "Slides",
    "Answers a slide's speaker notes.",
    { slide: SLIDE },
    { op: "readSlideNotes", slide: s },
  ),
  setBackground: op(
    "Slides",
    "Sets the background of a slide, layout or master.",
    {
      owner: req("ref", "A slide, layout or master."),
      background: req("object", "", { kinds: backgroundKinds }),
    },
    { op: "setBackground", owner: s, background: { kind: "picture", path: "/abs/paper.png" } },
  ),
  readBackground: op(
    "Slides",
    "Answers the background a slide, layout or master shows.",
    { owner: req("ref", "A slide, layout or master.") },
    { op: "readBackground", owner: s },
  ),
  setTransition: op(
    "Slides",
    "Sets how a slide comes in.",
    { slide: SLIDE, transition: req("object", "", { fields: transition }) },
    { op: "setTransition", slide: s, transition: { kind: "fade", durationMs: 400 } },
  ),
  readTransition: op(
    "Slides",
    "Answers a slide's transition.",
    { slide: SLIDE },
    { op: "readTransition", slide: s },
  ),
  setHeaderFooter: op(
    "Slides",
    "Shows or hides slide numbers, the footer and the date.",
    {
      slides: opt("refs", "The slides; every slide when absent."),
      settings: req("object", "", { fields: headerFooter }),
    },
    { op: "setHeaderFooter", settings: { slideNumberVisible: true, hideOnTitleSlides: true } },
  ),
  readHeaderFooter: op(
    "Slides",
    "Answers what a slide shows of number, footer and date.",
    { slide: SLIDE },
    { op: "readHeaderFooter", slide: s },
  ),
  addSection: op(
    "Slides",
    "Starts a named section at a slide.",
    { name: req("string", ""), slide: SLIDE },
    { op: "addSection", name: "Results", slide: s },
  ),
  listSections: op("Slides", "Answers the sections.", {}, { op: "listSections" }),
  getSection: op(
    "Slides",
    "Finds a section.",
    { key: KEY, orNull: OR_NULL },
    { op: "getSection", key: { index: 1 }, ref: "sec" },
  ),
  readSection: op(
    "Slides",
    "Answers a section's name and slides.",
    { section: req("ref", "") },
    { op: "readSection", section: { ref: "sec" } },
  ),
  renameSection: op(
    "Slides",
    "Renames a section.",
    { section: req("ref", ""), name: req("string", "") },
    { op: "renameSection", section: { ref: "sec" }, name: "Findings" },
  ),
  moveSection: op(
    "Slides",
    "Moves a section with its slides.",
    { section: req("ref", ""), index: req("number", "From 0.") },
    { op: "moveSection", section: { ref: "sec" }, index: 0 },
  ),
  deleteSection: op(
    "Slides",
    "Removes a section; its slides stay unless deleteSlides.",
    { section: req("ref", ""), deleteSlides: opt("boolean", "") },
    { op: "deleteSection", section: { ref: "sec" } },
  ),

  // Things
  getShape: op(
    "Things",
    "Finds a thing on a slide, layout or master by its id, for later steps.",
    { container: req("ref", "A slide, layout, master or group."), key: KEY, orNull: OR_NULL },
    { op: "getShape", container: s, key: { id: "5" }, ref: "t" },
  ),
  listShapes: op(
    "Things",
    "Answers the ids of a slide's things, back to front.",
    { container: req("ref", "A slide, layout, master or group."), orNull: OR_NULL },
    { op: "listShapes", container: s },
  ),
  readShape: op(
    "Things",
    "Answers a thing's id, name, kind, box, rotation and alt text.",
    {
      shape: SHAPE,
      group: opt("boolean", "Read it as a group."),
      orNull: OR_NULL,
    },
    { op: "readShape", shape: t },
  ),
  addShape: op(
    "Things",
    "Adds a thing (with optional inline fill, line, textFrame, font and paragraph); answers its id. A text box grows to its text unless textFrame sets autoSize.",
    {
      container: req("ref", "A slide, layout or master."),
      shape: req("object", "", { kinds: shapeKinds }),
      box: opt("object", "A table's width splits over its columns", {
        fields: box,
      }),
      fill: opt("object", "Optional fill.", { kinds: fillKinds }),
      line: opt("object", "Optional outline.", { fields: line }),
      textFrame: opt("object", "Optional text frame (applied before text fits).", {
        fields: textFrame,
      }),
      font: opt("object", "Optional font (for a table, applies to every cell).", { fields: font }),
      paragraph: opt("object", "Optional paragraph format (for a table, every cell).", {
        fields: paragraph,
      }),
    },
    {
      op: "addShape",
      container: s,
      shape: { kind: "textBox", text: "Seven of eight survive" },
      box: { left: 48, top: 60, width: 560 },
      font: { name: "Arial", size: 28, bold: true },
      ref: "title",
    },
  ),
  deleteShape: op("Things", "Deletes a thing.", { shape: SHAPE }, { op: "deleteShape", shape: t }),
  setShape: op(
    "Things",
    "Moves, sizes, names or hides a thing, or sets its alt text.",
    { shape: SHAPE, props: req("object", "", { fields: shapeProps }) },
    { op: "setShape", shape: t, props: { left: 48, width: 400, name: "Headline" } },
  ),
  replacePicture: pictured(
    "Things",
    "Swaps a picture's image; it keeps its id, name, layer and alt text, and its box when the aspect matches (else fits inside it).",
    {
      shape: req("ref", "A picture."),
      path: req("path", "The absolute path of a PNG, JPEG or GIF.", { sends: "base64" }),
    },
    { op: "replacePicture", shape: t, path: "/abs/chart-v2.png" },
  ),
  setZOrder: op(
    "Things",
    "Moves a thing back or forward among the others.",
    {
      shape: SHAPE,
      position: req("string", "sendToBack, sendBackward, bringForward or bringToFront."),
    },
    { op: "setZOrder", shape: t, position: "sendToBack" },
  ),
  group: op(
    "Things",
    "Groups things of one slide; answers the group's id.",
    { shapes: req("refs", "Two or more things.") },
    { op: "group", shapes: [t, { ref: "u" }], ref: "g" },
  ),
  ungroup: op(
    "Things",
    "Ungroups a group.",
    { group: req("ref", "") },
    { op: "ungroup", group: { ref: "g" } },
  ),
  setShapeHyperlink: op(
    "Things",
    "Links a thing to a web address.",
    {
      shape: SHAPE,
      address: req("string", "A URL; null removes the link.", { nullable: true }),
      screenTip: opt("string", ""),
    },
    { op: "setShapeHyperlink", shape: t, address: "https://example.org" },
  ),
  readAdjustments: op(
    "Things",
    "Answers a shape's adjust handles (a rounded corner's radius, an arrow's head).",
    { shape: SHAPE },
    { op: "readAdjustments", shape: t },
  ),
  setAdjustment: op(
    "Things",
    "Sets one adjust handle, in the units readAdjustments gives.",
    { shape: SHAPE, index: req("number", "From 0."), value: req("number", "") },
    { op: "setAdjustment", shape: t, index: 0, value: 0.1 },
  ),

  // Text
  setText: op(
    "Text",
    "Sets a thing's text, flattening mixed runs to the first run's format (use span or replaceText to keep mixed runs); each line a paragraph.",
    { shape: SHAPE, text: req("string", ""), span: SPAN, cell: CELL },
    { op: "setText", shape: t, text: "Seven of eight\nsurvive the vacuum" },
  ),
  readText: op(
    "Text",
    "Answers a thing's text; paragraphs apart by \\n.",
    { shape: SHAPE, span: SPAN, cell: CELL, orNull: OR_NULL },
    { op: "readText", shape: t },
  ),
  setFont: op(
    "Text",
    "Sets the font of a thing's text, part of it, or a table cell or range.",
    { shape: SHAPE, font: req("object", "", { fields: font }), span: SPAN, cell: CELL_RANGE },
    {
      op: "setFont",
      shape: t,
      font: { name: "Arial", size: 54, bold: true, color: "#0E1A2B" },
      span: { start: 0, length: 5 },
    },
  ),
  readFont: op(
    "Text",
    "Answers the font of a thing's text; a field that differs across it is null.",
    { shape: SHAPE, span: SPAN, cell: CELL, orNull: OR_NULL },
    { op: "readFont", shape: t },
  ),
  readTextRuns: op(
    "Text",
    "Answers a thing's text in runs, each with its font.",
    { shape: SHAPE, cell: CELL },
    { op: "readTextRuns", shape: t },
  ),
  setParagraph: op(
    "Text",
    "Sets alignment, spacing, indents and bullets of the paragraphs a span touches, all of a thing, or a table cell or range.",
    {
      shape: SHAPE,
      paragraph: req("object", "", { fields: paragraph }),
      span: SPAN,
      cell: CELL_RANGE,
    },
    {
      op: "setParagraph",
      shape: t,
      paragraph: { lineSpacing: 0.9, spaceAfter: 6 },
      span: { start: 0, length: 1 },
    },
  ),
  readParagraph: op(
    "Text",
    "Answers the paragraph format; a field that differs is null.",
    { shape: SHAPE, span: SPAN, cell: CELL, orNull: OR_NULL },
    { op: "readParagraph", shape: t },
  ),
  setTextFrame: op(
    "Text",
    "Sets how a thing's text sits in it: autosize, insets, vertical alignment, wrap.",
    { shape: SHAPE, props: req("object", "", { fields: textFrame }) },
    {
      op: "setTextFrame",
      shape: t,
      props: { autoSize: "none", leftMargin: 0, verticalAlignment: "b" },
    },
  ),
  readTextFrame: op(
    "Text",
    "Answers a thing's text frame.",
    { shape: SHAPE, orNull: OR_NULL },
    { op: "readTextFrame", shape: t },
  ),
  replaceFont: op(
    "Text",
    "Changes one font to another across the deck (or one slide): text boxes, tables, layouts, masters and the theme. Answers how many places it changed, and the slides with boxes flagged after it.",
    {
      from: req("string", "The font's name, any case."),
      to: req("string", ""),
      slide: opt("ref", "Only this slide."),
    },
    { op: "replaceFont", from: "Cambria", to: "Times New Roman" },
  ),
  readTextFit: op(
    "Text",
    "Answers whether a thing's text fits it, the heights, how near its edge a line ends that PowerPoint may break elsewhere, and its lines.",
    { shape: SHAPE },
    { op: "readTextFit", shape: t },
  ),
  setHyperlink: op(
    "Text",
    "Links part of a thing's text.",
    {
      shape: SHAPE,
      span: SPAN,
      address: req("string", "A URL; null removes the link.", { nullable: true }),
      screenTip: opt("string", ""),
    },
    { op: "setHyperlink", shape: t, span: { start: 0, length: 6 }, address: "https://example.org" },
  ),
  replaceText: op(
    "Text",
    "Replaces text in one thing, one slide, or the whole deck; answers how many it replaced.",
    {
      query: req("string", "The text to find."),
      replacement: req("string", ""),
      shape: opt("ref", "Only this thing."),
      slide: opt("ref", "Only this slide, with its notes."),
      options: opt("object", "", { fields: find }),
    },
    { op: "replaceText", query: "OBS. 06", replacement: "OBS. 04", shape: t },
  ),

  // Fill, line and colour
  setFill: op(
    "Fill, line and colour",
    "Sets a thing's fill, or a table cell or range's.",
    { shape: SHAPE, fill: req("object", "", { kinds: fillKinds }), cell: CELL_RANGE },
    { op: "setFill", shape: t, fill: { kind: "solid", color: "#FF5A1F" } },
  ),
  readFill: op(
    "Fill, line and colour",
    "Answers a thing's fill.",
    { shape: SHAPE, cell: CELL },
    { op: "readFill", shape: t },
  ),
  setLine: op(
    "Fill, line and colour",
    "Sets a thing's outline. A new shape has the theme's outline until you set one.",
    { shape: SHAPE, line: req("object", "", { fields: line }) },
    { op: "setLine", shape: t, line: { visible: false } },
  ),
  readLine: op(
    "Fill, line and colour",
    "Answers a thing's outline.",
    { shape: SHAPE },
    { op: "readLine", shape: t },
  ),
  replaceColor: op(
    "Fill, line and colour",
    "Changes one colour to another across the deck (or one slide): text, fills, lines, backgrounds, layouts, masters and the theme. Pictures keep their own pixels: make them again. Answers how many it changed.",
    {
      from: req("string", COLOR),
      to: req("string", COLOR),
      slide: opt("ref", "Only this slide."),
    },
    { op: "replaceColor", from: "#7FB8B0", to: "#A3D6CC" },
  ),

  // Tables
  readTable: op(
    "Tables",
    "Answers a table's cell texts, column widths, row heights, drawn row heights and height, merges and style.",
    { shape: SHAPE },
    { op: "readTable", shape: t },
  ),
  setTableCell: op(
    "Tables",
    "Sets one cell's text.",
    {
      shape: SHAPE,
      row: req("number", "From 0."),
      column: req("number", "From 0."),
      text: req("string", ""),
    },
    { op: "setTableCell", shape: t, row: 0, column: 1, text: "2024" },
  ),
  readTableCell: op(
    "Tables",
    "Answers one cell's text.",
    { shape: SHAPE, row: req("number", "From 0."), column: req("number", "From 0.") },
    { op: "readTableCell", shape: t, row: 0, column: 1 },
  ),
  setTableSize: op(
    "Tables",
    "Sets one column's width or one row's height.",
    {
      shape: SHAPE,
      target: req("string", "column or row."),
      index: req("number", "From 0."),
      size: req("number", "Points."),
    },
    { op: "setTableSize", shape: t, target: "column", index: 0, size: 240 },
  ),
  setTableStyle: op(
    "Tables",
    "Turns a table's header row and banding on or off, or picks a table style.",
    { shape: SHAPE, style: req("object", "", { fields: tableStyle }) },
    { op: "setTableStyle", shape: t, style: { firstRow: true, bandedRows: false } },
  ),
  styleTable: op(
    "Tables",
    "Styles a whole table in one step: header, body and banded-row fills and text colours, and grid rules (none, horizontal, all) with colour and width. A new table starts plain with no grid.",
    { shape: SHAPE, style: req("object", "", { fields: tableLook }) },
    {
      op: "styleTable",
      shape: t,
      style: {
        headerFill: "#1F2937",
        headerColor: "#FFFFFF",
        headerBold: true,
        bodyFill: "#FFFFFF",
        bandedFill: "#F3F4F6",
        bodyColor: "#111827",
        rules: "horizontal",
        ruleColor: "#D1D5DB",
        ruleWidth: 0.75,
      },
    },
  ),
  setTableCellBorder: op(
    "Tables",
    "Sets borders of a cell or cell range. Neighbouring cells share one edge: setting one side sets the neighbour's opposite side once, and the answer says which edge(s) it touched.",
    {
      shape: SHAPE,
      cell: req("object", "", { fields: cellRange, shared: "cellRange" }),
      side: req(
        "string",
        "left, right, top, bottom, all, outside, inside, insideHorizontal, insideVertical, diagonalDown or diagonalUp.",
      ),
      line: req("object", "", { fields: line }),
    },
    {
      op: "setTableCellBorder",
      shape: t,
      cell: { row: 0 },
      side: "bottom",
      line: { color: "#111111", weight: 1 },
    },
  ),
  setTableCellMargins: op(
    "Tables",
    "Sets insets of a cell or cell range.",
    {
      shape: SHAPE,
      cell: req("object", "", { fields: cellRange, shared: "cellRange" }),
      margins: req("object", "", { fields: margins }),
    },
    { op: "setTableCellMargins", shape: t, cell: { all: true }, margins: { left: 8, right: 8 } },
  ),
  setTableCellAnchor: op(
    "Tables",
    "Sets vertical alignment of a cell or cell range.",
    {
      shape: SHAPE,
      cell: opt("object", "A cell or range instead of row and column.", {
        fields: cellRange,
        shared: "cellRange",
      }),
      row: opt("number", "From 0 (when cell is omitted)."),
      column: opt("number", "From 0 (when cell is omitted)."),
      anchor: req("string", "t, ctr or b."),
      anchorCenter: opt("boolean", "True centres the text column too; false when absent."),
    },
    { op: "setTableCellAnchor", shape: t, cell: { all: true }, anchor: "ctr" },
  ),
  readTableCellFormat: op(
    "Tables",
    "Answers a cell's borders and insets.",
    { shape: SHAPE, cell: req("object", "", { fields: cell }) },
    { op: "readTableCellFormat", shape: t, cell: { row: 0, column: 0 } },
  ),
  insertTableRows: op(
    "Tables",
    "Inserts rows.",
    {
      shape: SHAPE,
      index: opt("number", "The row they go before; the end when absent."),
      count: req("number", ""),
    },
    { op: "insertTableRows", shape: t, count: 1 },
  ),
  insertTableColumns: op(
    "Tables",
    "Inserts columns.",
    {
      shape: SHAPE,
      index: opt("number", "The column they go before; the end when absent."),
      count: req("number", ""),
    },
    { op: "insertTableColumns", shape: t, index: 0, count: 1 },
  ),
  deleteTableRows: op(
    "Tables",
    "Deletes rows.",
    { shape: SHAPE, index: req("number", "From 0."), count: req("number", "") },
    { op: "deleteTableRows", shape: t, index: 2, count: 1 },
  ),
  deleteTableColumns: op(
    "Tables",
    "Deletes columns.",
    { shape: SHAPE, index: req("number", "From 0."), count: req("number", "") },
    { op: "deleteTableColumns", shape: t, index: 2, count: 1 },
  ),
  mergeTableCells: op(
    "Tables",
    "Merges a block of cells.",
    {
      shape: SHAPE,
      row: req("number", "Its top row, from 0."),
      column: req("number", "Its left column, from 0."),
      rowCount: req("number", ""),
      columnCount: req("number", ""),
    },
    { op: "mergeTableCells", shape: t, row: 0, column: 0, rowCount: 1, columnCount: 3 },
  ),
  splitTableCell: op(
    "Tables",
    "Splits a merged block into cells.",
    {
      shape: SHAPE,
      row: req("number", "From 0."),
      column: req("number", "From 0."),
      rowCount: req("number", ""),
      columnCount: req("number", ""),
    },
    { op: "splitTableCell", shape: t, row: 0, column: 0, rowCount: 1, columnCount: 3 },
  ),
  clearTable: op(
    "Tables",
    "Clears every cell's text, format, or both.",
    { shape: SHAPE, text: req("boolean", ""), format: req("boolean", "") },
    { op: "clearTable", shape: t, text: false, format: true },
  ),

  // Layouts, masters and theme
  listMasters: op(
    "Layouts, masters and theme",
    "Answers the masters' ids.",
    {},
    { op: "listMasters" },
  ),
  getMaster: op(
    "Layouts, masters and theme",
    "Finds a master, for later steps.",
    { key: KEY, orNull: OR_NULL },
    { op: "getMaster", key: { index: 0 }, ref: "m" },
  ),
  readMaster: op(
    "Layouts, masters and theme",
    "Answers a master's id and name; listLayouts answers its layouts.",
    { master: req("ref", "") },
    { op: "readMaster", master: { ref: "m" } },
  ),
  listLayouts: op(
    "Layouts, masters and theme",
    "Answers a master's layouts' ids.",
    { master: req("ref", "") },
    { op: "listLayouts", master: { ref: "m" } },
  ),
  getLayout: op(
    "Layouts, masters and theme",
    "Finds a layout of a master by its id, for later steps: style its things once with getShape for every slide on it.",
    { master: req("ref", "A master a step found."), key: KEY, orNull: OR_NULL },
    { op: "getLayout", master: { ref: "m" }, key: { id: "2147483653" }, ref: "layout" },
  ),
  readLayout: op(
    "Layouts, masters and theme",
    "Answers a layout's id and name.",
    { layout: req("ref", "") },
    { op: "readLayout", layout: { ref: "layout" } },
  ),
  setThemeColor: op(
    "Layouts, masters and theme",
    "Sets a theme colour, which placeholders and new things use: dk1, lt1, dk2, lt2, accent1 to accent6, hlink, folHlink.",
    {
      owner: req("ref", "A slide, layout or master: its theme."),
      slot: req("string", ""),
      color: req("string", COLOR),
    },
    { op: "setThemeColor", owner: s, slot: "accent1", color: "#FF5A1F" },
  ),
  readThemeColor: op(
    "Layouts, masters and theme",
    "Answers a theme colour.",
    { owner: req("ref", "A slide, layout or master."), slot: req("string", "") },
    { op: "readThemeColor", owner: s, slot: "accent1" },
  ),

  // Deck
  readPresentation: op(
    "Deck",
    "Answers the slide size and counts.",
    {},
    { op: "readPresentation" },
  ),
  setPageSetup: op(
    "Deck",
    "Sets the slide size, in points.",
    { slideWidth: opt("number", ""), slideHeight: opt("number", "") },
    { op: "setPageSetup", slideWidth: 960, slideHeight: 540 },
  ),
  getProperties: op(
    "Deck",
    "Answers the file's title, author and the like.",
    {},
    { op: "getProperties" },
  ),
  setProperties: op(
    "Deck",
    "Sets the file's title, author and the like.",
    { properties: req("object", "", { fields: properties }) },
    { op: "setProperties", properties: { title: "Tardigrades" } },
  ),
} satisfies { readonly [N in AutomationOperation["op"]]?: Operation<N> };

export type OfferedOperation = keyof typeof OPERATIONS;
export const operationOf = (name: string): Operation | undefined =>
  Object.hasOwn(OPERATIONS, name) ? (OPERATIONS as Record<string, Operation>)[name] : undefined;
