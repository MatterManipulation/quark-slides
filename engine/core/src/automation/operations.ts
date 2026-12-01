// The operation vocabulary, after DOCX Editor's `packages/core/src/automation/operations.ts`. DOCX
// Editor commit adf0e178.
//
// Each operation is plain data. A query answers from the working package; a command lowers to
// store ops through the edits in `commands/`. Lengths are in points and angles in degrees, as
// the object model shows them; the host converts to EMU (12 700 per point) at this boundary.

import type {
  ChartType,
  FindOptions,
  LineEndType,
  ShapeFormatPatch,
  TransitionKind,
} from '../contracts/neutral.ts';
import type { TransitionDirection } from './commands/transition-commands.ts';
import type { AutomationChartData } from './operations-chart.ts';
import type { AutomationRef } from './protocol.ts';

/** How a collection item is found: by position, or by the id the object model shows. */
export type AutomationItemKey = { readonly index: number } | { readonly id: string };

/** A box in points. Each field is optional on writes. */
export interface AutomationBox {
  readonly left?: number;
  readonly top?: number;
  readonly width?: number;
  readonly height?: number;
}

/**
 * A stretch of a shape's text: a UTF-16 start and length. Absent means the whole text. Offsets
 * count the text as `setText` took it and `readText` answers it: each paragraph break is one
 * unit (`\n`, `\r`, or `\r\n` as written; `\r` as read), an empty paragraph included; a line
 * break (`\v`) and a tab are one unit; a field counts its displayed text.
 */
export interface AutomationTextSpan {
  readonly start: number;
  readonly length: number;
}

/**
 * A table cell whose text body a text operation addresses instead of the shape's own: the
 * cell at this grid position, or the anchor of the merged block that covers it.
 */
export interface AutomationCellAddress {
  readonly row: number;
  readonly column: number;
}

/**
 * A cell or cell range of a table: one cell `{row, column}`, a row `{row, rowCount?}`, a column
 * `{column, columnCount?}`, a block `{row, column, rowCount, columnCount}`, or `{all: true}`.
 */
export interface AutomationCellRange {
  readonly row?: number;
  readonly column?: number;
  readonly rowCount?: number;
  readonly columnCount?: number;
  readonly all?: boolean;
}

/** What a new shape is. */
export type AutomationNewShape =
  /** A preset geometry (`ST_ShapeType`, ECMA-376 Part 1, 20.1.10.56). */
  | { readonly kind: 'geometric'; readonly geometry: string }
  /** A connector: `straight`, `elbow`, or `curve`. */
  | { readonly kind: 'line'; readonly connector: 'straight' | 'elbow' | 'curve' }
  | { readonly kind: 'textBox'; readonly text: string }
  | {
      readonly kind: 'table';
      readonly rows: number;
      readonly columns: number;
      /** Row-major cell text. */
      readonly values?: readonly (readonly string[])[];
    }
  /**
   * A picture (`p:pic`, `CT_Picture`, ECMA-376 Part 1, §19.3.1.37) over a new Image part
   * (§15.2.14): the Base64 bytes of a PNG, JPEG, or GIF image of at most 50 MiB.
   */
  | { readonly kind: 'picture'; readonly base64: string }
  /**
   * A chart frame (`p:graphicFrame`, `CT_GraphicalObjectFrame`, ECMA-376 Part 1, §19.3.1.21)
   * with a new chart part (`c:chartSpace`, `CT_ChartSpace`, §21.2.2.29) of `chartType` over
   * `data`, and an embedded workbook that holds the same table (`c:externalData`,
   * `CT_ExternalData`, §21.2.2.63).
   */
  | { readonly kind: 'chart'; readonly chartType: ChartType; readonly data: AutomationChartData };

/** Shape properties a write sets. */
export interface AutomationShapeWrite extends AutomationBox {
  readonly name?: string;
  readonly rotation?: number;
  readonly visible?: boolean;
  readonly altTextTitle?: string;
  readonly altTextDescription?: string;
  readonly isDecorative?: boolean;
}

/** A fill write. Colors are `#RRGGBB` or a preset color name; transparency is 0 to 1. */
export type AutomationFillWrite =
  | { readonly kind: 'solid'; readonly color: string; readonly transparency?: number }
  | { readonly kind: 'clear' }
  /** Change the transparency of the current solid fill. */
  | { readonly kind: 'transparency'; readonly transparency: number }
  /** A picture fill (`a:blipFill`) from PNG, JPEG, or GIF bytes in base64, stretched. */
  | { readonly kind: 'image'; readonly base64: string };

/**
 * A background write (`p:cSld/p:bg`, ECMA-376 Part 1, 19.3.1.1). A fill write gives the part an
 * own `p:bgPr`; a field it leaves out keeps the current value, or takes the default.
 */
export type AutomationBackgroundWrite =
  /** Remove the own `p:bg`: show the background of the layout or master. */
  | { readonly kind: 'follow' }
  /** Copy the background the part shows into an own `p:bg`. */
  | { readonly kind: 'own' }
  /** `showMasterSp`: hide or show the shapes of the level above. */
  | { readonly kind: 'graphicsHidden'; readonly hidden: boolean }
  | { readonly kind: 'solid'; readonly color?: string; readonly transparency?: number }
  /** The gradient shading: `linear`, or an `a:path` of `circle`, `rect`, or `shape`. */
  | { readonly kind: 'gradient'; readonly gradientType?: 'linear' | 'circle' | 'rect' | 'shape' }
  | {
      readonly kind: 'pattern';
      /** `ST_PresetPatternVal`. */
      readonly pattern?: string;
      readonly foregroundColor?: string;
      readonly backgroundColor?: string;
    }
  /** A stretched picture from PNG, JPEG, or GIF bytes in base64, or the current picture. */
  | { readonly kind: 'picture'; readonly base64?: string; readonly transparency?: number };

