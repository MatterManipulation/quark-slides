import { ActionMenu, useActionMenu } from "@matter/ui";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { CommentIcon } from "../icons.js";
import type { OpenDeck } from "../open-deck.js";
import { type ListedSlide, slideGroups, Thumbnail } from "../SlideList.js";
import { openComments } from "../words.js";
import { useStill } from "./still.js";

/** How long a swipe rests before the slide it stopped at is the one shown. */
const REST_MS = 120;

/** Hears a scroller's scrolling, and calls `rested` once it stops. */
function useRest(rested: () => void) {
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const rest = useEffectEvent(rested);
  useEffect(() => () => clearTimeout(resting.current), []);
  return () => {
    clearTimeout(resting.current);
    resting.current = setTimeout(rest, REST_MS);
  };
}

/** Whether `at` is in its scroller's sight or a screen from it: what is farther is drawn by
 * nothing, however long the deck. */
function useNear(at: RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = at.current;
    if (!element) return;
    const watched = new IntersectionObserver(
      (entries) => setNear(entries.at(-1)?.isIntersecting ?? false),
      { root: element.closest(".slides-scroll"), rootMargin: "100%" },
    );
    watched.observe(element);
    return () => watched.disconnect();
  }, [at]);
  return near;
}

/** A slide's picture, as wide as its place, drawn while it is near, and not again while `still`. */
function Picture({ open, slide, still }: { open: OpenDeck; slide: ListedSlide; still: boolean }) {
  const frame = useRef<HTMLSpanElement>(null);
  const near = useNear(frame);
  const drawn = useStill(slide.key, still);
  return (
    <span ref={frame} className="slides-picture">
      {near && (
        <Thumbnail
          open={open}
          index={slide.index}
          id={slide.id}
          drawn={drawn}
          hidden={slide.hidden}
        />
      )}
    </span>
  );
}

const ratioOf = (ratio: number) => ({ "--slides-ratio": ratio }) as CSSProperties;

/** What can be done to a slide from its place in the column. */
export interface SlideActs {
  comment(slide: ListedSlide): void;
  /** Puts it before the slide now at `to`, as the desk's drag does. */
  move(id: string, to: number): void;
  duplicate(id: string): void;
  remove(id: string): void;
}

/** The deck: its slides under each other, as wide as the page. A tap has one alone, a hold its
 * menu. */
export function Column({
  open,
  slides,
  ratio,
  current,
  away,
  shown,
  arriving,
  still,
  at,
  acts,
  onOpen,
  onRest,
}: {
  open: OpenDeck;
  slides: readonly ListedSlide[];
  ratio: number;
  current: number;
  /** One slide is alone over it. */
  away: boolean;
  /** Which showing of a slide, by an agent, is the last. */
  shown: string | undefined;
  /** The slide the deck is come to at, as from presenting, while it is asked for. */
  arriving: string | undefined;
  /** One is being edited over it. */
  still: boolean;
  at: RefObject<HTMLOListElement | null>;
  acts: SlideActs;
  onOpen(index: number): void;
  /** It was scrolled, and stopped. */
  onRest(): void;
}) {
  const scrolled = useRest(onRest);
  // The slide shown last, or asked for from elsewhere, is in sight.
  useLayoutEffect(() => {
    void shown;
    if (!away) at.current?.children[current]?.scrollIntoView?.({ block: "nearest" });
  }, [current, away, shown, at]);
  // Come to at a slide, the deck has it at the top: the one the person is at, not only in sight.
  const arrived = slides.findIndex(({ id }) => id === arriving);
  useLayoutEffect(() => {
    const list = at.current;
    const slide = list?.children[arrived];
    if (list && slide)
      list.scrollTop += slide.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, [arrived, at]);
  return (
    <ol
      ref={at}
      className="slides-column slides-scroll"
      aria-label="Slides"
      inert={away}
      style={ratioOf(ratio)}
      onScroll={scrolled}
    >
      {slides.map((slide) => (
        <ColumnSlide
          key={slide.id}
          open={open}
          slide={slide}
          last={slides.length - 1}
          still={still}
          acts={acts}
          onOpen={() => onOpen(slide.index)}
        />
      ))}
    </ol>
  );
}

function ColumnSlide({
  open,
  slide,
  last,
  still,
  acts,
  onOpen,
}: {
  open: OpenDeck;
  slide: ListedSlide;
  /** Where the last slide is. */
  last: number;
  still: boolean;
  acts: SlideActs;
  onOpen(): void;
}) {
  const menu = useActionMenu();
  const name = `Slide ${slide.index + 1}`;
  return (
    <li>
      <button
        {...menu.target}
        type="button"
        className="slides-column-slide"
        aria-label={`${name}${slide.hidden ? ", hidden" : ""}${slide.comments ? `, ${openComments(slide.comments)}` : ""}`}
        data-arrived={slide.arrived || undefined}
        onClick={onOpen}
      >
        <Picture open={open} slide={slide} still={still} />
        {slide.comments > 0 && (
          <span className="slides-column-comments" aria-hidden="true">
            <CommentIcon className="slides-glyph-12" />
            {slide.comments}
          </span>
        )}
      </button>
      <ActionMenu
        menu={menu}
        label={`Options for ${name}`}
        name={name}
        groups={[
          [
            {
              label: "Comment on this slide",
              icon: "conversation",
              onSelect: () => acts.comment(slide),
            },
          ],
          [
            {
              label: "Move up",
              icon: "arrowUp",
              disabled: slide.index === 0,
              onSelect: () => acts.move(slide.id, slide.index - 1),
            },
            {
              label: "Move down",
              icon: "arrowDown",
              disabled: slide.index === last,
              onSelect: () => acts.move(slide.id, slide.index + 2),
            },
          ],
          ...slideGroups({
            many: false,
            only: last === 0,
            onDuplicate: () => acts.duplicate(slide.id),
            onDelete: () => acts.remove(slide.id),
          }),
        ]}
      />
    </li>
  );
}

/** One slide alone, as wide as the page, and the next a swipe away: `children`, the live slide,
 * is in the place of the one shown; the others are pictures. */
export function Pager({
  open,
  slides,
  ratio,
  current,
  still,
  go,
  children,
}: {
  open: OpenDeck;
  slides: readonly ListedSlide[];
  ratio: number;
  current: number;
  /** The one shown is being edited: the pictures wait until it is done. */
  still: boolean;
  go(index: number): void;
  children: ReactNode;
}) {
  const pager = useRef<HTMLDivElement>(null);
  const shown = () => {
    const at = pager.current;
    return at?.clientWidth ? Math.round(at.scrollLeft / at.clientWidth) : current;
  };
  useLayoutEffect(() => {
    const at = pager.current;
    if (at?.clientWidth && Math.round(at.scrollLeft / at.clientWidth) !== current)
      at.scrollLeft = current * at.clientWidth;
  }, [current]);
  const scrolled = useRest(() => {
    if (shown() !== current) go(shown());
  });
  return (
    <div
      ref={pager}
      className="slides-pager slides-scroll"
      style={ratioOf(ratio)}
      onScroll={(event) => {
        if (event.target === event.currentTarget) scrolled();
      }}
    >
      {slides.map((slide) => (
        <section
          key={slide.id}
          className="slides-pager-page"
          aria-label={`Slide ${slide.index + 1} of ${slides.length}`}
          inert={slide.index !== current}
        >
          <Picture open={open} slide={slide} still={still} />
          {slide.index === current && children}
        </section>
      ))}
    </div>
  );
}
