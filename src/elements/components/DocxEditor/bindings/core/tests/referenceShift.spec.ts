// Excel's reference adjustment: positional formulas follow inserted and
// deleted rows, and a new line item's formulas are filled relative to it.
import { applyRules, ApplyRulesResult } from '../engine';
import { FormulaError, parseExpression } from '../formula';
import { getAt, scanBindings } from '../sfdtAdapter';
import { SfdtDocument, SfdtRow } from '../sfdtTypes';
import { formatTag, parseTag } from '../tagDsl';
import { fillExpression } from '../referenceShift';
import { buildCostsFixture } from './fixtures/costsFixture';
import { analyzeRowDeleteImpact } from '../tableDeleteImpact';

// Costs: header 1, lines 2-3, Subtotal 4, Tax 5, Total 6, amounts in D.
const POSITIONAL: Record<string, string> = {
  'line_total|r-1': 'mul(B2,C2)',
  'line_total|r-2': 'mul(B3,C3)',
  costs_subtotal: 'sum(D2:D3)',
  costs_tax: 'mul(D4,tax_rate)',
  grand_total: 'sum(costs!D4:D5)',
  expenses_subtotal: 'sum(B2:B3)',
  expenses_tax: 'mul(B4,tax_rate)',
  expenses_total: 'sum(B4:B5)',
  combined_total: 'sum(costs!D6,expenses!B6)'
};

function positionalFixture(overrides: Record<string, string> = {}) {
  const map = { ...POSITIONAL, ...overrides };
  const doc = buildCostsFixture();
  const walk = (node: any): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const props = node.contentControlProperties;
    const def: any = props?.tag ? parseTag(props.tag) : null;
    if (def?.kind === 'formula') {
      const expression =
        map[`${def.name}|${def.options?.row}`] ?? map[def.name];
      if (expression) props.tag = formatTag({ ...def, expression });
    }
    Object.values(node).forEach(walk);
  };
  walk(doc);
  return doc;
}

function nativeRow(texts: string[]): SfdtRow {
  return {
    cells: texts.map((text, i) => ({
      blocks: [{ inlines: text === '' ? [] : [{ text }] }],
      cellFormat: { columnSpan: 1, rowSpan: 1, cellWidth: 100 },
      columnIndex: i
    })),
    rowFormat: { height: 0, heightType: 'Auto', isHeader: false }
  } as unknown as SfdtRow;
}

function costsRows(doc: SfdtDocument): any[] {
  const tablePath = scanBindings(doc).tables.get('costs')!.tablePath!;
  return getAt(doc, tablePath).rows;
}

const expressionOf = (result: ApplyRulesResult, name: string, rowId?: string) =>
  (
    result.index.occurrences.find(
      (o) => o.name === name && (rowId === undefined || o.rowId === rowId)
    )?.def as any
  )?.expression;

const valueOf = (result: ApplyRulesResult, name: string) =>
  result.values.get(result.index.occurrences.find((o) => o.name === name)!.key);

/** Reconcile once, change the document, reconcile again with the anchors. */
function afterEdit(
  edit: (doc: SfdtDocument) => void,
  overrides?: Record<string, string>
) {
  const first = applyRules(positionalFixture(overrides), {});
  const doc = JSON.parse(JSON.stringify(first.sfdt));
  edit(doc);
  return applyRules(doc, {
    prevValues: first.values,
    rowTemplates: first.rowTemplates,
    referenceAnchors: first.referenceAnchors
  });
}

describe('$ references', () => {
  it('parses absolute and mixed cells', () => {
    expect(parseExpression('sum($D$2:D$3)')).toEqual({
      op: 'sum',
      args: [
        {
          range: { table: null, startCol: 3, startRow: 2, endCol: 3, endRow: 3 }
        }
      ]
    });
    expect(parseExpression('mul($B2,costs!C$2)')).toEqual({
      op: 'multiply',
      args: [
        { cell: { table: null, col: 1, row: 2 } },
        { cell: { table: 'costs', col: 2, row: 2 } }
      ]
    });
  });

  it('reports a deleted reference as #REF!', () => {
    expect(() => parseExpression('sum(#REF!,D2)')).toThrow(FormulaError);
  });

  it('fill moves relative rows and keeps $ rows', () => {
    const none = () => false;
    expect(fillExpression('mul(B2,$C$2)', 1, none)).toBe('mul(B3,$C$2)');
    expect(fillExpression('sum(D$2:D3, costs!E2:end)', 2, none)).toBe(
      'sum(D$2:D5, costs!E4:end)'
    );
  });
});

