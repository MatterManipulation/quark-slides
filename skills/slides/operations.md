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

Objects several operations take:
- box: left (Points from the slide's left edge), top (Points from the slide's top edge), width, height
- textFrame: autoSize (none (the box keeps its size), shape (grows to its text) or normal (text shrinks)), leftMargin (Points; 7.2 by default), rightMargin (Points; 7.2 by default), topMargin (Points; 3.6 by default), bottomMargin (Points; 3.6 by default), verticalAlignment (t, ctr or b), wordWrap
- font: name (A font family: design.md lists the safe ones), size, bold, italic, underline (sng, dbl or none), color, strikethrough, doubleStrikethrough, allCaps, smallCaps, superscript, subscript, highlightColor (`#RRGGBB`; null removes it)
- paragraph: alignment (l, ctr, r or just), bulletVisible, bulletType (none, char or autonum), bulletStyle (The character, or an autonum scheme such as arabicPeriod), indentLevel (1 to 9), lineSpacing (With rule multiple, lines (1 single, 0.9 tighter); with exactly, points), lineSpacingRule (multiple or exactly; applied before lineSpacing), spaceBefore, spaceAfter, lineUnitBefore (Lines; not with spaceBefore), lineUnitAfter (Lines; not with spaceAfter), leftIndent, firstLineIndent (Points; negative hangs the first line)
- fill, by `kind`:
  - solid: color*, transparency (0 to 1)
  - clear
  - transparency: transparency* (0 to 1, of the solid fill it has)
  - image: path* (The absolute path of a PNG, JPEG or GIF, stretched)
- line: visible (False removes the outline), color, weight, dashStyle (solid, dash, dot, lgDash, …), style (sng, dbl, …), transparency (0 to 1), head (Start-of-line end: none, triangle, arrow, stealth, oval or diamond), tail (End-of-line end; as head)

## Slides

