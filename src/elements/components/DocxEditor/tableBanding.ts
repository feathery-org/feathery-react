// Keep a table's alternating row fills (white/gray banding) through manual row
// edits in the document editor.
//
// Syncfusion's insertRow copies the cell formats of the row it inserts from, so
// a new row repeats its neighbor's fill and every row below it is out of step;
// deleting a row leaves the same mismatch. Robin already restripes after its own
// row edits (finalizers/appearance.ts); this applies the same banding rules from
// tableAppearance.ts to edits made by hand:
//
//   - the stripe is read from the table's cell fills BEFORE the edit, while it
//     is still intact, with detectTableBanding (header rows inferred, a cycle of
//     fills, strict so one highlighted row is not mistaken for a stripe);
//   - after the edit, body rows take the fill bandedShadingForRow gives their
//     position. Only cells already wearing a stripe fill (and new rows) change:
//     a header, a totals row outside the stripe, or any custom fill keeps its
//     own look.
//
// It runs inside the edit, just before the table is laid out again, so the
// layout and the undo/redo history both see the final fills.
//
// A new column needs nothing here: tableColumnInsertFix gives each new cell
// its row's fill.
import {
  bandedShadingForRow,
  collectTableAppearance,
  detectTableBanding,
  rowShadings,
  TableAppearance,
  TableBanding
} from '../../../robin/document/formats/docx-sfdt/tableAppearance';

const PATCH_KEY = '__featheryTableBanding';
const LAYOUT_HOOK_KEY = '__featheryTableBandingLayout';

// --- The live editor model (Syncfusion widgets; untyped, as elsewhere here) --

const isTable = (w: any) =>
  !!w && !!w.tableFormat && Array.isArray(w.childWidgets);
const rootOf = (table: any) => table?.getSplitWidgets?.()[0] ?? table;
const cellsOf = (row: any): any[] =>
  (row?.childWidgets ?? []).filter((c: any) => c?.cellFormat);

/**
 * Rows of a table in order, one group per logical row: a row split across a
 * page break renders as several widgets, and each needs the row's fill. The
 * pieces are matched by their split chain, not rowIndex: rowIndex counts from
 * 0 again on every page of a split table.
 */
function rowGroups(table: any): any[][] {
  const parts: any[] = table?.getSplitWidgets?.() ?? [table];
  const groups: any[][] = [];
  const byFirst = new Map<any, any[]>();
  for (const part of parts) {
    for (const row of part?.childWidgets ?? []) {
      if (!row?.rowFormat) continue;
      const first = row.getSplitWidgets?.()[0] ?? row;
      const group = byFirst.get(first);
      if (group) group.push(row);
      else {
        const fresh = [row];
        groups.push(fresh);
        byFirst.set(first, fresh);
      }
    }
  }
  return groups;
}

/**
 * A cell's fill as `#RRGGBB` upper-cased, or null for none. Syncfusion spells
 * "none" as an absent color, `empty`, or a `#RRGGBB00` fully transparent one.
 */
function cellFill(cell: any): string | null {
  const raw = cell?.cellFormat?.shading?.backgroundColor;
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^#/, '').toUpperCase();
  if (!v || v === 'EMPTY' || v === 'AUTO' || v === 'NONE') return null;
  if (v.length === 8 && v.endsWith('00')) return null;
  return `#${v.slice(0, 6)}`;
}

/** Give `cell` the fill `target` (null: none), in a shading object of its own. */
function setCellFill(cell: any, target: string | null): boolean {
  const format = cell?.cellFormat;
  const shading = format?.shading;
  if (!shading || cellFill(cell) === target) return false;
  // A fresh object: a cell's shading can still be shared (a just-inserted
  // column cell aliases the table's), and recoloring it in place would recolor
  // everything sharing it.
  const own =
    typeof shading.cloneFormat === 'function' ? shading.cloneFormat() : shading;
  own.backgroundColor = target ?? 'empty';
  format.shading = own;
  return true;
}

/**
 * The table as the SFDT shape tableAppearance reads: each row's header flag
 * and each cell's fill (fills only - borders do not decide banding). The first
 * `headerRows` rows are read as header rows whether flagged or not.
 */
function appearanceOf(rows: any[], headerRows = 0) {
  return collectTableAppearance({
    rows: rows.map((row, i) => ({
      rowFormat: { isHeader: i < headerRows || !!row?.rowFormat?.isHeader },
      cells: cellsOf(row).map((cell) => {
        const fill = cellFill(cell);
        return {
          cellFormat: fill ? { shading: { backgroundColor: fill } } : {}
        };
      })
    }))
  });
}

/** Whether every body row carries the fill `banding` gives it (a totals row
 * outside the stripe aside). */
function fitsExactly(
  appearance: TableAppearance,
  banding: TableBanding
): boolean {
  const body = rowShadings(appearance).slice(banding.headerRows);
  const last = banding.tailInBand ? body.length : body.length - 1;
  for (let i = 0; i < last; i++)
    if (body[i] !== banding.cycle[i % banding.period]) return false;
  return true;
}

