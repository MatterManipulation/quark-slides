// Paste while the keyboard focus is in the slide list, as after a click on another slide: it goes
// on the slide shown, as a paste on the slide does. The slide surface handles its own clipboard
// events (`surface-input.ts`); the list's never reach it, so they are taken here, at the document.
//
// Copy and Cut stay the browser's there, and so does every event from elsewhere around the slide:
// a comment's selected words are copied, not the thing selected on the slide.

/** What the binding asks of the editor: the surface's own paste. */
export interface EditorClipboardHost {
  paste(data: DataTransfer, slideList?: boolean, chrome?: boolean): boolean;
}

/** The slide list, and the element it shares with the slide it is of. */
const SLIDE_LIST = '.slides-list';
const WINDOW = '.slides-workspace';

/**
 * Take pastes in the slide list around `surface`, and then call `focus` for the slide or the text
 * edited on it, so the next key is for what was pasted and not for the slides picked in the list.
 * Returns the function that stops listening.
 */
export function bindEditorClipboard(
  surface: HTMLElement,
  host: EditorClipboardHost,
  focus: () => void
): () => void {
  const doc = surface.ownerDocument;
  const onPaste = (e: ClipboardEvent): void => {
    if (e.defaultPrevented || !e.clipboardData || !(e.target instanceof Element)) return;
    const list = e.target.closest(SLIDE_LIST);
    if (!list || !surface.closest(WINDOW)?.contains(list)) return;
    if (!host.paste(e.clipboardData, false, true)) return;
    e.preventDefault();
    focus();
  };
  doc.addEventListener('paste', onPaste);
  return () => doc.removeEventListener('paste', onPaste);
}
