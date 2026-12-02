// Editing a calculated cell's formula or number format from the editor UI.
//
// A formula cell's tag carries both its expression and its type, so either edit
// is a retag of the existing control. The controller's `set-expression` command
// already does exactly that (Assist uses it), then recalculates every dependent.

import {
  formulaOccurrences,
  BindingIndex,
  Occurrence
} from './core/sfdtAdapter';
import { Diagnostic } from './core/sfdtTypes';
import { FieldType, FormulaDefinition, formatTag } from './core/tagDsl';
import { isFormulaError, parseExpression } from './core/formula';
import { BindingCommand } from './reconcileRegistry';

export type FormulaOccurrence = Occurrence & { def: FormulaDefinition };

/** Engine codes that mean a formula itself is wrong, not the user's input. */
const FORMULA_ERROR_CODES = new Set([
  'malformed-expression',
  'dependency-cycle',
  'evaluation-failed',
  'non-numeric-formula'
]);

export function findFormulaByTag(
  index: BindingIndex | null,
  tag: string
): FormulaOccurrence | null {
  if (!index) return null;
  const match = formulaOccurrences(index).find(
    (occurrence) => occurrence.tag === tag
  );
  return (match as FormulaOccurrence | undefined) ?? null;
}

/** Every occurrence of this formula in the same table, one per row. */
export function columnOccurrences(
  index: BindingIndex,
  occurrence: FormulaOccurrence
): FormulaOccurrence[] {
  if (occurrence.tableId === null || occurrence.def.isGlobal)
    return [occurrence];
  return formulaOccurrences(index, occurrence.name).filter(
    (other) => other.tableId === occurrence.tableId
  ) as FormulaOccurrence[];
}

/** A syntax problem in plain words, or null when the expression parses. */
export function expressionError(expression: string): string | null {
  if (!expression.trim()) return 'A formula cannot be empty.';
  try {
    parseExpression(expression.trim());
    return null;
  } catch (error) {
    if (isFormulaError(error)) return error.message;
    throw error;
  }
}

export function retagCommand(
  occurrence: FormulaOccurrence,
  patch: { expression?: string; fieldType?: FieldType }
): Extract<BindingCommand, { type: 'set-expression' }> {
  const def: FormulaDefinition = {
    ...occurrence.def,
    expression: patch.expression?.trim() ?? occurrence.def.expression,
    fieldType: patch.fieldType ?? occurrence.def.fieldType
  };
  return {
    type: 'set-expression',
    name: occurrence.name,
    previousTag: occurrence.tag,
    tag: formatTag(def),
    tableId: occurrence.tableId,
    rowId: occurrence.rowId,
    global: occurrence.def.isGlobal
  };
}

/** The undo of a retag: the same address, tags swapped. */
export function reverseCommand(
  command: Extract<BindingCommand, { type: 'set-expression' }>
): Extract<BindingCommand, { type: 'set-expression' }> {
  return { ...command, previousTag: command.tag, tag: command.previousTag };
}

/** Formula errors present after an edit that were not there before it. */
export function newFormulaErrors(
  before: Diagnostic[],
  after: Diagnostic[]
): Diagnostic[] {
  const seen = new Set(before.map((entry) => `${entry.code}|${entry.message}`));
  return after.filter(
    (entry) =>
      entry.severity === 'error' &&
      FORMULA_ERROR_CODES.has(entry.code) &&
      !seen.has(`${entry.code}|${entry.message}`)
  );
}
