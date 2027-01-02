// Chromium caps a CSS length at 33,554,431 / the device pixel ratio: on a phone at 3 or 4 that is
// less than a slide's 12,192,000 EMU. The ground of a slide drew 330 of 360 px wide, and what
// stood at its right edge stood elsewhere. No length that is capped may pass the cap at 4: what
// is that long is drawn by path data, `matrix()`, or a percentage, which are not capped.

import { afterAll, describe, expect, test } from 'vitest';
import { GlobalWindow } from 'happy-dom';
import { PNG } from 'pngjs';
import { buildPptx, cell, para, run, shape, solid, table } from '../../../../fixtures/builder.ts';
import { createPptxEditor, type EditorModule } from '../../editor/index.ts';
import { animationMarkElements } from '../../editor/surface-animation-marks.ts';
import { cropOverlay } from '../../editor/surface-crop.ts';
import { guideElements } from '../../editor/surface-guides.ts';
import { presenceElements } from '../../editor/surface-presence.ts';
import { resolveSlide } from '../../cascade/index.ts';
import { createFixedMeasurer, layoutSlide } from '../../layout/index.ts';
import { readPptx } from '../../store/index.ts';
import { paintSlide } from '../index.ts';
import { boxAttrs, moveAttr } from '../svg.ts';

const win = new GlobalWindow();
const doc = win.document as unknown as Document;
afterAll(() => win.happyDOM.close());
const g = globalThis as { ResizeObserver?: unknown };
g.ResizeObserver ??= (win as unknown as { ResizeObserver: unknown }).ResizeObserver;

const W = 12_192_000;
const H = 6_858_000;
const CAP = 33_554_431 / 4;
const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const rels: [string, string, string][] = [['rIdImg', IMAGE_REL, '../media/image1.png']];

/** The elements whose geometry is CSS lengths. A nested `<svg>`, a mask, and a line are not capped. */
const CAPPED = new Set(['rect', 'image', 'circle', 'ellipse', 'use', 'foreignobject']);
const LENGTHS = ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry'];

/** The lengths under `root` that a phone would cut, as `rect width=12192000`. */
function cut(root: Element): string[] {
  const out: string[] = [];
  for (const el of root.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    if (CAPPED.has(tag))
      for (const name of LENGTHS) {
        const v = el.getAttribute(name);
        if (v && !v.endsWith('%') && Math.abs(Number(v)) > CAP) out.push(`${tag} ${name}=${v}`);
      }
    for (const name of ['transform', 'patternTransform', 'gradientTransform'])
      for (const [move, args] of (el.getAttribute(name) ?? '').matchAll(/translate\(([^)]*)\)/g))
        if (args!.split(/[ ,]+/).some((v) => Math.abs(Number(v)) > CAP)) out.push(`${tag} ${move}`);
  }
  return out;
}

function paint(shapes: string, background?: string): SVGSVGElement {
  const r = readPptx(buildPptx({ slides: [{ shapes, layout: 'blank', rels, background }] }));
  if (!r.ok) throw new Error('open failed');
  return paintSlide(doc, layoutSlide(resolveSlide(r.pkg, 0)!, createFixedMeasurer()), {
    images: (_, rId) => (rId === 'rIdImg' ? 'blob:test' : undefined),
    imageSize: () => ({ cx: 1_219_200, cy: 914_400 }),
    idPrefix: 't',
  });
}

const ground = (fill: string): string => `<p:bg><p:bgPr>${fill}<a:effectLst/></p:bgPr></p:bg>`;
const blip = (mode: string, rel = 'rIdImg'): string =>
  `<a:blipFill><a:blip r:embed="${rel}"/>${mode}</a:blipFill>`;
const WHOLE = '<a:stretch><a:fillRect/></a:stretch>';
const line = (cmpd = ''): string =>
  `<a:ln w="127000"${cmpd}><a:solidFill><a:srgbClr val="CC2200"/></a:solidFill></a:ln>`;
const gradient = (path: string): string =>
  '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FFEE88"/></a:gs>' +
  '<a:gs pos="100000"><a:srgbClr val="224488"><a:alpha val="50000"/></a:srgbClr></a:gs></a:gsLst>' +
  `<a:path path="${path}"><a:fillToRect l="100000" t="50000" b="50000"/></a:path></a:gradFill>`;
