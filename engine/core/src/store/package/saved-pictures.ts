// Remove unused image data and merge identical image parts in the export view only. The live
// package retains undo state.
import {
  asciiFold,
  normalizePartName,
  partNameKey,
  resolveInternalTarget,
  sha256FontBytes,
} from '@eigenpal/ooxml-core';
import {
  CONTENT_TYPES_PART,
  contentTypeOf,
  equivalentPartName,
  relsPartName,
  type PptxPackage,
} from './package.ts';
import { NS, REL } from './namespaces.ts';
import { attr, elements } from './query.ts';
import type { Element, Node } from './tree.ts';

const OWNERS = new Set(['sld', 'sldLayout', 'sldMaster', 'notes', 'notesMaster', 'handoutMaster']);

/** Cap reference collection and searches. Exhausting the budget retains image relationships. */
const MAX_REFERENCE_WORK = 4 * 1024 * 1024;
const REL_ATTRIBUTES = new Set(['Id', 'Type', 'Target', 'TargetMode']);
const NAME_CHARACTER = /[\p{L}\p{N}\p{M}_.-]/u;

/** Recognize a complete id inside extension syntax without confusing rId1 with rId10. */
function containsId(value: string, id: string): boolean {
  for (let at = value.indexOf(id); at >= 0; at = value.indexOf(id, at + id.length)) {
    const before = value[at - 1];
    const after = value[at + id.length];
    if ((!before || !NAME_CHARACTER.test(before)) && (!after || !NAME_CHARACTER.test(after)))
      return true;
  }
  return false;
}

/** Keep ids embedded in unknown attribute or text syntax, such as extension JSON. */
function imageReferences(root: Element, references: number): ((id: string) => boolean) | null {
  const values = new Set<string>();
  const pending: Node[] = [root];
  let remaining = MAX_REFERENCE_WORK;
  const collect = (value: string): boolean => {
    remaining -= value.length + 1;
    if (remaining < 0) return false;
    values.add(value);
    return true;
  };
  while (pending.length) {
    if (--remaining < 0) return null;
    const node = pending.pop()!;
    if (node.type === 'element') {
      for (const a of node.attrs) if (!collect(a.value)) return null;
      for (const child of node.children) pending.push(child);
    } else if (!collect(node.value)) return null;
  }
  // Decide the budget before dropping anything. Attribute order cannot change which
  // relationships survive on replicas with equivalent source XML.
  if ((MAX_REFERENCE_WORK - remaining) * references > MAX_REFERENCE_WORK) return null;
  return (id) => {
    if (values.has(id)) return true;
    for (const value of values) if (containsId(value, id)) return true;
    return false;
  };
}

/**
 * Project save-only relationship cleanup and identical-image deduplication without changing the
 * store or room. Unknown relationship types and opaque owners retain their targets. Unreadable
 * relationship lists or internal targets disable cleanup, because they can name any image in the
 * package.
 */
