import {
  columnLetters,
  insertReference,
  rangeReference,
  tableAtBlock
} from '../rangeReference';
import { scanBindings } from '../core/sfdtAdapter';
import { buildCostsFixture } from '../core/tests/fixtures/costsFixture';

// The fixture's body: two paragraphs, then the marker-wrapped costs table.
const COSTS_BLOCK = 2;

function setup() {
  const sfdt = buildCostsFixture();
  const index = scanBindings(sfdt);
  const costs = tableAtBlock(sfdt, index, 0, COSTS_BLOCK);
  if (!costs) throw new Error('fixture has no table at block 2');
  return { sfdt, index, costs };
}

const at = (row: number, col: number) => ({
  section: 0,
  block: COSTS_BLOCK,
  row,
  col
});

describe('picking a range', () => {
  it('names columns like a spreadsheet', () => {
    expect(columnLetters(0)).toBe('A');
    expect(columnLetters(25)).toBe('Z');
    expect(columnLetters(26)).toBe('AA');
  });

  it('finds the marked table behind its content control wrapper', () => {
    const { costs } = setup();
    expect(costs.tableId).toBe('costs');
    expect(costs.rowCount).toBeGreaterThan(3);
  });

  it('reads prose as no table', () => {
    const { sfdt, index } = setup();
    expect(tableAtBlock(sfdt, index, 0, 0)).toBeNull();
  });

  it('writes rows 2-7 of one column as a block in its own table', () => {
    const { sfdt, index } = setup();
    const picked = rangeReference({
      sfdt,
      index,
      ownTableId: 'costs',
      start: at(1, 3),
      end: at(2, 3)
    });
    expect(picked).toEqual({ reference: 'D2:D3', cellCount: 2 });
  });

  it('qualifies a range picked in another table', () => {
    const { sfdt, index } = setup();
    const picked = rangeReference({
      sfdt,
      index,
      ownTableId: null,
      start: at(2, 1),
      end: at(1, 1)
    });
    expect(picked?.reference).toBe('costs!B2:B3');
  });

  it('reads a single column down to the last row as end', () => {
    const { sfdt, index, costs } = setup();
    const picked = rangeReference({
      sfdt,
      index,
      ownTableId: 'costs',
      start: at(1, 3),
      end: at(costs.rowCount - 1, 3)
    });
    expect(picked?.reference).toBe('D2:end');
  });

  it('writes one cell without a range', () => {
    const { sfdt, index } = setup();
    const picked = rangeReference({
      sfdt,
      index,
      ownTableId: 'costs',
      start: at(1, 1),
      end: at(1, 1)
    });
    expect(picked).toEqual({ reference: 'B2', cellCount: 1 });
  });

  it('refuses a selection that leaves the table', () => {
    const { sfdt, index } = setup();
    const picked = rangeReference({
      sfdt,
      index,
      ownTableId: 'costs',
      start: at(1, 1),
      end: { section: 0, block: 0, row: 0, col: 0 }
    });
    expect(picked).toBeNull();
  });
});

describe('inserting a picked reference', () => {
  it('goes straight after an opening bracket', () => {
    expect(insertReference('sum(', 4, 'D2:D7', null).draft).toBe('sum(D2:D7');
  });

  it('adds a comma after another value, so columns 1, 4 and 7 chain', () => {
    let draft = 'sum(';
    for (const reference of ['A2:A9', 'D2:D9', 'G2:G9'])
      draft = insertReference(draft, draft.length, reference, null).draft;
    expect(draft).toBe('sum(A2:A9, D2:D9, G2:G9');
  });

  it('replaces what the same drag inserted as it grows', () => {
    const first = insertReference('sum()', 4, 'D2:D3', null);
    const grown = insertReference(first.draft, first.end, 'D2:D7', first);
    expect(grown.draft).toBe('sum(D2:D7)');
  });
});
