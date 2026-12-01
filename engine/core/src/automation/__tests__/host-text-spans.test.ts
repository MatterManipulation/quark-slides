// The text offsets of a span: the UTF-16 offsets of the text as `setText` was given it, each
// paragraph break one unit (`\r` or `\n`, an empty paragraph included), a line break (`\v`)
// one unit, and a field its displayed text. A `setParagraph` span changes only the paragraphs
// it touches.

import { describe, expect, test } from 'vitest';
import { buildPptx, para, run, shape } from '../../../../fixtures/builder.ts';
import {
  createServerAutomationHost,
  type AutomationHost,
  type AutomationOperation,
  type AutomationParagraphWrite,
  type AutomationTextSpan,
  type AutomationValue,
} from '../index.ts';

const IN = 914_400;

function open(text = para(run('Hello'))): AutomationHost {
  const bytes = buildPptx({
    slides: [
      {
        layout: 'blank',
        shapes: shape({ id: 2, x: IN, y: IN, cx: 6 * IN, cy: 3 * IN, text }),
      },
    ],
  });
  const opened = createServerAutomationHost(bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  return opened.host;
}

const target: AutomationOperation[] = [
  { op: 'getSlide', key: { index: 0 } },
  { op: 'getShape', container: { result: 0 }, key: { id: '2' } },
];
const box = { result: 1 };

function ok(host: AutomationHost, operation: AutomationOperation): AutomationValue {
  const response = host.execute({ operations: [...target, operation] });
  if (!response.ok) throw new Error(JSON.stringify(response.results));
  const last = response.results[2]!;
  if (last.status !== 'ok') throw new Error(JSON.stringify(last));
  return last.value;
}

/** The text that reads bold, joined; a run's trailing paragraph break is not its text. */
function boldText(host: AutomationHost): string {
  const value = ok(host, { op: 'readTextRuns', shape: box });
  if (value.kind !== 'textRuns') throw new Error(JSON.stringify(value));
  return value.runs
    .filter((r) => r.font.bold === true)
    .map((r) => r.text.replace(/\r+$/, ''))
    .join('|');
}

const bold = (host: AutomationHost, span: AutomationTextSpan) =>
  ok(host, { op: 'setFont', shape: box, span, font: { bold: true } });

describe('span offsets', () => {
  test('count the text as setText took it: an empty paragraph is one break', () => {
    const host = open();
    ok(host, { op: 'setText', shape: box, text: 'AB\n\nCD\nEF' });
    const text = ok(host, { op: 'readText', shape: box });
    expect(text).toEqual({ kind: 'text', text: 'AB\r\rCD\rEF' });
    bold(host, { start: 4, length: 2 });
    expect(boldText(host)).toBe('CD');
  });

  test('count CR LF as one break, as setText writes it', () => {
    const host = open();
    ok(host, { op: 'setText', shape: box, text: 'AB\r\n\r\nCD\r\nEF' });
    bold(host, { start: 4, length: 2 });
    expect(boldText(host)).toBe('CD');
  });

  test('count a line break as one unit', () => {
    const host = open();
    ok(host, { op: 'setText', shape: box, text: 'AB\vCD\n\nEF\tGH' });
    bold(host, { start: 3, length: 2 });
    expect(boldText(host)).toBe('CD');
    bold(host, { start: 10, length: 2 });
    expect(boldText(host)).toBe('CD|GH');
  });

  test('count a field as its displayed text', () => {
    const fld =
      '<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/>' +
      '<a:t>‹#›</a:t></a:fld>';
    const host = open(`<a:p>${run('AB')}${fld}${run('CD')}</a:p>`);
    expect(ok(host, { op: 'readText', shape: box })).toEqual({ kind: 'text', text: 'AB1CD' });
    bold(host, { start: 3, length: 2 });
    expect(boldText(host)).toBe('CD');
  });
});

describe('setParagraph span', () => {
  const paragraphs = (host: AutomationHost, span: AutomationTextSpan) => {
    const value = ok(host, { op: 'readParagraph', shape: box, span });
    if (value.kind !== 'paragraph') throw new Error(JSON.stringify(value));
    return value.paragraph;
  };
  const set = (
    host: AutomationHost,
    span: AutomationTextSpan,
    paragraph: AutomationParagraphWrite
  ) => ok(host, { op: 'setParagraph', shape: box, span, paragraph });

  test('changes only the paragraphs the span touches', () => {
    const host = open();
    ok(host, { op: 'setText', shape: box, text: 'Title\n\nBody one\nBody two' });
    // 'Body one' is 7 to 15.
    set(host, { start: 7, length: 8 }, { lineSpacing: 0.8, alignment: 'r' });
    expect(paragraphs(host, { start: 0, length: 0 })).toMatchObject({
      lineSpacing: 0.9,
      alignment: 'l',
    });
    expect(paragraphs(host, { start: 7, length: 0 })).toMatchObject({
      lineSpacing: 0.8,
      alignment: 'r',
    });
    expect(paragraphs(host, { start: 16, length: 0 })).toMatchObject({
      lineSpacing: 0.9,
      alignment: 'l',
    });
  });

  test('a span that ends with a paragraph break leaves the next paragraph', () => {
    const host = open();
    ok(host, { op: 'setText', shape: box, text: 'Title\nBody' });
    // 'Title\r': the break belongs to the paragraph it ends.
    set(host, { start: 0, length: 6 }, { alignment: 'ctr' });
    expect(paragraphs(host, { start: 0, length: 6 })).toMatchObject({ alignment: 'ctr' });
    expect(paragraphs(host, { start: 6, length: 4 })).toMatchObject({ alignment: 'l' });
  });

  test('a caret at the start of a paragraph is in that paragraph', () => {
    const host = open();
    ok(host, { op: 'setText', shape: box, text: 'Title\nBody' });
    set(host, { start: 6, length: 0 }, { alignment: 'r' });
    expect(paragraphs(host, { start: 0, length: 5 })).toMatchObject({ alignment: 'l' });
    expect(paragraphs(host, { start: 6, length: 0 })).toMatchObject({ alignment: 'r' });
  });
});
