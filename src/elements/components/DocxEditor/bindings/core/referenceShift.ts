// Excel's reference adjustment for positional formulas (B2, sum(D2:D7),
// costs!D6). Insert a row above D5 and every D5 becomes D6; delete it and a
// single D5 becomes #REF! while a range around it shrinks; add a line item
// right under a column range and the range grows to take it in. `$` pins a
// row or column when a formula is copied to a new row, as in Excel's fill.
//
// Each formula tag remembers the table layout it was written against (held in
// memory, keyed by the exact tag). A reconcile compares that layout with the
// current one, so the same rule covers the editor's own row commands, pasted
// rows and undo: an undo that restores an older tag restores the layout that
// tag was written for.

import { BindingIndex, getAt, Occurrence } from './sfdtAdapter';
import { SfdtDocument, SfdtPath } from './sfdtTypes';
import { parseTag } from './tagDsl';
import { REF_ERROR } from './formula';

export interface LayoutRow {
  key: string;
  /** A bound line item (has a row id), as opposed to a header or a total. */
  bound: boolean;
}

export interface TableLayout {
  rows: LayoutRow[];
  cols: string[];
}

export type TableLayouts = Map<string, TableLayout>;

/** Exact tag -> the layouts of the tables it referenced when it was written. */
export type ReferenceAnchors = Map<string, TableLayouts>;

// Text outside content controls plus the names of the controls: stable while
// values recalculate, different for each header, total and line item.
function signature(node: any, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) signature(child, out);
    return out;
  }
  if (!node || typeof node !== 'object') return out;
  const tag = node.contentControlProperties?.tag;
  if (tag) {
    let def: any = null;
    try {
      def = parseTag(String(tag));
    } catch {
      def = null;
    }
    if (def?.name) {
      out.push(`{${def.name}}`);
      return out;
    }
  }
  if (typeof node.text === 'string') out.push(node.text);
  for (const key of ['blocks', 'inlines', 'cells', 'rows'])
    if (node[key]) signature(node[key], out);
  return out;
}

const span = (cell: any) => Number(cell?.cellFormat?.columnSpan) || 1;

export function tableLayouts(
  sfdt: SfdtDocument,
  index: BindingIndex
): TableLayouts {
  const layouts: TableLayouts = new Map();
  for (const [tableId, entry] of index.tables) {
    if (!entry.tablePath) continue;
    const table = getAt(sfdt, entry.tablePath) as { rows?: any[] } | undefined;
    const rows = table?.rows ?? [];
    const rowIds = new Map<number, string>();
    for (const row of entry.rows)
      if (row.rowId && row.path)
        rowIds.set(Number(row.path[row.path.length - 1]), row.rowId);
    const width = Math.max(
      0,
      ...rows.map((row) =>
        (row.cells ?? []).reduce(
          (sum: number, cell: any) => sum + span(cell),
          0
        )
      )
    );
    // Columns are named by the first row that has one cell per column.
    const plain = rows.find(
      (row) =>
        (row.cells ?? []).length === width &&
        (row.cells ?? []).every((cell: any) => span(cell) === 1)
    );
    layouts.set(tableId, {
      rows: rows.map((row, r) => {
        const rowId = rowIds.get(r);
        return rowId
          ? { key: `r:${rowId}`, bound: true }
          : { key: `x:${signature(row.cells).join('')}`, bound: false };
      }),
      cols: Array.from({ length: width }, (_, c) =>
        plain ? `${c}:${signature(plain.cells[c]).join('')}` : `#${c}`
      )
    });
  }
  return layouts;
}

interface KeyDiff {
  /** Old index -> new index, or null when that row/column was deleted. */
  map: Array<number | null>;
  /** New indices that did not exist before. */
  inserted: boolean[];
  delta: number;
}

// Same count means nothing was inserted or deleted (a renamed header is an
// edit, not a delete plus an insert); otherwise match by longest common run.
export function diffKeys(before: string[], after: string[]): KeyDiff {
  const delta = after.length - before.length;
  if (!delta)
    return {
      map: before.map((_, i) => i),
      inserted: after.map(() => false),
      delta
    };
  const n = before.length;
  const m = after.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () =>
    new Array(m + 1).fill(0)
  );
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i][j] =
        before[i] === after[j]
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const map: Array<number | null> = new Array(n).fill(null);
  const inserted: boolean[] = new Array(m).fill(true);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      map[i] = j;
      inserted[j] = false;
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  return { map, inserted, delta };
}

