import { useCallback, useRef } from 'react';
import { fieldValues } from '../../../utils/init';
import { CellWrite, Column, TableRowDefault } from './types';
import { fieldRowDefaults } from './rowDefaults';

export type CellsEditOptions = {
  /**
   * False when the caller reports the written cells itself, once other
   * pending work (row deletions) has settled their final rows.
   */
  notify?: boolean;
  /**
   * Submit every column's array, not just the edited ones. Set when the edit
   * commits a provisional row: its default cells sit only in local field
   * values until then, and a partial submit would leave them unsaved (and
   * the unedited columns one row short on the server).
   */
  submitAllColumns?: boolean;
};

type UseTableMutationsProps = {
  columns: Column[];
  rowDefaults?: TableRowDefault[];
  updateFieldValues: (values: Record<string, any>) => void;
  submitCustom: (values: Record<string, any>) => void;
  editMode: boolean;
  editModeFieldValues: Record<string, any>;
  enablePagination: boolean;
  setCurrentPage: (page: number) => void;
  setSearchQuery: (query: string) => void;
  searchQuery: string;
  onMutate: () => void;
  /** Told which cells an edit wrote, after the values are in place. */
  onCellsChange?: (writes: CellWrite[]) => void;
};

type UseTableMutationsReturn = {
  handleAddRow: () => void;
  handleInsertRow: (atIndex: number) => void;
  handleDeleteRow: (rowIndex: number) => void;
  handleRemoveRowLocal: (rowIndex: number) => void;
  handleCellEdit: (fieldKey: string, rowIndex: number, newValue: any) => void;
  handleCellsEdit: (writes: CellWrite[], options?: CellsEditOptions) => void;
};

export function useTableMutations({
  columns,
  rowDefaults,
  updateFieldValues,
  submitCustom,
  editMode,
  editModeFieldValues,
  enablePagination,
  setCurrentPage,
  setSearchQuery,
  searchQuery,
  onMutate,
  onCellsChange
}: UseTableMutationsProps): UseTableMutationsReturn {
  const editModeFieldValuesRef = useRef(editModeFieldValues);
  editModeFieldValuesRef.current = editModeFieldValues;

  const getFieldArray = useCallback(
    (fieldKey: string): any[] => {
      const source = editMode ? editModeFieldValuesRef.current : fieldValues;
      const val = source[fieldKey];
      return Array.isArray(val) ? val : [];
    },
    [editMode]
  );

  // The new row's value for each column: its default, else blank. Every
  // column still gets a slot so the arrays stay aligned. Field values are
  // read now, so a row keeps what the form said when it was added.
  const buildNewRow = useCallback((): Record<string, any> => {
    const defaults = fieldRowDefaults(rowDefaults, fieldValues);
    return Object.fromEntries(
      columns.map((col) => [col.field_key, defaults[col.field_id] ?? ''])
    );
  }, [columns, rowDefaults]);

  const handleInsertRow = useCallback(
    (atIndex: number) => {
      const newRow = buildNewRow();
      const updates: Record<string, any> = {};
      columns.forEach((col) => {
        const existing = getFieldArray(col.field_key);
        const at = Math.max(0, Math.min(atIndex, existing.length));
        updates[col.field_key] = [
          ...existing.slice(0, at),
          newRow[col.field_key],
          ...existing.slice(at)
        ];
      });
      // No submitCustom — a new row stays provisional until the user edits a
      // cell, so an empty row is never pushed to the backend.
      updateFieldValues(updates);
      onMutate();
    },
    [columns, buildNewRow, getFieldArray, updateFieldValues, onMutate]
  );

  const handleAddRow = useCallback(() => {
    const newRow = buildNewRow();
    const updates: Record<string, any> = {};
    columns.forEach((col) => {
      const existing = getFieldArray(col.field_key);
      updates[col.field_key] = [newRow[col.field_key], ...existing];
    });
    // Clear search so the new row is visible
    if (searchQuery) setSearchQuery('');
    // No submitCustom — new rows are provisional until the user edits a cell,
    // avoiding empty-row noise in the backend
    updateFieldValues(updates);
    onMutate();
    // Navigate to first page where the new row appears
    if (enablePagination) setCurrentPage(0);
  }, [
    columns,
    buildNewRow,
    getFieldArray,
    updateFieldValues,
    onMutate,
    enablePagination,
    setCurrentPage,
    setSearchQuery,
    searchQuery
  ]);

  const buildRowRemovalUpdates = useCallback(
    (rowIndex: number) => {
      const updates: Record<string, any> = {};
      columns.forEach((col) => {
        const existing = getFieldArray(col.field_key);
        updates[col.field_key] = existing.filter((_, i) => i !== rowIndex);
      });
      return updates;
    },
    [columns, getFieldArray]
  );

  const handleDeleteRow = useCallback(
    (rowIndex: number) => {
      const updates = buildRowRemovalUpdates(rowIndex);
      updateFieldValues(updates);
      if (!editMode) submitCustom(updates);
      onMutate();
    },
    [
      buildRowRemovalUpdates,
      updateFieldValues,
      submitCustom,
      editMode,
      onMutate
    ]
  );

  const handleRemoveRowLocal = useCallback(
    (rowIndex: number) => {
      const updates = buildRowRemovalUpdates(rowIndex);
      updateFieldValues(updates);
      onMutate();
    },
    [buildRowRemovalUpdates, updateFieldValues, onMutate]
  );

  /**
   * Commit any number of cells as ONE update. Spreadsheet mode edits whole
   * rectangles at a time (paste, drag-fill, clear, undo), and submitting those
   * cell by cell would fire a request per cell and let a later write clobber
   * an earlier one, since each rebuilds its column array from `fieldValues`.
   */
  const handleCellsEdit = useCallback(
    (writes: CellWrite[], options?: CellsEditOptions) => {
      if (!writes.length) return;

      const updates: Record<string, any[]> = {};
      if (options?.submitAllColumns) {
        columns.forEach((col) => {
          updates[col.field_key] = [...getFieldArray(col.field_key)];
        });
      }
      writes.forEach(({ fieldKey, rowIndex, value }) => {
        // Each column's array is copied once and then written in place, so
        // several cells in the same column land in the same submitted array.
        if (!Object.prototype.hasOwnProperty.call(updates, fieldKey))
          updates[fieldKey] = [...getFieldArray(fieldKey)];
        updates[fieldKey][rowIndex] = value;
      });

      updateFieldValues(updates);
      if (!editMode) submitCustom(updates);
      onMutate();
      // Only the cells the user wrote: the untouched columns a provisional
      // row submits alongside them did not change.
      if (!editMode && options?.notify !== false) onCellsChange?.(writes);
    },
    [
      columns,
      getFieldArray,
      updateFieldValues,
      submitCustom,
      editMode,
      onMutate,
      onCellsChange
    ]
  );

  const handleCellEdit = useCallback(
    (fieldKey: string, rowIndex: number, newValue: any) => {
      handleCellsEdit([{ fieldKey, rowIndex, value: newValue }]);
    },
    [handleCellsEdit]
  );

  return {
    handleAddRow,
    handleInsertRow,
    handleDeleteRow,
    handleRemoveRowLocal,
    handleCellEdit,
    handleCellsEdit
  };
}
