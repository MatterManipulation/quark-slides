import { useEffect, useReducer } from "react";
import type { Anchor } from "../Comments.js";

/** Words the person has begun, and the place on the slide they are about. */
interface Begun {
  readonly words: string;
  readonly anchor?: Anchor;
}

/** What is begun in the hand and not sent, by what it is about. It outlasts the sheet, the bar
 * and the page it is written in, which Back takes away; sent or cancelled, it goes. */
const begun = new Map<string, Begun>();

export const begunAt = (key: string): Begun | undefined => begun.get(key);

/** The words begun at `key`, and how to write them: none lets them go. */
export function useDraft(
  key: string,
  anchor?: Anchor,
): readonly [words: string, write: (words: string, at?: string) => void] {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  // Begun on one part and gone on with on another, they are about that one.
  useEffect(() => {
    const kept = begun.get(key);
    if (kept && anchor !== undefined) begun.set(key, { ...kept, anchor });
  }, [key, anchor]);
  const write = (words: string, at = key) => {
    if (words) begun.set(at, { words, ...(anchor !== undefined ? { anchor } : {}) });
    else begun.delete(at);
    redraw();
  };
  return [begun.get(key)?.words ?? "", write];
}

export const commentKey = (deck: string, slide: string) => `comment/${deck}/${slide}`;
