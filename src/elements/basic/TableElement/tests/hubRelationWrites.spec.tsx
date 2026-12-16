import { act, renderHook, waitFor } from '@testing-library/react';
import { useHubTableSource } from '../useHubTableSource';
import { _clearShownHubRecords } from '../../../../utils/shownHubRecords';

const schema = {
  hubs: [
    {
      id: 'hub1',
      key: 'people',
      label_field_id: 'hf1',
      fields: [
        {
          id: 'hf1',
          key: 'name',
          type: 'text',
          required: false,
          unique: false
        },
        {
          id: 'hf2',
          key: 'household',
          type: 'relation',
          required: false,
          unique: false,
          relation_target_hub: 'hub-households',
          relation_many: false
        },
        {
          id: 'hf3',
          key: 'advisors',
          type: 'relation',
          required: false,
          unique: false,
          relation_target_hub: 'hub-advisors',
          relation_many: true
        }
      ]
    }
  ]
};

const entries = [
  {
    id: 'entry1',
    data: { name: 'Alice' },
    relations: {
      household: { items: [{ id: 'h1', label: 'Smith' }], count: 1 },
      advisors: {
        items: [
          { id: 'a1', label: 'Ann' },
          { id: 'a2', label: 'Ben' }
        ],
        count: 2
      }
    }
  }
];

const HOUSEHOLD = '__hub_table1_household';
const ADVISORS = '__hub_table1_advisors';
const NAME = '__hub_table1_name';

const mountSource = async (properties: Record<string, any> = {}) => {
  const dataHubAction = jest.fn(({ operation }: any) =>
    Promise.resolve(
      operation === 'get'
        ? entries
        : operation === 'create'
        ? { id: 'entry-new', data: { name: 'Cara' } }
        : { updated: 1 }
    )
  );
  // Built once: the source reloads whenever its client changes identity.
  const element = {
    id: 'table1',
    properties: { columns: [], hub_id: 'hub1', ...properties }
  };
  const client = {
    dataHubAction,
    getHubSchemas: () => Promise.resolve(schema)
  };
  const hook = renderHook(() =>
    useHubTableSource({ element, client, formId: 'form', enabled: true })
  );
  await waitFor(() => expect(hook.result.current.entryIds).toEqual(['entry1']));
  await waitFor(() =>
    expect(Object.keys(hook.result.current.relationFields)).toHaveLength(2)
  );
  const writes = () =>
    dataHubAction.mock.calls
      .map(([options]) => options)
      .filter(({ operation }: any) => operation !== 'get');
  return { hook, writes, dataHubAction };
};

