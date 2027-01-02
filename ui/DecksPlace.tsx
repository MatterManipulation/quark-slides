import { problemOf } from "@matter/sdk";
import {
  OnEach,
  type PlaceProps,
  useCall,
  useEverywhere,
  useHere,
  useNavigate,
} from "@matter/sdk/window";
import {
  ActionMenu,
  Button,
  ConfirmModal,
  Icon,
  ListState,
  ProblemNotice,
  RenameField,
  RunOn,
  relativeTime,
  Tooltip,
  useActionMenu,
  useCompact,
  useFinger,
  useInHand,
  useNow,
  useSidebar,
  WindowActions,
  WindowDock,
} from "@matter/ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type DeckRecord, UNTITLED } from "../src/model.js";
import { Decks } from "../src/service.js";
import { Cover } from "./Cover.js";
import { Dismissable } from "./Dismissable.js";
import { useDeckDrop } from "./dropping.js";
import { useExportDeck } from "./export-deck.js";
import { CommentIcon } from "./icons.js";
import type { views } from "./views.js";
import { openComments } from "./words.js";

type Props = PlaceProps<typeof views, "decks">;

/** Where a deck or template file is picked from. */
const DECK_FILES = { title: "Choose a deck", extensions: ["pptx", "potx"] };
const TEMPLATE_FILES = { title: "Choose a template", extensions: ["pptx", "potx"] };

/** Every deck of every computer that runs Slides at this window's source, the window's own
 * first, each newest first: a picture of its first slide, its name, when it changed and how
 * many comments wait. A .pptx dropped anywhere on the window comes in as a deck. In the hand
 * New deck is the bar's, and the other ways in the head's "…". */
