// Pictures and colors through the automation host: one image stored once however many
// pictures show it (`addImagePart`), a picture's image replaced in place (`replacePicture`), and
// one color replaced across the deck (`replaceColor`).

import { describe, expect, test } from 'vitest';
import { buildPptx, para, run, shape, solid } from '../../../../fixtures/builder.ts';
import { attr, readPptx, type Element, type PptxPackage } from '../../store/index.ts';
import {
  createServerAutomationHost,
  type AutomationHandle,
  type AutomationHost,
  type AutomationOperation,
  type AutomationValue,
} from '../index.ts';

const IN = 914_400;
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** A PNG signature, IHDR, and IEND, with `seed` in a chunk so two images differ. */
function png(w: number, h: number, seed = 0): Uint8Array {
  const chunk = (type: string, data: number[]): number[] => {
    const len = [24, 16, 8, 0].map((s) => (data.length >>> s) & 255);
    return [...len, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
  };
  const u32 = (v: number): number[] => [24, 16, 8, 0].map((s) => (v >>> s) & 255);
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk('IHDR', [...u32(w), ...u32(h), 8, 6, 0, 0, 0]),
    ...chunk('tEXt', [seed & 255]),
    ...chunk('IEND', []),
  ]);
}

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/** A cropped picture with alt text, between two shapes, over `../media/old.png`. */
const PICTURE =
  '<p:pic><p:nvPicPr><p:cNvPr id="3" name="Logo" descr="Company logo"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
  '<p:blipFill><a:blip r:embed="rId9"/><a:srcRect l="10000" r="10000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
  `<p:spPr><a:xfrm><a:off x="${IN}" y="${IN}"/><a:ext cx="${2 * IN}" cy="${IN}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

function open(bytes: Uint8Array): AutomationHost {
  const opened = createServerAutomationHost(bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  return opened.host;
}

function ok(host: AutomationHost, operations: AutomationOperation[]): AutomationValue[] {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(JSON.stringify(response.results));
  return response.results.map((r) => (r.status === 'ok' ? r.value : { kind: 'null' as const }));
}

function refusal(host: AutomationHost, operations: AutomationOperation[]) {
  const response = host.execute({ operations });
  expect(response.ok).toBe(false);
  return response.results.find((r) => r.status === 'error')!;
}

function handle(value: AutomationValue | undefined): AutomationHandle {
  if (value?.kind !== 'handle') throw new Error(`not a handle: ${JSON.stringify(value)}`);
  return value.handle;
}

function saved(host: AutomationHost): PptxPackage {
  const bytes = host.save();
  if (!bytes.ok) throw new Error(bytes.error.code);
  const read = readPptx(bytes.bytes);
  if (!read.ok) throw new Error('the saved deck does not read');
  return read.pkg;
}

/** The elements named `local` in a part, in document order. */
function elementsNamed(pkg: PptxPackage, part: string, local: string): Element[] {
  const xml = pkg.parts.get(part);
  const out: Element[] = [];
  const walk = (el: Element): void => {
    if (el.local === local) out.push(el);
    for (const c of el.children) if (c.type === 'element') walk(c);
  };
  if (xml?.kind === 'xml') walk(xml.xml.root);
  return out;
}

/** The `a:srgbClr` values of a part. */
const vals = (pkg: PptxPackage, part: string): string[] =>
  elementsNamed(pkg, part, 'srgbClr').map((el) => attr(el, 'val') ?? '');

const media = (pkg: PptxPackage): string[] =>
  [...pkg.parts.keys()].filter((p) => p.startsWith('/ppt/media/')).sort();

/** The shape `id` of slide `index`. */
function shapeOf(host: AutomationHost, index: number, id: string): AutomationHandle {
  const [, found] = ok(host, [
    { op: 'getSlide', key: { index } },
    { op: 'getShape', container: { result: 0 }, key: { id } },
  ]);
  return handle(found);
}

/** Get slide `index` and add a picture to it, as operations `at` and `at + 1` of a batch. */
const addPicture = (index: number, bytes: Uint8Array, at = 0): AutomationOperation[] => [
  { op: 'getSlide', key: { index } },
  { op: 'addShape', container: { result: at }, shape: { kind: 'picture', base64: base64(bytes) } },
];

describe('one image, stored once', () => {
  const blank = () => buildPptx({ slides: [0, 1, 2].map(() => ({ layout: 'blank', shapes: '' })) });

  test('the same bytes on two slides are one media part, and other bytes are another', () => {
    const host = open(blank());
    const image = png(40, 30);
    ok(host, [...addPicture(0, image), ...addPicture(1, image, 2)]);
    // A picture fill and a second picture on one slide reuse the part, and the slide's relationship.
    const [, again] = ok(host, addPicture(1, image));
    ok(host, [{ op: 'setFill', shape: handle(again), fill: { kind: 'image', base64: base64(image) } }]);
    let pkg = saved(host);
    expect(media(pkg)).toHaveLength(1);
    const images = (part: string) =>
      elementsNamed(pkg, part, 'Relationship').filter((r) => attr(r, 'Type') === `${R}/image`);
    expect(images('/ppt/slides/_rels/slide1.xml.rels')).toHaveLength(1);
    expect(images('/ppt/slides/_rels/slide2.xml.rels')).toHaveLength(1);
    ok(host, addPicture(2, png(40, 30, 1)));
    pkg = saved(host);
    expect(media(pkg)).toHaveLength(2);
  });

  test('deleting one picture keeps the part for the other; deleting the last lets it go', () => {
    const host = open(blank());
    const image = png(40, 30);
    const [, first, , second] = ok(host, [...addPicture(0, image), ...addPicture(1, image, 2)]);
    ok(host, [{ op: 'deleteShape', shape: handle(first) }]);
    expect(media(saved(host))).toHaveLength(1);
    // The other slide's picture still names it.
    const kept = saved(host);
    const target = elementsNamed(kept, '/ppt/slides/_rels/slide2.xml.rels', 'Relationship')
      .map((r) => attr(r, 'Target'))
      .filter((t) => t?.startsWith('../media/'));
    expect(target.map((t) => `/ppt/media/${t!.slice(9)}`)).toEqual(media(kept));
    ok(host, [{ op: 'deleteShape', shape: handle(second) }]);
    expect(media(saved(host))).toHaveLength(0);
  });

  test('deleting a slide keeps the part another slide still shows', () => {
    const host = open(blank());
    const image = png(40, 30);
    ok(host, [...addPicture(0, image), ...addPicture(1, image, 2)]);
    ok(host, [{ op: 'getSlide', key: { index: 0 } }, { op: 'deleteSlide', slide: { result: 0 } }]);
    expect(media(saved(host))).toHaveLength(1);
  });
});

describe('replacePicture', () => {
  const deck = () =>
    buildPptx({
      slides: [
        {
          layout: 'blank',
          shapes:
            shape({ id: 2, name: 'Back', x: 0, y: 0, cx: IN, cy: IN }) +
            PICTURE +
            shape({ id: 4, name: 'Front', x: 0, y: 0, cx: IN, cy: IN }),
          rels: [['rId9', `${R}/image`, '../media/old.png']],
        },
      ],
      media: [{ name: 'old.png', bytes: png(200, 100), contentType: 'image/png' }],
    });

  const read = (host: AutomationHost) => {
    const value = ok(host, [{ op: 'readShape', shape: shapeOf(host, 0, '3') }])[0];
    if (value?.kind !== 'shape') throw new Error('not a shape');
    return value.shape;
  };

  test('a picture keeps its id, name, alt text, z-order, and box; the image changes', () => {
    const host = open(deck());
    const before = read(host);
    // The same aspect as the frame (2:1): the box stays exactly.
    ok(host, [{ op: 'replacePicture', shape: shapeOf(host, 0, '3'), base64: base64(png(80, 40)) }]);
    const after = read(host);
    expect(after).toEqual(before);
    expect(after).toMatchObject({
      id: '3',
      name: 'Logo',
      altTextDescription: 'Company logo',
      zOrderPosition: 1,
    });
    const pkg = saved(host);
    expect(media(pkg)).toHaveLength(1);
    const part = pkg.parts.get(media(pkg)[0]!);
    expect(part?.kind === 'binary' && part.bytes).toEqual(png(80, 40));
    expect(elementsNamed(pkg, '/ppt/slides/slide1.xml', 'srcRect')).toEqual([]);
  });

  test('an image of another aspect fits inside the old box, centered', () => {
    const host = open(deck());
    // Square in a 2 by 1 inch frame: 1 by 1 inch, half an inch in from the left edge.
    ok(host, [{ op: 'replacePicture', shape: shapeOf(host, 0, '3'), base64: base64(png(50, 50)) }]);
    expect(read(host)).toMatchObject({ left: 72 + 36, top: 72, width: 72, height: 72 });
  });

  test('a shape that is not a picture is refused, and bad bytes name base64', () => {
    const host = open(deck());
    const error = refusal(host, [
      { op: 'replacePicture', shape: shapeOf(host, 0, '2'), base64: base64(png(50, 50)) },
    ]);
    expect(error).toMatchObject({ error: { code: 'unsupported-content', detail: 'not-a-picture' } });
    expect(
      refusal(host, [{ op: 'replacePicture', shape: shapeOf(host, 0, '3'), base64: 'nope' }])
    ).toMatchObject({ error: { code: 'invalid-argument', detail: 'base64' } });
  });
});

describe('replaceColor', () => {
  const TEAL = '1A9E8F';
  const slide = (id: number) =>
    shape({
      id,
      name: 'Teal',
      x: IN,
      y: IN,
      cx: IN,
      cy: IN,
      fill: solid(TEAL),
      line: `<a:ln w="12700">${solid(TEAL.toLowerCase())}</a:ln>`,
      text: para(run('Hello', '', `<a:solidFill><a:srgbClr val="${TEAL}"><a:lumMod val="75000"/></a:srgbClr></a:solidFill>`)),
    }) + shape({ id: id + 1, name: 'Red', x: 0, y: 0, cx: IN, cy: IN, fill: solid('C00000') });

  const deck = () =>
    buildPptx({
      layouts: [
        {
          name: 'Teal layout',
          shapes: shape({ id: 2, name: 'Band', x: 0, y: 0, cx: IN, cy: IN, fill: solid(TEAL) }),
        },
      ],
      slides: [
        { layoutName: 'Teal layout', shapes: slide(2) },
        { layout: 'blank', shapes: slide(2) },
      ],
    });

  test('every slide, layout, and theme slot of the color changes; another color stays', () => {
    const host = open(deck());
    const theme = (pkg: PptxPackage) => vals(pkg, '/ppt/theme/theme1.xml');
    const accents = theme(saved(host));
    const [count] = ok(host, [{ op: 'replaceColor', from: `#${TEAL.toLowerCase()}`, to: '#FF8800' }]);
    // Three on each slide (fill, line, text run), one in the layout.
    expect(count).toEqual({ kind: 'number', value: 7 });
    const pkg = saved(host);
    for (const part of ['/ppt/slides/slide1.xml', '/ppt/slides/slide2.xml']) {
      expect(vals(pkg, part).filter((v) => v.toUpperCase() === TEAL)).toEqual([]);
      expect(vals(pkg, part).filter((v) => v === 'FF8800')).toHaveLength(3);
      expect(vals(pkg, part)).toContain('C00000');
    }
    expect(vals(pkg, '/ppt/slideLayouts/slideLayout3.xml')).toContain('FF8800');
    expect(theme(pkg)).toEqual(accents);
  });

  test('a theme slot of the color changes and counts', () => {
    const host = open(deck());
    const accent1 = (pkg: PptxPackage) =>
      attr(elementsNamed(pkg, '/ppt/theme/theme1.xml', 'accent1')[0]?.children.find(
        (c): c is Element => c.type === 'element'
      ), 'val');
    const was = accent1(saved(host))!;
    const [count] = ok(host, [{ op: 'replaceColor', from: `#${was}`, to: '#123456' }]);
    expect(count).toEqual({ kind: 'number', value: 1 });
    expect(accent1(saved(host))).toBe('123456');
  });

  test('one slide only, and a color that is not #RRGGBB is refused by name', () => {
    const host = open(deck());
    const [, count] = ok(host, [
      { op: 'getSlide', key: { index: 1 } },
      { op: 'replaceColor', from: `#${TEAL}`, to: '#FF8800', slide: { result: 0 } },
    ]);
    expect(count).toEqual({ kind: 'number', value: 3 });
    const pkg = saved(host);
    expect(vals(pkg, '/ppt/slides/slide1.xml')).toContain(TEAL);
    expect(vals(pkg, '/ppt/slideLayouts/slideLayout3.xml')).toContain(TEAL);
    for (const [from, to, name] of [
      ['teal', '#FF8800', 'from'],
      [`#${TEAL}`, 'FF8800', 'to'],
      [`#${TEAL}`, '#FF88', 'to'],
    ] as const)
      expect(refusal(host, [{ op: 'replaceColor', from, to }])).toMatchObject({
        error: { code: 'invalid-argument', detail: name },
      });
  });
});
