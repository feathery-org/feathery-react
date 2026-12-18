// A selected row's identity: a Data Hub row's local id (stable through its
// first save, a resync and a failed delete), else its index in the source data.
export type SelectionKey = string;

export const keyForRow = (
  rowIndex: number,
  rowIds?: string[]
): SelectionKey => {
  const rowId = rowIds?.[rowIndex];
  return rowId != null ? `h:${rowId}` : `r:${rowIndex}`;
};

const indexOfKey = (key: SelectionKey): number | null =>
  key.startsWith('r:') ? Number(key.slice(2)) : null;

/** The selected rows that still exist, as ascending source row indexes. */
export function resolveSelection(
  keys: ReadonlySet<SelectionKey>,
  rowCount: number,
  rowIds?: string[]
): number[] {
  if (!keys.size) return [];
  const rowIndexes: number[] = [];
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    if (keys.has(keyForRow(rowIndex, rowIds))) rowIndexes.push(rowIndex);
  }
  return rowIndexes;
}

/** Index keys at or below an inserted row move down with it. */
export function shiftForInsert(
  keys: ReadonlySet<SelectionKey>,
  atIndex: number
): Set<SelectionKey> {
  const next = new Set<SelectionKey>();
  keys.forEach((key) => {
    const index = indexOfKey(key);
    next.add(index !== null && index >= atIndex ? `r:${index + 1}` : key);
  });
  return next;
}

/** A deleted row leaves the selection; index keys below it move up. */
export function shiftForDelete(
  keys: ReadonlySet<SelectionKey>,
  rowIndex: number,
  rowIds?: string[]
): Set<SelectionKey> {
  const deletedKey = keyForRow(rowIndex, rowIds);
  const next = new Set<SelectionKey>();
  keys.forEach((key) => {
    if (key === deletedKey) return;
    const index = indexOfKey(key);
    next.add(index !== null && index > rowIndex ? `r:${index - 1}` : key);
  });
  return next;
}

/**
 * Rows added or removed outside the table's own handlers (a logic rule, a
 * reload) move index keys onto other rows, so keep only those whose row is
 * unchanged. Same-count changes are in-place edits and keep every key.
 */
export function keepUnmovedRows(
  keys: ReadonlySet<SelectionKey>,
  prevRowCount: number,
  nextRowCount: number,
  isSameRow: (rowIndex: number) => boolean
): Set<SelectionKey> {
  if (prevRowCount === nextRowCount) return new Set(keys);
  return new Set(
    [...keys].filter((key) => {
      const index = indexOfKey(key);
      return index === null || (index < nextRowCount && isSameRow(index));
    })
  );
}

/** The selection without the keys a finished bulk action ran on. */
export function withoutKeys(
  keys: ReadonlySet<SelectionKey>,
  ran: ReadonlySet<SelectionKey>
): Set<SelectionKey> {
  return new Set([...keys].filter((key) => !ran.has(key)));
}

export type HeaderCheckState = 'none' | 'some' | 'all';

/** How much of the rows matching the current search is selected. */
export function headerCheckState(
  selectedRowIndexes: number[],
  visibleRowIndexes: number[]
): HeaderCheckState {
  if (!visibleRowIndexes.length) return 'none';
  const selected = new Set(selectedRowIndexes);
  const count = visibleRowIndexes.filter((rowIndex) =>
    selected.has(rowIndex)
  ).length;
  if (count === 0) return 'none';
  return count === visibleRowIndexes.length ? 'all' : 'some';
}
