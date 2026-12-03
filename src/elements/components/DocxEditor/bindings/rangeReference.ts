// Turns cells picked in the document into the positional reference a formula
// reads (E2:E7, summary!B3, E2:end), so a range is chosen by dragging across a
// table the way Excel's point mode works.

import { BindingIndex, getAt } from './core/sfdtAdapter';
import { SfdtDocument, SfdtPath } from './core/sfdtTypes';

/** A cell as the editor reports it: body block index, 0-based row, grid column. */
export interface PickedCell {
  section: number;
  /** Index among the section's body blocks, with block content controls unwrapped. */
  block: number;
  row: number;
  col: number;
}

export interface PickedRange {
  reference: string;
  cellCount: number;
}

export function columnLetters(col: number): string {
  let letters = '';
  let c = col + 1;
  while (c > 0) {
    letters = String.fromCharCode(65 + ((c - 1) % 26)) + letters;
    c = Math.floor((c - 1) / 26);
  }
  return letters;
}

// The editor numbers body blocks after unwrapping block-level content controls,
// which is how every [[table=...]] marker wraps its table.
export function bodyBlockPaths(
  sfdt: SfdtDocument,
  section: number
): SfdtPath[] {
  const out: SfdtPath[] = [];
  const walk = (blocks: any[], path: SfdtPath) => {
    blocks.forEach((block, i) => {
      const here = [...path, i];
      if (Array.isArray(block?.blocks) && !Array.isArray(block?.rows))
        walk(block.blocks, [...here, 'blocks']);
      else out.push(here);
    });
  };
  const blocks = (sfdt as any)?.sections?.[section]?.blocks;
  if (Array.isArray(blocks)) walk(blocks, ['sections', section, 'blocks']);
  return out;
}

export const samePath = (a: SfdtPath, b: SfdtPath) =>
  a.length === b.length && a.every((part, i) => String(part) === String(b[i]));

/** The marked table at a body block, or null for prose or an unmarked table. */
export function tableAtBlock(
  sfdt: SfdtDocument,
  index: BindingIndex,
  section: number,
  block: number
): { tableId: string; rowCount: number } | null {
  const path = bodyBlockPaths(sfdt, section)[block];
  if (!path) return null;
  for (const entry of index.tables.values()) {
    if (!entry.tablePath || !samePath(entry.tablePath, path)) continue;
    const rows = (getAt(sfdt, entry.tablePath) as { rows?: unknown[] })?.rows;
    return { tableId: entry.tableId, rowCount: rows?.length ?? 0 };
  }
  return null;
}

/**
 * The reference for a picked block of cells, or null when the cells are not in
 * one marked table. A single column that reaches the last row reads `end`, so
 * rows added later still count.
 */
export function rangeReference(options: {
  sfdt: SfdtDocument;
  index: BindingIndex;
  /** The table the edited formula sits in; references into it need no prefix. */
  ownTableId: string | null;
  start: PickedCell;
  end: PickedCell;
}): PickedRange | null {
  const { sfdt, index, ownTableId, start, end } = options;
  if (start.section !== end.section || start.block !== end.block) return null;
  const table = tableAtBlock(sfdt, index, start.section, start.block);
  if (!table) return null;
  const top = Math.min(start.row, end.row);
  const bottom = Math.max(start.row, end.row);
  const left = Math.min(start.col, end.col);
  const right = Math.max(start.col, end.col);
  const prefix = table.tableId === ownTableId ? '' : `${table.tableId}!`;
  const cell = (col: number, row: number) => `${columnLetters(col)}${row + 1}`;
  const cellCount = (bottom - top + 1) * (right - left + 1);

  let reference: string;
  if (cellCount === 1) reference = `${prefix}${cell(left, top)}`;
  else if (left === right && bottom === table.rowCount - 1 && top < bottom)
    reference = `${prefix}${cell(left, top)}:end`;
  else reference = `${prefix}${cell(left, top)}:${cell(right, bottom)}`;
  return { reference, cellCount };
}

/**
 * Where a picked reference lands in a draft: replacing the one this same drag
 * already inserted, or at the caret with a comma when it follows another value.
 */
export function insertReference(
  draft: string,
  caret: number,
  reference: string,
  replace: { start: number; end: number } | null
): { draft: string; start: number; end: number } {
  if (replace) {
    const next =
      draft.slice(0, replace.start) + reference + draft.slice(replace.end);
    return {
      draft: next,
      start: replace.start,
      end: replace.start + reference.length
    };
  }
  const before = draft.slice(0, caret);
  const needsComma = /[A-Za-z0-9_)]\s*$/.test(before);
  const insertion = `${needsComma ? ', ' : ''}${reference}`;
  const start = caret + (needsComma ? 2 : 0);
  return {
    draft: before + insertion + draft.slice(caret),
    start,
    end: start + reference.length
  };
}
