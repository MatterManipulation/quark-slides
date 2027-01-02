import {
  ActionMenu,
  Button,
  Icon,
  type MenuGroups,
  Tooltip,
  useActionMenu,
  useSidebar,
} from "@matter/ui";
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { CommentIcon } from "./icons.js";
import type { OpenDeck } from "./open-deck.js";
import { openComments } from "./words.js";

/** One slide as the list shows it. */
export interface ListedSlide {
  readonly id: string;
  readonly index: number;
  readonly hidden: boolean;
  /** Changed since the deck's last kept version. */
  readonly changed: boolean;
  /** Changed by someone else a moment ago. */
  readonly arrived: boolean;
  readonly comments: number;
  /** Moves whenever the slide may draw otherwise: its picture is asked for again. */
  readonly key: string;
}

/** How the slide list is laid out: a column beside the slide, a row under it (a narrow
 * window), or a narrow column of small pictures (a short window, a phone on its side). */
export type ListShape = "list" | "strip" | "rail";

/** The slide list: a live picture of each slide with its number, a mark where it changed
 * since the last version, its open comments; press to show it, Shift and Ctrl or Cmd to select
 * several, drag to move. */
export function SlideList({
  open,
  slides,
  current,
  selected,
  shape = "list",
  onSelect,
  onMove,
  onDuplicate,
  onDelete,
}: {
  open: OpenDeck;
  slides: readonly ListedSlide[];
  current: number;
  selected: readonly number[];
  shape?: ListShape;
  onSelect(index: number, mode: "replace" | "toggle" | "range"): void;
  /** Moves the selected slides, or `id` alone when it isn't selected, to before index `to`. */
  onMove(id: string, to: number): void;
  /** Duplicates or deletes the selected slides, or `id` alone when it isn't selected. */
  onDuplicate(id: string): void;
  onDelete(id: string): void;
}) {
  const [dragging, setDragging] = useState<string>();
  const [over, setOver] = useState<number>();
  const { picked } = useSidebar();
  const list = useRef<HTMLOListElement>(null);
  const strip = shape === "strip";

  // The slide shown stays in sight in the list.
  useEffect(() => {
    list.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [current]);

  const dropAt = (event: DragEvent, index: number) => {
    const box = event.currentTarget.getBoundingClientRect();
    const after = strip
      ? event.clientX > box.left + box.width / 2
      : event.clientY > box.top + box.height / 2;
    return after ? index + 1 : index;
  };
  const keys = (event: KeyboardEvent, index: number) => {
    const step = strip
      ? { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      : { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const next = Math.max(0, Math.min(slides.length - 1, index + step));
    onSelect(next, event.shiftKey ? "range" : "replace");
  };

  return (
    <ol
      ref={list}
      className="slides-list"
      data-strip={strip || undefined}
      data-rail={shape === "rail" || undefined}
      aria-label="Slides"
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(undefined);
      }}
    >
      {slides.map((slide) => (
        <li
          key={slide.id}
          className="slides-list-item"
          data-drop-before={over === slide.index || undefined}
          data-drop-after={
            over === slide.index + 1 && slide.index === slides.length - 1 ? true : undefined
          }
          onDragOver={(event) => {
            if (!dragging) return;
            event.preventDefault();
            setOver(dropAt(event, slide.index));
          }}
          onDrop={(event) => {
            if (!dragging) return;
            event.preventDefault();
            const to = dropAt(event, slide.index);
            setOver(undefined);
            setDragging(undefined);
            onMove(dragging, to);
          }}
        >
          <SlideButton
            slide={slide}
            current={current}
            selected={selected}
            only={
              slides.length === 1 ||
              (selected.includes(slide.index) && selected.length === slides.length)
            }
            small={shape === "rail"}
            onDuplicate={() => onDuplicate(slide.id)}
            onDelete={() => onDelete(slide.id)}
            button={(menu) => (
              <button
                {...menu}
                type="button"
                className="slides-list-slide"
                aria-current={slide.index === current}
                aria-pressed={selected.includes(slide.index)}
                aria-label={`Slide ${slide.index + 1}${slide.hidden ? ", hidden" : ""}${slide.changed ? ", changed since the last version" : ""}${slide.comments ? `, ${openComments(slide.comments)}` : ""}`}
                draggable
                data-arrived={slide.arrived || undefined}
                data-dragging={dragging === slide.id || undefined}
                onDragStart={(event) => {
                  setDragging(slide.id);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", `Slide ${slide.index + 1}`);
                }}
                onDragEnd={() => {
                  setDragging(undefined);
                  setOver(undefined);
                }}
                onClick={(event) => {
                  const mode = event.shiftKey
                    ? "range"
                    : event.metaKey || event.ctrlKey
                      ? "toggle"
                      : "replace";
                  onSelect(slide.index, mode);
                  if (mode === "replace") picked();
                }}
                onKeyDown={(event) => keys(event, slide.index)}
              >
                <span className="slides-list-number">{slide.index + 1}</span>
                <Thumbnail
                  open={open}
                  index={slide.index}
                  id={slide.id}
                  drawn={slide.key}
                  hidden={slide.hidden}
                />
                <span className="slides-list-marks">
                  {slide.changed && (
                    <Tooltip label="Changed since the last version">
                      <span className="slides-list-changed" aria-hidden="true" />
                    </Tooltip>
                  )}
                  {slide.comments > 0 && (
                    <Tooltip label={openComments(slide.comments)}>
                      <span className="slides-list-comments" aria-hidden="true">
                        <CommentIcon className="slides-glyph-12" />
                        {slide.comments}
                      </span>
                    </Tooltip>
                  )}
                </span>
              </button>
            )}
          />
        </li>
      ))}
    </ol>
  );
}

/** What a slide's menu does, wherever it opens: Duplicate and Delete. */
export const slideGroups = ({
  many,
  only,
  onDuplicate,
  onDelete,
}: {
  many: boolean;
  /** Deleting would leave the deck no slide. */
  only: boolean;
  onDuplicate(): void;
  onDelete(): void;
}) =>
  [
    [
      {
        label: many ? "Duplicate slides" : "Duplicate slide",
        icon: "copy",
        onSelect: onDuplicate,
      },
    ],
    [
      {
        label: many ? "Delete slides" : "Delete slide",
        icon: "delete",
        danger: true,
        onSelect: onDelete,
        ...(only ? { disabled: "A deck keeps one slide" } : {}),
      },
    ],
  ] satisfies MenuGroups;

/** A slide's button in the list, with its menu: Duplicate and Delete, for the selection it is
 * in or it alone, from a right click, the Menu key, or the More button the current slide shows. */
function SlideButton({
  slide,
  current,
  selected,
  only,
  small,
  onDuplicate,
  onDelete,
  button,
}: {
  slide: ListedSlide;
  current: number;
  selected: readonly number[];
  /** Deleting would leave the deck no slide. */
  only: boolean;
  /** The rail's small dot, its glyph the smallest. */
  small: boolean;
  onDuplicate(): void;
  onDelete(): void;
  button(menu: ReturnType<typeof useActionMenu>["target"]): ReactNode;
}) {
  const menu = useActionMenu();
  const many = selected.includes(slide.index) && selected.length > 1;
  const what = many ? `${selected.length} slides` : `slide ${slide.index + 1}`;
  return (
    <>
      {button(menu.target)}
      {slide.index === current && (
        <Tooltip label={`Options for ${what}`}>
          <Button
            {...menu.button}
            size="xs"
            className="slides-list-more"
            icon={<Icon name="more" {...(small ? { className: "slides-glyph-12" } : {})} />}
            aria-label={`Options for ${what}`}
            active={menu.open}
          />
        </Tooltip>
      )}
      <ActionMenu
        menu={menu}
        label={`Options for ${what}`}
        groups={slideGroups({
          many,
          only,
          onDuplicate,
          onDelete,
        })}
      />
    </>
  );
}

/** A slide's picture, the editor's own thumbnail, painted again as the slide changes. */
export function Thumbnail({
  open,
  index,
  id,
  drawn,
  hidden,
}: {
  open: OpenDeck;
  index: number;
  id: string;
  drawn: string;
  hidden: boolean;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const at = frame.current;
    if (!at) return;
    return open.editor.renderThumbnail(index, at, { defer: true });
  }, [open, index, id, drawn]);
  return <span ref={frame} className="slides-thumb" data-hidden={hidden || undefined} />;
}
