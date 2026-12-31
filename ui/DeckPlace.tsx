import { problemOf } from "@matter/sdk";
import {
  type PlaceProps,
  useCall,
  useComputer,
  useHere,
  useLive,
  useNavigate,
  useWindowName,
} from "@matter/sdk/window";
import {
  Button,
  Icon,
  ListState,
  ProblemNotice,
  RenameField,
  Segmented,
  SidebarLayout,
  Tooltip,
  useCompact,
  useEscapeToClose,
  useInHand,
  useSidebar,
  useWindowKeys,
} from "@matter/ui";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { EditorSnapshot } from "../engine/core/src/contracts/index.ts";
import { presentationInfo } from "../engine/core/src/store/index.ts";
import type { CommentRecord, DeckRecord, Region, Selection } from "../src/model.js";
import { slideMark } from "../src/person-edits.js";
import { Decks } from "../src/service.js";
import { type Anchor, Comments, type Draft, Pins } from "./Comments.js";
import { fileName } from "./DecksPlace.js";
import { Dismissable } from "./Dismissable.js";
import { useDeckDrop } from "./dropping.js";
import { useExportDeck } from "./export-deck.js";
import { FormatBar } from "./FormatBar.js";
import { HandOff } from "./HandOff.js";
import { begunAt, commentKey } from "./hand/drafts.js";
import { HandDeck } from "./hand/HandDeck.js";
import { CommentIcon, NotesIcon, PresentIcon, RedoIcon, UndoIcon } from "./icons.js";
import { withMod } from "./keys.js";
import { Notes } from "./Notes.js";
import type { OpenDeck } from "./open-deck.js";
import { outbox } from "./outbox.js";
import { compactHandOff, type Layout, nextLayout } from "./room.js";
import { type ListedSlide, SlideList } from "./SlideList.js";
import { type SlideBox, Stage, ZoomMenu } from "./Stage.js";
import { addSteps, deleteSteps, duplicateSteps, movesFrom } from "./slide-steps.js";
import {
  drawingIdOf,
  slideIdsOf,
  thingBoxes,
  useLane,
  useOpenDeck,
  useReplica,
  useReplicaSaid,
  useSnapshot,
} from "./use-deck.js";
import { Versions } from "./Versions.js";
import { useChangedSince, VersionSlide } from "./version-view.js";
import type { views } from "./views.js";

type Props = PlaceProps<typeof views, "deck">;

/** A deck in the window: its slides beside the slide, comments and versions on demand. */
export function DeckPlace(props: Props) {
  const { params } = props;
  const navigate = useNavigate<typeof views>();
  const library = useLive(Decks.state);
  const deck = library.decks.find((each) => each.id === params.id);
  useWindowName(deck?.name);
  // Here, which outlasts the deck its own act removes.
  const removing = useCall(Decks.remove);
  const { showList } = useSidebar();
  const leave = () => {
    showList();
    navigate("decks", {});
  };
  const remove = async () => {
    const ran = await removing.run({ deck: params.id });
    if (ran.ok) leave();
    return ran.ok ? undefined : ran.problem;
  };
  if (!deck)
    return (
      <ListState className="slides-gone">
        That deck isn't in Slides.
        <Button size="sm" onClick={leave}>
          All decks
        </Button>
      </ListState>
    );
  return (
    <Opening
      key={deck.id}
      {...props}
      deck={deck}
      comments={library.comments}
      remove={remove}
      leave={leave}
    />
  );
}

type Removing = {
  /** Deletes the deck and goes to the decks, or answers why it couldn't. */
  remove(): Promise<{ message: string; guidance?: string } | undefined>;
  /** Goes to the decks. */
  leave(): void;
};

function Opening(
  props: Props & Removing & { deck: DeckRecord; comments: readonly CommentRecord[] },
) {
  const opening = useOpenDeck(props.client, props.deck.id, 0);
  if (opening.kind === "failed")
    return (
      <ListState className="slides-gone" tone="danger">
        {opening.problem.message}
        <Button size="sm" onClick={props.leave}>
          All decks
        </Button>
      </ListState>
    );
  if (opening.kind === "opening")
    return (
      <ListState className="slides-gone" tone="loading">
        Opening {props.deck.name}…
      </ListState>
    );
  return <Workspace {...props} opened={opening.open} latest={opening.latest} show={opening.show} />;
}

