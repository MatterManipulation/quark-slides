// What agents read of a deck, through its automation host: the outline, a slide's things,
// the layouts. Reads change nothing, so a refused one is a bug.

import { createHash } from "node:crypto";
import type {
  AutomationHandle,
  AutomationHost,
  AutomationOperation,
  AutomationShapeRead,
  AutomationTextFitRead,
  AutomationValue,
} from "../engine/core/src/automation/index.ts";
import {
  type ResolvedElement,
  type ResolvedTextBody,
  resolveSlide,
} from "../engine/core/src/cascade/index.ts";
import { METRIC_COMPATIBLE } from "../engine/core/src/layout/text/measurer.ts";
import {
  attr,
  canonicalFingerprint,
  child,
  children,
  type Element,
  elements,
  equivalentPartName,
  type PptxPackage,
  presentationInfo,
  type SlideRef,
  textOf,
} from "../engine/core/src/store/index.ts";
import type { Thing } from "./service.js";

/** Text as an agent writes it: the protocol reads paragraphs apart with `\r`, as PowerPoint
 * does, and takes `\n`. */
const lines = (text: string) => text.replace(/\r\n?/g, "\n");

/** Runs reads that must succeed, and answers each one's value. */
export const ask = (host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] => {
  const response = host.execute({ operations });
  if (!response.ok)
    throw new Error(`A read was refused: ${JSON.stringify(response.results).slice(0, 2000)}`);
  return response.results.map((result) =>
    result.status === "ok" ? result.value : { kind: "null" as const },
  );
};

const handles = (value: AutomationValue | undefined): readonly AutomationHandle[] =>
  value?.kind === "handles" ? value.handles : [];

/** The deck's layouts, on each master in order: their ids for `addSlide`'s `layoutId`. */
export const layoutsOf = (host: AutomationHost) => {
  const masters = handles(ask(host, [{ op: "listMasters" }])[0]);
  return masters.flatMap((master) => {
    const listed = handles(ask(host, [{ op: "listLayouts", master }])[0]);
    return ask(
      host,
      listed.map((layout) => ({ op: "readLayout" as const, layout })),
    ).flatMap((value) =>
      value.kind === "layout" ? [{ id: value.layout.id, name: value.layout.name }] : [],
    );
  });
};

const TITLES = new Set(["title", "ctrTitle"]);

/** How many hex digits of a slide's hash an agent carries: enough that two states of one
 * slide never share one, short enough to send back on every edit. */
const FINGERPRINT_DIGITS = 16;

/** The parts a slide's fingerprint covers: its own part and its speaker notes, if any. */
const fingerprintParts = (pkg: PptxPackage, ref: SlideRef) => {
  const part = pkg.parts.get(ref.partName);
  const notesName = ref.notesPart ? equivalentPartName(pkg, ref.notesPart) : undefined;
  return { part, notes: notesName ? pkg.parts.get(notesName) : undefined };
};

const fingerprintOfRef = (pkg: PptxPackage, ref: SlideRef): string | undefined => {
  const { part, notes } = fingerprintParts(pkg, ref);
  if (part?.kind !== "xml") return undefined;
  const hash = createHash("sha256").update(canonicalFingerprint(part.xml));
  if (notes)
    hash
      .update("\0")
      .update(
        notes.kind === "xml"
          ? canonicalFingerprint(notes.xml)
          : createHash("sha256").update(notes.bytes).digest("hex"),
      );
  return hash.digest("hex").slice(0, FINGERPRINT_DIGITS);
};

/** The fingerprint of slide `id`'s own part and its speaker notes: what an edit names as
 * what it read, which any change of the slide or its notes moves. Undefined for a slide the
 * deck doesn't have. */
export const fingerprintOf = (pkg: PptxPackage, id: string): string | undefined => {
  const ref = presentationInfo(pkg).slides.find((slide) => slide.sldId === id);
  return ref ? fingerprintOfRef(pkg, ref) : undefined;
};

