// What Matter's palette finds of Slides' library: every deck by name first, then every slide
// by its text, opening the deck at that slide. "Import a deck…" and "New deck" are commands
// (`src/service.ts`), with no shortcuts.
import { readFile } from "node:fs/promises";
import { PALETTE_LIMITS, type PaletteEntry } from "@matter/sdk";
import { Palette } from "@matter/sdk/backend";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { readPptx } from "../engine/core/src/store/index.ts";
import { views } from "../ui/views.js";
import { deckFile, type Open } from "./decks.js";
import { SlidesLibrary } from "./library.js";
import {
  type CommentRecord,
  type DeckRecord,
  type Library,
  newestFirst,
  UNTITLED,
} from "./model.js";
import { type SlideText, slidesTextOf } from "./reads.js";

const clean = (text: string) =>
  text
    .replace(/\s|\p{Cc}/gu, " ")
    .replace(/ +/g, " ")
    .trim();

/** `text` on one line within `max` characters, cut after a whole word with "…" (mid-word only
 * when its first word alone is longer), and what the cut left out. */
const cutLine = (text: string, max: number) => {
  const cleaned = clean(text);
  const points = Array.from(cleaned);
  if (points.length <= max) return { shown: cleaned, rest: "" };
  const room = points.slice(0, max - 1).join("");
  const space = room.lastIndexOf(" ");
  const kept = (points[max - 1] === " " ? room : space > 0 ? room.slice(0, space) : room).trimEnd();
  return { shown: `${kept}…`, rest: cleaned.slice(kept.length).trim() };
};

const oneLine = (text: string, max: number, empty = "") =>
  clean(text) ? cutLine(text, max).shown : empty;

const counted = (n: number, singular: string, plural: string) =>
  n === 1 ? `1 ${singular}` : `${n} ${plural}`;

const deckDetail = (
  deck: Readonly<DeckRecord>,
  comments: readonly Readonly<CommentRecord>[],
  slides: readonly SlideText[],
): string | undefined => {
  const slideCount = slides.length || deck.slideCount;
  const open = comments.filter(
    (comment) => comment.deck === deck.id && comment.status === "open",
  ).length;
  const parts: string[] = [];
  if (slideCount !== undefined) {
    parts.push(slideCount === 0 ? "Empty" : counted(slideCount, "slide", "slides"));
  }
  if (open > 0) parts.push(counted(open, "open comment", "open comments"));
  return parts.length ? oneLine(parts.join(" · "), PALETTE_LIMITS.detailChars) : undefined;
};

/** Splits overflow slide text into up to `PALETTE_LIMITS.keywords` chunks so Ctrl+K matches text
 * beyond what fits in `title` and `detail`. */
const slideKeywords = (text: string, alreadyShown: string): string[] | undefined => {
  const shown = alreadyShown.toLowerCase();
  const words = text
    .replace(/\s|\p{Cc}/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    const trimmed = current.trim();
    if (trimmed && !shown.includes(trimmed.toLowerCase())) chunks.push(trimmed);
    current = "";
  };
  for (const raw of words) {
    const word = Array.from(raw).slice(0, PALETTE_LIMITS.keywordChars).join("");
    if (shown.includes(word.toLowerCase())) continue;
    const candidate = current ? `${current} ${word}` : word;
    if (Array.from(candidate).length > PALETTE_LIMITS.keywordChars) {
      flush();
      if (chunks.length >= PALETTE_LIMITS.keywords) break;
      current = word;
    } else {
      current = candidate;
    }
  }
  if (chunks.length < PALETTE_LIMITS.keywords) flush();
  return chunks.length ? chunks.slice(0, PALETTE_LIMITS.keywords) : undefined;
};

const entryBytes = (entry: PaletteEntry) => Buffer.byteLength(JSON.stringify(entry), "utf8") + 1;

/** Builds Slides' palette index: decks by name (newest first), then each deck's slides by text,
 * bounded to `PALETTE_LIMITS.entries` and `PALETTE_LIMITS.bytes`. */
