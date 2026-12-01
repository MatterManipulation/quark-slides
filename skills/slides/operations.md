# Operations

`matter_slides_edit` runs its steps in order, all or none. Give each existing slide the steps change, with the fingerprint you read, in `read`: a change to one it doesn't name refuses the whole edit (`SLIDES_UNREAD`), naming the slides to read, and one changed since you read it too (`SLIDE_CHANGED`). `read` is optional only when the steps change no existing slide, such as only adding slides. A step on a layout, master or theme needs no fingerprint in `read`, though it changes every slide that uses it. A step is `{op, ...fields}`; `*` marks a required field. Any step may take `ref: "name"`: what it answers comes back under that name, and a later step points at what it found or made with `{ref: "name"}`, the value of every slide, thing, layout and master field. To change what exists, find it first:

`[{"op":"getSlide","key":{"id":"256"},"ref":"s"}, {"op":"getShape","container":{"ref":"s"},"key":{"id":"5"},"ref":"t"}, {"op":"setText","shape":{"ref":"t"},"text":"New words"}]`

The answer's `results` hold, by ref (else the step's index), what steps answered: a new slide's id, a new thing's `{id, slide}`, a read's value, a count. Writes answer nothing there. A field an operation doesn't take is refused, naming the fields it takes.

Lengths are points from the slide's top left; positions count from 0; colours are `#RRGGBB`. Shared fields:
- `key`: `{id}` as `read` gives it, or `{index}`.
- `span` `{start*, length*}`: part of a thing's text, all of it when absent; offsets count the text as `setText` took it, each paragraph break one character.
- `cell` `{row*, column*}`: one table cell (for reads and `setText`).
- `cell` (range, on writes: `setFill`, `setFont`, `setParagraph`, `setTableCellBorder`, `setTableCellMargins`, `setTableCellAnchor`): one cell `{row, column}`, a row `{row, rowCount?}`, a column `{column, columnCount?}`, a block `{row, column, rowCount, columnCount}`, or `{all: true}`.
- `orNull`: true answers null where nothing is found, instead of refusing.

## Slides

**getSlide**: Finds a slide by its id, for later steps.
- `key*`
`{"op":"getSlide","key":{"id":"256"},"ref":"s"}`

**listSlides**: Answers the slides' ids in order.
`{"op":"listSlides"}`

**readSlide**: Answers a slide's id, position and whether it is hidden.
- `slide*`
`{"op":"readSlide","slide":{"ref":"s"}}`

**addSlide**: Adds a slide on a layout; answers its id.
- `layoutId` (A layout's id, from outline), `index` (Its position from 0; the end when absent), `layout` (A layout a step found, instead of layoutId), `master` (A master a step found), `masterId` (A master's id)
`{"op":"addSlide","layoutId":"2147483654","ref":"s"}`

**duplicateSlide**: Copies a slide, with its notes, right after it; answers the copy's id.
- `slide*`
`{"op":"duplicateSlide","slide":{"ref":"s"},"ref":"copy"}`

**moveSlide**: Moves a slide to a position.
- `slide*`, `index*` (From 0: 0 makes it the first slide)
`{"op":"moveSlide","slide":{"ref":"s"},"index":0}`

**deleteSlide**: Deletes a slide.
- `slide*`
`{"op":"deleteSlide","slide":{"ref":"s"}}`

**setSlideHidden**: Hides a slide from the show, or shows it again.
- `slide*`, `hidden*`
`{"op":"setSlideHidden","slide":{"ref":"s"},"hidden":true}`

