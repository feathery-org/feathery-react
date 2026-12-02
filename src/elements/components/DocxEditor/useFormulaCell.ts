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

export interface FormulaCellState {
  occurrence: FormulaOccurrence;
  /** The value as the document shows it. */
  display: string;
  /** Rows in the same table that share this formula. */
  columnSize: number;
  /** The expression this cell had when it was first selected this session. */
  originalExpression: string;
}

export interface FormulaCellApi {
  cell: FormulaCellState | null;
  /** The open document has calculated cells, so the formula bar belongs on screen. */
  hasFormulas: boolean;
  /** Returns an error to show, or null when the edit landed. */
  setExpression: (expression: string) => string | null;
  setFormat: (fieldType: FieldType, wholeColumn: boolean) => string | null;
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

  useEffect(() => {
    if (!editor || !ready || !controller) return undefined;
    const read = () => {
      if (applyingRef.current) return;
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
    editor.addEventListener?.('selectionChange', read);
    return () => editor.removeEventListener?.('selectionChange', read);
  }, [editor, ready, controller]);

  const cell = useMemo<FormulaCellState | null>(() => {
    if (!controller || !selectedTag) return null;
    const occurrence = findFormulaByTag(controller.index, selectedTag);
    if (!occurrence || !controller.index) return null;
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

  return { cell, hasFormulas, setExpression, setFormat };
}
