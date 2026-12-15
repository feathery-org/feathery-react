import { useCallback, useMemo, useRef, useState } from 'react';
import { CellWrite } from '../types';
import { isRelationEdit, relationDiff, TableRelations } from './relationEdits';
import { EditValue } from './model';

// Hub rows keep their local id through creates, inserts and rejected deletes.
// Field-backed tables use source indices. A null row is pending deletion.
type RowKey = string | number;
type PendingRows = Map<RowKey, Map<string, EditValue> | null>;

/** Keep spreadsheet edits local until Save, in the source's row order. */
export function usePendingEdits() {
  const [pending, setPending] = useState<PendingRows>(() => new Map());
  const [rowIds, setRowIds] = useState<string[]>([]);
  const ids = useRef(rowIds);
  const current = useRef(pending);

  // Robin can issue multiple writes in the same render. Each must see all
  // previously accepted changes, even before React renders the next snapshot.
  const commit = useCallback((next: PendingRows) => {
    current.current = next;
    setPending(next);
  }, []);

  const syncRows = useCallback((rows: { localId: string }[]) => {
    if (
      rows.length === ids.current.length &&
      rows.every((row, index) => row.localId === ids.current[index])
    )
      return;
    ids.current = rows.map((row) => row.localId);
    setRowIds(ids.current);
  }, []);

  const record = useCallback(
    (writes: CellWrite[], columns?: TableRelations['columns']) => {
      if (!writes.length) return;
      const next = new Map(current.current);
      for (const { rowIndex, fieldKey, value } of writes) {
        const key = ids.current[rowIndex] ?? rowIndex;
        let cells = next.get(key);
        if (cells === null) continue;
        if (!cells || cells === current.current.get(key))
          cells = new Map(cells);
        if (
          columns?.[fieldKey] &&
          isRelationEdit(value) &&
          !relationDiff(value)
        )
          cells.delete(fieldKey);
        else cells.set(fieldKey, value);
        if (cells.size) next.set(key, cells);
        else next.delete(key);
      }
      commit(next);
    },
    [commit]
  );

  const recordDelete = useCallback(
    (rowIndex: number) => {
      const key = ids.current[rowIndex] ?? rowIndex;
      commit(new Map(current.current).set(key, null));
    },
    [commit]
  );

  // Only field-backed rows need renumbering. Hub edits follow their local id.
  const shiftForInsert = useCallback(
    (atIndex: number) => {
      if (ids.current.length) return;
      const next: PendingRows = new Map();
      current.current.forEach((cells, key) => {
        next.set(
          typeof key === 'number' && key >= atIndex ? key + 1 : key,
          cells
        );
      });
      commit(next);
    },
    [commit]
  );

  const clear = useCallback(() => commit(new Map()), [commit]);

  const peek = useCallback(
    (rowIndex: number, fieldKey: string) =>
      current.current.get(ids.current[rowIndex] ?? rowIndex)?.get(fieldKey),
    []
  );

  const isRowDeleted = useCallback(
    (rowIndex: number) =>
      current.current.get(ids.current[rowIndex] ?? rowIndex) === null,
    []
  );

  const indices = useMemo(
    () => new Map(rowIds.map((id, index) => [id, index])),
    [rowIds]
  );
  return useMemo(() => {
    const writes: CellWrite[] = [];
    const deletedRows: number[] = [];
    pending.forEach((cells, key) => {
      const rowIndex = typeof key === 'number' ? key : indices.get(key);
      if (rowIndex === undefined) return;
      if (!cells) deletedRows.push(rowIndex);
      else
        cells.forEach((value, fieldKey) =>
          writes.push({ rowIndex, fieldKey, value })
        );
    });
    // Apply deletes from the end so earlier indices stay valid.
    deletedRows.sort((a, b) => b - a);
    return {
      rowIds,
      count: writes.length + deletedRows.length,
      peek,
      isRowDeleted,
      writes,
      deletedRows,
      record,
      recordDelete,
      syncRows,
      shiftForInsert,
      discard: clear,
      clear
    };
  }, [
    pending,
    rowIds,
    indices,
    peek,
    isRowDeleted,
    record,
    recordDelete,
    syncRows,
    shiftForInsert,
    clear
  ]);
}