/** The fingerprints of the slides `ids` of `pkg`, with one look at its slide list. */
export const fingerprintsOf = (
  pkg: PptxPackage,
  ids: Iterable<string>,
): Map<string, string | undefined> => {
  const refs = new Map(presentationInfo(pkg).slides.map((ref) => [ref.sldId, ref]));
  const out = new Map<string, string | undefined>();
  for (const id of ids) {
    const ref = refs.get(id);
    out.set(id, ref ? fingerprintOfRef(pkg, ref) : undefined);
  }
  return out;
};

/** The slides of `before` that `next` changes or deletes, by their fingerprints. A slide whose
 * own part and notes are the very parts they were is unchanged without hashing; any other is
 * hashed once on each side. */
export const slidesChanged = (before: PptxPackage, next: PptxPackage): string[] => {
  const after = new Map(presentationInfo(next).slides.map((ref) => [ref.sldId, ref]));
  return presentationInfo(before).slides.flatMap((ref) => {
    const now = after.get(ref.sldId);
    if (!now) return [ref.sldId];
    const was = fingerprintParts(before, ref);
    const is = fingerprintParts(next, now);
    if (was.part === is.part && was.notes === is.notes) return [];
    return fingerprintOfRef(before, ref) === fingerprintOfRef(next, now) ? [] : [ref.sldId];
  });
};

/** Each slide in order: its id, layout's name, title text and how many things it has. */
export const slidesOf = (host: AutomationHost, pkg: PptxPackage) => {
  const slides = handles(ask(host, [{ op: "listSlides" }])[0]);
  return slides.map((slide, at) => {
    const [read, layout, shapes] = ask(host, [
      { op: "readSlide", slide },
      { op: "getSlideLayout", slide },
      { op: "listShapes", container: slide },
    ]);
    const layoutName =
      layout?.kind === "handle"
        ? ask(host, [{ op: "readLayout", layout: layout.handle }])[0]
        : undefined;
    const things = handles(shapes);
    const title = things.length
      ? ask(
          host,
          things.map((shape) => ({ op: "readShape" as const, shape })),
        ).findIndex(
          (value) => value.kind === "shape" && TITLES.has(value.shape.placeholder?.type ?? ""),
        )
      : -1;
    const titleText =
      title >= 0 && things[title]
        ? ask(host, [{ op: "readText", shape: things[title], orNull: true }])[0]
        : undefined;
    const meta = read?.kind === "slide" ? read.slide : undefined;
    return {
      id: meta?.id ?? "",
      fingerprint: fingerprintOf(pkg, meta?.id ?? "") ?? "",
      number: at + 1,
      hidden: meta?.hidden === true,
      layout: layoutName?.kind === "layout" ? layoutName.layout.name : "",
      title: titleText?.kind === "text" ? lines(titleText.text) : "",
      things: things.length,
    };
  });
};

/** The slide with `id`: its handle and number, or undefined. */
export const slideById = (host: AutomationHost, id: string) => {
  const [found] = ask(host, [{ op: "getSlide", key: { id }, orNull: true }]);
  if (found?.kind !== "handle") return undefined;
  const [read] = ask(host, [{ op: "readSlide", slide: found.handle }]);
  return read?.kind === "slide"
    ? { handle: found.handle, number: read.slide.index + 1, id: read.slide.id }
    : undefined;
};

const round = (n: number) => Math.round(n * 10) / 10;

/** One answer of a read that may refuse (a picture has no text frame): its value or none. */
const value = (host: AutomationHost, operation: AutomationOperation) => {
  const [result] = host.execute({ operations: [operation] }).results;
  return result?.status === "ok" ? result.value : undefined;
};

/** A thing's fill as one word: its colour, `picture` or `gradient`; undefined for none. */
const fillOf = (host: AutomationHost, shape: AutomationHandle) => {
  const fill = value(host, { op: "readFill", shape });
  if (fill?.kind !== "fill") return undefined;
  const { type, foregroundColor } = fill.fill;
  if (type === "solid") return foregroundColor ?? undefined;
  if (type === "pictureAndTexture") return "picture";
  return type === "gradient" || type === "pattern" ? type : undefined;
};

