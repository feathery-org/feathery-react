import { useCallback, useEffect, useMemo, useRef } from 'react';
import { fieldValues } from '../../../utils/init';
import { CellWrite, Column } from './types';
import {
  arrayColumnCount,
  deriveArrayColumns,
  deriveArrayFieldValues,
  isRaggedRows,
  matchesRowsSnapshot,
  normalizeRows,
  ParsedArrayValue,
  parseArrayTableValue,
  RowsSnapshot,
  snapshotRows
} from './arrayTableSource';

type Use2dArrayTableSourceProps = {
  element: {
    id: string;
    properties: {
      array_field_key?: string;
    };
  };
  updateFieldValues: (values: Record<string, any>) => void;
  submitCustom: (values: Record<string, any>) => void;
  onMutate: () => void;
  dataVersion: number;
  enabled: boolean;
};

type Use2dArrayTableSourceReturn = {
  arrayColumns: Column[];
  arrayFieldValues: Record<string, any[]>;
  errors: string[];
  canAddRow: boolean;
  handleCellEdit: (fieldKey: string, rowIndex: number, newValue: any) => void;
  handleCellsEdit: (writes: CellWrite[]) => void;
  handleAddRow: () => void;
  handleInsertRow: (atIndex: number) => void;
  handleDeleteRow: (rowIndex: number) => void;
  handleSaveEdits: (writes: CellWrite[], deletedRows: number[]) => void;
  handleRemoveRowsLocal: (rowIndices: number[]) => void;
};

const NO_COLUMNS: Column[] = [];
const NO_VALUES: Record<string, any[]> = {};
const NO_ERRORS: string[] = [];
const NO_ROWS: ParsedArrayValue = { rows: [], wasString: false };

