import type { LayoutProps } from "@matter/sdk/window";
import { SidebarLayout, useInHand, useSidebar } from "@matter/ui";
import { createContext, type ReactNode, useMemo, useState } from "react";
import { DecksPlace } from "../DecksPlace.js";
import type { views } from "../views.js";
import { KeepDock } from "./KeepDock.js";
import { SeenContext } from "./still.js";

/** The page beside the open deck. */
export const EndPageContext = createContext<{
  /** Where the deck draws its comments and versions. */
  readonly at: HTMLElement | null;
  /** Says whether the versions show there, whose bar keeps one. */
  setVersions(shown: boolean): void;
}>({ at: null, setVersions: () => {} });

/** Slides in the hand: the decks are a page that stays, and the deck, its show or its presenter
 * view the page over it, with comments and versions beside a deck. At the desk each place is the
 * window, as it draws itself. */
export function HandLayout({ client, place, children }: LayoutProps<typeof views>) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  const [versions, setVersions] = useState(false);
  const end = useMemo(() => ({ at, setVersions }), [at]);
  if (!useInHand()) return children;
  const decks = (
    <Behind>
      <DecksPlace client={client} params={{}} />
    </Behind>
  );
  const item = <Item list={place.view === "decks"}>{children}</Item>;
  return (
    <EndPageContext.Provider value={end}>
      {place.view === "deck" ? (
        <SidebarLayout
          sidebar={decks}
          endPanel={
            <>
              <div ref={setAt} />
              {versions && <KeepDock key={place.params.id} deck={place.params.id} />}
            </>
          }
          endPanelLabel="Comments and versions"
          endPanelIcon="conversation"
        >
          {item}
        </SidebarLayout>
      ) : (
        <SidebarLayout sidebar={decks}>{item}</SidebarLayout>
      )}
    </EndPageContext.Provider>
  );
}

/** The decks, which know whether the deck is open over them. */
function Behind({ children }: { children: ReactNode }) {
  const { collapsed } = useSidebar();
  return <SeenContext.Provider value={!collapsed}>{children}</SeenContext.Provider>;
}

/** The page over the decks. With no deck picked it has nothing, but for a window opened at the
 * decks themselves, which draws them there. */
function Item({ list, children }: { list: boolean; children: ReactNode }) {
  const { collapsed } = useSidebar();
  return list && !collapsed ? null : children;
}