/** Outline properties a write sets. */
export interface AutomationLineWrite {
  /** Start/end arrowhead type. Other endpoint properties remain unchanged. */
  readonly head?: LineEndType;
  readonly tail?: LineEndType;
  readonly visible?: boolean;
  readonly color?: string;
  /** Points. */
  readonly weight?: number;
  /** `ST_PresetLineDashVal`. */
  readonly dashStyle?: string;
  /** `ST_CompoundLine`. */
  readonly style?: string;
  readonly transparency?: number;
}

/** Text frame properties a write sets. Margins in points. */
export interface AutomationTextFrameWrite {
  readonly autoSize?: 'none' | 'normal' | 'shape';
  readonly leftMargin?: number;
  readonly rightMargin?: number;
  readonly topMargin?: number;
  readonly bottomMargin?: number;
  /** `t`, `ctr`, `b`, or with a centered column `tCentered`, `ctrCentered`, `bCentered`. */
  readonly verticalAlignment?: string;
  readonly wordWrap?: boolean;
}

/** Font properties a write sets. */
export interface AutomationFontWrite {
  readonly name?: string;
  /** Points. */
  readonly size?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  /** `ST_TextUnderlineType`. */
  readonly underline?: string;
  readonly color?: string;
  readonly strikethrough?: boolean;
  readonly doubleStrikethrough?: boolean;
  readonly allCaps?: boolean;
  readonly smallCaps?: boolean;
  readonly superscript?: boolean;
  readonly subscript?: boolean;
  /**
   * The run highlight (`a:highlight`, CT_Color, ECMA-376 Part 1, 21.1.2.3.4): `#RRGGBB` or a
   * preset color name sets it, null removes it.
   */
  readonly highlightColor?: string | null;
}

/** Paragraph properties a write sets. */
export interface AutomationParagraphWrite {
  /** `ST_TextAlignType`. */
  readonly alignment?: string;
  readonly bulletVisible?: boolean;
  /** `autonum` with a scheme, or `char`. */
  readonly bulletType?: 'none' | 'char' | 'autonum';
  readonly bulletStyle?: string;
  /** 1-based list level, 1 to 9. */
  readonly indentLevel?: number;
  /**
   * Line spacing (`a:lnSpc`, CT_TextSpacing, ECMA-376 Part 1, 21.1.2.2.5) in the unit of the
   * rule: under `multiple` (`a:spcPct`) the multiple of single spacing, 0.01 to 9.99 (1 is
   * single, 0.9 is 90 %, 1.5 is one and a half lines); under `exactly` (`a:spcPts`) points,
   * 0.01 to 1584. Without `lineSpacingRule`, each paragraph keeps its own rule and takes the
   * value in that rule's unit.
   */
  readonly lineSpacing?: number;
  /**
   * The line spacing kind: `multiple` (`a:spcPct`) or `exactly` (`a:spcPts`). Applied before
   * `lineSpacing` when both are given, and `lineSpacing` is then in its unit. Alone, it converts
   * each paragraph's spacing at 12 points a line, so `exactly` on a 1.5-line paragraph gives 18
   * points.
   */
  readonly lineSpacingRule?: 'multiple' | 'exactly';
  /** Space before in points (`a:spcBef/a:spcPts`, ECMA-376 Part 1, 21.1.2.2.10), 0 to 1584. */
  readonly spaceBefore?: number;
  /** Space after in points (`a:spcAft/a:spcPts`, ECMA-376 Part 1, 21.1.2.2.9), 0 to 1584. */
  readonly spaceAfter?: number;
  /** Space before in lines (`a:spcBef/a:spcPct`), 0 to 132. Not with `spaceBefore`. */
  readonly lineUnitBefore?: number;
  /** Space after in lines (`a:spcAft/a:spcPct`), 0 to 132. Not with `spaceAfter`. */
  readonly lineUnitAfter?: number;
  /** The left margin in points (`a:pPr/@marL`, ST_TextMargin), 0 to 4032. */
  readonly leftIndent?: number;
  /** The first line indent in points (`a:pPr/@indent`, ST_TextIndent), -4032 to 4032. */
  readonly firstLineIndent?: number;
}

/** Document properties a write sets. */
export interface AutomationPropertiesWrite {
  readonly title?: string;
  readonly subject?: string;
  readonly author?: string;
  readonly keywords?: string;
  readonly comments?: string;
  readonly category?: string;
  readonly revisionNumber?: number;
  readonly company?: string;
  readonly manager?: string;
}

/** A custom property value a write sets. A Date is an ISO 8601 text. */
export type AutomationCustomPropertyWrite =
  | { readonly type: 'String'; readonly value: string }
  | { readonly type: 'Number'; readonly value: number }
  | { readonly type: 'Boolean'; readonly value: boolean }
  | { readonly type: 'Date'; readonly value: string };