describe('relation links through the hub table source', () => {
  afterEach(() => _clearShownHubRecords());

  it('describes each relation column and leaves it writable for the host', async () => {
    const { hook } = await mountSource();
    expect(hook.result.current.relationFields).toEqual({
      [HOUSEHOLD]: { hubId: 'hub-households', many: false },
      [ADVISORS]: { hubId: 'hub-advisors', many: true }
    });
    // The person's grid still cannot edit a relation cell.
    expect(hook.result.current.readOnlyKeys.has(HOUSEHOLD)).toBe(true);
    expect(hook.result.current.hostReadOnlyKeys.has(HOUSEHOLD)).toBe(false);
  });

  it('keeps a relation the builder marked read-only closed to the host', async () => {
    const { hook } = await mountSource({ readonly_hub_fields: ['hf2'] });
    expect(hook.result.current.hostReadOnlyKeys.has(HOUSEHOLD)).toBe(true);
    expect(hook.result.current.hostReadOnlyKeys.has(ADVISORS)).toBe(false);
  });

  it('replaces a single-side link and sends it apart from data', async () => {
    const { hook, writes } = await mountSource();
    let shown = '';
    act(() => {
      shown = hook.result.current.stageLinks(0, HOUSEHOLD, [
        { id: 'h2', label: 'Jones' }
      ]);
      hook.result.current.handleCellsEdit([
        { fieldKey: HOUSEHOLD, rowIndex: 0, value: shown }
      ]);
    });

    expect(shown).toBe('Jones');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      operation: 'update',
      where: [{ entryId: 'entry1' }],
      data: {},
      relations: { household: ['h2'] }
    });
    expect(hook.result.current.hubFieldValues[HOUSEHOLD]).toEqual(['Jones']);
    expect(hook.result.current.rowLinks[0].household).toEqual([
      { id: 'h2', label: 'Jones' }
    ]);
  });

  it('sends a many-side change as what to add and what to remove', async () => {
    const { hook, writes } = await mountSource();
    act(() => {
      const shown = hook.result.current.stageLinks(0, ADVISORS, [
        { id: 'a2', label: 'Ben' },
        { id: 'a3', label: 'Cy' }
      ]);
      hook.result.current.handleCellsEdit([
        { fieldKey: ADVISORS, rowIndex: 0, value: shown }
      ]);
    });

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].relations).toEqual({
      advisors: { add: ['a3'], remove: ['a1'] }
    });
  });

  it('creates a new row with its data and its links together', async () => {
    const { hook, writes } = await mountSource();
    act(() => hook.result.current.handleInsertRow(0));
    act(() => {
      const shown = hook.result.current.stageLinks(0, HOUSEHOLD, [
        { id: 'h1', label: 'Smith' }
      ]);
      hook.result.current.handleCellsEdit([
        { fieldKey: NAME, rowIndex: 0, value: 'Cara' },
        { fieldKey: HOUSEHOLD, rowIndex: 0, value: shown }
      ]);
    });

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      operation: 'create',
      data: { name: 'Cara' },
      relations: { household: ['h1'] }
    });
    expect(writes()[0].data).not.toHaveProperty('household');
  });

  it('writes no link for a relation cell the host did not stage', async () => {
    const { hook, writes } = await mountSource();
    act(() => {
      hook.result.current.handleCellsEdit([
        { fieldKey: HOUSEHOLD, rowIndex: 0, value: 'Smith' },
        { fieldKey: NAME, rowIndex: 0, value: 'Alicia' }
      ]);
    });

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].data).toEqual({ name: 'Alicia' });
    expect(writes()[0]).not.toHaveProperty('relations');
  });

  it('puts the old links back when the Hub refuses the write', async () => {
    const { hook, dataHubAction } = await mountSource();
    dataHubAction.mockImplementationOnce(() =>
      Promise.reject(new Error('Link refused'))
    );
    act(() => {
      const shown = hook.result.current.stageLinks(0, HOUSEHOLD, [
        { id: 'h2', label: 'Jones' }
      ]);
      hook.result.current.handleCellsEdit([
        { fieldKey: HOUSEHOLD, rowIndex: 0, value: shown }
      ]);
    });

    await waitFor(() =>
      expect(hook.result.current.cellErrors[`0:${HOUSEHOLD}`]).toBe(
        'Link refused'
      )
    );
    expect(hook.result.current.hubFieldValues[HOUSEHOLD]).toEqual(['Smith']);
    expect(hook.result.current.rowLinks[0].household).toEqual([
      { id: 'h1', label: 'Smith' }
    ]);
  });

  it('drops staged targets when the edit is discarded', async () => {
    const { hook, writes } = await mountSource();
    act(() => {
      hook.result.current.stageLinks(0, HOUSEHOLD, [
        { id: 'h2', label: 'Smith' }
      ]);
      hook.result.current.discardNewRows();
      // A later save sends every column, the relation cell showing its old label.
      hook.result.current.handleCellsEdit([
        { fieldKey: HOUSEHOLD, rowIndex: 0, value: 'Smith' },
        { fieldKey: NAME, rowIndex: 0, value: 'Alicia' }
      ]);
    });

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).not.toHaveProperty('relations');
  });
});
