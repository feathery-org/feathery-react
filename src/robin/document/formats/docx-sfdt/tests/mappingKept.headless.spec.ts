import * as fs from 'fs';
import * as path from 'path';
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
  const out = await lane.call<any>('dispatch', verb, { turnId: `mk-${turn}`, editorId: 'ed', target: { type: 'envelope', id: 'env' }, input });
  if (out.status !== 'ok') throw new Error(JSON.stringify(out));
  if (verb === 'write' && out.result.ok) await lane.call('finishTurn');
  return out.result;
};
const strip = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(strip)
    : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v as object).filter(([k]) => !['id', 'base', 'shape', 'usedBy', 'derived'].includes(k)).map(([k, x]) => [k, strip(x)]))
    : v;

it("a write doesn't hand back a format the document doesn't hold", async () => {
  await lane.call('open', fs.readFileSync(path.join(__dirname, 'corpus', 'flagship-v4b.sfdt.json'), 'utf8'));
  const tableId = await lane.call<string>('idAt', ['sections', 3, 'blocks', 10, 'blocks', 0]);
  const table = (await dispatch('read', { ids: [tableId] })).nodes[0];
  const rows = table.rows as any[];
  const newRow = (style: string) => {
    const row = strip(rows[2]) as any;
    for (const cell of row.cells) cell.style = style;
    return row;
  };

  const first = await dispatch('write', {
    intent: 'Add a line.',
    scope: { ids: [] },
    formats: { 'tmp:body': { verticalAlignment: 'Center' } },
    changes: [{ kind: 'insert_after', anchor: rows[1].id, container: table.shape, node: newRow('tmp:body') }]
  });
  if (!first.ok) throw new Error(JSON.stringify(first).slice(0, 1200));

  expect(first.mapping).toEqual({});
});
