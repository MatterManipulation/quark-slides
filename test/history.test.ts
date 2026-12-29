import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { changedSlides } from "../src/decks.js";
import { Tools } from "../src/service.js";
import { edit, fill, fixture, layoutId, slides } from "./support.js";

it.effect(
  "versions name the slides changed since the one before",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Review" });
      const layout = layoutId(made.layouts, "Title and Content");
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layout },
        { op: "addSlide", layoutId: layout },
        { op: "addSlide", layoutId: layout },
      ]);
      const ids = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides.map(
        (slide) => slide.id,
      );
      const [a, b, c] = ids;
      if (!a || !b || !c) throw new Error("Three slides were added");
      const first = yield* quark.agent.call(Tools.saveVersion, { deck: made.deck, note: "Three" });
      expect(first).toMatchObject({ version: 2 });
      expect([...first.changedSlides].sort()).toEqual([...ids].sort());
      yield* fill(quark, made.deck, b, "Only this one");
      const second = yield* quark.agent.call(Tools.saveVersion, { deck: made.deck, note: "Two" });
      expect(second).toMatchObject({ version: 3, changedSlides: [b] });
      // A theme's colour is every slide's: each one draws with it.
      yield* edit(quark, made.deck, [
        { op: "getSlide", key: { id: a } },
        { op: "setThemeColor", owner: { result: 0 }, slot: "accent1", color: "#C00000" },
      ]);
      const third = yield* quark.agent.call(Tools.saveVersion, { deck: made.deck, note: "Red" });
      expect([...third.changedSlides].sort()).toEqual([...ids].sort());
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

/** A four-slide deck's parts, and some of them written anew. */
const parts = unzipSync(readFileSync(fixture("slide-structure.pptx")));
const written = (name: string, from: string | RegExp, to: string) => ({
  [name]: strToU8(strFromU8(parts[name]).replace(from, to)),
});
const slideIds = () => {
  const read = readPptx(zipSync(parts));
  if (!read.ok) throw new Error("The deck reads");
  return presentationInfo(read.pkg).slides.map((slide) => slide.sldId);
};
/** `zip` with `label` run on the directory record of each entry whose name starts as `which`. */
const mislabelled = (
  zip: Uint8Array,
  which: string,
  label: (view: DataView, record: number) => void,
) => {
  const view = new DataView(zip.buffer);
  let record = view.getUint32(zip.length - 6, true);
  while (view.getUint32(record, true) === 0x02014b50) {
    const end = record + 46 + view.getUint16(record + 28, true);
    if (strFromU8(zip.subarray(record + 46, end)).startsWith(which)) label(view, record);
    record = end + view.getUint16(record + 30, true) + view.getUint16(record + 32, true);
  }
  return zip;
};

it("listing a version's changed slides reads only the parts that differ", () => {
  // Slide three is packed in a way nothing reads, so a deck read whole is refused.
  const file = (more: typeof parts) =>
    mislabelled(zipSync({ ...parts, ...more }), "ppt/slides/slide3.xml", (view, record) =>
      view.setUint16(record + 10, 99, true),
    );
  expect(readPptx(file({})).ok).toBe(false);
  const second = file(written("ppt/slides/slide2.xml", "Title", "Totle"));
  expect(changedSlides(file({}), second)).toEqual([slideIds()[1]]);
  expect(changedSlides(file({}), file({}))).toEqual([]);
});

it("a deck with a part name too long to write again still lists the slide a version changed", () => {
  // Each space is written as three letters, which takes the name past what a zip holds.
  const long = { [`customXml/${"a b".repeat(15_000)}.xml`]: strToU8("<a/>") };
  const file = (more: typeof parts) => zipSync({ ...parts, ...long, ...more });
  expect(readPptx(file({})).ok).toBe(true);
  const second = file(written("ppt/slides/slide2.xml", "Title", "Totle"));
  expect(changedSlides(file({}), second)).toEqual([slideIds()[1]]);
});

