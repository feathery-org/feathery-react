import { EngineLane, startEngineLane } from './headless/engineLane';

let lane: EngineLane;
beforeAll(async () => {
  lane = await startEngineLane();
}, 600000);
afterAll(async () => {
  await lane?.close();
});

let turn = 0;
const dispatch = async (verb: string, input: unknown): Promise<any> => {
  turn += 1;
  const out = await lane.call<any>('dispatch', verb, { turnId: `tf-${turn}`, editorId: 'ed', target: { type: 'envelope', id: 'env' }, input });
  if (out.status !== 'ok') throw new Error(JSON.stringify(out));
  if (verb === 'write' && out.result.ok) await lane.call('finishTurn');
  return out.result;
};
const nodeAt = async (path: Array<string | number>): Promise<any> => {
  const id = await lane.call<string>('idAt', path);
  return (await dispatch('read', { ids: [id] })).nodes[0];
};
const native = async () => JSON.parse(await lane.call<string>('serialize'));

const BORDERS = { top: {}, left: {}, right: {}, bottom: {}, horizontal: {}, vertical: {} };
const para = (text: string) => ({ paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, inlines: text ? [{ characterFormat: {}, text }] : [] });
const cell = (text: string, width: number) => ({ blocks: [para(text)], cellFormat: { preferredWidth: width, preferredWidthType: 'Point', cellWidth: width, columnSpan: 1, rowSpan: 1 } });
const row = (texts: string[], rowFormat: Record<string, unknown>, width: number) => ({ rowFormat: { allowBreakAcrossPages: true, isHeader: false, ...rowFormat }, cells: texts.map((t) => cell(t, width)) });
const tableDoc = (rowFormat: Record<string, unknown>, width = 234) =>
  JSON.stringify({
    sections: [
      {
        sectionFormat: { pageWidth: 612, pageHeight: 792, leftMargin: 72, rightMargin: 72, topMargin: 72, bottomMargin: 72 },
        blocks: [
          para('Marketing Summary'),
          { tableFormat: width === 234 ? { preferredWidth: 468, preferredWidthType: 'Point', tableAlignment: 'Left' } : { preferredWidthType: 'Auto', tableAlignment: 'Left' }, grid: [width, width], columnCount: 2, rows: [row(['Carrier', 'Status'], rowFormat, width), row(['Acme Mutual', 'Quoted'], rowFormat, width)] },
          para('')
        ],
        headersFooters: {}
      }
    ]
  });

