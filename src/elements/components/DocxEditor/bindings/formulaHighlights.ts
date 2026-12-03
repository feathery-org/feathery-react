// Excel's reference highlight: every reference in a formula gets a color, and
// the cells it reads are outlined in that color on the page. This file works
// out WHICH cells; drawing them is the editor's job.

import { BindingIndex, isPathPrefix, Occurrence } from './core/sfdtAdapter';
import { SfdtDocument, SfdtPath } from './core/sfdtTypes';
import { bodyBlockPaths, samePath } from './rangeReference';

export const HIGHLIGHT_COLORS = [
  '#2f6fd6',
  '#c2410c',
  '#7c3aed',
  '#15803d',
  '#be185d',
  '#0e7490'
];

/** A table on the page, as the editor numbers it. */
export interface HighlightTable {
  section: number;
  block: number;
}

/** A block of grid cells (span-aware columns, 0-based rows), or one bound cell. */
export type HighlightArea =
  | (HighlightTable & {
      kind: 'grid';
      top: number;
      bottom: number;
      left: number;
      right: number;
    })
  | (HighlightTable & { kind: 'cell'; row: number; cellIndex: number });

export interface FormulaReference {
  /** Where the reference sits in the expression text. */
  start: number;
  end: number;
  text: string;
  color: string;
  areas: HighlightArea[];
}

const TOKEN_RE =
  /([A-Za-z_][A-Za-z0-9_]*!)?(\$?[A-Z]{1,2}\$?[1-9][0-9]*(?![A-Za-z0-9_.])|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)(:(?:\$?[A-Z]{1,2}\$?[1-9][0-9]*|end))?/g;
// `$` pins a row or column when copied; it reads the same cell.
const CELL_RE = /^\$?([A-Z]{1,2})\$?([1-9][0-9]*)$/;

function colIndex(letters: string): number {
  let out = 0;
  for (const ch of letters) out = out * 26 + (ch.charCodeAt(0) - 64);
  return out - 1;
}

function parseCell(text: string): { col: number; row: number } | null {
  const match = CELL_RE.exec(text);
  return match ? { col: colIndex(match[1]), row: Number(match[2]) - 1 } : null;
}

interface TableInfo extends HighlightTable {
  tablePath: SfdtPath;
  rowCount: number;
}

function tableInfo(
  sfdt: SfdtDocument,
  index: BindingIndex,
  tableId: string
): TableInfo | null {
  const entry = index.tables.get(tableId);
  if (!entry?.tablePath) return null;
  const section = Number(entry.tablePath[1]);
  const block = bodyBlockPaths(sfdt, section).findIndex((path) =>
    samePath(path, entry.tablePath as SfdtPath)
  );
  if (block === -1) return null;
  let node: any = sfdt;
  for (const part of entry.tablePath) node = node?.[part];
  return {
    section,
    block,
    tablePath: entry.tablePath,
    rowCount: Array.isArray(node?.rows) ? node.rows.length : 0
  };
}

function owningTableId(
  index: BindingIndex,
  occurrence: Occurrence
): string | null {
  if (occurrence.tableId) return occurrence.tableId;
  for (const entry of index.tables.values())
    if (entry.tablePath && isPathPrefix(entry.tablePath, occurrence.path))
      return entry.tableId;
  return null;
}

/** The bound cell an occurrence sits in, if it sits in a marked table. */
function occurrenceArea(
  sfdt: SfdtDocument,
  index: BindingIndex,
  occurrence: Occurrence
): HighlightArea | null {
  const tableId = owningTableId(index, occurrence);
  const table = tableId ? tableInfo(sfdt, index, tableId) : null;
  if (!table) return null;
  const rest = occurrence.path.slice(table.tablePath.length);
  if (String(rest[0]) !== 'rows' || String(rest[2]) !== 'cells') return null;
  return {
    kind: 'cell',
    section: table.section,
    block: table.block,
    row: Number(rest[1]),
    cellIndex: Number(rest[3])
  };
}

function namedAreas(
  sfdt: SfdtDocument,
  index: BindingIndex,
  formula: Occurrence,
  name: string
): HighlightArea[] {
  let matches: Occurrence[];
  const dot = name.lastIndexOf('.');
  if (dot !== -1) {
    // costs.line_total: the whole column of that table.
    const tableId = name.slice(0, dot);
    const column = name.slice(dot + 1);
    matches = index.occurrences.filter(
      (o) => o.tableId === tableId && o.name === column
    );
  } else {
    matches = index.occurrences.filter(
      (o) => o.name === name && o.key !== formula.key
    );
    // A row formula reads the value in its own row.
    const sameRow = matches.filter(
      (o) => formula.rowId !== null && o.rowId === formula.rowId
    );
    if (sameRow.length) matches = sameRow;
  }
  return matches
    .map((o) => occurrenceArea(sfdt, index, o))
    .filter((area): area is HighlightArea => !!area);
}

function positionalAreas(
  sfdt: SfdtDocument,
  index: BindingIndex,
  formula: Occurrence,
  tableId: string | null,
  startText: string,
  endText: string | null
): HighlightArea[] {
  const id = tableId ?? owningTableId(index, formula);
  const table = id ? tableInfo(sfdt, index, id) : null;
  const start = parseCell(startText);
  if (!table || !start) return [];
  let end = start;
  if (endText === 'end') end = { col: start.col, row: table.rowCount - 1 };
  else if (endText) {
    const parsed = parseCell(endText);
    if (!parsed) return [];
    end = parsed;
  }
  return [
    {
      kind: 'grid',
      section: table.section,
      block: table.block,
      top: Math.min(start.row, end.row),
      bottom: Math.max(start.row, end.row),
      left: Math.min(start.col, end.col),
      right: Math.max(start.col, end.col)
    }
  ];
}

/**
 * Every reference in an expression with its color and the cells it reads. Works
 * on a draft mid-edit too: it scans tokens rather than requiring a valid parse.
 */
export function formulaReferences(
  sfdt: SfdtDocument,
  index: BindingIndex,
  formula: Occurrence,
  expression: string
): FormulaReference[] {
  const out: FormulaReference[] = [];
  const colors = new Map<string, string>();
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(expression))) {
    const [text, qualifier, name, rangeEnd] = match;
    const start = match.index;
    const end = start + text.length;
    // A function name, or the tail of a number like 1.5e3.
    if (/^\s*\(/.test(expression.slice(end))) continue;
    if (start > 0 && /[0-9.]/.test(expression[start - 1])) continue;
    if (!qualifier && !rangeEnd && name === 'end') continue;

    const tableId = qualifier ? qualifier.slice(0, -1) : null;
    const cellShaped = CELL_RE.test(name);
    const pinned = name.includes('$');
    const bindsName = index.occurrences.some((o) => o.name === name);
    const areas =
      qualifier || rangeEnd || pinned || (cellShaped && !bindsName)
        ? positionalAreas(
            sfdt,
            index,
            formula,
            tableId,
            name,
            rangeEnd ? rangeEnd.slice(1) : null
          )
        : namedAreas(sfdt, index, formula, name);

    const key = text.replace(/[\s$]+/g, '');
    if (!colors.has(key))
      colors.set(key, HIGHLIGHT_COLORS[colors.size % HIGHLIGHT_COLORS.length]);
    out.push({ start, end, text, color: colors.get(key) as string, areas });
  }
  return out;
}
