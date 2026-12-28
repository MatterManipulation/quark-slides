# Slides

`.pptx` decks built on EigenPal's PPTX Editor engine in `engine/`. Code, types, Biome, and tests are the reference.

- **No agent-facing prose docs:** do not create or expand `AGENTS.md`, `DESIGN.md`, or internal `docs/` maps or checklists without checking with Alex first.

## Working here

- With npm 12+ and `~/.matter/bin` on `PATH`: `npm install`, then `matter-quark check` and `npx biome check .` (`matter-quark link` after installs or Matter updates). Kit docs live under `node_modules/@matter/sdk/.kit/docs/` (`quark-contract.md`, `building-quarks.md`).
- **Never run tests via installed Matter's `vitest` or `matter-quark test`** (spawning `process.execPath` starts installed Matter). Run on system Node: `NODE_OPTIONS=--max-old-space-size=8192 node node_modules/vitest/.kit/vitest.mjs run`.
- **Throwaway Matter only:** `home=$(matter-quark home)`, start Matter with `MATTER_HOME="$home"`, then `MATTER_HOME="$home" "$home/bin/matter-quark" dev` and `"$home/bin/matter-quark" mcp`. Never touch `~/.matter` or the person's Matter; stop only processes you started, by PID; never print secrets.
- **PowerPoint verification:** run `scripts/powerpoint-check.sh -m <ssh-host> [-o out] deck.pptx…` after text measuring, line breaking, font, or text-box write changes.

## Non-obvious traps

- `engine/` is mapped via `tsconfig.json` `paths` (`@eigenpal/ooxml-core`). `biome.json` turns off formatting/style rules for `engine/`, and `noUncheckedIndexedAccess` is off repo-wide because of `engine/`. Make needed engine edits directly in `engine/` (no upstream merges).
- HarfBuzz is `vendor/harfbuzzjs-1.6.4-matter.1.tgz` (`harfbuzz.wasm` and fonts live in `quark.json`'s `files`). The window is one bundle: no workers, lazy chunks, or network fetches.
- Saves use `writePptx(packageForSave(…))` / `writeKeeping` so untouched OOXML parts stay byte-for-byte identical.
- Never persist engine node IDs — use `p:sldId/@id` for slides and `p:cNvPr/@id` for elements. Agent edits guard by slide fingerprint (`canonicalFingerprint`).
- Keep Ecma shape files byte for byte with their license notice.

## Git and publishing

- Work on a branch; commit locally, push only when asked. Keep tool descriptions, failure guidance, and `skills/` updated with behavior changes.
- `MatterManipulation/quarks` pins a commit: raise `version`, merge to `main`, then move the pin.