/** The last `show` request consumed per deck in this page, so reopening a deck later doesn't
 * jump to an old `show` from before. */
const consumedShow = new Map<string, string>();

/** The end panel: comments and versions, and beside a rail the speaker notes. */
type Panel = "comments" | "versions" | "notes";

function Workspace({
  deck,
  comments,
  opened: open,
  latest,
  show,
  params,
  client,
  remove,
}: Props &
  Removing & {
    deck: DeckRecord;
    comments: readonly CommentRecord[];
    opened: OpenDeck;
    latest: string;
    show: { readonly slide: string; readonly id: string } | undefined;
  }) {
  const navigate = useNavigate<typeof views>();
  const snapshot = useSnapshot(open);
  const followed = useReplica(open);
  const { revision } = open.replica;
  const hand = useInHand();
  const { showEndPanel } = useSidebar();
  const renaming = useCall(Decks.rename);
  const room = useRef<HTMLDivElement>(null);
  const { layout, tight } = useLayout(room);
  const narrow = layout !== undefined && layout !== "side";
  const rail = layout === "rail";
  /** The end panel, shown only while the person asks for it: the slide has the room. */
  const [chosen, setPanel] = useState<Panel>();
  // Notes are a panel only beside a rail; elsewhere they sit under the slide, and the panel the
  // person asked for comes back with the rail.
  const panel = chosen === "notes" && !rail ? undefined : chosen;
  const [comparing, setComparing] = useState<number>();
  const [slideSize, setSlideSize] = useState<{ width: number; height: number }>();
  const [picked, setPicked] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [drawing, setDrawing] = useState(false);
  const [notesShut, setNotesShut] = useNotesShut(deck.id);
  const [problem, setProblem] = useState<{ message: string; guidance?: string }>();
  const exporter = useExportDeck(client, fileName, !useHere());
  const dropping = useDeckDrop(client, (id) => navigate("deck", { id }));

  const pkg = open.editor.session?.store.package;
  const ids = useMemo(() => (pkg ? slideIdsOf(pkg) : []), [pkg]);
  const current = snapshot.currentSlide;
  const currentId = ids[current];
  const deckComments = useMemo(
    () => comments.filter((each) => each.deck === deck.id),
    [comments, deck.id],
  );
  const numbers = useMemo(() => new Map(ids.map((id, at) => [id, at + 1])), [ids]);
  const confirmed = open.replica.confirmed.package;
  const changed = useChangedSince(
    deck.id,
    deck.versions.at(-1)?.n,
    useMemo(() => confirmed, [revision, confirmed]),
    followed !== latest,
  );
  const arrived = useArrived(open, followed);
  // What Undo said is about the last step: moving to another slide or thing puts it away.
  const where = `${snapshot.currentSlide}:${snapshot.selection.kind}:${selectedNode(snapshot) ?? ""}`;
  useEffect(() => {
    void where;
    open.replica.hush();
  }, [open, where]);

  // A slide asked for via URL params (returning from Present, or matter_window_open) is shown
  // once the deck is open, then cleared from params so `show` reuses this window by deck id.
  const asked = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!params.slide) asked.current = undefined;
    if (snapshot.status !== "ready" || !params.slide || asked.current === params.slide) return;
    const at = ids.indexOf(params.slide);
    if (at < 0) return;
    asked.current = params.slide;
    open.editor.goToSlide(at);
    navigate("deck", { id: deck.id });
  }, [snapshot.status, params.slide, ids, open, navigate, deck.id]);

  // A slide asked for by `matter_slides_show`: moves the open window in place.
  const [shown, setShown] = useState<string>();
  useEffect(() => {
    if (snapshot.status !== "ready" || !show) return;
    const key = `${open.on}:${deck.id}`;
    if (consumedShow.get(key) === show.id) return;
    const at = ids.indexOf(show.slide);
    if (at < 0) return;
    consumedShow.set(key, show.id);
    open.editor.goToSlide(at);
    setShown(show.id);
  }, [snapshot.status, show, open, deck.id, ids]);

  const slides: ListedSlide[] = ids.map((id, index) => ({
    id,
    index,
    hidden: snapshot.slides[index]?.hidden ?? false,
    key: snapshot.slides[index]?.key ?? "",
    changed: changed.has(id),
    arrived: arrived.has(id),
    comments: deckComments.filter((each) => each.slide === id && each.status === "open").length,
  }));

  // ---- The slide list's acts, each one step of the person's Undo -------------------------------
  const selectedIds = () =>
    snapshot.selectedSlides.map((at) => ids[at]).filter((id): id is string => id !== undefined);
  const move = (id: string, to: number) => {
    const moving = selectedIds().includes(id) ? selectedIds() : [id];
    const rest = ids.filter((each) => !moving.includes(each));
    const before = ids.slice(0, to).filter((each) => !moving.includes(each)).length;
    const next = [...rest.slice(0, before), ...moving, ...rest.slice(before)];
    const forward = movesFrom(ids, next);
    if (forward.length === 0) return;
    open.replica.act(forward, movesFrom(next, ids));
  };
  /** The slides an act on `id` takes: the selection it is in, or it alone. */
  const actedOn = (id?: string) => (!id || selectedIds().includes(id) ? selectedIds() : [id]);
  const removeSlides = (id?: string) => {
    const gone = actedOn(id);
    if (gone.length === 0 || gone.length === ids.length) return;
    const { forward, back } = deleteSteps(open.replica.shown, gone);
    open.replica.act(forward, back);
  };
  /** A deck with no slide gets its first, of its first layout: never a dead stage. */
  const addSlide = () => {
    const { forward, back } = addSteps(open.replica.shown);
    open.replica.act(forward, back);
  };
  const duplicateSlides = (id?: string) => {
    const { forward, back } = duplicateSteps(open.replica.shown, actedOn(id));
    open.replica.act(forward, back);
  };
  const go = (step: number) => {
    const next = Math.max(0, Math.min(ids.length - 1, current + step));
    if (next !== current) open.editor.goToSlide(next);
  };
  const present = (slide = currentId, as: "present" | "presenter" = "present") =>
    navigate(as, { id: deck.id, ...(slide ? { slide } : {}) });

  // ---- Keys: Slides' own, the only ones -------------------------------------------------------
  const inField = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return false;
    if (target.closest(".pptx-surface")) return false;
    return target.matches("input, textarea, [contenteditable='true']");
  };
  const onKey = useEffectEvent((event: KeyboardEvent): boolean => {
    if (inField(event)) return false;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const inText = snapshot.selection.kind === "text";
    const onList = (event.target as HTMLElement | null)?.closest(".slides-list") !== null;
    if (mod && key === "z") {
      open.editor.exec({ type: event.shiftKey ? "redo" : "undo" });
      return true;
    }
    if (mod && key === "d") {
      if (snapshot.selection.kind === "shapes" && !onList) open.editor.exec({ type: "duplicate" });
      else duplicateSlides();
      return true;
    }
    if (mod && event.key === "Enter") {
      present();
      return true;
    }
    if (event.key === "Escape") {
      if (drawing || draft) {
        setDrawing(false);
        setDraft(undefined);
        return true;
      }
      if (comparing !== undefined) {
        setComparing(undefined);
        return true;
      }
      return false;
    }
    if (mod || event.altKey || inText) return false;
    if ((event.key === "Delete" || event.key === "Backspace") && onList) {
      removeSlides();
      return true;
    }
    if (onList) return false;
    if (["ArrowRight", "ArrowDown", "PageDown"].includes(event.key)) {
      go(1);
      return true;
    }
    if (["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) {
      go(-1);
      return true;
    }
    return false;
  });
  useWindowKeys((event) => {
    if (onKey(event)) event.preventDefault();
  });
  // ---- Comments ---------------------------------------------------------------------------
  const startComment = (region?: Region, slide = currentId) => {
    if (!slide) return;
    const node = slide === currentId ? selectedNode(snapshot) : undefined;
    const thing = !region && node && pkg ? drawingIdOf(pkg, current, node) : undefined;
    // In the hand, one begun on the slide goes on where it was.
    const begun = hand ? begunAt(commentKey(deck.id, slide))?.anchor : undefined;
    const anchor: Anchor = region ? { region } : thing ? { thing } : (begun ?? null);
    setDraft({ slide, anchor });
    setPanel("comments");
  };
  const pick = (comment: CommentRecord | undefined) => {
    setPicked(comment?.id);
    if (!comment) return;
    setPanel("comments");
    const at = ids.indexOf(comment.slide);
    if (at >= 0 && at !== current) open.editor.goToSlide(at);
  };
  const shownComments = deckComments.filter(
    (each) => each.slide === currentId && (each.status === "open" || each.id === picked),
  );
  const things = useMemo(() => (pkg ? thingBoxes(pkg, current) : new Map()), [pkg, current]);

  // ---- The deck's acts --------------------------------------------------------------------
  const exportDeck = () => {
    setProblem(undefined);
    void exporter.exportDeck(deck);
  };
  const replacePicture = async () => {
    setProblem(undefined);
    try {
      const path = await client.pickFile({
        title: "Choose a picture",
        extensions: ["png", "jpg", "jpeg", "gif"],
      });
      if (!path) return;
      const response = await fetch(client.fileUrl(path));
      const bytes = new Uint8Array(await response.arrayBuffer());
      const mime = /\.png$/i.test(path)
        ? "image/png"
        : /\.gif$/i.test(path)
          ? "image/gif"
          : "image/jpeg";
      const size = await imageSize(bytes, mime);
      const done = open.editor.exec({ type: "replaceImage", bytes, mime, ...size } as never);
      if (!done.ok) setProblem({ message: "That picture couldn't go in its place." });
    } catch (error) {
      setProblem(problemOf(error));
    }
  };

  const notesFor = (shut: boolean, setShut: (shut: boolean) => void) =>
    currentId && (
      <Notes
        open={open}
        slide={currentId}
        index={current}
        at={followed}
        shut={shut}
        setShut={setShut}
      />
    );
  /** The end panel's two sides, and which shows. */
  const tabs = (shown: Panel) => (
    <Segmented
      className="slides-panel-tabs"
      label="Show"
      value={shown}
      options={[
        { value: "comments", label: "Comments" },
        { value: "versions", label: "Versions" },
      ]}
      onChange={(value: Panel) => setPanel(value)}
    />
  );
  /** `show`, where they are a page of their own, goes back to the slide; `goHere` answers which
   * is in sight there. */
  const beside = (shown: Panel, show?: () => void, goHere?: () => string | undefined) =>
    shown === "comments" ? (
      <Comments
        deck={deck.id}
        comments={deckComments}
        numbers={numbers}
        picked={picked}
        draft={hand ? undefined : draft}
        startLabel={
          thingSelected(snapshot) ? "Comment on what is selected" : "Comment on the slide"
        }
        onPick={pick}
        {...(show ? { onShow: show } : {})}
        onStart={() => {
          setDrawing(false);
          startComment(undefined, goHere?.());
        }}
        onCancel={() => {
          setDraft(undefined);
          setDrawing(false);
        }}
      />
    ) : (
      <Versions
        deck={deck}
        comparing={comparing}
        onCompare={(version) => {
          setComparing(version);
          if (version !== undefined) show?.();
        }}
      />
    );
  const said = (
    <Said
      open={open}
      deck={deck.id}
      problem={problem ?? exporter.problem ?? dropping.problem}
      notice={exporter.notice}
      dismiss={() => {
        setProblem(undefined);
        exporter.dismissProblem();
        dropping.dismiss();
      }}
    />
  );
  const over = (box: SlideBox) => (
    <>
      <Pins
        comments={shownComments}
        box={box}
        things={things}
        picked={picked}
        marked={
          draft?.slide === currentId && draft?.anchor && "region" in draft.anchor
            ? draft.anchor.region
            : undefined
        }
        onPick={(comment) => {
          pick(comment);
          if (hand) showEndPanel();
        }}
      />
      {!drawing && !hand && (
        <FormatBar
          open={open}
          snapshot={snapshot}
          box={box}
          replacePicture={() => void replacePicture()}
        />
      )}
    </>
  );

  if (hand)
    return (
      <>
        {exporter.modal}
        <HandDeck
          client={client}
          deck={deck}
          open={open}
          snapshot={snapshot}
          slides={slides}
          said={said}
          panel={(show, goHere) => {
            const shown = panel ?? "comments";
            return (
              <div className="slides-panel">
                {tabs(shown)}
                {beside(shown, show, goHere)}
              </div>
            );
          }}
          versions={panel === "versions"}
          shown={shown}
          arriving={params.slide}
          over={over}
          drawing={drawing}
          setDrawing={setDrawing}
          draft={draft}
          setDraft={setDraft}
          comparing={comparing}
          setComparing={setComparing}
          notes={notesFor(false, () => {})}
          acts={{
            addSlide,
            duplicate: duplicateSlides,
            remove: removeSlides,
            move,
            present,
            exportDeck,
            rename: async (name) => {
              setProblem(undefined);
              const ran = await renaming.run({ deck: deck.id, name });
              if (!ran.ok) setProblem(ran.problem);
            },
            removeDeck: async () => setProblem(await remove()),
            replacePicture: () => void replacePicture(),
            comment: startComment,
            hearKey: onKey,
          }}
        />
      </>
    );

  const sidebar = (
    <SlideList
      shape={rail ? "rail" : "list"}
      open={open}
      slides={slides}
      current={current}
      selected={snapshot.selectedSlides}
      onSelect={(index, mode) => open.editor.selectSlide(index, mode)}
      onMove={move}
      onDuplicate={duplicateSlides}
      onDelete={removeSlides}
    />
  );
  const endPanel =
    panel === "notes" ? (
      <div className="slides-panel" data-sheet>
        <div className="slides-panel-top">
          <h2 className="slides-panel-title">Speaker notes</h2>
          <Tooltip label="Close">
            <Button
              size="xs"
              variant="ghost"
              aria-label="Close speaker notes"
              icon={<Icon name="close" />}
              onClick={() => setPanel(undefined)}
            />
          </Tooltip>
        </div>
        {notesFor(false, () => setPanel(undefined))}
      </div>
    ) : (
      panel !== undefined && (
        <div className="slides-panel" data-sheet={narrow || undefined}>
          <div className="slides-panel-top">
            {tabs(panel)}
            {/* Wide, the window's title closes the panel, as every side panel in Matter; narrow, it
            is Slides' own sheet, and closes here. */}
            {narrow && (
              <Tooltip label="Close">
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label="Close comments and versions"
                  icon={<Icon name="close" />}
                  onClick={() => setPanel(undefined)}
                />
              </Tooltip>
            )}
          </div>
          {beside(panel)}
        </div>
      )
    );

  const desk = (
    <div className="slides-desk" {...dropping.handlers}>
      {dropping.shown}
      {layout === "side" && <PanelFollows panel={panel} close={() => setPanel(undefined)} />}
      <TopBar
        compact={rail}
        zoom={ids.length > 0 ? <ZoomMenu open={open} snapshot={snapshot} /> : null}
        deck={deck}
        snapshot={snapshot}
        open={open}
        panel={panel}
        setPanel={setPanel}
        present={() => present()}
        exportDeck={exportDeck}
        exporting={exporter.busy}
        handOff={
          <HandOff
            deck={deck}
            openComments={deckComments.filter((each) => each.status === "open").length}
            selected={selectionOf(snapshot, ids, pkg)}
            compact={tight}
          />
        }
        commenting={drawing}
        comment={() => {
          setDraft(undefined);
          setDrawing(!drawing);
        }}
      />
      {exporter.modal}
      {said}
      <div className="slides-room" data-comparing={comparing !== undefined || undefined}>
        {ids.length === 0 && snapshot.status === "ready" && (
          <ListState className="slides-room-empty">
            This deck has no slides yet
            <Button size="sm" onClick={addSlide}>
              Add a slide
            </Button>
          </ListState>
        )}
        <div className="slides-pair">
          {comparing !== undefined && currentId && (
            <VersionSlide
              client={client}
              deck={deck.id}
              version={comparing}
              slide={currentId}
              size={slideSize}
            />
          )}
          <Stage
            open={open}
            snapshot={snapshot}
            readOnly={false}
            zoom={!rail && ids.length > 0}
            hearKey={onKey}
            onBox={setSlideSize}
            drawing={drawing}
            onRegion={(region) => {
              setDrawing(false);
              startComment(region);
            }}
            over={over}
          />
        </div>
      </div>
      {!rail && notesFor(notesShut, setNotesShut)}
      <WhenListAway always={narrow} never={rail}>
        <div className="slides-strip">
          <SlideList
            shape="strip"
            open={open}
            slides={slides}
            current={current}
            selected={snapshot.selectedSlides}
            onSelect={(index, mode) => open.editor.selectSlide(index, mode)}
            onMove={move}
            onDuplicate={duplicateSlides}
            onDelete={removeSlides}
          />
        </div>
      </WhenListAway>
    </div>
  );
  return (
    <div ref={room} className="slides-workspace">
      {layout === undefined ? null : layout === "rail" ? (
        // Short and wide, the slide has the height: the slides are a rail beside it, the row is
        // one line, and notes, comments and versions a panel at the other side.
        <div className="slides-railed">
          <div className="slides-rail">{sidebar}</div>
          {desk}
          {endPanel && (
            <Sheet close={() => setPanel(undefined)} label={sheetLabel(panel)}>
              {endPanel}
            </Sheet>
          )}
        </div>
      ) : layout === "strip" ? (
        // Narrow, the slide has the width: the slides are the strip under it, and comments and
        // versions a sheet over it, closed from its own head.
        <div className="slides-narrow" data-sheet={endPanel ? true : undefined}>
          {desk}
          {endPanel && (
            <Sheet close={() => setPanel(undefined)} label={sheetLabel(panel)}>
              {endPanel}
            </Sheet>
          )}
        </div>
      ) : endPanel ? (
        <SidebarLayout
          sidebar={sidebar}
          width={196}
          endPanel={endPanel}
          endPanelLabel="Comments and versions"
          endPanelWidth={320}
        >
          {desk}
        </SidebarLayout>
      ) : (
        <SidebarLayout sidebar={sidebar} width={196}>
          {desk}
        </SidebarLayout>
      )}
    </div>
  );
}