/**
 * The stripe a table's rows carry, or null. Strict, as for Robin's own
 * automatic insert: both fills must recur, so one highlighted row is never a
 * stripe (and a body shorter than two full cycles has none to read).
 *
 * The table is read BEFORE the edit, while it is intact, so the stripe must
 * explain every body row, not just most of them. Robin's fit threshold is
 * looser because it repairs damaged stripes; here it would misread, say, two
 * unflagged navy header rows over a white/gray stripe as a 4-row cycle
 * (navy, navy, white, gray) and paint body rows navy. So leading rows are taken
 * as header one at a time until a stripe fits exactly; a table that never fits
 * (a section-heading row mid-table, say) is left to Syncfusion.
 */
function readStripe(rows: any[]): TableBanding | null {
  for (let headerRows = 0; rows.length - headerRows >= 4; headerRows++) {
    const appearance = appearanceOf(rows, headerRows);
    if (!appearance) return null;
    const banding = detectTableBanding(appearance, { strict: true });
    if (banding && fitsExactly(appearance, banding)) return banding;
  }
  return null;
}

/**
 * Restripe `table` to `banding`, read before the edit from `before` (its rows
 * then, one per logical row).
 *
 * Rows are matched to the pre-edit table by identity, not position, so an edit
 * at either end cannot shift what counts as header or totals:
 *   - the stripe starts after the last pre-edit header row still there (or at
 *     the top if they were all deleted); rows above it, e.g. one inserted above
 *     the header, are left as they are, as is any `isHeader` row that was
 *     there before (a new row that copied the flag is a body row);
 *   - a totals row outside the stripe (`!tailInBand`) is found by identity, and
 *     it and anything inserted below it are left as they are.
 */
function restripeTable(
  table: any,
  banding: TableBanding,
  before: any[]
): boolean {
  const groups = rowGroups(table);
  const existed = new Set(before);
  const header = new Set(before.slice(0, banding.headerRows));
  const tail = banding.tailInBand ? undefined : before[before.length - 1];
  const stripe = new Set(banding.cycle);
  let start = 0;
  groups.forEach((group, i) => {
    if (header.has(group[0])) start = i + 1;
  });
  let position = banding.headerRows;
  let changed = false;
  for (const group of groups.slice(start)) {
    const first = group[0];
    if (first === tail) break;
    const fresh = !existed.has(first);
    if (!fresh && first?.rowFormat?.isHeader) continue;
    const want = bandedShadingForRow(banding, position++);
    if (want === undefined) continue;
    // A row inserted below a flagged header inherits its isHeader flag from
    // Syncfusion; in the body it is a body row, not one more repeating header.
    if (fresh)
      for (const row of group)
        if (row?.rowFormat?.isHeader) {
          row.rowFormat.isHeader = false;
          changed = true;
        }
    for (const row of group)
      for (const cell of cellsOf(row))
        if (fresh || stripe.has(cellFill(cell)))
          changed = setCellFill(cell, want) || changed;
  }
  return changed;
}

// --- Edits ------------------------------------------------------------------

/**
 * The table a row edit will change, found the way Syncfusion's insertRow and
 * deleteRow find it (getOwnerCell): a selection running from a nested table out
 * into its outer table edits the outer one.
 */
function tableAtSelection(ed: any): any {
  const editorModule = ed?.editorModule;
  const selection = ed?.selection;
  if (!selection?.start?.paragraph?.isInsideTable) return null;
  const cell =
    typeof editorModule?.getOwnerCell === 'function'
      ? editorModule.getOwnerCell(selection.isForward)
      : selection.start.paragraph.associatedCell;
  const table = (cell?.getSplitWidgets?.()[0] ?? cell)?.ownerTable;
  return table ? rootOf(table) : null;
}

interface PendingEdit {
  table: any;
  rows: any[];
  banding: TableBanding;
}

/**
 * Restripe the table after a row is inserted or deleted. Installed at editor
 * create, next to the other table fixes.
 */
export function installTableBanding(ed: any) {
  const editorModule = ed?.editorModule;
  if (!editorModule || editorModule[PATCH_KEY]) return;
  editorModule[PATCH_KEY] = true;

  let pending: PendingEdit | null = null;

  // Both edits finish by laying the table out again; the fills are fixed just
  // before that.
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
      if (pending && isTable(block) && rootOf(block) === pending.table) {
        try {
          restripeTable(block, pending.banding, pending.rows);
        } catch {
          // Coloring must never break the edit itself.
        }
      }
      return reLayoutTable.call(this, block, ...rest);
    };
  };

  const wrap = (name: string) => {
    const original = editorModule[name];
    if (typeof original !== 'function') return;
    editorModule[name] = function (...args: unknown[]) {
      hookLayout();
      const outer = pending;
      let next: PendingEdit | null = null;
      try {
        const table = tableAtSelection(ed);
        const rows = table ? rowGroups(table).map((group) => group[0]) : [];
        const banding = rows.length ? readStripe(rows) : null;
        if (banding) next = { table, rows, banding };
      } catch {
        next = null;
      }
      pending = next;
      try {
        return original.apply(this, args);
      } finally {
        pending = outer;
      }
    };
  };
  wrap('insertRow');
  wrap('deleteRow');
}
