// The slide list's acts as the person's edits, each with what puts it back. Every step
// carries what it expects of the deck, so Undo is refused when someone changed it since.
import { openStore } from "../engine/core/src/automation/commands/open-store.ts";
import { createStoreAutomationHost } from "../engine/core/src/automation/server-host.ts";
import { type PptxPackage, presentationInfo } from "../engine/core/src/store/index.ts";
import type { PersonEdit } from "../src/model.js";
import { slideMark } from "../src/person-edits.js";

export interface Steps {
  readonly forward: readonly PersonEdit[];
  readonly back: readonly PersonEdit[];
}

const order = (pkg: PptxPackage) => presentationInfo(pkg).slides.map((slide) => slide.sldId);

/** The moves that take `from`'s order to `to`'s, each with where it expects its slide, and so
 * each refused when the deck moved meanwhile. */
export function movesFrom(from: readonly string[], to: readonly string[]): PersonEdit[] {
  const now = [...from];
  const out: PersonEdit[] = [];
  to.forEach((slide, at) => {
    const was = now.indexOf(slide);
    if (was === at || was < 0) return;
    out.push({ kind: "move", slide, to: at, expect: was });
    now.splice(was, 1);
    now.splice(at, 0, slide);
  });
  return out;
}

/** Deletes `gone` from the deck as `shown` has it, each expecting the slide as it is there;
 * back brings each to where it was. */
export function deleteSteps(shown: PptxPackage, gone: readonly string[]): Steps {
  const ids = order(shown);
  const forward: PersonEdit[] = gone.map((slide) => {
    const mark = slideMark(shown, slide);
    return { kind: "delete", slide, ...(mark ? { expect: mark } : {}) };
  });
  const back: PersonEdit[] = gone
    .map((slide) => ({ slide, at: ids.indexOf(slide) }))
    .sort((a, b) => a.at - b.at)
    .map(({ slide, at }) => ({ kind: "restore", slide, at }));
  return { forward, back };
}

/** Duplicates `from` as new slide ids. A try on a copy of `shown` tells what each copy looks
 * like once completed (new `creationId`, table markers and copied notes included), so back
 * deletes each copy only while it still is: changed since, Undo is refused. */
export function duplicateSteps(shown: PptxPackage, from: readonly string[]): Steps {
  const taken = new Set(order(shown));
  const tried = openStore(shown);
  const host = createStoreAutomationHost(tried);
  const made = from.map((slide) => {
    const before = order(tried.package);
    const done = host.execute({
      operations: [
        { op: "getSlide", key: { id: slide } },
        { op: "duplicateSlide", slide: { result: 0 } },
      ],
    });
    const copy = done.ok ? order(tried.package).find((id) => !before.includes(id)) : undefined;
    return {
      slide,
      as: freeSlideId(taken),
      mark: copy ? slideMark(tried.package, copy) : slideMark(shown, slide),
    };
  });
  return {
    forward: made.map(({ slide, as }) => ({ kind: "duplicate", slide, as })),
    back: made.map(({ as, mark }) => ({
      kind: "delete",
      slide: as,
      ...(mark ? { expect: mark } : {}),
    })),
  };
}

/** Adds a slide of the deck's first layout at its end, as a new slide id. Back deletes it only
 * while it is still as added, which a try on a copy of `shown` tells. */
export function addSteps(shown: PptxPackage): Steps {
  const ids = order(shown);
  const as = freeSlideId(new Set(ids));
  const tried = openStore(shown);
  const done = createStoreAutomationHost(tried).execute({ operations: [{ op: "addSlide" }] });
  const made = done.ok ? order(tried.package).find((id) => !ids.includes(id)) : undefined;
  const mark = made ? slideMark(tried.package, made) : undefined;
  return {
    forward: [{ kind: "add", as }],
    back: [{ kind: "delete", slide: as, ...(mark ? { expect: mark } : {}) }],
  };
}

/** A slide id no slide has: PowerPoint's range, 256 up to 2^31 − 1, picked at random so two
 * windows don't take one. */
const freeSlideId = (taken: Set<string>) => {
  for (;;) {
    const id = String(256 + Math.floor(Math.random() * (2 ** 31 - 257)));
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
};