/** A thing's outline colour, undefined when it has none. */
const lineOf = (host: AutomationHost, shape: AutomationHandle) => {
  const line = value(host, { op: "readLine", shape });
  return line?.kind === "line" && line.line.visible ? (line.line.color ?? undefined) : undefined;
};

/** Points, rounded up to a tenth: a shortfall never reads as none. */
const upTo = (n: number) => Math.max(0.1, Math.ceil(n * 10 - 1e-6) / 10);

/** Why a text box overflows, in a few words, or undefined when it fits: its text is taller
 * than its box, or a line ends so near its edge that PowerPoint may break it elsewhere. */
export const textOverflow = (fit: AutomationTextFitRead): string | undefined => {
  if (!fit.overflows) return undefined;
  const short = fit.textHeight - fit.availableHeight;
  const height =
    short > 0.005 || fit.lineNearEdge === 0 ? `height: ${upTo(short)} pt short` : undefined;
  const width =
    fit.lineNearEdge > 0
      ? `width: a line within ${upTo(fit.lineNearEdge)} pt of the edge${
          fit.substitutedFonts.length
            ? ` (${fit.substitutedFonts.join(", ")} measured with a stand-in)`
            : ""
        }`
      : undefined;
  return [height, width].filter(Boolean).join("; ");
};

/** Why a table overflows: it draws taller than its box, or runs off the slide. */
const tableOverflow = (top: number, height: number, drawn: number, slideHeight: number) => {
  if (slideHeight > 0 && top + drawn > slideHeight + 0.5)
    return `height: ${upTo(top + drawn - slideHeight)} pt off the slide`;
  return drawn > height + 1
    ? `height: drawn ${upTo(drawn - height)} pt taller than its box`
    : undefined;
};

/** A slide's things, back to front: each one's id, kind, box `[left, top, width, height]` in
 * points, text or table cells, fill, outline and text colour, and why its text overflows;
 * with `full`, its name, font, rotation and alt text too; with `lines`, each text box's lines.
 * A group holds its own `things`, their boxes on the slide as every other's. */
