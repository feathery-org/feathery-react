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
  const out = await lane.call<any>('dispatch', verb, { turnId: `fr-${turn}`, editorId: 'ed', target: { type: 'envelope', id: 'env' }, input });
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
const para = (text: string, format: Record<string, unknown> = {}) => ({
  paragraphFormat: { borders: BORDERS, listFormat: {}, ...format },
  characterFormat: {},
  inlines: [{ characterFormat: {}, text }]
});
const page = (extra: Record<string, unknown> = {}) => ({ pageWidth: 612, pageHeight: 792, leftMargin: 72, rightMargin: 72, topMargin: 72, bottomMargin: 72, ...extra });
const doc = (sections: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ sections, ...extra });

describe('writes the editor re-encodes land', () => {
  it('a write elsewhere lands after the person set a paragraph line spacing by shortcut', async () => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Total'), para('Loss Payee / Additional Interest:'), para('Last')], headersFooters: {} }]));
    await lane.call('userLineSpacing', '0;1;0', 1);
    expect((await native()).sections[0].blocks[1].paragraphFormat.lineSpacingType).toBeUndefined();

    const last = await lane.call<string>('idAt', ['sections', 0, 'blocks', 2]);
    const sectionId = await lane.call<string>('idAt', ['sections', 0]);
    const { shape } = (await dispatch('read', { ids: [sectionId], children: 'stubs' })).nodes[0];
    const write = await dispatch('write', { intent: 'add a line', changes: [{ kind: 'insert_after', anchor: last, node: { kind: 'paragraph', inlines: [{ kind: 'run', text: 'New paragraph' }] } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
  });

  it.each([
    ['its style', { styles: [
      { name: 'Normal', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, next: 'Normal' },
      { name: 'Fixed', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {}, lineSpacing: 14, lineSpacingType: 'Exactly' }, characterFormat: {}, basedOn: 'Normal', next: 'Fixed' }
    ] }, 'Fixed'],
    ['the document default', { paragraphFormat: { lineSpacing: 14, lineSpacingType: 'AtLeast' } }, undefined]
  ])('a shortcut line spacing over %s spacing type lands a write elsewhere', async (_label, extra, styleName) => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Total'), para('Loss Payee', styleName ? { styleName } : {}), para('Last')], headersFooters: {} }], extra));
    await lane.call('userLineSpacing', '0;1;0', 1);
    expect((await native()).sections[0].blocks[1].paragraphFormat.lineSpacingType).toBeUndefined();

    const last = await lane.call<string>('idAt', ['sections', 0, 'blocks', 2]);
    const sectionId = await lane.call<string>('idAt', ['sections', 0]);
    const { shape } = (await dispatch('read', { ids: [sectionId], children: 'stubs' })).nodes[0];
    const write = await dispatch('write', { intent: 'add a line', changes: [{ kind: 'insert_after', anchor: last, node: { kind: 'paragraph', inlines: [{ kind: 'run', text: 'New paragraph' }] } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
    expect((await native()).sections[0].blocks[1].paragraphFormat.lineSpacingType).toBe('Multiple');
  });

  it('turning off a section page numbering restart lands', async () => {
    await lane.call('open', doc([
      { sectionFormat: page(), blocks: [para('Cover')], headersFooters: {} },
      { sectionFormat: page({ restartPageNumbering: true, pageStartingNumber: 1 }), blocks: [para('Contents')], headersFooters: {} }
    ]));
    const section = await nodeAt(['sections', 1]);

    const write = await dispatch('write', { intent: 'continue numbering', changes: [{ kind: 'set', target: { ids: [section.id] }, props: { restartPageNumbering: false } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
    expect((await native()).sections[1].sectionFormat.restartPageNumbering).toBeFalsy();
  });

  it('a text edit lands in a List Paragraph that takes its bullet from its style', async () => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Named Insured'), para('THE WATERCREST GROUP LLC', { styleName: 'List Paragraph' }), para('')], headersFooters: {} }], {
      styles: [
        { name: 'Normal', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, next: 'Normal' },
        { name: 'List Paragraph', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: { listId: 7, nsid: 223178203 } }, characterFormat: {}, basedOn: 'Normal', next: 'List Paragraph' }
      ],
      lists: [{ abstractListId: 0, levelOverrides: [], listId: 7, nsid: 223178203 }],
      abstractLists: [{ abstractListId: 0, levels: [{ characterFormat: { fontFamily: 'Symbol' }, followCharacter: 'Tab', listLevelPattern: 'Bullet', numberFormat: '', paragraphFormat: { leftIndent: 36, firstLineIndent: -18 }, restartLevel: 0, startAt: 0 }] }]
    }));
    const run = (await nodeAt(['sections', 0, 'blocks', 1])).inlines[0];

    const write = await dispatch('write', { intent: 'proper case', changes: [{ kind: 'replace', id: run.id, base: run.base, node: { id: run.id, kind: 'run', style: run.style, text: 'The Watercrest Group LLC' } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
  });

  it('a new list paragraph format lands (Hilb 7c02c3c8)', async () => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Items Needed to Bind'), para('Existing bullet', { styleName: 'List Paragraph', listFormat: { listId: 1, listLevelNumber: 0 } })], headersFooters: {} }], {
      styles: [
        { name: 'Normal', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, next: 'Normal' },
        { name: 'List Paragraph', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, basedOn: 'Normal', next: 'List Paragraph' }
      ],
      lists: [{ abstractListId: 0, levelOverrides: [], listId: 1, nsid: -126 }],
      abstractLists: [{ abstractListId: 0, levels: [{ characterFormat: { fontFamily: 'Symbol' }, followCharacter: 'Tab', listLevelPattern: 'Bullet', numberFormat: '', paragraphFormat: { leftIndent: 36, firstLineIndent: -18 }, restartLevel: 0, startAt: 0 }] }]
    }));
    const heading = await nodeAt(['sections', 0, 'blocks', 0]);
    const { shape } = await nodeAt(['sections', 0]);
    const bullet = (id: string, text: string) => ({ kind: 'insert_after', anchor: heading.id, node: { id, kind: 'paragraph', style: 'tmp:bul', inlines: [{ kind: 'run', text }] } });

    const write = await dispatch('write', { intent: 'bullets', formats: { 'tmp:bul': { styleName: 'List Paragraph', listFormat: { listId: 1, listLevelNumber: 0 } } }, changes: [bullet('tmp:b1', 'Completed Acord application'), bullet('tmp:b2', 'Completed TRIA form')] });

    expect(write).toMatchObject({ ok: true, committed: true });
  });

  it('a write result names the format ids the editor kept, so the next write can use them', async () => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Items Needed to Bind'), para('Existing bullet', { styleName: 'List Paragraph', listFormat: { listId: 1, listLevelNumber: 0 } })], headersFooters: {} }], {
      styles: [
        { name: 'Normal', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, next: 'Normal' },
        { name: 'List Paragraph', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, basedOn: 'Normal', next: 'List Paragraph' }
      ],
      lists: [{ abstractListId: 0, levelOverrides: [], listId: 1, nsid: -126 }],
      abstractLists: [{ abstractListId: 0, levels: [{ characterFormat: { fontFamily: 'Symbol' }, followCharacter: 'Tab', listLevelPattern: 'Bullet', numberFormat: '', paragraphFormat: { leftIndent: 36, firstLineIndent: -18 }, restartLevel: 0, startAt: 0 }] }]
    }));
    const heading = await nodeAt(['sections', 0, 'blocks', 0]);
    const { shape } = await nodeAt(['sections', 0]);
    const first = await dispatch('write', { intent: 'bullet', formats: { 'tmp:bul': { styleName: 'List Paragraph', listFormat: { listId: 1, listLevelNumber: 0 } } }, changes: [{ kind: 'insert_after', anchor: heading.id, node: { id: 'tmp:b1', kind: 'paragraph', style: 'tmp:bul', inlines: [{ kind: 'run', text: 'Completed Acord application' }] } }] });
    const { shape: sectionShape } = await nodeAt(['sections', 0]);
    const second = await dispatch('write', { intent: 'another', changes: [{ kind: 'insert_after', anchor: heading.id, node: { id: 'tmp:b2', kind: 'paragraph', style: first.mapping['tmp:bul'], inlines: [{ kind: 'run', text: 'Completed TRIA form' }] } }] });

    expect(second).toMatchObject({ ok: true, committed: true });
  });

  it('a font size set with its bidi size lands', async () => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Coverage'), para('Last')], headersFooters: {} }], { characterFormat: { fontSize: 11, fontSizeBidi: 11 } }));
    const run = (await nodeAt(['sections', 0, 'blocks', 0])).inlines[0];

    const write = await dispatch('write', { intent: 'smaller', changes: [{ kind: 'set', target: { ids: [run.id] }, props: { fontSize: 9, fontSizeBidi: 9 } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
    expect((await native()).sections[0].blocks[0].inlines[0].characterFormat).toMatchObject({ fontSize: 9, fontSizeBidi: 9 });
  });

  it('a line spacing tighter than single lands, which the editor cannot set itself (Hilb 2cb00732)', async () => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Named Insured'), para('Last')], headersFooters: {} }]));
    const paragraph = await nodeAt(['sections', 0, 'blocks', 0]);

    const write = await dispatch('write', { intent: 'tighter', changes: [{ kind: 'set', target: { ids: [paragraph.id] }, props: { lineSpacing: 0.93, lineSpacingType: 'Multiple' } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
    expect((await native()).sections[0].blocks[0].paragraphFormat).toMatchObject({ lineSpacing: 0.93, lineSpacingType: 'Multiple' });
  });

  it('moving every paragraph off a list of their own lands, though the editor drops the list (Hilb ef32ffbe)', async () => {
    const bullet = { characterFormat: { fontFamily: 'Symbol' }, followCharacter: 'Tab', listLevelPattern: 'Bullet', numberFormat: '', paragraphFormat: { leftIndent: 36, firstLineIndent: -18 }, restartLevel: 0, startAt: 0 };
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Binding Requirements'), para('Signed disclosure form', { listFormat: { listId: 2, listLevelNumber: 0 } }), para('Response to recommendations', { listFormat: { listId: 2, listLevelNumber: 0 } })], headersFooters: {} }], {
      styles: [
        { name: 'Normal', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, next: 'Normal' },
        { name: 'List Bullet', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: { listId: 1 } }, characterFormat: {}, basedOn: 'Normal', next: 'List Bullet' }
      ],
      lists: [{ abstractListId: 1, levelOverrides: [], listId: 1 }, { abstractListId: 2, levelOverrides: [], listId: 2 }],
      abstractLists: [{ abstractListId: 1, levels: [bullet] }, { abstractListId: 2, levels: [bullet] }]
    }));
    const items = [await nodeAt(['sections', 0, 'blocks', 1]), await nodeAt(['sections', 0, 'blocks', 2])];
    const ids = items.map((n) => n.id);

    const write = await dispatch('write', { intent: 'bullet the requirements', changes: [{ kind: 'set', target: { ids }, props: { listFormat: { listId: 1, listLevelNumber: 0 } } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
    expect((await native()).lists.map((l: any) => l.listId)).toEqual([1]);
  });

  it('a paragraph inserted beside pictures the person added lands (Hilb 25c87b7c)', async () => {
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [para('Location Schedule'), para(''), para(''), para('')], headersFooters: {} }]));
    const picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await lane.call('userInsertImage', '0;1;0', picture, 450, 337.5);
    await lane.call('userInsertImage', '0;3;0', picture, 450, 337.5);
    const anchor = await lane.call<string>('idAt', ['sections', 0, 'blocks', 3]);
    const section = await nodeAt(['sections', 0]);

    const write = await dispatch('write', { intent: 'add a banner above the picture', changes: [{ kind: 'insert_before', anchor, node: { kind: 'paragraph', inlines: [{ kind: 'run', text: 'Location #2' }] } }] });

    expect(write).toMatchObject({ ok: true, committed: true });
  });

  it.each([
    ['plain paragraph', {}, {}, {}, { bold: true }, { bold: true }, {}],
    ['highlighted paragraph style', { styleName: 'Hi' }, {}, {
      styles: [
        { name: 'Normal', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, next: 'Normal' },
        { name: 'Hi', type: 'Paragraph', paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: { highlightColor: 'Yellow' }, basedOn: 'Normal', next: 'Hi' }
      ]
    }, { bold: true }, { bold: true }, {}],
    ['paragraph with highlighted mark', {}, { highlightColor: 'Yellow' }, {}, { bold: true }, { bold: true }, { highlightColor: 'Yellow' }],
    ['whole-paragraph highlight', {}, {}, {}, { highlightColor: 'Yellow' }, { highlightColor: 'Yellow' }, { highlightColor: 'Yellow' }]
  ])('whole-paragraph formatting lands via splice on %s without clobbering mark highlight (BUG-62)', async (_label, format, markFormat, extra, props, expectedRun, expectedMark) => {
    const p0 = { ...para('Deductible: $5,000 per occurrence', format), characterFormat: markFormat };
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [p0, para('Other line')], headersFooters: {} }], extra));
    const paragraph = await nodeAt(['sections', 0, 'blocks', 0]);

    const write = await dispatch('write', { intent: 'format deductible paragraph', changes: [{ kind: 'set', target: { ids: [paragraph.id] }, props }] });

    expect(write.refusal).toBeUndefined();
    expect(write).toMatchObject({ ok: true, committed: true });
    const block = (await native()).sections[0].blocks[0];
    expect(block.inlines[0].characterFormat).toMatchObject(expectedRun);
    expect(block.characterFormat).toMatchObject(expectedMark);
  });

  it('bolding a highlighted block with a blank line, highlighting an empty paragraph, and bolding a second table-cell paragraph all land via splice', async () => {
    const blank = { paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: { highlightColor: 'Yellow' }, inlines: [] };
    const hiPara = (text: string) => ({ ...para(text), characterFormat: { highlightColor: 'Yellow' }, inlines: [{ characterFormat: { highlightColor: 'Yellow' }, text }] });
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [hiPara('Line one'), blank, hiPara('Line two')], headersFooters: {} }]));
    const ids = await Promise.all([0, 1, 2].map(async (i) => (await nodeAt(['sections', 0, 'blocks', i])).id));
    const boldBlock = await dispatch('write', { intent: 'bold highlighted block', changes: [{ kind: 'set', target: { ids }, props: { bold: true } }] });
    expect(boldBlock).toMatchObject({ ok: true, committed: true });
    expect((await native()).sections[0].blocks[1].characterFormat).toMatchObject({ bold: true, highlightColor: 'Yellow' });

    const emptyPara = { paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, inlines: [] };
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [emptyPara, para('Other line')], headersFooters: {} }]));
    const empty = await nodeAt(['sections', 0, 'blocks', 0]);
    const hiEmpty = await dispatch('write', { intent: 'highlight empty paragraph', changes: [{ kind: 'set', target: { ids: [empty.id] }, props: { highlightColor: 'Yellow' } }] });
    expect(hiEmpty).toMatchObject({ ok: true, committed: true });
    expect((await native()).sections[0].blocks[0].characterFormat).toMatchObject({ highlightColor: 'Yellow' });

    const table = {
      rows: [{ cells: [{ blocks: [para('First cell line'), para('Second cell line')], cellFormat: {} }], rowFormat: {} }],
      tableFormat: {},
      grid: [468]
    };
    await lane.call('open', doc([{ sectionFormat: page(), blocks: [table, para('After')], headersFooters: {} }]));
    const second = await nodeAt(['sections', 0, 'blocks', 0, 'rows', 0, 'cells', 0, 'blocks', 1]);
    const boldSecond = await dispatch('write', { intent: 'bold second cell paragraph', changes: [{ kind: 'set', target: { ids: [second.id] }, props: { bold: true } }] });
    expect(boldSecond).toMatchObject({ ok: true, committed: true });
    const cellBlocks = (await native()).sections[0].blocks[0].rows[0].cells[0].blocks;
    expect(cellBlocks[0].inlines[0].characterFormat.bold).toBeFalsy();
    expect(cellBlocks[1].inlines[0].characterFormat.bold).toBe(true);
  });
});
