// Restriping after manual row edits (see tableBanding.ts), against the REAL
// Editor from the node_modules mirror: tables shaded cell by cell, as Robin and
// the Hilb proposal templates write them, through row inserts at the top,
// middle and end, a row delete, a column insert, and undo/redo.
import {
  cell,
  destroyRealDocumentEditor,
  docWith,
  makeRealDocumentEditor,
  para,
  row,
  textRun
} from './bindings/tests/realEditorHarness';
import { installTableColumnInsertFix } from './tableColumnInsertFix';
import { installTableBanding } from './tableBanding';

const NAVY = '001B49';
const GRAY = 'F5F5F5';
const WHITE = 'FFFFFF';
const TOTAL = 'F2F2F2';
const NONE = 'none';
const BOOT_TIMEOUT = 30000;

const filled = (text: string, fill?: string) => ({
  ...cell(para(textRun(text))),
  cellFormat: fill
    ? { shading: { backgroundColor: `#${fill}`, textureStyle: 'TextureNone' } }
    : {}
});
const fillRow = (fill: string | undefined, ...texts: string[]) =>
  row(...texts.map((t) => filled(t, fill)));
const docWithTable = (rows: unknown[]) =>
  docWith(
    para(textRun('Heading')),
    { tableFormat: {}, rows },
    para(textRun('End'))
  );