const types = "[Content_Types].xml";
const { "ppt/presentation.xml": main, "ppt/_rels/presentation.xml.rels": mainRels } = parts;
it.each([
  [
    "whose zip has no checksums",
    {},
    (zip: Uint8Array) =>
      mislabelled(zip, "", (view, record) => view.setUint32(record + 16, 0, true)),
  ],
  [
    "whose slides have a general type",
    written(types, /[^"]*presentationml\.slide\+xml/g, "application/xml"),
  ],
  [
    "whose main part has another name",
    {
      ...written(types, "/ppt/presentation.xml", "/ppt/main.xml"),
      ...written("_rels/.rels", "ppt/presentation.xml", "ppt/main.xml"),
      "ppt/main.xml": main,
      "ppt/_rels/main.xml.rels": mainRels,
    },
  ],
])("a deck %s still lists every slide a theme change changed", (_, own, as = (zip) => zip) => {
  const file = (more: typeof parts) => as(zipSync({ ...parts, ...own, ...more }));
  const themed = file(
    written("ppt/theme/theme1.xml", /srgbClr val="....../, 'srgbClr val="123456'),
  );
  expect(slideIds()).toHaveLength(4);
  expect(changedSlides(file({}), themed)).toEqual(slideIds());
});

it.effect(
  "a comment stays on its slide and thing when the slide moves",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Moves" });
      const layout = layoutId(made.layouts, "Title Only");
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layout },
        { op: "addSlide", layoutId: layout },
      ]);
      const [, second] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!second) throw new Error("Two slides were added");
      const [title] = (yield* quark.agent.call(Tools.read, { deck: made.deck, slide: second.id }))
        .things;
      if (!title) throw new Error("The slide has its title");
      const { comment } = yield* quark.agent.call(Tools.comment, {
        deck: made.deck,
        slide: second.id,
        thing: title.id,
        body: "Shorter, please.",
      });
      yield* edit(quark, made.deck, [
        { op: "getSlide", key: { id: second.id } },
        { op: "moveSlide", slide: { result: 0 }, index: 0 },
      ]);
      expect((yield* quark.agent.call(Tools.comments, { deck: made.deck })).comments).toMatchObject(
        [{ id: comment, slide: second.id, slideNumber: 1, thing: title.id, status: "open" }],
      );
      yield* quark.agent.call(Tools.reply, { comment, body: "Done." });
      yield* quark.agent.call(Tools.reply, { comment, resolve: true });
      expect((yield* quark.agent.call(Tools.comments, { deck: made.deck })).comments).toEqual([]);
      expect(
        (yield* quark.agent.call(Tools.comments, { deck: made.deck, include: "all" })).comments,
      ).toMatchObject([{ id: comment, status: "resolved", replies: [{ body: "Done." }] }]);
      // A thing the slide doesn't have is refused, as is a slide the deck doesn't have.
      const noThing = yield* Effect.flip(
        quark.agent.call(Tools.comment, {
          deck: made.deck,
          slide: second.id,
          thing: "999",
          body: "x",
        }),
      );
      expect(noThing).toMatchObject({ _tag: "THING_NOT_FOUND" });
      const noSlide = yield* Effect.flip(
        quark.agent.call(Tools.comment, { deck: made.deck, slide: "1", body: "x" }),
      );
      expect(noSlide).toMatchObject({ _tag: "SLIDE_NOT_FOUND" });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "an edit is all or nothing, and refused whole when a slide it read has changed",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Edits" });
      const layout = layoutId(made.layouts, "Title Only");
      // The second operation names a slide the deck doesn't have: the first adds nothing.
      const refused = yield* Effect.flip(
        edit(quark, made.deck, [
          { op: "addSlide", layoutId: layout },
          { op: "getSlide", key: { id: "4242" } },
        ]),
      );
      expect(refused).toMatchObject({ _tag: "EDIT_REFUSED", operation: 1 });
      expect((yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides).toEqual([]);
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layout },
        { op: "addSlide", layoutId: layout },
      ]);
      const [one, two] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!one || !two) throw new Error("Two slides were added");
      // Slide one changes after it was read: an edit that read it is refused, and one that read
      // only slide two goes ahead, as slide two is as it was read.
      yield* fill(quark, made.deck, one.id, "Changed meanwhile");
      const stale = yield* Effect.flip(
        quark.agent.call(Tools.edit, {
          deck: made.deck,
          read: [{ slide: one.id, fingerprint: one.fingerprint }],
          operations: [
            { op: "getSlide", key: { id: one.id } },
            { op: "setSlideHidden", slide: { result: 0 }, hidden: true },
          ],
        }),
      );
      expect(stale).toMatchObject({ _tag: "SLIDE_CHANGED", slide: one.id });
      const other = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: [{ slide: two.id, fingerprint: two.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: two.id } },
          { op: "setSlideHidden", slide: { result: 0 }, hidden: true },
        ],
      });
      expect(other.changedSlides.map((slide) => slide.id)).toEqual([two.id]);
      expect(other.changedSlides[0]?.fingerprint).not.toBe(two.fingerprint);
      const now = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      expect(now.map((slide) => slide.hidden ?? false)).toEqual([false, true]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a slide fingerprint includes speaker notes, so a second notes edit from one read is refused",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Notes" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Only") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");
      const firstRead = yield* quark.agent.call(Tools.read, { deck: made.deck, slide: slide.id });

      // First notes edit from firstRead succeeds and moves the fingerprint.
      const firstEdit = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: [{ slide: slide.id, fingerprint: firstRead.fingerprint }],
        operations: [
          { op: "getSlide", key: { id: slide.id } },
          { op: "setSlideNotes", slide: { result: 0 }, text: "First note" },
        ],
      });
      const afterFirst = firstEdit.changedSlides.find((each) => each.id === slide.id)?.fingerprint;
      expect(afterFirst).toBeDefined();
      expect(afterFirst).not.toBe(firstRead.fingerprint);

      // A second notes edit reusing the stale fingerprint is refused.
      expect(
        yield* Effect.flip(
          quark.agent.call(Tools.edit, {
            deck: made.deck,
            read: [{ slide: slide.id, fingerprint: firstRead.fingerprint }],
            operations: [
              { op: "getSlide", key: { id: slide.id } },
              { op: "setSlideNotes", slide: { result: 0 }, text: "Overwrite" },
            ],
          }),
        ),
      ).toMatchObject({ _tag: "SLIDE_CHANGED", slide: slide.id });

      // Editing existing notes again with the updated fingerprint moves the fingerprint again.
      const secondEdit = yield* quark.agent.call(Tools.edit, {
        deck: made.deck,
        read: [{ slide: slide.id, fingerprint: afterFirst ?? "" }],
        operations: [
          { op: "getSlide", key: { id: slide.id } },
          { op: "setSlideNotes", slide: { result: 0 }, text: "Second note" },
        ],
      });
      const afterSecond = secondEdit.changedSlides.find(
        (each) => each.id === slide.id,
      )?.fingerprint;
      expect(afterSecond).not.toBe(afterFirst);
      expect(
        yield* Effect.flip(
          quark.agent.call(Tools.edit, {
            deck: made.deck,
            read: [{ slide: slide.id, fingerprint: afterFirst ?? "" }],
            operations: [
              { op: "getSlide", key: { id: slide.id } },
              { op: "setSlideNotes", slide: { result: 0 }, text: "Stale again" },
            ],
          }),
        ),
      ).toMatchObject({ _tag: "SLIDE_CHANGED", slide: slide.id });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "a comment on a slide added since the last version keeps a version that contains that slide",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "Anchored" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Only") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");

      const first = yield* quark.agent.call(Tools.comment, {
        deck: made.deck,
        slide: slide.id,
        body: "Check this new slide.",
      });
      expect(first.version).toBe(2);
      const versionBytes = new Uint8Array(
        yield* Effect.promise(() =>
          readFile(join(quark.dataDir, "decks", made.deck, `v${first.version}.pptx`)),
        ),
      );
      const parsed = readPptx(versionBytes);
      if (!parsed.ok) throw new Error("Kept version should parse");
      expect(presentationInfo(parsed.pkg).slides.map((each) => each.sldId)).toContain(slide.id);

      // A second comment without further edits reuses that kept version.
      const second = yield* quark.agent.call(Tools.comment, {
        deck: made.deck,
        slide: slide.id,
        body: "One more note.",
      });
      expect(second.version).toBe(first.version);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "reply answers and resolves a comment in one call",
  () =>
    Effect.gen(function* () {
      const quark = yield* slides();
      const made = yield* quark.agent.call(Tools.create, { name: "One act" });
      yield* edit(quark, made.deck, [
        { op: "addSlide", layoutId: layoutId(made.layouts, "Title Only") },
      ]);
      const [slide] = (yield* quark.agent.call(Tools.outline, { deck: made.deck })).slides;
      if (!slide) throw new Error("A slide was added");
      const { comment } = yield* quark.agent.call(Tools.comment, {
        deck: made.deck,
        slide: slide.id,
        body: "Fix the title.",
      });

      expect(
        yield* quark.agent.call(Tools.reply, { comment, body: "Done.", resolve: true }),
      ).toEqual({ comment, status: "resolved", replies: 1 });
      expect(
        (yield* quark.agent.call(Tools.comments, { deck: made.deck, include: "all" })).comments,
      ).toMatchObject([{ id: comment, status: "resolved", replies: [{ body: "Done." }] }]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
