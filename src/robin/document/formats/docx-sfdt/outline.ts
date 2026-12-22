/**
 * What the outline shows after each node's id and kind (contract section 3), and what `find`
 * searches: the lab's measured outline (WP3 F4), ported. A paragraph shows its named style, a
 * clipped text, page breaks, bookmarks, fields, images and the bindings in it; a table its size;
 * a row its cells' text, its row key and its bindings; a control its binding; every node its
 * pending change. Feature marks name the cards that teach them.
 */
import type { DocumentView, FeatureMark } from '../../pack';
import type { NfNode } from '../../tree';
import { hasPendingInside, walk } from '../../tree';
import { shortCardId } from '../../envelope';
import { HEADER_FOOTER, INLINE_KINDS, KIND } from './adapter/keys';
import { revisionsIn } from './adapter/revisions';
import { bindingMarks } from './features/formula';
import { sectionMarkerMark } from './features/sectionMarker';
import { goneOnAccept } from './projections';
import { SECTION_BREAKS } from './schema';
import { viewToc } from './toc';
import { docxTree } from './tree';
import { arr } from './util';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** The characters of text a line previews: enough to find a thing by, short enough to scan. */
export const PREVIEW = 60;

const clip = (s: string, n = PREVIEW) => {
  const t = s.replace(/\f/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}... (${t.length} chars)` : t;
};

/** A paragraph's own text: its runs, including those inside inline controls. */
export function ownText(
  node: NfNode,
  shown = (_run: NfNode, text: string) => text
): string | null {
  if (node.kind !== KIND.paragraph) return null;
  let out = '';
  const rec = (inlines: unknown) => {
    for (const i of arr<NfNode>(inlines)) {
      if (i.kind === KIND.run && typeof i.text === 'string')
        out += shown(i, i.text);
      if (Array.isArray(i.inlines)) rec(i.inlines);
    }
  };
  rec(node.inlines);
  return out;
}

export const searchText = (node: NfNode): string | null =>
  ownText(node, (run, text) =>
    goneOnAccept(run) ? '\0'.repeat(text.length) : text
  );

/** The text of a list of blocks, a nested table as `[table]`. */
const blocksText = (blocks: unknown): string =>
  arr<NfNode>(blocks)
    .map((b) =>
      b.kind === KIND.table
        ? '[table]'
        : Array.isArray(b.blocks)
        ? blocksText(b.blocks)
        : ownText(b) ?? ''
    )
    .join(' ');
const cellText = (cell: NfNode): string => blocksText(cell.blocks);
/** A control's own text: its runs, or its blocks'. */
const controlText = (node: NfNode): string =>
  Array.isArray(node.blocks)
    ? blocksText(node.blocks)
    : ownText({ ...node, kind: KIND.paragraph }) ?? '';
/** A container's quoted text and a space, or nothing when it holds no text of its own. */
const preview = (text: string): string => {
  const t = clip(text.replace(/\[table\]/g, ''));
  return t ? `"${t}" ` : '';
};
/** A text box's text, from its frame's blocks. */
const frameText = (node: NfNode): string =>
  isObject(node.textFrame) ? blocksText(node.textFrame.blocks) : '';

/** Whose change a revision is: Robin's by its card, anyone else's by name */
const whose = (r: { group?: string; author?: string | null }): string =>
  r.group ? `card ${shortCardId(r.group)}` : r.author ? `by ${r.author}` : '';

// A later card's deletion stacked on an insertion shows as both
const describe = (pending: unknown): string =>
  revisionsIn(pending)
    .map((r) => {
      const who = whose(r);
      return who.startsWith('card')
        ? `${r.kind}, ${who}`
        : `${r.kind} ${who}`.trim();
    })
    .join(', then ');

const pendingTag = (n: NfNode): string => {
  if (!isObject(n.pending)) return '';
  const own = describe(n.pending);
  const mark = isObject(n.pending.mark) ? describe(n.pending.mark) : '';
  if (!own) return mark ? ` [mark pending ${mark}]` : '';
  return ` [pending ${own}${mark ? `; mark pending ${mark}` : ''}]`;
};

/** The cards and people whose changes are pending below a node, or empty when none are */
function changesInside(node: NfNode): string {
  if (!hasPendingInside(node, docxTree)) return '';
  const who = new Set<string>();
  walk(node, docxTree, ({ node: n }) => {
    if (n === node || !isObject(n.pending)) return;
    for (const r of [...revisionsIn(n.pending), ...revisionsIn(n.pending.mark)])
      who.add(whose(r));
  });
  const named = [...who].filter(Boolean);
  return `tracked changes inside${named.length ? `: ${named.join(', ')}` : ''}`;
}

const trackedTag = (n: NfNode): string => {
  const inside = changesInside(n);
  return inside ? ` (${inside})` : '';
};

function bindingsIn(node: NfNode, view: DocumentView): string[] {
  const out: string[] = [];
  const rec = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(rec);
    if (!isObject(n)) return;
    if (n.kind === KIND.table && n !== node) return;
    if (
      n.kind === KIND.control &&
      isObject(n.binding) &&
      n.binding.name !== undefined
    ) {
      const b = n.binding;
      const used = view.annotation(String(n.id))?.usedBy;
      out.push(
        `${n.id}:${b.name}${b.expr ? `=${b.expr}` : ''}${
          b.global ? ' global' : ''
        }${used?.length ? ` usedBy[${used.join(',')}]` : ''}`
      );
    }
    for (const [k, v] of Object.entries(n))
      if (k !== 'binding' && k !== 'pending') rec(v);
  };
  rec(node.kind === KIND.row ? node.cells : node.inlines ?? node.blocks);
  return out;
}

function inlineFlags(p: NfNode): string[] {
  const flags: string[] = [];
  const marks: string[] = [];
  let fields = 0;
  let images = 0;
  for (const i of arr<NfNode>(p.inlines)) {
    if (i.kind === KIND.bookmark && !String(i.name ?? '').startsWith('_'))
      marks.push(`${i.bookmarkType === 0 ? 'start' : 'end'} ${i.name}`);
    if (i.kind === KIND.field && i.fieldType === 0) fields += 1;
    if (i.kind === KIND.image) images += 1;
  }
  if ((ownText(p) ?? '').includes('\f')) flags.push('page break');
  if (marks.length) flags.push(`bookmark ${marks.join(', ')}`);
  if (fields) flags.push(`${fields} field(s)`);
  if (images) flags.push(`${images} image(s)`);
  return flags;
}

/** Everything after the id and kind tokens of a node's outline line. */
export function detail(node: NfNode, view: DocumentView): string {
  const formats = view.nf.formats;
  const styleName = (ref: unknown) =>
    typeof ref === 'string' && typeof formats[ref]?.styleName === 'string'
      ? (formats[ref].styleName as string)
      : null;
  const used = view.annotation(node.id)?.usedBy;
  const usedBy = used?.length ? ` usedBy[${used.join(',')}]` : '';
  switch (node.kind) {
    case KIND.section: {
      const index = arr<NfNode>(view.nf.root.sections).findIndex(
        (s) => s.id === node.id
      );
      const written =
        typeof node.style === 'string'
          ? formats[node.style]?.breakCode
          : undefined;
      // the editor lays out any break it does not know as a new page
      const brk =
        written === undefined || SECTION_BREAKS.includes(String(written))
          ? written
          : 'NewPage';
      return `${index + 1}${brk ? ` (break: ${brk})` : ''}${pendingTag(node)}`;
    }
    case KIND.paragraph: {
      const sn = styleName(node.style);
      const flags = inlineFlags(node);
      // every paragraph holding the contents, the ones holding its begin and end included (a
      // title before the begin stays the document's: the refusal covers only the field)
      if (viewToc(view)?.paragraphs.includes(node))
        flags.push('toc (refreshed by the editor)');
      const inside = changesInside(node);
      if (inside) flags.push(inside);
      const marks = sectionMarkerMark(node, ownText(node)).map(
        (m) => `section-marker ${m.value}`
      );
      const bs = bindingsIn(node, view);
      return `${sn ? `[${sn}] ` : ''}"${clip(ownText(node) ?? '')}"${
        flags.length || marks.length
          ? ` (${[...flags, ...marks].join('; ')})`
          : ''
      }${pendingTag(node)}${bs.length ? `  {${bs.join('; ')}}` : ''}`;
    }
    case KIND.table: {
      const rows = arr<NfNode>(node.rows);
      const cols = Math.max(
        0,
        ...rows.map((r) => arr<unknown>(r.cells).length)
      );
      return `${rows.length} rows x ${cols} cells${pendingTag(node)}`;
    }
    case KIND.row: {
      const cells = clip(arr<NfNode>(node.cells).map(cellText).join(' | '));
      const bs = bindingsIn(node, view);
      let key: string | null = null;
      const rec = (n: unknown) => {
        if (key || !isObject(n)) {
          if (Array.isArray(n)) n.forEach(rec);
          return;
        }
        if (isObject(n.binding) && typeof n.binding.row === 'string')
          key = n.binding.row;
        for (const v of Object.values(n)) rec(v);
      };
      rec(node.cells);
      const rowFlags: string[] = [];
      if (
        typeof node.style === 'string' &&
        formats[node.style]?.isHeader === true
      )
        rowFlags.push('header');
      const insideRow = changesInside(node);
      if (insideRow) rowFlags.push(insideRow);
      return `"${cells}"${
        rowFlags.length ? ` (${rowFlags.join('; ')})` : ''
      }${pendingTag(node)}${
        bs.length ? `  {${key ? `row=${key}; ` : ''}${bs.join('; ')}}` : ''
      }`;
    }
    case KIND.cell:
      return `"${clip(cellText(node))}"${pendingTag(node)}${trackedTag(node)}`;
    case KIND.control: {
      const b = isObject(node.binding) ? node.binding : null;
      const what = b
        ? b.table !== undefined
          ? `(bound table "${b.table}")`
          : `(binding ${b.name}${b.expr ? `=${b.expr}` : ''})`
        : '';
      return (
        `${Array.isArray(node.blocks) ? 'block ' : ''}${preview(
          controlText(node)
        )}${what}${usedBy}${pendingTag(node)}`.trim() + trackedTag(node)
      );
    }
    case KIND.run:
      return `"${clip(String(node.text ?? ''))}"${pendingTag(node)}`;
    case KIND.bookmark:
      return `${node.bookmarkType === 0 ? 'start' : 'end'} ${node.name}`;
    case KIND.field:
      return `${
        node.fieldType === 0
          ? 'begin'
          : node.fieldType === 2
          ? 'separator'
          : 'end'
      }${pendingTag(node)}`;
    case KIND.image:
      return `${node.width ?? '?'} x ${node.height ?? '?'}${pendingTag(node)}`;
    case KIND.shape:
      return (
        `text box ${preview(frameText(node))}${pendingTag(node)}`.trim() +
        trackedTag(node)
      );
    default:
      return pendingTag(node).trim();
  }
}

/** A story label before a section's child lists: body, header, footer, firstPageHeader and so on. */
export function listLabel(node: NfNode, key: string): string | null {
  if (node.kind !== KIND.section) return null;
  if (key === 'blocks') return 'body';
  return key.startsWith(`${HEADER_FOOTER}/`) ? key.split('/')[1] : null;
}

/**
 * Below block level: runs and the other inlines (an inline control's binding shows in its
 * paragraph's line), and cells (a row's line previews their text). A text box stays: it holds
 * blocks of its own.
 */
export function belowBlocks(node: NfNode): boolean {
  if (node.kind === KIND.cell) return true;
  if (node.kind === KIND.shape) return false;
  if (node.kind === KIND.control) return !Array.isArray(node.blocks);
  return INLINE_KINDS.has(node.kind);
}

export function features(node: NfNode): FeatureMark[] {
  return [...bindingMarks(node), ...sectionMarkerMark(node, ownText(node))];
}
