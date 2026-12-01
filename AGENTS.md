# Slides

A quark for Matter: decks agents make and the person directs, kept as `.pptx`, with EigenPal's PPTX Editor engine cloned into `engine/` and changed there. `DESIGN.md` says what it is for, what was decided and how it is built: read it first.

## How we work

The standards are `node_modules/@matter/sdk/.kit/docs/building-quarks.md`; the contract is `quark-contract.md` beside it, and `matter_quark_guide` is the guide Matter's agent reads. Read the standards before changing code, tests, UI or text, and their Reviewing section before reviewing.

The bar for Slides is polished: every surface a change touches is looked at in a throwaway Matter, in every state, dark and light, narrow and wide; it looks like Matter, not EigenPal; and what a tool call leaves in a conversation is read by watching an agent use the tools.

## Working here

- With npm 12 or later (Matter's own is in `<Matter home>/kit/<sha>/bin`) and the installed Matter's `bin` on PATH (`~/.matter/bin` by default): `npm install`, then `matter-quark check` and `npx biome check .`. `matter-quark link` after an npm install or a Matter update.
- **Tests never run on an installed Matter's kit**: its `vitest` and `matter-quark test` run Matter's own binary, and a test that spawns `process.execPath` would start that Matter. Run them on the system's Node instead, which `runQuark` then uses for the quark's processes: `NODE_OPTIONS=--max-old-space-size=8192 node node_modules/vitest/.kit/vitest.mjs run` (the engine's paint fuzz needs the heap).
- The kit is under `node_modules/@matter/<package>/.kit/` (the test API is `@matter/testing/.kit/api.ts`).
- Run it in a throwaway Matter, never your own: `home=$(matter-quark home)`, start Matter on it (Linux: `MATTER_HOME="$home" matter`), then `MATTER_HOME="$home" "$home/bin/matter-quark" dev` installs each change, and `"$home/bin/matter-quark" mcp` reaches its tools. Stop what you started by its own process and remove the home when done.
- The engine's source is `engine/`, built with the rest of the quark: `tsconfig.json`'s `paths` point `@eigenpal/ooxml-core` there, and Vitest reads them. `engine/package.json` declares the engine's modules free of side effects but its CSS, as upstream's did, so a bundle drops what isn't reached. Its tests sit beside its code in `__tests__/`; `engine/fixtures/` holds upstream's fixture builder and decks. `biome.json` turns the formatter, import sorting and the style rules off for `engine/`, so it stays diffable with upstream.
- `noUncheckedIndexedAccess` is off in `tsconfig.json`, for the whole project: `engine/` was written without it (934 errors with it on), and the kit can't turn it off for one folder alone.
- HarfBuzz is `vendor/harfbuzzjs-1.6.4-matter.1.tgz`, harfbuzzjs changed so the window's build can bundle it and so its `harfbuzz.wasm` loads from the package's `files` (`THIRD-PARTY-NOTICES.md` lists the changes). `src/text.ts` loads it and the fonts there.
- **Checking against real PowerPoint**: `scripts/powerpoint-check.sh -m host [-o out] deck.pptx…` copies decks to a Windows machine with PowerPoint over SSH (`-m`, an `ssh` destination such as `windows-pc`; it works in `%USERPROFILE%\slides-check` there and removes what it made) and brings back, into a fresh `<out>/<run>/` folder each run, PowerPoint's picture of each slide and each text box's lines, fonts and autofit in `<deck>.facts.json`; then it prints each text box or cell whose lines Slides breaks differently (`scripts/powerpoint-lines.ts`, past trailing spaces) and a verdict per deck, `lines that differ: N`. Run it after any change to text measuring, line breaking, fonts or what the tools write into text boxes, on decks that use the faces touched, and compare its pictures with `look`'s.
- `assets/blank.pptx` is a new deck's file: upstream's fixture builder made it with six layouts (Title Slide, Title and Content, Section Header, Two Content, Title Only, Blank), 16:9, Calibri, slide numbers, date and footer.

## Where things are

- `src/service.ts` is the contract: `Decks`, what the window reads (the library, a deck's bytes as its store opened them, the live feed of its commits); `Pages`, the pictures Matter's page draws; `Tools`, what agents call.
- `src/decks.ts` opens each deck's file as the engine's one store and agents' host for the run, and is the one door every change takes (`commit`). `src/package-bytes.ts` writes the file. `src/reads.ts` is what agents read, `src/comments.ts` the comments, `src/export.ts` an export, `src/look.ts` a picture of a slide, `src/tools.ts` the tools.
- `ui/` is the window: the decks (`DecksPlace.tsx`), a deck (`DeckPlace.tsx`, with the slide list, the stage, comments, versions and notes beside it), the slide show and presenter view (`Present.tsx`), a held deck's tile (`DeckGluon.tsx`), tool-call cards (`SlideCard.tsx`), and the Controller, which draws the pictures agents ask for. The person's edits go out through `replica.ts` and `outbox.ts`.
- `skills/slides/SKILL.md` is what agents read before making a deck.
- `engine/` is the engine: `core` (PresentationML read and write, the cascade, layout, paint, the automation host and the editor) on `ooxml-core` (zip, XML, DrawingML).

## What it keeps to

- **The deck is a `.pptx` file**, `decks/<id>/deck.pptx` in the data folder, with each version beside it (`v<n>.pptx`); names, versions and comments are in `library.json`. Nothing kept names an engine node id: a slide is its `p:sldId/@id`, a thing its `p:cNvPr/@id`.
- **One store and one door.** Each open deck has one engine store this run, and every change runs through `commit` in the library's lane: the engine's operations through the store's `transact`, the file written before the change is answered. Agents act through `createAutomationHost` over that store, with no undo history.
- **The file keeps what nothing changed.** A save is `writePptx(packageForSave(…))` with each part that no change touched as the file had it, byte for byte (`writeKeeping`): the engine's writer alone spells every slide again.
- **An agent's edit is guarded by what it read**: each slide's fingerprint (`canonicalFingerprint` of its part). A change to another slide refuses nothing.
- **Carry only what Slides uses.** Engine code nothing reaches is deleted, with its tests. Ecma's shape files stay byte for byte, their notice kept.
- **Nothing is fetched.** HarfBuzz and the fonts are `quark.json`'s `files`. The window is one bundle: no workers, no chunks loaded later.
- **A change the engine needs is made in `engine/`**, with a test. No merges from upstream.

## Publishing

`main` is what people install. Matter offers an update whenever `main` changes, whatever `version` says: raise the version in the push that publishes.
