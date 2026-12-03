import { formulaReferences, HIGHLIGHT_COLORS } from '../formulaHighlights';
import { formulaOccurrences, scanBindings } from '../core/sfdtAdapter';
import { buildCostsFixture } from '../core/tests/fixtures/costsFixture';

const COSTS_BLOCK = 2;

function setup(name: string) {
  const sfdt = buildCostsFixture();
  const index = scanBindings(sfdt);
  const formula = formulaOccurrences(index, name)[0];
  if (!formula) throw new Error(`fixture has no ${name}`);
  return { sfdt, index, formula };
}

describe('formula reference highlights', () => {
  it('outlines a row formula’s inputs in its own row, one color each', () => {
    const { sfdt, index, formula } = setup('line_total');
    const refs = formulaReferences(
      sfdt,
      index,
      formula,
      'mul(quantity, unit_cost)'
    );
    expect(refs.map((r) => r.text)).toEqual(['quantity', 'unit_cost']);
    expect(refs.map((r) => r.color)).toEqual(HIGHLIGHT_COLORS.slice(0, 2));
    for (const ref of refs) {
      expect(ref.areas).toHaveLength(1);
      expect(ref.areas[0]).toMatchObject({
        kind: 'cell',
        block: COSTS_BLOCK,
        row: 1
      });
    }
  });

  it('outlines every row for a column aggregate', () => {
    const { sfdt, index, formula } = setup('costs_subtotal');
    const [ref] = formulaReferences(
      sfdt,
      index,
      formula,
      'sum(costs.line_total)'
    );
    expect(ref.areas.map((a) => a.kind === 'cell' && a.row)).toEqual([1, 2]);
  });

  it('outlines a positional range as one block, and end as the last row', () => {
    const { sfdt, index, formula } = setup('costs_subtotal');
    const refs = formulaReferences(
      sfdt,
      index,
      formula,
      'sum(costs!D2:D3, costs!B2:end)'
    );
    expect(refs[0].areas[0]).toEqual({
      kind: 'grid',
      section: 0,
      block: COSTS_BLOCK,
      top: 1,
      bottom: 2,
      left: 3,
      right: 3
    });
    expect(refs[1].areas[0]).toMatchObject({ top: 1, left: 1, right: 1 });
    expect(refs[1].areas[0]).not.toMatchObject({ bottom: 1 });
  });

  it('marks where each reference sits so the bar can color it', () => {
    const { sfdt, index, formula } = setup('costs_subtotal');
    const expression = 'sum(costs!D2:D3, 1.5, costs!D2:D3)';
    const refs = formulaReferences(sfdt, index, formula, expression);
    expect(refs).toHaveLength(2);
    expect(expression.slice(refs[0].start, refs[0].end)).toBe('costs!D2:D3');
    // The same reference twice keeps one color, like Excel.
    expect(refs[1].color).toBe(refs[0].color);
  });

  it('keeps working on a half-typed draft', () => {
    const { sfdt, index, formula } = setup('costs_subtotal');
    const refs = formulaReferences(sfdt, index, formula, 'sum(costs!D2:D3, ');
    expect(refs).toHaveLength(1);
  });
});
