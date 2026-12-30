import { createContext, useState } from "react";

/** `value`, but as it was for as long as it is `still`: what nobody sees is not drawn again. */
export function useStill<A>(value: A, still: boolean): A {
  const [kept, keep] = useState(value);
  if (!still && kept !== value) keep(value);
  return still ? kept : value;
}

/** Whether the decks are in sight: in the hand they stay behind the deck open over them. */
export const SeenContext = createContext(true);