export function DecksPlace({ client, params }: Omit<Props, "close">) {
  const navigate = usePick();
  const hand = useInHand();
  const everywhere = useEverywhere(Decks.state);
  const creating = useCall(Decks.createDeck);
  const importing = useCall(Decks.importFile);
  const [picking, setPicking] = useState<unknown>();
  const dropping = useDeckDrop(client, (deck) => navigate("deck", { id: deck }));

  const create = async () => {
    const made = await creating.run({ name: UNTITLED });
    if (made.ok) navigate("deck", { id: made.value.id });
  };
  /** The failure said last, until the person dismisses it or acts again. */
  const [dismissed, setDismissed] = useState<unknown>();
  const pickAnd = async (files: typeof DECK_FILES, then: (path: string) => Promise<void>) => {
    setPicking(undefined);
    try {
      const path = await client.pickFile(files);
      if (path) await then(path);
    } catch (error) {
      setPicking(error);
    }
  };
  const importFile = () =>
    pickAnd(DECK_FILES, async (path) => {
      const made = await importing.run({ path });
      if (made.ok) navigate("deck", { id: made.value.id });
    });
  const fromTemplate = () =>
    pickAnd(TEMPLATE_FILES, async (path) => {
      const made = await creating.run({ name: nameOf(path), template: path });
      if (made.ok) navigate("deck", { id: made.value.id });
    });
  // The palette's "Import a deck…": the window arrives asking for the file, once.
  const asked = useRef(false);
  const choose = useEffectEvent(() => void importFile());
  useEffect(() => {
    if (!params.choose || asked.current) return;
    asked.current = true;
    navigate("decks", {});
    choose();
  }, [params.choose, navigate]);
  const called = creating.problem ?? importing.problem;
  const problem =
    (picking ? problemOf(picking) : undefined) ??
    (called === dismissed ? undefined : called) ??
    dropping.problem;
  const dismiss = () => {
    setPicking(undefined);
    setDismissed(called);
    dropping.dismiss();
  };
  const nobody = everywhere.every(
    (each) => each.read.state === "ready" && each.read.value.decks.length === 0,
  );
  const finger = useFinger();
  const compact = useCompact();
  /** Every way in, worded on the page at every width: a phone has nothing only in its pill. */
  const ways = (
    <div className="slides-decks-ways">
      <Button size="sm" busy={importing.busy} onClick={() => void importFile()}>
        Import
      </Button>
      <Tooltip label="A deck with a .pptx or .potx's layouts, theme and fonts">
        <Button size="sm" aria-label="From a template" onClick={() => void fromTemplate()}>
          From a template
        </Button>
      </Tooltip>
      <Button
        size="sm"
        variant="primary"
        busy={creating.busy}
        icon={<Icon name="add" />}
        onClick={() => void create()}
      >
        New deck
      </Button>
    </div>
  );

  // A computer with no deck has nothing to list, unless none has.
  const listed = hand
    ? everywhere.filter((each) => each.read.state !== "ready" || each.read.value.decks.length > 0)
    : everywhere;

  return (
    <div className="slides-decks" {...dropping.handlers}>
      {dropping.shown}
      {hand && (
        <>
          <WindowActions
            more={[
              [
                {
                  label: "Import a deck…",
                  icon: "folder",
                  busy: importing.busy,
                  onSelect: () => void importFile(),
                },
                {
                  label: "New from a template…",
                  icon: "file",
                  onSelect: () => void fromTemplate(),
                },
              ],
            ]}
          />
          <WindowDock
            label="Decks"
            lead={{
              label: "New deck",
              icon: "add",
              busy: creating.busy,
              onSelect: () => void create(),
            }}
          />
        </>
      )}
      <div className="slides-decks-body">
        <Dismissable
          className="slides-decks-problem"
          problem={problem}
          dismiss={dismiss}
          fleeting
        />
        {nobody ? (
          <ListState className="slides-decks-empty">
            {/* A phone has nothing to drop from: it says what it can do. */}
            {finger || compact
              ? "Import a .pptx, or ask an agent for a deck"
              : "Drop a .pptx here, or ask an agent for a deck"}
            {!hand && ways}
            <RunOn />
          </ListState>
        ) : (
          <>
            {hand ? (
              <RunOn />
            ) : (
              <div className="slides-decks-head">
                <h2 className="slides-decks-title">Decks</h2>
                <RunOn />
                {ways}
              </div>
            )}
            <OnEach of={listed} level={3}>
              {(computer) => (
                <ComputerDecks
                  decks={computer.value.decks}
                  comments={computer.value.comments}
                  name={computer.named ? computer.name : undefined}
                  client={computer.own ? client : undefined}
                />
              )}
            </OnEach>
          </>
        )}
      </div>
    </div>
  );
}

/** Goes to a place from the decks: in the hand its page comes over them. */
function usePick() {
  const navigate = useNavigate<typeof views>();
  const { picked } = useSidebar();
  return ((...to: Parameters<typeof navigate>) => {
    navigate(...to);
    if (to[0] !== "decks") picked();
  }) as typeof navigate;
}

/** One computer's decks, drawn on that computer: opening, renaming, exporting and deleting
 * go there. Its calls are the list's, which outlives a row its own act removes. */
function ComputerDecks({
  client,
  decks,
  comments,
  name,
}: {
  decks: readonly DeckRecord[];
  comments: readonly { deck: string; status: string }[];
  name: string | undefined;
  /** The window's own computer's client, for exporting and local cover pictures; undefined for
   * another computer's decks, whose large cover pictures come from that computer's backend. */
  client: Props["client"] | undefined;
}) {
  const navigate = usePick();
  const renaming = useCall(Decks.rename);
  const removing = useCall(Decks.remove);
  const exporter = useExportDeck(client, fileName, !useHere());
  const now = useNow();
  if (decks.length === 0) return <ListState className="slides-decks-none">No decks here</ListState>;
  const open = (id: string) => navigate("deck", { id });
  return (
    <>
      <ProblemNotice problem={renaming.problem ?? removing.problem ?? exporter.problem} />
      {exporter.notice && (
        <div className="slides-said" role="status">
          {exporter.notice}
        </div>
      )}
      {exporter.modal}
      <ul className="slides-deck-grid" aria-label={name ? `Decks on ${name}` : "Decks"}>
        {decks.map((deck) => (
          <DeckCard
            key={deck.id}
            client={client}
            deck={deck}
            open={() => open(deck.id)}
            waiting={
              comments.filter((each) => each.deck === deck.id && each.status === "open").length
            }
            now={now}
            rename={(title) => void renaming.run({ deck: deck.id, name: title })}
            remove={() => void removing.run({ deck: deck.id })}
            exportDeck={client ? () => void exporter.exportDeck(deck) : undefined}
          />
        ))}
      </ul>
    </>
  );
}

