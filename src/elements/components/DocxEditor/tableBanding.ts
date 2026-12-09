// Keep a table's alternating row fills (white/gray banding) through manual row
// edits in the document editor.
//
// Syncfusion's insertRow copies the cell formats of the row it inserts from, so
// a new row repeats its neighbor's fill and every row below it is out of step;
// deleting a row leaves the same mismatch. Robin already restripes after its own
// row edits (finalizers/appearance.ts); this reads the stripe with the same
// tableAppearance.ts rules for edits made by hand, but only touches a table
// that is a clean two-fill stripe under its header, with an optional totals row:
//
//   - the stripe is read from the table's cell fills BEFORE the edit, while it
//     is still intact (detectTableBanding, strict, period 2, and every body row
//     must match it exactly - see readStripe);
//   - after the edit, every body row takes the stripe fill for its position.
//     The header rows and a totals row outside the stripe keep their own look;
//     a table that is anything else (custom fills, merged rows, more than two
//     fills) is left to Syncfusion.
//
// It runs inside the edit, just before the table is laid out again, so the
// layout and the undo/redo history both see the final fills. It does nothing
// while track changes is on: fills are not tracked, so rejecting a tracked row
// insert would leave the restriped fills on the rows below.
//
// A new column needs nothing here: tableColumnInsertFix gives each new cell
// its row's fill.
import {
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
 * and each cell's fill (fills only - borders do not decide banding).
 */
function appearanceOf(rows: any[]) {
  return collectTableAppearance({
    rows: rows.map((row) => ({
      rowFormat: { isHeader: !!row?.rowFormat?.isHeader },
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
 * Narrower than Robin, which repairs damaged stripes and so accepts a loose
 * fit and cycles of up to four fills. Here the table is read BEFORE the edit,
 * while it is intact, so only an exact two-fill alternation counts: every body
 * row must carry its fill (a totals row outside the stripe aside). Anything
 * else is left to Syncfusion - e.g. two unflagged navy rows over a white/gray
 * stripe (a 4-cycle to Robin), a section-heading row every few rows (a 3-cycle),
 * or a couple of highlighted rows near the bottom.
 */
function readStripe(rows: any[]): TableBanding | null {
  // A vertically merged cell sits in two bands at once: not a clean stripe.
  const merged = rows.some((row) =>
    cellsOf(row).some((cell) => (cell?.cellFormat?.rowSpan ?? 1) > 1)
  );
  if (merged) return null;
  const appearance = appearanceOf(rows);
  if (!appearance) return null;
  const banding = detectTableBanding(appearance, { strict: true });
  if (!banding || banding.period !== 2) return null;
  return fitsExactly(appearance, banding) ? banding : null;
}

/**
 * Restripe `table` to `banding`, read before the edit from `before` (its rows
 * then, one per logical row).
 *
 * Rows are matched to the pre-edit table by identity, not position, so an edit
 * at either end cannot shift what counts as header or totals:
 *   - the stripe starts after the last pre-edit header row still there (or at
 *     the top if they were all deleted); rows above it, e.g. one inserted above
 *     the header, are left as they are. Below it every row is a body row - one
 *     inserted under a flagged header copies the flag from Syncfusion, and it
 *     is cleared, so the row does not repeat as a header on every page;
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
  let start = 0;
  groups.forEach((group, i) => {
    if (header.has(group[0])) start = i + 1;
  });
  let position = 0;
  let changed = false;
  for (const group of groups.slice(start)) {
    const first = group[0];
    if (first === tail) break;
    const want = banding.cycle[position++ % banding.period];
    for (const row of group) {
      if (!existed.has(first) && row?.rowFormat?.isHeader) {
        row.rowFormat.isHeader = false;
        changed = true;
      }
      for (const cell of cellsOf(row))
        changed = setCellFill(cell, want) || changed;
    }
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

/** The table about to be edited and its stripe, or null to leave it alone. */
function pendingEdit(ed: any): PendingEdit | null {
  try {
    const table = tableAtSelection(ed);
    const rows = table ? rowGroups(table).map((group) => group[0]) : [];
    const banding = rows.length ? readStripe(rows) : null;
    return banding ? { table, rows, banding } : null;
  } catch {
    return null;
  }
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
      // Fills are not tracked: with track changes on, rejecting the row edit
      // would leave restriped fills behind, so the edit is left as it is.
      pending = ed.enableTrackChanges ? null : pendingEdit(ed);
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