/** A fill as the tests compare it: `RRGGBB`, or `none`. */
function fillOf(raw: unknown): string {
  if (typeof raw !== 'string') return NONE;
  const v = raw.trim().replace(/^#/, '').toUpperCase();
  if (!v || v === 'EMPTY' || (v.length === 8 && v.endsWith('00'))) return NONE;
  return v.slice(0, 6);
}

const tableRows = (ed: any): any[] =>
  JSON.parse(ed.serialize()).sections[0].blocks[1].rows;
/** Each row's fill (a single value when the row is uniform). */
const rowFills = (ed: any) =>
  tableRows(ed).map((r: any) => {
    const fills = r.cells.map((c: any) =>
      fillOf(c.cellFormat?.shading?.backgroundColor)
    );
    return fills.every((f: string) => f === fills[0]) ? fills[0] : fills;
  });
const firstTexts = (ed: any) =>
  tableRows(ed).map((r: any) =>
    (r.cells[0].blocks?.[0]?.inlines ?? []).map((i: any) => i.text).join('')
  );

function selectCell(ed: any, rowIndex: number, cellIndex = 0) {
  const offset = `0;1;${rowIndex};${cellIndex};0;0`;
  ed.selection.select(offset, offset);
}

const alternating = (count: number, first: string, second: string) =>
  Array.from({ length: count }, (_, i) => (i % 2 ? second : first));

let ed: any;
const open = (rows: unknown[]) => ed.open(JSON.stringify(docWithTable(rows)));

beforeAll(() => {
  ed = makeRealDocumentEditor(docWithTable([fillRow(NAVY, 'x')]));
  installTableColumnInsertFix(ed);
  installTableBanding(ed);
}, BOOT_TIMEOUT);
afterAll(() => destroyRealDocumentEditor(ed));

describe('white/gray rows with a Total row', () => {
  const rows = () => [
    fillRow(NAVY, 'Member', 'Role'),
    fillRow(WHITE, 'A', '1'),
    fillRow(GRAY, 'B', '2'),
    fillRow(WHITE, 'C', '3'),
    fillRow(GRAY, 'D', '4'),
    fillRow(TOTAL, 'Total', '10')
  ];
  const expectStriped = (bodyRows: number) =>
    expect(rowFills(ed)).toEqual([
      NAVY,
      ...alternating(bodyRows, WHITE, GRAY),
      TOTAL
    ]);
  beforeEach(() => open(rows()));

  it.each([
    [
      'at the top (above the first body row)',
      1,
      true,
      ['', 'A', 'B', 'C', 'D']
    ],
    ['at the top (below the header)', 0, false, ['', 'A', 'B', 'C', 'D']],
    ['in the middle', 2, false, ['A', 'B', '', 'C', 'D']],
    [
      'at the end (below the last body row)',
      4,
      false,
      ['A', 'B', 'C', 'D', '']
    ],
    ['at the end (above the Total row)', 5, true, ['A', 'B', 'C', 'D', '']]
  ])('restripes after inserting a row %s', (_label, at, above, body) => {
    selectCell(ed, at);
    ed.editor.insertRow(above, 1);
    expect(firstTexts(ed)).toEqual(['Member', ...body, 'Total']);
    expectStriped(5);
  });

  it('restripes after inserting several rows', () => {
    selectCell(ed, 2);
    ed.editor.insertRow(false, 3);
    expectStriped(7);
  });

  it('restripes after deleting a row', () => {
    selectCell(ed, 2);
    ed.editor.deleteRow();
    expect(firstTexts(ed)).toEqual(['Member', 'A', 'C', 'D', 'Total']);
    expectStriped(3);
  });

  it('gives an inserted column the fill of each row', () => {
    selectCell(ed, 3, 1);
    ed.editor.insertColumn(false, 1);
    expect(tableRows(ed)[0].cells).toHaveLength(3);
    expectStriped(4);
  });

  it('keeps the stripe through undo and redo', () => {
    selectCell(ed, 1);
    ed.editor.insertRow(true, 1);
    ed.editorHistory.undo();
    expect(firstTexts(ed)).toEqual(['Member', 'A', 'B', 'C', 'D', 'Total']);
    expectStriped(4);
    ed.editorHistory.redo();
    expectStriped(5);
    selectCell(ed, 3);
    ed.editor.insertRow(false, 1);
    expectStriped(6);
  });
});

describe('edits at the header and totals rows', () => {
  it('deleting the header row keeps the body stripe in step', () => {
    open([
      fillRow(NAVY, 'H', 'x'),
      ...alternating(4, WHITE, GRAY).map((f, i) => fillRow(f, `${i}`, 'x'))
    ]);
    selectCell(ed, 0);
    ed.editor.deleteRow();
    expect(rowFills(ed)).toEqual(alternating(4, WHITE, GRAY));
  });

  it('a row inserted above the header leaves the header and body alone', () => {
    open([
      fillRow(NAVY, 'H', 'x'),
      ...alternating(4, WHITE, GRAY).map((f, i) => fillRow(f, `${i}`, 'x'))
    ]);
    selectCell(ed, 0);
    ed.editor.insertRow(true, 1);
    expect(rowFills(ed)).toEqual([NAVY, NAVY, ...alternating(4, WHITE, GRAY)]);
  });

  it('a gray totals row out of step keeps its fill when a row goes below it', () => {
    // Body W G W G, then a gray Total where the stripe would put white.
    open([
      fillRow(NAVY, 'H', 'x'),
      ...alternating(4, WHITE, GRAY).map((f, i) => fillRow(f, `${i}`, 'x')),
      fillRow(GRAY, 'Total', 'x')
    ]);
    selectCell(ed, 5);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([
      NAVY,
      ...alternating(4, WHITE, GRAY),
      GRAY,
      GRAY
    ]);
  });
});

describe('only an exact two-fill stripe is restriped', () => {
  it('two unflagged navy rows over the stripe: not a 2-fill stripe, left to Syncfusion', () => {
    open([
      fillRow(NAVY, 'Title', 'x'),
      fillRow(NAVY, 'H', 'x'),
      ...alternating(6, WHITE, GRAY).map((f, i) => fillRow(f, `${i}`, 'x'))
    ]);
    selectCell(ed, 3);
    ed.editor.insertRow(false, 1);
    // Syncfusion's copy; no body row is painted navy.
    expect(rowFills(ed)).toEqual([
      NAVY,
      NAVY,
      WHITE,
      GRAY,
      GRAY,
      WHITE,
      GRAY,
      WHITE,
      GRAY
    ]);
  });

  it('a row inserted below a flagged header is a striped body row', () => {
    const flagged = {
      ...fillRow(NAVY, 'H', 'x'),
      rowFormat: { isHeader: true }
    };
    open([
      flagged,
      ...alternating(4, undefined, GRAY).map((f, i) => fillRow(f, `${i}`, 'x'))
    ]);
    selectCell(ed, 0);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([NAVY, ...alternating(5, NONE, GRAY)]);
    expect(tableRows(ed).map((r: any) => !!r.rowFormat?.isHeader)).toEqual([
      true,
      ...Array(5).fill(false)
    ]);
  });

  it('a section-heading row mid-table: left to Syncfusion', () => {
    open([
      fillRow(NAVY, 'H', 'x'),
      fillRow(WHITE, 'A', 'x'),
      fillRow(GRAY, 'B', 'x'),
      fillRow(NAVY, 'Section', 'x'),
      ...alternating(4, WHITE, GRAY).map((f, i) => fillRow(f, `${i}`, 'x'))
    ]);
    selectCell(ed, 4);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([
      NAVY,
      WHITE,
      GRAY,
      NAVY,
      WHITE,
      WHITE,
      GRAY,
      WHITE,
      GRAY
    ]);
  });

  it('section headings every two rows (an exact 3-cycle): left to Syncfusion', () => {
    open(
      [0, 1, 2].flatMap((n) => [
        fillRow(NAVY, `Section ${n}`, 'x'),
        fillRow(WHITE, `${n}a`, 'x'),
        fillRow(GRAY, `${n}b`, 'x')
      ])
    );
    selectCell(ed, 1);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([
      NAVY,
      WHITE,
      WHITE,
      GRAY,
      NAVY,
      WHITE,
      GRAY,
      NAVY,
      WHITE,
      GRAY
    ]);
  });

  it('two highlighted rows near the bottom: left to Syncfusion', () => {
    const YELLOW = 'FFFF00';
    open([
      fillRow(NAVY, 'H', 'x'),
      ...alternating(6, WHITE, GRAY).map((f, i) => fillRow(f, `${i}`, 'x')),
      fillRow(YELLOW, 'Y1', 'x'),
      fillRow(YELLOW, 'Y2', 'x')
    ]);
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([
      NAVY,
      WHITE,
      GRAY,
      GRAY,
      WHITE,
      GRAY,
      WHITE,
      GRAY,
      YELLOW,
      YELLOW
    ]);
  });
});

describe('left alone', () => {
  const striped = () => [
    fillRow(NAVY, 'H', 'x'),
    ...alternating(4, WHITE, GRAY).map((f, i) => fillRow(f, `${i}`, 'x'))
  ];

  it('while track changes is on (fills are not tracked)', () => {
    open(striped());
    ed.enableTrackChanges = true;
    try {
      selectCell(ed, 2);
      ed.editor.insertRow(false, 1);
      expect(rowFills(ed)).toEqual([NAVY, WHITE, GRAY, GRAY, WHITE, GRAY]);
    } finally {
      ed.enableTrackChanges = false;
    }
  });

  it('a table with a vertically merged cell', () => {
    const rows: any[] = striped();
    rows[1] = {
      ...rows[1],
      cells: [
        {
          ...rows[1].cells[0],
          cellFormat: { ...rows[1].cells[0].cellFormat, rowSpan: 2 }
        },
        rows[1].cells[1]
      ]
    };
    rows[2] = { ...rows[2], cells: [rows[2].cells[1]] };
    open(rows);
    selectCell(ed, 3);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed).slice(3)).toEqual([WHITE, WHITE, GRAY]);
  });
});

