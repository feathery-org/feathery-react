import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DocxBindingsState } from './bindings/useDocxBindings';
import {
  columnOccurrences,
  expressionError,
  findFormulaByTag,
  FormulaOccurrence,
  newFormulaErrors,
  retagCommand,
  reverseCommand
} from './bindings/formulaCell';
import { FieldType, parseTag } from './bindings/core/tagDsl';
import { renderDisplay } from './bindings/core/valueTypes';
import { PickedCell, rangeReference } from './bindings/rangeReference';

export interface FormulaCellState {
  occurrence: FormulaOccurrence;
  /** The value as the document shows it. */
  display: string;
  /** Rows in the same table that share this formula. */
  columnSize: number;
  /** The expression this cell had when it was first selected this session. */
  originalExpression: string;
}

/** Cells picked in the document while a formula is being edited. */
export interface FormulaPick {
  reference: string;
  cellCount: number;
  /** Each mouse drag gets its own id, so a drag in progress replaces its own pick. */
  dragId: number;
  /** The mouse is released; the formula bar can take focus back. */
  done: boolean;
}

export interface FormulaCellApi {
  cell: FormulaCellState | null;
  pick: FormulaPick | null;
  /** While on, selecting table cells picks a range instead of leaving the cell. */
  setPicking: (on: boolean) => void;
  /** The open document has calculated cells, so the formula bar belongs on screen. */
  hasFormulas: boolean;
  /** Returns an error to show, or null when the edit landed. */
  setExpression: (expression: string) => string | null;
  setFormat: (fieldType: FieldType, wholeColumn: boolean) => string | null;
}

// Where the editor's selection end sits, when it is in a top-level body table.
function pickedCell(
  editor: any,
  position: any,
  offset: unknown
): PickedCell | null {
  const cell = position?.paragraph?.associatedCell;
  const table = cell?.ownerTable;
  if (!cell || !table || table.isInsideTable) return null;
  const section = Number(String(offset ?? '').split(';')[0]);
  const row = cell.ownerRow?.rowIndex;
  if (!Number.isInteger(section) || !Number.isInteger(row)) return null;
  if (!Number.isInteger(table.index) || !Number.isInteger(cell.columnIndex))
    return null;
  return { section, block: table.index, row, col: cell.columnIndex };
}

function cellKey(occurrence: FormulaOccurrence) {
  return `${occurrence.name}|${occurrence.tableId}|${occurrence.rowId}`;
}

