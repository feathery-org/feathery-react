import {
  columnOccurrences,
  expressionError,
  findFormulaByTag,
  newFormulaErrors,
  retagCommand,
  reverseCommand
} from '../formulaCell';
import { formulaOccurrences, scanBindings } from '../core/sfdtAdapter';
import { parseTag } from '../core/tagDsl';
import { buildCostsFixture } from '../core/tests/fixtures/costsFixture';

function lineTotal() {
  const index = scanBindings(buildCostsFixture());
  const first = formulaOccurrences(index, 'line_total')[0];
  const found = findFormulaByTag(index, first.tag);
  if (!found) throw new Error('fixture has no line_total');
  return { index, occurrence: found };
}

describe('formula cell editing', () => {
  it('finds a row formula by the tag the caret reports', () => {
    const { occurrence } = lineTotal();
    expect(occurrence.def.expression).toBe('mul(quantity,unit_cost)');
    expect(occurrence.rowId).not.toBeNull();
  });

  it('collects every row of the same column', () => {
    const { index, occurrence } = lineTotal();
    const column = columnOccurrences(index, occurrence);
    expect(column.length).toBeGreaterThan(1);
    expect(column.every((o) => o.tableId === occurrence.tableId)).toBe(true);
  });

  it('retags one cell with a new expression, keeping its address', () => {
    const { occurrence } = lineTotal();
    const command = retagCommand(occurrence, {
      expression: ' sub(unit_cost, quantity) '
    });
    const def = parseTag(command.tag);
    expect(def).toMatchObject({
      kind: 'formula',
      name: 'line_total',
      expression: 'sub(unit_cost, quantity)'
    });
    expect(command).toMatchObject({
      previousTag: occurrence.tag,
      tableId: occurrence.tableId,
      rowId: occurrence.rowId
    });
    expect(reverseCommand(command)).toMatchObject({
      previousTag: command.tag,
      tag: occurrence.tag
    });
  });

  it('retags a format change without touching the expression', () => {
    const { occurrence } = lineTotal();
    const command = retagCommand(occurrence, {
      fieldType: { kind: 'decimal', scale: 3 }
    });
    expect(parseTag(command.tag)).toMatchObject({
      expression: 'mul(quantity,unit_cost)',
      fieldType: { kind: 'decimal', scale: 3 }
    });
  });

  it('rejects empty and unparseable expressions before they reach the document', () => {
    expect(expressionError('  ')).toMatch(/empty/);
    expect(expressionError('mul(quantity,')).not.toBeNull();
    expect(expressionError('sum(costs.line_total)')).toBeNull();
  });

  it('reports only formula errors the edit introduced', () => {
    const existing = {
      severity: 'error' as const,
      code: 'dependency-cycle',
      message: 'old',
      path: []
    };
    const introduced = { ...existing, message: 'new' };
    const inputError = { ...existing, code: 'invalid-input', message: 'x' };
    expect(
      newFormulaErrors([existing], [existing, introduced, inputError])
    ).toEqual([introduced]);
  });
});
