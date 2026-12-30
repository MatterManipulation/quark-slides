import {
  type PlaceProps,
  type QuarkClient,
  useLive,
  useNavigate,
  useRead,
  useWindowName,
} from "@matter/sdk/window";
import {
  Button,
  Icon,
  ListState,
  ModalBackdrop,
  ModalPanel,
  Tooltip,
  useEscapeToClose,
  useInHand,
  useWindowInSight,
  useWindowKeys,
  WindowActions,
  WindowDock,
} from "@matter/ui";
import {
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { notesText } from "../engine/core/src/automation/commands/notes-commands.ts";
import { type PptxPackage, presentationInfo, readPptx } from "../engine/core/src/store/index.ts";
import { Decks } from "../src/service.js";
import { DeckFileFailed, deckBytes, withFiles } from "./deck-files.js";
import { Whole } from "./hand/Whole.js";
import { paintedSlide } from "./painter.js";
import { DeckReplica } from "./replica.js";
import type { views } from "./views.js";

/** A deck as the backend holds it, followed live, with no editor: what a slide show and a
 * held deck draw. */
export function useFollowedDeck(client: Pick<QuarkClient, "fileUrl">, deck: string): Followed {
  const live = useRead(Decks.deck, { deck });
  const source = useRead(Decks.source, { deck });
  const value =
    live.kind === "ready" ? live.value : live.kind === "loading" ? live.last : undefined;
  const file = source.kind === "ready" ? source.value : undefined;
  const [follower, setFollower] = useState<DeckReplica>();
  const [unread, setUnread] = useState<string>();
  const got = useRef(new Map<string, string>());
  const fileUrl = useEffectEvent((path: string) => client.fileUrl(path));
  const failed = useEffectEvent((error: unknown) =>
    setUnread(error instanceof DeckFileFailed ? error.message : String(error)),
  );
  useEffect(() => {
    if (!file) return;
    let on = true;
    setUnread(undefined);
    got.current = new Map();
    void deckBytes({ fileUrl }, file.path).then((bytes) => {
      const opened = readPptx(bytes);
      if (!on) return;
      if (!opened.ok) return failed(new DeckFileFailed("Slides couldn't read this deck's file."));
      setFollower(
        new DeckReplica({
          deck,
          epoch: file.epoch,
          revision: 0,
          base: opened.pkg,
          sessionId: "follower",
          outlet: { pending: () => [], put: () => {} },
        }),
      );
    }, failed);
    return () => {
      on = false;
    };
  }, [file, deck]);
  const again = useEffectEvent(() => source.again());
  useEffect(() => {
    if (!follower || !value) return;
    let on = true;
    void withFiles({ fileUrl }, value.changes, follower.revision, got.current).then((changes) => {
      if (on && !follower.follow(value.epoch, value.revision, changes)) again();
    }, failed);
    return () => {
      on = false;
    };
  }, [follower, value]);
  useSyncExternalStore(
    (listener) => follower?.subscribe(listener) ?? (() => {}),
    () => follower?.revision ?? -1,
  );
  if (unread) return { kind: "failed", message: unread };
  if (source.kind === "failed") return { kind: "failed", message: source.problem.message };
  if (live.kind === "failed") return { kind: "failed", message: live.problem.message };
  const pkg = follower?.epoch === value?.epoch ? follower?.confirmed.package : undefined;
  return pkg ? { kind: "ready", pkg } : { kind: "opening" };
}

/** A deck followed without an editor: opening, failed with one line, or its package now. */
export type Followed =
  | { readonly kind: "opening" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly pkg: PptxPackage };

/** Slide `index` of `pkg`, painted to fit its box, drawn again when the slide changes. */
export function PaintedSlide({
  pkg,
  index,
  label,
}: {
  pkg: PptxPackage;
  index: number;
  label: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const ref = presentationInfo(pkg).slides[index];
  const part = ref ? pkg.parts.get(ref.partName) : undefined;
  useEffect(() => {
    const at = frame.current;
    if (!at || !part) return;
    let live = true;
    void paintedSlide(pkg, index).then((svg) => {
      if (live && svg) at.replaceChildren(svg);
    });
    return () => {
      live = false;
    };
    // The slide's own part names what it draws; a theme's change reaches it through `pkg`.
  }, [pkg, index, part]);
  return <div ref={frame} className="slides-painted" role="img" aria-label={label} />;
}

type ShowProps = PlaceProps<typeof views, "present">;

/** The slide show: the window full of the slide alone, on black. Arrows, Space, PageUp and
 * PageDown move, a tap's side or a swipe too; Escape leaves. In the hand a swipe up shows the
 * slide's notes, and Back leaves. */
export function PresentPlace({ client, params }: ShowProps) {
  return <Show client={client} params={params} presenter={false} />;
}

/** The presenter view: the slide now, the one next, its notes and a timer. */
export function PresenterPlace({ client, params }: PlaceProps<typeof views, "presenter">) {
  return <Show client={client} params={params} presenter />;
}

function Show({
  client,
  params,
  presenter,
}: {
  client: Pick<QuarkClient, "fileUrl">;
  params: { id: string; slide?: string };
  presenter: boolean;
}) {
  const navigate = useNavigate<typeof views>();
  const name = useLive(
    Decks.state,
    (state) => state.decks.find((deck) => deck.id === params.id)?.name,
  );
  useWindowName(name);
  const followed = useFollowedDeck(client, params.id);
  const pkg = followed.kind === "ready" ? followed.pkg : undefined;
  const ids = pkg ? presentationInfo(pkg).slides.map((slide) => slide.sldId) : [];
  const [at, setAt] = useState<number>();
  const asked = params.slide ? ids.indexOf(params.slide) : 0;
  const index = Math.max(0, Math.min(ids.length - 1, at ?? Math.max(asked, 0)));
  const leave = () =>
    navigate("deck", { id: params.id, ...(ids[index] ? { slide: ids[index] } : {}) });
  const step = (by: number) => setAt(Math.max(0, Math.min(ids.length - 1, index + by)));
  useWindowKeys((event) => {
    if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(event.key)) step(1);
    else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) step(-1);
    else if (event.key === "Escape") leave();
    else return;
    event.preventDefault();
  });
  const hand = useInHand();
  useEscapeToClose(leave, useWindowInSight() && hand && presenter);
  const [notesShown, setNotesShown] = useState(false);
  const swipe = useRef<{ x: number; y: number }>(undefined);
  const swiped = useRef(false);
  const swipeHandlers = {
    onPointerDown: (event: PointerEvent) => {
      swipe.current = { x: event.clientX, y: event.clientY };
      swiped.current = false;
    },
    onPointerUp: (event: PointerEvent) => {
      const from = swipe.current;
      swipe.current = undefined;
      if (!from) return;
      const dx = event.clientX - from.x;
      const dy = event.clientY - from.y;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        swiped.current = true;
        setTimeout(() => {
          swiped.current = false;
        }, 0);
        step(dx < 0 ? 1 : -1);
      } else if (hand && !presenter && dy < -40) setNotesShown(true);
    },
  };
  const onSlideTap = (event: MouseEvent<HTMLElement>) => {
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    step(event.clientX - box.left < box.width / 3 ? -1 : 1);
  };
  if (followed.kind === "failed")
    return (
      <div className="slides-show">
        <ListState tone="danger">
          {followed.message}
          <Button size="sm" onClick={() => navigate("decks", {})}>
            All decks
          </Button>
        </ListState>
      </div>
    );
  if (!pkg)
    return (
      <div className="slides-show">
        <ListState tone="loading">Opening {name ?? "the slide show"}…</ListState>
      </div>
    );
  if (ids.length === 0)
    return (
      <div className="slides-show">
        <ListState>This deck has no slides yet.</ListState>
      </div>
    );
  const label = `Slide ${index + 1} of ${ids.length}`;
  const here = { id: params.id, ...(ids[index] ? { slide: ids[index] } : {}) };
  const notes = notesText(pkg, index) || (
    <span className="slides-presenter-quiet">No notes for this slide</span>
  );
  const notesSheet = notesShown && (
    <ModalBackdrop onClose={() => setNotesShown(false)}>
      <ModalPanel width="medium" className="slides-sheet-form" aria-label="Speaker notes">
        <h2>Speaker notes</h2>
        <div className="slides-presenter-notes">{notes}</div>
      </ModalPanel>
    </ModalBackdrop>
  );
  if (presenter)
    return (
      <div className="slides-presenter">
        {/* Taps and swipes on the slide move through the deck, as in the slide show; keys are
            the window's own, and Previous/Next buttons are beside the notes. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the show's keys are the window's */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the show's keys are the window's */}
        <div className="slides-presenter-now" {...swipeHandlers} onClick={onSlideTap}>
          <PaintedSlide pkg={pkg} index={index} label={label} />
        </div>
        <aside className="slides-presenter-side">
          <div className="slides-presenter-next">
            <span className="slides-presenter-label">
              {index + 1 < ids.length ? "Next" : "The end"}
            </span>
            {index + 1 < ids.length && (
              <PaintedSlide pkg={pkg} index={index + 1} label={`Slide ${index + 2}, next`} />
            )}
          </div>
          <Timer />
          <section className="slides-presenter-notes" aria-label="Speaker notes">
            {notes}
          </section>
          {!hand && (
            <div className="slides-presenter-acts">
              <Button size="sm" onClick={() => step(-1)} disabled={index === 0}>
                Previous
              </Button>
              <span className="slides-presenter-count">{label}</span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => step(1)}
                disabled={index + 1 >= ids.length}
              >
                Next
              </Button>
              <Button size="sm" variant="ghost" onClick={() => navigate("present", here)}>
                Slide show
              </Button>
              <Button size="sm" variant="ghost" onClick={leave}>
                End
              </Button>
            </div>
          )}
        </aside>
        {hand && (
          <>
            <WindowActions
              more={[
                [{ label: "Slide show", icon: "run", onSelect: () => navigate("present", here) }],
              ]}
            />
            <WindowDock
              label="Presenter view"
              lead={{ label: "End", icon: "close", quiet: true, onSelect: leave }}
            >
              <span>
                {index + 1} of {ids.length}
              </span>
              <Button
                aria-label="Previous slide"
                icon={<Icon name="chevronLeft" />}
                disabled={index === 0}
                onClick={() => step(-1)}
              />
              <Button
                aria-label="Next slide"
                icon={<Icon name="chevronRight" />}
                disabled={index + 1 >= ids.length}
                onClick={() => step(1)}
              />
            </WindowDock>
          </>
        )}
      </div>
    );
  return (
    <div className="slides-show" {...swipeHandlers}>
      {/* A tap on the slide moves: its left third back, the rest on. Keys move it through the
          window's own keys, so the slide itself takes none. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the show's keys are the window's */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the show's keys are the window's */}
      <div className="slides-show-tap" onClick={onSlideTap}>
        <PaintedSlide pkg={pkg} index={index} label={label} />
      </div>
      <Whole leave={leave} />
      {notesSheet}
      {!hand && (
        <div className="slides-show-bar">
          <span className="slides-show-count">{label}</span>
          <Button
            size="xs"
            variant="ghost"
            className="slides-show-act"
            onClick={() => navigate("presenter", here)}
          >
            Presenter view
          </Button>
          <Tooltip label="End the slide show" shortcut={{ label: "Esc", keys: "Escape" }}>
            <Button size="xs" variant="ghost" className="slides-show-act" onClick={leave}>
              End
            </Button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

/** How long the show has run, from its first view, minutes and seconds. */
function Timer() {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((now - started) / 1000);
  const shown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="slides-timer" role="timer" aria-label={`Running ${shown}`}>
      {shown}
    </div>
  );
}
