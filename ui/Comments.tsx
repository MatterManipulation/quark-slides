import { gluonKey } from "@matter/sdk";
import { useCall } from "@matter/sdk/window";
import {
  Button,
  GluonBox,
  Icon,
  ListState,
  ProblemNotice,
  relativeTime,
  TextAreaField,
  Tooltip,
  useNow,
} from "@matter/ui";
import { useState } from "react";
import type { CommentRecord, HeldGluons, Region } from "../src/model.js";
import { Decks } from "../src/service.js";
import { useDraft } from "./hand/drafts.js";
import { cutAtStage, type SlideBox } from "./Stage.js";

/** Where a comment points on its slide, in points. */
export type Anchor = { readonly thing: string } | { readonly region: Region } | null;

/** A comment the person is writing: on the slide shown, a thing on it, or a part of it. */
export interface Draft {
  readonly slide: string;
  readonly anchor: Anchor;
}

/** The deck's comments, in slide order, open first, with the one picked on the slide; reply,
 * resolve and open again in place. */
export function Comments({
  deck,
  comments,
  numbers,
  picked,
  draft,
  startLabel,
  onPick,
  onShow,
  onStart,
  onCancel,
}: {
  deck: string;
  comments: readonly CommentRecord[];
  /** Each slide's number now, from 1, by its id. */
  numbers: ReadonlyMap<string, number>;
  picked: string | undefined;
  draft: Draft | undefined;
  /** What a new comment goes on, as `+` names it: the selected thing, or the slide. */
  startLabel: string;
  onPick(comment: CommentRecord | undefined, step?: 1 | -1): void;
  /** Goes to the slide a comment is on, where the comments are a page of their own. */
  onShow?(comment: CommentRecord): void;
  onStart(): void;
  onCancel(): void;
}) {
  const [showResolved, setShowResolved] = useState(false);
  const sorted = [...comments].sort(
    (a, b) =>
      (numbers.get(a.slide) ?? Infinity) - (numbers.get(b.slide) ?? Infinity) ||
      a.at.localeCompare(b.at),
  );
  const open = sorted.filter((each) => each.status === "open");
  const resolved = sorted.filter((each) => each.status === "resolved");
  const shown = showResolved ? [...open, ...resolved] : open;
  const at = open.findIndex((each) => each.id === picked);
  return (
    <div className="slides-comments">
      <div className="slides-panel-head">
        <span className="slides-panel-count">
          {open.length === 0 ? "No open comments" : `${open.length} open`}
        </span>
        {!onShow && (
          <>
            <Tooltip label="Previous comment">
              <Button
                size="xs"
                aria-label="Previous comment"
                icon={<Icon name="chevronUp" />}
                disabled={open.length === 0}
                onClick={() => onPick(open[(at <= 0 ? open.length : at) - 1], -1)}
              />
            </Tooltip>
            <Tooltip label="Next comment">
              <Button
                size="xs"
                aria-label="Next comment"
                icon={<Icon name="chevronDown" />}
                disabled={open.length === 0}
                onClick={() => onPick(open[(at + 1) % open.length], 1)}
              />
            </Tooltip>
          </>
        )}
        <Tooltip label={startLabel}>
          <Button
            size="xs"
            aria-label={startLabel}
            icon={<Icon name="add" />}
            active={draft !== undefined}
            onClick={onStart}
          />
        </Tooltip>
      </div>
      {draft && <Drafting deck={deck} draft={draft} close={onCancel} />}
      {shown.length === 0 && !draft ? (
        <ListState className="slides-panel-empty">
          Select something on the slide, or mark a part of it, and comment for the agent.
        </ListState>
      ) : (
        <ol className="slides-comment-list">
          {shown.map((comment) => (
            <CommentCard
              key={comment.id}
              comment={comment}
              number={numbers.get(comment.slide)}
              picked={comment.id === picked}
              onPick={() => onPick(comment)}
              onShow={onShow && (() => onShow(comment))}
            />
          ))}
        </ol>
      )}
      {resolved.length > 0 && (
        <Button
          size="xs"
          variant="ghost"
          className="slides-resolved-toggle"
          onClick={() => setShowResolved(!showResolved)}
        >
          {showResolved ? "Hide resolved" : `Show ${resolved.length} resolved`}
        </Button>
      )}
    </div>
  );
}