/** Options of a slide import (Office.js `InsertSlideOptions`). */
export interface AutomationInsertSlidesOptions {
  /** Keep the source layouts, masters, and themes (default), or use this presentation's. */
  readonly formatting?: 'keepSource' | 'useDestinationTheme';
  /** The source slides, by slide id, in the order they go in. Absent: every slide. */
  readonly sourceSlideIds?: readonly string[];
  /** The slide the new slides follow, by id. Absent: they go first. */
  readonly targetSlideId?: string;
}

/** A border target of a cell or cell range: an edge, a group of edges, or a diagonal. */
export type AutomationCellBorderSide =
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'all'
  | 'outside'
  | 'inside'
  | 'insideHorizontal'
  | 'insideVertical'
  | 'diagonalDown'
  | 'diagonalUp';

/** Table-level styling applied in one step: header, body, banded rows, and rules. */
export interface AutomationTableLookWrite {
  /** Header row (row 0) fill colour (`#RRGGBB`), or null for clear. */
  readonly headerFill?: string | null;
  /** Header row (row 0) text colour (`#RRGGBB`). */
  readonly headerColor?: string;
  /** Bold on row 0 text. */
  readonly headerBold?: boolean;
  /** Body rows fill colour (`#RRGGBB`), or null for clear. Applies to row 0 too when headerFill is absent. */
  readonly bodyFill?: string | null;
  /** Body rows text colour (`#RRGGBB`). Applies to row 0 too when headerColor is absent. */
  readonly bodyColor?: string;
  /** Alternating body rows (rows 2, 4, …) fill colour (`#RRGGBB`), or null for clear. */
  readonly bandedFill?: string | null;
  /** Alternating body rows (rows 2, 4, …) text colour (`#RRGGBB`). */
  readonly bandedColor?: string;
  /** Table grid rules: `none` (no lines), `horizontal` (row dividers only), or `all` (full grid). */
  readonly rules?: 'none' | 'horizontal' | 'all';
  /** Rule colour (`#RRGGBB`); defaults to `#CCCCCC`. */
  readonly ruleColor?: string;
  /** Rule width in points; defaults to `0.75`. */
  readonly ruleWidth?: number;
}

/** Cell margins a write sets, in points. Null removes one, back to its default. */
export interface AutomationCellMarginsWrite {
  readonly left?: number | null;
  readonly right?: number | null;
  readonly top?: number | null;
  readonly bottom?: number | null;
}

/** Table style options (`a:tblPr` flags, ECMA-376 Part 1, 21.1.3.15) and the style a write sets. */
export interface AutomationTableStyleWrite {
  readonly firstRow?: boolean;
  readonly lastRow?: boolean;
  readonly firstColumn?: boolean;
  readonly lastColumn?: boolean;
  readonly bandedRows?: boolean;
  readonly bandedColumns?: boolean;
  /**
   * The style by its `styleName`: one the presentation defines in `ppt/tableStyles.xml`, or the
   * built-in default. Null removes the style choice.
   */
  readonly styleName?: string | null;
}

/**
 * What a caller read of a comment, for a write to it. The host refuses the write when the
 * comment at the id has another author or date, so a write never reaches another comment.
 */
export interface AutomationCommentExpect {
  readonly author: string;
  readonly date?: string;
  readonly text: string;
}

/**
 * What a comment write may reach. `thread`: `comment` names a thread of the slide. `replyOf`:
 * it names a reply of that thread. A key outside the scope is `item-not-found`. Absent: any
 * comment of the slide.
 */
export type AutomationCommentScope = 'thread' | { readonly replyOf: string };

/** `ShapeZOrder` moves. */
export type AutomationZOrder = 'bringForward' | 'bringToFront' | 'sendBackward' | 'sendToBack';

/**
 * The slide transition settings a write sets (`p:transition`, `CT_SlideTransition`, ECMA-376
 * Part 1, §19.3.1.50). Absent fields keep their values.
 */
export interface AutomationTransitionWrite {
  /**
   * The effect element to write. On a transition with an effect, `none` removes the effect, the
   * sound, and the extensions, and keeps the advance settings. A slide with only a sound keeps it.
   */
  readonly kind?: TransitionKind | 'none';
  /** 10 to 59,000 ms: `p14:dur`, and the nearest `spd` (`ST_TransitionSpeed`, §19.7.54). */
  readonly durationMs?: number;
  /** `advClick`. */
  readonly advanceOnClick?: boolean;
  /** `advTm`: 0 to 3,600,000 ms, or null to remove it. */
  readonly advanceAfterMs?: number | null;
  /** The side of `push` and `wipe`, or the orientation and direction of `split`. */
  readonly direction?: TransitionDirection;
  /** `thruBlk` of `fade` and `cut` (`CT_OptionalBlackTransition`). */
  readonly throughBlack?: boolean;
  /** `true` alone removes the whole `p:transition`, with its sound and extensions. */
  readonly remove?: true;
}

/**
 * The slide number, footer, and date that a `setHeaderFooter` write shows or hides, through the
 * `sldNum`, `ftr`, and `dt` placeholders (`p:ph`, `ST_PlaceholderType`, ECMA-376 Part 1,
 * 19.3.1.36 and 19.7.10). A field the write leaves out stays as it is.
 */
