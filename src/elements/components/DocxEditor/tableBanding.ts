// Banded table rows (alternating white/gray) in the document editor.
//
// Proposal templates color body rows two ways:
//   1. Direct cell shading, alternating per row (<w:tcPr><w:shd w:fill=.../>).
//   2. A table style with horizontal banding: <w:tblStyle> naming a style whose
//      <w:tblStylePr w:type="band1Horz|band2Horz"> carries the fill, switched on
//      by the table's <w:tblLook w:noHBand="0">.
//
// Syncfusion 34.1.31 supports neither as banding. Its model has no table-style
// conditional formatting and no tblLook at all (WTableStyle is a bare name;
// parseTableFormat reads only styleName), so (2) never renders as bands, and
// its Word export writes table styles as name/basedOn stubs with no tblLook -
// Word then has nothing to band with either. And insertRow copies the cell
// formats of the row it was inserted from, so with (1) - or with (2) once the
// import service has flattened the bands into cell fills - every insert leaves
// two rows of the same color next to each other.
//
// So:
//   - On open, read the bands from the .docx itself (styles.xml + each table's
//     tblStyle/tblLook) and paint them into the cells. A cell keeps its own
//     direct fill: only cells that are unfilled or carry one of the band fills
//     are band-managed.
//   - On insert/delete row and insert column, recompute: style-banded tables
//     re-band from row position; direct-fill tables whose body rows alternate
//     between exactly two fills re-apply that alternation. Header rows, "Total"
//     rows and any other fill are left alone. This runs inside the edit, before
//     the table is laid out, so undo/redo snapshot the corrected fills.
//   - On export, take the band fills back out of style-banded tables and write
//     tblLook and the table style's full definition, so Word re-bands the table
//     itself after any later insert.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NONE = 'none';

export interface TableLook {
  firstRow: boolean;
  lastRow: boolean;
  firstColumn: boolean;
  lastColumn: boolean;
  noHBand: boolean;
  noVBand: boolean;
}

/** A table style that bands rows, resolved through its basedOn chain. */
export interface BandStyle {
  id: string;
  name: string;
  /** Normalized fills (6-digit uppercase hex, or 'none'); undefined = no rule. */
  band1?: string;
  band2?: string;
  rowBandSize: number;
  /** The style's own <w:style> element, for restoring it on export. */
  xml: string;
}

export interface BandSpec {
  style: BandStyle;
  look: TableLook;
}

export interface TableBandingSource {
  /** Band styles by styleId AND by display name (the import may use either). */
  styles: Map<string, BandStyle>;
  /** Main-body tables in document order, as the .docx has them. */
  tables: Array<{ styleId?: string; look: TableLook; rowCount: number }>;
  /** Per style, the look of the first table using it (fallback lookups). */
  styleLooks: Map<string, TableLook>;
}

const SOURCE_KEY = '__featheryTableBandingSource';
const PATCH_KEY = '__featheryTableBanding';
const LAYOUT_HOOK_KEY = '__featheryTableBandingLayout';
const CLONE_PATCH_KEY = '__featheryTableBandingClone';

// Specs by live table widget (the first split part). Module-level so the
// TableWidget.clone patch (shared prototype) can carry them onto the clones
// undo/redo swap into the document.
const SPECS = new WeakMap<object, BandSpec>();

// ---------------------------------------------------------------------------
// Colors

