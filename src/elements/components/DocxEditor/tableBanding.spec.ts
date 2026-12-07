// Banded rows (see tableBanding.ts), against the REAL Editor from the
// node_modules mirror: a style-banded table (HilbBandedRows, as the Hilb
// proposal templates use) and a direct-fill table, through row inserts at the
// top, middle and end, a row delete and a column insert, then a Word export.
import JSZip from 'jszip';
import { strToU8, zipSync } from 'fflate';
import {
  cell,
  destroyRealDocumentEditor,
  docWith,
  makeRealDocumentEditor,
  para,
  row,
  textRun
} from './bindings/tests/realEditorHarness';
import { exportDocxSnapshot } from './useDocxEditor';
import { installTableColumnInsertFix } from './tableColumnInsertFix';
import {
  applyTableBanding,
  installTableBanding,
  normalizeFill,
  readTableBanding
} from './tableBanding';

const NAVY = '001B49';
const GRAY = 'F5F5F5';
const WHITE = 'FFFFFF';
const TOTAL = 'F2F2F2';
const NONE = 'none';
const BOOT_TIMEOUT = 30000;

const W =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

const filled = (text: string, fill?: string) => ({
  ...cell(para(textRun(text))),
  cellFormat: fill
    ? { shading: { backgroundColor: `#${fill}`, textureStyle: 'TextureNone' } }
    : {}
});
const fillRow = (fill: string | undefined, ...texts: string[]) =>
  row(...texts.map((t) => filled(t, fill)));

const tableBlock = (styleName: string | undefined, rows: unknown[]) => ({
  tableFormat: styleName ? { styleName } : {},
  rows
});
const docWithTable = (styleName: string | undefined, rows: unknown[]) =>
  docWith(
    para(textRun('Heading')),
    tableBlock(styleName, rows),
    para(textRun('End'))
  );

// --- The .docx the style-banded document was opened from --------------------

const BANDED_STYLES = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles ${W}>
  <w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/></w:style>
  <w:style w:type="table" w:customStyle="1" w:styleId="HilbBandedRows">
    <w:name w:val="Hilb Banded Rows"/><w:basedOn w:val="TableNormal"/>
    <w:tblPr><w:tblStyleRowBandSize w:val="1"/></w:tblPr>
    <w:tcPr><w:vAlign w:val="bottom"/></w:tcPr>
    <w:tblStylePr w:type="band2Horz"><w:tblPr/><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F5F5F5"/></w:tcPr></w:tblStylePr>
  </w:style>
</w:styles>`;

const sourceDocx = (rowCount: number, look: string) => {
  const rows = Array.from(
    { length: rowCount },
    () => '<w:tr><w:tc><w:p/></w:tc></w:tr>'
  ).join('');
  return zipSync({
    'word/styles.xml': strToU8(BANDED_STYLES),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>` +
        '<w:p/><w:tbl><w:tblPr><w:tblStyle w:val="HilbBandedRows"/>' +
        `<w:tblLook ${look}/></w:tblPr><w:tblGrid/>${rows}</w:tbl><w:p/>` +
        '</w:body></w:document>'
    )
  });
};
const HEADER_LOOK =
  'w:val="0420" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"';

// --- Reading the editor -------------------------------------------------------

const tableRows = (ed: any): any[] =>
  JSON.parse(ed.serialize()).sections[0].blocks[1].rows;
