import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { nameProps } from '../../../utils/domName';
import { stringifyWithNull } from '../../../utils/primitives';
import internalState from '../../../utils/internalState';
import { fieldValues } from '../../../utils/init';
import {
  isHostWrittenValue,
  isShownRecord,
  noteHostWrittenValues,
  shownLabel
} from '../../../utils/shownHubRecords';
import { v4 as uuidv4 } from 'uuid';
import type {
  TableCellIssue,
  TableCellOutcome,
  TableCellWrite,
  TableFinding,
  TableFindingOutcome,
  TableFocusOutcome,
  TableHandlers,
  TableLiveState,
  TablePendingEdits,
  TableRowRead,
  TableSaveOutcome
} from '../../../utils/formActions/tables';
import { Search } from './Search';
import { SortHeader, SortIcon } from './Sort';
import { Pagination } from './Pagination';
import { ActionButtons, UnverifyIcon } from './Actions';
import { EmptyState } from './EmptyState';
import { EditableCell } from './EditableCell';
import { getNextEditableCell, writesAfterRowDeletes } from './utils';
import { DeleteConfirm } from './DeleteConfirm';
import { useTableData } from './useTableData';
import { useTableMutations } from './useTableMutations';
import { useNextCommit } from './useNextCommit';
import { entryIdsShifted, useHubTableSource } from './useHubTableSource';
import {
  SpreadsheetTable,
  SpreadsheetTableHandle
} from './spreadsheet/SpreadsheetTable';
import { cellDisplay } from './spreadsheet/model';
import {
  changeRelation,
  editedCell,
  type RelationEdit
} from './spreadsheet/relationEdits';
import { usePendingEdits } from './spreadsheet/usePendingEdits';
import { editorKindFor, parseCellInput } from './spreadsheet/fieldEditors';
import {
  buildCellIssues,
  CellIssues,
  countIssues,
  ResolveIssuesContext,
  resolveTableIssues,
  TableIssue,
  TableRowRef
} from './spreadsheet/issues';
import {
  CellErrors,
  cellErrorKey,
  fieldCellRules,
  mergeCellErrors,
  parseCellErrorKey,
  validateGrid
} from './spreadsheet/validation';
import { sampleRowCount, validationColors } from './spreadsheet/styles';
import { AddColumnHandler, CellWrite, GetCellShading } from './types';
import { STATUS_HUB_FIELD_ID, UNVERIFY_ACTION_LABEL } from './hubStatus';
import { use2dArrayTableSource } from './use2dArrayTableSource';
import { exampleArrayColumns } from './exampleData';
import { TrashIcon } from '../../components/icons';
import { clearUnsavedWork, setUnsavedWork } from '../../../utils/unsavedWork';
import {
  containerStyle,
  tableContainment,
  rowStyle,
  cellStyle,
  dataColumnMinWidthStyle,
  tableStyle,
  theadStyle,
  thStyle,
  sortHeaderContentStyle,
  sortIconContainerStyle,
  toolbarStyle,
  addRowButtonStyle,
  errorBannerStyle,
  deleteColumnStyle,
  deleteIconStyle,
  unverifyIconStyle
} from './styles';
import { TABLE_CLASS } from './classNames';

const rowHiddenMessage = (rowIndex: number) =>
  `Row ${rowIndex} is hidden by a column filter right now.`;
const EMPTY_ERRORS: string[] = [];

// An entry id a form field holds as its value, alone or in a list. One the
// form's host wrote into a field never counts, even if the person later picks
// it too: the host cannot vouch for its own link target.
const isHeldByField = (formUuid: string, entryId: string) =>
  !isHostWrittenValue(formUuid, entryId) &&
  Object.values(fieldValues).some(
    (held: unknown) =>
      held === entryId || (Array.isArray(held) && held.includes(entryId))
  );

function applyTableStyles(responsiveStyles: any) {
  responsiveStyles.addTargets('table', 'thead', 'tbody', 'th', 'td', 'tr');
  // A fixed pixel height caps the table so its rows scroll inside it. The
  // element wrapper ignores px heights on element nodes, so the element has to
  // apply its own; % is capped by the wrapper and filled by `height: 100%`.
  responsiveStyles.apply(
    'container',
    ['height', 'height_unit'],
    (height: any, unit: any) =>
      unit === 'px' && height ? { height: `${height}px` } : {}
  );
  return responsiveStyles;
}

// The table renders inside the form's <form>, where Enter in a text input
// submits implicitly — clicking the step's submit button, or with no button
// submitting the whole form. No input in the table means that: the cell
// editor, the search and find boxes and the filter popover handle Enter
// themselves. React events bubble through portals, so this covers the
// table's popovers wherever they mount. An Enter that confirms an IME
// composition is left alone: it submits nothing, and is the IME's to handle.
function preventEnterSubmit(event: React.KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (
    event.key === 'Enter' &&
    !event.nativeEvent.isComposing &&
    target.tagName === 'INPUT'
  ) {
    event.preventDefault();
  }
}

const NOTHING_TO_SAVE: TableSaveOutcome = {
  ok: false,
  reason: 'nothing_to_save',
  message: 'This table has no unsaved changes.'
};

// Warns before a step transition, a browser back/forward, or a page exit
// throws buffered spreadsheet edits away.
const UNSAVED_TABLE_MESSAGE =
  'You have unsaved changes in a table. If you leave now, your changes will be lost.';