/** 'F5F5F5' for '#F5F5F5', '#f5f5f5ff', 'F5F5F5'; 'none' for no fill. */
export function normalizeFill(value: unknown): string {
  if (typeof value !== 'string') return NONE;
  const v = value.trim().replace(/^#/, '').toUpperCase();
  if (!v || v === 'EMPTY' || v === 'AUTO' || v === 'NONE') return NONE;
  // Syncfusion writes #RRGGBBAA; a zero alpha is "no color".
  if (v.length === 8 && v.endsWith('00')) return NONE;
  return v.slice(0, 6);
}

// ---------------------------------------------------------------------------
// Reading the .docx

const wAttr = (el: Element | null | undefined, name: string): string | null =>
  el ? el.getAttributeNS(W_NS, name) ?? el.getAttribute(`w:${name}`) : null;

const wChildren = (el: Element | null | undefined, name: string): Element[] =>
  el
    ? Array.from(el.childNodes).filter(
        (n): n is Element =>
          n.nodeType === 1 &&
          (n as Element).namespaceURI === W_NS &&
          (n as Element).localName === name
      )
    : [];

const wChild = (el: Element | null | undefined, name: string) =>
  wChildren(el, name)[0] ?? null;

// Word 2007+ writes tblLook as attributes and/or a w:val bitmask.
const LOOK_BITS: Record<keyof TableLook, number> = {
  firstRow: 0x0020,
  lastRow: 0x0040,
  firstColumn: 0x0080,
  lastColumn: 0x0100,
  noHBand: 0x0200,
  noVBand: 0x0400
};
// No tblLook at all: Word's default look (header row + banded rows).
const DEFAULT_LOOK_BITS = 0x04a0;

export function parseLook(el: Element | null): TableLook {
  const bits = el
    ? parseInt(wAttr(el, 'val') || '0', 16) || 0
    : DEFAULT_LOOK_BITS;
  const look = {} as TableLook;
  (Object.keys(LOOK_BITS) as Array<keyof TableLook>).forEach((key) => {
    const raw = wAttr(el, key);
    look[key] =
      raw != null && raw !== ''
        ? raw === '1' || raw === 'true' || raw === 'on'
        : !!(bits & LOOK_BITS[key]);
  });
  return look;
}

const lookBits = (look: TableLook) =>
  (Object.keys(LOOK_BITS) as Array<keyof TableLook>).reduce(
    (bits, key) => (look[key] ? bits | LOOK_BITS[key] : bits),
    0
  );

function parseXml(xml: string): Document | null {
  const Parser = (globalThis as any).DOMParser;
  if (!Parser) return null;
  const doc: Document = new Parser().parseFromString(xml, 'application/xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
}

function serializeXml(node: Node): string {
  const Serializer = (globalThis as any).XMLSerializer;
  return new Serializer().serializeToString(node);
}

/** Main-body tables in document order (pre-order), minus text-box tables. */
function bodyTables(doc: Document): Element[] {
  return Array.from(doc.getElementsByTagNameNS(W_NS, 'tbl')).filter((tbl) => {
    for (let p = tbl.parentNode as Element | null; p; p = p.parentNode as any)
      if (p.localName === 'txbxContent') return false;
    return true;
  });
}

function bandFill(style: Element, type: string): string | undefined {
  const pr = wChildren(style, 'tblStylePr').find(
    (el) => wAttr(el, 'type') === type
  );
  const shd = wChild(wChild(pr, 'tcPr'), 'shd');
  return shd ? normalizeFill(wAttr(shd, 'fill')) : undefined;
}

function readBandStyles(stylesXml: string): Map<string, BandStyle> {
  const doc = parseXml(stylesXml);
  const styles = new Map<string, BandStyle>();
  if (!doc) return styles;
  type Raw = {
    id: string;
    name: string;
    basedOn?: string;
    band1?: string;
    band2?: string;
    size?: number;
    xml: string;
  };
  const raw = new Map<string, Raw>();
  for (const el of wChildren(doc.documentElement, 'style')) {
    if (wAttr(el, 'type') !== 'table') continue;
    const id = wAttr(el, 'styleId');
    if (!id) continue;
    const size = wAttr(
      wChild(wChild(el, 'tblPr'), 'tblStyleRowBandSize'),
      'val'
    );
    raw.set(id, {
      id,
      name: wAttr(wChild(el, 'name'), 'val') || id,
      basedOn: wAttr(wChild(el, 'basedOn'), 'val') || undefined,
      band1: bandFill(el, 'band1Horz'),
      band2: bandFill(el, 'band2Horz'),
      size: size ? parseInt(size, 10) || undefined : undefined,
      xml: serializeXml(el)
    });
  }
  // A band rule, and the band size, inherit through basedOn.
  const inherited = (id: string, key: 'band1' | 'band2' | 'size') => {
    const seen = new Set<string>();
    for (let s = raw.get(id); s && !seen.has(s.id); ) {
      seen.add(s.id);
      if (s[key] !== undefined) return s[key];
      s = s.basedOn ? raw.get(s.basedOn) : undefined;
    }
    return undefined;
  };
  raw.forEach((s) => {
    const band1 = inherited(s.id, 'band1') as string | undefined;
    const band2 = inherited(s.id, 'band2') as string | undefined;
    if ((band1 ?? NONE) === NONE && (band2 ?? NONE) === NONE) return;
    const style: BandStyle = {
      id: s.id,
      name: s.name,
      band1,
      band2,
      rowBandSize: Math.max(1, (inherited(s.id, 'size') as number) || 1),
      xml: s.xml
    };
    styles.set(s.id, style);
    if (!styles.has(s.name)) styles.set(s.name, style);
  });
  return styles;
}

/** The band styles and table looks a .docx carries, or null if it bands nothing. */
export function readTableBanding(
  bytes: ArrayBuffer | Uint8Array
): TableBandingSource | null {
  try {
    const files = unzipSync(
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      {
        filter: (f) =>
          f.name === 'word/document.xml' || f.name === 'word/styles.xml'
      }
    );
    if (!files['word/document.xml'] || !files['word/styles.xml']) return null;
    const styles = readBandStyles(strFromU8(files['word/styles.xml']));
    if (!styles.size) return null;
    const doc = parseXml(strFromU8(files['word/document.xml']));
    if (!doc) return null;
    const styleLooks = new Map<string, TableLook>();
    const tables = bodyTables(doc).map((tbl) => {
      const tblPr = wChild(tbl, 'tblPr');
      const styleId = wAttr(wChild(tblPr, 'tblStyle'), 'val') || undefined;
      const look = parseLook(wChild(tblPr, 'tblLook'));
      if (styleId && !styleLooks.has(styleId)) styleLooks.set(styleId, look);
      return { styleId, look, rowCount: wChildren(tbl, 'tr').length };
    });
    return { styles, tables, styleLooks };
  } catch {
    // Not a readable .docx: nothing to band.
    return null;
  }
}

// ---------------------------------------------------------------------------
// The live editor model (Syncfusion widgets; untyped, as elsewhere here)

const isTable = (w: any) =>
  !!w && !!w.tableFormat && Array.isArray(w.childWidgets);
const rootOf = (table: any) => table?.getSplitWidgets?.()[0] ?? table;
const cellsOf = (row: any): any[] =>
  (row?.childWidgets ?? []).filter((c: any) => c?.cellFormat);

/**
 * Rows of a table in order, one group per logical row: a row split across a
 * page break renders as several widgets, and each needs the row's color.
 */
function rowGroups(table: any): any[][] {
  const parts: any[] = table?.getSplitWidgets?.() ?? [table];
  const groups: any[][] = [];
  const byIndex = new Map<number, any[]>();
  for (const part of parts) {
    for (const row of part?.childWidgets ?? []) {
      if (!row?.rowFormat) continue;
      const index = typeof row.rowIndex === 'number' ? row.rowIndex : NaN;
      const group = Number.isNaN(index) ? undefined : byIndex.get(index);
      if (group) group.push(row);
      else {
        const fresh = [row];
        groups.push(fresh);
        if (!Number.isNaN(index)) byIndex.set(index, fresh);
      }
    }
  }
  return groups;
}

const cellFill = (cell: any) =>
  normalizeFill(cell?.cellFormat?.shading?.backgroundColor);

/** Give `cell` the fill `target`, in a shading object of its own. */
function setCellFill(cell: any, target: string): boolean {
  const format = cell?.cellFormat;
  const shading = format?.shading;
  if (!shading || normalizeFill(shading.backgroundColor) === target)
    return false;
  // A fresh object: a cell's shading can still be shared (a just-inserted
  // column cell aliases the table's), and recoloring it in place would
  // recolor everything sharing it.
  const own =
    typeof shading.cloneFormat === 'function' ? shading.cloneFormat() : shading;
  own.backgroundColor = target === NONE ? 'empty' : `#${target}`;
  format.shading = own;
  return true;
}

/** Band a style-banded table's rows by position. Exported for tests. */
export function rebandTable(table: any, spec: BandSpec): boolean {
  return rebandGroups(rowGroups(table), spec);
}

function rebandGroups(groups: any[][], { style, look }: BandSpec): boolean {
  if (look.noHBand) return false;
  const first = look.firstRow ? 1 : 0;
  const end = look.lastRow ? groups.length - 1 : groups.length;
  // Cells that are unfilled or wear a band color take the band of their row;
  // any other fill is the cell's own and wins, as direct shading does in Word.
  const managed = new Set([NONE, style.band1 ?? NONE, style.band2 ?? NONE]);
  let changed = false;
  for (let i = first; i < end; i++) {
    const odd = Math.floor((i - first) / style.rowBandSize) % 2 === 1;
    const target = (odd ? style.band2 : style.band1) ?? NONE;
    for (const row of groups[i])
      for (const cell of cellsOf(row))
        if (managed.has(cellFill(cell)))
          changed = setCellFill(cell, target) || changed;
  }
  return changed;
}

// --- Direct alternating fills ----------------------------------------------

export interface RowSnapshot {
  table: any;
  rows: any[];
  fills: Array<string | null>;
}

/** A row's fill when every cell shares it, else null (a mixed row). */
function rowFill(row: any): string | null {
  const fills = cellsOf(row).map(cellFill);
  return fills.length && fills.every((f) => f === fills[0]) ? fills[0] : null;
}

function widgetText(node: any, depth = 0): string {
  if (!node || depth > 5) return '';
  let text = typeof node.text === 'string' ? node.text : '';
  for (const child of node.childWidgets ?? node.children ?? [])
    text += widgetText(child, depth + 1);
  return text;
}

const isTotalRow = (row: any) =>
  /^\s*(grand\s+)?total\b/i.test(widgetText(cellsOf(row)[0]));

function snapshotRows(table: any): RowSnapshot {
  const rows = rowGroups(table).map((group) => group[0]);
  return { table, rows, fills: rows.map(rowFill) };
}

/**
 * Maximal runs [start, end] where rows alternate between exactly two fills
 * (A, B, A, B...), at least two rows long.
 */
function alternatingRuns(
  fills: Array<string | null>,
  eligible: boolean[]
): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= fills.length; i++) {
    const ok = i < fills.length && eligible[i];
    if (start >= 0 && ok) {
      const len = i - start;
      if (fills[i] !== fills[i - 1] && (len < 2 || fills[i] === fills[i - 2]))
        continue;
    }
    if (start >= 0 && i - start >= 2) runs.push([start, i - 1]);
    // The pair (i-1, i) may begin the next run.
    start = !ok
      ? -1
      : i > 0 && eligible[i - 1] && fills[i] !== fills[i - 1] && start >= 0
      ? i - 1
      : i;
  }
  return runs;
}