export function paletteOf(
  library: Readonly<Library>,
  slidesByDeck: ReadonlyMap<string, readonly SlideText[]>,
): PaletteEntry[] {
  const ordered = newestFirst(library.decks);
  const entries: PaletteEntry[] = [];
  let bytes = 2; // []
  const push = (entry: PaletteEntry): boolean => {
    if (entries.length >= PALETTE_LIMITS.entries) return false;
    const next = bytes + entryBytes(entry);
    if (next > PALETTE_LIMITS.bytes) return false;
    entries.push(entry);
    bytes = next;
    return true;
  };

  // Decks first, so every deck is reachable before slides fill the remaining slots.
  for (const deck of ordered) {
    const slides = slidesByDeck.get(deck.id) ?? [];
    const detail = deckDetail(deck, library.comments, slides);
    const entry: PaletteEntry = {
      id: oneLine(`deck:${deck.id}`, PALETTE_LIMITS.idChars),
      title: oneLine(deck.name, PALETTE_LIMITS.titleChars, UNTITLED),
      kind: "Deck",
      ...(detail ? { detail } : {}),
      target: Palette.open(views.deck, { id: deck.id }),
    };
    if (!push(entry)) return entries;
  }

  // Slides next, by their text, opening the deck at that exact slide.
  for (const deck of ordered) {
    const deckTitle = oneLine(deck.name, 60, UNTITLED);
    const slides = slidesByDeck.get(deck.id) ?? [];
    for (const slide of slides) {
      // A slide with no title is named by its words; the detail goes on where the name stopped.
      const named = cutLine(slide.title || slide.text, PALETTE_LIMITS.titleChars);
      const heading = named.shown || `Slide ${slide.number}`;
      const text = clean(slide.text);
      const titled = clean(slide.title);
      const rest = !titled
        ? named.rest
        : text.startsWith(titled)
          ? text.slice(titled.length).trim()
          : text;
      const prefix = `${deckTitle} · Slide ${slide.number}`;
      const detail = oneLine(rest ? `${prefix} — ${rest}` : prefix, PALETTE_LIMITS.detailChars);
      const keywords = slideKeywords(slide.text, `${heading} ${detail}`);
      const entry: PaletteEntry = {
        id: oneLine(`slide:${deck.id}:${slide.id}`, PALETTE_LIMITS.idChars),
        title: heading,
        kind: "Slide",
        detail,
        ...(keywords ? { keywords } : {}),
        target: Palette.open(views.deck, { id: deck.id, slide: slide.id }),
      };
      if (!push(entry)) return entries;
    }
  }
  return entries;
}

interface CachedSlides {
  readonly stamp: string;
  readonly slides: readonly SlideText[];
}

const stampOf = (deck: Readonly<DeckRecord>) =>
  `${deck.updatedAt ?? deck.at}:${deck.slideCount ?? ""}:${deck.versions.length}`;

/** Publishes Slides' palette index in the background, after start and once library changes pause,
 * caching each deck's extracted slide texts until that deck changes. */
export const publishPalette = (open: Open) =>
  Effect.gen(function* () {
    const { store, folder } = yield* SlidesLibrary;
    const cache = yield* Ref.make<ReadonlyMap<string, CachedSlides>>(new Map());

    const readDeckSlides = Effect.fn(function* (deck: Readonly<DeckRecord>) {
      const stamp = stampOf(deck);
      const cached = (yield* Ref.get(cache)).get(deck.id);
      if (cached && cached.stamp === stamp) return cached.slides;
      const live = (yield* Ref.get(open.decks)).get(deck.id);
      let slides: readonly SlideText[] = [];
      if (live) {
        slides = slidesTextOf(live.store.package);
      } else {
        const bytes = yield* Effect.tryPromise(() => readFile(deckFile(folder(deck.id)))).pipe(
          Effect.catch(() => Effect.succeed(undefined)),
        );
        if (bytes) {
          const parsed = readPptx(new Uint8Array(bytes));
          if (parsed.ok) slides = slidesTextOf(parsed.pkg);
        }
      }
      yield* Ref.update(cache, (all) => new Map(all).set(deck.id, { stamp, slides }));
      return slides;
    });

    const publish = Effect.fn(function* (library: Readonly<Library>) {
      const liveIds = new Set(library.decks.map((deck) => deck.id));
      yield* Ref.update(cache, (all) => {
        const next = new Map(all);
        for (const id of next.keys()) if (!liveIds.has(id)) next.delete(id);
        return next;
      });
      const slidesByDeck = new Map<string, readonly SlideText[]>();
      // Decks take their entries first, so only the newest ones' slides fit: the rest aren't read.
      let room = PALETTE_LIMITS.entries - library.decks.length;
      for (const deck of newestFirst(library.decks)) {
        if (room <= 0) break;
        const slides = yield* readDeckSlides(deck);
        slidesByDeck.set(deck.id, slides);
        room -= slides.length;
      }
      yield* Palette.publish(paletteOf(library, slidesByDeck)).pipe(
        Effect.catch((refused) =>
          Effect.logWarning("The palette's index was refused").pipe(
            Effect.annotateLogs({ code: refused.code }),
          ),
        ),
      );
    });

    yield* store.changes.pipe(
      Stream.debounce("1 second"),
      Stream.runForEach(publish),
      Effect.forkScoped,
    );
  });