- **getSlide** key*: Finds a slide by its id, for later steps.
- **listSlides**: Answers the slides' ids in order.
- **readSlide** slide*: Answers a slide's id, position and whether it is hidden.
- **addSlide** layoutId (A layout's id, from outline), index (Its position from 0; the end when absent), layout (A layout a step found, instead of layoutId), master (A master a step found), masterId (A master's id): Adds a slide on a layout; answers its id.
- **duplicateSlide** slide*: Copies a slide, with its notes, right after it; answers the copy's id.
- **moveSlide** slide*, index* (From 0: 0 makes it the first slide): Moves a slide to a position.
- **deleteSlide** slide*: Deletes a slide.
- **setSlideHidden** slide*, hidden*: Hides a slide from the show, or shows it again.
- **applyLayout** slide*, layout (A layout a step found with getLayout), layoutId (A layout's id, from outline, instead of layout): Puts a slide on another layout, keeping its own background; answers the placeholders it added as [{id, slide, placeholder}]. New placeholders go at the front when the slide had none.
- **setTitle** slide*, text (The title text; required unless promoting shape), shape (An existing text shape on the slide to make its title), box, font, paragraph, textFrame: Sets a slide's real title (for outline, navigator and screen readers) in one step: uses an existing title placeholder, adds one at the front (even on Blank), or promotes an existing shape; answers its {id, slide}.
  `{"op":"setTitle","slide":{"ref":"s"},"text":"Seven of eight survive","ref":"title"}`
- **getSlideLayout** slide*: Finds the layout a slide is on.
- **setSlideNotes** slide*, text*: Sets a slide's speaker notes; each line a paragraph.
- **readSlideNotes** slide*: Answers a slide's speaker notes.
- **setBackground** owner* (A slide, layout or master), background*: Sets the background of a slide, layout or master.
  - solid: color, transparency (0 to 1)
  - picture: path* (The absolute path of a PNG, JPEG or GIF, stretched to the slide), transparency (0 to 1)
  - gradient: gradientType (linear, circle, rect or shape)
  - pattern: pattern (A preset pattern), foregroundColor, backgroundColor
  - follow
  - own
  - graphicsHidden: hidden* (True hides the layout's and master's things)
  `{"op":"setBackground","owner":{"ref":"s"},"background":{"kind":"picture","path":"/abs/paper.png"}}`
- **readBackground** owner* (A slide, layout or master): Answers the background a slide, layout or master shows.
- **setTransition** slide*, transition* {kind (fade, push, wipe, split, cut or none), durationMs (10 to 59000), advanceOnClick, advanceAfterMs (Milliseconds; null removes it), direction (l, u, r, d (push, wipe); horzIn, horzOut, vertIn, vertOut (split)), throughBlack (fade and cut), remove (true removes the transition)}: Sets how a slide comes in.
  `{"op":"setTransition","slide":{"ref":"s"},"transition":{"kind":"fade","durationMs":400}}`
- **readTransition** slide*: Answers a slide's transition.
- **setHeaderFooter** slides (A list of `{ref}`; every slide when absent), settings* {slideNumberVisible, footerVisible, footerText (One line), dateVisible, dateText (One line), dateFixed (False shows today's date), hideOnTitleSlides}: Shows or hides slide numbers, the footer and the date.
- **readHeaderFooter** slide*: Answers what a slide shows of number, footer and date.
- **addSection** name*, slide*: Starts a named section at a slide.
- **listSections**: Answers the sections.
- **getSection** key*: Finds a section.
- **readSection** section*: Answers a section's name and slides.
- **renameSection** section*, name*: Renames a section.
- **moveSection** section*, index*: Moves a section with its slides.
- **deleteSection** section*, deleteSlides: Removes a section; its slides stay unless deleteSlides.

## Things

- **getShape** container* (A slide, layout, master or group), key*: Finds a thing on a slide, layout or master by its id, for later steps.
- **listShapes** container* (A slide, layout, master or group): Answers the ids of a slide's things, back to front.
- **readShape** shape*, group (Read it as a group): Answers a thing's id, name, kind, box, rotation and alt text.
- **addShape** container* (A slide, layout or master), shape*, box (A table's width splits over its columns), fill, line, textFrame (Applied before text fits), font (A table's: every cell), paragraph (A table's: every cell): Adds a thing (with optional inline fill, line, textFrame, font and paragraph); answers its id. A text box grows to its text unless textFrame sets autoSize.
  - textBox: text* (Its text; each line a paragraph)
  - geometric: geometry* (A preset shape: rect, roundRect, ellipse, triangle, line, …)
  - line: connector* (straight, elbow or curve)
  - picture: path* (The absolute path of a PNG, JPEG or GIF)
  - table: rows* (1 to 75), columns* (1 to 75), values (Each row's cell texts)
  `{"op":"addShape","container":{"ref":"s"},"shape":{"kind":"textBox","text":"Seven of eight survive"},"box":{"left":48,"top":60,"width":560},"font":{"name":"Arial","size":28,"bold":true},"ref":"title"}`
- **deleteShape** shape*: Deletes a thing.
- **setShape** shape*, props* {left (Points from the slide's left edge), top (Points from the slide's top edge), width, height, name (Its name, for people and for finding it again), rotation (Degrees clockwise), visible (False hides it), altTextTitle (Alt text's title), altTextDescription (Alt text: what a picture shows, for a reader who can't see it), isDecorative (True marks it decorative: no alt text needed)}: Moves, sizes, names or hides a thing, or sets its alt text.
  `{"op":"setShape","shape":{"ref":"t"},"props":{"left":48,"width":400,"name":"Headline"}}`
- **replacePicture** shape* (A picture), path* (The absolute path of a PNG, JPEG or GIF): Swaps a picture's image; it keeps its id, name, layer and alt text, and its box when the aspect matches (else fits inside it).
- **setZOrder** shape*, position* (sendToBack, sendBackward, bringForward or bringToFront): Moves a thing back or forward among the others.
- **group** shapes* (A list of two or more `{ref}`): Groups things of one slide; answers the group's id.
- **ungroup** group*: Ungroups a group.
- **setShapeHyperlink** shape*, address* (A URL; null removes the link), screenTip: Links a thing to a web address.
- **readAdjustments** shape*: Answers a shape's adjust handles (a rounded corner's radius, an arrow's head).
- **setAdjustment** shape*, index*, value*: Sets one adjust handle, in the units readAdjustments gives.

## Text

- **setText** shape*, text*, span, cell: Sets a thing's text, flattening mixed runs to the first run's format (use span or replaceText to keep mixed runs); each line a paragraph.
- **readText** shape*, span, cell: Answers a thing's text; paragraphs apart by \n.
- **setFont** shape*, font*, span, cell: Sets the font of a thing's text, part of it, or a table cell or range.
  `{"op":"setFont","shape":{"ref":"t"},"font":{"name":"Arial","size":54,"bold":true,"color":"#0E1A2B"},"span":{"start":0,"length":5}}`
- **readFont** shape*, span, cell: Answers the font of a thing's text; a field that differs across it is null.
- **readTextRuns** shape*, cell: Answers a thing's text in runs, each with its font.
- **setParagraph** shape*, paragraph*, span, cell: Sets alignment, spacing, indents and bullets of the paragraphs a span touches, all of a thing, or a table cell or range.
- **readParagraph** shape*, span, cell: Answers the paragraph format; a field that differs is null.
- **setTextFrame** shape*, props* textFrame: Sets how a thing's text sits in it: autosize, insets, vertical alignment, wrap.
  `{"op":"setTextFrame","shape":{"ref":"t"},"props":{"autoSize":"none","leftMargin":0,"verticalAlignment":"b"}}`
- **readTextFrame** shape*: Answers a thing's text frame.
- **replaceFont** from* (The font's name, any case), to*, slide (Only this slide): Changes one font to another across the deck (or one slide): text boxes, tables, layouts, masters and the theme. Answers how many places it changed, and the slides with boxes flagged after it.
- **readTextFit** shape*: Answers whether a thing's text fits it, the heights, how near its edge a line ends that PowerPoint may break elsewhere, and its lines.
- **setHyperlink** shape*, span, address* (A URL; null removes the link), screenTip: Links part of a thing's text.
- **replaceText** query* (The text to find), replacement*, shape (Only this thing), slide (Only this slide, with its notes), options {matchCase, wholeWord}: Replaces text in one thing, one slide, or the whole deck; answers how many it replaced.

## Fill, line and colour

- **setFill** shape*, fill*, cell: Sets a thing's fill, or a table cell or range's.
- **readFill** shape*, cell: Answers a thing's fill.
- **setLine** shape*, line*: Sets a thing's outline. A new shape has the theme's outline until you set one.
- **readLine** shape*: Answers a thing's outline.
- **replaceColor** from*, to*, slide (Only this slide): Changes one colour to another across the deck (or one slide): text, fills, lines, backgrounds, layouts, masters and the theme. Pictures keep their own pixels: make them again. Answers how many it changed.
  `{"op":"replaceColor","from":"#7FB8B0","to":"#A3D6CC"}`

## Tables

- **readTable** shape*: Answers a table's cell texts, column widths, row heights, drawn row heights and height, merges and style.
- **setTableCell** shape*, row*, column*, text*: Sets one cell's text.
- **readTableCell** shape*, row*, column*: Answers one cell's text.
- **setTableSize** shape*, target* (column or row), index*, size*: Sets one column's width or one row's height.
- **setTableStyle** shape*, style* {firstRow (Style the first row as a header), lastRow, firstColumn, lastColumn, bandedRows, bandedColumns, styleName (A table style by name; null removes it)}: Turns a table's header row and banding on or off, or picks a table style.
- **styleTable** shape*, style* {headerFill (`#RRGGBB`; null clears row 0 fill), headerColor (Row 0 text colour (`#RRGGBB`)), headerBold (Bold on row 0 text), bodyFill (`#RRGGBB`; null clears body fill (and row 0 if headerFill absent)), bodyColor (Body text colour (`#RRGGBB`; row 0 too if headerColor absent)), bandedFill (`#RRGGBB` for alternating body rows (rows 2, 4, …); null clears), bandedColor (Alternating body rows text colour (`#RRGGBB`)), rules (none, horizontal or all), ruleColor (`#RRGGBB`; #CCCCCC when absent), ruleWidth (Points; 0.75 when absent)}: Styles a whole table in one step: header, body and banded-row fills and text colours, and grid rules (none, horizontal, all) with colour and width. A new table starts plain with no grid.
  `{"op":"styleTable","shape":{"ref":"t"},"style":{"headerFill":"#1F2937","headerColor":"#FFFFFF","headerBold":true,"bodyFill":"#FFFFFF","bandedFill":"#F3F4F6","bodyColor":"#111827","rules":"horizontal","ruleColor":"#D1D5DB","ruleWidth":0.75}}`
- **setTableCellBorder** shape*, cell*, side* (left, right, top, bottom, all, outside, inside, insideHorizontal, insideVertical, diagonalDown or diagonalUp), line*: Sets borders of a cell or cell range. Neighbouring cells share one edge: setting one side sets the neighbour's opposite side once, and the answer says which edge(s) it touched.
  `{"op":"setTableCellBorder","shape":{"ref":"t"},"cell":{"row":0},"side":"bottom","line":{"color":"#111111","weight":1}}`
- **setTableCellMargins** shape*, cell*, margins* {left (Points; null for the default), right (Points; null for the default), top (Points; null for the default), bottom (Points; null for the default)}: Sets insets of a cell or cell range.
- **setTableCellAnchor** shape*, cell, row (From 0 (when cell is omitted)), column (From 0 (when cell is omitted)), anchor* (t, ctr or b), anchorCenter (True centres the text column too; false when absent): Sets vertical alignment of a cell or cell range.
- **readTableCellFormat** shape*, cell* {row*, column*}: Answers a cell's borders and insets.
- **insertTableRows** shape*, index (The row they go before; the end when absent), count*: Inserts rows.
- **insertTableColumns** shape*, index (The column they go before; the end when absent), count*: Inserts columns.
- **deleteTableRows** shape*, index*, count*: Deletes rows.
- **deleteTableColumns** shape*, index*, count*: Deletes columns.
- **mergeTableCells** shape*, row* (Its top row, from 0), column* (Its left column, from 0), rowCount*, columnCount*: Merges a block of cells.
- **splitTableCell** shape*, row*, column*, rowCount*, columnCount*: Splits a merged block into cells.
- **clearTable** shape*, text*, format*: Clears every cell's text, format, or both.

## Layouts, masters and theme

- **listMasters**: Answers the masters' ids.
- **getMaster** key*: Finds a master, for later steps.
- **readMaster** master*: Answers a master's id and name; listLayouts answers its layouts.
- **listLayouts** master*: Answers a master's layouts' ids.
- **getLayout** master* (A master a step found), key*: Finds a layout of a master by its id, for later steps: style its things once with getShape for every slide on it.
- **readLayout** layout*: Answers a layout's id and name.
- **setThemeColor** owner* (A slide, layout or master: its theme), slot*, color*: Sets a theme colour, which placeholders and new things use: dk1, lt1, dk2, lt2, accent1 to accent6, hlink, folHlink.
- **readThemeColor** owner* (A slide, layout or master), slot*: Answers a theme colour.

## Deck

- **readPresentation**: Answers the slide size and counts.
- **setPageSetup** slideWidth, slideHeight: Sets the slide size, in points.
- **getProperties**: Answers the file's title, author and the like.
- **setProperties** properties* {title, subject, author, keywords, comments, category, revisionNumber, company, manager}: Sets the file's title, author and the like.
