import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react';
import { useCreateAtom } from '@tanstack/react-store';
import { createColumnHelper, useTable } from '@tanstack/react-table';
import type { CellSelectionState } from '@tanstack/react-table';
import type { ScrollToOptions } from '@tanstack/react-virtual';
import { AddColumnHandler, CellWrite, Column, GetCellShading } from '../types';
import type { TableRelations } from './relationEdits';
import { CellValue } from './model';
import {
  choicesFor,
  editorKindFor,
  formatCellDisplay,
  parseCellInput,
  seedActionFor
} from './fieldEditors';
import { PendingChangesBar } from './PendingChangesBar';
import { SearchBar } from './SearchBar';
import type { SpreadsheetSort } from './HeaderMenu';
import {
  SpreadsheetGrid,
  SpreadsheetGridHandle,
  SpreadsheetRowPinning
} from './SpreadsheetGrid';
import { cellErrorKey, CellRules } from './validation';
import { CellIssues, countIssues, issueRank } from './issues';
import {
  DEFAULT_COLUMN_WIDTH,
  HEADER_HEIGHT,
  MIN_COLUMN_WIDTH,
  PENDING_BAR_HEIGHT,
  SEARCH_CURRENT_SHADING,
  SEARCH_MATCH_SHADING,
  spreadsheetViewportHeight
} from './styles';
import {
  spreadsheetFeatures,
  SpreadsheetRow,
  SpreadsheetTableState
} from './table';
import { useColumnFilters } from './useColumnFilters';
import { useGridInteractions } from './useGridInteractions';
import { useGridSearch } from './useGridSearch';
import { useMeasured } from './useMeasured';
import { useSpreadsheetHistory } from './useSpreadsheetHistory';

const columnHelper = createColumnHelper<
  typeof spreadsheetFeatures,
  SpreadsheetRow
>();

type SpreadsheetTableProps = {
  columns: Column[];
  /** Feathery row indices, already searched/sorted by `useTableData`. */
  rowIndices: number[];
  fieldValues: Record<string, any>;
  canEdit: boolean;
  /** `fit` lets the grid size to its rows, up to a cap. */
  heightUnit?: string;
  onCellsEdit: (writes: CellWrite[]) => void;
  /**
   * Supplied only by a data source that owns its own schema. No current source
   * does, so the grid's add-column affordance stays unrendered — the plumbing
   * exists so a future source can turn it on without reworking the grid.
   */
  onAddColumn?: AddColumnHandler;
  /** Supplied when the table allows adding rows. */
  onInsertRow?: (atIndex: number) => void;
  /** Supplied when the table allows deleting rows. */
  onDeleteRow?: (rowIndex: number) => void;
  /** Supplied when rows can be sent back to a Data Hub's staged set. */
  onUnverifyRows?: (rowIndexes: number[]) => void;
  canUnverifyRow?: (rowIndex: number) => boolean;
  getCellShading?: GetCellShading;
  /** Column rules, so each cell's editor matches what its column accepts. */
  cellRules?: CellRules;
  /**
   * Bumped by the parent whenever row indices shift (add/delete row), which
   * invalidates the index-keyed undo history.
   */
  rowIdentityVersion?: number;
  localRowIds?: readonly string[];
  /**
   * Unsaved-work state for the bar above the grid. Omitted when the table
   * writes through on every edit, which leaves nothing to save or discard.
   */
  pending?: {
    count: number;
    saving: boolean;
    defaultErrors?: ReadonlyMap<number, string>;
    onSave: () => void;
    onDiscard: () => void;
  };
  /**
   * Failing cells keyed `${rowIndex}:${fieldKey}`, each with its severity and
   * whether it stops a save. The bar's stepper walks them blocking-first.
   */
  cellIssues?: CellIssues;
  /**
   * Columns the user cannot write to, on top of what the column's own rule
   * says (a file column is never typed into). Paste, fill and clear skip them.
   */
  relations?: TableRelations;
  readOnlyFieldKeys?: Set<string>;
  /** Column sort, offered from each header's right-click menu. */
  sort?: SpreadsheetSort;
};

