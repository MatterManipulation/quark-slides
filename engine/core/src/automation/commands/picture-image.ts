// Change Picture: new image bytes in a picture (`p:pic`, CT_Picture, ECMA-376 Part 1, 19.3.1.37)
// that keeps its id, name, alt text, place in the z-order, effects, and outline. The editor's
// Change Picture (`editor/picture-commands.ts`) and the automation's `replacePicture` run it.

import { attr, child, elements, NS, type Element } from '../../store/index.ts';
import { CommandRefusal, type OpBatch } from './op-batch.ts';
import { addImagePart, specFromXml } from './shape-commands.ts';

/** The `a:ext/@uri` of the 2010 picture layer (artistic effects, `a14:imgProps`). */
export const IMG_PROPS_EXT = '{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}';
/** The `a:ext/@uri` of an SVG alternative (`asvg:svgBlip`). */
export const SVG_BLIP_EXT = '{96DAC541-7B7A-43D3-8B79-37D633B846F1}';

/** A frame in its parent's space, in EMU. */
interface Frame {
  readonly x: number;
  readonly y: number;
  readonly cx: number;
  readonly cy: number;
}

/**
 * The frame of a new image (`aspect`, its width over its height) in a picture whose frame is
 * `box`: it fits in the old frame, about the same center, with its own aspect. An image with
 * the frame's aspect keeps the frame exactly (the very `box`): a size within 1 EMU of the old
 * one is only rounding (file sizes are whole EMU), not a resize.
 */
export function fitPictureFrame<B extends Frame>(box: B, aspect: number): B {
  const wide = aspect > box.cx / box.cy;
  const cx = wide ? box.cx : box.cy * aspect;
  const cy = wide ? box.cx / aspect : box.cy;
  if (Math.abs(cx - box.cx) <= 1 && Math.abs(cy - box.cy) <= 1) return box;
  return { ...box, x: box.x + (box.cx - cx) / 2, y: box.y + (box.cy - cy) / 2, cx, cy };
}

/**
 * Embed new image bytes in a picture's blip: a link ("Insert and Link") and the extensions
 * that describe the old image (SVG, the picture layer) go, and the crop (`a:srcRect`) is
 * removed. The frame does not change (`fitPictureFrame` gives the new one). The old image and
 * its relationship stay: in a shared document another participant may still use them (a
 * concurrent duplicate), and a save drops what nothing names (`savedPictureParts`).
 */
export function setPictureImage(
  batch: OpBatch,
  part: string,
  pic: Element,
  bytes: Uint8Array,
  mime: string
): void {
  const blipFill = child(pic, 'p:blipFill');
  if (!blipFill) throw new CommandRefusal('errors.malformed');
  const rId = addImagePart(batch, part, bytes, mime);
  const blip = child(blipFill, 'a:blip');
  if (blip) {
    batch.push({
      op: 'setAttribute',
      part,
      node: blip.id,
      name: { ns: NS.r, local: 'embed' },
      value: rId,
    });
    // A linked picture would show the old file again on refresh.
    if (attr(blip, 'r:link') !== undefined)
      batch.push({
        op: 'setAttribute',
        part,
        node: blip.id,
        name: { ns: NS.r, local: 'link' },
        value: null,
      });
    const extLst = child(blip, 'a:extLst');
    for (const ext of elements(extLst)) {
      const uri = attr(ext, 'uri');
      if (uri === SVG_BLIP_EXT || uri === IMG_PROPS_EXT)
        batch.push({ op: 'removeNode', part, node: ext.id });
    }
    if (extLst && elements(batch.element(part, extLst.id)).length === 0)
      batch.push({ op: 'removeNode', part, node: extLst.id });
  } else
    batch.insert({
      op: 'insertNode',
      part,
      parent: blipFill.id,
      index: 0,
      spec: specFromXml(`<a:blip r:embed="${rId}"/>`),
    });
  const crop = child(batch.element(part, blipFill.id), 'a:srcRect');
  if (crop) batch.push({ op: 'removeNode', part, node: crop.id });
}
