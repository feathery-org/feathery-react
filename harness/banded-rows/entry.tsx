// Harness entry: the real DocxEditor on tables shaped like the Hilb proposal's
// (A.M. Best, Carriers Approached, Team Members, and a direct-fill table), with
// the banding rules read from the real sample .docx. Not part of the package.
import React from 'react';
import { createRoot } from 'react-dom/client';
import DocxEditor from '../../src/elements/components/DocxEditor';
import { featheryDoc } from '../../src/utils/browser';
import {
  applyTableBanding,
  readTableBanding
} from '../../src/elements/components/DocxEditor/tableBanding';
import { exportDocxSnapshot } from '../../src/elements/components/DocxEditor/useDocxEditor';
import { strFromU8, unzipSync } from 'fflate';

(globalThis as any).scriptjsLoadPromise = import('scriptjs');

const text = (t: string, white = false) => ({
  inlines: [
    {
      text: t,
      characterFormat: white ? { fontColor: '#FFFFFFFF', bold: true } : {}
    }
  ]
});
const cell = (t: string, fill?: string, white = false) => ({
  blocks: [text(t, white)],
  cellFormat: {
    preferredWidth: 110,
    preferredWidthType: 'Point',
    ...(fill
      ? { shading: { backgroundColor: fill, textureStyle: 'TextureNone' } }
      : {})
  }
});
const header = (...ts: string[]) => ({
  rowFormat: {},
  cells: ts.map((t) => cell(t, '#001B49', true))
});
const body = (fill: string | undefined, ...ts: string[]) => ({
  rowFormat: {},
  cells: ts.map((t) => cell(t, fill))
});
const table = (styleName: string | undefined, rows: any[]) => ({
  tableFormat: { ...(styleName ? { styleName } : {}), borders: {} },
  rows
});
const heading = (t: string) => ({
  inlines: [{ text: t, characterFormat: { bold: true, fontSize: 13 } }]
});

const doc = {
  sections: [
    {
      headersFooters: {},
      blocks: [
        heading('A.M. Best (HilbBandedRowsPlain)'),
        table('HilbBandedRowsPlain', [
          header('A.M. Best Rating', 'Financial Strength', 'Class'),
          body(undefined, 'A++, A+', 'Superior', 'Class I'),
          body(undefined, 'A, A-', 'Excellent', 'Class II'),
          body(undefined, 'B++, B+', 'Very Good', 'Class III'),
          body(undefined, 'B, B-', 'Good', 'Class IV'),
          body(undefined, 'C++, C+', 'Marginal', 'Class V')
        ]),
        heading('Carriers Approached (HilbBandedRowsPlain)'),
        table('HilbBandedRowsPlain', [
          header('Carrier Approached', 'Outcome', 'Notes'),
          body(undefined, 'Carrier 1', '', ''),
          body(undefined, 'Carrier 2', '', ''),
          body(undefined, 'Carrier 3', '', '')
        ]),
        heading('Team Members (TableGrid5z, lastRow=1)'),
        table('TableGrid5z', [
          header('Team Member', 'Role', 'Contact'),
          body(undefined, 'Risk Advisor', 'Lead', 'a@x'),
          body(undefined, 'Senior CM', 'CM', 'b@x'),
          body(undefined, 'Claims', 'Claims', 'c@x'),
          body(undefined, 'Last row', '', '')
        ]),
        heading('Direct fills (no style) with a Total row'),
        table(undefined, [
          header('Line', 'Premium', 'Fee'),
          body('#FFFFFF', 'Property', '100', '1'),
          body('#F5F5F5', 'GL', '200', '2'),
          body('#FFFFFF', 'Auto', '300', '3'),
          body('#F5F5F5', 'Umbrella', '400', '4'),
          body('#F2F2F2', 'Total', '1000', '10')
        ]),
        { inlines: [{ text: 'End' }] }
      ]
    }
  ]
};

const w = window as any;
w.sample = fetch('banded-rows/sample.docx').then((r) => r.arrayBuffer());

// Opening from SFDT clears banding (no .docx); apply the sample's rules once the
// document has settled, as useDocxEditor does after a .docx open.
function onEditorReady(ed: any) {
  w.ed = ed;
  const apply = async () => {
    const source = readTableBanding(await w.sample);
    w.source = source;
    w.applied = applyTableBanding(ed, source);
  };
  ed.addEventListener('documentChange', () => setTimeout(apply, 300));
  setTimeout(apply, 1500);
}

w.rowFills = (t: number) => {
  const tables = JSON.parse(w.ed.serialize()).sections[0].blocks.filter(
    (b: any) => b.rows
  );
  return tables[t].rows.map((r: any) =>
    [
      ...new Set(
        r.cells.map(
          (c: any) => c.cellFormat?.shading?.backgroundColor ?? 'empty'
        )
      )
    ].join('|')
  );
};
w.exportXml = async () => {
  const blob = await exportDocxSnapshot(w.ed);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return {
    document: strFromU8(files['word/document.xml']),
    styles: strFromU8(files['word/styles.xml'])
  };
};

createRoot(featheryDoc().getElementById('root') as HTMLElement).render(
  <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
    <DocxEditor
      source={{ sfdt: JSON.stringify(doc) }}
      fileName='banded'
      onEditorReady={onEditorReady}
      onSave={() => undefined}
    />
  </div>
);

w.exportBase64 = async () => {
  const bytes = new Uint8Array(
    await (await exportDocxSnapshot(w.ed)).arrayBuffer()
  );
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
};
