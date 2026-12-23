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
  const out = await lane.call<any>('dispatch', verb, { turnId: `si-${turn}`, editorId: 'ed', target: { type: 'envelope', id: 'env' }, input });
  if (out.status !== 'ok') throw new Error(JSON.stringify(out));
  if (verb === 'write' && out.result.ok) await lane.call('finishTurn');
  return out.result;
};

const BORDERS = { top: {}, left: {}, right: {}, bottom: {}, horizontal: {}, vertical: {} };
const para = (text: string) => ({ paragraphFormat: { borders: BORDERS, listFormat: {} }, characterFormat: {}, inlines: [{ characterFormat: {}, text }] });
const page = { pageWidth: 612, pageHeight: 792, leftMargin: 72, rightMargin: 72, topMargin: 72, bottomMargin: 72 };

it('a new section written without headers and footers lands', async () => {
  await lane.call('open', JSON.stringify({ sections: [{ sectionFormat: page, blocks: [para('Property'), para('Last')], headersFooters: {} }] }));
  const sid = await lane.call<string>('idAt', ['sections', 0]);
  const root = (await dispatch('read', { ids: ['root'] })).nodes[0];
  const section = (await dispatch('read', { ids: [sid], children: 'stubs' })).nodes[0];

  const write = await dispatch('write', {
    intent: 'Add an Umbrella section.',
    scope: { ids: [] },
    changes: [{
      kind: 'insert_after',
      anchor: sid,
      container: root.shape,
      node: { kind: 'section', style: section.style, blocks: [{ kind: 'paragraph', inlines: [{ kind: 'run', text: 'Umbrella' }] }] }
    }]
  });

  if (!write.ok) throw new Error(JSON.stringify(write).slice(0, 1500));
  expect(write).toMatchObject({ ok: true, committed: true });
});