/** The comment `draft` starts being written, until it is sent or dropped. */
export function Drafting({
  deck,
  draft: { slide, anchor },
  kept,
  close,
}: {
  deck: string;
  draft: Draft;
  kept?: Kept;
  close(): void;
}) {
  const commenting = useCall(Decks.comment);
  return (
    <Writing
      label={
        anchor === null
          ? "On the slide"
          : "thing" in anchor
            ? "On what is selected"
            : "On the part you marked"
      }
      busy={commenting.busy}
      problem={commenting.problem}
      kept={kept}
      onCancel={close}
      onSend={async (body) => {
        const made = await commenting.run({ deck, slide, body, ...anchor });
        if (made.ok) close();
        return made.ok;
      }}
    />
  );
}

function CommentCard({
  comment,
  number,
  picked,
  onPick,
  onShow,
}: {
  comment: CommentRecord;
  number: number | undefined;
  picked: boolean;
  onPick(): void;
  onShow: (() => void) | undefined;
}) {
  const now = useNow();
  const replying = useCall(Decks.reply);
  const resolving = useCall(Decks.setCommentStatus);
  const reply = useDraft(`reply/${comment.id}`);
  const [writing, setWriting] = useState(onShow !== undefined && reply[0] !== "");
  const at = Date.parse(comment.at);
  const whose = (
    <span className="slides-comment-by">
      {byWhom(comment.by)}
      {Number.isFinite(at) && <time dateTime={comment.at}> · {relativeTime(at, now)}</time>}
      {onShow && ` · ${number === undefined ? "A deleted slide" : `Slide ${number}`}`}
    </span>
  );
  return (
    <li
      className="slides-comment"
      data-picked={picked || undefined}
      data-resolved={comment.status === "resolved" || undefined}
    >
      <button
        type="button"
        className="slides-comment-open"
        onClick={() => {
          onPick();
          if (number !== undefined) onShow?.();
        }}
        aria-current={picked || undefined}
      >
        {onShow ? (
          whose
        ) : (
          <span className="slides-comment-where">
            {number === undefined ? "A deleted slide" : `Slide ${number}`}
            {comment.thing ? " · a thing on it" : comment.region ? " · a part of it" : ""}
          </span>
        )}
        <span className="slides-comment-body">{comment.body}</span>
        {!onShow && whose}
      </button>
      {comment.gluons && comment.gluons.length > 0 && <CommentGluons gluons={comment.gluons} />}
      {comment.replies.length > 0 && (
        <ol className="slides-replies">
          {comment.replies.map((reply) => (
            <li key={`${reply.at}-${reply.by}`} className="slides-reply">
              <span className="slides-comment-body">{reply.body}</span>
              <span className="slides-comment-by">{byWhom(reply.by)}</span>
            </li>
          ))}
        </ol>
      )}
      {(picked || onShow) && (
        <div className="slides-comment-acts">
          {writing ? (
            <Writing
              label="Reply"
              verb="Reply"
              busy={replying.busy}
              problem={replying.problem}
              kept={onShow && reply}
              onCancel={() => setWriting(false)}
              onSend={async (body) => {
                const made = await replying.run({ comment: comment.id, body });
                if (made.ok) setWriting(false);
                return made.ok;
              }}
            />
          ) : (
            <>
              <Button size="xs" onClick={() => setWriting(true)}>
                Reply
              </Button>
              <Button
                size="xs"
                busy={resolving.busy}
                onClick={() =>
                  void resolving.run({
                    comment: comment.id,
                    status: comment.status === "open" ? "resolved" : "open",
                  })
                }
              >
                {comment.status === "open" ? "Resolve" : "Open again"}
              </Button>
            </>
          )}
          <ProblemNotice problem={resolving.problem} />
        </div>
      )}
    </li>
  );
}

/** What a comment holds of other quarks: a row each, its name and its quark's, folding open
 * into its owner's live box, where the owner gives the way to its window. */
export function CommentGluons({ gluons }: { gluons: HeldGluons }) {
  const [shown, setShown] = useState<string>();
  return (
    <ul className="slides-comment-gluons" aria-label="Attached">
      {gluons.map((gluon) => {
        const key = gluonKey(gluon);
        const open = shown === key;
        return (
          <li key={key} className="slides-comment-gluon">
            <button
              type="button"
              className="slides-comment-gluon-head"
              aria-expanded={open}
              onClick={() => setShown(open ? undefined : key)}
            >
              <Icon name={open ? "chevronDown" : "chevronRight"} className="slides-glyph-12" />
              <span className="slides-comment-gluon-name">{gluon.title}</span>
              <span className="slides-comment-gluon-quark">{gluon.quark.title}</span>
            </button>
            {open && <GluonBox gluon={gluon} />}
          </li>
        );
      })}
    </ul>
  );
}

