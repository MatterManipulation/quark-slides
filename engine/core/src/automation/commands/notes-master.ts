// The notes master (`p:notesMaster`, ECMA-376 Part 1, 13.3.4 and 19.3.1.27) that every notes
// slide names. A deck has one or none: a deck with none gets one with its first notes.

import {
  CONTENT_TYPE,
  equivalentPartName,
  NS,
  type PptxPackage,
  presentationInfo,
  REL,
  relationshipsOf,
  xmlPartOf,
} from '../../store/index.ts';
import type { OpBatch } from './op-batch.ts';
import {
  addOverrides,
  addRelationship,
  freePartName,
  removeRelationships,
  xmlAttr,
  XML_DECL,
} from './package-edits.ts';
import { specFromXml } from './shape-commands.ts';
import { NS_DECL, SP_TREE_HEAD } from './slide-commands.ts';

/**
 * The notes master part of the presentation. One it doesn't list, but relates to or has notes
 * slides that name, is listed; with none, one is added.
 */
export function notesMasterOf(batch: OpBatch): string {
  const { presentationPart, notesMasterPart, slides } = presentationInfo(batch.pkg);
  const listed = notesMasterNamed(batch.pkg, notesMasterPart);
  if (listed) return listed;
  const mastersOf = (part: string | undefined) =>
    part ? relationshipsOf(batch.pkg, part).filter((r) => r.type === REL.notesMaster) : [];
  const related = mastersOf(presentationPart);
  const master =
    [...related, ...slides.flatMap((slide) => mastersOf(slide.notesPart))]
      .map((r) => notesMasterNamed(batch.pkg, r.target))
      .find((name) => name !== undefined) ?? addNotesMaster(batch);
  // The presentation keeps one relationship to a notes master, by the part's own name.
  removeRelationships(
    batch,
    presentationPart,
    related.map((r) => r.id)
  );
  listNotesMaster(batch, addRelationship(batch, presentationPart, REL.notesMaster, master));
  return master;
}

/**
 * The own name of the part that `target` names, in any casing, unless its root says it isn't a
 * notes master. One whose XML can't be read counts as one, and is left alone.
 */
function notesMasterNamed(pkg: PptxPackage, target: string | undefined): string | undefined {
  const name = target && equivalentPartName(pkg, target);
  const root = name ? xmlPartOf(pkg, name)?.root : undefined;
  return !root || (root.ns === NS.p && root.local === 'notesMaster') ? name : undefined;
}

/** Add a notes master part with a theme of its own. */
function addNotesMaster(batch: OpBatch): string {
  const { width, height } = presentationInfo(batch.pkg);
  const theme = freePartName(batch, '/ppt/theme/theme', '.xml');
  batch.push({ op: 'addPart', part: theme, xml: THEME });
  const master = freePartName(batch, '/ppt/notesMasters/notesMaster', '.xml');
  batch.push({ op: 'addPart', part: master, xml: notesMasterXml(width, height) });
  addRelationship(batch, master, REL.theme, theme);
  addOverrides(batch, [
    [theme, CONTENT_TYPE.theme],
    [master, CONTENT_TYPE.notesMaster],
  ]);
  return master;
}

/**
 * Make relationship `rId` the presentation's one notes master: `p:notesMasterIdLst` holds at
 * most one entry and comes right after `p:sldMasterIdLst` (19.2.1.26). A list there names no
 * part any more, and goes.
 */
export function listNotesMaster(batch: OpBatch, rId: string): void {
  const part = presentationInfo(batch.pkg).presentationPart;
  const places = (local: string) =>
    xmlPartOf(batch.pkg, part)!.root.children.flatMap((c, i) =>
      c.type === 'element' && c.ns === NS.p && c.local === local ? [{ id: c.id, i }] : []
    );
  for (const { id } of places('notesMasterIdLst')) batch.push({ op: 'removeNode', part, node: id });
  batch.insert({
    op: 'insertNode',
    part,
    parent: xmlPartOf(batch.pkg, part)!.root.id,
    index: (places('sldMasterIdLst')[0]?.i ?? -1) + 1,
    spec: specFromXml(
      `<p:notesMasterIdLst><p:notesMasterId r:id="${xmlAttr(rId, 'rId')}"/></p:notesMasterIdLst>`
    ),
  });
}

/** Where PowerPoint puts the slide's picture on a 7.5 × 10 in notes page: centered in this box. */
const PICTURE = { x: 685_800, y: 1_143_000, cx: 5_486_400, cy: 3_086_100 };

/** The notes master as PowerPoint starts one, with its slide picture and notes placeholders. */
function notesMasterXml(width: number, height: number): string {
  const scale = Math.min(PICTURE.cx / width, PICTURE.cy / height);
  const [cx, cy] = [Math.round(width * scale), Math.round(height * scale)];
  const x = PICTURE.x + Math.round((PICTURE.cx - cx) / 2);
  const y = PICTURE.y + Math.round((PICTURE.cy - cy) / 2);
  const levels = Array.from(
    { length: 9 },
    (_, i) =>
      `<a:lvl${i + 1}pPr marL="${i * 457_200}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">` +
      '<a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>' +
      `<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${i + 1}pPr>`
  );
  return (
    `${XML_DECL}<p:notesMaster ${NS_DECL}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${SP_TREE_HEAD}` +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr>' +
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    '<a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="685800" y="4400550"/><a:ext cx="5486400" cy="3600450"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
    '<p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp>' +
    '</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    `<p:notesStyle>${levels.join('')}</p:notesStyle></p:notesMaster>`
  );
}

const FILL = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const line = (w: number): string =>
  `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${FILL}<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
const EFFECT = '<a:effectStyle><a:effectLst/></a:effectStyle>';
const fonts = (latin: string): string =>
  `<a:latin typeface="${latin}"/><a:ea typeface=""/><a:cs typeface=""/>`;

/** The Office theme's colors and fonts, which PowerPoint gives a new notes master, with plain
 * styles (the three of each kind that 20.1.4.1.14 `fmtScheme` asks for). */
const THEME =
  `${XML_DECL}<a:theme xmlns:a="${NS.a}" name="Office Theme"><a:themeElements><a:clrScheme name="Office">` +
  '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
  Object.entries({
    dk2: '44546A',
    lt2: 'E7E6E6',
    accent1: '4472C4',
    accent2: 'ED7D31',
    accent3: 'A5A5A5',
    accent4: 'FFC000',
    accent5: '5B9BD5',
    accent6: '70AD47',
    hlink: '0563C1',
    folHlink: '954F72',
  })
    .map(([name, hex]) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`)
    .join('') +
  `</a:clrScheme><a:fontScheme name="Office"><a:majorFont>${fonts('Calibri Light')}</a:majorFont><a:minorFont>${fonts('Calibri')}</a:minorFont></a:fontScheme>` +
  `<a:fmtScheme name="Office"><a:fillStyleLst>${FILL.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
  `<a:effectStyleLst>${EFFECT.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${FILL.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