export const thingsOf = (
  host: AutomationHost,
  container: AutomationHandle,
  options: { readonly measures: boolean; readonly full?: boolean; readonly lines?: boolean },
): Thing[] => {
  const slideHeight = options.measures ? sizeOf(host).height : 0;
  const things = handles(ask(host, [{ op: "listShapes", container }])[0]);
  return things.flatMap((shape) => {
    const [read] = ask(host, [{ op: "readShape", shape }]);
    if (read?.kind !== "shape") return [];
    const it: AutomationShapeRead = read.shape;
    const [text] = it.hasTextFrame ? ask(host, [{ op: "readText", shape, orNull: true }]) : [];
    const words = text?.kind === "text" && text.text ? lines(text.text) : undefined;
    // A shape without words can't overflow: a hairline's insets outgrow it, but nothing shows.
    const fit =
      options.measures && words && it.visible
        ? value(host, { op: "readTextFit", shape })
        : undefined;
    const table = it.type === "table" ? value(host, { op: "readTable", shape }) : undefined;
    const drawnTableHeight = table?.kind === "table" ? table.table.drawnHeight : undefined;
    const overflows =
      fit?.kind === "textFit"
        ? textOverflow(fit.textFit)
        : options.measures && it.visible && drawnTableHeight !== undefined
          ? tableOverflow(it.top, it.height, drawnTableHeight, slideHeight)
          : undefined;
    const laidLines = options.lines && fit?.kind === "textFit" ? fit.textFit.lines : undefined;
    const height =
      drawnTableHeight !== undefined ? Math.max(it.height, drawnTableHeight) : it.height;
    const font = words ? value(host, { op: "readFont", shape }) : undefined;
    const frame = words ? value(host, { op: "readTextFrame", shape, orNull: true }) : undefined;
    const para = words ? value(host, { op: "readParagraph", shape, orNull: true }) : undefined;
    const fill = it.type === "table" || it.type === "image" ? undefined : fillOf(host, shape);
    const line = it.type === "table" || it.type === "image" ? undefined : lineOf(host, shape);
    const color = font?.kind === "font" ? (font.font.color ?? undefined) : undefined;
    const mixed =
      font?.kind === "font" &&
      (font.font.name === null ||
        font.font.size === null ||
        font.font.bold === null ||
        font.font.italic === null ||
        font.font.color === null);
    const valign =
      frame?.kind === "textFrame" && frame.textFrame.verticalAlignment !== "t"
        ? frame.textFrame.verticalAlignment
        : undefined;
    const leftIndent =
      para?.kind === "paragraph" &&
      typeof para.paragraph.leftIndent === "number" &&
      Math.abs(para.paragraph.leftIndent) > 0.05
        ? round(para.paragraph.leftIndent)
        : undefined;
    const firstLineIndent =
      para?.kind === "paragraph" &&
      typeof para.paragraph.firstLineIndent === "number" &&
      Math.abs(para.paragraph.firstLineIndent) > 0.05
        ? round(para.paragraph.firstLineIndent)
        : undefined;
    const indent =
      leftIndent !== undefined || firstLineIndent !== undefined
        ? {
            ...(leftIndent !== undefined ? { left: leftIndent } : {}),
            ...(firstLineIndent !== undefined ? { firstLine: firstLineIndent } : {}),
          }
        : undefined;
    const face =
      options.full && font?.kind === "font"
        ? [
            font.font.name,
            font.font.size,
            font.font.bold ? "bold" : "",
            font.font.italic ? "italic" : "",
          ]
            .filter((part) => part !== null && part !== "")
            .join(" ")
        : undefined;
    return [
      {
        id: it.id,
        type: it.type,
        box: [round(it.left), round(it.top), round(it.width), round(height)],
        ...(it.placeholder ? { placeholder: it.placeholder.type } : {}),
        ...(words ? { text: words } : {}),
        ...(table?.kind === "table" ? { cells: table.table.values } : {}),
        ...(fill ? { fill } : {}),
        ...(line ? { line } : {}),
        ...(color ? { color } : {}),
        ...(mixed ? { mixed: true as const } : {}),
        ...(valign ? { valign } : {}),
        ...(indent ? { indent } : {}),
        ...(overflows ? { overflows } : {}),
        ...(laidLines ? { lines: laidLines } : {}),
        ...(it.missing ? { missing: true as const } : {}),
        ...(options.full
          ? {
              name: it.name,
              ...(face ? { font: face } : {}),
              ...(it.rotation ? { rotation: it.rotation } : {}),
              ...(it.visible ? {} : { hidden: true as const }),
              ...(it.altTextDescription ? { alt: it.altTextDescription } : {}),
            }
          : {}),
        // A hidden group hides what it holds: nothing in it overflows.
        ...(it.type === "group"
          ? {
              things: thingsOf(host, shape, {
                ...options,
                measures: options.measures && it.visible,
              }),
            }
          : {}),
      },
    ];
  });
};

/** Things and all that their groups hold, each on its own. */
export const flatten = (things: readonly Thing[]): Thing[] =>
  things.flatMap((thing) => [thing, ...flatten(thing.things ?? [])]);

/** A slide's speaker notes, or undefined for none. */
export const notesOf = (host: AutomationHost, slide: AutomationHandle) => {
  const [notes] = host.execute({ operations: [{ op: "readSlideNotes", slide }] }).results;
  return notes?.status === "ok" && notes.value.kind === "text" && notes.value.text
    ? lines(notes.value.text)
    : undefined;
};

/** The deck's size in points. */
export const sizeOf = (host: AutomationHost) => {
  const [deck] = ask(host, [{ op: "readPresentation" }]);
  return deck?.kind === "presentation"
    ? { width: deck.presentation.slideWidth, height: deck.presentation.slideHeight }
    : { width: 0, height: 0 };
};

/** Text of one slide, extracted directly from its XML without running layout. */
export interface SlideText {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly text: string;
}

const paragraphsText = (txBody: Element | undefined): string => {
  if (!txBody) return "";
  const linesOut: string[] = [];
  for (const p of children(txBody, "a:p")) {
    const pieces: string[] = [];
    for (const node of elements(p)) {
      if (node.local === "r" || node.local === "fld") {
        const t = child(node, "a:t");
        if (t) pieces.push(textOf(t));
      } else if (node.local === "br") {
        pieces.push(" ");
      }
    }
    const line = pieces.join("").replace(/\s+/g, " ").trim();
    if (line) linesOut.push(line);
  }
  return linesOut.join(" ");
};