/**
 * After a row insert/delete in a table with direct alternating fills, re-apply
 * the alternation across the run the edit touched. Exported for tests.
 */
export function realternateRows(table: any, before: RowSnapshot): boolean {
  const { rows, fills } = before;
  if (rows.length < 2) return false;
  const after = (table?.childWidgets ?? []).filter((r: any) => r?.rowFormat);
  const preIndex = new Map<any, number>(rows.map((r, i) => [r, i]));
  const postSet = new Set(after);

  // A first row whose color appears nowhere below is a header, not a band.
  const header =
    !!rows[0]?.rowFormat?.isHeader ||
    (rows.length >= 3 &&
      fills[0] != null &&
      !fills.slice(1).includes(fills[0]));
  const eligible = rows.map(
    (row, i) => fills[i] != null && !(i === 0 && header) && !isTotalRow(row)
  );
  // Two rows of different colors are only a pattern when they are the whole
  // body; anywhere else (a body row next to a differently-colored one) they
  // are coincidence, and recoloring them would clobber custom fills.
  const bodyRows = eligible.filter(Boolean).length;
  const runs = alternatingRuns(fills, eligible).filter(
    ([s, e]) => e - s + 1 >= 3 || e - s + 1 === bodyRows
  );
  if (!runs.length) return false;

  // Where the edit happened, in the before-indices: the gap an inserted row
  // went into (gap g = before row g), or a deleted row's index.
  const gaps = new Map<any, number>();
  let lastPre = -1;
  for (const row of after) {
    const i = preIndex.get(row);
    if (i === undefined) gaps.set(row, lastPre + 1);
    else lastPre = i;
  }
  const deleted = rows.flatMap((row, i) => (postSet.has(row) ? [] : [i]));
  if (!gaps.size && !deleted.length) return false;

  const touched = runs
    .filter(
      ([s, e]) =>
        [...gaps.values()].some((g) => g >= s && g <= e + 1) ||
        deleted.some((d) => d >= s && d <= e)
    )
    .sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  if (!touched) return false;

  const [s, e] = touched;
  const pair = [fills[s] as string, fills[s + 1] as string];
  const pairSet = new Set(pair);
  let k = 0;
  let changed = false;
  for (const row of after) {
    const i = preIndex.get(row);
    const gap = gaps.get(row);
    const inRun =
      i !== undefined
        ? i >= s && i <= e
        : gap !== undefined && gap >= s && gap <= e + 1;
    if (!inRun) continue;
    const target = pair[k++ % 2];
    for (const cell of cellsOf(row))
      if (gap !== undefined || pairSet.has(cellFill(cell)))
        changed = setCellFill(cell, target) || changed;
  }
  return changed;
}

