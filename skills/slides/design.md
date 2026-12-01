# Making a deck look designed

## Commit to a direction

Before slide 1, write the direction down in one line and hold every slide to it:

- **A style**: editorial or magazine, Swiss grid, field notebook, mission dossier, poster series, light or dark luxury. Pick from the subject: a deck about slime mould can be a naturalist's notebook; one about a launch, a poster series. Never "clean and minimal" alone.
- **A palette** of four to six colours: a ground, an ink, one accent used sparingly for the one thing per slide that matters, and one or two quiet supports. Write them as `#RRGGBB`; set them as the theme's colours too (`setThemeColor` on `accent1` and the rest), so placeholders and new things take them.
- **A type pairing**: one face for display, one for text; or one family in two weights.
- **A grid**: margins (40 to 60 pt on a 960 × 540 slide), columns, and where titles sit. Everything aligns to it.
- **A motif** that recurs: a rule, a tag, a numbered label, a band at one edge.

## Fonts

Use only these in a new deck. They are in both PowerPoint and Google Slides, and Slides measures and draws each with a face of exactly PowerPoint's widths, so text wraps in `look` as it will in PowerPoint:

| Font | Slides draws it with | Good for |
| --- | --- | --- |
| Calibri | Carlito | text, labels |
| Times New Roman | Liberation Serif | the serif: editorial titles, italic for names, formal text |
| Arial | Liberation Sans | Swiss and poster type, big numbers in bold |
| Courier New | Liberation Mono | data, codes, captions |

Liberation Mono keeps Courier New's widths but not its look: PowerPoint draws Courier New as a thin slab-serif typewriter face, about half as dark in regular and a sixth lighter in bold than `look` shows.

Each has regular, bold, italic and bold italic; there is no black or condensed weight, so make big numerals large rather than heavy. Every other font may wrap differently in PowerPoint, and Google Slides may swap it: Cambria, Segoe UI and the rest are drawn here with stand-ins of other widths (Caladea's digits and many letters are narrower than Cambria's), and Century Gothic is missing from many PowerPoints. A deck you are given may use them: `matter_slides_outline` with `full` lists its fonts and whether each is exact. For a deck that must survive PowerPoint, change each inexact one to a face of the list with one `replaceFont` step (a serif for a serif: Cambria to Times New Roman), then read the slides it names as flagged; else keep its fonts, and leave its boxes the room below.

### Text that survives PowerPoint

- PowerPoint can still set a line up to about 1 pt wider than `look` shows (its kerning), and a font outside the list, Cambria included, up to a tenth wider. `read` marks a thing `overflows`, and `look` says so, when its box has less room than that, with why: `height: 6 pt short` (make the box taller or the text shorter) or `width: a line within 1 pt of the edge` (PowerPoint may break that line at another word: widen the box).
- Space lines with multiples (`lineSpacing` 0.9 with rule multiple; single is 1.2 × the size): Google Slides draws exact points about 1.2 times too far apart.
- Single-line display text (a big number, a one-word label, a short title) gets `wordWrap: false` and a box wider than the text, so it can never break into two lines.
- PowerPoint keeps a growing box at the height it was saved with, so text that wraps into one more line there runs past the box onto what is below. Leave space below a block of body text.

## Slides

- **One idea a slide**, its title saying it. Number, statement and picture beat bullets; three bullets at most when a list is the point.
- **Hierarchy by scale**: the one thing large (a 120 pt number, a 44 pt statement), labels small (12 to 14 pt); body text 18 pt or more. Contrast in size, not in many colours.
- **Room**: space between groups larger than space within them. Not every slide is full.
- **Rhythm**: alternate dense and open slides; a section break gets its own slide.
- **Titles**: use `setTitle` to add or style a real title in one step on any slide (including Blank), or build on Title Only and style the title once on the layout (`getMaster`, `getLayout`, `getShape`, then `setFont` and `setShape`); every slide on it follows.
- **A motif repeated**: build it once on a slide and `duplicateSlide` it, or put it on the layout.

## Words and pictures

- Words are text boxes, so they stay editable, searchable and readable aloud. Text boxes default to `7.2 pt` left/right and `3.6 pt` top/bottom insets: zero them (`textFrame: { leftMargin: 0, rightMargin: 0, topMargin: 0, bottomMargin: 0 }` on `addShape` or `setTextFrame`) when aligning text flush to a grid or rule. For superscripts (especially in Courier New), use `setFont { superscript: true }` rather than Unicode superscript characters.
- Charts are pictures: draw them as PNGs at 2× their size on the slide, in the deck's palette and fonts, carrying axis numbers only (or none — put titles, subtitles and callouts in text boxes on the slide), and add each with alt text (`setShape {props: {altTextDescription}}`). After a palette change, draw them again and `replacePicture`.
- A texture or photo behind a slide is its background (`setBackground` with a picture), not a picture on top. Identical pictures are merged to one media part on save.
- A table is a table (`addShape` kind table with a box), starting plain with no grid. Style it in one step with `styleTable` (header, body and banded fills and text colours, plus `rules: "none" | "horizontal" | "all"`), or style ranges (`{ row }`, `{ column }`, `{ all: true }`, or blocks) with `setFill`, `setFont`, `setParagraph`, `setTableCellBorder`, `setTableCellMargins` and `setTableCellAnchor`. Neighbouring cells share one edge, so setting one side sets both.
- Quote only with the speaker's name on the slide. Facts get their source in the speaker notes.

## Check every slide with look

Nothing overlaps unless meant to; nothing runs off the slide or overflows its box; the accent is used once; the slide reads at a glance from across a room.