const collectTreeText = (
  container: Element | undefined,
  out: { title: string; texts: string[] },
): void => {
  if (!container) return;
  for (const node of elements(container)) {
    if (node.local === "sp") {
      const nvSpPr = child(node, "p:nvSpPr");
      const ph = child(child(nvSpPr, "p:nvPr"), "p:ph");
      const phType = attr(ph, "type") ?? "";
      const text = paragraphsText(child(node, "p:txBody"));
      if (text) {
        if (!out.title && TITLES.has(phType)) out.title = text;
        out.texts.push(text);
      }
    } else if (node.local === "grpSp") {
      collectTreeText(node, out);
    } else if (node.local === "graphicFrame") {
      const stack: Element[] = [node];
      while (stack.length) {
        const current = stack.pop();
        if (!current) continue;
        if (current.local === "txBody") {
          const text = paragraphsText(current);
          if (text) out.texts.push(text);
          continue;
        }
        const kids = elements(current);
        for (let i = kids.length - 1; i >= 0; i--) {
          const kid = kids[i];
          if (kid) stack.push(kid);
        }
      }
    }
  }
};

/** Each slide's id, 1-based number, title and combined text, read straight from XML. */
export const slidesTextOf = (pkg: PptxPackage): SlideText[] =>
  presentationInfo(pkg).slides.map((slide, at) => {
    const part = pkg.parts.get(slide.partName);
    const out = { title: "", texts: [] as string[] };
    if (part?.kind === "xml") {
      const spTree = child(child(part.xml.root, "p:cSld"), "p:spTree");
      collectTreeText(spTree, out);
    }
    return {
      id: slide.sldId,
      number: at + 1,
      title: out.title,
      text: out.texts.join(" "),
    };
  });

/** A face a deck's slides draw text in: how many text boxes (a table cell is one) use it, on
 * which slides, and whether Slides measures it at PowerPoint's own widths. */
export interface FaceUse {
  readonly name: string;
  readonly boxes: number;
  readonly slides: readonly number[];
  readonly exact: boolean;
}

/** The faces a text body's characters are set in. */
const facesIn = (body: ResolvedTextBody | undefined): Set<string> => {
  const out = new Set<string>();
  for (const paragraph of body?.paragraphs ?? [])
    for (const run of paragraph.runs)
      if (run.kind !== "break" && run.text.trim() && run.props.latin) out.add(run.props.latin);
  return out;
};

/** Each text body an element draws: a shape's, each table cell's, a group's children's. */
const bodiesOf = (element: ResolvedElement): (ResolvedTextBody | undefined)[] => {
  if (element.kind === "group") return element.children.flatMap(bodiesOf);
  if (element.kind === "graphicFrame")
    return (element.table?.cells ?? []).filter((cell) => !cell.covered).map((cell) => cell.text);
  return element.kind === "picture" ? [] : [element.text];
};

/** The faces the deck's slides draw text in, the most used first: what the layouts and
 * masters put on each slide counts, as it draws there. */
export const facesOf = (pkg: PptxPackage): FaceUse[] => {
  const uses = new Map<string, { boxes: number; slides: Set<number> }>();
  presentationInfo(pkg).slides.forEach((_, index) => {
    for (const element of resolveSlide(pkg, index)?.elements ?? [])
      for (const body of bodiesOf(element))
        for (const name of facesIn(body)) {
          const use = uses.get(name) ?? { boxes: 0, slides: new Set<number>() };
          use.boxes += 1;
          use.slides.add(index + 1);
          uses.set(name, use);
        }
  });
  return [...uses]
    .map(([name, { boxes, slides }]) => ({
      name,
      boxes,
      slides: [...slides],
      exact: Object.hasOwn(METRIC_COMPATIBLE, name.toLowerCase()),
    }))
    .sort((a, b) => b.boxes - a.boxes || a.name.localeCompare(b.name));
};