const sheetLabel = (panel: Panel | undefined) =>
  panel === "notes" ? "Speaker notes" : "Comments and versions";

/** The layout for the room `at` has (`nextLayout`), measured before it is first drawn and again
 * as it changes (a phone turning, the window resized); undefined until then. While the person
 * types in it the layout stays, and follows the room again once they leave the field. */
function useLayout(at: { readonly current: HTMLElement | null }) {
  const compact = useCompact();
  const [state, setState] = useState<{ layout: Layout | undefined; tight: boolean }>({
    layout: undefined,
    tight: compact,
  });
  useLayoutEffect(() => {
    const element = at.current;
    if (!element) return;
    const typing = () => {
      const focused = element.ownerDocument.activeElement;
      return (
        focused !== null &&
        element.contains(focused) &&
        focused.matches("input, textarea, [contenteditable='true']")
      );
    };
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setState((now) => {
        const layout = nextLayout(now.layout, { width, height }, compact, typing());
        const tight = compactHandOff({ width, height }, compact);
        return now.layout === layout && now.tight === tight ? now : { layout, tight };
      });
    };
    // The focus has moved on only after `focusout`: the room is read a frame later.
    let frame = 0;
    const left = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const watched = new ResizeObserver(measure);
    watched.observe(element);
    element.addEventListener("focusout", left);
    return () => {
      cancelAnimationFrame(frame);
      watched.disconnect();
      element.removeEventListener("focusout", left);
    };
  }, [at, compact]);
  return state;
}