export function savedPictureParts(pkg: PptxPackage): PptxPackage['parts'] {
  const parts = new Map(pkg.parts);
  const referenced = new Set<string>();
  const pinned = new Set<string>();
  const relsEntries: {
    name: string;
    source: string;
    imageTargets: Map<string, string>;
  }[] = [];
  for (const [name, part] of pkg.parts) {
    if (!asciiFold(name).endsWith('.rels')) continue;
    const match = /^(.*)\/_rels\/([^/]+)\.rels$/i.exec(name);
    const source =
      asciiFold(name) === '/_rels/.rels' ? '/' : match ? `${match[1]}/${match[2]}` : null;
    if (
      source === null ||
      part.kind !== 'xml' ||
      part.xml.root.ns !== NS.rel ||
      part.xml.root.local !== 'Relationships' ||
      part.xml.root.attrs.length > 0
    )
      return pkg.parts;
    const owner = pkg.parts.get(equivalentPartName(pkg, source) ?? source);
    const knownOwner =
      owner?.kind === 'xml' && owner.xml.root.ns === NS.p && OWNERS.has(owner.xml.root.local);
    const relationships = elements(part.xml.root);
    // Only an image relationship can go: an owner without one isn't read.
    const used =
      knownOwner && relationships.some((rel) => attr(rel, 'Type') === REL.image)
        ? imageReferences(owner.xml.root, relationships.length)
        : null;
    const dropped = new Set<string>();
    const imageTargets = new Map<string, string>();
    for (const rel of relationships) {
      if (rel.ns !== NS.rel || rel.local !== 'Relationship') return pkg.parts;
      // Extension metadata can also name another relationship. Preserve the whole package
      // when its meaning is unknown, including metadata on external relationships.
      if (
        rel.children.length > 0 ||
        rel.attrs.some((a) => a.ns !== '' || !REL_ATTRIBUTES.has(a.local))
      )
        return pkg.parts;
      if (attr(rel, 'TargetMode') === 'External') continue;
      const target = resolveInternalTarget(
        source === '/' ? '/x' : source,
        attr(rel, 'Target') ?? ''
      );
      if (!target.ok) return pkg.parts;
      const key = partNameKey(target.partName);
      const id = attr(rel, 'Id');
      const isImage = attr(rel, 'Type') === REL.image;
      if (used && id && isImage && !used(id)) {
        dropped.add(rel.id);
      } else {
        referenced.add(key);
        if (knownOwner && isImage) imageTargets.set(rel.id, key);
        else pinned.add(key);
      }
    }
    if (imageTargets.size) relsEntries.push({ name, source, imageTargets });
    if (dropped.size)
      parts.set(name, {
        ...part,
        xml: {
          ...part.xml,
          root: {
            ...part.xml.root,
            children: part.xml.root.children.filter((n) => !dropped.has(n.id)),
          },
        },
      });
  }

  // Merge identical referenced binary image parts by (content type, exact bytes).
  const redirect = duplicateImageRedirects(pkg, referenced, pinned);
  if (redirect.size) {
    for (const dupKey of redirect.keys()) referenced.delete(dupKey);
    for (const { name, source, imageTargets } of relsEntries) {
      let touched = false;
      for (const targetKey of imageTargets.values()) {
        if (redirect.has(targetKey)) {
          touched = true;
          break;
        }
      }
      if (!touched) continue;
      const current = parts.get(name);
      if (current?.kind !== 'xml') continue;
      parts.set(name, {
        ...current,
        xml: {
          ...current.xml,
          root: {
            ...current.xml.root,
            children: current.xml.root.children.map((node) => {
              if (node.type !== 'element') return node;
              const targetKey = imageTargets.get(node.id);
              const canonical = targetKey ? redirect.get(targetKey) : undefined;
              if (!canonical) return node;
              const relTarget = relativePartTarget(source === '/' ? '/x' : source, canonical);
              return {
                ...node,
                attrs: node.attrs.map((a) =>
                  a.ns === '' && a.local === 'Target' ? { ...a, value: relTarget } : a
                ),
              };
            }),
          },
        },
      });
    }
  }

  const removed = new Set<string>();
  for (const [name, part] of pkg.parts) {
    // Parsed package metadata is never image data, even under an incorrect content type.
    if (part.kind !== 'binary') continue;
    if (!contentTypeOf(pkg, name)?.toLowerCase().startsWith('image/')) continue;
    if (
      referenced.has(partNameKey(name)) ||
      equivalentPartName(pkg, relsPartName(name)) !== undefined
    )
      continue;
    parts.delete(name);
    removed.add(partNameKey(name));
  }
  const types = parts.get(CONTENT_TYPES_PART);
  if (removed.size && types?.kind === 'xml')
    parts.set(CONTENT_TYPES_PART, {
      ...types,
      xml: {
        ...types.xml,
        root: {
          ...types.xml.root,
          children: types.xml.root.children.filter(
            (n) =>
              n.type !== 'element' ||
              n.ns !== NS.ct ||
              n.local !== 'Override' ||
              !removed.has(overrideKey(n))
          ),
        },
      },
    });
  return parts;
}

/** Map duplicate image part keys to the canonical part name with identical content type and bytes. */
function duplicateImageRedirects(
  pkg: PptxPackage,
  referenced: ReadonlySet<string>,
  pinned: ReadonlySet<string>
): Map<string, string> {
  const candidates: {
    name: string;
    key: string;
    type: string;
    bytes: Uint8Array;
    pinned: boolean;
  }[] = [];
  for (const [name, part] of pkg.parts) {
    if (part.kind !== 'binary') continue;
    const type = contentTypeOf(pkg, name)?.toLowerCase();
    if (!type?.startsWith('image/')) continue;
    const key = partNameKey(name);
    if (!referenced.has(key)) continue;
    const isPinned = pinned.has(key) || equivalentPartName(pkg, relsPartName(name)) !== undefined;
    candidates.push({ name, key, type, bytes: part.bytes, pinned: isPinned });
  }
  const redirect = new Map<string, string>();
  if (candidates.length < 2) return redirect;

  // Pre-group by content type and byte length before hashing to avoid unnecessary SHA-256 work.
  const byLength = new Map<string, typeof candidates>();
  for (const entry of candidates) {
    const bucketKey = `${entry.type}\0${entry.bytes.byteLength}`;
    const bucket = byLength.get(bucketKey);
    if (bucket) bucket.push(entry);
    else byLength.set(bucketKey, [entry]);
  }
  for (const bucket of byLength.values()) {
    if (bucket.length < 2) continue;
    // Prefer a pinned part as canonical (so opaque/non-image references keep their target),
    // otherwise pick the lexicographically smallest normalized part key for determinism.
    bucket.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    const byHash = new Map<string, (typeof candidates)[number][]>();
    for (const entry of bucket) {
      const digest = sha256FontBytes(entry.bytes);
      const list = byHash.get(digest);
      if (!list) {
        byHash.set(digest, [entry]);
        continue;
      }
      const match = list.find((other) => bytesEqual(other.bytes, entry.bytes));
      if (!match) {
        list.push(entry);
        continue;
      }
      if (!entry.pinned) redirect.set(entry.key, match.name);
    }
  }
  return redirect;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** Relative URI target from one package part to another (`../media/image1.png`). */
function relativePartTarget(from: string, to: string): string {
  const a = from.split('/').slice(1, -1);
  const b = to.split('/').slice(1);
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i += 1;
  return [
    ...a.slice(i).map(() => '..'),
    ...b.slice(i).map((seg) => encodeURI(seg).replaceAll('#', '%23').replaceAll('?', '%3F')),
  ].join('/');
}

/** Content type override names use the same URI decoding as the package reader. */
function overrideKey(node: Element): string {
  const normalized = normalizePartName(attr(node, 'PartName') ?? '');
  return normalized.ok ? partNameKey(normalized.partName) : '';
}