// --- Which spec a table has --------------------------------------------------

function styleSpec(source: TableBandingSource | undefined, styleName: unknown) {
  if (!source || typeof styleName !== 'string' || !styleName) return null;
  const style = source.styles.get(styleName);
  if (!style) return null;
  const look =
    source.styleLooks.get(style.id) ??
    source.styleLooks.get(style.name) ??
    parseLook(null);
  return { style, look };
}

function specFor(ed: any, table: any): BandSpec | null {
  return (
    SPECS.get(rootOf(table)) ??
    SPECS.get(table) ??
    styleSpec(ed?.[SOURCE_KEY], table?.tableFormat?.styleName)
  );
}

// Undo/redo swap cloned tables into the document; keep their spec with them.
function patchClone(table: any) {
  const proto = Object.getPrototypeOf(table);
  if (!proto || proto[CLONE_PATCH_KEY] || typeof proto.clone !== 'function')
    return;
  const clone = proto.clone;
  proto.clone = function (...args: unknown[]) {
    const copy = clone.apply(this, args);
    const spec = SPECS.get(this);
    if (spec && copy && typeof copy === 'object') SPECS.set(copy, spec);
    return copy;
  };
  proto[CLONE_PATCH_KEY] = true;
}

/** Body tables (first split part), nested ones included, in document order. */
function tablesInOrder(ed: any): any[] {
  const out: any[] = [];
  const seen = new Set<any>();
  const visit = (blocks: any[] | undefined) => {
    for (const block of blocks ?? []) {
      if (!isTable(block)) continue;
      const root = rootOf(block);
      if (!seen.has(root)) {
        seen.add(root);
        out.push(root);
      }
      for (const row of block.childWidgets)
        for (const cell of row?.childWidgets ?? []) visit(cell?.childWidgets);
    }
  };
  for (const page of ed?.documentHelper?.pages ?? [])
    for (const body of page?.bodyWidgets ?? []) visit(body?.childWidgets);
  return out;
}

