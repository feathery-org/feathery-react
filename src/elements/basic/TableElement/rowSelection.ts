// A selected row's identity: its Data Hub entry id when it has one, so it
// survives a resync's reordering, else its index in the source data.
export type SelectionKey = string;

export const keyForRow = (
  rowIndex: number,
  entryIds?: Array<string | null>
): SelectionKey => {
  const entryId = entryIds?.[rowIndex];
  return entryId != null ? `e:${entryId}` : `r:${rowIndex}`;
};

const indexOfKey = (key: SelectionKey): number | null =>
  key.startsWith('r:') ? Number(key.slice(2)) : null;

/** The selected rows that still exist, as ascending source row indexes. */
export function resolveSelection(
  keys: ReadonlySet<SelectionKey>,
  rowCount: number,
  entryIds?: Array<string | null>
): number[] {
  if (!keys.size) return [];
  const rowIndexes: number[] = [];
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    if (keys.has(keyForRow(rowIndex, entryIds))) rowIndexes.push(rowIndex);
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
  entryIds?: Array<string | null>
): Set<SelectionKey> {
  const deletedKey = keyForRow(rowIndex, entryIds);
  const next = new Set<SelectionKey>();
  keys.forEach((key) => {
    if (key === deletedKey) return;
    const index = indexOfKey(key);
    next.add(index !== null && index > rowIndex ? `r:${index - 1}` : key);
  });
  return next;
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