/** Each row's fill (a single value when the row is uniform). */
const rowFills = (ed: any) =>
  tableRows(ed).map((r: any) => {
    const fills = r.cells.map((c: any) =>
      normalizeFill(c.cellFormat?.shading?.backgroundColor)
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

async function unzipXml(blob: Blob) {
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  const zip = await JSZip.loadAsync(bytes);
  return {
    document: (await zip.file('word/document.xml')?.async('string')) ?? '',
    styles: (await zip.file('word/styles.xml')?.async('string')) ?? ''
  };
}

// =============================================================================

describe('style-banded table (HilbBandedRows, firstRow header)', () => {
  // Header + 4 body rows. The import gives body cells no fill: the band color
  // lives only in the table style.
  const bandedDoc = () =>
    docWithTable('HilbBandedRows', [
      fillRow(NAVY, 'Coverage', 'Limit'),
      fillRow(undefined, 'A', '1'),
      fillRow(undefined, 'B', '2'),
      fillRow(undefined, 'C', '3'),
      fillRow(undefined, 'D', '4')
    ]);

  let ed: any;
  const open = (doc = bandedDoc(), look = HEADER_LOOK) => {
    ed.open(JSON.stringify(doc));
    const rowCount = doc.sections[0].blocks[1].rows.length;
    applyTableBanding(ed, readTableBanding(sourceDocx(rowCount, look)));
  };
  /** Header navy, then body rows none/gray/none/gray... */
  const expectBanded = (bodyRows: number) =>
    expect(rowFills(ed)).toEqual([NAVY, ...alternating(bodyRows, NONE, GRAY)]);

  beforeAll(() => {
    ed = makeRealDocumentEditor(bandedDoc());
    installTableColumnInsertFix(ed);
    installTableBanding(ed);
  }, BOOT_TIMEOUT);
  afterAll(() => destroyRealDocumentEditor(ed));
  beforeEach(() => open());

  it('reads band2Horz, its band size and the table look from the .docx', () => {
    const source = readTableBanding(sourceDocx(5, HEADER_LOOK));
    const style = source?.styles.get('HilbBandedRows');
    expect(style).toMatchObject({
      band1: undefined,
      band2: GRAY,
      rowBandSize: 1
    });
    expect(source?.styles.get('Hilb Banded Rows')).toBe(style);
    expect(source?.tables[0].look).toMatchObject({
      firstRow: true,
      lastRow: false,
      noHBand: false
    });
  });

  it('paints the bands on open, skipping the header row', () => {
    expectBanded(4);
  });

  it.each([
    [
      'at the top (above the first body row)',
      1,
      true,
      ['', 'A', 'B', 'C', 'D']
    ],
    ['in the middle', 2, false, ['A', 'B', '', 'C', 'D']],
    ['at the end', 4, false, ['A', 'B', 'C', 'D', '']]
  ])('re-bands after inserting a row %s', (_label, at, above, body) => {
    selectCell(ed, at);
    ed.editor.insertRow(above, 1);
    expect(firstTexts(ed)).toEqual(['Coverage', ...body]);
    expectBanded(5);
  });

  it('re-bands after deleting a row', () => {
    selectCell(ed, 2);
    ed.editor.deleteRow();
    expect(firstTexts(ed)).toEqual(['Coverage', 'A', 'C', 'D']);
    expectBanded(3);
  });

  it('gives an inserted column the band of each row', () => {
    selectCell(ed, 2, 1);
    ed.editor.insertColumn(false, 1);
    expect(tableRows(ed)[0].cells).toHaveLength(3);
    expectBanded(4);
  });

  it('keeps a cell with its own fill, and a Total row', () => {
    open(
      docWithTable('HilbBandedRows', [
        fillRow(NAVY, 'Coverage', 'Limit'),
        row(filled('A', 'FFFF00'), filled('1')),
        fillRow(undefined, 'B', '2'),
        fillRow(TOTAL, 'Total', '3')
      ])
    );
    selectCell(ed, 1);
    ed.editor.insertRow(true, 1);
    const fills = rowFills(ed);
    expect(fills[0]).toBe(NAVY);
    // The new first body row copied A's cells, yellow fill included (direct
    // shading is the cell's own); A moves to a gray band but keeps its yellow.
    expect(fills[1]).toEqual(['FFFF00', NONE]);
    expect(fills[2]).toEqual(['FFFF00', GRAY]);
    expect(fills[3]).toBe(NONE);
    expect(fills[4]).toBe(TOTAL);
  });

  it('handles bands the import already flattened into the cells', () => {
    open(
      docWithTable('HilbBandedRows', [
        fillRow(NAVY, 'Coverage', 'Limit'),
        fillRow(undefined, 'A', '1'),
        fillRow(GRAY, 'B', '2'),
        fillRow(undefined, 'C', '3')
      ])
    );
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    expectBanded(4);
  });

  it('leaves the bands off when tblLook has noHBand="1"', () => {
    open(bandedDoc(), 'w:firstRow="1" w:lastRow="0" w:noHBand="1"');
    expect(rowFills(ed)).toEqual([NAVY, NONE, NONE, NONE, NONE]);
  });

  it('skips the last row when tblLook has lastRow="1"', () => {
    open(bandedDoc(), 'w:firstRow="1" w:lastRow="1" w:noHBand="0"');
    expect(rowFills(ed)).toEqual([NAVY, NONE, GRAY, NONE, NONE]);
  });

  it('undo and redo keep the bands', () => {
    selectCell(ed, 1);
    ed.editor.insertRow(true, 1);
    ed.editorHistory.undo();
    expect(firstTexts(ed)).toEqual(['Coverage', 'A', 'B', 'C', 'D']);
    expectBanded(4);
    ed.editorHistory.redo();
    expectBanded(5);
    // And the table is still banded after undo swapped in a cloned table.
    selectCell(ed, 3);
    ed.editor.insertRow(false, 1);
    expectBanded(6);
  });

  it('round-trips tblStyle, tblLook and the band style through the Word export', async () => {
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    const { document, styles } = await unzipXml(await exportDocxSnapshot(ed));

    const table = document.match(/<w:tbl>[\s\S]*<\/w:tbl>/)?.[0] ?? '';
    expect(table).toMatch(
      /<w:tblStyle w:val="(HilbBandedRows|Hilb Banded Rows)"\/>/
    );
    expect(table).toMatch(/<w:tblLook [^>]*w:firstRow="1"/);
    expect(table).toMatch(/<w:tblLook [^>]*w:noHBand="0"/);
    expect(table).toMatch(/<w:tblLook [^>]*w:lastRow="0"/);
    // Band colors are the style's, not pinned onto cells; the header keeps its own.
    expect(table).not.toMatch(/w:fill="F5F5F5"/i);
    expect(table).toMatch(/w:fill="001B49"/i);
    expect(styles).toMatch(
      /<w:style [^>]*w:type="table"[^>]*>[\s\S]*?<w:tblStylePr w:type="band2Horz">[\s\S]*?w:fill="F5F5F5"/
    );
    expect(styles).toMatch(/<w:tblStyleRowBandSize w:val="1"\/>/);
  });
});

describe('direct-fill alternating table', () => {
  // Navy header, white/gray body rows, and a Total row.
  const directDoc = () =>
    docWithTable(undefined, [
      fillRow(NAVY, 'Member', 'Role'),
      fillRow(WHITE, 'A', '1'),
      fillRow(GRAY, 'B', '2'),
      fillRow(WHITE, 'C', '3'),
      fillRow(GRAY, 'D', '4'),
      fillRow(TOTAL, 'Total', '10')
    ]);
  const expectAlternating = (bodyRows: number) =>
    expect(rowFills(ed)).toEqual([
      NAVY,
      ...alternating(bodyRows, WHITE, GRAY),
      TOTAL
    ]);

  let ed: any;
  beforeAll(() => {
    ed = makeRealDocumentEditor(directDoc());
    installTableColumnInsertFix(ed);
    installTableBanding(ed);
  }, BOOT_TIMEOUT);
  afterAll(() => destroyRealDocumentEditor(ed));
  beforeEach(() => {
    ed.open(JSON.stringify(directDoc()));
    applyTableBanding(ed, null);
  });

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
  ])('re-alternates after inserting a row %s', (_label, at, above, body) => {
    selectCell(ed, at);
    ed.editor.insertRow(above, 1);
    expect(firstTexts(ed)).toEqual(['Member', ...body, 'Total']);
    expectAlternating(5);
  });

  it('re-alternates after inserting several rows', () => {
    selectCell(ed, 2);
    ed.editor.insertRow(false, 3);
    expectAlternating(7);
  });

  it('handles a two-row body', () => {
    ed.open(
      JSON.stringify(
        docWithTable(undefined, [
          fillRow(NAVY, 'Member', 'Role'),
          fillRow(WHITE, 'A', '1'),
          fillRow(GRAY, 'B', '2'),
          fillRow(TOTAL, 'Total', '3')
        ])
      )
    );
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    expectAlternating(3);
  });

  it('re-alternates after deleting a row', () => {
    selectCell(ed, 2);
    ed.editor.deleteRow();
    expect(firstTexts(ed)).toEqual(['Member', 'A', 'C', 'D', 'Total']);
    expectAlternating(3);
  });

  it('gives an inserted column the fill of each row', () => {
    selectCell(ed, 3, 1);
    ed.editor.insertColumn(false, 1);
    expect(tableRows(ed)[0].cells).toHaveLength(3);
    expectAlternating(4);
  });

  it('leaves a table whose rows do not alternate alone', () => {
    const custom = [NAVY, 'FFFF00', 'FFFF00', 'CCFFCC'];
    ed.open(
      JSON.stringify(
        docWithTable(
          undefined,
          custom.map((fill, i) => fillRow(fill, `R${i}`, 'x'))
        )
      )
    );
    selectCell(ed, 1);
    ed.editor.insertRow(false, 1);
    // Syncfusion's own behavior: the new row copies its neighbor.
    expect(rowFills(ed)).toEqual([
      NAVY,
      'FFFF00',
      'FFFF00',
      'FFFF00',
      'CCFFCC'
    ]);
  });

  it('exports direct fills as direct shading (no tblLook rewrite)', async () => {
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    const { document } = await unzipXml(await exportDocxSnapshot(ed));
    expect(document).toMatch(/w:fill="F5F5F5"/i);
    expect(document).not.toMatch(/<w:tblLook /);
  });
});

describe('without installTableBanding', () => {
  let ed: any;
  beforeAll(() => {
    ed = makeRealDocumentEditor(
      docWithTable(undefined, [
        fillRow(NAVY, 'Member', 'Role'),
        fillRow(WHITE, 'A', '1'),
        fillRow(GRAY, 'B', '2'),
        fillRow(WHITE, 'C', '3')
      ])
    );
  }, BOOT_TIMEOUT);
  afterAll(() => destroyRealDocumentEditor(ed));

  it('documents the upstream bug: a new row copies its neighbor, two grays in a row', () => {
    selectCell(ed, 2);
    ed.editor.insertRow(false, 1);
    expect(rowFills(ed)).toEqual([NAVY, WHITE, GRAY, GRAY, WHITE]);
  });

  it('installs once', () => {
    installTableBanding(ed);
    const patched = ed.editorModule.insertRow;
    installTableBanding(ed);
    expect(ed.editorModule.insertRow).toBe(patched);
  });
});