/** Who wrote: the person is "You". */
const byWhom = (by: string) => (by === "person" ? "You" : by);

/** The words of a comment, and how to write them, kept outside the field they are written in. */
type Kept = ReturnType<typeof useDraft> | undefined;

/** A comment or a reply being written: Enter with Cmd or Ctrl, or the button, sends it. A
 * reply's button says it, so its field's name isn't said above it too. */
export function Writing({
  label,
  verb = "Comment",
  busy,
  problem,
  kept,
  onSend,
  onCancel,
}: {
  label: string;
  /** What the button does: "Comment", or "Reply". */
  verb?: "Comment" | "Reply";
  busy: boolean;
  problem: { message: string; guidance?: string } | undefined;
  /** In the hand: what is typed outlasts this, until it is sent or Cancel lets it go. */
  kept?: Kept;
  onSend(body: string): Promise<boolean>;
  onCancel(): void;
}) {
  const own = useState("");
  const [body, setBody] = kept ?? own;
  const send = async () => {
    if (body.trim() && (await onSend(body.trim()))) setBody("");
  };
  return (
    <div className="slides-writing">
      {label !== verb && <span className="slides-writing-label">{label}</span>}
      <TextAreaField
        aria-label={label}
        placeholder="What should change?"
        value={body}
        // The person pressed to write: the field is theirs.
        autoFocus
        onChange={(event) => setBody(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <ProblemNotice problem={problem} />
      <div className="slides-writing-acts">
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setBody("");
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button
          size="xs"
          variant="primary"
          busy={busy}
          disabled={!body.trim()}
          onClick={() => void send()}
        >
          {verb}
        </Button>
      </div>
    </div>
  );
}

/** The open comments of the slide shown, as small dots on it that grow under the pointer, at
 * the thing or part they are on, or the slide's top left. They lie beside content, not over it:
 * at a thing's top right corner. */
export function Pins({
  comments,
  box,
  things,
  picked,
  marked,
  onPick,
}: {
  comments: readonly CommentRecord[];
  box: SlideBox;
  /** The part of the slide a comment being written is on: drawn until it is sent or dropped. */
  marked: Region | undefined;
  /** Each thing's box on the slide, in EMU, by its id. */
  things: ReadonlyMap<string, { x: number; y: number; cx: number; cy: number }>;
  picked: string | undefined;
  onPick(comment: CommentRecord): void;
}) {
  const scale = box.points;
  return (
    <div className="slides-pins" style={cutAtStage(box)}>
      {marked && (
        <span
          className="slides-pin-region"
          data-marked=""
          style={{
            left: marked.left * scale,
            top: marked.top * scale,
            width: marked.width * scale,
            height: marked.height * scale,
          }}
        />
      )}
      {comments.map((comment, at) => {
        const thing = comment.thing ? things.get(comment.thing) : undefined;
        const point = thing
          ? { x: ((thing.x + thing.cx) / 12_700) * scale, y: (thing.y / 12_700) * scale }
          : comment.region
            ? {
                x: (comment.region.left + comment.region.width) * scale,
                y: comment.region.top * scale,
              }
            : { x: 12 + at * 14, y: 12 };
        return (
          <span key={comment.id}>
            {comment.region && comment.id === picked && (
              <span
                className="slides-pin-region"
                style={{
                  left: comment.region.left * scale,
                  top: comment.region.top * scale,
                  width: comment.region.width * scale,
                  height: comment.region.height * scale,
                }}
              />
            )}
            <Tooltip
              label={comment.body.length > 80 ? `${comment.body.slice(0, 80)}…` : comment.body}
            >
              <button
                type="button"
                className="slides-pin"
                data-picked={comment.id === picked || undefined}
                aria-label={`Comment: ${comment.body}`}
                style={{ left: Math.min(point.x, box.width - 6), top: Math.max(point.y, 6) }}
                onClick={() => onPick(comment)}
              />
            </Tooltip>
          </span>
        );
      })}
    </div>
  );
}
