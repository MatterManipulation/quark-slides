# Slides: design

Decks for Matter. A person directs agents who create, iterate on and update decks, and takes them out as `.pptx` for PowerPoint and Google Slides.

## What it is for

- **Day-to-day decks**: creating them, iterating on them and updating them. A new deck from a template or blank, rounds of review, and the update of a deck that already exists (last month's report, a client's deck).
- **Agents make, the person directs.** Agents create decks as the person directs, and what they make exports to work in PowerPoint and Google Slides. The person points at a slide or a thing on it and says what to change; the agent changes only that.
- **Light fixes by the person**: a typo, a box moved, slides put in order. The agent does the rest.

## Words

- **Deck**: one presentation, with a name. Slides holds many.
- **Slide**, and the **things** on it: text boxes, shapes, pictures, tables.
- **Version**: a kept copy of a deck. Each one knows which slides changed since the one before.
- **Comment**: what the person says about a slide, a thing, or a region of a slide, on one version.
- **Hand-off**: the person's "Hand to agent", as in PDF.
- **Template**: a `.pptx` or `.potx` a deck starts from, for its layouts, theme, colours and fonts.

## Decided

- **The deck is a `.pptx` from its first slide.** Agents edit the deck itself, never something converted at the end. Export is the file as it is, so text, shapes and tables stay editable in PowerPoint.
- **PowerPoint first; Google Slides imports it cleanly.** One file serves both. Google Slides is a rule in the skill (fonts it has, no elaborate animation), not a second exporter.
- **EigenPal's engine, clone and change.** Its Apache-2.0 `ooxml-core` and `core` become part of Slides, in their own folder, changed there. No merges from upstream; a fix we want is brought over by hand. Its Pro code (`pro`, `editor-api`, `pptx-to-pdf`) is never used or read.
- **Carry only what we use.** What Slides doesn't reach is deleted; the type check and the kept tests say it was safe.
- **The person's light edits are in.** Built with the rest, not after it.
- **No paperwork beyond the licences.** One `THIRD-PARTY-NOTICES.md`, with one line naming the changed folder and the upstream commit.
- **No test phase.** A real deck that draws wrong is fixed in our copy and kept as a test.
- **Charts are pictures.** Agents draw charts as images, which look the same in PowerPoint, Google Slides, PDF and Slides' own window. A native chart in a deck that is opened shows as a placeholder in the window, and is kept as it is in the file.
- **Ecma's shape files are kept as they are**, with their notice. They are the standard's own drawing of PowerPoint's shapes, and their terms ask that they stay unchanged.

## Left out