export interface AutomationHeaderFooterWrite {
  /** Show or hide the slide number: a `sldNum` placeholder with a `slidenum` field. */
  readonly slideNumberVisible?: boolean;
  /** False hides the footer. True without `footerText` keeps or spreads the deck's footer. */
  readonly footerVisible?: boolean;
  /** One line of 1 to 1024 characters. Shows the footer. Only '' with `footerVisible: false`. */
  readonly footerText?: string;
  /** False hides the date. True without other date fields keeps or spreads the deck's date. */
  readonly dateVisible?: boolean;
  /**
   * One line of 1 to 1024 characters. Shows the date: fixed text, or a `datetime1` field that
   * holds it with `dateFixed: false`. Only '' with `dateVisible: false`.
   */
  readonly dateText?: string;
  /**
   * True turns date fields into fixed text; false turns fixed text into today's date field.
   * Ignored with `dateVisible: false`.
   */
  readonly dateFixed?: boolean;
  /** Slides on a `title` layout (`ST_SlideLayoutType`, 19.7.15) hide what the others show. */
  readonly hideOnTitleSlides?: boolean;
}

/** Every operation a host understands. */
export type AutomationOperation =
  // Presentation
  | { readonly op: 'getPresentation' }
  | { readonly op: 'readPresentation' }
  | { readonly op: 'setPageSetup'; readonly slideWidth?: number; readonly slideHeight?: number }
  | { readonly op: 'getProperties' }
  | { readonly op: 'setProperties'; readonly properties: AutomationPropertiesWrite }
  // Custom properties: `owner` is the presentation.
  | { readonly op: 'readCustomProperties'; readonly owner: AutomationRef }
  | {
      readonly op: 'setCustomProperty';
      readonly owner: AutomationRef;
      readonly key: string;
      readonly value: AutomationCustomPropertyWrite;
    }
  | { readonly op: 'deleteCustomProperty'; readonly owner: AutomationRef; readonly key: string }
  | { readonly op: 'deleteCustomProperties'; readonly owner: AutomationRef }
  // Custom XML parts of a presentation, slide, layout, master, or shape. `id` is the item id.
  | {
      readonly op: 'listCustomXmlParts';
      readonly owner: AutomationRef;
      /** Only the parts whose root has this namespace URI. */
      readonly namespaceUri?: string;
    }
  | { readonly op: 'readCustomXml'; readonly owner: AutomationRef; readonly id: string }
  | {
      readonly op: 'addCustomXmlPart';
      readonly owner: AutomationRef;
      readonly xml: string;
      /** The item id of the new part, a GUID. The host draws one when it is absent. */
      readonly id?: string;
    }
  | {
      readonly op: 'setCustomXml';
      readonly owner: AutomationRef;
      readonly id: string;
      readonly xml: string;
    }
  | { readonly op: 'deleteCustomXmlPart'; readonly owner: AutomationRef; readonly id: string }
  // Slides
  | { readonly op: 'listSlides' }
  | { readonly op: 'getSlide'; readonly key: AutomationItemKey; readonly orNull?: boolean }
  | { readonly op: 'readSlide'; readonly slide: AutomationRef }
  | {
      readonly op: 'addSlide';
      /** Zero-based position; the end when absent. */
      readonly index?: number;
      readonly layout?: AutomationRef;
      readonly master?: AutomationRef;
      /** A layout by `p:sldLayoutId/@id`, as `AddSlideOptions.layoutId` names it. */
      readonly layoutId?: string;
      /** A master by `p:sldMasterId/@id`, as `AddSlideOptions.slideMasterId` names it. */
      readonly masterId?: string;
    }
  | { readonly op: 'getSlideLayout'; readonly slide: AutomationRef }
  | { readonly op: 'getSlideMaster'; readonly owner: AutomationRef }
  | { readonly op: 'deleteSlide'; readonly slide: AutomationRef }
  | {
      /**
       * Copy a slide, with its notes and the parts it owns, directly after it (`p:sldIdLst`,
       * ECMA-376 Part 1, 19.2.1.34). Answers the handle of the copy.
       */
      readonly op: 'duplicateSlide';
      readonly slide: AutomationRef;
    }
  | { readonly op: 'moveSlide'; readonly slide: AutomationRef; readonly index: number }
  | {
      /** Hide or show a slide: `p:sld/@show` (ECMA-376 Part 1, §19.3.1.38). */
      readonly op: 'setSlideHidden';
      readonly slide: AutomationRef;
      readonly hidden: boolean;
    }
  | {
      readonly op: 'applyLayout';
      readonly slide: AutomationRef;
      readonly layout?: AutomationRef;
      readonly layoutId?: string;
    }
  | {
      /**
       * Sets a slide's real title placeholder (for outline, navigator and screen readers): uses an
       * existing title placeholder, adds one from the layout or master (at the front on Blank), or
       * promotes an existing `shape` on the slide. Answers the title shape's handle.
       */
      readonly op: 'setTitle';
      readonly slide: AutomationRef;
      readonly text?: string;
      readonly shape?: AutomationRef;
      readonly box?: AutomationBox;
      readonly font?: AutomationFontWrite;
      readonly paragraph?: AutomationParagraphWrite;
      readonly textFrame?: AutomationTextFrameWrite;
    }
  | { readonly op: 'exportSlides'; readonly slides: readonly AutomationRef[] }
  | {
      /**
       * Check a picture of a slide, or of a shape on a slide, and answer its handle for
       * {@link AutomationHost.renderImage}. Needs the `images` capability.
       */
      readonly op: 'prepareImage';
      readonly target: AutomationRef;
      readonly width?: number;
      readonly height?: number;
    }
  | {
      /** Import the slides of another `.pptx`, given as base64. */
      readonly op: 'insertSlides';
      readonly base64: string;
      readonly options?: AutomationInsertSlidesOptions;
    }
  | { readonly op: 'listHyperlinks'; readonly slide: AutomationRef }
  | {
      /**
       * Replace every match of `query` in the slide shapes, table cells, and speaker notes.
       * Answers the number of replaced matches. A match stays in one paragraph and never covers
       * a field.
       */
      readonly op: 'replaceText';
      readonly query: string;
      readonly replacement: string;
      readonly options?: FindOptions;
      /** Only this slide: its shapes, its table cells, and its speaker notes. */
      readonly slide?: AutomationRef;
      /** Only this shape's text: a table's cells, a group's shapes. */
      readonly shape?: AutomationRef;
    }
  // Bindings: the host's named links to shapes, kept in memory, never in the package. The owner
  // is the presentation.
  | { readonly op: 'listBindings'; readonly owner: AutomationRef }
  | {
      /** Bind a shape under `id`; a binding with that id moves to the shape. */
      readonly op: 'addBinding';
      readonly owner: AutomationRef;
      readonly shape: AutomationRef;
      readonly id: string;
    }
  | {
      /** Bind the one selected shape under `id`. Needs the `selection` capability. */
      readonly op: 'addBindingFromSelection';
      readonly owner: AutomationRef;
      readonly id: string;
    }
  | { readonly op: 'deleteBinding'; readonly owner: AutomationRef; readonly id: string }
  | {
      /** The handle of the shape a binding names; `item-not-found` when the shape is gone. */
      readonly op: 'getBindingShape';
      readonly owner: AutomationRef;
      readonly id: string;
    }
  // Masters and layouts
  | { readonly op: 'listMasters' }
  | { readonly op: 'getMaster'; readonly key: AutomationItemKey; readonly orNull?: boolean }
  | { readonly op: 'readMaster'; readonly master: AutomationRef }
  | { readonly op: 'listLayouts'; readonly master: AutomationRef }
  | {
      readonly op: 'getLayout';
      readonly master: AutomationRef;
      readonly key: AutomationItemKey;
      readonly orNull?: boolean;
    }
  | { readonly op: 'readLayout'; readonly layout: AutomationRef }
  // Shapes. A container is a slide, a layout, a master, or a group shape.
  | {
      readonly op: 'listShapes';
      readonly container: AutomationRef;
      /** A container shape that is not a group answers null instead of refusing. */
      readonly orNull?: boolean;
    }
  | {
      readonly op: 'getShape';
      readonly container: AutomationRef;
      readonly key: AutomationItemKey;
      readonly orNull?: boolean;
    }
  | {
      readonly op: 'readShape';
      readonly shape: AutomationRef;
      /** Read the shape as a group: a shape that is not a group refuses (`not-group`). */
      readonly group?: boolean;
      /** With `group`, a shape that is not a group answers null instead of refusing. */
      readonly orNull?: boolean;
    }
  | {
      readonly op: 'addShape';
      readonly container: AutomationRef;
      readonly shape: AutomationNewShape;
      readonly box?: AutomationBox;
      readonly fill?: AutomationFillWrite;
      readonly line?: AutomationLineWrite;
      readonly textFrame?: AutomationTextFrameWrite;
      readonly font?: AutomationFontWrite;
      readonly paragraph?: AutomationParagraphWrite;
    }
  | { readonly op: 'deleteShape'; readonly shape: AutomationRef }
  | { readonly op: 'setShape'; readonly shape: AutomationRef; readonly props: AutomationShapeWrite }
  | {
      /**
       * New image bytes (PNG, JPEG, or GIF, in base64) in a picture, as Change Picture does: it
       * keeps its id, name, alt text, and place in the z-order. An image with the frame's
       * aspect keeps the frame; another fits inside it, centered. The crop is removed.
       */
      readonly op: 'replacePicture';
      readonly shape: AutomationRef;
      readonly base64: string;
    }
  | { readonly op: 'setZOrder'; readonly shape: AutomationRef; readonly position: AutomationZOrder }
  | { readonly op: 'group'; readonly shapes: readonly AutomationRef[] }
  | { readonly op: 'ungroup'; readonly group: AutomationRef }
  | { readonly op: 'getParentGroup'; readonly shape: AutomationRef; readonly orNull?: boolean }
  | {
      readonly op: 'setShapeHyperlink';
      readonly shape: AutomationRef;
      readonly address: string | null;
      readonly screenTip?: string;
    }
  | {
      readonly op: 'parentOf';
      readonly shape: AutomationRef;
      readonly kind: 'slide' | 'slideLayout' | 'slideMaster';
      readonly orNull?: boolean;
    }
  // Fill and line
  | { readonly op: 'readShapeFormat'; readonly shape: AutomationRef }
  | {
      readonly op: 'patchShapeFormat';
      readonly shape: AutomationRef;
      readonly patch: ShapeFormatPatch;
    }
  | {
      readonly op: 'readFill';
      readonly shape: AutomationRef;
      /** A table cell's fill (`a:tcPr`) instead of the shape's. */
      readonly cell?: AutomationCellAddress;
    }
  | {
      readonly op: 'setFill';
      readonly shape: AutomationRef;
      readonly fill: AutomationFillWrite;
      readonly cell?: AutomationCellRange;
    }
  // Backgrounds and theme colors. The owner is a slide, a layout, or a master.
  | { readonly op: 'readBackground'; readonly owner: AutomationRef }
  | {
      readonly op: 'setBackground';
      readonly owner: AutomationRef;
      readonly background: AutomationBackgroundWrite;
    }
  /** A color of the theme's `a:clrScheme`: `dk1`, `lt1`, … `accent6`, `hlink`, `folHlink`. */
  | { readonly op: 'readThemeColor'; readonly owner: AutomationRef; readonly slot: string }
  | {
      readonly op: 'setThemeColor';
      readonly owner: AutomationRef;
      readonly slot: string;
      readonly color: string;
    }
  | {
      /**
       * Every `a:srgbClr` of `from` (`#RRGGBB`, any case) becomes `to`: in every slide, layout,
       * and master part, and in the theme color slots of the masters' themes. Answers the
       * number of colors changed. Pictures keep their pixels.
       */
      readonly op: 'replaceColor';
      readonly from: string;
      readonly to: string;
      /** Only this slide's own part: no layout, master, or theme. */
      readonly slide?: AutomationRef;
    }
  | {
      /**
       * Every font element (`a:latin`, `a:ea`, `a:cs`, `a:sym`, `a:buFont`) naming `from` (any
       * case) names `to`: in every slide, layout, and master part, the presentation's default
       * text style, and the font schemes of the masters' themes. Answers the number changed.
       */
      readonly op: 'replaceFont';
      readonly from: string;
      readonly to: string;
      /** Only this slide's own part: no layout, master, or theme. */
      readonly slide?: AutomationRef;
    }
  | { readonly op: 'readLine'; readonly shape: AutomationRef }
  | { readonly op: 'setLine'; readonly shape: AutomationRef; readonly line: AutomationLineWrite }
  // Text
  | {
      readonly op: 'readTextFrame';
      readonly shape: AutomationRef;
      /** Answer null, not a refusal, when the shape cannot hold text (a picture, a group). */
      readonly orNull?: boolean;
    }
  // Whether the text fits its text area, from the layout that the shape's picture draws.
  | { readonly op: 'readTextFit'; readonly shape: AutomationRef }
  | {
      readonly op: 'setTextFrame';
      readonly shape: AutomationRef;
      readonly props: AutomationTextFrameWrite;
    }
  | {
      readonly op: 'readText';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
      readonly cell?: AutomationCellAddress;
      /** Answer null, not a refusal, when the shape cannot hold text (a picture, a group). */
      readonly orNull?: boolean;
    }
  | {
      readonly op: 'setText';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
      readonly text: string;
      readonly cell?: AutomationCellAddress;
    }
  | {
      readonly op: 'readFont';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
      readonly cell?: AutomationCellAddress;
      /** Answer null, not a refusal, when the shape cannot hold text (a picture, a group). */
      readonly orNull?: boolean;
    }
  | {
      /** The runs of a text body, each with its own format: `TableCell.textRuns`. */
      readonly op: 'readTextRuns';
      readonly shape: AutomationRef;
      readonly cell?: AutomationCellAddress;
    }
  | {
      readonly op: 'setFont';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
      readonly font: AutomationFontWrite;
      readonly cell?: AutomationCellRange;
    }
  | {
      readonly op: 'readParagraph';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
      readonly cell?: AutomationCellAddress;
      /** Answer null, not a refusal, when the shape cannot hold text (a picture, a group). */
      readonly orNull?: boolean;
    }
  | {
      readonly op: 'setParagraph';
      readonly shape: AutomationRef;
      /**
       * The paragraphs the span touches, or all without one. A paragraph's break belongs to it,
       * so a span that ends just after a break leaves the next paragraph; a caret (length 0) is
       * its paragraph.
       */
      readonly span?: AutomationTextSpan;
      readonly paragraph: AutomationParagraphWrite;
      readonly cell?: AutomationCellRange;
    }
  | {
      readonly op: 'setHyperlink';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
      /** Null removes the link. */
      readonly address: string | null;
      readonly screenTip?: string;
    }
  | {
      /**
       * The text links of a shape's text that overlap a span, or of all its text without one.
       * An empty span answers the link that holds the point.
       */
      readonly op: 'listTextHyperlinks';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
    }
  // Tags. The owner is the presentation, a slide, or a shape.
  | { readonly op: 'readTags'; readonly owner: AutomationRef }
  | {
      readonly op: 'setTag';
      readonly owner: AutomationRef;
      readonly key: string;
      readonly value: string;
    }
  | { readonly op: 'deleteTag'; readonly owner: AutomationRef; readonly key: string }
  // Tables
  | { readonly op: 'readTable'; readonly shape: AutomationRef }
  | {
      readonly op: 'readTableCell';
      readonly shape: AutomationRef;
      readonly row: number;
      readonly column: number;
    }
  | {
      readonly op: 'setTableCell';
      readonly shape: AutomationRef;
      readonly row: number;
      readonly column: number;
      readonly text: string;
    }
  | {
      readonly op: 'insertTableRows';
      readonly shape: AutomationRef;
      /** The row the new rows go before; the end when absent. */
      readonly index?: number;
      readonly count: number;
    }
  | {
      readonly op: 'insertTableColumns';
      readonly shape: AutomationRef;
      readonly index?: number;
      readonly count: number;
    }
  | {
      readonly op: 'deleteTableRows';
      readonly shape: AutomationRef;
      readonly index: number;
      readonly count: number;
    }
  | {
      readonly op: 'deleteTableColumns';
      readonly shape: AutomationRef;
      readonly index: number;
      readonly count: number;
    }
  | {
      readonly op: 'mergeTableCells';
      readonly shape: AutomationRef;
      readonly row: number;
      readonly column: number;
      readonly rowCount: number;
      readonly columnCount: number;
    }
  | {
      /** `a:tcPr/@anchor` and `@anchorCtr` of a cell or cell range (ECMA-376 Part 1, 21.1.3.17). */
      readonly op: 'setTableCellAnchor';
      readonly shape: AutomationRef;
      readonly row?: number;
      readonly column?: number;
      readonly cell?: AutomationCellRange;
      /** `ST_TextAnchoringType`: `t`, `ctr`, or `b`. */
      readonly anchor: string;
      readonly anchorCenter?: boolean;
    }
  | {
      /** Split the cell's block into a grid of `rowCount` by `columnCount` cells. */
      readonly op: 'splitTableCell';
      readonly shape: AutomationRef;
      readonly row: number;
      readonly column: number;
      readonly rowCount: number;
      readonly columnCount: number;
    }
  | {
      /** Make the cell's block span `rowCount` rows and `columnCount` columns from its anchor. */
      readonly op: 'resizeTableCell';
      readonly shape: AutomationRef;
      readonly row: number;
      readonly column: number;
      readonly rowCount: number;
      readonly columnCount: number;
    }
  | {
      /** Remove the text, the direct format, or both, of every cell. */
      readonly op: 'clearTable';
      readonly shape: AutomationRef;
      readonly text: boolean;
      readonly format: boolean;
    }
  | {
      /** The borders and margins of the cell's block. */
      readonly op: 'readTableCellFormat';
      readonly shape: AutomationRef;
      readonly cell: AutomationCellAddress;
    }
  | {
      /**
       * Borders of a cell or cell range. An outside edge is also written on neighboring cells
       * across it so they share one edge; answers which edge(s) were touched.
       */
      readonly op: 'setTableCellBorder';
      readonly shape: AutomationRef;
      readonly cell: AutomationCellRange;
      readonly side: AutomationCellBorderSide;
      readonly line: AutomationLineWrite;
    }
  | {
      readonly op: 'setTableCellMargins';
      readonly shape: AutomationRef;
      readonly cell: AutomationCellRange;
      readonly margins: AutomationCellMarginsWrite;
    }
  | {
      readonly op: 'setTableStyle';
      readonly shape: AutomationRef;
      readonly style: AutomationTableStyleWrite;
    }
  | {
      /** Styles a whole table in one step: header, body, banded-row fills & colours, and rules. */
      readonly op: 'styleTable';
      readonly shape: AutomationRef;
      readonly style: AutomationTableLookWrite;
    }
  // Preset geometry adjust values. The shape is a shape, a picture, or a connector.
  | { readonly op: 'readAdjustments'; readonly shape: AutomationRef }
  | {
      /** One adjust value by its zero-based position, in the units `readAdjustments` gives. */
      readonly op: 'setAdjustment';
      readonly shape: AutomationRef;
      readonly index: number;
      readonly value: number;
    }
  | {
      readonly op: 'setTableSize';
      readonly shape: AutomationRef;
      /** A row height or a column width, in points. */
      readonly target: 'row' | 'column';
      readonly index: number;
      readonly size: number;
    }
  // Comments of a slide: both formats (`plan-comments.ts`). `comment` is an id key that
  // `readComments` answered.
  | { readonly op: 'readComments'; readonly slide: AutomationRef }
  | {
      /**
       * Add a thread in the format the deck uses: threaded, unless the deck has only legacy
       * comments (`p:cmLst`, ECMA-376 Part 1, 19.4.4). Answers the new comment's id key.
       */
      readonly op: 'addComment';
      readonly slide: AutomationRef;
      readonly text: string;
      /** A shape on the top level of the slide that the thread points at. */
      readonly shape?: AutomationRef;
      /** With `shape`: the stretch of its text the thread points at (threaded format only). */
      readonly span?: AutomationTextSpan;
      /** The author's name. Absent: the host's author. */
      readonly author?: string;
      readonly initials?: string;
    }
  | {
      /** Reply to the thread of `comment`. Answers the reply's id key. */
      readonly op: 'replyToComment';
      readonly slide: AutomationRef;
      readonly comment: string;
      readonly text: string;
      readonly author?: string;
      readonly initials?: string;
      readonly expect?: AutomationCommentExpect;
      readonly scope?: AutomationCommentScope;
    }
  | {
      readonly op: 'setCommentText';
      readonly slide: AutomationRef;
      readonly comment: string;
      readonly text: string;
      readonly expect?: AutomationCommentExpect;
      readonly scope?: AutomationCommentScope;
    }
  | {
      /** Resolve or reopen a thread. The legacy format has no state and refuses. */
      readonly op: 'setCommentResolved';
      readonly slide: AutomationRef;
      readonly comment: string;
      readonly resolved: boolean;
      readonly expect?: AutomationCommentExpect;
      readonly scope?: AutomationCommentScope;
    }
  | {
      /** Delete a reply, or a thread with its replies. */
      readonly op: 'deleteComment';
      readonly slide: AutomationRef;
      readonly comment: string;
      readonly expect?: AutomationCommentExpect;
      readonly scope?: AutomationCommentScope;
    }
  // Charts: the chart part (`c:chartSpace`, ECMA-376 Part 1, §21.2.2.29) of a chart frame.
  | {
      /** The type, title, categories, series, and workbook of a chart frame. */
      readonly op: 'readChart';
      readonly shape: AutomationRef;
      /** Answer null, not a refusal, for a shape that is not a chart frame. */
      readonly orNull?: boolean;
    }
  | {
      /**
       * Replace the categories and series of a chart frame, by position: the caches (`c:cat`,
       * `c:val`), the cell references, and an embedded workbook change together.
       */
      readonly op: 'setChartData';
      readonly shape: AutomationRef;
      readonly data: AutomationChartData;
    }
  // Selection (browser host only)
  | { readonly op: 'readSelection' }
  | { readonly op: 'selectSlides'; readonly slides: readonly AutomationRef[] }
  | { readonly op: 'selectShapes'; readonly shapes: readonly AutomationRef[] }
  | {
      readonly op: 'selectText';
      readonly shape: AutomationRef;
      readonly span?: AutomationTextSpan;
    }
  // Speaker notes: the body placeholder of the slide's notes slide (`p:notes`, ECMA-376 Part 1,
  // 19.3.1.26). Paragraphs and line breaks read as `\n`.
  | { readonly op: 'readSlideNotes'; readonly slide: AutomationRef }
  | {
      /**
       * Set the notes text, one paragraph for each line. A slide with no notes slide gets one
       * from the notes master (Part 1, 13.3.5 and 13.3.4) when the text is not empty.
       */
      readonly op: 'setSlideNotes';
      readonly slide: AutomationRef;
      readonly text: string;
    }
  // Sections: the `p14:sectionLst` in the presentation's `p:extLst` (ECMA-376 Part 1, 19.2.1.12).
  | { readonly op: 'listSections' }
  | { readonly op: 'getSection'; readonly key: AutomationItemKey; readonly orNull?: boolean }
  | { readonly op: 'readSection'; readonly section: AutomationRef }
  | {
      /**
       * Add a section that starts at `slide` and runs to the end of the section that holds it.
       * In a presentation without sections, the slides before `slide` go into a first section
       * named "Default Section". Answers the handle of the new section.
       */
      readonly op: 'addSection';
      readonly name: string;
      readonly slide: AutomationRef;
    }
  | { readonly op: 'renameSection'; readonly section: AutomationRef; readonly name: string }
  | {
      /** Move a section with its slides to a zero-based position in the section list. */
      readonly op: 'moveSection';
      readonly section: AutomationRef;
      readonly index: number;
    }
  | {
      /**
       * Remove a section. Its slides join the section before it (after it, for the first
       * section), or are deleted with `deleteSlides`.
       */
      readonly op: 'deleteSection';
      readonly section: AutomationRef;
      readonly deleteSlides?: boolean;
    }
  | {
      /** Remove every section. The slides stay. */
      readonly op: 'deleteAllSections';
    }
  // The transition of a slide (`p:transition`, ECMA-376 Part 1, §19.3.1.50).
  | { readonly op: 'readTransition'; readonly slide: AutomationRef }
  | {
      readonly op: 'setTransition';
      readonly slide: AutomationRef;
      readonly transition: AutomationTransitionWrite;
    }
  // Slide number, footer, and date (the placeholders `sldNum`, `ftr`, and `dt`).
  | { readonly op: 'readHeaderFooter'; readonly slide: AutomationRef }
  | {
      readonly op: 'setHeaderFooter';
      /** The slides to change. Every slide when absent. */
      readonly slides?: readonly AutomationRef[];
      readonly settings: AutomationHeaderFooterWrite;
    };

