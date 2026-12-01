// `replaceFont`: one family named in place of another across the deck, through the automation
// host: text runs and their paragraph ends, table cells, layouts, and the theme's font scheme.

import { unzipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { buildPptx, para, shape, table } from '../../../../fixtures/builder.ts';
import { createServerAutomationHost, type AutomationHost, type AutomationOperation } from '../index.ts';

const IN = 914_400;
const CAMBRIA = '<a:latin typeface="Cambria" panose="02040503050406030204" pitchFamily="18" charset="0"/>';
const runIn = (text: string, face = CAMBRIA) => `<a:r><a:rPr lang="en-US">${face}</a:rPr><a:t>${text}</a:t></a:r>`;

const deck = () =>
  buildPptx({
    majorFont: 'Cambria',
    scriptFonts: [['Grek', 'Cambria']],
    layouts: [
      {
        name: 'Serif layout',
        shapes: shape({ id: 2, name: 'Tag', x: 0, y: 0, cx: IN, cy: IN, text: para(runIn('Tag')) }),
      },
    ],
    slides: [
      {
        layoutName: 'Serif layout',
        shapes:
          shape({
            id: 2,
            name: 'Box',
            x: IN,
            y: IN,
            cx: 3 * IN,
            cy: IN,
            text: `<a:p>${runIn('Seven')}<a:endParaRPr lang="en-US">${CAMBRIA}</a:endParaRPr></a:p>`,
          }) +
          table({
            id: 3,
            x: IN,
            y: 3 * IN,
            cx: 2 * IN,
            cy: IN,
            columns: [IN, IN],
            tblPr: '<a:tblPr/>',
            rows:
              `<a:tr h="${IN / 2}">` +
              ['Rest', 'Arial'].map((t, i) =>
                `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${runIn(t, i ? '<a:latin typeface="Arial"/>' : CAMBRIA)}</a:p></a:txBody><a:tcPr/></a:tc>`
              ).join('') +
              '</a:tr>',
          }),
      },
      {
        layout: 'blank',
        shapes: shape({ id: 2, name: 'Low', x: IN, y: IN, cx: IN, cy: IN, text: para(runIn('low', '<a:latin typeface="cambria"/>')) }),
      },
    ],
  });

function open(bytes: Uint8Array): AutomationHost {
  const opened = createServerAutomationHost(bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  return opened.host;
}

function run(host: AutomationHost, operations: AutomationOperation[]) {
  const response = host.execute({ operations });
  if (!response.ok) throw new Error(JSON.stringify(response.results));
  return response.results.map((r) => (r.status === 'ok' ? r.value : { kind: 'null' as const }));
}

/** Each XML part of the saved deck, by name. */
function xmlParts(host: AutomationHost): Record<string, string> {
  const saved = host.save();
  if (!saved.ok) throw new Error(saved.error.code);
  const decoder = new TextDecoder();
  return Object.fromEntries(
    Object.entries(unzipSync(saved.bytes))
      .filter(([name]) => name.endsWith('.xml'))
      .map(([name, bytes]) => [name, decoder.decode(bytes)])
  );
}

describe('replaceFont', () => {
  test('every slide, cell, paragraph end, layout and theme font of the family changes, any case', () => {
    const host = open(deck());
    const [count] = run(host, [{ op: 'replaceFont', from: 'CAMBRIA', to: 'Times New Roman' }]);
    // A run and its paragraph end, a cell, a lower-case name, the layout's tag, the theme.
    expect(count).toEqual({ kind: 'number', value: 6 });
    const parts = xmlParts(host);
    // A script's own fallback face stays: it is that script's choice, not the deck's face.
    expect(parts['ppt/theme/theme1.xml']).toContain('<a:font script="Grek" typeface="Cambria"/>');
    expect(
      Object.entries(parts)
        .filter(([name, xml]) => name !== 'ppt/theme/theme1.xml' && /cambria/i.test(xml))
        .map(([name]) => name)
    ).toEqual([]);
    expect(parts['ppt/theme/theme1.xml'].replace(/<a:font script[^>]*>/g, '')).not.toMatch(/cambria/i);
    // The old face's description goes with it; another family stays.
    expect(Object.values(parts).some((xml) => xml.includes('02040503050406030204'))).toBe(false);
    expect(parts['ppt/slides/slide1.xml']).toContain('<a:latin typeface="Arial"/>');
    expect(parts['ppt/theme/theme1.xml']).toContain('<a:majorFont><a:latin typeface="Times New Roman"/>');
  });

  test('one slide only, and a name that is no name is refused by name', () => {
    const host = open(deck());
    const [, count] = run(host, [
      { op: 'getSlide', key: { index: 1 } },
      { op: 'replaceFont', from: 'Cambria', to: 'Times New Roman', slide: { result: 0 } },
    ]);
    expect(count).toEqual({ kind: 'number', value: 1 });
    const parts = xmlParts(host);
    expect(parts['ppt/slides/slide1.xml']).toContain('Cambria');
    expect(parts['ppt/slides/slide2.xml']).not.toMatch(/cambria/i);
    for (const [from, to, name] of [
      ['  ', 'Arial', 'from'],
      ['Cambria', 7, 'to'],
    ] as const) {
      const response = host.execute({ operations: [{ op: 'replaceFont', from, to } as never] });
      expect(response.results[0]).toMatchObject({ error: { code: 'invalid-argument', detail: name } });
    }
  });
});
