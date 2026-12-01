// A new slide never takes the id of a slide the deck held: not after the last slide is
// deleted, and not one the deck issued before the store opened.
import { expect, test } from 'vitest';
import { buildPptx } from '../../../../fixtures/builder.ts';
import { presentationInfo, readPptx, type PptxDocumentStore } from '../../store/index.ts';
import { openStore } from '../commands/open-store.ts';
import type { AutomationOperation } from '../index.ts';
import { createStoreAutomationHost } from '../server-host.ts';

function twoSlides(): PptxDocumentStore {
  const read = readPptx(
    buildPptx({ slides: [{ layout: 'blank', shapes: '' }, { layout: 'blank', shapes: '' }] })
  );
  if (!read.ok) throw new Error('reads');
  return openStore(read.pkg);
}

const ids = (store: PptxDocumentStore) =>
  presentationInfo(store.package).slides.map((slide) => slide.sldId);

function run(host: ReturnType<typeof createStoreAutomationHost>, operations: AutomationOperation[]) {
  const done = host.execute({ operations });
  if (!done.ok) throw new Error(JSON.stringify(done.results));
}

test('a slide added after the last one is deleted takes a new id', () => {
  const store = twoSlides();
  const host = createStoreAutomationHost(store);
  const last = ids(store).at(-1) ?? '';
  run(host, [
    { op: 'getSlide', key: { id: last } },
    { op: 'deleteSlide', slide: { result: 0 } },
  ]);
  run(host, [{ op: 'addSlide' }]);
  const added = ids(store).at(-1) ?? '';
  expect(Number(added)).toBeGreaterThan(Number(last));
});

test('a slide added in the batch that deletes the last one takes a new id too', () => {
  const store = twoSlides();
  const host = createStoreAutomationHost(store);
  const last = ids(store).at(-1) ?? '';
  run(host, [
    { op: 'getSlide', key: { id: last } },
    { op: 'deleteSlide', slide: { result: 0 } },
    { op: 'addSlide' },
  ]);
  expect(Number(ids(store).at(-1))).toBeGreaterThan(Number(last));
});

test('a slide takes an id above the highest the deck issued before the store opened', () => {
  const store = twoSlides();
  const host = createStoreAutomationHost(store, { slideIdsAbove: 4000 });
  run(host, [{ op: 'addSlide' }]);
  expect(ids(store).at(-1)).toBe('4001');
});

test('add, delete, add in one batch gives the second slide an id of its own', () => {
  const store = twoSlides();
  const host = createStoreAutomationHost(store);
  const last = Number(ids(store).at(-1));
  // The first new slide takes the id after the last; the second, deleted in between, the next.
  run(host, [{ op: 'addSlide' }, { op: 'deleteSlide', slide: { result: 0 } }, { op: 'addSlide' }]);
  expect(ids(store).at(-1)).toBe(String(last + 2));
});