const picture = (prst: string, o: { crop?: string; rel?: string; x?: number } = {}): string =>
  '<p:pic><p:nvPicPr><p:cNvPr id="7" name="Photo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>' +
  `<p:blipFill><a:blip r:embed="${o.rel ?? 'rIdImg'}"/>${o.crop ?? ''}${WHOLE}</p:blipFill>` +
  `<p:spPr><a:xfrm><a:off x="${o.x ?? 0}" y="0"/><a:ext cx="${W - (o.x ?? 0)}" cy="${H}"/></a:xfrm>` +
  `<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>${line()}</p:spPr></p:pic>`;
const whole = (fill: string, prst = 'rect'): string =>
  shape({ id: 2, x: 0, y: 0, cx: W, cy: H, prst, fill, line: line(' cmpd="dbl"') });

/** A table as wide as the slide: solid and gradient cells to its right edge, and one merged row. */
const wideTable = table({
  id: 5,
  x: 0,
  y: 0,
  cx: W,
  cy: 1_200_000,
  columns: [W - 1_000_000, 1_000_000],
  tblPr: `<a:tblPr>${solid('EEEEEE')}</a:tblPr>`,
  rows: [
    cell('A', { tcPr: solid('112233') }) + cell('B', { tcPr: solid('445566') }),
    cell('C', { tcPr: gradient('rect') }) + cell('D', { tcPr: gradient('circle') }),
    cell('E', { attrs: ' gridSpan="2"', tcPr: solid('778899') }) +
      '<a:tc hMerge="1"><a:txBody><a:bodyPr/><a:p/></a:txBody><a:tcPr/></a:tc>',
  ]
    .map((cells) => `<a:tr h="400000">${cells}</a:tr>`)
    .join(''),
});

test('a box and a move that would be cut come out the same size and place', () => {
  const boxes: [number, number, number, number][] = [
    [0, 0, W, H],
    [W - 500_000, 100, 500_000, 76_200],
    [-3 * W, -3 * W, 7 * W, 7 * W],
  ];
  for (const box of boxes) {
    const { transform, ...lengths } = boxAttrs(...box, { 'stroke-dasharray': [76_200, 38_100] });
    const scale = Number(/^scale\((\d+)\)$/.exec(transform!)![1]);
    const drawn = Object.values(lengths).map((v) => v.split(' ').map((n) => Number(n) * scale));
    expect(drawn).toEqual([...box.map((v) => [v]), [76_200, 38_100]]);
  }
  expect(moveAttr(W, 5)).toBe('matrix(1 0 0 1 12192000 5)');
  // What is not cut is written as it is.
  expect(boxAttrs(1, 2, 3, 4)).toEqual({ x: '1', y: '2', width: '3', height: '4' });
  expect(moveAttr(1, 2)).toBe('translate(1 2)');
});

describe('a slide on a screen of 3 or 4 device pixels to one', () => {
  const pageNumber = (bodyPr = ''): string =>
    shape({ id: 9, x: W - 600_000, y: 0, cx: 600_000, cy: 400_000, bodyPr, text: para(run('12')) });

  test.each([
    ['a plain ground', '', ground(solid('204060'))],
    ['a gradient ground', '', ground(gradient('rect'))],
    ['a picture ground', '', ground(blip(WHOLE))],
    ['a picture ground that is cut', '', ground(blip('<a:stretch><a:fillRect l="-90000"/></a:stretch>'))],
    ['a tiled ground', '', ground(blip('<a:tile sx="100000" sy="100000" flip="xy" algn="tl"/>'))],
    ['a ground of tiles larger than it', '', ground(blip('<a:tile sx="1200000" sy="1200000" algn="tl"/>'))],
    ['a ground of such tiles, mirrored', '', ground(blip('<a:tile sx="900000" sy="900000" flip="xy" algn="ctr"/>'))],
    ['a page number at the right edge', pageNumber()],
    ['turned words at the right edge', pageNumber('<a:bodyPr vert="vert270"/>')],
    ['a table', wideTable],
    ['a picture with a border', picture('rect')],
    ['a round picture with a border', picture('roundRect')],
    ['a cropped picture', picture('rect', { crop: '<a:srcRect l="60000"/>' })],
    ['a picture that is missing', picture('rect', { rel: 'rIdNone' })],
    ['a small picture at the right edge', picture('rect', { x: W - 500_000 })],
    ['a rectangular gradient', whole(gradient('rect'))],
    ['a gradient of the shape', whole(gradient('shape'), 'ellipse')],
    ['a picture fill', whole(blip(WHOLE), 'ellipse')],
    ['a tiled fill', whole(blip('<a:tile sx="100000" sy="100000" flip="x" algn="tl"/>'), 'ellipse')],
  ])('%s keeps its lengths', (_, shapes, background?: string) => {
    expect(cut(paint(shapes, background))).toEqual([]);
  });
});

