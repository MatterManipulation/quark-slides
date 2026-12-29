// A paste in the slide list goes on the slide it is beside, and the focus with it; the rest
// around the slide, another window's list, and Copy and Cut are left to the browser.

import { afterAll, expect, test } from 'vitest';
import { GlobalWindow } from 'happy-dom';
import { bindEditorClipboard } from '../editor-clipboard.ts';

const win = new GlobalWindow();
const doc = win.document as unknown as Document;
const saved = globalThis.Element;
globalThis.Element = win.Element as unknown as typeof Element;
afterAll(() => {
  globalThis.Element = saved;
  win.happyDOM.close();
});

test('a paste in the slide list goes on the slide, with the focus, and nothing else does', () => {
  doc.body.innerHTML = `
    <div class="slides-workspace">
      <ol class="slides-list"><li><button id="slide"></button></li></ol>
      <button id="tool"></button>
      <p id="comment"></p>
      <div id="surface" tabindex="-1"></div>
    </div>
    <div class="slides-workspace"><ol class="slides-list"><button id="other"></button></ol></div>`;
  const surface = doc.getElementById('surface') as HTMLElement;
  const fire = (id: string, type = 'paste') => {
    const at = doc.getElementById(id) as HTMLElement;
    at.focus();
    const e = new win.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: {} });
    at.dispatchEvent(e as unknown as Event);
    return [e.defaultPrevented, doc.activeElement?.id];
  };
  let takes = true;
  let pastes = 0;
  const host = { paste: () => ((pastes += 1), takes) };
  const unbind = bindEditorClipboard(surface, host, () => surface.focus());

  expect(fire('slide')).toEqual([true, 'surface']);
  expect(pastes).toBe(1);
  // Left alone: what isn't the list beside this slide, and Copy and Cut in it.
  expect(fire('tool')).toEqual([false, 'tool']);
  expect(fire('other')).toEqual([false, 'other']);
  fire('comment');
  expect(fire('slide', 'copy')).toEqual([false, 'slide']);
  expect(fire('slide', 'cut')).toEqual([false, 'slide']);
  expect(pastes).toBe(1);
  // Nothing in the clipboard for a slide: the focus stays.
  takes = false;
  expect(fire('slide')).toEqual([false, 'slide']);
  unbind();
  fire('slide');
  expect(pastes).toBe(2);
});