function repaint(ed: any) {
  try {
    ed.viewer?.updateScrollBars?.();
  } catch {
    /* painting is best-effort; the next edit repaints */
  }
}

/**
 * Bind the opened document's tables to the bands its .docx defines and paint
 * them. `source` null (an SFDT snapshot, a doc with no band styles) clears it.
 */
export function applyTableBanding(
  ed: any,
  source: TableBandingSource | null
): boolean {
  if (!ed) return false;
  ed[SOURCE_KEY] = source ?? undefined;
  if (!source) return false;
  const tables = tablesInOrder(ed);
  // The import keeps every table, in order; when the counts agree, pair them
  // (that also carries each table's own tblLook). Otherwise go by style name.
  const paired = source.tables.length === tables.length;
  let changed = false;
  tables.forEach((table, i) => {
    let spec: BandSpec | null = null;
    const editorStyle = table.tableFormat?.styleName;
    if (paired) {
      const { styleId, look } = source.tables[i];
      const style = styleId ? source.styles.get(styleId) : undefined;
      if (
        style &&
        (!editorStyle || editorStyle === style.id || editorStyle === style.name)
      )
        spec = { style, look };
    } else spec = styleSpec(source, editorStyle);
    if (!spec) return;
    patchClone(table);
    SPECS.set(table, spec);
    changed = rebandTable(table, spec) || changed;
  });
  if (changed) repaint(ed);
  return changed;
}

// --- Edits ------------------------------------------------------------------

function tableAtSelection(ed: any): any {
  const cell = ed?.selection?.start?.paragraph?.containerWidget;
  const table = cell?.ownerTable ?? cell?.ownerRow?.ownerTable;
  return table ? rootOf(table) : null;
}

/**
 * Recompute bands/alternation whenever a row is inserted or deleted, or a
 * column inserted. Installed at editor create, next to the other table fixes.
 */