/** The name a file gives a deck: its own, without its extension. */
const nameOf = (path: string) =>
  path
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/\.[^.]+$/, "") || UNTITLED;

/** A file name the deck goes out as: its name, without what a file name can't hold. */
export const fileName = (name: string) =>
  `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Deck"}.pptx`;

function DeckCard({
  client,
  deck,
  open,
  waiting,
  now,
  rename,
  remove,
  exportDeck,
}: {
  client: Props["client"] | undefined;
  deck: DeckRecord;
  open(): void;
  waiting: number;
  now: number;
  rename(name: string): void;
  remove(): void;
  exportDeck: (() => void) | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const hand = useInHand();
  const menu = useActionMenu({ disabled: editing });
  const changed = deck.updatedAt ?? deck.versions.at(-1)?.at ?? deck.at;
  const at = Date.parse(changed);
  return (
    <li className="slides-deck-card" {...menu.target} data-menu={menu.open || undefined}>
      <button
        type="button"
        className="slides-deck-open"
        onClick={open}
        aria-label={`Open ${deck.name}`}
      >
        <Cover client={client} deck={deck} />
      </button>
      <div className="slides-deck-line">
        {editing ? (
          <RenameField
            name={deck.name}
            label="Deck name"
            className="slides-deck-rename"
            onDone={(name) => {
              setEditing(false);
              if (name !== null) rename(name);
            }}
          />
        ) : (
          <Tooltip label={deck.name}>
            <button
              type="button"
              className="slides-deck-name"
              onClick={open}
              onDoubleClick={() => setEditing(true)}
            >
              {deck.name}
            </button>
          </Tooltip>
        )}
        <span className="slides-deck-meta">
          {Number.isFinite(at) && <time dateTime={changed}>{relativeTime(at, now)}</time>}
          {waiting > 0 && (
            <Tooltip label={openComments(waiting)}>
              <span
                className="slides-deck-waiting"
                role="status"
                aria-label={openComments(waiting)}
              >
                <CommentIcon className="slides-glyph-12" />
                {waiting}
              </span>
            </Tooltip>
          )}
        </span>
        {/* In the hand a hold opens it, and the open deck's own "…" has the same. */}
        {!hand && (
          <Tooltip label={`Options for ${deck.name}`}>
            <Button
              {...menu.button}
              size="xs"
              className="slides-deck-more"
              icon={<Icon name="more" />}
              aria-label={`Options for ${deck.name}`}
              active={menu.open}
            />
          </Tooltip>
        )}
      </div>
      <ActionMenu
        menu={menu}
        label={`Options for ${deck.name}`}
        name={deck.name}
        groups={[
          [
            { label: "Open", icon: "read", onSelect: open },
            {
              label: "Rename deck…",
              icon: "pencil",
              onSelect: () => setEditing(true),
            },
            {
              label: "Export as .pptx…",
              icon: "share",
              onSelect: () => exportDeck?.(),
              ...(exportDeck ? {} : { disabled: "Export it from that computer's Slides" }),
            },
          ],
          [
            {
              label: "Delete deck…",
              icon: "delete",
              danger: true,
              onSelect: () => setAsking(true),
            },
          ],
        ]}
      />
      {asking && (
        <ConfirmModal
          title={`Delete ${deck.name}?`}
          body="The deck, its versions and its comments go. Files you exported from it stay."
          destructive
          confirmLabel="Delete deck"
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            remove();
          }}
        />
      )}
    </li>
  );
}