/** A panel over a narrow window's slide, or beside a short one's: Escape or its close puts it
 * away. */
function Sheet({ close, label, children }: { close(): void; label: string; children: ReactNode }) {
  useEscapeToClose(close);
  return (
    <div className="slides-sheet" role="dialog" aria-label={label}>
      {children}
    </div>
  );
}

/** A picture's size in pixels, which the engine places it by. */
async function imageSize(bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The one thing selected on the slide (or whose text is open), by the engine's node id. */
const selectedNode = (snapshot: EditorSnapshot) =>
  snapshot.selection.kind === "shapes" && snapshot.selection.nodeIds.length === 1
    ? snapshot.selection.nodeIds[0]
    : snapshot.selection.kind === "text"
      ? snapshot.selection.nodeId
      : undefined;
const thingSelected = (snapshot: EditorSnapshot) => selectedNode(snapshot) !== undefined;

/** What is selected, for a hand-off: the slide shown, and the thing on it when one is. */
function selectionOf(
  snapshot: EditorSnapshot,
  ids: readonly string[],
  pkg: Parameters<typeof drawingIdOf>[0] | undefined,
): Selection | undefined {
  const slide = ids[snapshot.currentSlide];
  if (!slide) return undefined;
  const node = selectedNode(snapshot);
  const thing = node && pkg ? drawingIdOf(pkg, snapshot.currentSlide, node) : undefined;
  return { slide, ...(thing ? { thing } : {}) };
}

/** The slides someone else changed a moment ago, for their pictures to mark it. */
function useArrived(open: OpenDeck, at: string) {
  const [arrived, setArrived] = useState<ReadonlySet<string>>(new Set());
  const marks = useRef<Map<string, string | undefined>>(undefined);
  useEffect(() => {
    const pkg = open.replica.confirmed.package;
    const now = new Map(
      presentationInfo(pkg).slides.map((slide) => [slide.sldId, slideMark(pkg, slide.sldId)]),
    );
    const before = marks.current;
    marks.current = now;
    // The person's own edits on their way are theirs, not an arrival.
    if (!before || outbox.pending(open.on, open.deck).length > 0) return;
    const fresh = [...now].filter(([id, mark]) => before.get(id) !== mark).map(([id]) => id);
    if (fresh.length === 0) return;
    setArrived(new Set(fresh));
    const timer = setTimeout(() => setArrived(new Set()), 1600);
    return () => clearTimeout(timer);
  }, [open, at]);
  return arrived;
}

/** The deck's row of acts: its name, renamed in place, Undo and Redo, the comments, Comment and
 * the versions, Export, Present and the hand-off. `compact` (beside a rail) is
 * one short line: icons only, with the notes and the zoom, which leave the stage there. */
function TopBar({
  compact,
  zoom,
  deck,
  snapshot,
  open,
  panel,
  setPanel,
  present,
  exportDeck,
  exporting,
  handOff,
  commenting,
  comment,
}: {
  compact: boolean;
  zoom: ReactNode;
  deck: DeckRecord;
  snapshot: EditorSnapshot;
  open: OpenDeck;
  panel: Panel | undefined;
  setPanel(panel: Panel | undefined): void;
  present(): void;
  exportDeck(): void;
  exporting: boolean;
  handOff: ReactNode;
  commenting: boolean;
  comment(): void;
}) {
  const renaming = useCall(Decks.rename);
  const [editing, setEditing] = useState(false);
  const toggle = (to: Panel) => setPanel(panel === to ? undefined : to);
  const name = renaming.busy ? undefined : deck.name;
  return (
    <div className="slides-top" data-compact={compact || undefined}>
      {editing ? (
        <RenameField
          name={deck.name}
          label="Deck name"
          className="slides-top-rename"
          onDone={(next) => {
            setEditing(false);
            if (next !== null) void renaming.run({ deck: deck.id, name: next });
          }}
        />
      ) : (
        <Tooltip label="Rename deck">
          <button type="button" className="slides-top-name" onClick={() => setEditing(true)}>
            {name ?? deck.name}
          </button>
        </Tooltip>
      )}
      <ProblemNotice problem={renaming.problem} />
      <span className="slides-top-gap" />
      <Tooltip label="Undo" shortcut={withMod("Z")}>
        <Button
          size="xs"
          aria-label="Undo"
          icon={<UndoIcon />}
          // Said disabled, not made so: a disabled button hears no pointer, so its tooltip
          // would never name it.
          aria-disabled={!snapshot.canUndo}
          onClick={() => snapshot.canUndo && open.editor.exec({ type: "undo" })}
        />
      </Tooltip>
      <Tooltip label="Redo" shortcut={withMod("Z", true)}>
        <Button
          size="xs"
          aria-label="Redo"
          icon={<RedoIcon />}
          aria-disabled={!snapshot.canRedo}
          onClick={() => snapshot.canRedo && open.editor.exec({ type: "redo" })}
        />
      </Tooltip>
      {compact && (
        <>
          <span className="slides-top-rule" aria-hidden="true" />
          <Tooltip label={panel === "notes" ? "Hide speaker notes" : "Show speaker notes"}>
            <Button
              size="xs"
              className="slides-top-toggle"
              aria-label="Speaker notes"
              icon={<NotesIcon />}
              aria-pressed={panel === "notes"}
              onClick={() => toggle("notes")}
            />
          </Tooltip>
          {zoom}
        </>
      )}
      <span className="slides-top-rule" aria-hidden="true" />
      <Tooltip label={panel === "comments" ? "Hide comments" : "Show comments"}>
        <Button
          size="xs"
          className="slides-top-toggle"
          aria-label="Comments"
          icon={<CommentIcon />}
          aria-pressed={panel === "comments"}
          onClick={() => toggle("comments")}
        />
      </Tooltip>
      <Tooltip label={commenting ? "Stop marking a part" : "Comment on a part of the slide"}>
        <Button
          size="xs"
          className="slides-top-toggle"
          aria-label={commenting ? "Stop marking a part" : "Comment on a part of the slide"}
          icon={<Icon name="pin" />}
          aria-pressed={commenting}
          onClick={comment}
        />
      </Tooltip>
      <Tooltip label={panel === "versions" ? "Hide versions" : "Show versions"}>
        <Button
          size="xs"
          className="slides-top-toggle"
          aria-label="Versions"
          icon={<Icon name="clock" />}
          aria-pressed={panel === "versions"}
          onClick={() => toggle("versions")}
        />
      </Tooltip>
      <span className="slides-top-rule" aria-hidden="true" />
      <Tooltip label="Export as .pptx">
        <Button
          size="xs"
          aria-label="Export as .pptx"
          icon={<Icon name="share" />}
          busy={exporting}
          onClick={exportDeck}
        />
      </Tooltip>
      <Tooltip label="Present" shortcut={withMod("Enter")}>
        <Button size="xs" aria-label="Present" icon={<PresentIcon />} onClick={present} />
      </Tooltip>
      {handOff}
    </div>
  );
}

/** One line under the row: what is on its way to the deck's computer, past a blink; what didn't
 * keep; what Undo couldn't do. */
export function Said({
  open,
  deck,
  problem,
  notice,
  dismiss,
}: {
  open: OpenDeck;
  deck: string;
  problem: { message: string; guidance?: string } | undefined;
  notice?: string | undefined;
  dismiss(): void;
}) {
  const computer = useComputer();
  const lane = useLane(open.on, deck);
  const said = useReplicaSaid(open);
  const waiting = lane.out !== undefined || lane.waiting.length > 0;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!waiting) return setShown(false);
    const timer = setTimeout(() => setShown(true), 400);
    return () => clearTimeout(timer);
  }, [waiting]);
  return <div className="slides-said-line">{line()}</div>;
  function line() {
    if (problem)
      return <Dismissable className="slides-said" problem={problem} dismiss={dismiss} fleeting />;
    if (lane.failed)
      return (
        <div className="slides-said">
          <ProblemNotice problem={lane.failed} />
          <Button size="xs" onClick={() => outbox.retry(open.on, deck)}>
            Try saving again
          </Button>
        </div>
      );
    if (lane.refused)
      return (
        <Dismissable
          className="slides-said"
          problem={lane.refused}
          dismiss={() => outbox.dismiss(open.on, deck)}
          fleeting
        />
      );
    if (said)
      return (
        <Dismissable
          className="slides-said"
          problem={{ message: said }}
          dismiss={() => open.replica.hush()}
          fleeting
        />
      );
    if (waiting && shown)
      return (
        <ListState className="slides-said" tone="loading">
          {!computer
            ? "Not saved yet."
            : computer.reached === false
              ? `Waiting to save on ${computer.name}.`
              : `Not saved on ${computer.name} yet.`}
        </ListState>
      );
    if (notice)
      return (
        <div className="slides-said" role="status">
          {notice}
        </div>
      );
    return null;
  }
}