function TableElement({
  element,
  formId,
  responsiveStyles,
  onClick = () => {},
  updateFieldValues = () => {},
  submitCustom = () => {},
  editMode = false,
  buttonLoaders = {},
  client,
  servarByKey,
  onCellsChange
}: any) {
  const styles = useMemo(
    () => applyTableStyles(responsiveStyles),
    [responsiveStyles]
  );

  const [dataVersion, setDataVersion] = useState(0);
  const onMutate = useCallback(() => setDataVersion((v) => v + 1), []);

  // Data Hub-backed tables source their rows from the Hub (live forms only;
  // the builder keeps rendering example data).
  const isHub =
    element.properties?.data_source === 'hub' &&
    (element.properties?.hub_dynamic
      ? !!element.properties?.hub_id_field_key
      : !!element.properties?.hub_id) &&
    !editMode;
  // Only a table whose columns are form fields reports cell edits to change
  // rules: any other source saves its rows elsewhere, under keys that are not
  // fields a rule could be bound to.
  const reportsCellChanges =
    (element.properties?.data_source ?? 'fields') === 'fields';

  const wantsSpreadsheet = element.properties?.display_mode === 'spreadsheet';

  /**
   * Spreadsheet mode holds edits until the user saves them. The classic table
   * keeps writing through on every edit: its cells are individually committed
   * form inputs, so there is no batch for a Save button to act on.
   */
  const pendingEdits = usePendingEdits();
  // Not in the builder: an unsaved cell there would guard the designer's own
  // navigation, and the canvas is showing example data anyway.
  const buffersEdits = wantsSpreadsheet && !editMode;
  const hasPendingEdits = buffersEdits && pendingEdits.count > 0;

  const hub = useHubTableSource({
    element,
    client,
    formId,
    enabled: isHub,
    pendingEdits,
    blockRefetch: hasPendingEdits
  });

  // 2d_array tables read every row from one hidden field holding an array of
  // arrays, whose first row is the headers (live forms only; the builder
  // renders placeholder columns because the value is not known until runtime).
  const is2dArray = element.properties?.data_source === '2d_array' && !editMode;
  const arraySource = use2dArrayTableSource({
    element,
    updateFieldValues,
    submitCustom,
    onMutate,
    dataVersion,
    enabled: is2dArray
  });
  const is2dArrayPreview =
    element.properties?.data_source === '2d_array' && editMode;

  const elementForData = useMemo(() => {
    // Both Hub and 2d_array derive their columns rather than using the
    // designer-configured ones; the builder preview has no value to derive
    // from, so it falls back to placeholders.
    const sourceColumns = () => {
      if (isHub) return hub.hubColumns;
      if (is2dArray) return arraySource.arrayColumns;
      if (is2dArrayPreview) return exampleArrayColumns();
      return null;
    };
    const derivedColumns = sourceColumns();
    const properties = {
      ...element.properties,
      ...(derivedColumns ? { columns: derivedColumns } : {}),
      // Features the spreadsheet has no place for. They are overridden here
      // rather than cleared off the element, so switching back to the classic
      // table restores whatever the builder had configured.
      //   pagination — every row is virtualized, so paging only hides rows.
      //   search — the grid finds with Mod+F instead of a filter box.
      //   sort — always on: the grid sorts from the column header's menu, so
      //     the classic table's toggle does not gate it.
      //   transpose — one field per row has no (row, column) coordinates for
      //     selection, fill or the clipboard to work against.
      ...(wantsSpreadsheet
        ? { pagination: 0, search: false, sort: true, transpose: false }
        : {})
    };
    return { ...element, properties };
  }, [
    isHub,
    is2dArray,
    is2dArrayPreview,
    element,
    hub.hubColumns,
    arraySource.arrayColumns,
    wantsSpreadsheet
  ]);

  const {
    // search
    enableSearch,
    searchQuery,
    setSearchQuery,

    // sort
    enableSort,
    sortColumn,
    sortDirection,
    sortedColumnIndex,
    handleSort,
    setSort,
    handleTransposedSort,

    // pagination
    enablePagination,
    currentPage,
    setCurrentPage,
    sortedRowIndices,
    sortedBaseRowIndices,
    paginatedRowIndices,
    rowsPerPage,

    // editing
    enableEditing,
    enableAddDeleteRows,

    // data
    columns,
    actions,
    isTransposed,
    transposedRowIndices,
    totalRows,
    totalPages,
    hasData,
    hasSearchResults,
    activeFieldValues,
    baseColumns,
    baseFieldValues,
    baseNumRows
  } = useTableData({
    element: elementForData,
    editMode,
    // The classic preview keeps its two sample rows; a spreadsheet preview
    // fills the height it was given so the canvas shows a sheet, not a strip.
    exampleRows: wantsSpreadsheet
      ? sampleRowCount(element.styles?.height_unit, element.styles?.height)
      : undefined,
    dataVersion,
    externalFieldValues: isHub
      ? hub.hubFieldValues
      : is2dArray
      ? arraySource.arrayFieldValues
      : undefined
  });

  // The form hands over a new callback every render; the edit handlers must
  // not change identity with it.
  const onCellsChangeRef = useRef(onCellsChange);
  onCellsChangeRef.current = onCellsChange;
  const onCellsChangeStable = useCallback(
    (writes: CellWrite[]) => onCellsChangeRef.current?.(writes),
    []
  );

  const fieldMutations = useTableMutations({
    columns: baseColumns,
    rowDefaults: element.properties?.row_defaults,
    updateFieldValues,
    submitCustom,
    editMode,
    editModeFieldValues: activeFieldValues,
    enablePagination,
    setCurrentPage,
    setSearchQuery,
    searchQuery,
    onMutate,
    onCellsChange: reportsCellChanges ? onCellsChangeStable : undefined
  });

  // Hub writes go to the Data Hub, and 2d_array writes replace the whole array
  // in its hidden field, instead of writing one field per column.
  // Stable across renders, unlike the source objects themselves.
  const hasExternalSource = isHub || is2dArray;
  const activeSource = isHub ? hub : is2dArray ? arraySource : null;
  const {
    handleAddRow,
    handleInsertRow,
    handleDeleteRow,
    handleCellEdit,
    handleCellsEdit
  } = activeSource
    ? {
        handleAddRow: activeSource.handleAddRow,
        handleInsertRow: activeSource.handleInsertRow,
        handleDeleteRow: activeSource.handleDeleteRow,
        handleCellEdit: activeSource.handleCellEdit,
        handleCellsEdit: activeSource.handleCellsEdit
      }
    : fieldMutations;

  const sourceErrors = activeSource?.errors ?? EMPTY_ERRORS;

  /**
   * Adding a column only has a meaning for a data source that owns its own
   * schema — the columns of a field-backed table are designer-defined element
   * properties, and a Hub's are the Hub's own fields. The grid renders its add
   * affordance only when a source supplies this, so today it never appears.
   */
  const handleAddColumn: AddColumnHandler | undefined = undefined;

  const tableId = element?.id;

  const isSpreadsheet = wantsSpreadsheet;
  const hubLocked = isHub && (hub.loading || hub.rowsStale);
  // A flipped field-backed table edits like an upright one: each cell is still
  // one (field, row) pair. A flipped Hub or 2d_array table stays read-only, and
  // no flipped table adds or deletes rows, which would be adding or deleting
  // its columns.
  const canEdit =
    enableEditing && !hubLocked && !(isTransposed && (isHub || is2dArray));
  // Locking stale rows must not turn an editable table into a row action.
  const allowsRowClick =
    !isSpreadsheet &&
    !isTransposed &&
    (!enableEditing || (isHub && hub.loading));
  // A 2d_array table has no columns to add a row to until its header row
  // exists.
  const canAddRows =
    canEdit &&
    enableAddDeleteRows &&
    !isTransposed &&
    (!is2dArray || arraySource.canAddRow);
  // The spreadsheet has its own trailing "add row" strip and a row-header
  // context menu, so the toolbar button would be a second way to do the same
  // thing.
  const showAddRow = canAddRows && !isSpreadsheet;
  const canDeleteRows = canAddRows;
  const hasOverflowMenu = actions.length > 1;
  const showStandaloneDeleteColumn = canDeleteRows && !hasOverflowMenu;
  // Sending a Hub row back for review lives where delete does: in the
  // overflow menu, or in its own icon column when there is no menu. Only a
  // validated row with an entry qualifies, so the check is per row. Like
  // delete it waits out a load (a landing refetch would overwrite the flip)
  // and a flipped table, whose rows are fields rather than entries.
  const canUnverifyRows =
    isHub && hub.canUnverify && !isTransposed && !hubLocked;
  const canUnverifyRow = useCallback(
    (rowIndex: number) =>
      canUnverifyRows &&
      hub.rowVerified[rowIndex] === true &&
      hub.entryIds[rowIndex] != null,
    [canUnverifyRows, hub.rowVerified, hub.entryIds]
  );
  const showStandaloneUnverifyColumn = canUnverifyRows && !hasOverflowMenu;

  const [pendingAddRows, setPendingAddRows] = useState<Set<number>>(new Set());
  // Findings Robin has placed on this table (see `setFindings` below)
  const [assistantIssues, setAssistantIssues] = useState<TableIssue[]>([]);
  // The grid keeps an older copy of the edit handler, so it reads the current columns through a ref
  const issuesContextRef = useRef<ResolveIssuesContext | undefined>(undefined);
  const spreadsheetRef = useRef<SpreadsheetTableHandle>(null);
  const pendingAddRowsRef = useRef(pendingAddRows);
  pendingAddRowsRef.current = pendingAddRows;

  const wrappedHandleCellEdit = useCallback(
    (fieldKey: string, rowIndex: number, newValue: any) => {
      if (!pendingAddRowsRef.current.has(rowIndex)) {
        handleCellEdit(fieldKey, rowIndex, newValue);
        return;
      }
      setPendingAddRows((prev) => {
        const next = new Set(prev);
        next.delete(rowIndex);
        return next;
      });
      // The first edit commits the provisional row, default cells included.
      handleCellsEdit([{ fieldKey, rowIndex, value: newValue }], {
        submitAllColumns: true
      });
    },
    [handleCellEdit, handleCellsEdit]
  );

  const [deleteRowIndex, setDeleteRowIndex] = useState<number | null>(null);
  const [editingCell, setEditingCell] = useState<{
    rowIndex: number;
    colIndex: number;
  } | null>(null);
  const prevPageRef = useRef(currentPage);
  if (prevPageRef.current !== currentPage) {
    prevPageRef.current = currentPage;
    setDeleteRowIndex(null);
    // A coordinate from the previous page would point at an off-page row.
    setEditingCell(null);
  }

  const requestEdit = useCallback(
    (rowIndex: number, colIndex: number) =>
      setEditingCell({ rowIndex, colIndex }),
    []
  );
  const stopEdit = useCallback(() => setEditingCell(null), []);
  const navigateEdit = useCallback(
    (rowIndex: number, colIndex: number, backward: boolean) => {
      setEditingCell(
        getNextEditableCell(
          paginatedRowIndices,
          columns.length,
          { rowIndex, colIndex },
          backward,
          // A flipped table's first column holds the field names.
          isTransposed ? 1 : 0
        )
      );
    },
    [paginatedRowIndices, columns.length, isTransposed]
  );
  const handleCancelDelete = useCallback(() => setDeleteRowIndex(null), []);
  const deleteIconRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const actionCellRefs = useRef<Map<number, HTMLTableCellElement>>(new Map());

  // Inserting before existing rows or deleting a row changes row identities.
  // The spreadsheet's undo history is keyed by row index, so it is dropped
  // when this changes rather than replayed onto the wrong rows.
  const [rowIdentityVersion, setRowIdentityVersion] = useState(0);
  const bumpRowIdentity = useCallback(() => {
    setRowIdentityVersion((version) => version + 1);
    // A finding named by row position would now mark a different row
    setAssistantIssues((issues) =>
      issues.filter(({ target }) =>
        (target.kind === 'range'
          ? [target.from.row, target.to.row]
          : [target.row]
        ).every((row) => 'entryId' in row)
      )
    );
  }, []);
  // A Hub resync renumbers rows too: entries the grid has not seen (another
  // user's new rows) land at the top, and one deleted elsewhere closes its gap.
  // Bumped in the same render the rows move in, not in an effect after it, so
  // nothing keyed to the old indices shows against the new rows for a frame.
  const [seenRows, setSeenRows] = useState({
    entryIds: hub.entryIds,
    localIds: pendingEdits.rowIds
  });
  if (seenRows.entryIds !== hub.entryIds) {
    setSeenRows({ entryIds: hub.entryIds, localIds: pendingEdits.rowIds });
    // A dropped tail index can be reused by an append. Provisional rows
    // keep their local ID across creates but can shift on a failed delete.
    const relationRowsChanged =
      hub.relationsEnabled &&
      seenRows.entryIds.some(
        (id, index) =>
          index >= hub.entryIds.length ||
          (id === null &&
            seenRows.localIds[index] !== pendingEdits.rowIds[index])
      );
    if (relationRowsChanged || entryIdsShifted(seenRows.entryIds, hub.entryIds))
      bumpRowIdentity();
  }

  const wrappedHandleAddRow = useCallback(() => {
    setDeleteRowIndex(null);
    bumpRowIdentity();
    handleAddRow();
    // Only useTableMutations owns search/pagination, so the other sources
    // mirror the field-mode UX here to keep the new row visible.
    if (hasExternalSource) {
      if (searchQuery) setSearchQuery('');
      if (enablePagination) setCurrentPage(0);
    }
    setPendingAddRows((prev) => {
      const next = new Set<number>();
      next.add(0);
      prev.forEach((idx) => next.add(idx + 1));
      return next;
    });
  }, [
    handleAddRow,
    bumpRowIdentity,
    hasExternalSource,
    searchQuery,
    setSearchQuery,
    enablePagination,
    setCurrentPage
  ]);

  const wrappedHandleDeleteRow = useCallback(
    (rowIndex: number) => {
      bumpRowIdentity();
      handleDeleteRow(rowIndex);
      setDeleteRowIndex(null);
    },
    [bumpRowIdentity, handleDeleteRow]
  );

  const spreadsheetInsertRow = useCallback(
    (atIndex: number) => {
      setDeleteRowIndex(null);
      // Appending preserves every existing row index and its edit history.
      // Use the source count, which still includes pending deleted rows.
      if (atIndex < totalRows) bumpRowIdentity();
      handleInsertRow(atIndex);
      // The row lands in the source data straight away, so every buffered edit
      // at or below it now belongs to a different row index.
      if (buffersEdits) pendingEdits.shiftForInsert(atIndex);
      // Hub mutations don't own search/pagination; mirror the field-mode UX so
      // the new row is visible.
      if (isHub && searchQuery) setSearchQuery('');
      setPendingAddRows((prev) => {
        const next = new Set<number>();
        next.add(atIndex);
        prev.forEach((idx) => next.add(idx >= atIndex ? idx + 1 : idx));
        return next;
      });
    },
    [
      handleInsertRow,
      bumpRowIdentity,
      totalRows,
      isHub,
      searchQuery,
      setSearchQuery,
      buffersEdits,
      pendingEdits
    ]
  );

  /**
   * Removing a row is held back with the cell edits, so Discard puts it back
   * and one Save applies the whole set. Until then it is simply not rendered.
   */
  const spreadsheetDeleteRow = useCallback(
    (rowIndex: number) => {
      setDeleteRowIndex(null);
      if (!buffersEdits) {
        wrappedHandleDeleteRow(rowIndex);
        return;
      }
      // The row leaves the grid now, so index-keyed undo patches recorded
      // against it can no longer be replayed.
      bumpRowIdentity();
      pendingEdits.recordDelete(rowIndex);
    },
    [buffersEdits, pendingEdits, wrappedHandleDeleteRow, bumpRowIdentity]
  );

  const spreadsheetCellsEdit = useCallback(
    (writes: CellWrite[]) => {
      if (hubLocked) return;
      // A finding described the old values, so editing any cell it covers clears it
      const edited = new Set(
        writes.map(({ rowIndex, fieldKey }) => cellErrorKey(rowIndex, fieldKey))
      );
      setAssistantIssues((issues) =>
        issues.filter((issue) => {
          const context = issuesContextRef.current;
          if (!context) return true;
          const covered = Object.keys(
            resolveTableIssues([issue], context).cells
          );
          return !covered.some((cellKey) => edited.has(cellKey));
        })
      );
      // A pending "provisional" row stops being provisional as soon as any of
      // its cells is written, the same rule single-cell editing follows.
      if (buffersEdits) {
        // A held edit leaves the row provisional: nothing is written until
        // Save, and Discard has to be able to take the row away again.
        pendingEdits.record(writes, hub.relations.columns);
        return;
      }
      const touched = new Set(writes.map((write) => write.rowIndex));
      const commitsProvisional = [...touched].some((rowIndex) =>
        pendingAddRowsRef.current.has(rowIndex)
      );
      if (commitsProvisional) {
        setPendingAddRows((prev) => {
          const next = new Set(prev);
          touched.forEach((rowIndex) => next.delete(rowIndex));
          return next;
        });
      }
      handleCellsEdit(writes, { submitAllColumns: commitsProvisional });
    },
    [
      handleCellsEdit,
      buffersEdits,
      pendingEdits,
      hub.relations.columns,
      hubLocked
    ]
  );

  // Rows the user removed but has not saved are simply not rendered; the
  // source keeps them (and its row numbering) until the save applies them.
  const spreadsheetRowIndices = useMemo(
    () =>
      buffersEdits
        ? paginatedRowIndices.filter(
            (rowIndex: number) => !pendingEdits.isRowDeleted(rowIndex)
          )
        : paginatedRowIndices,
    [buffersEdits, paginatedRowIndices, pendingEdits]
  );

  // Buffered edits are layered over the stored values so the grid renders what
  // the user typed, not what the backend still holds.
  const spreadsheetFieldValues = useMemo(() => {
    if (!buffersEdits || !pendingEdits.writes.length) return activeFieldValues;
    const values = { ...activeFieldValues };
    // Each touched column's array is copied once, so several edits in one
    // column don't each rebuild it.
    const copied = new Set<string>();
    pendingEdits.writes.forEach(({ fieldKey, rowIndex, value }) => {
      if (!copied.has(fieldKey)) {
        const current = values[fieldKey];
        values[fieldKey] = Array.isArray(current) ? [...current] : [];
        copied.add(fieldKey);
      }
      values[fieldKey][rowIndex] = hub.relations.columns[fieldKey]
        ? cellDisplay(hub.relations.state(rowIndex, fieldKey).cell)
        : value;
    });
    return values;
  }, [activeFieldValues, buffersEdits, pendingEdits.writes, hub.relations]);

  /**
   * The column rules the spreadsheet validates against. A Hub owns its own
   * field schema; a field-backed table has only each column's form field type,
   * so it can check formats but not the field's own required/length settings —
   * those are enforced when the step is submitted.
   */
  const cellRules = useMemo(
    // The table's own columns, not the stand-ins a flipped table renders.
    () => (isHub ? hub.cellRules : fieldCellRules(baseColumns, servarByKey)),
    [isHub, hub.cellRules, baseColumns, servarByKey]
  );

  /**
   * Every failing cell: the ones this client can see, plus any the backend
   * rejected. A live client-side result wins, because a server error describes
   * a write the user may already have corrected.
   */
  const cellErrors = useMemo<CellErrors>(() => {
    if (!isSpreadsheet) return {};
    const validated = validateGrid({
      rowIndices: spreadsheetRowIndices,
      fieldKeys: columns.map((column: any) => column.field_key),
      getValue: (rowIndex, fieldKey) => {
        const value = spreadsheetFieldValues[fieldKey];
        const cell = Array.isArray(value) ? value[rowIndex] : value;
        return cell === undefined ? null : cell;
      },
      rules: cellRules,
      isRowStaged: isHub
        ? (rowIndex) => hub.rowVerified[rowIndex] === false
        : undefined,
      // A duplicate is blamed on the row the user changed or added, not on
      // whichever sits lower — new rows go in at the top. A hub row without
      // an entry yet is one this session added.
      isCellChanged: (rowIndex, fieldKey) =>
        pendingEdits.peek(rowIndex, fieldKey) !== undefined ||
        (isHub ? hub.entryIds[rowIndex] == null : pendingAddRows.has(rowIndex))
    });
    return isHub
      ? mergeCellErrors(
          hub.cellErrors,
          validated,
          cellRules,
          (rowIndex, fieldKey) =>
            (hub.relationsEnabled && pendingEdits.isRowDeleted(rowIndex)) ||
            hub.pendingReplacesError(rowIndex, fieldKey),
          hub.cellErrorConstraints,
          hub.relationsEnabled
        )
      : validated;
  }, [
    isSpreadsheet,
    isHub,
    hub.cellErrors,
    hub.cellErrorConstraints,
    hub.pendingReplacesError,
    hub.relationsEnabled,
    hub.rowVerified,
    hub.entryIds,
    pendingEdits,
    pendingAddRows,
    spreadsheetRowIndices,
    spreadsheetFieldValues,
    columns,
    cellRules
  ]);

  // The form's host names a hub column by its hub field key, the grid stores it under a synthetic key
  const publishedFieldKey = useCallback(
    (column: any): string =>
      (isHub && column.hub_field_key) || column.field_key || '',
    [isHub]
  );
  const storageKeyFor = useMemo(() => {
    const byPublishedKey = new Map<string, string>(
      baseColumns.map((column) => [publishedFieldKey(column), column.field_key])
    );
    return (fieldKey: string) => byPublishedKey.get(fieldKey);
  }, [baseColumns, publishedFieldKey]);
  const isColumnReadOnly = useCallback(
    (storageKey: string) =>
      (isHub && hub.readOnlyKeys.has(storageKey)) ||
      editorKindFor(cellRules[storageKey]) === 'readonly',
    [isHub, hub.readOnlyKeys, cellRules]
  );

  // The rows and columns a finding can land on, a hub row also by entry id
  const issuesContext = useMemo<ResolveIssuesContext>(() => {
    // The status column is the hub's to flag, so a hub field keyed like it wins
    const byPublishedKey = new Map<string, string>();
    baseColumns.forEach((column: any) => {
      if (column.hub_field_id === STATUS_HUB_FIELD_ID) return;
      const key = publishedFieldKey(column);
      if (!byPublishedKey.has(key)) byPublishedKey.set(key, column.field_key);
    });
    return {
      rowIndices: spreadsheetRowIndices,
      fieldKeys: columns.map((column: any) => column.field_key),
      resolveField: (fieldKey) => byPublishedKey.get(fieldKey),
      resolveRow: (ref) => {
        if ('rowIndex' in ref) return ref.rowIndex;
        if (!isHub) return undefined;
        const rowIndex = hub.entryIds.indexOf(ref.entryId);
        return rowIndex === -1 ? undefined : rowIndex;
      }
    };
  }, [
    baseColumns,
    publishedFieldKey,
    columns,
    spreadsheetRowIndices,
    isHub,
    hub.entryIds
  ]);
  issuesContextRef.current = issuesContext;

  // Resolved against the rendered rows and columns, so a hidden column or deleted row shows no finding
  const resolvedFindings = useMemo(
    () =>
      isSpreadsheet
        ? resolveTableIssues(assistantIssues, issuesContext)
        : { cells: {}, unresolved: [] },
    [isSpreadsheet, assistantIssues, issuesContext]
  );
  const assistantMessages = resolvedFindings.cells;

  /**
   * Every cell with something wrong, each with its severity and whether it
   * holds the save back. A hub rule broken on a verified row blocks, because
   * the backend would reject the write anyway; on an unverified row it is
   * still an error but saves — correcting staged data is the point of editing
   * it. Assistant findings are warnings throughout. See `spreadsheet/issues`.
   */
  const cellIssues = useMemo<CellIssues>(
    () =>
      buildCellIssues({
        ruleErrors: cellErrors,
        rolledBackCells: hub.rolledBackCells,
        assistantMessages,
        isRowVerified: (rowIndex) =>
          !isHub || hub.rowVerified[rowIndex] !== false
      }),
    [cellErrors, hub.rolledBackCells, assistantMessages, isHub, hub.rowVerified]
  );

  /**
   * Feathery-controlled cell shading: what is wrong with a cell. An unsaved
   * edit itself is not tinted: the bar's count says what is pending, and a
   * tint per cell read as a third kind of problem.
   */
  const getCellShading = useMemo<GetCellShading | undefined>(() => {
    if (!Object.keys(cellIssues).length) return undefined;
    return ({ rowIndex, fieldKey }) => {
      const issue = cellIssues[cellErrorKey(rowIndex, fieldKey)];
      if (!issue) return null;
      // Background only: an outline here competes with the selection border,
      // which is the one ring in the grid that means "you are here".
      return {
        backgroundColor:
          issue.severity === 'error'
            ? validationColors.errorSurface
            : validationColors.warningSurface,
        message: issue.message,
        severity: issue.severity
      };
    };
  }, [cellIssues]);

  const savingEdits = isHub && hub.saving;
  const isSaveBlocked = useMemo(
    () => hub.defaultErrors.size > 0 || countIssues(cellIssues).blocking > 0,
    [cellIssues, hub.defaultErrors]
  );

  /**
   * Applies the buffer: the cell edits as one batch per row/column, then the
   * row deletions from the bottom up so each index is still valid when it is
   * applied.
   */
  const handleSaveEdits = useCallback(() => {
    if (isSaveBlocked) return;
    const { writes, deletedRows } = pendingEdits;
    if (!writes.length && !deletedRows.length) return;
    if (is2dArray) {
      // The whole array is one value, so edits and deletions go up together
      // as a single write.
      arraySource.handleSaveEdits(writes, deletedRows);
      pendingEdits.clear();
      if (deletedRows.length) bumpRowIdentity();
      setPendingAddRows(new Set());
      return;
    }
    // With rows added since the last save, the edits go up with every column
    // in full so those rows' default and blank cells are saved too. A row
    // deletion already submits every column.
    if (writes.length)
      handleCellsEdit(writes, {
        submitAllColumns: pendingAddRowsRef.current.size > 0,
        // With rows being deleted too, the change is reported below, by the
        // rows the edits end up on.
        notify: !deletedRows.length
      });
    pendingEdits.clear();
    if (deletedRows.length) {
      bumpRowIdentity();
      deletedRows.forEach((rowIndex) => handleDeleteRow(rowIndex));
      const kept = writesAfterRowDeletes(writes, deletedRows);
      if (kept.length && reportsCellChanges && !editMode)
        onCellsChangeStable(kept);
    }
    // Nothing is provisional any more (a Hub row still without an entry is
    // tracked by the Hub source itself).
    setPendingAddRows(new Set());
  }, [
    pendingEdits,
    handleCellsEdit,
    handleDeleteRow,
    bumpRowIdentity,
    onCellsChangeStable,
    isHub,
    reportsCellChanges,
    editMode,
    isSaveBlocked,
    is2dArray,
    arraySource.handleSaveEdits
  ]);

  const revision = useMemo(() => uuidv4(), [pendingEdits, pendingAddRows]);
  const getPendingEdits = useCallback(
    (): TablePendingEdits | null =>
      buffersEdits
        ? {
            revision,
            ...(hub.hubLabel && { tableLabel: hub.hubLabel }),
            edits: pendingEdits.writes.length,
            deletions: pendingEdits.deletedRows.length,
            newRows: pendingAddRows.size,
            blocked: isSaveBlocked
          }
        : null,
    [
      buffersEdits,
      hub.hubLabel,
      pendingEdits.writes,
      pendingEdits.deletedRows,
      pendingAddRows,
      revision,
      isSaveBlocked
    ]
  );
  const { getHubScope } = hub;
  // Runs the save the person's button runs on what this render's buffer
  // holds, and answers once the Hub has answered every write it queued
  const saveBufferedEdits = useCallback(
    async (expectedRevision: string): Promise<TableSaveOutcome> => {
      const saved = pendingEdits.count;
      if (!saved) return NOTHING_TO_SAVE;
      if (expectedRevision !== revision)
        return {
          ok: false,
          reason: 'stale_revision',
          message: 'The pending edits changed. Review and confirm them again.'
        };
      if (isSaveBlocked) {
        return {
          ok: false,
          reason: 'blocked',
          message:
            hub.defaultErrors.values().next().value ??
            'Errors on validated rows must be fixed before saving.'
        };
      }
      if (!isHub) {
        handleSaveEdits();
        return { ok: true, saved, created: [], rowErrors: [] };
      }

      const before = hub.saveSnapshot();
      handleSaveEdits();
      await hub.settled();
      const after = hub.saveSnapshot();

      const entryBefore = new Map(
        before.rows.map((row) => [row.localId, row.entryId])
      );
      // The first error the Hub answered each row with since the save began
      const errorByLocalId = new Map<string, string>();
      after.writeErrors
        .slice(before.writeErrors.length)
        .forEach(({ localId, message }) => {
          if (!errorByLocalId.has(localId))
            errorByLocalId.set(localId, message);
        });
      return {
        ok: true,
        saved,
        // A row with no entry before the save and one after it is new
        created: after.rows.flatMap((row, rowIndex) =>
          row.entryId && entryBefore.get(row.localId) === null
            ? [{ rowIndex, entryId: row.entryId }]
            : []
        ),
        // A deletion without a definitive response has no remaining row.
        // Report its original index so that the host never infers success.
        rowErrors: before.rows.flatMap((row, originalIndex) => {
          const message = errorByLocalId.get(row.localId);
          if (message === undefined) return [];
          const currentIndex = after.rows.findIndex(
            ({ localId }) => localId === row.localId
          );
          return [
            {
              rowIndex: currentIndex === -1 ? originalIndex : currentIndex,
              message
            }
          ];
        })
      };
    },
    [
      pendingEdits.count,
      revision,
      isSaveBlocked,
      isHub,
      handleSaveEdits,
      hub.saveSnapshot,
      hub.defaultErrors,
      hub.settled
    ]
  );
  const saveBufferedEditsRef = useRef(saveBufferedEdits);
  saveBufferedEditsRef.current = saveBufferedEdits;
  const nextCommit = useNextCommit();
  // The host's save takes its turn as the bar's Save does, which is disabled
  // while a write is out. It waits for the writes already queued, so what they
  // created or were refused is not reported as its own. It then waits for the
  // render that follows, since the buffer, the errors those writes left and an
  // edit the host made just before this call reach the save only through one.
  // Host saves also run one at a time. Two whose waits overlapped would be
  // released by the same render and both save its buffer, the second against
  // rows the first had already moved.
  const lastHostSave = useRef<Promise<unknown>>(Promise.resolve());
  const saveEdits = useCallback(
    async (expectedRevision: string): Promise<TableSaveOutcome> => {
      if (!buffersEdits) {
        return {
          ok: false,
          reason: 'not_buffered',
          message: 'This table saves each edit as it is made.'
        };
      }
      const save = lastHostSave.current.then(async () => {
        await hub.settled();
        const isStillMounted = await nextCommit();
        // The buffer went with the table
        if (!isStillMounted) return NOTHING_TO_SAVE;
        return saveBufferedEditsRef.current(expectedRevision);
      });
      // A save that throws must not hold back the ones behind it
      lastHostSave.current = save.catch(() => undefined);
      return save;
    },
    [buffersEdits, hub.settled, nextCommit]
  );

  // Discarding also drops the undo history: its entries describe edits that
  // no longer exist, and undoing one would re-record the pre-edit value as a
  // fresh "unsaved change" over a cell that already shows it.
  const handleDiscardEdits = useCallback(() => {
    pendingEdits.discard();
    // Rows inserted since the last save were never written, so they go too —
    // otherwise Discard would leave an empty row (and, for a Hub, one that
    // blocks every background refetch) that nothing else can clean up.
    if (isHub) hub.discardNewRows();
    // The rows live in one array value, not in one field per column.
    else if (is2dArray)
      arraySource.handleRemoveRowsLocal([...pendingAddRowsRef.current]);
    else {
      [...pendingAddRowsRef.current]
        .sort((a, b) => b - a)
        .forEach((rowIndex) => fieldMutations.handleRemoveRowLocal(rowIndex));
    }
    setPendingAddRows(new Set());
    bumpRowIdentity();
  }, [
    pendingEdits,
    bumpRowIdentity,
    isHub,
    hub.discardNewRows,
    is2dArray,
    arraySource.handleRemoveRowsLocal,
    fieldMutations.handleRemoveRowLocal
  ]);

  /**
   * Buffered edits live only in this component, so anything that leaves the
   * step or the page loses them. The form-wide registry owns the prompting:
   * it guards Next/Back and browser history as well as a full page exit, and
   * keeps two dirty elements from queueing two dialogs.
   */
  const unsavedWorkId = `table:${tableId}`;
  useEffect(() => {
    setUnsavedWork(
      formId,
      unsavedWorkId,
      hasPendingEdits ? UNSAVED_TABLE_MESSAGE : null
    );
  }, [formId, unsavedWorkId, hasPendingEdits]);
  // A table unmounted mid-edit (a hidden step, a removed repeat) is no longer
  // holding anything the user can save, so it must stop blocking navigation.
  useEffect(
    () => () => clearUnsavedWork(formId, unsavedWorkId),
    [formId, unsavedWorkId]
  );

  // A transposed table shows records as columns, the host still reads them as rows
  const cellValue = useCallback(
    (rowIndex: number, storageKey: string) => {
      const value = (isTransposed ? baseFieldValues : spreadsheetFieldValues)[
        storageKey
      ];
      return Array.isArray(value) ? value[rowIndex] ?? null : value ?? null;
    },
    [isTransposed, baseFieldValues, spreadsheetFieldValues]
  );
  const isRowDeleted = useCallback(
    (rowIndex: number) => buffersEdits && pendingEdits.isRowDeleted(rowIndex),
    [buffersEdits, pendingEdits]
  );
  const getRow = useCallback(
    (rowIndex: number) =>
      rowIndex < 0 || rowIndex >= baseNumRows || isRowDeleted(rowIndex)
        ? null
        : Object.fromEntries(
            baseColumns.map((column) => [
              publishedFieldKey(column),
              cellValue(rowIndex, column.field_key)
            ])
          ),
    [baseColumns, baseNumRows, isRowDeleted, publishedFieldKey, cellValue]
  );
  const getRows = useCallback(
    ({
      offset,
      limit,
      search
    }: {
      offset: number;
      limit: number;
      search?: string;
    }) => {
      const needle = search?.toLowerCase();
      const shown: TableRowRead[] = [];
      const links =
        isHub && isSpreadsheet
          ? baseColumns.filter((col) => hub.relations.columns[col.field_key])
          : [];
      const shownOrder = isTransposed ? sortedBaseRowIndices : sortedRowIndices;
      for (const rowIndex of shownOrder) {
        const values = getRow(rowIndex);
        if (!values) continue;
        if (
          needle &&
          !Object.values(values).some((value) =>
            (stringifyWithNull(value) ?? '').toLowerCase().includes(needle)
          )
        )
          continue;
        const hasPendingEdit =
          buffersEdits &&
          pendingEdits.writes.some((write) => write.rowIndex === rowIndex);
        shown.push({
          rowIndex,
          ...(isHub ? { entryId: hub.entryIds[rowIndex] ?? null } : {}),
          values,
          ...(links.length &&
          shown.length >= offset &&
          shown.length < offset + limit
            ? {
                relations: Object.fromEntries(
                  links.map((column) => {
                    const { items, count } = hub.relations.state(
                      rowIndex,
                      column.field_key
                    ).cell;
                    return [
                      publishedFieldKey(column),
                      {
                        items: items.map(({ id, label }) => ({ id, label })),
                        count
                      }
                    ];
                  })
                )
              }
            : {}),
          ...(hasPendingEdit ? { pending: true } : {})
        });
      }
      return {
        rowCount: shown.length,
        rows: shown.slice(offset, offset + limit)
      };
    },
    [
      isTransposed,
      sortedBaseRowIndices,
      sortedRowIndices,
      getRow,
      baseColumns,
      publishedFieldKey,
      hub.relations,
      isHub,
      hub.entryIds,
      isSpreadsheet,
      buffersEdits,
      pendingEdits.writes
    ]
  );

  const getLiveState = useCallback((): TableLiveState => {
    const grid = spreadsheetRef.current;
    const selected = grid?.getSelection();
    const selectedColumn =
      selected &&
      baseColumns.find((column) => column.field_key === selected.fieldKey);
    const selectedEntryId = selected && hub.entryIds[selected.rowIndex];
    const selectionError =
      selected &&
      cellErrors[cellErrorKey(selected.rowIndex, selected.fieldKey)];
    const ruleErrorTotal =
      Object.keys(cellErrors).length + hub.defaultErrors.size;
    const shownFindings =
      assistantIssues.length - resolvedFindings.unresolved.length;
    return {
      ...(isHub && hub.hubId ? { hubId: hub.hubId } : {}),
      columns: baseColumns.map((column) => ({
        name: column.name,
        fieldKey: publishedFieldKey(column),
        ...(isHub && isSpreadsheet && hub.relations.columns[column.field_key]
          ? {
              relation: {
                many: hub.relations.columns[column.field_key].many,
                hubId:
                  hub.relations.columns[column.field_key].targetHubId ??
                  undefined
              },
              readOnly: !hub.relations.editable(null, column.field_key)
            }
          : isColumnReadOnly(column.field_key)
          ? { readOnly: true }
          : {})
      })),
      rowCount: baseNumRows,
      // Host and assistant writes go through the grid's (row, column) paths,
      // which a flipped table does not have.
      canEditCells: canEdit && !isTransposed,
      canAddRows,
      canDeleteRows,
      showsActions: !isSpreadsheet && actions.length > 0,
      allowsRowClick,
      buffersEdits,
      ...(isHub ? { entryIds: hub.entryIds } : {}),
      ...(buffersEdits
        ? {
            pending: {
              edits: pendingEdits.writes.length,
              deletions: pendingEdits.deletedRows.length
            }
          }
        : {}),
      showsGrid: grid !== null,
      ...(selected && selectedColumn
        ? {
            selection: {
              rowIndex: selected.rowIndex,
              ...(selectedEntryId ? { entryId: selectedEntryId } : {}),
              fieldKey: publishedFieldKey(selectedColumn),
              columnName: selectedColumn.name,
              value: cellValue(selected.rowIndex, selected.fieldKey),
              ...(selectionError ? { error: selectionError } : {}),
              row: getRow(selected.rowIndex) ?? {},
              ...(selected.extended ? { extended: true } : {})
            }
          }
        : {}),
      ...(grid
        ? { viewport: { visibleRowIndexes: grid.getVisibleRowIndexes() } }
        : {}),
      ...(ruleErrorTotal > 0 ? { ruleErrors: { total: ruleErrorTotal } } : {}),
      ...(shownFindings > 0 ? { findings: shownFindings } : {})
    };
  }, [
    isHub,
    hub.hubId,
    hub.relations,
    hub.entryIds,
    baseColumns,
    publishedFieldKey,
    isColumnReadOnly,
    baseNumRows,
    canEdit,
    canAddRows,
    canDeleteRows,
    isSpreadsheet,
    actions.length,
    allowsRowClick,
    buffersEdits,
    pendingEdits.writes,
    pendingEdits.deletedRows,
    cellErrors,
    hub.defaultErrors,
    cellValue,
    getRow,
    assistantIssues,
    resolvedFindings
  ]);

  // A host write takes the same column, read-only and typing rules as the person's own
  const editCells = useCallback(
    (writes: TableCellWrite[]): TableCellOutcome[] => {
      const links = new Map<
        string,
        { rowIndex: number; fieldKey: string; value: RelationEdit }
      >();
      const accepted: CellWrite[] = [];
      const outcomes = writes.map((write): TableCellOutcome => {
        const { rowIndex, fieldKey } = write;
        if (isRowDeleted(rowIndex)) {
          return {
            ok: false,
            reason: 'row_deleted',
            message: `Row ${rowIndex} was removed and is waiting on the table's save.`
          };
        }
        const storageKey = storageKeyFor(fieldKey);
        if (!storageKey) {
          return {
            ok: false,
            reason: 'unknown_column',
            message: `This table has no column with fieldKey '${fieldKey}'.`
          };
        }
        const meta = hub.relations.columns[storageKey];
        if (
          isColumnReadOnly(storageKey) ||
          (meta && !hub.relations.editable(rowIndex, storageKey))
        ) {
          return {
            ok: false,
            reason: 'read_only',
            message: `Column '${fieldKey}' cannot be edited.`
          };
        }
        const isLink = 'relation' in write;
        const isScalar = 'value' in write;
        if (
          Boolean(meta) !== isLink ||
          isLink === isScalar ||
          ('value' in write &&
            write.value !== null &&
            !['string', 'number', 'boolean'].includes(typeof write.value))
        ) {
          return {
            ok: false,
            reason: 'invalid_value',
            message: meta
              ? 'Provide a relationship change.'
              : 'Provide a scalar cell value.'
          };
        }
        if ('relation' in write) {
          const key = cellErrorKey(rowIndex, storageKey);
          const state = hub.relations.state(rowIndex, storageKey);
          const pending = links.get(key)?.value ?? state.pending;
          const value = changeRelation(meta, state, pending, write.relation);
          if (typeof value === 'string')
            return { ok: false, reason: 'invalid_value', message: value };
          // Picker membership tells us which links exist, never which records
          // the host may add. Check every new id, even on a complete cell.
          for (const item of value.added) {
            if (pending.added.some(({ id }) => id === item.id)) continue;
            const target = meta.targetHubId;
            if (
              !target ||
              (!isShownRecord(formId, target, item.id) &&
                !isHeldByField(formId, item.id))
            ) {
              return {
                ok: false,
                reason: 'not_shown',
                message: `Record '${item.id}' is not shown on this form. Open the table that lists it first.`
              };
            }
            item.label = shownLabel(formId, target, item.id) ?? item.label;
          }
          links.set(key, { rowIndex, fieldKey: storageKey, value });
          return {
            ok: true,
            value: cellDisplay(editedCell(state.base, value))
          };
        }
        const { value } = write;
        const parsed = parseCellInput(
          value == null ? '' : String(value),
          cellRules[storageKey],
          cellValue(rowIndex, storageKey)
        );
        accepted.push({ fieldKey: storageKey, rowIndex, value: parsed });
        noteHostWrittenValues(formId, [parsed]);
        return { ok: true, value: parsed };
      });
      accepted.push(...links.values());
      if (accepted.length) spreadsheetCellsEdit(accepted);
      return outcomes;
    },
    [
      isRowDeleted,
      hub.relations,
      storageKeyFor,
      isColumnReadOnly,
      formId,
      cellRules,
      cellValue,
      spreadsheetCellsEdit
    ]
  );
  // The row lands where the person's own add-row control puts one
  const addRow = useCallback(() => {
    if (isSpreadsheet) {
      spreadsheetInsertRow(baseNumRows);
      return baseNumRows;
    }
    wrappedHandleAddRow();
    return 0;
  }, [isSpreadsheet, spreadsheetInsertRow, baseNumRows, wrappedHandleAddRow]);
  // The same payload a click on the row's action button sends
  const runAction = useCallback(
    async (rowIndex: number, actionLabel?: string) => {
      const rowData: Record<string, any> = {};
      baseColumns.forEach((column) => {
        const fieldValue = baseFieldValues[column.field_key];
        rowData[column.name] = Array.isArray(fieldValue)
          ? fieldValue[rowIndex]
          : fieldValue;
      });
      await onClick(
        actionLabel
          ? { action: actionLabel, rowIndex, rowData }
          : { rowIndex, rowData }
      );
    },
    [baseColumns, baseFieldValues, onClick]
  );

  // Only the findings that landed are kept, a saved hub row's by entry id so it follows the row
  const setFindings = useCallback(
    (findings: TableFinding[]): TableFindingOutcome[] => {
      const issueFor = (
        row: TableRowRef,
        fieldKey: string | undefined,
        message: string
      ): TableIssue => ({
        message,
        target:
          fieldKey === undefined
            ? { kind: 'row', row }
            : { kind: 'cell', row, field: fieldKey }
      });
      const { unresolved } = resolveTableIssues(
        findings.map(({ rowIndex, fieldKey, message }) =>
          issueFor({ rowIndex }, fieldKey, message)
        ),
        issuesContext
      );
      const rejected = new Set(unresolved.map(({ index }) => index));
      setAssistantIssues(
        findings.flatMap(({ rowIndex, fieldKey, message }, index) => {
          if (rejected.has(index)) return [];
          const entryId = hub.entryIds[rowIndex];
          return [
            issueFor(entryId ? { entryId } : { rowIndex }, fieldKey, message)
          ];
        })
      );
      return unresolved.map(({ index, reason }) =>
        reason === 'unknown_field'
          ? {
              index,
              reason: 'unknown_column',
              message: `This table has no column with fieldKey '${findings[index].fieldKey}'.`
            }
          : {
              index,
              reason: 'row_hidden',
              message: rowHiddenMessage(findings[index].rowIndex)
            }
      );
    },
    [issuesContext, hub.entryIds]
  );
  const focusCell = useCallback(
    (rowIndex: number, fieldKey?: string): TableFocusOutcome => {
      const storageKey =
        fieldKey === undefined ? undefined : storageKeyFor(fieldKey);
      if (fieldKey !== undefined && !storageKey) {
        return {
          ok: false,
          reason: 'unknown_column',
          message: `This table has no column with fieldKey '${fieldKey}'.`
        };
      }
      if (!spreadsheetRef.current?.focusCell(rowIndex, storageKey)) {
        return {
          ok: false,
          reason: 'row_hidden',
          message: rowHiddenMessage(rowIndex)
        };
      }
      return { ok: true };
    },
    [storageKeyFor]
  );
  const getIssues = useCallback(
    (rowIndex?: number): TableCellIssue[] => {
      const columnsByKey = new Map<string, any>(
        baseColumns.map((column) => [column.field_key, column])
      );
      // A row-level finding answers once, even where a rule error took one of its cells
      const rowLevel = new Set<string>();
      assistantIssues.forEach(({ target, message }) => {
        if (target.kind !== 'row') return;
        rowLevel.add(`${issuesContext.resolveRow(target.row)}:${message}`);
      });
      const answered = new Set<string>();
      const issues: TableCellIssue[] = [];
      hub.defaultErrors.forEach((message, index) => {
        if (rowIndex === undefined || rowIndex === index)
          issues.push({
            rowIndex: index,
            message,
            severity: 'error',
            source: 'rule'
          });
      });
      Object.entries(cellIssues).forEach(([key, issue]) => {
        const cell = parseCellErrorKey(key);
        if (rowIndex !== undefined && cell.rowIndex !== rowIndex) return;
        const entryId = isHub ? hub.entryIds[cell.rowIndex] : undefined;
        const read: TableCellIssue = {
          rowIndex: cell.rowIndex,
          ...(entryId ? { entryId } : {}),
          message: issue.message,
          severity: issue.severity,
          source: issue.source === 'assistant' ? 'assistant' : 'rule'
        };
        const rowKey = `${cell.rowIndex}:${issue.message}`;
        if (issue.source === 'assistant' && rowLevel.has(rowKey)) {
          if (!answered.has(rowKey)) {
            answered.add(rowKey);
            issues.push(read);
          }
          return;
        }
        const column = columnsByKey.get(cell.fieldKey);
        issues.push({
          ...read,
          fieldKey: column ? publishedFieldKey(column) : cell.fieldKey,
          columnName: column?.name ?? cell.fieldKey
        });
      });
      return issues;
    },
    [
      baseColumns,
      assistantIssues,
      issuesContext,
      cellIssues,
      isHub,
      hub.entryIds,
      hub.defaultErrors,
      publishedFieldKey
    ]
  );

  // Lets the form's host act on this table through the handlers the person's own edits use
  useEffect(() => {
    const state = editMode ? undefined : internalState[formId];
    if (!state || !tableId) return;
    const tables = (state.tables ??= new Map<string, TableHandlers>());
    const handlers: TableHandlers = {
      getLiveState,
      getRow,
      getRows,
      editCells,
      addRow,
      deleteRow: spreadsheetDeleteRow,
      runAction,
      setFindings,
      focusCell,
      getIssues,
      getPendingEdits,
      getHubScope,
      saveEdits
    };
    tables.set(tableId, handlers);
    return () => {
      if (tables.get(tableId) === handlers) tables.delete(tableId);
    };
  }, [
    editMode,
    formId,
    tableId,
    getLiveState,
    getRow,
    getRows,
    editCells,
    addRow,
    spreadsheetDeleteRow,
    runAction,
    setFindings,
    focusCell,
    getIssues,
    getPendingEdits,
    getHubScope,
    saveEdits
  ]);

  const showEmptyState =
    (!hasData || !hasSearchResults) &&
    !(isSpreadsheet && canAddRows && columns.length > 0);
  const showToolbar = enableSearch || showAddRow;

  // Column sizing: 'equal' uses a fixed table layout so data columns share the
  // width evenly. Resolved through the responsive style path so desktop
  // (`styles`) and mobile (`mobile_styles`) can differ via a media query; never
  // applied to transposed tables. The colgroup keeps the action/delete columns
  // at fixed widths while data columns stay unsized, so only the data columns
  // split. The colgroup renders whenever either viewport is equal, since DOM
  // structure can't be media-queried; its widths are, so that the viewport
  // still on auto keeps sizing those columns to their content.
  //
  // `isTransposed` tracks the row count, so it flips as data loads. The apply
  // stays unconditional to overwrite the memoized target — guarding it would
  // strand a stale `fixed` on a table that has since become transposed.
  styles.apply('table', 'column_sizing', (columnSizing: any) => ({
    tableLayout: !isTransposed && columnSizing === 'equal' ? 'fixed' : 'auto'
  }));
  const desktopSizing = element.styles?.column_sizing;
  const mobileSizing = element.mobile_styles?.column_sizing;
  const desktopEqual = desktopSizing === 'equal';
  // An absent mobile override inherits desktop, matching `apply`.
  const mobileEqual = (mobileSizing ?? desktopSizing) === 'equal';
  const useFixedColumns = !isTransposed && (desktopEqual || mobileEqual);
  // Pin the action/delete columns only in the viewport that is actually fixed;
  // `auto` elsewhere so an auto-layout viewport still sizes them to content.
  const utilityColStyle = (width: string) => ({
    width: desktopEqual ? width : 'auto',
    ...(styles.handleMobile &&
      mobileSizing !== undefined && {
        [styles.mobileBreakpointKey]: {
          width: mobileEqual ? width : 'auto'
        }
      })
  });

  return (
    <div
      className={TABLE_CLASS.container}
      {...nameProps('table')}
      css={{
        ...containerStyle,
        ...tableContainment(element.styles?.width_unit),
        // The grid scrolls inside the container rather than the container
        // scrolling, so the sticky header and row gutter have a viewport to
        // stick to.
        ...(isSpreadsheet
          ? {
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              overflow: 'hidden'
            }
          : {}),
        ...styles.getTarget('container')
      }}
      onKeyDown={preventEnterSubmit}
    >
      {showToolbar && (
        <div className={TABLE_CLASS.toolbar} css={toolbarStyle}>
          {enableSearch ? (
            <Search searchQuery={searchQuery} onSearchChange={setSearchQuery} />
          ) : (
            <div />
          )}
          {showAddRow && (
            <button
              type='button'
              className={TABLE_CLASS.addRowButton}
              css={addRowButtonStyle}
              onClick={wrappedHandleAddRow}
            >
              + Add Row
            </button>
          )}
        </div>
      )}
      {sourceErrors.length > 0 && (
        <div role='alert' className={TABLE_CLASS.error} css={errorBannerStyle}>
          <ul>
            {sourceErrors.map((error: string, index: number) => (
              <li key={`${error}-${index}`}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      {showEmptyState ? (
        <EmptyState hasSearchQuery={searchQuery.trim().length > 0} />
      ) : isSpreadsheet ? (
        <SpreadsheetTable
          ref={spreadsheetRef}
          columns={columns}
          rowIndices={spreadsheetRowIndices}
          fieldValues={spreadsheetFieldValues}
          canEdit={canEdit}
          heightUnit={element.styles?.height_unit}
          onCellsEdit={spreadsheetCellsEdit}
          onAddColumn={handleAddColumn}
          onInsertRow={canAddRows ? spreadsheetInsertRow : undefined}
          onDeleteRow={canDeleteRows ? spreadsheetDeleteRow : undefined}
          onUnverifyRows={canUnverifyRows ? hub.handleUnverifyRows : undefined}
          canUnverifyRow={canUnverifyRow}
          getCellShading={getCellShading}
          cellRules={cellRules}
          rowIdentityVersion={rowIdentityVersion}
          localRowIds={hub.relationsEnabled ? pendingEdits.rowIds : undefined}
          pending={
            buffersEdits
              ? {
                  count: pendingEdits.count,
                  saving: savingEdits,
                  defaultErrors: hub.defaultErrors,
                  onSave: handleSaveEdits,
                  onDiscard: handleDiscardEdits
                }
              : undefined
          }
          cellIssues={cellIssues}
          relations={isHub ? hub.relations : undefined}
          readOnlyFieldKeys={isHub ? hub.readOnlyKeys : undefined}
          sort={{
            column: sortColumn,
            direction: sortDirection,
            onSort: setSort
          }}
        />
      ) : (
        <div css={{ overflowX: 'auto' }}>
          <table
            className={TABLE_CLASS.table}
            css={{
              ...(tableStyle as any),
              ...styles.getTarget('table')
            }}
          >
            {useFixedColumns && (
              <colgroup>
                {columns.map((col: any) => (
                  <col key={col.field_key} />
                ))}
                {actions.length > 0 && <col css={utilityColStyle('80px')} />}
                {showStandaloneUnverifyColumn && (
                  <col css={utilityColStyle('40px')} />
                )}
                {showStandaloneDeleteColumn && (
                  <col css={utilityColStyle('40px')} />
                )}
              </colgroup>
            )}
            {!isTransposed && (
              <thead className={TABLE_CLASS.header} css={theadStyle}>
                <tr>
                  <SortHeader
                    columns={columns}
                    enableSort={enableSort}
                    sortColumn={sortColumn}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                    styles={styles}
                  />
                  {actions.length > 0 && (
                    <th
                      scope='col'
                      className={TABLE_CLASS.headerCell}
                      css={{
                        ...thStyle,
                        paddingLeft: 0,
                        ...styles.getTarget('th')
                      }}
                    >
                      {/* Empty header for actions column */}
                    </th>
                  )}
                  {showStandaloneUnverifyColumn && (
                    <th
                      scope='col'
                      className={TABLE_CLASS.headerCell}
                      css={{
                        ...thStyle,
                        ...deleteColumnStyle,
                        ...styles.getTarget('th')
                      }}
                    />
                  )}
                  {showStandaloneDeleteColumn && (
                    <th
                      scope='col'
                      className={TABLE_CLASS.headerCell}
                      css={{
                        ...thStyle,
                        ...deleteColumnStyle,
                        ...styles.getTarget('th')
                      }}
                    />
                  )}
                </tr>
              </thead>
            )}
            <tbody className={TABLE_CLASS.body} css={styles.getTarget('tbody')}>
              {paginatedRowIndices.map((rowIndex) => {
                const rowData: Record<string, any> = {};
                if (!isTransposed) {
                  columns.forEach((col) => {
                    const fValue = activeFieldValues[col.field_key];
                    const cValue = Array.isArray(fValue)
                      ? fValue[rowIndex]
                      : fValue;
                    rowData[col.name] = cValue;
                  });
                }

                const handleRowClick = () => {
                  if (allowsRowClick) {
                    onClick({
                      rowIndex,
                      rowData
                    });
                  }
                };

                return (
                  <tr
                    key={rowIndex}
                    className={TABLE_CLASS.row}
                    css={{ ...rowStyle, ...styles.getTarget('tr') }}
                    onClick={handleRowClick}
                  >
                    {columns.map((column, colIndex) => {
                      const fieldValue = activeFieldValues[column.field_key];
                      const cellValue = Array.isArray(fieldValue)
                        ? fieldValue[rowIndex]
                        : fieldValue;

                      const isFirstColInTranspose =
                        isTransposed && colIndex === 0;
                      const isSortable = isFirstColInTranspose && enableSort;
                      const isSorted = sortedColumnIndex === rowIndex;

                      const isFirstColumn = colIndex === 0;
                      const isSecondColumn = colIndex === 1;

                      const originalRowIndex =
                        isTransposed && !isFirstColInTranspose
                          ? (column as any).originalRowIndex
                          : undefined;

                      const cellCss = isFirstColInTranspose
                        ? {
                            ...thStyle,
                            backgroundColor: '#f9fafb',
                            borderRight: '1px solid #e5e7eb',
                            width: '1px',
                            whiteSpace: 'nowrap',
                            ...styles.getTarget('th'),
                            ...(isSortable ? { cursor: 'pointer' } : {})
                          }
                        : {
                            ...(cellStyle as any),
                            ...dataColumnMinWidthStyle,
                            ...(isTransposed
                              ? isSecondColumn
                                ? {}
                                : { paddingLeft: 0 }
                              : isFirstColumn
                              ? {}
                              : { paddingLeft: 0 }),
                            ...(isTransposed && !isFirstColInTranspose
                              ? { cursor: 'pointer' }
                              : {}),
                            ...styles.getTarget('td')
                          };

                      const CellElement = isFirstColInTranspose ? 'th' : 'td';

                      const handleCellClick = (e: React.MouseEvent) => {
                        if (isSortable) {
                          handleTransposedSort(rowIndex);
                        } else if (
                          isTransposed &&
                          originalRowIndex !== undefined &&
                          !canEdit
                        ) {
                          e.stopPropagation();
                          const originalRowData: Record<string, any> = {};
                          baseColumns.forEach((col) => {
                            const fValue = baseFieldValues[col.field_key];
                            const cValue = Array.isArray(fValue)
                              ? fValue[originalRowIndex]
                              : fValue;
                            originalRowData[col.name] = cValue;
                          });
                          const originalColumn = baseColumns[rowIndex];
                          onClick({
                            rowIndex: originalRowIndex,
                            rowData: originalRowData,
                            columnIndex: rowIndex,
                            columnKey: originalColumn?.field_key,
                            columnName: originalColumn?.name
                          });
                        } else if (allowsRowClick) {
                          e.stopPropagation();
                          onClick({
                            rowIndex,
                            rowData,
                            columnIndex: colIndex,
                            columnKey: column.field_key,
                            columnName: column.name
                          });
                        }
                      };

                      // In transposed mode each rendered row holds one
                      // original field, so every cell in it belongs to
                      // baseColumns[rowIndex]
                      const cellFieldKey = isTransposed
                        ? baseColumns[rowIndex]?.field_key
                        : column.field_key;

                      return (
                        <CellElement
                          key={colIndex}
                          className={
                            isFirstColInTranspose
                              ? TABLE_CLASS.headerCell
                              : TABLE_CLASS.cell
                          }
                          data-feathery-field={cellFieldKey}
                          css={cellCss}
                          onClick={handleCellClick}
                          {...(isFirstColInTranspose ? { scope: 'row' } : {})}
                        >
                          {isFirstColInTranspose && isSortable ? (
                            <div
                              css={{
                                ...sortHeaderContentStyle,
                                justifyContent: 'space-between'
                              }}
                            >
                              <span>{stringifyWithNull(cellValue) ?? ''}</span>
                              <span css={sortIconContainerStyle}>
                                <SortIcon
                                  isSorted={isSorted}
                                  sortDirection={sortDirection}
                                />
                              </span>
                            </div>
                          ) : canEdit &&
                            !isFirstColInTranspose &&
                            !(
                              isHub && hub.readOnlyKeys.has(column.field_key)
                            ) ? (
                            <EditableCell
                              value={cellValue}
                              fieldKey={cellFieldKey}
                              rowIndex={originalRowIndex ?? rowIndex}
                              options={cellRules[cellFieldKey]?.options}
                              isEditing={
                                editingCell?.rowIndex === rowIndex &&
                                editingCell?.colIndex === colIndex
                              }
                              onEdit={wrappedHandleCellEdit}
                              onStartEdit={() =>
                                requestEdit(rowIndex, colIndex)
                              }
                              onStopEdit={stopEdit}
                              onNavigate={(backward) =>
                                navigateEdit(rowIndex, colIndex, backward)
                              }
                            />
                          ) : (
                            stringifyWithNull(cellValue) ?? ''
                          )}
                        </CellElement>
                      );
                    })}
                    {!isTransposed && actions.length > 0 && (
                      <td
                        ref={(el) => {
                          if (el) actionCellRefs.current.set(rowIndex, el);
                          else actionCellRefs.current.delete(rowIndex);
                        }}
                        className={TABLE_CLASS.cell}
                        css={{
                          ...(cellStyle as any),
                          paddingLeft: 0,
                          ...styles.getTarget('td')
                        }}
                      >
                        <ActionButtons
                          actions={actions}
                          rowIndex={rowIndex}
                          columnData={baseColumns}
                          fieldValues={baseFieldValues}
                          onClick={onClick}
                          tableId={element.id}
                          buttonLoaders={buttonLoaders}
                          canDeleteRows={canDeleteRows && hasOverflowMenu}
                          onDeleteRow={(ri) => setDeleteRowIndex(ri)}
                          canUnverifyRow={
                            hasOverflowMenu && canUnverifyRow(rowIndex)
                          }
                          onUnverifyRow={(ri) => hub.handleUnverifyRows([ri])}
                        />
                        {hasOverflowMenu &&
                          canDeleteRows &&
                          deleteRowIndex === rowIndex && (
                            <DeleteConfirm
                              anchorEl={
                                actionCellRefs.current.get(rowIndex) ?? null
                              }
                              onConfirm={() => wrappedHandleDeleteRow(rowIndex)}
                              onCancel={handleCancelDelete}
                            />
                          )}
                      </td>
                    )}
                    {showStandaloneUnverifyColumn && (
                      <td
                        className={TABLE_CLASS.cell}
                        css={{
                          ...deleteColumnStyle,
                          ...styles.getTarget('td')
                        }}
                      >
                        {canUnverifyRow(rowIndex) && (
                          <button
                            type='button'
                            className={TABLE_CLASS.unverifyButton}
                            css={unverifyIconStyle}
                            title={UNVERIFY_ACTION_LABEL}
                            aria-label={UNVERIFY_ACTION_LABEL}
                            onClick={(e) => {
                              e.stopPropagation();
                              hub.handleUnverifyRows([rowIndex]);
                            }}
                          >
                            <UnverifyIcon />
                          </button>
                        )}
                      </td>
                    )}
                    {showStandaloneDeleteColumn && (
                      <td
                        className={TABLE_CLASS.cell}
                        css={{
                          ...deleteColumnStyle,
                          ...styles.getTarget('td')
                        }}
                      >
                        <button
                          type='button'
                          ref={(el) => {
                            if (el) deleteIconRefs.current.set(rowIndex, el);
                            else deleteIconRefs.current.delete(rowIndex);
                          }}
                          className={TABLE_CLASS.deleteButton}
                          css={{
                            ...deleteIconStyle,
                            ...(deleteRowIndex === rowIndex && {
                              opacity: 1
                            })
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteRowIndex(
                              deleteRowIndex === rowIndex ? null : rowIndex
                            );
                          }}
                        >
                          <TrashIcon />
                        </button>
                        {deleteRowIndex === rowIndex && (
                          <DeleteConfirm
                            anchorEl={
                              deleteIconRefs.current.get(rowIndex) ?? null
                            }
                            onConfirm={() => wrappedHandleDeleteRow(rowIndex)}
                            onCancel={handleCancelDelete}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {isTransposed && actions.length > 0 && (
                <tr
                  className={TABLE_CLASS.row}
                  css={{ ...rowStyle, ...styles.getTarget('tr') }}
                >
                  <th
                    scope='row'
                    className={TABLE_CLASS.headerCell}
                    css={{
                      ...thStyle,
                      backgroundColor: '#f9fafb',
                      borderRight: '1px solid #e5e7eb',
                      width: '1px',
                      whiteSpace: 'nowrap',
                      ...styles.getTarget('th')
                    }}
                  >
                    {/* Empty cell for actions row */}
                  </th>
                  {transposedRowIndices.map((originalRowIndex, idx) => (
                    <td
                      key={originalRowIndex}
                      className={TABLE_CLASS.cell}
                      css={{
                        ...(cellStyle as any),
                        ...(idx === 0 ? {} : { paddingLeft: 0 }),
                        ...styles.getTarget('td')
                      }}
                    >
                      <div
                        css={{ display: 'flex', justifyContent: 'flex-start' }}
                      >
                        <ActionButtons
                          actions={actions}
                          rowIndex={originalRowIndex}
                          columnData={baseColumns}
                          fieldValues={baseFieldValues}
                          onClick={onClick}
                          forceInlineButtons
                          tableId={element.id}
                          buttonLoaders={buttonLoaders}
                        />
                      </div>
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {!showEmptyState && enablePagination && (
        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalItems={totalRows}
          rowsPerPage={rowsPerPage}
          onPageChange={setCurrentPage}
        />
      )}
    </div>
  );
}

export default TableElement;