export function installTableBanding(ed: any) {
  const editorModule = ed?.editorModule;
  if (!editorModule || editorModule[PATCH_KEY]) return;
  editorModule[PATCH_KEY] = true;

  // The table edit in progress, with the rows as they were before it.
  let pending: { before: RowSnapshot | null } | null = null;

  // The edits all finish by laying the (combined) table out again; the fills
  // are fixed just before that, so the layout and the history entry both see
  // the final colors.
  const hookLayout = () => {
    const layout = ed.documentHelper?.layout;
    if (
      !layout ||
      layout[LAYOUT_HOOK_KEY] ||
      typeof layout.reLayoutTable !== 'function'
    )
      return;
    layout[LAYOUT_HOOK_KEY] = true;
    const reLayoutTable = layout.reLayoutTable;
    layout.reLayoutTable = function (block: any, ...rest: unknown[]) {
      if (pending && isTable(block)) {
        try {
          const spec = specFor(ed, block);
          if (spec) rebandTable(block, spec);
          else if (pending.before && rootOf(block) === pending.before.table)
            realternateRows(block, pending.before);
        } catch {
          // Coloring must never break the edit itself.
        }
      }
      return reLayoutTable.call(this, block, ...rest);
    };
  };

  const wrap = (name: string, snapshot: boolean) => {
    const original = editorModule[name];
    if (typeof original !== 'function') return;
    editorModule[name] = function (...args: unknown[]) {
      hookLayout();
      const outer = pending;
      let before: RowSnapshot | null = null;
      if (snapshot) {
        try {
          const table = tableAtSelection(ed);
          if (table) before = snapshotRows(table);
        } catch {
          before = null;
        }
      }
      pending = { before };
      try {
        return original.apply(this, args);
      } finally {
        pending = outer;
      }
    };
  };
  wrap('insertRow', true);
  wrap('deleteRow', true);
  // A new column cell takes its row's fill from the column-insert fix; a
  // style-banded table is re-banded so it is right either way.
  wrap('insertColumn', false);
}

// ---------------------------------------------------------------------------
// Export

export interface BandedExportPlan {
  /** Per editor table in document order. */
  specs: Array<BandSpec | null>;
}

/** What the export must restore, read synchronously with the snapshot. */
export function planBandedExport(ed: any): BandedExportPlan | null {
  try {
    const specs = tablesInOrder(ed).map((t) => specFor(ed, t));
    return specs.some(Boolean) ? { specs } : null;
  } catch {
    return null;
  }
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof (blob as any).arrayBuffer === 'function')
    return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

const XML_DECLARATION =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const withDeclaration = (xml: string) =>
  xml.startsWith('<?xml') ? xml : XML_DECLARATION + xml;

function wElement(
  doc: Document,
  name: string,
  attrs: Record<string, string> = {}
) {
  const el = doc.createElementNS(W_NS, `w:${name}`);
  Object.entries(attrs).forEach(([k, v]) =>
    el.setAttributeNS(W_NS, `w:${k}`, v)
  );
  return el;
}

const STYLE_FORMAT_PARTS = new Set([
  'pPr',
  'rPr',
  'tblPr',
  'trPr',
  'tcPr',
  'tblStylePr'
]);

