// The engine's own words on and around the slide (what assistive technology reads, the prompts
// in empty placeholders, the refusals it publishes), in Slides' English. The engine names each
// by a key; one missing here reads as nothing rather than as its key.
const WORDS: Readonly<Record<string, string>> = {
  "canvas.ariaLabel": "Slide {index} of {total}",
  "canvas.emptyAriaLabel": "No slide",
  "canvas.layoutAriaLabel": "Layout",
  "canvas.masterAriaLabel": "Slide master",
  "canvas.inputAriaLabel": "Slide text",
  "canvas.inputDescription": "Type to change the selected text.",
  "canvas.shapeSelected": "{name} selected",
  "canvas.shapeSelectedWithAltText": "{name} selected: {description}",
  "canvas.diagramShape": "Shape {index} of {count}",
  "canvas.tableCell": "Row {row}, column {column}",
  "canvas.adjustHandle": "Adjust",
  "canvas.segmentHandle": "Bend",
  "canvas.dragCanceled": "Move cancelled",
  "canvas.placeholderObject": "{kind}, shown in PowerPoint",
  "canvas.placeholderChart": "Chart",
  "canvas.placeholderPicture": "Picture",
  "canvas.placeholderTable": "Table",
  "canvas.prompts.title": "Click to add title",
  "canvas.prompts.subtitle": "Click to add subtitle",
  "canvas.prompts.text": "Click to add text",
  "canvas.prompts.picture": "Picture",
  "canvas.prompts.chart": "Chart",
  "canvas.prompts.table": "Table",
  "canvas.prompts.diagram": "Diagram",
  "canvas.prompts.media": "Media",
  "canvas.kinds.chart": "A chart",
  "canvas.kinds.diagram": "A diagram",
  "canvas.kinds.ole": "An embedded object",
  "canvas.kinds.media": "A video or sound",
  "canvas.kinds.unknown": "Something",
  "table.region.table": "Table",
  "disabled.historyConflict": "Someone else changed that since, so Undo leaves it.",
  "disabled.nothingToUndo": "Nothing to undo",
  "disabled.nothingToRedo": "Nothing to redo",
  "disabled.viewing": "This deck is open to look at only.",
  "errors.clipboard": "That couldn't be pasted.",
  "errors.unsupported": "Slides can't do that here.",
};

/** The engine's `translate`: its key in Slides' words, with its values put in. */
export const translate = (key: string, params?: Record<string, string | number>): string => {
  const words = WORDS[key];
  if (words === undefined) return "";
  // A finger taps.
  if (key.startsWith("canvas.prompts.") && globalThis.matchMedia?.("(pointer: coarse)").matches)
    return words.replace(/^Click/, "Tap");
  return words.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ""));
};

/** A count of open comments, as a person says it. */
export const openComments = (count: number) => `${count} open comment${count === 1 ? "" : "s"}`;
