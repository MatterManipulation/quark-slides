import type { QuarkClient } from "@matter/sdk/window";
import { useCall } from "@matter/sdk/window";
import {
  Button,
  ConfirmModal,
  ListState,
  type MenuGroups,
  ModalBackdrop,
  ModalPanel,
  ProblemNotice,
  TextField,
  useEscapeToClose,
  useSidebar,
  useWindowInSight,
  WindowActions,
  WindowDock,
  type WindowLead,
} from "@matter/ui";
import {
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import type { EditorSnapshot } from "../../engine/core/src/contracts/index.ts";
import type { DeckRecord, Region } from "../../src/model.js";
import { Decks } from "../../src/service.js";
import { type Draft, Drafting } from "../Comments.js";
import { FormatActs } from "../FormatBar.js";
import { useHandOff } from "../HandOff.js";
import type { OpenDeck } from "../open-deck.js";
import type { ListedSlide } from "../SlideList.js";
import { type SlideBox, Stage } from "../Stage.js";
import { VersionSlide } from "../version-view.js";
import { openComments } from "../words.js";
import { begunAt, commentKey, useDraft } from "./drafts.js";
import { EndPageContext } from "./HandLayout.js";
import { PageEdge } from "./PageEdge.js";
import { Column, Pager } from "./Slides.js";
import { Whole } from "./Whole.js";

/** A phone on its side, and not one upright whose keyboard has left it little height. */
const SIDEWAYS = "(orientation: landscape) and (max-height: 480px) and (min-width: 560px)";
const sideways = () => window.matchMedia(SIDEWAYS);
const onTurn = (turned: () => void) => {
  const at = sideways();
  at.addEventListener("change", turned);
  return () => at.removeEventListener("change", turned);
};

/** The deck in the hand: its slides under each other, or one alone with its words edited in
 * place and the next a swipe away. The bar asks the deck's agent for a change and presents, or
 * holds the format of what is selected; the rest is in the head's "…", and comments and versions
 * are the page beside. */
export function HandDeck({
  client,
  deck,
  open,
  snapshot,
  slides,
  said,
  panel,
  versions,
  shown,
  arriving,
  over,
  drawing,
  setDrawing,
  draft,
  setDraft,
  comparing,
  setComparing,
  notes,
  acts,
}: {
  client: QuarkClient;
  deck: DeckRecord;
  open: OpenDeck;
  snapshot: EditorSnapshot;
  slides: readonly ListedSlide[];
  /** What is on its way, didn't keep or failed. */
  said: ReactNode;
  /** Comments and versions; `show` brings the slide shown back over them, alone, and `goHere`
   * makes the slide in sight the one shown and answers it. */
  panel(show: () => void, goHere: () => string | undefined): ReactNode;
  /** Versions show there, not comments. */
  versions: boolean;
  /** Which showing of a slide, by an agent, is the last. */
  shown: string | undefined;
  /** The slide the deck is come to at, while it is asked for. */
  arriving: string | undefined;
  over(box: SlideBox): ReactNode;
  drawing: boolean;
  setDrawing(drawing: boolean): void;
  draft: Draft | undefined;
  setDraft(draft: Draft | undefined): void;
  comparing: number | undefined;
  setComparing(version: number | undefined): void;
  /** The speaker notes of the slide shown. */
  notes: ReactNode;
  acts: {
    addSlide(): void;
    duplicate(id: string): void;
    remove(id: string): void;
    move(id: string, to: number): void;
    present(slide?: string, as?: "present" | "presenter"): void;
    exportDeck(): void;
    rename(name: string): void;
    removeDeck(): void;
    replacePicture(): void;
    /** Starts a comment on what is selected, a part of the slide, or the slide. */
    comment(region?: Region, slide?: string): void;
    hearKey(event: KeyboardEvent): boolean;
  };
}) {
  const { editor } = open;
  const current = snapshot.currentSlide;
  const ratio = snapshot.slideHeight ? snapshot.slideWidth / snapshot.slideHeight : 16 / 9;
  const [alone, setAlone] = useState(false);
  const [sheet, setSheet] = useState<"notes" | "rename" | "delete">();
  const [box, setBox] = useState<{ readonly width: number; readonly height: number }>();
  const column = useRef<HTMLOListElement>(null);
  const brought = useRef<string>(undefined);
  const { at: end, setVersions } = useContext(EndPageContext);
  useEffect(() => {
    setVersions(versions);
    return () => setVersions(false);
  }, [versions, setVersions]);
  const { picked } = useSidebar();
  const inSight = useWindowInSight();
  // Marking a part and comparing are done on one slide.
  const single = alone || drawing || comparing !== undefined;
  const selected = single && snapshot.selection.kind !== "none";
  // Each slide is opened, or swiped to, whole: closer is a look at one.
  const looked = single ? slides[current]?.id : undefined;
  useLayoutEffect(() => {
    if (looked) editor.setZoom("fit");
  }, [looked, editor]);
  // On its side a phone has no height for the head and the bar beside a slide.
  const lying = useSyncExternalStore(onTurn, () => sideways().matches);
  const whole = lying && alone && !drawing && comparing === undefined && !selected;
  const letGo = () => {
    editor.setSelection({ kind: "none" });
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  };
  // Back undoes one step at a time: the mark, the comparison, the selection, then the slide.
  useEscapeToClose(() => {
    if (drawing) setDrawing(false);
    else if (comparing !== undefined) setComparing(undefined);
    else if (selected) letGo();
    else setAlone(false);
  }, single && inSight);
  /** The slide the person is at: the one alone, or the one the column was brought to until they
   * scroll it, else the first it shows. */
  const here = (): ListedSlide | undefined => {
    if (single) return slides[current];
    const held = slides.find(({ id }) => id === brought.current);
    if (held) return held;
    const list = column.current;
    const top = list?.getBoundingClientRect().top ?? 0;
    const first = [...(list?.children ?? [])].findIndex((each) => {
      const { top: from, height } = each.getBoundingClientRect();
      return from + height / 2 >= top;
    });
    return slides[Math.max(0, first)];
  };
  /** Makes it the editor's slide too, and answers it. */
  const goHere = () => {
    const slide = here();
    if (slide && slide.index !== current) editor.goToSlide(slide.index);
    return slide?.id;
  };
  /** The slide the words in the bar are about: the one alone, or the one they were begun at. */
  const [asking, setAsking] = useState<string>();
  const asked = !single && slides.some(({ id }) => id === asking) ? asking : slides[current]?.id;
  /** The field is about to be written in, or is empty again: with nothing in it, it is about the
   * slide the person is at, and what is begun there comes first. */
  const askHere = () => {
    if (single || !begunAt(askKey(deck.id, asked))) setAsking(here()?.id);
  };

  const waiting = slides.reduce((sum, slide) => sum + slide.comments, 0);
  const hand = useHandOff(deck, waiting, slides[current] && { slide: slides[current].id });
  const more: MenuGroups = [
    [
      {
        label: "Undo",
        icon: "undo",
        disabled: !snapshot.canUndo,
        onSelect: () => editor.exec({ type: "undo" }),
      },
      {
        label: "Redo",
        icon: "redo",
        disabled: !snapshot.canRedo,
        onSelect: () => editor.exec({ type: "redo" }),
      },
    ],
    slides.length === 0
      ? []
      : [
          {
            label: selected ? "Comment on what is selected" : "Comment on this slide",
            icon: "conversation",
            onSelect: () => acts.comment(undefined, goHere()),
          },
          {
            label: "Comment on a part",
            icon: "pin",
            onSelect: () => {
              goHere();
              setDrawing(true);
            },
          },
          {
            label: "Speaker notes",
            icon: "file",
            onSelect: () => {
              goHere();
              setSheet("notes");
            },
          },
          {
            label: "Duplicate slide",
            icon: "copy",
            onSelect: () => acts.duplicate(here()?.id ?? ""),
          },
          {
            label: "Delete slide",
            icon: "delete",
            danger: true,
            onSelect: () => acts.remove(here()?.id ?? ""),
            ...(slides.length === 1 ? { disabled: "A deck keeps one slide" } : {}),
          },
        ],
    [
      deck.handoff
        ? {
            id: "hand",
            label: "Take back",
            icon: "agent",
            detail: hand.line,
            busy: hand.taking.busy,
            onSelect: () => void hand.takeBack(),
          }
        : {
            id: "hand",
            label: "Hand to agent",
            icon: "agent",
            ...(hand.why
              ? { disabled: hand.why }
              : { detail: `${openComments(waiting)} to ${hand.to}` }),
            busy: hand.handing.busy,
            onSelect: () => {
              const slide = here()?.id;
              void hand.send(slide ? { slide } : undefined);
            },
          },
    ],
    [
      {
        label: "Presenter view",
        icon: "clock",
        disabled: slides.length === 0,
        onSelect: () => acts.present(here()?.id, "presenter"),
      },
      { label: "Rename deck…", icon: "pencil", onSelect: () => setSheet("rename") },
      { label: "Export as .pptx…", icon: "share", onSelect: acts.exportDeck },
    ],
    [
      {
        label: "Delete deck…",
        icon: "delete",
        danger: true,
        onSelect: () => setSheet("delete"),
      },
    ],
  ];

  const present: WindowLead =
    slides.length === 0
      ? { label: "Add a slide", icon: "add", onSelect: acts.addSlide }
      : { label: "Present", icon: "run", onSelect: () => acts.present(here()?.id) };
  const dock = drawing ? (
    <WindowDock
      label="Comment on a part"
      lead={{ label: "Cancel", icon: "close", quiet: true, onSelect: () => setDrawing(false) }}
    >
      <span>Draw a box on the slide</span>
    </WindowDock>
  ) : comparing !== undefined ? (
    <WindowDock
      label="Compare"
      lead={{
        label: "Stop comparing",
        icon: "close",
        quiet: true,
        onSelect: () => setComparing(undefined),
      }}
    >
      <span>v{comparing} and now</span>
    </WindowDock>
  ) : selected ? (
    <WindowDock label="Format" lead={{ label: "Done", icon: "check", onSelect: letGo }}>
      {/* A press here leaves the words their focus, and so the keyboard up. */}
      <div className="slides-format-row" onPointerDown={(event) => event.preventDefault()}>
        <FormatActs open={open} snapshot={snapshot} replacePicture={acts.replacePicture} />
      </div>
    </WindowDock>
  ) : deck.handoff ? (
    <WindowDock label="Deck" lead={present}>
      <span role="status">{hand.line}</span>
    </WindowDock>
  ) : deck.agent && !deck.agent.gone && slides.length > 0 ? (
    <Ask
      deck={deck}
      slide={asked}
      begin={askHere}
      stay={() => setAsking(asked)}
      send={hand.send}
      present={present}
    />
  ) : (
    <WindowDock label="Deck" lead={present} />
  );

  return (
    <div className="slides-hand" data-whole={whole || undefined}>
      {whole && <Whole leave={() => setAlone(false)} />}
      <WindowActions more={more} />
      {said}
      <Failed problem={hand.handing.problem ?? hand.taking.problem} />
      {slides.length === 0 && snapshot.status === "ready" ? (
        <ListState className="slides-hand-line">This deck has no slides yet</ListState>
      ) : (
        <div className="slides-hand-pages">
          <Column
            open={open}
            slides={slides}
            ratio={ratio}
            current={current}
            away={single}
            shown={shown}
            arriving={arriving}
            still={selected}
            at={column}
            brought={brought}
            onOpen={(index) => {
              editor.goToSlide(index);
              setAlone(true);
            }}
            onRest={() => {
              if (document.activeElement instanceof HTMLTextAreaElement) askHere();
            }}
            acts={{
              comment: (slide) => {
                editor.goToSlide(slide.index);
                acts.comment(undefined, slide.id);
              },
              move: acts.move,
              duplicate: acts.duplicate,
              remove: acts.remove,
            }}
          />
          {single && (
            <Pager
              open={open}
              slides={slides}
              ratio={ratio}
              current={current}
              still={selected}
              go={(index) => editor.goToSlide(index)}
            >
              <div className="slides-live" data-comparing={comparing !== undefined || undefined}>
                {comparing !== undefined && slides[current] && (
                  <VersionSlide
                    client={client}
                    deck={deck.id}
                    version={comparing}
                    slide={slides[current].id}
                    size={box}
                  />
                )}
                <Stage
                  open={open}
                  snapshot={snapshot}
                  readOnly={false}
                  zoom={false}
                  hearKey={acts.hearKey}
                  onBox={setBox}
                  drawing={drawing}
                  onRegion={(region) => {
                    setDrawing(false);
                    setAlone(true);
                    acts.comment(region);
                  }}
                  over={over}
                />
              </div>
            </Pager>
          )}
          {/* A part is marked from the slide's very edge. */}
          {single && !drawing && <PageEdge />}
        </div>
      )}
      {dock}
      {end &&
        createPortal(
          panel(() => {
            setAlone(true);
            picked();
          }, goHere),
          end,
        )}
      {draft && <CommentSheet deck={deck.id} draft={draft} close={() => setDraft(undefined)} />}
      {sheet === "notes" && (
        <ModalBackdrop onClose={() => setSheet(undefined)}>
          <ModalPanel width="medium" className="slides-sheet-form" aria-label="Speaker notes">
            <h2>Speaker notes</h2>
            {notes}
          </ModalPanel>
        </ModalBackdrop>
      )}
      {sheet === "rename" && (
        <RenameSheet
          name={deck.name}
          close={() => setSheet(undefined)}
          rename={(name) => {
            setSheet(undefined);
            acts.rename(name);
          }}
        />
      )}
      {sheet === "delete" && (
        <ConfirmModal
          title={`Delete ${deck.name}?`}
          body="The deck, its versions and its comments go. Files you exported from it stay."
          destructive
          confirmLabel="Delete deck"
          onCancel={() => setSheet(undefined)}
          onConfirm={() => {
            setSheet(undefined);
            acts.removeDeck();
          }}
        />
      )}
    </div>
  );
}

/** A comment being written. Back puts the sheet away and keeps what is typed, for the slide's
 * next comment to go on from. */
function CommentSheet({ deck, draft, close }: { deck: string; draft: Draft; close(): void }) {
  const kept = useDraft(commentKey(deck, draft.slide), draft.anchor);
  return (
    <ModalBackdrop onClose={close}>
      <ModalPanel width="medium" className="slides-sheet-form" aria-label="Comment">
        <Drafting deck={deck} draft={draft} kept={kept} close={close} />
      </ModalPanel>
    </ModalBackdrop>
  );
}

const askKey = (deck: string, slide: string | undefined) => `ask/${deck}/${slide}`;

/** Asks the deck's agent for a change in the person's words: a comment on the slide they were
 * begun at, handed over at once. */
function Ask({
  deck,
  slide,
  begin,
  stay,
  send,
  present,
}: {
  deck: DeckRecord;
  /** The slide the words are about. */
  slide: string | undefined;
  /** The person is at the field, or it is empty again. */
  begin(): void;
  /** They write in it: the words are about that slide, wherever the person goes. */
  stay(): void;
  send: ReturnType<typeof useHandOff>["send"];
  present: WindowLead;
}) {
  const commenting = useCall(Decks.comment);
  const [words, write] = useDraft(askKey(deck.id, slide));
  const ask = async () => {
    const body = words.trim();
    if (!slide || !body) return;
    const made = await commenting.run({ deck: deck.id, slide, body });
    if (!made.ok) return;
    write("");
    begin();
    await send({ slide });
  };
  return (
    <>
      <Failed problem={commenting.problem} />
      <WindowDock
        label="Deck"
        lead={
          words.trim()
            ? {
                label: "Ask",
                icon: "arrowUp",
                busy: commenting.busy,
                onSelect: () => void ask(),
              }
            : present
        }
      >
        <textarea
          rows={1}
          aria-label="Ask for a change"
          placeholder="Ask for a change"
          autoComplete="off"
          value={words}
          onFocus={begin}
          onChange={(event) => {
            const now = event.currentTarget.value;
            write(now);
            if (now) stay();
            else begin();
          }}
        />
      </WindowDock>
    </>
  );
}

/** Why what the person asked didn't happen, at the page's top. */
const Failed = ({ problem }: { problem: Parameters<typeof ProblemNotice>[0]["problem"] }) =>
  problem ? (
    <div className="slides-hand-line">
      <ProblemNotice problem={problem} />
    </div>
  ) : null;

/** A deck's new name, where there is no name to write over. */
function RenameSheet({
  name,
  rename,
  close,
}: {
  name: string;
  rename(name: string): void;
  close(): void;
}) {
  const [words, setWords] = useState(name);
  return (
    <ModalBackdrop onClose={close}>
      <ModalPanel
        as="form"
        width="narrow"
        className="slides-sheet-form"
        aria-label="Rename deck"
        onSubmit={(event) => {
          event.preventDefault();
          if (words.trim() && words.trim() !== name) rename(words.trim());
          else close();
        }}
      >
        <h2>Rename deck</h2>
        <TextField
          aria-label="Deck name"
          data-modal-initial-focus=""
          value={words}
          onChange={(event) => setWords(event.currentTarget.value)}
        />
        <div className="slides-sheet-acts">
          <Button type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" variant="primary">
            Rename
          </Button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}
