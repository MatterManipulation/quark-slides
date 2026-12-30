// SVG construction helpers. Every attribute value goes through `setAttribute` and every text
// through `textContent`: no markup is ever parsed from a string (AGENTS.md "Security").

export const SVG_NS = 'http://www.w3.org/2000/svg';

/** Attribute values: numbers are rounded to keep the DOM compact and deterministic. */
export type AttrValue = string | number | undefined | null | false;

const round = (v: number): string => {
  if (!Number.isFinite(v)) return '0';
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
};

/** Format a number for an SVG attribute. */
export function num(v: number): string {
  return round(v);
}

/**
 * The longest CSS length that a screen of 4 device pixels to one keeps, in EMU: Chromium caps
 * them at 33,554,431 / the device pixel ratio, which is less than a slide's width from 3 on. The
 * x, y, width, height and radius of a shape and `translate()` are such lengths; path data,
 * `matrix()`, `scale()`, and percentages are not.
 */
const LONGEST = 33_554_431 / 4;

/** A `transform` that moves by (`x`, `y`), as a matrix where `translate()` would be cut. */
export function moveAttr(x: number, y: number): string {
  return Math.max(Math.abs(x), Math.abs(y)) > LONGEST
    ? `matrix(1 0 0 1 ${num(x)} ${num(y)})`
    : `translate(${num(x)} ${num(y)})`;
}

/**
 * The geometry of a `<rect>` or an `<image>`, with its other lengths (`rest`: a stroke, dashes, a
 * radius). Where one would be cut, all are divided by a power of two that a `transform` scales
 * back: the same numbers, so the same pixels. It scales a gradient too: such a box is a path
 * (`boxData`).
 */
export function boxAttrs(
  x: number,
  y: number,
  width: number,
  height: number,
  rest: Record<string, number | readonly number[]> = {}
): Record<string, string> {
  const written = (v: number): number => Number(num(v));
  const longest = Math.max(...[x, y, width, height].map((v) => Math.abs(written(v))));
  const k = 2 ** Math.max(0, Math.ceil(Math.log2(longest / LONGEST)));
  const part = (v: number): string => String(written(v) / k);
  const lengths: Record<string, number | readonly number[]> = { x, y, width, height, ...rest };
  const attrs = Object.entries(lengths).map(([name, v]): [string, string] => [
    name,
    typeof v === 'number' ? part(v) : v.map(part).join(' '),
  ]);
  return { ...Object.fromEntries(attrs), ...(k > 1 ? { transform: `scale(${k})` } : {}) };
}

/** Path data for a box, which can be as wide as a slide. */
export function boxData(x: number, y: number, width: number, height: number): string {
  return `M${num(x)} ${num(y)}h${num(width)}v${num(height)}h${num(-width)}Z`;
}

/** Create an SVG element with attributes. */
export function svg(
  doc: Document,
  tag: string,
  attrs: Record<string, AttrValue> = {},
  children: readonly (Element | null | undefined)[] = []
): SVGElement {
  const el = doc.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    el.setAttribute(k, typeof v === 'number' ? round(v) : v);
  }
  for (const c of children) if (c) el.appendChild(c);
  return el;
}

/** A `<defs>` registry that hands out unique ids within one painted slide. */
export class Defs {
  readonly element: SVGElement;
  #next = 0;
  #captured: SVGElement[] | null = null;
  constructor(
    readonly doc: Document,
    readonly prefix: string
  ) {
    this.element = svg(doc, 'defs');
  }

  /** A fresh id. */
  id(kind: string): string {
    this.#next += 1;
    return `${this.prefix}-${kind}${this.#next}`;
  }

  /** The definition a `url(#id)` paint refers to, if this registry holds it. */
  find(url: string): SVGElement | undefined {
    const id = /^url\(#(.+)\)$/.exec(url)?.[1];
    for (const c of this.element.children) if (c.getAttribute('id') === id) return c as SVGElement;
    return undefined;
  }

  /** Add a definition and return `url(#id)`. */
  add(el: SVGElement): string {
    this.element.appendChild(el);
    this.#captured?.push(el);
    return `url(#${el.getAttribute('id')})`;
  }

  /** Run `paint`, and return what it painted with the definitions it added. */
  capture<T>(paint: () => T): { readonly value: T; readonly defs: readonly SVGElement[] } {
    const outer = this.#captured;
    const defs: SVGElement[] = [];
    this.#captured = defs;
    try {
      return { value: paint(), defs };
    } finally {
      this.#captured = outer;
      outer?.push(...defs);
    }
  }
}

/** A linear coefficient of a matrix, to 1e-6: it scales coordinates of up to 10^8 EMU. */
const coefficient = (v: number): string => {
  if (!Number.isFinite(v)) return '0';
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
};

/**
 * Format a matrix for `transform`: the linear part to 1e-6, the offset to 0.01. A coefficient
 * rounded to 0.01 would move a point at 10^7 EMU by up to 50,000 EMU.
 * @internal
 */
export function matrixAttr(m: readonly number[]): string {
  return `matrix(${matrixParts(m).join(' ')})`;
}

/** The entries of a matrix as `matrixAttr` writes them. */
export function matrixParts(m: readonly number[]): string[] {
  return m.map((v, i) => (i < 4 ? coefficient(v) : round(v)));
}
