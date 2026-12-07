import { stringifyWithNull } from '../../../utils/primitives';
import { CellCoord } from './types';

type SortableValue = {
  original: any;
  asNumber: number | null;
  asDate: Date | null;
  asString: string;
};

// Utility functions for sorting strings as numbers and dates
function tryParseNumber(value: any): number | null {
  if (value === null || value === undefined || value === '') return null;

  const stringValue = String(value).trim();

  // Remove common number formatting characters
  const cleaned = stringValue
    .replace(/[$€£¥]/g, '') // Currency symbols
    .replace(/[,%]/g, '') // Commas and percent
    .replace(/\s/g, ''); // Spaces

  const parsed = parseFloat(cleaned);
  return isNaN(parsed) ? null : parsed;
}

function tryParseDate(value: any): Date | null {
  if (value === null || value === undefined || value === '') return null;

  const stringValue = String(value).trim();

  // Try standard Date constructor first
  const standardDate = new Date(stringValue);
  if (!isNaN(standardDate.getTime())) {
    return standardDate;
  }

  const formats = [
    // US format: MM/DD/YYYY or M/D/YY
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/,
    // ISO-ish: YYYY/MM/DD or YYYY-MM-DD
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/
  ];

  for (const format of formats) {
    const match = stringValue.match(format);
    if (match) {
      let year, month, day;

      if (match[1].length === 4) {
        // YYYY-MM-DD format
        [, year, month, day] = match;
      } else {
        // MM/DD/YYYY format
        [, month, day, year] = match;
      }

      // Handle 2-digit years
      if (year.length === 2) {
        const yearNum = parseInt(year);
        year = yearNum < 50 ? `20${year}` : `19${year}`;
      }

      const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
      if (!isNaN(date.getTime())) {
        return date;
      }
    }
  }

  return null;
}

export function parseSortableValue(value: any): SortableValue {
  const asNumber = tryParseNumber(value);
  const asDate = tryParseDate(value);
  const asString = stringifyWithNull(value) ?? '';

  return {
    original: value,
    asNumber,
    asDate,
    asString
  };
}

export function compareSortableValues(
  a: SortableValue,
  b: SortableValue
): number {
  // Try number comparison first
  if (a.asNumber !== null && b.asNumber !== null) {
    return a.asNumber - b.asNumber;
  }

  // Try date comparison
  if (a.asDate !== null && b.asDate !== null) {
    return a.asDate.getTime() - b.asDate.getTime();
  }

  // Fall back to string comparison
  return a.asString.localeCompare(b.asString);
}

/**
 * Compute the next/previous editable cell for Tab navigation.
 *
 * In non-transposed editable tables every column is editable, so the grid is
 * simply `rowIndices` (the visible rows, in display order) by `columnCount`.
 *
 * Forward (Tab): move one column right; at the end of a row wrap to the first
 * column of the next visible row. Backward (Shift+Tab): mirror that.
 *
 * Returns `null` past the last editable cell (forward) or before the first one
 * (backward) so the caller can commit-and-stay instead of wrapping around.
 */
/**
 * The rows each column was written at, in the order written. Change rules run
 * once per column rather than once per cell, so a pasted block cannot start a
 * run per cell.
 */
export function editedRowsByColumn(
  writes: Array<{ fieldKey: string; rowIndex: number }>
): Map<string, number[]> {
  const rowsByColumn = new Map<string, number[]>();
  writes.forEach(({ fieldKey, rowIndex }) => {
    const rows = rowsByColumn.get(fieldKey) ?? [];
    if (!rows.includes(rowIndex)) rows.push(rowIndex);
    rowsByColumn.set(fieldKey, rows);
  });
  return rowsByColumn;
}

/**
 * Cell writes as they sit once `deletedRows` are gone: a write to a deleted
 * row is dropped, and each remaining write moves up by the deleted rows above
 * it. Both use the stored row indices from before the deletions.
 */
export function writesAfterRowDeletes<T extends { rowIndex: number }>(
  writes: T[],
  deletedRows: number[]
): T[] {
  const deleted = new Set(deletedRows);
  return writes
    .filter(({ rowIndex }) => !deleted.has(rowIndex))
    .map((write) => ({
      ...write,
      rowIndex:
        write.rowIndex -
        deletedRows.filter((row) => row < write.rowIndex).length
    }));
}

/**
 * The change-rule triggers for a set of cell writes: one per edited column,
 * carrying the field, the table and every stored row that changed.
 */
export function tableChangeTriggers(
  tableId: string,
  writes: Array<{ fieldKey: string; rowIndex: number }>,
  servarByKey: Map<string, { id: string }>
) {
  return Array.from(editedRowsByColumn(writes), ([fieldKey, rowIndices]) => ({
    id: fieldKey,
    _servarId: servarByKey.get(fieldKey)?.id,
    _elementId: tableId,
    repeatIndex: rowIndices[0],
    rowIndices,
    type: 'table'
  }));
}

export function getNextEditableCell(
  rowIndices: number[],
  columnCount: number,
  current: CellCoord,
  backward: boolean,
  // Columns before this one are never editable and are stepped over.
  firstCol = 0
): CellCoord | null {
  if (columnCount <= firstCol) return null;

  const rowPos = rowIndices.indexOf(current.rowIndex);
  if (rowPos === -1) return null;

  const lastCol = columnCount - 1;
  let { colIndex } = current;
  let pos = rowPos;

  if (backward) {
    colIndex -= 1;
    if (colIndex < firstCol) {
      colIndex = lastCol;
      pos -= 1;
    }
    if (pos < 0) return null;
  } else {
    colIndex += 1;
    if (colIndex > lastCol) {
      colIndex = firstCol;
      pos += 1;
    }
    if (pos > rowIndices.length - 1) return null;
  }

  return { rowIndex: rowIndices[pos], colIndex };
}

// Waits for every save to settle, so nothing reads answers while one is still
// in flight, and reports whether all of them went through.
export const allSaved = (saves: Promise<unknown>[]) =>
  Promise.allSettled(saves).then((results) =>
    results.every((result) => result.status === 'fulfilled')
  );