export function use2dArrayTableSource({
  element,
  updateFieldValues,
  submitCustom,
  onMutate,
  dataVersion,
  enabled
}: Use2dArrayTableSourceProps): Use2dArrayTableSourceReturn {
  const tableId = element.id;
  const fieldKey = element.properties?.array_field_key ?? '';
  const active = enabled && !!fieldKey;

  // fieldValues is mutated outside React state, so dataVersion is the manual
  // dirty flag that re-reads it after a write (same contract as useTableData).
  const raw = active ? fieldValues[fieldKey] : undefined;
  // A logic rule can mutate the array in place (`value.forEach(r => r.push())`),
  // which leaves the reference untouched. The form-field source picks that up
  // because it only shallow-copies fieldValues and so shares the row arrays;
  // this source derives new arrays, so it needs a content version as a dep.
  // A cell-by-cell compare against a shallow snapshot costs no allocation
  // unless something changed, and never serializes, so a value JSON cannot
  // hold reaches parseArrayTableValue and its error banner.
  const snapshotRef = useRef<RowsSnapshot>(snapshotRows(undefined));
  const contentVersionRef = useRef(0);
  if (!matchesRowsSnapshot(snapshotRef.current, raw)) {
    snapshotRef.current = snapshotRows(raw);
    contentVersionRef.current += 1;
  }
  const contentVersion = contentVersionRef.current;
  const parsed = useMemo(
    () => (active ? parseArrayTableValue(raw, fieldKey) : NO_ROWS),
    [active, raw, contentVersion, fieldKey, dataVersion]
  );

  const rowsRef = useRef(parsed.rows);
  rowsRef.current = parsed.rows;
  const wasStringRef = useRef(parsed.wasString);
  wasStringRef.current = parsed.wasString;

  const { arrayColumns, arrayFieldValues, keyToIndex } = useMemo(() => {
    if (!active) {
      return {
        arrayColumns: NO_COLUMNS,
        arrayFieldValues: NO_VALUES,
        keyToIndex: {} as Record<string, number>
      };
    }
    const columns = deriveArrayColumns(tableId, parsed.rows);
    const indexByKey: Record<string, number> = {};
    columns.forEach((column, index) => {
      indexByKey[column.field_key] = index;
    });
    return {
      arrayColumns: columns,
      arrayFieldValues: deriveArrayFieldValues(columns, parsed.rows),
      keyToIndex: indexByKey
    };
  }, [active, tableId, parsed]);

  const errors = useMemo(
    () => (parsed.error ? [parsed.error] : NO_ERRORS),
    [parsed.error]
  );

  // Writes replace the whole field value, so untouched cells keep their
  // original types and only the edited cell becomes a string.
  const commit = useCallback(
    (rows: any[][], persist: boolean) => {
      // Set before the re-render, so a second write in the same tick (a
      // Spreadsheet Save runs edits and deletes back to back) builds on this
      // one instead of on the stale pre-write rows.
      rowsRef.current = rows;
      const values = {
        [fieldKey]: wasStringRef.current ? JSON.stringify(rows) : rows
      };
      updateFieldValues(values);
      if (persist) submitCustom(values);
      onMutate();
    },
    [fieldKey, updateFieldValues, submitCustom, onMutate]
  );

  const commitRef = useRef(commit);
  commitRef.current = commit;

  // A ragged array is padded for display, so persist that same shape. The
  // write is queued behind the SDK's interaction gate, so a page view alone
  // never writes -- it lands with the visitor's first interaction.
  // Memoized: the scan walks every row. The effect also re-runs on new
  // content, so a second ragged value is written back even though
  // needsNormalizing stayed true.
  const needsNormalizing = useMemo(
    () => active && !parsed.error && isRaggedRows(parsed.rows),
    [active, parsed]
  );
  useEffect(() => {
    if (!needsNormalizing) return;
    commitRef.current(normalizeRows(rowsRef.current), true);
  }, [needsNormalizing, contentVersion, fieldKey]);

  // Applies cell writes to a copy of the rows; returns whether any landed.
  const applyWrites = useCallback(
    (rows: any[][], writes: CellWrite[]): boolean => {
      let changed = false;
      writes.forEach(({ fieldKey: key, rowIndex, value }) => {
        const columnIndex = keyToIndex[key];
        if (columnIndex === undefined) return;
        // Row 0 holds the headers, so data row N lives at N + 1.
        // A negative index would land on the header row.
        const target = rowIndex < 0 ? undefined : rows[rowIndex + 1];
        if (!target) return;
        while (target.length <= columnIndex) target.push('');
        target[columnIndex] = value;
        changed = true;
      });
      return changed;
    },
    [keyToIndex]
  );

  // The whole array is rewritten on every write, so a batch costs no more
  // than a single cell.
  const handleCellsEdit = useCallback(
    (writes: CellWrite[]) => {
      if (!writes.length) return;
      const rows = rowsRef.current.map((row) => [...row]);
      if (applyWrites(rows, writes)) commit(rows, true);
    },
    [applyWrites, commit]
  );

  // A Spreadsheet Save: the cell edits, then the row deletions from the
  // bottom up so each index still points at the row it was taken for, all
  // landing as one write and one submit.
  const handleSaveEdits = useCallback(
    (writes: CellWrite[], deletedRows: number[]) => {
      const rows = rowsRef.current.map((row) => [...row]);
      let changed = applyWrites(rows, writes);
      [...deletedRows]
        .sort((a, b) => b - a)
        .forEach((rowIndex) => {
          if (rowIndex < 0 || rowIndex + 1 >= rows.length) return;
          rows.splice(rowIndex + 1, 1);
          changed = true;
        });
      if (changed) commit(rows, true);
    },
    [applyWrites, commit]
  );

  const handleCellEdit = useCallback(
    (key: string, rowIndex: number, newValue: any) =>
      handleCellsEdit([{ fieldKey: key, rowIndex, value: newValue }]),
    [handleCellsEdit]
  );

  const handleInsertRow = useCallback(
    (atIndex: number) => {
      const rows = rowsRef.current.map((row) => [...row]);
      const columnCount = arrayColumnCount(rows);
      // Without a header row, or with an empty one (`[[]]`), there are no
      // columns to shape the new row to.
      if (!rows.length || !columnCount) return;
      const at = Math.min(Math.max(atIndex, 0), rows.length - 1);
      rows.splice(at + 1, 0, Array(columnCount).fill(''));
      // No submitCustom: a new row stays provisional until its first edit.
      commit(rows, false);
    },
    [commit]
  );

  const handleAddRow = useCallback(() => handleInsertRow(0), [handleInsertRow]);

  const handleDeleteRow = useCallback(
    (rowIndex: number) => {
      const rows = rowsRef.current.map((row) => [...row]);
      // A negative index would splice out the header row.
      if (rowIndex < 0 || rowIndex + 1 >= rows.length) return;
      rows.splice(rowIndex + 1, 1);
      commit(rows, true);
    },
    [commit]
  );

  // Takes back provisional rows (a Spreadsheet Discard). They were never
  // submitted, so this only updates the local value.
  const handleRemoveRowsLocal = useCallback(
    (rowIndices: number[]) => {
      const rows = rowsRef.current.map((row) => [...row]);
      let changed = false;
      [...rowIndices]
        .sort((a, b) => b - a)
        .forEach((rowIndex) => {
          if (rowIndex < 0 || rowIndex + 1 >= rows.length) return;
          rows.splice(rowIndex + 1, 1);
          changed = true;
        });
      if (changed) commit(rows, false);
    },
    [commit]
  );

  return {
    arrayColumns,
    arrayFieldValues,
    errors,
    // Without columns (no header row, or an empty one) there is no shape to
    // add a row to.
    canAddRow: active && !parsed.error && arrayColumns.length > 0,
    handleCellEdit,
    handleCellsEdit,
    handleAddRow,
    handleInsertRow,
    handleDeleteRow,
    handleSaveEdits,
    handleRemoveRowsLocal
  };
}