describe('table format writes land', () => {
  it.each([
    ['a height with its type on the rows', 'rows', { height: 16, heightType: 'AtLeast' }, { height: 24, heightType: 'Exactly' }],
    ['a height with its type on their shared format entry', 'format', { height: 16, heightType: 'Exactly' }, { height: 28, heightType: 'AtLeast' }],
    ['only the height type', 'rows', { height: 24, heightType: 'AtLeast' }, { heightType: 'Exactly' }],
    ['a height with its type on automatic rows', 'rows', { heightType: 'Auto' }, { height: 24, heightType: 'AtLeast' }],
    ['automatic height', 'rows', { height: 24, heightType: 'Exactly' }, { heightType: 'Auto', height: 0 }]
  ])('a row %s lands at the intended height and one Undo restores it (Hilb 28e61ae5)', async (_label, via, before, props) => {
    await lane.call('open', tableDoc(before));
    const rows = [await nodeAt(['sections', 0, 'blocks', 1, 'rows', 0]), await nodeAt(['sections', 0, 'blocks', 1, 'rows', 1])];
    const ids = rows.map((r) => r.id);
    const entry = { id: rows[0].style, referrers: 2 };
    const { base } = (await dispatch('read', { ids, formats: 'all' })).formats[entry.id];
    const change =
      via === 'rows'
        ? { scope: { ids }, target: { ids, shape: Object.fromEntries(rows.map((r) => [r.id, r.shape])) } }
        : { scope: { ids: [], formats: [entry] }, target: { formatId: entry.id, base, referrers: 2 } };

    const write = await dispatch('write', { intent: 'even rows', scope: change.scope, changes: [{ kind: 'set', target: change.target, props }] });

    expect(write).toMatchObject({ ok: true, committed: true });
    const landed = expect.objectContaining({ ...before, ...props });
    expect((await native()).sections[0].blocks[1].rows.map((r: any) => r.rowFormat)).toEqual([landed, landed]);

    await lane.call('clickToolbar', 'Undo');
    const restored = expect.objectContaining(before);
    expect((await native()).sections[0].blocks[1].rows.map((r: any) => r.rowFormat)).toEqual([restored, restored]);
  });

  it.each([
    ['fills a full-width table, every column narrowing alike', 234, 156],
    ['in a narrower table takes its neighbour\'s width, as Word does', 100, 100]
  ])('a column of cells written with no width %s (Hilb ffe07950)', async (_label, width, landed) => {
    await lane.call('open', tableDoc({}, width));
    const rows = [await nodeAt(['sections', 0, 'blocks', 1, 'rows', 0]), await nodeAt(['sections', 0, 'blocks', 1, 'rows', 1])];
    const lastCells = rows.map((r) => r.cells[1].id);
    const newCell = (text: string) => ({ kind: 'cell', style: 'tmp:auto', blocks: [{ kind: 'paragraph', inlines: [{ kind: 'run', text }] }] });

    const write = await dispatch('write', {
      intent: 'add a location column',
      scope: { ids: lastCells },
      formats: { 'tmp:auto': { preferredWidthType: 'Auto', columnSpan: 1, rowSpan: 1 } },
      changes: rows.map((r, i) => ({ kind: 'insert_after', anchor: lastCells[i], container: r.shape, node: newCell(i ? 'Main Street' : 'Location') }))
    });

    expect(write).toMatchObject({ ok: true, committed: true });
    const widths = (await native()).sections[0].blocks[1].rows.map((r: any) => r.cells.map((c: any) => [c.cellFormat.preferredWidth, c.cellFormat.preferredWidthType]));
    expect(widths).toEqual([0, 1].map(() => [0, 1, 2].map(() => [landed, 'Point'])));
  });
  it('a column of cells written with no width beside a title cell spanning the table lines up with the columns below', async () => {
    const spanned = (text: string, span: number, width: number) => ({ blocks: [para(text)], cellFormat: { preferredWidth: width, preferredWidthType: 'Point', cellWidth: width, columnSpan: span, rowSpan: 1 } });
    const bodyRow = (texts: string[]) => ({ rowFormat: { allowBreakAcrossPages: true, isHeader: false }, cells: texts.map((t, i) => cell(t, i ? 100 : 200)) });
    await lane.call(
      'open',
      JSON.stringify({
        sections: [
          {
            sectionFormat: { pageWidth: 612, pageHeight: 792, leftMargin: 72, rightMargin: 72, topMargin: 72, bottomMargin: 72 },
            blocks: [
              para('Schedule'),
              { tableFormat: { preferredWidthType: 'Auto', tableAlignment: 'Left' }, grid: [200, 100, 100], columnCount: 3, rows: [{ rowFormat: { allowBreakAcrossPages: true, isHeader: false }, cells: [spanned('Property', 3, 400)] }, bodyRow(['Carrier', 'Status', 'Premium']), bodyRow(['Acme', 'Quoted', '$500'])] },
              para('')
            ],
            headersFooters: {}
          }
        ]
      })
    );
    const rows = await Promise.all([0, 1, 2].map((r) => nodeAt(['sections', 0, 'blocks', 1, 'rows', r])));
    const lastCells = rows.map((r) => r.cells[r.cells.length - 1].id);
    const newCell = (text: string) => ({ kind: 'cell', style: 'tmp:auto', blocks: [{ kind: 'paragraph', inlines: [{ kind: 'run', text }] }] });

    const write = await dispatch('write', {
      intent: 'add a location column',
      scope: { ids: lastCells },
      formats: { 'tmp:auto': { preferredWidthType: 'Auto', columnSpan: 1, rowSpan: 1 } },
      changes: rows.map((r, i) => ({ kind: 'insert_after', anchor: lastCells[i], container: r.shape, node: newCell(i ? 'Main Street' : '') }))
    });

    expect(write).toMatchObject({ ok: true, committed: true });
    const widths = (await native()).sections[0].blocks[1].rows.map((r: any) => r.cells.map((c: any) => c.cellFormat.preferredWidth));
    expect(widths).toEqual([[374.4, 93.6], [187.2, 93.6, 93.6, 93.6], [187.2, 93.6, 93.6, 93.6]]);
  });
});