/** The operations that write. Every other operation only reads. */
export const AUTOMATION_COMMANDS: ReadonlySet<AutomationOperation['op']> = new Set([
  'setPageSetup',
  'setProperties',
  'setCustomProperty',
  'deleteCustomProperty',
  'deleteCustomProperties',
  'addCustomXmlPart',
  'setCustomXml',
  'deleteCustomXmlPart',
  'addSlide',
  'deleteSlide',
  'duplicateSlide',
  'moveSlide',
  'setSlideHidden',
  'applyLayout',
  'setTitle',
  'insertSlides',
  'replaceText',
  'addBinding',
  'addBindingFromSelection',
  'deleteBinding',
  'addShape',
  'deleteShape',
  'setShape',
  'replacePicture',
  'setZOrder',
  'group',
  'ungroup',
  'setFill',
  'patchShapeFormat',
  'setLine',
  'setBackground',
  'setThemeColor',
  'replaceColor',
  'replaceFont',
  'setTextFrame',
  'setText',
  'setFont',
  'setParagraph',
  'setHyperlink',
  'setShapeHyperlink',
  'setTag',
  'deleteTag',
  'setTableCell',
  'insertTableRows',
  'insertTableColumns',
  'deleteTableRows',
  'deleteTableColumns',
  'mergeTableCells',
  'setTableCellAnchor',
  'splitTableCell',
  'resizeTableCell',
  'clearTable',
  'setTableSize',
  'setTableCellBorder',
  'setTableCellMargins',
  'setTableStyle',
  'styleTable',
  'setAdjustment',
  'setSlideNotes',
  'addSection',
  'renameSection',
  'moveSection',
  'deleteSection',
  'deleteAllSections',
  'setTransition',
  'setHeaderFooter',
  'addComment',
  'replyToComment',
  'setCommentText',
  'setCommentResolved',
  'deleteComment',
  'setChartData',
]);

/** The operations that need a reader's selection. */
export const AUTOMATION_SELECTION_OPERATIONS: ReadonlySet<AutomationOperation['op']> = new Set([
  'readSelection',
  'addBindingFromSelection',
  'selectSlides',
  'selectShapes',
  'selectText',
]);
