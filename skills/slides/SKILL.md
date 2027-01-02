---
name: slides
description: Use when the person wants a presentation made, changed or updated (a deck, slides, a .pptx for PowerPoint or Google Slides), or talks about a deck in Slides.
---

# Making decks in Slides

A deck in Slides is a PowerPoint file from its first slide. You change the deck itself; what the person exports opens in PowerPoint and imports into Google Slides. Without `matter_slides_*` tools in your list, call each through `matter_quark_call` with quark `slides` and, as `operation`, what follows `matter_slides_` in its name (`save_version` for `matter_slides_save_version`).

## The loop

1. **Outline.** `matter_slides_decks` lists the decks; `matter_slides_create` makes one (blank or from a template), `matter_slides_import` brings one in to update, `matter_slides_rename` renames it. `matter_slides_outline` gives the slides' ids, fingerprints and titles, and the layouts.
2. **Read** a slide with `matter_slides_read`: its things' ids, boxes, text, colours, and flags (`overflows` says why, `mixed`, `valign`, `indent`); a group's are in its `things`, each found with `getShape` on the group as `container`; `lines: true` adds each text box's lines as Slides breaks them, to set beside PowerPoint's.
3. **Edit** with `matter_slides_edit`: steps in order, all or none. Give each existing slide the steps change, with the fingerprint you read, in `read`: a change to one it doesn't name refuses the whole edit (`SLIDES_UNREAD`), naming the slides to read, and one changed since you read it too (`SLIDE_CHANGED`): read it again. `read` is optional only when the steps change no existing slide, such as only adding slides. Name a step with `ref` and point at it later with `{ref}`; the answer gives each new thing's id and each changed slide's new fingerprint, so the next edit needs no read. Style shapes inline on `addShape` and whole tables with `styleTable`: a whole slide is one edit.
4. **Look** at every slide you changed with `matter_slides_look`, up to 8 in one call; one alone is drawn large, for small text. Fix what you see before you go on.

## Steps

Everyday steps, whole: an edit made of these needs no other file. Points from the slide's top left, colours `#RRGGBB`, positions from 0, transparency 0 to 1, `*` required. Find what exists first, then point at it by `ref`:

`[{"op":"getSlide","key":{"id":"256"},"ref":"s"},{"op":"getShape","container":{"ref":"s"},"key":{"id":"5"},"ref":"t"},{"op":"setText","shape":{"ref":"t"},"text":"New words"},{"op":"setFont","shape":{"ref":"t"},"font":{"color":"#DC2626"}}]`

- Slides: `addSlide` layoutId, index · `setTitle` slide*, text (always, unless it makes `shape` the title), box, font, paragraph, textFrame · `setBackground` owner* (slide, layout or master), background* `{kind:"solid",color}` or `{kind:"picture",path}` · `setSlideNotes` slide*, text* · `duplicateSlide` slide* · `deleteSlide` slide* · `moveSlide` slide*, index*
- Things: `addShape` container* (the slide), shape*, box, fill, line, font, paragraph, textFrame; shape is `{kind:"textBox",text}` (each kind needs all its fields, a table not its values), `{kind:"geometric",geometry:"rect"}` (roundRect, ellipse, triangle…), `{kind:"line",connector:"straight"}`, `{kind:"picture",path}` or `{kind:"table",rows,columns,values}` · `setShape` shape*, props* {left, top, width, height, rotation, name, altTextDescription} · `deleteShape` shape* · `replacePicture` shape*, path* · `setZOrder` shape*, position* (sendToBack, sendBackward, bringForward, bringToFront)
- Words: `setText` shape*, text*, cell (only {row, column}; one format for all of it) · `replaceText` query*, replacement*, shape or slide (keeps mixed formats; the whole deck without either) · `setFont` shape*, font*, span {start, length}, cell · `setParagraph` shape*, paragraph*, span, cell · `setTextFrame` shape*, props*
- Colour: `setFill` shape*, fill* `{kind:"solid",color,transparency}` or `{kind:"clear"}`, cell · `setLine` shape*, line* · `replaceColor` from*, to*, slide · `replaceFont` from*, to*, slide (both the whole deck without slide) · `setThemeColor` owner*, slot* (dk1, lt1, dk2, lt2, accent1 to accent6), color*
- Tables: `setTableCell` shape*, row*, column*, text* · `styleTable` shape*, style* {headerFill, headerColor, headerBold, bodyFill, bodyColor, bandedFill, rules (none, horizontal, all), ruleColor, ruleWidth} · `setTableSize` shape*, target* (column, row), index*, size* · `setTableCellAnchor` shape*, anchor* (t, ctr, b), cell (always) · `setTableCellMargins` shape*, cell*, margins* {left, right, top, bottom}

`box` {left, top, width, height} · `font` {name, size, bold, italic, underline (sng, none), color} · `paragraph` {alignment (l, ctr, r, just), lineSpacingRule ("multiple", with every lineSpacing), lineSpacing (in lines, such as 0.9), spaceBefore, spaceAfter, bulletVisible, bulletType (none, char, autonum), leftIndent, firstLineIndent} · `textFrame` and its props {autoSize (none, shape, normal), leftMargin, rightMargin, topMargin, bottomMargin, verticalAlignment (t, ctr, b), wordWrap} · `line` {visible, color, weight, dashStyle, head, tail (triangle, arrow…)} · `cell` {row, column} from 0, {row}, {column} or {all: true}. Paragraphs in text are apart by `\n`.

## Ten rules for a deck that looks designed

1. Commit to one direction before slide 1: palette, type pairing, grid, a motif. [design.md](design.md) says how.
2. One idea per slide, said by its title in a full sentence when it's an argument.
3. Every slide has a real title: use `setTitle` on any slide (including Blank), or build on Title Only (or style the layout's title once), so the outline, PowerPoint's navigator and screen readers read it.
4. Words are text boxes, never baked into pictures; a chart picture carries axis numbers only (or none) — titles and callouts are text boxes.
5. Charts are pictures: draw a PNG with a plotting library, add it with alt text, and swap it in place with `replacePicture`.
6. Fonts from design.md's list, which PowerPoint and Google Slides both have and Slides measures at PowerPoint's widths; leave a box the room design.md says. A deck's other fonts: `matter_slides_outline` with `full` lists them, one `replaceFont` step changes one everywhere.
7. Hierarchy by scale: one thing large, the rest clearly smaller; align to the grid; leave room.
8. A change of colour across the deck is one `replaceColor` step. Make pictures that hold the old colour again.
9. Quote only with the speaker named on the slide; give sources in the speaker notes.
10. No animation or effects beyond a simple transition: Google Slides drops them and Slides doesn't draw them.

## Read when you need it

| File | For |
| --- | --- |
| [operations.md](operations.md) | Only for a step or field not above: layouts and masters, transitions, sections, links, borders, merging cells, groups |
| [design.md](design.md) | Directions, palettes, the safe fonts, grids and slide patterns |
| [review.md](review.md) | Comments, hand-offs, versions, showing the deck and exporting it |

Tell the person in plain words what you made and where it is.