describe("the editor's marks on such a screen", () => {
  const review: EditorModule = {
    id: 'review',
    review: {
      displayModes: ['final', 'markup'],
      collectReviewItems: () => [],
      pane: { commentMarkers: 'initials' },
    },
  };
  const png = new PNG({ width: 4, height: 3 });
  png.data.fill(120);
  const words = 'words that go on to the right edge of the slide and past it '.repeat(4);
  const all = { anchor: { paragraph: 0, offset: 0 }, focus: { paragraph: 0, offset: 230 } };

  async function open() {
    const e = createPptxEditor({
      fixedMeasurer: true,
      substitutes: false,
      modules: [review],
      author: 'Ada',
    });
    const text = para(run(words));
    const bytes = buildPptx({
      slides: [
        {
          layout: 'blank',
          rels,
          shapes:
            shape({ id: 2, x: 0, y: 0, cx: W, cy: 900_000, bodyPr: '<a:bodyPr wrap="none"/>', text }) +
            wideTable +
            picture('rect', { x: W - 500_000, crop: '<a:srcRect l="98000"/>' }),
        },
      ],
      media: [
        { name: 'image1.png', bytes: new Uint8Array(PNG.sync.write(png)), contentType: 'image/png' },
      ],
    });
    expect((await e.load(bytes)).ok).toBe(true);
    const host = doc.createElement('div') as unknown as HTMLElement;
    doc.body.append(host as unknown as Node);
    e.attach(host);
    e.setZoom(0.25);
    const layout = e.session!.layout(0)!;
    return { e, host, layout, ids: layout.items.map((i) => i.element.nodeId) };
  }

  test('outlines, handles, selected words and cells, and comments keep their lengths', async () => {
    const { e, host, ids } = await open();
    const [title, grid, photo] = ids as [string, string, string];
    /** What is cut in the marks, once each of `names` is among them. */
    const marks = (...names: string[]): string[] => {
      const layers = '.pptx-surface__overlay, .pptx-surface__comment-bands';
      for (const name of names)
        expect(host.querySelector(`.pptx-surface__${name}`), name).not.toBeNull();
      return [...host.querySelectorAll(layers)].flatMap(cut);
    };
    const comment = () => e.exec({ type: 'addComment', text: 'Hm', date: '2026-11-08T10:00:00.000' });
    const words = { kind: 'text', nodeId: title, ...all } as const;
    const cells = {
      kind: 'cells',
      nodeId: grid,
      anchor: { row: 0, column: 0 },
      focus: { row: 2, column: 1 },
    } as const;

    e.setSelection({ kind: 'shapes', nodeIds: [title] });
    expect(marks('outline', 'handle--e', 'handle--rot')).toEqual([]);
    e.setSelection({ kind: 'shapes', nodeIds: [title, photo] });
    expect(marks('group-outline', 'outline--member')).toEqual([]);
    e.setSelection({ kind: 'shapes', nodeIds: [grid] });
    expect(comment().ok).toBe(true);
    e.setSelection({ kind: 'shapes', nodeIds: [photo] });
    expect(comment().ok).toBe(true);
    expect(marks('handle--rot', 'comment-ring', 'comment-marker')).toEqual([]);
    e.setSelection(cells);
    expect(marks('cell-selection', 'cell-selection-edge')).toEqual([]);
    e.setSelection(words);
    expect(comment().ok).toBe(true);
    expect(marks('text-selection', 'comment-band', 'comment-band-rule')).toEqual([]);
    expect(host.querySelectorAll('[data-comment-marker]').length).toBe(3);
  });

  test("a crop, other people's places, animation numbers and guides keep their lengths", async () => {
    const { layout, ids } = await open();
    const [title, , photo] = ids as [string, string, string];
    const px = 25_400;
    const root = doc.createElement('div');
    root.append(
      ...cropOverlay(doc, layout.items[2]!, 'blob:test', px, 'c'),
      ...presenceElements(
        doc,
        layout,
        [
          { actorId: 'a', name: 'Ada', selection: { kind: 'shapes', nodeIds: [title, photo] } },
          { actorId: 'b', name: 'Grace', selection: { kind: 'text', nodeId: title, ...all } },
          { actorId: 'c', name: 'Joan', selection: { kind: 'shapes', nodeIds: [photo] } },
        ],
        px
      ),
      ...animationMarkElements(doc, layout, [{ nodeId: photo, label: '1' }], px),
      ...guideElements(doc, [{ kind: 'site', x: W, y: H, glued: true }], px)
    );
    expect(cut(root)).toEqual([]);
  });
});