describe('positional formulas follow the table', () => {
  it('a line item added below grows the ranges and moves the totals', () => {
    const result = afterEdit((doc) =>
      costsRows(doc).splice(3, 0, nativeRow(['QA', '4', '250', '']))
    );
    expect(expressionOf(result, 'costs_subtotal')).toBe('sum(D2:D4)');
    expect(expressionOf(result, 'costs_tax')).toBe('mul(D5,tax_rate)');
    expect(expressionOf(result, 'grand_total')).toBe('sum(costs!D5:D6)');
    expect(expressionOf(result, 'combined_total')).toBe(
      'sum(costs!D7,expenses!B6)'
    );
    const added = result.index.occurrences.find(
      (o) => o.name === 'line_total' && o.rowId !== 'r-1' && o.rowId !== 'r-2'
    );
    expect((added?.def as any).expression).toBe('mul(B4,C4)');
    expect(valueOf(result, 'costs_subtotal')).toBe('8800');
    expect(valueOf(result, 'combined_total')).toBe('10500');
    expect(
      result.structuralMutations.filter((m) => m.kind === 'retag-control')
        .length
    ).toBeGreaterThan(0);
  });

  it('a line item added at the top is filled for its row and summed', () => {
    const result = afterEdit((doc) =>
      costsRows(doc).splice(1, 0, nativeRow(['Kickoff', '2', '100', '']))
    );
    expect(expressionOf(result, 'line_total', 'r-1')).toBe('mul(B3,C3)');
    expect(expressionOf(result, 'line_total', 'r-2')).toBe('mul(B4,C4)');
    expect(expressionOf(result, 'costs_subtotal')).toBe('sum(D2:D4)');
    expect(valueOf(result, 'costs_subtotal')).toBe('8000');
  });

  it('a deleted line item shrinks the range and moves the rows below', () => {
    const result = afterEdit((doc) => costsRows(doc).splice(1, 1));
    expect(expressionOf(result, 'line_total', 'r-2')).toBe('mul(B2,C2)');
    expect(expressionOf(result, 'costs_subtotal')).toBe('sum(D2:D2)');
    expect(expressionOf(result, 'grand_total')).toBe('sum(costs!D3:D4)');
    expect(valueOf(result, 'grand_total')).toBe('6000');
  });

  it('a deleted single cell becomes #REF!', () => {
    const result = afterEdit((doc) => costsRows(doc).splice(3, 1), {
      costs_tax: 'mul(D4,tax_rate)'
    });
    expect(expressionOf(result, 'costs_tax')).toBe('mul(#REF!,tax_rate)');
  });

  it('$ does not stop an insert from moving a reference', () => {
    const result = afterEdit(
      (doc) =>
        costsRows(doc).splice(1, 0, nativeRow(['Kickoff', '2', '100', ''])),
      { costs_tax: 'mul($D$4,tax_rate)' }
    );
    expect(expressionOf(result, 'costs_tax')).toBe('mul($D$5,tax_rate)');
  });

  it('a line item copies $ references unchanged', () => {
    const result = afterEdit(
      (doc) => costsRows(doc).splice(3, 0, nativeRow(['QA', '4', '250', ''])),
      { 'line_total|r-2': 'mul(B3,$C$3)' }
    );
    const added = result.index.occurrences.find(
      (o) => o.name === 'line_total' && o.rowId !== 'r-1' && o.rowId !== 'r-2'
    );
    expect((added?.def as any).expression).toBe('mul(B4,$C$3)');
  });

  it('leaves named formulas and an unchanged table alone', () => {
    const first = applyRules(buildCostsFixture(), {});
    const again = applyRules(first.sfdt, {
      prevValues: first.values,
      referenceAnchors: first.referenceAnchors
    });
    expect(
      again.structuralMutations.some((m) => m.kind === 'retag-control')
    ).toBe(false);
    const named = applyRules(
      (() => {
        const doc = JSON.parse(JSON.stringify(first.sfdt));
        costsRows(doc).splice(3, 0, nativeRow(['QA', '4', '250', '']));
        return doc;
      })(),
      { referenceAnchors: first.referenceAnchors }
    );
    expect(expressionOf(named, 'costs_subtotal')).toBe('sum(costs.line_total)');
  });
});

describe('the delete guard', () => {
  it('does not warn about formulas that shift past a deleted line item', () => {
    const doc = applyRules(positionalFixture(), {}).sfdt;
    const tablePath = scanBindings(doc).tables.get('costs')!.tablePath!;
    const section = Number(tablePath[1]);
    const block = Number(tablePath[3]);
    const impact = analyzeRowDeleteImpact(doc, section, block, 1, 1);
    expect(impact?.orphans).toEqual([]);
  });
});