export type SpreadsheetTableHandle = {
  /** False when the row is not in the grid right now */
  focusCell: (rowIndex: number, fieldKey?: string) => boolean;
  /** The outlined cell, flagged when the selection extends beyond it */
  getSelection: () => {
    rowIndex: number;
    fieldKey: string;
    extended?: true;
  } | null;
  getVisibleRowIndexes: () => number[];
};

// Assistant-driven focus glides to the row instead of jumping
const ASSISTANT_SCROLL: ScrollToOptions = {
  align: 'center',
  behavior: 'smooth'
};

export const SpreadsheetTable = forwardRef<
  SpreadsheetTableHandle,
  SpreadsheetTableProps
>(function SpreadsheetTable(
  {
    columns,
    rowIndices,
    fieldValues,
    canEdit,
    heightUnit,
    onCellsEdit,
    onAddColumn,
    onInsertRow,
    onDeleteRow,
    onUnverifyRows,
    canUnverifyRow,
    getCellShading,
    cellRules,
    rowIdentityVersion = 0,
    localRowIds,
    pending,
    cellIssues,
    readOnlyFieldKeys,
    relations,
    sort
  },
  ref
) {
  const getValue = useCallback(
    (rowIndex: number, fieldKey: string): CellValue => {
      const value = fieldValues[fieldKey];
      const cell = Array.isArray(value) ? value[rowIndex] : value;
      return cell === undefined ? null : cell;
    },
    [fieldValues]
  );

  const rows = useMemo<SpreadsheetRow[]>(
    () =>
      rowIndices.map((rowIndex) => ({
        id: `r${rowIndex}`,
        rowIndex,
        cells: Object.fromEntries(
          columns.map((column) => [
            column.field_key,
            getValue(rowIndex, column.field_key)
          ])
        )
      })),
    [columns, getValue, rowIndices]
  );

  const rowIndexById = useMemo(
    () => new Map(rows.map((row) => [row.id, row.rowIndex])),
    [rows]
  );
  // A row's gutter number is its place in the sorted rows, before filters
  // hide any or pins lift any, so a filtered sheet skips numbers and a pinned
  // row keeps its own instead of taking 1.
  const rowNumberById = useMemo(
    () => new Map(rows.map((row, index) => [row.id, index + 1])),
    [rows]
  );

  // Column filters match what the cell shows, so a date column filters on the
  // formatted date the user sees rather than the stored string.
  const cellText = useCallback(
    (row: SpreadsheetRow, fieldKey: string) =>
      formatCellDisplay(
        row.cells[fieldKey] as CellValue,
        cellRules?.[fieldKey]
      ),
    [cellRules]
  );
  const { filters, visibleRows } = useColumnFilters({
    rows,
    columns,
    textOf: cellText
  });

  // Rows pinned to the top, in pin order. Kept as data order rather than as
  // TanStack row pinning: the grid's selection geometry runs on the table's
  // display order, which TanStack's row pinning does not change, so a pinned
  // row would keep its old index and selection and keyboard movement would
  // follow the unpinned order. Ids are row-index keyed, so they mean another
  // row once rows shift: the pins carry the identity version they were made
  // under and are dropped in the same render that brings a new one, not in an
  // effect after it, or the row now holding an old id would flash pinned.
  const [pins, setPins] = useState<{ version: number; ids: string[] }>({
    version: rowIdentityVersion,
    ids: []
  });
  const pinnedRowIds = useMemo(
    () => (pins.version === rowIdentityVersion ? pins.ids : []),
    [pins, rowIdentityVersion]
  );
  const { orderedRows, pinnedRowCount } = useMemo(() => {
    const pinned = pinnedRowIds
      .map((id) => visibleRows.find((row) => row.id === id))
      .filter((row): row is SpreadsheetRow => row !== undefined);
    if (!pinned.length) return { orderedRows: visibleRows, pinnedRowCount: 0 };
    const pinnedIds = new Set(pinned.map((row) => row.id));
    return {
      orderedRows: [
        ...pinned,
        ...visibleRows.filter((row) => !pinnedIds.has(row.id))
      ],
      pinnedRowCount: pinned.length
    };
  }, [pinnedRowIds, visibleRows]);
  const rowPinning = useMemo<SpreadsheetRowPinning>(
    () => ({
      count: pinnedRowCount,
      isPinned: (rowId) => pinnedRowIds.includes(rowId),
      toggle: (rowId) =>
        setPins({
          version: rowIdentityVersion,
          ids: pinnedRowIds.includes(rowId)
            ? pinnedRowIds.filter((id) => id !== rowId)
            : [...pinnedRowIds, rowId]
        })
    }),
    [pinnedRowCount, pinnedRowIds, rowIdentityVersion]
  );
  // A row added under a filter would be hidden the moment it appeared, since
  // its blank cells match nothing, so rows can only be added unfiltered.
  const insertRow = filters.active ? undefined : onInsertRow;

  const tableColumns = useMemo(
    () =>
      columnHelper.columns(
        columns.map((column, index) =>
          columnHelper.accessor(
            (row) => row.cells[column.field_key] as unknown,
            {
              id: column.field_key,
              header: column.name,
              size: DEFAULT_COLUMN_WIDTH,
              minSize: MIN_COLUMN_WIDTH,
              meta: {
                fieldKey: column.field_key,
                name: column.name,
                index
              }
            }
          )
        )
      ),
    [columns]
  );

  const cellSelectionAtom = useCreateAtom<CellSelectionState>([]);

  const table = useTable(
    {
      key: 'feathery-spreadsheet',
      features: spreadsheetFeatures,
      columns: tableColumns,
      data: orderedRows,
      atoms: { cellSelection: cellSelectionAtom },
      getRowId: (row) => row.id,
      enableCellSelection: true,
      // Rows re-derive on every field-value change; resetting the selection
      // then would clear it out from under the user mid-edit.
      autoResetCellSelection: false,
      columnResizeMode: 'onChange'
    },
    (state: SpreadsheetTableState) => ({
      columnPinning: state.columnPinning,
      columnResizing: state.columnResizing,
      columnSizing: state.columnSizing
    })
  );

  const history = useSpreadsheetHistory(onCellsEdit, relations);

  // Patches target a row index and field key. A refreshed Hub schema can
  // reuse a key for a different field even when the rows stay the same.
  const historyResetRef = useRef(history.reset);
  historyResetRef.current = history.reset;
  useEffect(() => {
    historyResetRef.current();
  }, [rowIdentityVersion, relations?.fieldIdentity]);

  const gridRef = useRef<SpreadsheetGridHandle>(null);
  const scrollToCell = useCallback(
    (rowId: string, columnId?: string, scroll?: ScrollToOptions) =>
      gridRef.current?.scrollToCell(rowId, columnId, scroll),
    []
  );
  const restoreFocus = useCallback(() => gridRef.current?.restoreFocus(), []);
  const seedAction = useCallback(
    (fieldKey: string, char: string) =>
      seedActionFor(cellRules?.[fieldKey], char),
    [cellRules]
  );
  const isReadOnly = useCallback(
    (fieldKey: string) =>
      Boolean(readOnlyFieldKeys?.has(fieldKey)) ||
      editorKindFor(cellRules?.[fieldKey]) === 'readonly',
    [cellRules, readOnlyFieldKeys]
  );
  const parseValue = useCallback(
    (fieldKey: string, text: string, before: CellValue) =>
      parseCellInput(text, cellRules?.[fieldKey], before),
    [cellRules]
  );
  const columnChoices = useCallback(
    (fieldKey: string) => choicesFor(cellRules?.[fieldKey]),
    [cellRules]
  );

  // Failing cells in reading order — down the rows, left to right — grouped
  // by how much they matter: what holds the save back first, then the other
  // rule breaks, then the advisory findings. Every row is walked, filtered or
  // not: the bar's counts and its Save gate cover them all, so the stepper
  // must be able to reach each one.
  const issues = useMemo(() => {
    if (!pending?.defaultErrors?.size && !Object.keys(cellIssues ?? {}).length)
      return [];
    const ordered: { rank: number; rowId: string; columnId: string }[] = [];
    rows.forEach((row) => {
      if (pending?.defaultErrors?.has(row.rowIndex) && columns.length)
        ordered.push({
          rank: 0,
          rowId: row.id,
          columnId: columns[0].field_key
        });
      columns.forEach((column) => {
        const issue =
          cellIssues?.[cellErrorKey(row.rowIndex, column.field_key)];
        if (issue) {
          ordered.push({
            rank: issueRank(issue),
            rowId: row.id,
            columnId: column.field_key
          });
        }
      });
    });
    // Stable sort keeps reading order inside each rank.
    return ordered
      .map((issue, index) => ({ ...issue, index }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ rowId, columnId }) => ({ rowId, columnId }));
  }, [cellIssues, rows, columns, pending?.defaultErrors]);

  // Where the stepper is in `issues`. Reset whenever the set changes, so
  // fixing a cell restarts the walk rather than skipping the next one.
  const issueCursor = useRef(-1);
  const issueSignature = issues
    .map((i) => `${i.rowId}:${i.columnId}`)
    .join('|');
  const prevSignature = useRef(issueSignature);
  if (prevSignature.current !== issueSignature) {
    prevSignature.current = issueSignature;
    issueCursor.current = -1;
  }

  const interactions = useGridInteractions({
    table,
    rowIndexById,
    localRowIds,
    getValue,
    relations,
    execute: history.execute,
    undo: history.undo,
    redo: history.redo,
    canEdit,
    onInsertRow: insertRow,
    scrollToCell,
    restoreFocus,
    seedAction,
    isReadOnly,
    parseValue,
    choicesFor: columnChoices
  });

  const visibleRowIds = useMemo(
    () => new Set(visibleRows.map((row) => row.id)),
    [visibleRows]
  );
  // An issue on a row the column filters hide: the filters are lifted and the
  // cell is focused once the row has rendered, since it cannot be scrolled to
  // before then.
  const pendingIssueFocus = useRef<{ rowId: string; columnId: string } | null>(
    null
  );
  const focusIssue = useCallback(
    (issue: { rowId: string; columnId: string }) => {
      interactions.focusCell(issue.rowId, issue.columnId);
      // The stepper button took focus on the click; the grid needs it back or
      // the next arrow key would step the button instead of the selection.
      gridRef.current?.focus();
    },
    [interactions]
  );
  useEffect(() => {
    const pending = pendingIssueFocus.current;
    if (!pending) return;
    if (visibleRowIds.has(pending.rowId)) {
      pendingIssueFocus.current = null;
      focusIssue(pending);
    } else if (!filters.active) {
      // Every row is showing and the target still is not: it was removed in
      // the meantime, so a later row with that id must not take the focus.
      pendingIssueFocus.current = null;
    }
  }, [visibleRowIds, focusIssue, filters.active]);

  const stepIssue = useCallback(
    (delta: 1 | -1) => {
      if (!issues.length) return;
      const cursor = issueCursor.current;
      const next =
        cursor < 0
          ? delta > 0
            ? 0
            : issues.length - 1
          : (cursor + delta + issues.length) % issues.length;
      issueCursor.current = next;
      const issue = issues[next];
      if (visibleRowIds.has(issue.rowId)) {
        focusIssue(issue);
        return;
      }
      pendingIssueFocus.current = issue;
      filters.clearAll();
    },
    [issues, visibleRowIds, focusIssue, filters]
  );

  const search = useGridSearch({
    rows: visibleRows,
    columns,
    cellRules,
    focusCell: interactions.focusCell
  });

  // Search tint sits under any Feathery-controlled shading: a rejected value
  // stays red whether or not it also matches the query.
  const shadeCell = useCallback<GetCellShading>(
    (context) => {
      const base = getCellShading?.(context);
      if (base) return base;
      const state = search.matchState(context.rowIndex, context.fieldKey);
      if (state === 'current') return SEARCH_CURRENT_SHADING;
      if (state === 'match') return SEARCH_MATCH_SHADING;
      return null;
    },
    [getCellShading, search.matchState]
  );

  const closeSearch = useCallback(() => {
    search.close();
    // Escape in the find bar hands the keyboard back to the grid.
    gridRef.current?.focus();
  }, [search]);

  useImperativeHandle(
    ref,
    () => ({
      focusCell(rowIndex, fieldKey) {
        const rowId = `r${rowIndex}`;
        if (!visibleRowIds.has(rowId)) return false;
        // Keeps what the user was typing, as clicking another cell would
        interactions.commitEditing();
        if (fieldKey) interactions.focusCell(rowId, fieldKey, ASSISTANT_SCROLL);
        else interactions.focusRow(rowId, ASSISTANT_SCROLL);
        return true;
      },
      getSelection() {
        const regions = cellSelectionAtom.get();
        const active = regions.at(-1);
        // The grid outlines the anchor, the cell the person started from
        const rowIndex = active && rowIndexById.get(active.anchorRowId);
        if (!active || rowIndex === undefined) return null;
        const extended =
          regions.length > 1 ||
          active.anchorRowId !== active.focusRowId ||
          active.anchorColumnId !== active.focusColumnId;
        return {
          rowIndex,
          fieldKey: active.anchorColumnId,
          ...(extended ? { extended: true } : {})
        };
      },
      getVisibleRowIndexes: () => gridRef.current?.getVisibleRowIndexes() ?? []
    }),
    [visibleRowIds, interactions, cellSelectionAtom, rowIndexById]
  );

  const counts = useMemo(() => countIssues(cellIssues ?? {}), [cellIssues]);
  const blockingCount = counts.blocking + (pending?.defaultErrors?.size ?? 0);
  const issueCount =
    blockingCount + counts.errors + counts.rollbacks + counts.warnings;
  // The bar also stays up while a save is in flight, so the write has somewhere
  // to report from after the buffer it came from is already empty.
  const showBar = Boolean(
    pending && (pending.count > 0 || pending.saving || issueCount > 0)
  );

  // The status bar and the horizontal scrollbar both sit inside the element's
  // height box, so an auto-sized grid grows by their measured heights.
  const [scrollbarHeight, setScrollbarHeight] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(PENDING_BAR_HEIGHT);
  const measureBar = useCallback(
    (bar: HTMLDivElement) =>
      setBarHeight(bar.offsetHeight || PENDING_BAR_HEIGHT),
    []
  );
  useMeasured(barRef, measureBar, showBar);
  const barSpace = showBar ? barHeight : 0;
  const fitHeight = useMemo(() => {
    const base = spreadsheetViewportHeight(heightUnit, visibleRows.length, {
      // The no-match strip takes the add-row strip's place under a filter.
      addRow:
        Boolean(insertRow) || (filters.active && visibleRows.length === 0),
      scrollbarHeight
    });
    if (base === undefined) return undefined;
    return base + barSpace;
  }, [
    heightUnit,
    visibleRows.length,
    insertRow,
    filters.active,
    scrollbarHeight,
    barSpace
  ]);

  return (
    <div
      css={{
        position: 'relative',
        display: 'flex',
        flex: '1 1 auto',
        flexDirection: 'column',
        minHeight: 0,
        ...(fitHeight ? { height: `${fitHeight}px` } : {})
      }}
    >
      {search.open && (
        <SearchBar
          query={search.query}
          onQueryChange={search.setQuery}
          matchCount={search.matches.length}
          cursor={search.cursor}
          onStep={search.step}
          onClose={closeSearch}
          focusToken={search.focusToken}
          top={barSpace + HEADER_HEIGHT + 8}
        />
      )}
      {showBar && pending ? (
        <div ref={barRef} css={{ flex: '0 0 auto' }}>
          {!!pending.defaultErrors?.size &&
            rows.map((row, index) => {
              const message = pending.defaultErrors?.get(row.rowIndex);
              return (
                message && (
                  <div role='alert' key={row.id}>
                    Row {index + 1}: {message}
                  </div>
                )
              );
            })}
          <PendingChangesBar
            pendingCount={pending.count}
            blockingCount={blockingCount}
            errorCount={counts.errors}
            rollbackCount={counts.rollbacks}
            warningCount={counts.warnings}
            saving={pending.saving}
            onSave={pending.onSave}
            onDiscard={pending.onDiscard}
            onStepIssue={stepIssue}
          />
        </div>
      ) : null}
      <SpreadsheetGrid
        ref={gridRef}
        table={table}
        interactions={interactions}
        canEdit={canEdit}
        rowIndexById={rowIndexById}
        rowNumberById={rowNumberById}
        getCellShading={shadeCell}
        cellRules={cellRules}
        onAddColumn={onAddColumn}
        onInsertRow={insertRow}
        onDeleteRow={onDeleteRow}
        onUnverifyRows={onUnverifyRows}
        canUnverifyRow={canUnverifyRow}
        onOpenSearch={search.openSearch}
        sort={sort}
        filters={filters}
        rowPinning={rowPinning}
        onScrollbarHeight={setScrollbarHeight}
      />
    </div>
  );
});