const sameKeys = (a: string[], b: string[]) =>
  a.length === b.length && a.every((key, i) => key === b[i]);

export function sameLayout(a: TableLayout, b: TableLayout): boolean {
  return (
    sameKeys(
      a.rows.map((row) => row.key),
      b.rows.map((row) => row.key)
    ) && sameKeys(a.cols, b.cols)
  );
}

/* ---------------- rewriting the expression text ---------------- */

// table!  $  col  $  row  [: ($ col $ row | end)]
const POSITIONAL_RE =
  /(^|[^A-Za-z0-9_.$])(?:([A-Za-z_][A-Za-z0-9_]*)!)?(\$?)([A-Z]{1,2})(\$?)([1-9][0-9]*)(?::(?:(\$?)([A-Z]{1,2})(\$?)([1-9][0-9]*)|(end)))?(?![A-Za-z0-9_.(!$])/g;

function colNumber(letters: string): number {
  let out = 0;
  for (const ch of letters) out = out * 26 + (ch.charCodeAt(0) - 64);
  return out - 1;
}

function colLetters(col: number): string {
  let letters = '';
  let c = col + 1;
  while (c > 0) {
    letters = String.fromCharCode(65 + ((c - 1) % 26)) + letters;
    c = Math.floor((c - 1) / 26);
  }
  return letters;
}

interface Cell {
  colAbs: boolean;
  col: number;
  rowAbs: boolean;
  /** 1-based physical row. */
  row: number;
}

interface PositionalToken {
  table: string | null;
  start: Cell;
  end: Cell | 'end' | null;
}

const cellText = (cell: Cell) =>
  `${cell.colAbs ? '$' : ''}${colLetters(cell.col)}${cell.rowAbs ? '$' : ''}${
    cell.row
  }`;

/**
 * Rewrites every positional reference in an expression. `edit` returns the
 * replacement token, or null for #REF!. A bare cell-shaped token that names a
 * binding (Q1, FY2024) is left alone.
 */
function rewritePositional(
  expression: string,
  isBinding: (name: string) => boolean,
  edit: (token: PositionalToken) => PositionalToken | null
): string {
  return expression.replace(
    POSITIONAL_RE,
    (
      whole,
      lead: string,
      table: string | undefined,
      c1: string,
      col1: string,
      r1: string,
      row1: string,
      c2: string | undefined,
      col2: string | undefined,
      r2: string | undefined,
      row2: string | undefined,
      end: string | undefined
    ) => {
      const plainBare =
        !table && !col2 && !end && !c1 && !r1 && isBinding(`${col1}${row1}`);
      if (plainBare) return whole;
      const token: PositionalToken = {
        table: table ?? null,
        start: {
          colAbs: !!c1,
          col: colNumber(col1),
          rowAbs: !!r1,
          row: Number(row1)
        },
        end: end
          ? 'end'
          : col2
          ? {
              colAbs: !!c2,
              col: colNumber(col2),
              rowAbs: !!r2,
              row: Number(row2)
            }
          : null
      };
      const next = edit(token);
      if (!next) return `${lead}${REF_ERROR}`;
      const bound =
        next.end === 'end' ? ':end' : next.end ? `:${cellText(next.end)}` : '';
      return `${lead}${next.table ? `${next.table}!` : ''}${cellText(
        next.start
      )}${bound}`;
    }
  );
}

/** Tables an expression reads by position, `null` meaning its own table. */
export function positionalTables(
  expression: string,
  isBinding: (name: string) => boolean
): Set<string | null> {
  const tables = new Set<string | null>();
  rewritePositional(expression, isBinding, (token) => {
    tables.add(token.table);
    return token;
  });
  return tables;
}

// One axis of a diff, with positions past the old end carried along.
function mapper(diff: KeyDiff) {
  return (index: number): number | null =>
    index < diff.map.length ? diff.map[index] : index + diff.delta;
}

function shiftSpan(
  first: number,
  last: number,
  diff: KeyDiff
): [number, number] | null {
  const at = mapper(diff);
  const survivors: number[] = [];
  for (let i = first; i <= last; i++) {
    const to = at(i);
    if (to !== null) survivors.push(to);
  }
  if (!survivors.length) return null;
  return [Math.min(...survivors), Math.max(...survivors)];
}

/**
 * The expression adjusted from the layouts it was written for to the current
 * ones. Excel's rules: inserts move what is below or right of them, a range
 * spanning an insert grows, a deleted cell is #REF! and a range loses the
 * deleted part. A range that starts or ends on a line item also grows over
 * line items added directly above or below it, as an Excel table does.
 */
export function shiftExpression(
  expression: string,
  ownTable: string | null,
  before: TableLayouts,
  after: TableLayouts,
  isBinding: (name: string) => boolean
): string {
  const diffs = new Map<string, { rows: KeyDiff; cols: KeyDiff }>();
  const diffFor = (tableId: string) => {
    if (diffs.has(tableId)) return diffs.get(tableId);
    const old = before.get(tableId);
    const now = after.get(tableId);
    const diff =
      old && now
        ? {
            rows: diffKeys(
              old.rows.map((row) => row.key),
              now.rows.map((row) => row.key)
            ),
            cols: diffKeys(old.cols, now.cols)
          }
        : undefined;
    diffs.set(tableId, diff as any);
    return diff;
  };

  return rewritePositional(expression, isBinding, (token) => {
    const tableId = token.table ?? ownTable;
    const diff = tableId ? diffFor(tableId) : undefined;
    if (!tableId || !diff) return token;
    const old = before.get(tableId) as TableLayout;
    const now = after.get(tableId) as TableLayout;
    const rowAt = mapper(diff.rows);
    const colAt = mapper(diff.cols);

    if (!token.end) {
      const row = rowAt(token.start.row - 1);
      const col = colAt(token.start.col);
      if (row === null || col === null) return null;
      return {
        ...token,
        start: { ...token.start, row: row + 1, col }
      };
    }

    const endCell = token.end === 'end' ? null : token.end;
    const lastRow = endCell ? endCell.row - 1 : old.rows.length - 1;
    const rows = shiftSpan(token.start.row - 1, lastRow, diff.rows);
    const cols = shiftSpan(
      token.start.col,
      endCell ? endCell.col : token.start.col,
      diff.cols
    );
    if (!rows || !cols) return null;
    let [top, bottom] = rows;
    if (old.rows[token.start.row - 1]?.bound) {
      while (top > 0 && diff.rows.inserted[top - 1] && now.rows[top - 1]?.bound)
        top--;
    }
    if (endCell && old.rows[lastRow]?.bound) {
      while (diff.rows.inserted[bottom + 1] && now.rows[bottom + 1]?.bound)
        bottom++;
    }
    if (token.end === 'end') {
      // `end` keeps meaning the last row; only the start can move.
      return {
        ...token,
        start: { ...token.start, row: top + 1, col: cols[0] }
      };
    }
    return {
      ...token,
      start: { ...token.start, row: top + 1, col: cols[0] },
      end: { ...(token.end as Cell), row: bottom + 1, col: cols[1] }
    };
  });
}

/**
 * Excel's fill: the expression copied `rows` rows down. Relative rows move,
 * `$` rows stay, `end` stays.
 */
export function fillExpression(
  expression: string,
  rows: number,
  isBinding: (name: string) => boolean
): string {
  if (!rows) return expression;
  const move = (cell: Cell): Cell | null => {
    if (cell.rowAbs) return cell;
    const row = cell.row + rows;
    return row >= 1 ? { ...cell, row } : null;
  };
  return rewritePositional(expression, isBinding, (token) => {
    const start = move(token.start);
    if (!start) return null;
    if (!token.end || token.end === 'end') return { ...token, start };
    const end = move(token.end);
    return end ? { ...token, start, end } : null;
  });
}

/* ---------------- the reconcile step ---------------- */

export interface AnchorResult {
  sfdt: SfdtDocument;
  /** Tag -> tag, for every formula whose references moved. */
  retags: Array<{ fromTag: string; toTag: string }>;
  anchors: ReferenceAnchors;
}

/**
 * Moves positional references to follow inserted and deleted rows and columns,
 * and fills formulas of newly adopted rows relative to the row they came from.
 */
export function anchorReferences(
  sfdt: SfdtDocument,
  index: BindingIndex,
  previous: ReferenceAnchors | null,
  adoptedRows: Map<string, Set<string>>,
  encodeTag: (occurrence: Occurrence, expression: string) => string
): AnchorResult {
  const anchors: ReferenceAnchors = new Map(previous ?? []);
  const current = tableLayouts(sfdt, index);
  const isBinding = (name: string) =>
    index.fields.has(name) || index.formulas.has(name);
  const owning = (occurrence: Occurrence): string | null => {
    if (occurrence.tableId) return occurrence.tableId;
    for (const [tableId, entry] of index.tables)
      if (
        entry.tablePath &&
        entry.tablePath.every(
          (part, i) => String(part) === String(occurrence.path[i])
        )
      )
        return tableId;
    return null;
  };
  const layoutsFor = (expression: string, own: string | null) => {
    const layouts: TableLayouts = new Map();
    for (const table of positionalTables(expression, isBinding)) {
      const id = table ?? own;
      const layout = id ? current.get(id) : undefined;
      if (id && layout) layouts.set(id, layout);
    }
    return layouts;
  };

  const retags = new Map<string, string>();
  const shifted = new Map<string, string>(); // tag -> expression now
  const formulas = index.occurrences.filter(
    (occurrence) => occurrence.def.kind === 'formula'
  );
  const expressionOf = (occurrence: Occurrence) =>
    (occurrence.def as { expression: string }).expression;
  const isAdopted = (occurrence: Occurrence) =>
    !!occurrence.tableId &&
    !!occurrence.rowId &&
    !!adoptedRows.get(occurrence.tableId)?.has(occurrence.rowId);

  // 1. Formulas written before this change follow the rows and columns.
  for (const occurrence of formulas) {
    if (isAdopted(occurrence) || shifted.has(occurrence.tag)) continue;
    const expression = expressionOf(occurrence);
    const own = owning(occurrence);
    if (!positionalTables(expression, isBinding).size) continue;
    const anchor = anchors.get(occurrence.tag);
    let next = expression;
    if (anchor) {
      const moved = [...anchor].some(([id, layout]) => {
        const now = current.get(id);
        return now && !sameLayout(layout, now);
      });
      if (moved)
        next = shiftExpression(expression, own, anchor, current, isBinding);
    }
    shifted.set(occurrence.tag, next);
    if (next !== expression) {
      const toTag = encodeTag(occurrence, next);
      retags.set(occurrence.tag, toTag);
      anchors.set(toTag, layoutsFor(next, own));
    } else anchors.set(occurrence.tag, layoutsFor(next, own));
  }

  // 2. A new line item copies its formulas from a neighbour, so relative rows
  // move by the distance between the two rows, as an Excel fill does.
  const rowOf = (occurrence: Occurrence) =>
    current
      .get(occurrence.tableId as string)
      ?.rows.findIndex((row) => row.key === `r:${occurrence.rowId}`) ?? -1;
  for (const occurrence of formulas) {
    if (!isAdopted(occurrence) || retags.has(occurrence.tag)) continue;
    const expression = expressionOf(occurrence);
    if (!positionalTables(expression, isBinding).size) continue;
    const here = rowOf(occurrence);
    const sources = formulas
      .filter(
        (other) =>
          !isAdopted(other) &&
          other.tableId === occurrence.tableId &&
          other.name === occurrence.name &&
          expressionOf(other) === expression
      )
      .map((other) => ({ other, at: rowOf(other) }))
      .filter((entry) => entry.at >= 0 && here >= 0)
      .sort(
        (a, b) =>
          Number(a.at > here) - Number(b.at > here) ||
          Math.abs(a.at - here) - Math.abs(b.at - here)
      );
    const source = sources[0];
    let next = expression;
    if (source)
      next = fillExpression(
        shifted.get(source.other.tag) ?? expression,
        here - source.at,
        isBinding
      );
    if (next !== expression) {
      const toTag = encodeTag(occurrence, next);
      retags.set(occurrence.tag, toTag);
      anchors.set(toTag, layoutsFor(next, occurrence.tableId));
    } else anchors.set(occurrence.tag, layoutsFor(next, occurrence.tableId));
  }

  if (!retags.size) return { sfdt, retags: [], anchors };

  // Rewrite the tags in a copy of the document.
  const copy = JSON.parse(JSON.stringify(sfdt)) as SfdtDocument;
  for (const occurrence of formulas) {
    const toTag = retags.get(occurrence.tag);
    if (!toTag) continue;
    const node = getAt(copy, occurrence.path as SfdtPath) as any;
    if (node?.contentControlProperties)
      node.contentControlProperties.tag = toTag;
  }
  return {
    sfdt: copy,
    retags: [...retags].map(([fromTag, toTag]) => ({ fromTag, toTag })),
    anchors
  };
}