| Left out | Why |
| --- | --- |
| EigenPal Pro (collaboration, review, PDF export, chart and effect drawing) | Its licence forbids use; Slides has its own review |
| The React and Vue adapters, i18n | Slides uses the core directly; Matter is English only |
| The ribbon, toolbars, menus, dialogs and panes | Replaced by a small set of controls in `@matter/ui` |
| The Google Fonts helper | It loads from a CDN; fonts ship with Slides |
| Drawing native charts and effects (glow, soft edge, reflection, 3D) | Charts are pictures; effects are rare. Kept in the file, not drawn |
| A format panel, table editing, adding things by hand | The agent does these |
| A template library, data-linked slides, decks made from other quarks | Out of scope |
| Native Google Slides (through Google's API) | `.pptx` imports there; revisit if asked |

## How it is built

Two facts shape it: a window cannot forward the engine's operations, and Undo cannot be their reverse. Both because the engine's node ids are a replica's own: they are not in the file, and every insert mints new ones.

- **A deck is a `.pptx` file in the quark's data folder**, with its name, versions and comments in the quark's store. Nothing stored names an engine node id: a slide is named by its own id in the file (`p:sldId/@id`) and a thing by its shape id (`p:cNvPr/@id`).
- **The backend is the one store and the one door.** One engine store for each open deck (`openStore(readPptx(bytes).pkg)`), one change at a time. Every change, the person's or an agent's, is applied there and saved (`writePptx(packageForSave(...))`, as the engine saves) before it is answered as done. Export is that same file. Each part no change touched keeps the bytes the file had, as the engine's writer alone would spell every slide again.
- **The person's edit goes to the backend as what they did to which thing**: "this shape now has this text", "this shape is here, this size", "this slide is third". Named by the file's ids, never as the engine's operations. The backend applies it to its store, in order.
- **A window is a copy that follows.** After each change the backend sends what changed (`diffPackages`), and the window takes it as the engine's own reload-in-place does, outside the person's Undo. The text being typed and the thing being dragged are kept until the gesture ends.
- **Newest wins on the same thing**, by the backend's order. Two changes to different things on one slide both hold.
- **The person's Undo is their own**, kept by Slides through the engine's hook for it (`EditorCollaborationSession.undo`). Each gesture keeps the thing as it was before and after. Undo puts the "before" back by the file's id, if the thing is still as the gesture left it; if an agent changed it since, Undo is refused and says so. An agent's change is never in the person's Undo.
- **Agents act in the backend, on the same store** (`createAutomationHost` over it, never a store of their own, and outside any undo history). A tool names slides and things by the file's ids and carries what it read of them (the engine's fingerprint of the slide); it is refused whole when that slide changed meanwhile, so the person typing on slide 1 doesn't refuse an agent on slide 5. Tools: list, create and import decks, outline, read a slide, look (a picture of a slide, from a captured copy, with the fingerprint it shows), edit, comment and reply, save a version, export, show the person a slide. The skill (`skills/slides/SKILL.md`) is the cheat sheet.
- **Text is measured the same everywhere.** HarfBuzz (`harfbuzz.wasm`) and the fonts ship in `quark.json` `files`, and nothing is fetched. So the backend knows how a text box wraps, and an agent can size one. It wraps as PowerPoint does: each glyph's advance is rounded to 1/8 pt as PowerPoint lays text out, and Carlito, Liberation Sans, Serif and Mono keep the widths of Calibri, Arial, Times New Roman and Courier New. PowerPoint's kerning can still set a line up to about 1 pt wider, and a font with no matched face (Cambria among them: Caladea's widths are not its) much more, so `read` and `look` flag a box with less room than that. `scripts/powerpoint-check.sh` checks decks against real PowerPoint.
- **The window** has the slide list, the slide, presenter view with speaker notes, comments, versions with changed-slide marks, and Hand to agent. The slide is drawn and edited by EigenPal's surface (`createPptxEditor().attach`); its on-slide controls are re-themed by mapping its `--doc-*` tokens to Matter's roles, and everything around the slide is `@matter/ui`.
- **Versions** are kept at each hand-off and each export, and on the person's ask. `diffPackages` names changed parts; Slides maps them to slides, a shared theme or picture counting for every slide that uses it.
- **Comments** are anchored to a slide's id and a thing's id, or a region of the slide, on a version, so a moved slide keeps its comments.

## To be settled while building

- PDF export: from the slides' pictures, or through LibreOffice where it is installed.
- Which fonts ship, and the list the skill gives agents as safe in both PowerPoint and Google Slides.
- How a deck on disk relates to its copy in Slides: import and export only, or also "save back to this file".

## Limits, stated

- A native chart shows as a placeholder in Slides' window, and effects are not drawn there. PowerPoint shows both as they are.
- Google Slides turns charts into pictures and swaps fonts it doesn't have.
- An agent's change is not in the person's Undo.
- A failed write to disk followed by a retry of the same edit can answer done without the file written (`src/decks.ts`).
- When edits queued while offline go out and the first one's slide or thing was deleted in another window meanwhile, the later edits in that batch are dropped with it (`src/window-acts.ts`).
- Two exports of slide pictures into one folder at once, one waiting on the person's confirm, write the same names (`01.png`, `02.png`…): the one that writes last is what the folder keeps.
- `outline` names a text's Latin face, even where Japanese or Arabic text in it draws with its East Asian or complex-script face.
- The person's Undo doesn't take back a grouping, nor bring back a thing grouped or ungrouped since they changed it: the window offers no grouping, only agents group.