// Follows the caret into calculated cells and edits them through the binding
// controller, so every dependent total recalculates exactly as it would after
// a typed value.
export function useFormulaCell(
  editor: any,
  bindings: DocxBindingsState
): FormulaCellApi {
  const { controller, ready, fieldValues } = bindings;
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  // The controller's own retag moves the caret; those selection events must
  // not be read as the user leaving the cell.
  const applyingRef = useRef(false);
  const originalsRef = useRef(new Map<string, string>());
  const pickingRef = useRef(false);
  const dragRef = useRef({ id: 0, down: false });
  const [pick, setPick] = useState<FormulaPick | null>(null);
  const ownTableRef = useRef<string | null>(null);

  const setPicking = useCallback((on: boolean) => {
    pickingRef.current = on;
    if (!on) setPick(null);
  }, []);

  useEffect(() => {
    if (!editor || !ready || !controller) return undefined;
    const readPick = () => {
      const selection = editor.selection;
      const start = pickedCell(
        editor,
        selection?.start,
        selection?.startOffset
      );
      const end = pickedCell(editor, selection?.end, selection?.endOffset);
      if (!start || !end || !controller.workingSfdt || !controller.index)
        return;
      const range = rangeReference({
        sfdt: controller.workingSfdt,
        index: controller.index,
        ownTableId: ownTableRef.current,
        start,
        end
      });
      if (!range) return;
      setPick({
        ...range,
        dragId: dragRef.current.id,
        done: !dragRef.current.down
      });
    };
    const read = () => {
      if (applyingRef.current) return;
      if (pickingRef.current) {
        try {
          readPick();
        } catch {
          // A selection the layout cannot place is simply not a pick.
        }
        return;
      }
      try {
        const control = editor.selection?.currentContentControl;
        const tag = control?.contentControlProperties?.tag;
        const def = tag ? parseTag(String(tag)) : null;
        if (def?.kind === 'formula') setSelectedTag(String(tag));
        // A double-click selects the cell's text, and a range reports no
        // control; only a plain caret elsewhere means the user left the cell.
        else if (editor.selection?.isEmpty !== false) setSelectedTag(null);
      } catch {
        setSelectedTag(null);
      }
    };
    // Point mode follows the mouse: a press starts a new pick, and the release
    // hands focus back to the formula bar.
    const element: HTMLElement | undefined = editor.element;
    const doc = element?.ownerDocument;
    const onDown = () => {
      dragRef.current = { id: dragRef.current.id + 1, down: true };
    };
    const onUp = () => {
      if (!dragRef.current.down) return;
      dragRef.current.down = false;
      if (pickingRef.current)
        setPick((current) =>
          current && current.dragId === dragRef.current.id
            ? { ...current, done: true }
            : current
        );
    };
    element?.addEventListener('mousedown', onDown, true);
    doc?.addEventListener('mouseup', onUp, true);
    editor.addEventListener?.('selectionChange', read);
    return () => {
      element?.removeEventListener('mousedown', onDown, true);
      doc?.removeEventListener('mouseup', onUp, true);
      editor.removeEventListener?.('selectionChange', read);
    };
  }, [editor, ready, controller]);

  const cell = useMemo<FormulaCellState | null>(() => {
    if (!controller || !selectedTag) return null;
    const occurrence = findFormulaByTag(controller.index, selectedTag);
    if (!occurrence || !controller.index) return null;
    ownTableRef.current = occurrence.tableId;
    const key = cellKey(occurrence);
    if (!originalsRef.current.has(key))
      originalsRef.current.set(key, occurrence.def.expression);
    const canonical = controller.values?.get(occurrence.key);
    let display = occurrence.text;
    try {
      if (canonical !== undefined)
        display = renderDisplay(occurrence.def.fieldType, canonical);
    } catch {
      // An uncomputable value keeps the text the document shows.
    }
    return {
      occurrence,
      display,
      columnSize: columnOccurrences(controller.index, occurrence).length,
      originalExpression: originalsRef.current.get(key) as string
    };
    // fieldValues changes after every reconcile, which is when the index,
    // values and tags this reads are replaced.
  }, [controller, selectedTag, fieldValues]);

  const run = useCallback(
    (
      commands: ReturnType<typeof retagCommand>[],
      nextSelectedTag: string
    ): string | null => {
      if (!controller) return 'The document is not ready yet.';
      const before = controller.diagnostics;
      applyingRef.current = true;
      try {
        const result = controller.runCommands(commands);
        const introduced = newFormulaErrors(before, result.diagnostics);
        if (introduced.length) {
          // Never leave the document holding a formula the engine rejects.
          controller.runCommands(commands.map(reverseCommand).reverse());
          return introduced[0].message;
        }
        setSelectedTag(nextSelectedTag);
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      } finally {
        applyingRef.current = false;
      }
    },
    [controller]
  );

  const setExpression = useCallback(
    (expression: string) => {
      if (!cell) return null;
      if (expression.trim() === cell.occurrence.def.expression) return null;
      const problem = expressionError(expression);
      if (problem) return problem;
      const command = retagCommand(cell.occurrence, { expression });
      return run([command], command.tag);
    },
    [cell, run]
  );

  const setFormat = useCallback(
    (fieldType: FieldType, wholeColumn: boolean) => {
      if (!cell || !controller?.index) return null;
      const targets = wholeColumn
        ? columnOccurrences(controller.index, cell.occurrence)
        : [cell.occurrence];
      const commands = targets.map((target) =>
        retagCommand(target, { fieldType })
      );
      const own = commands[targets.indexOf(cell.occurrence)] ?? commands[0];
      return run(commands, own.tag);
    },
    [cell, controller, run]
  );

  const hasFormulas = useMemo(
    () =>
      !!controller?.index &&
      controller.index.occurrences.some(
        (occurrence) => occurrence.def.kind === 'formula'
      ),
    // fieldValues changes after every reconcile, when the index is replaced.
    [controller, fieldValues]
  );

  return { cell, pick, setPicking, hasFormulas, setExpression, setFormat };
}
