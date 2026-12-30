import { useFullPage } from "@matter/ui";

/** While it is drawn, what it is in has the whole screen of a phone, and Back `leave`s it. */
export function Whole({ leave }: { leave(): void }) {
  useFullPage(true, leave);
  return null;
}