it('a flagged row in the middle of the body counts as a body row', () => {
  const flag = (r: any) => ({ ...r, rowFormat: { isHeader: true } });
  open([
    flag(fillRow(NAVY, 'H', 'x')),
    fillRow(WHITE, 'A', 'x'),
    fillRow(GRAY, 'B', 'x'),
    flag(fillRow(WHITE, 'C', 'x')),
    fillRow(GRAY, 'D', 'x'),
    fillRow(WHITE, 'E', 'x'),
    fillRow(GRAY, 'F', 'x')
  ]);
  selectCell(ed, 1);
  ed.editor.insertRow(false, 1);
  expect(rowFills(ed)).toEqual([NAVY, ...alternating(7, WHITE, GRAY)]);
});

describe('a selection from a nested table into its outer table', () => {
  it('restripes the outer table, the one Syncfusion edits', () => {
    const nested = {
      tableFormat: {},
      rows: [fillRow(undefined, 'n1'), fillRow(undefined, 'n2')]
    };
    const withNested = {
      ...filled('A', WHITE),
      blocks: [nested, para(textRun('A'))]
    };
    open([
      fillRow(NAVY, 'H', 'x'),
      row(withNested, filled('1', WHITE)),
      fillRow(GRAY, 'B', 'x'),
      fillRow(WHITE, 'C', 'x'),
      fillRow(GRAY, 'D', 'x')
    ]);
    // From the nested table's first cell out to the outer row of 'C'.
    ed.selection.select('0;1;1;0;0;0;0;0;0', '0;1;3;0;0;0');
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([NAVY, ...alternating(5, WHITE, GRAY)]);
  });
});