function restoreTable(doc: Document, tbl: Element, { style, look }: BandSpec) {
  let tblPr = wChild(tbl, 'tblPr');
  if (!tblPr) {
    tblPr = wElement(doc, 'tblPr');
    tbl.insertBefore(tblPr, tbl.firstChild);
  }
  let tblStyle = wChild(tblPr, 'tblStyle');
  if (!tblStyle) {
    tblStyle = wElement(doc, 'tblStyle', { val: style.id });
    tblPr.insertBefore(tblStyle, tblPr.firstChild);
  }
  wChildren(tblPr, 'tblLook').forEach((el) => el.remove());
  const flag = (on: boolean) => (on ? '1' : '0');
  const lookEl = wElement(doc, 'tblLook', {
    val: lookBits(look).toString(16).toUpperCase().padStart(4, '0'),
    firstRow: flag(look.firstRow),
    lastRow: flag(look.lastRow),
    firstColumn: flag(look.firstColumn),
    lastColumn: flag(look.lastColumn),
    noHBand: flag(look.noHBand),
    noVBand: flag(look.noVBand)
  });
  // Schema order: tblLook sits after tblCellMar, before tblCaption/Description.
  tblPr.insertBefore(
    lookEl,
    wChild(tblPr, 'tblCaption') ?? wChild(tblPr, 'tblDescription')
  );

  if (look.noHBand) return wAttr(tblStyle, 'val') || style.id;
  // Band colors painted into the cells go back to being the style's: direct
  // shading would pin them, and Word could not re-band after an insert.
  const bandFills = new Set([NONE, style.band1 ?? NONE, style.band2 ?? NONE]);
  const rows = wChildren(tbl, 'tr');
  const first = look.firstRow ? 1 : 0;
  const end = look.lastRow ? rows.length - 1 : rows.length;
  for (let i = first; i < end; i++) {
    for (const tc of wChildren(rows[i], 'tc')) {
      const shd = wChild(wChild(tc, 'tcPr'), 'shd');
      const pattern = wAttr(shd, 'val');
      if (
        shd &&
        (!pattern || pattern === 'clear' || pattern === 'nil') &&
        bandFills.has(normalizeFill(wAttr(shd, 'fill')))
      )
        shd.remove();
    }
  }
  return wAttr(tblStyle, 'val') || style.id;
}

function restoreStyle(stylesDoc: Document, styleId: string, style: BandStyle) {
  const source = parseXml(style.xml)?.documentElement;
  if (!source) return;
  const root = stylesDoc.documentElement;
  const existing = wChildren(root, 'style').find(
    (el) => wAttr(el, 'styleId') === styleId
  );
  if (!existing) {
    const copy = stylesDoc.importNode(source, true) as Element;
    copy.setAttributeNS(W_NS, 'w:styleId', styleId);
    const basedOn = wChild(copy, 'basedOn');
    const base = wAttr(basedOn, 'val');
    if (
      basedOn &&
      !wChildren(root, 'style').some((el) => wAttr(el, 'styleId') === base)
    )
      basedOn.remove();
    root.appendChild(copy);
    return;
  }
  // The export wrote a name/basedOn stub: give it the style's formatting back.
  Array.from(existing.childNodes).forEach((n) => {
    if (
      (n as Element).localName &&
      STYLE_FORMAT_PARTS.has((n as Element).localName)
    )
      existing.removeChild(n);
  });
  Array.from(source.childNodes).forEach((n) => {
    if (
      (n as Element).localName &&
      STYLE_FORMAT_PARTS.has((n as Element).localName)
    )
      existing.appendChild(stylesDoc.importNode(n, true));
  });
}

/**
 * Put style banding back into an exported .docx: tblStyle + tblLook on each
 * style-banded table, its band colors taken back out of the cells, and the
 * table style's full definition in styles.xml. Any failure returns the export
 * untouched.
 */
export async function applyBandedExportPlan(
  blob: Blob,
  plan: BandedExportPlan
): Promise<Blob> {
  try {
    const files = unzipSync(await blobBytes(blob));
    const docXml = files['word/document.xml'];
    const stylesXml = files['word/styles.xml'];
    if (!docXml || !stylesXml) return blob;
    const doc = parseXml(strFromU8(docXml));
    const stylesDoc = parseXml(strFromU8(stylesXml));
    if (!doc || !stylesDoc) return blob;

    const tbls = bodyTables(doc);
    const paired = tbls.length === plan.specs.length;
    const byStyle = (val: string | null) =>
      plan.specs.find(
        (s) => s && (s.style.id === val || s.style.name === val)
      ) ?? null;
    const used = new Map<string, BandStyle>();
    tbls.forEach((tbl, i) => {
      const spec = paired
        ? plan.specs[i]
        : byStyle(wAttr(wChild(wChild(tbl, 'tblPr'), 'tblStyle'), 'val'));
      if (!spec) return;
      used.set(restoreTable(doc, tbl, spec), spec.style);
    });
    if (!used.size) return blob;
    used.forEach((style, styleId) => restoreStyle(stylesDoc, styleId, style));

    files['word/document.xml'] = strToU8(withDeclaration(serializeXml(doc)));
    files['word/styles.xml'] = strToU8(
      withDeclaration(serializeXml(stylesDoc))
    );
    return new Blob([zipSync(files)], {
      type:
        blob.type ||
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
  } catch {
    return blob;
  }
}