/** Draws `children` while the slide list beside the slide is put away (a narrow window, a
 * phone, or the person's choice): the slides then show as a strip under the slide. */
function WhenListAway({
  always,
  never,
  children,
}: {
  always: boolean;
  /** Beside a rail, the slides are there already. */
  never: boolean;
  children: ReactNode;
}) {
  const { collapsed } = useSidebar();
  return !never && (always || collapsed) ? children : null;
}

/** The end panel follows what the person asked: shown when they ask for comments or versions
 * (or start a comment), and forgotten once they put it away from the window's title. */
function PanelFollows({ panel, close }: { panel: Panel | undefined; close(): void }) {
  const { endPanelCollapsed, showEndPanel } = useSidebar();
  const seen = useRef(false);
  const shut = useEffectEvent(close);
  useEffect(() => {
    if (panel === undefined) {
      seen.current = false;
      return;
    }
    if (!endPanelCollapsed) seen.current = true;
    else if (seen.current) shut();
    else showEndPanel();
  }, [panel, endPanelCollapsed, showEndPanel]);
  return null;
}

/** Whether the deck's speaker notes are shut: they start as one quiet line, and each deck
 * keeps what the person chose on this device. */
function useNotesShut(deck: string): [boolean, (shut: boolean) => void] {
  const key = `slides.notes.${deck}`;
  const [shut, setShut] = useState(() => readKept(key) !== "open");
  return [
    shut,
    (next) => {
      setShut(next);
      keep(key, next ? undefined : "open");
    },
  ];
}

const readKept = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string | undefined) => {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // A page that keeps nothing (a private window) shuts the notes each time.
  }
};