describe('a table split across pages', () => {
  it('restripes rows on every page, keeping the Total row', () => {
    // Tall rows, so the table runs over several pages without text metrics.
    const tall = (r: any) => ({
      ...r,
      rowFormat: { height: 100, heightType: 'Exactly' }
    });
    const body = 20;
    open(
      [
        fillRow(NAVY, 'H', 'x'),
        ...alternating(body, WHITE, GRAY).map((f, i) =>
          fillRow(f, `${i}`, 'x')
        ),
        fillRow(TOTAL, 'Total', 'x')
      ].map(tall)
    );
    selectCell(ed, 2);
    const table = ed.selection.start.paragraph.associatedCell.ownerTable;
    const pages = table.getSplitWidgets();
    expect(pages.length).toBeGreaterThan(1);
    // The premise of the bug: rowIndex restarts on each page.
    expect(pages[1].childWidgets[0].rowIndex).toBe(0);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([
      NAVY,
      ...alternating(body + 1, WHITE, GRAY),
      TOTAL
    ]);
  });
});

describe('Hilb shape: unfilled/gray rows under a navy header', () => {
  it('restripes a long table', () => {
    open([
      fillRow(NAVY, 'Rating', 'Class'),
      ...['A', 'B', 'C', 'D', 'E', 'F'].map((t, i) =>
        fillRow(i % 2 ? GRAY : undefined, t, 'x')
      )
    ]);
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([NAVY, ...alternating(7, NONE, GRAY)]);
  });

  it('restripes a four-row body (two full cycles)', () => {
    open([
      fillRow(NAVY, 'Carrier', 'Outcome'),
      ...[1, 2, 3, 4].map((n) =>
        fillRow(n % 2 ? undefined : GRAY, `Carrier ${n}`, '')
      )
    ]);
    selectCell(ed, 1);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([NAVY, ...alternating(5, NONE, GRAY)]);
  });
});

describe('tables left as they are', () => {
  it('one highlighted row is not a stripe', () => {
    open([
      fillRow(NAVY, 'H', 'x'),
      fillRow(undefined, 'A', 'x'),
      fillRow('FFFF00', 'B', 'x'),
      fillRow(undefined, 'C', 'x'),
      fillRow(undefined, 'D', 'x')
    ]);
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    // Syncfusion's own behavior: the new row copies its neighbor.
    expect(rowFills(ed)).toEqual([NAVY, NONE, 'FFFF00', 'FFFF00', NONE, NONE]);
  });

  it('a table with no fills', () => {
    open([
      fillRow(undefined, 'A', 'x'),
      fillRow(undefined, 'B', 'x'),
      fillRow(undefined, 'C', 'x')
    ]);
    selectCell(ed, 1);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([NONE, NONE, NONE, NONE]);
  });

  it('a body shorter than two full cycles (three rows)', () => {
    open([
      fillRow(NAVY, 'H', 'x'),
      fillRow(undefined, 'A', 'x'),
      fillRow(GRAY, 'B', 'x'),
      fillRow(undefined, 'C', 'x')
    ]);
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([NAVY, NONE, GRAY, GRAY, NONE]);
  });
});

describe('without installTableBanding', () => {
  let plain: any;
  beforeAll(() => {
    plain = makeRealDocumentEditor(
      docWithTable([
        fillRow(NAVY, 'Member', 'Role'),
        fillRow(WHITE, 'A', '1'),
        fillRow(GRAY, 'B', '2'),
        fillRow(WHITE, 'C', '3')
      ])
    );
  }, BOOT_TIMEOUT);
  afterAll(() => destroyRealDocumentEditor(plain));

  it('documents the upstream bug: a new row copies its neighbor, two grays in a row', () => {
    selectCell(plain, 2);
    plain.editor.insertRow(false, 1);
    expect(rowFills(plain)).toEqual([NAVY, WHITE, GRAY, GRAY, WHITE]);
  });

  it('installs once', () => {
    installTableBanding(plain);
    const patched = plain.editorModule.insertRow;
    installTableBanding(plain);
    expect(plain.editorModule.insertRow).toBe(patched);
  });
});