**applyLayout**: Puts a slide on another layout, keeping its own background; answers the placeholders it added as [{id, slide, placeholder}]. New placeholders go at the front when the slide had none.
- `slide*`, `layout` (A layout a step found with getLayout), `layoutId` (A layout's id, from outline, instead of layout)
`{"op":"applyLayout","slide":{"ref":"s"},"layout":{"ref":"layout"}}`

**setTitle**: Sets a slide's real title (for outline, navigator and screen readers) in one step: uses an existing title placeholder, adds one at the front (even on Blank), or promotes an existing shape; answers its {id, slide}.
- `slide*`, `text` (The title text; required unless promoting shape), `shape` (An existing text shape on the slide to make its title)
- `box` (Optional box for the title): `left` (Points from the slide's left edge), `top` (Points from the slide's top edge), `width`, `height`
- `font` (Optional font for the title): `name` (A font family: design.md lists the safe ones), `size`, `bold`, `italic`, `underline` (sng, dbl or none), `color`, `strikethrough`, `doubleStrikethrough`, `allCaps`, `smallCaps`, `superscript`, `subscript`, `highlightColor` (`#RRGGBB`; null removes it)
- `paragraph` (Optional paragraph format): `alignment` (l, ctr, r or just), `bulletVisible`, `bulletType` (none, char or autonum), `bulletStyle` (The character, or an autonum scheme such as arabicPeriod), `indentLevel` (1 to 9), `lineSpacing` (With rule multiple, lines (1 single, 0.9 tighter); with exactly, points), `lineSpacingRule` (multiple or exactly; applied before lineSpacing), `spaceBefore`, `spaceAfter`, `lineUnitBefore` (Lines; not with spaceBefore), `lineUnitAfter` (Lines; not with spaceAfter), `leftIndent`, `firstLineIndent` (Points; negative hangs the first line)
- `textFrame` (Optional text frame settings): `autoSize` (none (the box keeps its size), shape (grows to its text) or normal (text shrinks)), `leftMargin` (Points; 7.2 by default), `rightMargin` (Points; 7.2 by default), `topMargin` (Points; 3.6 by default), `bottomMargin` (Points; 3.6 by default), `verticalAlignment` (t, ctr or b), `wordWrap`
`{"op":"setTitle","slide":{"ref":"s"},"text":"Seven of eight survive","ref":"title"}`

**getSlideLayout**: Finds the layout a slide is on.
- `slide*`
`{"op":"getSlideLayout","slide":{"ref":"s"},"ref":"layout"}`

**setSlideNotes**: Sets a slide's speaker notes; each line a paragraph.
- `slide*`, `text*`
`{"op":"setSlideNotes","slide":{"ref":"s"},"text":"Open with the 1960 photo."}`

**readSlideNotes**: Answers a slide's speaker notes.
- `slide*`
`{"op":"readSlideNotes","slide":{"ref":"s"}}`

**setBackground**: Sets the background of a slide, layout or master.
- `owner*` (A slide, layout or master)
- `background*`, one of:
  - `kind: "solid"`: `color`, `transparency` (0 to 1)
  - `kind: "picture"`: `path*` (The absolute path of a PNG, JPEG or GIF, stretched to the slide), `transparency` (0 to 1)
  - `kind: "gradient"`: `gradientType` (linear, circle, rect or shape)
  - `kind: "pattern"`: `pattern` (A preset pattern), `foregroundColor`, `backgroundColor`
  - `kind: "follow"`
  - `kind: "own"`
  - `kind: "graphicsHidden"`: `hidden*` (True hides the layout's and master's things)
`{"op":"setBackground","owner":{"ref":"s"},"background":{"kind":"picture","path":"/abs/paper.png"}}`

**readBackground**: Answers the background a slide, layout or master shows.
- `owner*` (A slide, layout or master)
`{"op":"readBackground","owner":{"ref":"s"}}`

**setTransition**: Sets how a slide comes in.
- `slide*`
- `transition*`: `kind` (fade, push, wipe, split, cut or none), `durationMs` (10 to 59000), `advanceOnClick`, `advanceAfterMs` (Milliseconds; null removes it), `direction` (l, u, r, d (push, wipe); horzIn, horzOut, vertIn, vertOut (split)), `throughBlack` (fade and cut), `remove` (true removes the transition)
`{"op":"setTransition","slide":{"ref":"s"},"transition":{"kind":"fade","durationMs":400}}`

**readTransition**: Answers a slide's transition.
- `slide*`
`{"op":"readTransition","slide":{"ref":"s"}}`

**setHeaderFooter**: Shows or hides slide numbers, the footer and the date.
- `slides` (The slides; every slide when absent)
- `settings*`: `slideNumberVisible`, `footerVisible`, `footerText` (One line), `dateVisible`, `dateText` (One line), `dateFixed` (False shows today's date), `hideOnTitleSlides`
`{"op":"setHeaderFooter","settings":{"slideNumberVisible":true,"hideOnTitleSlides":true}}`

**readHeaderFooter**: Answers what a slide shows of number, footer and date.
- `slide*`
`{"op":"readHeaderFooter","slide":{"ref":"s"}}`

**addSection**: Starts a named section at a slide.
- `name*`, `slide*`
`{"op":"addSection","name":"Results","slide":{"ref":"s"}}`

**listSections**: Answers the sections.
`{"op":"listSections"}`

**getSection**: Finds a section.
- `key*`
`{"op":"getSection","key":{"index":1},"ref":"sec"}`

**readSection**: Answers a section's name and slides.
- `section*`
`{"op":"readSection","section":{"ref":"sec"}}`

**renameSection**: Renames a section.
- `section*`, `name*`
`{"op":"renameSection","section":{"ref":"sec"},"name":"Findings"}`

**moveSection**: Moves a section with its slides.
- `section*`, `index*`
`{"op":"moveSection","section":{"ref":"sec"},"index":0}`

**deleteSection**: Removes a section; its slides stay unless deleteSlides.
- `section*`, `deleteSlides`
`{"op":"deleteSection","section":{"ref":"sec"}}`
## Things

**getShape**: Finds a thing on a slide, layout or master by its id, for later steps.
- `container*` (A slide, layout, master or group), `key*`
`{"op":"getShape","container":{"ref":"s"},"key":{"id":"5"},"ref":"t"}`

**listShapes**: Answers the ids of a slide's things, back to front.
- `container*` (A slide, layout, master or group)
`{"op":"listShapes","container":{"ref":"s"}}`

**readShape**: Answers a thing's id, name, kind, box, rotation and alt text.
- `shape*`, `group` (Read it as a group)
`{"op":"readShape","shape":{"ref":"t"}}`

**addShape**: Adds a thing (with optional inline fill, line, textFrame, font and paragraph); answers its id. A text box grows to its text unless textFrame sets autoSize.
- `container*` (A slide, layout or master)
- `shape*`, one of:
  - `kind: "textBox"`: `text*` (Its text; each line a paragraph)
  - `kind: "geometric"`: `geometry*` (A preset shape: rect, roundRect, ellipse, triangle, line, …)
  - `kind: "line"`: `connector*` (straight, elbow or curve)
  - `kind: "picture"`: `path*` (The absolute path of a PNG, JPEG or GIF)
  - `kind: "table"`: `rows*` (1 to 75), `columns*` (1 to 75), `values` (Each row's cell texts)
- `box` (A table's width splits over its columns): `left` (Points from the slide's left edge), `top` (Points from the slide's top edge), `width`, `height`
- `fill` (Optional fill), one of:
  - `kind: "solid"`: `color*`, `transparency` (0 to 1)
  - `kind: "clear"`
  - `kind: "transparency"`: `transparency*` (0 to 1, of the solid fill it has)
  - `kind: "image"`: `path*` (The absolute path of a PNG, JPEG or GIF, stretched)
- `line` (Optional outline): `visible` (False removes the outline), `color`, `weight`, `dashStyle` (solid, dash, dot, lgDash, …), `style` (sng, dbl, …), `transparency` (0 to 1), `head` (Start-of-line end: none, triangle, arrow, stealth, oval or diamond), `tail` (End-of-line end; as head)
- `textFrame` (Optional text frame (applied before text fits)): `autoSize` (none (the box keeps its size), shape (grows to its text) or normal (text shrinks)), `leftMargin` (Points; 7.2 by default), `rightMargin` (Points; 7.2 by default), `topMargin` (Points; 3.6 by default), `bottomMargin` (Points; 3.6 by default), `verticalAlignment` (t, ctr or b), `wordWrap`
- `font` (Optional font (for a table, applies to every cell)): `name` (A font family: design.md lists the safe ones), `size`, `bold`, `italic`, `underline` (sng, dbl or none), `color`, `strikethrough`, `doubleStrikethrough`, `allCaps`, `smallCaps`, `superscript`, `subscript`, `highlightColor` (`#RRGGBB`; null removes it)
- `paragraph` (Optional paragraph format (for a table, every cell)): `alignment` (l, ctr, r or just), `bulletVisible`, `bulletType` (none, char or autonum), `bulletStyle` (The character, or an autonum scheme such as arabicPeriod), `indentLevel` (1 to 9), `lineSpacing` (With rule multiple, lines (1 single, 0.9 tighter); with exactly, points), `lineSpacingRule` (multiple or exactly; applied before lineSpacing), `spaceBefore`, `spaceAfter`, `lineUnitBefore` (Lines; not with spaceBefore), `lineUnitAfter` (Lines; not with spaceAfter), `leftIndent`, `firstLineIndent` (Points; negative hangs the first line)
`{"op":"addShape","container":{"ref":"s"},"shape":{"kind":"textBox","text":"Seven of eight survive"},"box":{"left":48,"top":60,"width":560},"font":{"name":"Arial","size":28,"bold":true},"ref":"title"}`

**deleteShape**: Deletes a thing.
- `shape*`
`{"op":"deleteShape","shape":{"ref":"t"}}`

**setShape**: Moves, sizes, names or hides a thing, or sets its alt text.
- `shape*`
- `props*`: `left` (Points from the slide's left edge), `top` (Points from the slide's top edge), `width`, `height`, `name` (Its name, for people and for finding it again), `rotation` (Degrees clockwise), `visible` (False hides it), `altTextTitle` (Alt text's title), `altTextDescription` (Alt text: what a picture shows, for a reader who can't see it), `isDecorative` (True marks it decorative: no alt text needed)
`{"op":"setShape","shape":{"ref":"t"},"props":{"left":48,"width":400,"name":"Headline"}}`

**replacePicture**: Swaps a picture's image; it keeps its id, name, layer and alt text, and its box when the aspect matches (else fits inside it).
- `shape*` (A picture), `path*` (The absolute path of a PNG, JPEG or GIF)
`{"op":"replacePicture","shape":{"ref":"t"},"path":"/abs/chart-v2.png"}`

**setZOrder**: Moves a thing back or forward among the others.
- `shape*`, `position*` (sendToBack, sendBackward, bringForward or bringToFront)
`{"op":"setZOrder","shape":{"ref":"t"},"position":"sendToBack"}`

**group**: Groups things of one slide; answers the group's id.
- `shapes*` (Two or more things)
`{"op":"group","shapes":[{"ref":"t"},{"ref":"u"}],"ref":"g"}`

**ungroup**: Ungroups a group.
- `group*`
`{"op":"ungroup","group":{"ref":"g"}}`

**setShapeHyperlink**: Links a thing to a web address.
- `shape*`, `address*` (A URL; null removes the link), `screenTip`
`{"op":"setShapeHyperlink","shape":{"ref":"t"},"address":"https://example.org"}`

**readAdjustments**: Answers a shape's adjust handles (a rounded corner's radius, an arrow's head).
- `shape*`
`{"op":"readAdjustments","shape":{"ref":"t"}}`

**setAdjustment**: Sets one adjust handle, in the units readAdjustments gives.
- `shape*`, `index*`, `value*`
`{"op":"setAdjustment","shape":{"ref":"t"},"index":0,"value":0.1}`
## Text

**setText**: Sets a thing's text, flattening mixed runs to the first run's format (use span or replaceText to keep mixed runs); each line a paragraph.
- `shape*`, `text*`, `span`, `cell`
`{"op":"setText","shape":{"ref":"t"},"text":"Seven of eight\nsurvive the vacuum"}`

**readText**: Answers a thing's text; paragraphs apart by \n.
- `shape*`, `span`, `cell`
`{"op":"readText","shape":{"ref":"t"}}`

**setFont**: Sets the font of a thing's text, part of it, or a table cell or range.
- `shape*`, `span`, `cell`
- `font*`: `name` (A font family: design.md lists the safe ones), `size`, `bold`, `italic`, `underline` (sng, dbl or none), `color`, `strikethrough`, `doubleStrikethrough`, `allCaps`, `smallCaps`, `superscript`, `subscript`, `highlightColor` (`#RRGGBB`; null removes it)
`{"op":"setFont","shape":{"ref":"t"},"font":{"name":"Arial","size":54,"bold":true,"color":"#0E1A2B"},"span":{"start":0,"length":5}}`

**readFont**: Answers the font of a thing's text; a field that differs across it is null.
- `shape*`, `span`, `cell`
`{"op":"readFont","shape":{"ref":"t"}}`

**readTextRuns**: Answers a thing's text in runs, each with its font.
- `shape*`, `cell`
`{"op":"readTextRuns","shape":{"ref":"t"}}`

**setParagraph**: Sets alignment, spacing, indents and bullets of the paragraphs a span touches, all of a thing, or a table cell or range.
- `shape*`, `span`, `cell`
- `paragraph*`: `alignment` (l, ctr, r or just), `bulletVisible`, `bulletType` (none, char or autonum), `bulletStyle` (The character, or an autonum scheme such as arabicPeriod), `indentLevel` (1 to 9), `lineSpacing` (With rule multiple, lines (1 single, 0.9 tighter); with exactly, points), `lineSpacingRule` (multiple or exactly; applied before lineSpacing), `spaceBefore`, `spaceAfter`, `lineUnitBefore` (Lines; not with spaceBefore), `lineUnitAfter` (Lines; not with spaceAfter), `leftIndent`, `firstLineIndent` (Points; negative hangs the first line)
`{"op":"setParagraph","shape":{"ref":"t"},"paragraph":{"lineSpacing":0.9,"spaceAfter":6},"span":{"start":0,"length":1}}`

**readParagraph**: Answers the paragraph format; a field that differs is null.
- `shape*`, `span`, `cell`
`{"op":"readParagraph","shape":{"ref":"t"}}`

**setTextFrame**: Sets how a thing's text sits in it: autosize, insets, vertical alignment, wrap.
- `shape*`
- `props*`: `autoSize` (none (the box keeps its size), shape (grows to its text) or normal (text shrinks)), `leftMargin` (Points; 7.2 by default), `rightMargin` (Points; 7.2 by default), `topMargin` (Points; 3.6 by default), `bottomMargin` (Points; 3.6 by default), `verticalAlignment` (t, ctr or b), `wordWrap`
`{"op":"setTextFrame","shape":{"ref":"t"},"props":{"autoSize":"none","leftMargin":0,"verticalAlignment":"b"}}`

**readTextFrame**: Answers a thing's text frame.
- `shape*`
`{"op":"readTextFrame","shape":{"ref":"t"}}`

**replaceFont**: Changes one font to another across the deck (or one slide): text boxes, tables, layouts, masters and the theme. Answers how many places it changed, and the slides with boxes flagged after it.
- `from*` (The font's name, any case), `to*`, `slide` (Only this slide)
`{"op":"replaceFont","from":"Cambria","to":"Times New Roman"}`

**readTextFit**: Answers whether a thing's text fits it, the heights, how near its edge a line ends that PowerPoint may break elsewhere, and its lines.
- `shape*`
`{"op":"readTextFit","shape":{"ref":"t"}}`

**setHyperlink**: Links part of a thing's text.
- `shape*`, `span`, `address*` (A URL; null removes the link), `screenTip`
`{"op":"setHyperlink","shape":{"ref":"t"},"span":{"start":0,"length":6},"address":"https://example.org"}`

**replaceText**: Replaces text in one thing, one slide, or the whole deck; answers how many it replaced.
- `query*` (The text to find), `replacement*`, `shape` (Only this thing), `slide` (Only this slide, with its notes)
- `options`: `matchCase`, `wholeWord`
`{"op":"replaceText","query":"OBS. 06","replacement":"OBS. 04","shape":{"ref":"t"}}`
## Fill, line and colour

**setFill**: Sets a thing's fill, or a table cell or range's.
- `shape*`, `cell`
- `fill*`, one of:
  - `kind: "solid"`: `color*`, `transparency` (0 to 1)
  - `kind: "clear"`
  - `kind: "transparency"`: `transparency*` (0 to 1, of the solid fill it has)
  - `kind: "image"`: `path*` (The absolute path of a PNG, JPEG or GIF, stretched)
`{"op":"setFill","shape":{"ref":"t"},"fill":{"kind":"solid","color":"#FF5A1F"}}`

**readFill**: Answers a thing's fill.
- `shape*`, `cell`
`{"op":"readFill","shape":{"ref":"t"}}`

**setLine**: Sets a thing's outline. A new shape has the theme's outline until you set one.
- `shape*`
- `line*`: `visible` (False removes the outline), `color`, `weight`, `dashStyle` (solid, dash, dot, lgDash, …), `style` (sng, dbl, …), `transparency` (0 to 1), `head` (Start-of-line end: none, triangle, arrow, stealth, oval or diamond), `tail` (End-of-line end; as head)
`{"op":"setLine","shape":{"ref":"t"},"line":{"visible":false}}`

**readLine**: Answers a thing's outline.
- `shape*`
`{"op":"readLine","shape":{"ref":"t"}}`

**replaceColor**: Changes one colour to another across the deck (or one slide): text, fills, lines, backgrounds, layouts, masters and the theme. Pictures keep their own pixels: make them again. Answers how many it changed.
- `from*`, `to*`, `slide` (Only this slide)
`{"op":"replaceColor","from":"#7FB8B0","to":"#A3D6CC"}`
## Tables

**readTable**: Answers a table's cell texts, column widths, row heights, drawn row heights and height, merges and style.
- `shape*`
`{"op":"readTable","shape":{"ref":"t"}}`

**setTableCell**: Sets one cell's text.
- `shape*`, `row*`, `column*`, `text*`
`{"op":"setTableCell","shape":{"ref":"t"},"row":0,"column":1,"text":"2024"}`

**readTableCell**: Answers one cell's text.
- `shape*`, `row*`, `column*`
`{"op":"readTableCell","shape":{"ref":"t"},"row":0,"column":1}`

**setTableSize**: Sets one column's width or one row's height.
- `shape*`, `target*` (column or row), `index*`, `size*`
`{"op":"setTableSize","shape":{"ref":"t"},"target":"column","index":0,"size":240}`

**setTableStyle**: Turns a table's header row and banding on or off, or picks a table style.
- `shape*`
- `style*`: `firstRow` (Style the first row as a header), `lastRow`, `firstColumn`, `lastColumn`, `bandedRows`, `bandedColumns`, `styleName` (A table style by name; null removes it)
`{"op":"setTableStyle","shape":{"ref":"t"},"style":{"firstRow":true,"bandedRows":false}}`

**styleTable**: Styles a whole table in one step: header, body and banded-row fills and text colours, and grid rules (none, horizontal, all) with colour and width. A new table starts plain with no grid.
- `shape*`
- `style*`: `headerFill` (`#RRGGBB`; null clears row 0 fill), `headerColor` (Row 0 text colour (`#RRGGBB`)), `headerBold` (Bold on row 0 text), `bodyFill` (`#RRGGBB`; null clears body fill (and row 0 if headerFill absent)), `bodyColor` (Body text colour (`#RRGGBB`; row 0 too if headerColor absent)), `bandedFill` (`#RRGGBB` for alternating body rows (rows 2, 4, …); null clears), `bandedColor` (Alternating body rows text colour (`#RRGGBB`)), `rules` (none, horizontal or all), `ruleColor` (`#RRGGBB`; #CCCCCC when absent), `ruleWidth` (Points; 0.75 when absent)
`{"op":"styleTable","shape":{"ref":"t"},"style":{"headerFill":"#1F2937","headerColor":"#FFFFFF","headerBold":true,"bodyFill":"#FFFFFF","bandedFill":"#F3F4F6","bodyColor":"#111827","rules":"horizontal","ruleColor":"#D1D5DB","ruleWidth":0.75}}`

**setTableCellBorder**: Sets borders of a cell or cell range. Neighbouring cells share one edge: setting one side sets the neighbour's opposite side once, and the answer says which edge(s) it touched.
- `shape*`, `cell*`, `side*` (left, right, top, bottom, all, outside, inside, insideHorizontal, insideVertical, diagonalDown or diagonalUp)
- `line*`: `visible` (False removes the outline), `color`, `weight`, `dashStyle` (solid, dash, dot, lgDash, …), `style` (sng, dbl, …), `transparency` (0 to 1), `head` (Start-of-line end: none, triangle, arrow, stealth, oval or diamond), `tail` (End-of-line end; as head)
`{"op":"setTableCellBorder","shape":{"ref":"t"},"cell":{"row":0},"side":"bottom","line":{"color":"#111111","weight":1}}`

**setTableCellMargins**: Sets insets of a cell or cell range.
- `shape*`, `cell*`
- `margins*`: `left` (Points; null for the default), `right` (Points; null for the default), `top` (Points; null for the default), `bottom` (Points; null for the default)
`{"op":"setTableCellMargins","shape":{"ref":"t"},"cell":{"all":true},"margins":{"left":8,"right":8}}`

**setTableCellAnchor**: Sets vertical alignment of a cell or cell range.
- `shape*`, `cell`, `row` (From 0 (when cell is omitted)), `column` (From 0 (when cell is omitted)), `anchor*` (t, ctr or b), `anchorCenter` (True centres the text column too; false when absent)
`{"op":"setTableCellAnchor","shape":{"ref":"t"},"cell":{"all":true},"anchor":"ctr"}`

**readTableCellFormat**: Answers a cell's borders and insets.
- `shape*`
- `cell*`: `row*`, `column*`
`{"op":"readTableCellFormat","shape":{"ref":"t"},"cell":{"row":0,"column":0}}`

**insertTableRows**: Inserts rows.
- `shape*`, `index` (The row they go before; the end when absent), `count*`
`{"op":"insertTableRows","shape":{"ref":"t"},"count":1}`

**insertTableColumns**: Inserts columns.
- `shape*`, `index` (The column they go before; the end when absent), `count*`
`{"op":"insertTableColumns","shape":{"ref":"t"},"index":0,"count":1}`

**deleteTableRows**: Deletes rows.
- `shape*`, `index*`, `count*`
`{"op":"deleteTableRows","shape":{"ref":"t"},"index":2,"count":1}`

**deleteTableColumns**: Deletes columns.
- `shape*`, `index*`, `count*`
`{"op":"deleteTableColumns","shape":{"ref":"t"},"index":2,"count":1}`

**mergeTableCells**: Merges a block of cells.
- `shape*`, `row*` (Its top row, from 0), `column*` (Its left column, from 0), `rowCount*`, `columnCount*`
`{"op":"mergeTableCells","shape":{"ref":"t"},"row":0,"column":0,"rowCount":1,"columnCount":3}`

**splitTableCell**: Splits a merged block into cells.
- `shape*`, `row*`, `column*`, `rowCount*`, `columnCount*`
`{"op":"splitTableCell","shape":{"ref":"t"},"row":0,"column":0,"rowCount":1,"columnCount":3}`

**clearTable**: Clears every cell's text, format, or both.
- `shape*`, `text*`, `format*`
`{"op":"clearTable","shape":{"ref":"t"},"text":false,"format":true}`
## Layouts, masters and theme

**listMasters**: Answers the masters' ids.
`{"op":"listMasters"}`

**getMaster**: Finds a master, for later steps.
- `key*`
`{"op":"getMaster","key":{"index":0},"ref":"m"}`

**readMaster**: Answers a master's id and name; listLayouts answers its layouts.
- `master*`
`{"op":"readMaster","master":{"ref":"m"}}`

**listLayouts**: Answers a master's layouts' ids.
- `master*`
`{"op":"listLayouts","master":{"ref":"m"}}`

**getLayout**: Finds a layout of a master by its id, for later steps: style its things once with getShape for every slide on it.
- `master*` (A master a step found), `key*`
`{"op":"getLayout","master":{"ref":"m"},"key":{"id":"2147483653"},"ref":"layout"}`

**readLayout**: Answers a layout's id and name.
- `layout*`
`{"op":"readLayout","layout":{"ref":"layout"}}`

**setThemeColor**: Sets a theme colour, which placeholders and new things use: dk1, lt1, dk2, lt2, accent1 to accent6, hlink, folHlink.
- `owner*` (A slide, layout or master: its theme), `slot*`, `color*`
`{"op":"setThemeColor","owner":{"ref":"s"},"slot":"accent1","color":"#FF5A1F"}`

**readThemeColor**: Answers a theme colour.
- `owner*` (A slide, layout or master), `slot*`
`{"op":"readThemeColor","owner":{"ref":"s"},"slot":"accent1"}`
## Deck

**readPresentation**: Answers the slide size and counts.
`{"op":"readPresentation"}`

**setPageSetup**: Sets the slide size, in points.
- `slideWidth`, `slideHeight`
`{"op":"setPageSetup","slideWidth":960,"slideHeight":540}`

**getProperties**: Answers the file's title, author and the like.
`{"op":"getProperties"}`

**setProperties**: Sets the file's title, author and the like.
- `properties*`: `title`, `subject`, `author`, `keywords`, `comments`, `category`, `revisionNumber`, `company`, `manager`
`{"op":"setProperties","properties":{"title":"Tardigrades"}}`
