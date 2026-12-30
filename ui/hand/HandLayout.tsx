import type { LayoutProps } from "@matter/sdk/window";
import { SidebarLayout, useInHand, useSidebar } from "@matter/ui";
import { createContext, type ReactNode, useState } from "react";
import { DecksPlace } from "../DecksPlace.js";
import type { views } from "../views.js";

/** Where the open deck draws its comments and versions: the page beside it. */
export const EndPageContext = createContext<HTMLElement | null>(null);

/** Slides in the hand: the decks are a page that stays, and the deck, its show or its presenter
 * view the page over it, with comments and versions beside a deck. At the desk each place is the
 * window, as it draws itself. */
export function HandLayout({ client, place, children }: LayoutProps<typeof views>) {
  const [end, setEnd] = useState<HTMLElement | null>(null);
  if (!useInHand()) return children;
  const decks = <DecksPlace client={client} params={{}} />;
  const item = <Item list={place.view === "decks"}>{children}</Item>;
  return (
    <EndPageContext.Provider value={end}>
      {place.view === "deck" ? (
        <SidebarLayout
          sidebar={decks}
          endPanel={<div ref={setEnd} />}
          endPanelLabel="Comments and versions"
        >
          {item}
        </SidebarLayout>
      ) : (
        <SidebarLayout sidebar={decks}>{item}</SidebarLayout>
      )}
    </EndPageContext.Provider>
  );
}

/** The page over the decks. With no deck picked it has nothing, but for a window opened at the
 * decks themselves, which draws them there. */
function Item({ list, children }: { list: boolean; children: ReactNode }) {
  const { collapsed } = useSidebar();
  return list && !collapsed ? null : children;
}
