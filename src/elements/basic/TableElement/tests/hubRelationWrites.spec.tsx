import { act, renderHook, waitFor } from '@testing-library/react';
import { fieldValues } from '../../../../utils/init';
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

const mountSource = async (properties: Record<string, unknown> = {}) => {
  const dataHubAction = jest.fn(({ operation }: { operation: string }) =>
    Promise.resolve(
      operation === 'get'
        ? entries
        : operation === 'create'
        ? { id: 'entry-new', data: { name: 'Cara' } }
        : {
            updated: 1,
            relations: {
              household: { items: [{ id: 'h2', label: 'Jones' }], count: 1 }
            }
          }
    )
  );
  // Built once: the source reloads whenever its client changes identity.
  const element = {
    id: 'table1',
    properties: {
      columns: [],
      display_mode: 'spreadsheet',
      enable_editing: true,
      hub_id: 'hub1',
      ...properties
    }
  };
  const client = {
    dataHubAction,
    searchHubRelationOptions: async () => ({ results: [] }),
    getHubSchemas: jest.fn(async () => schema)
  };
  const hook = renderHook(() =>
    useHubTableSource({ element, client, formId: 'form', enabled: true })
  );
  await waitFor(() => expect(hook.result.current.entryIds).toEqual(['entry1']));
  await waitFor(() =>
    expect(Object.keys(hook.result.current.relations.columns)).toHaveLength(2)
  );
  const writes = () =>
    dataHubAction.mock.calls
      .map(([options]) => options)
      .filter(({ operation }) => operation !== 'get');
  return { hook, writes, dataHubAction, getHubSchemas: client.getHubSchemas };
};

const replacement = {
  fieldKey: HOUSEHOLD,
  rowIndex: 0,
  value: {
    kind: 'relation' as const,
    added: [{ id: 'h2', label: 'Jones' }],
    removed: ['h1']
  }
};
const name = { fieldKey: NAME, rowIndex: 0, value: 'Cara' };

describe('relation links through the hub table source', () => {
  afterEach(() => {
    _clearShownHubRecords();
    Reflect.deleteProperty(fieldValues, 'selected');
  });

  it('sends a replacement apart from scalar data and displays the confirmed links', async () => {
    const { hook, writes } = await mountSource();
    act(() => hook.result.current.handleCellsEdit([replacement]));
    await waitFor(() => expect(hook.result.current.saving).toBe(false));
    expect(writes()).toEqual([
      {
        operation: 'update',
        hubId: 'hub1',
        where: [{ entryId: 'entry1' }],
        relations: { household: { add: ['h2'], remove: ['h1'] } }
      }
    ]);
    expect(hook.result.current.hubFieldValues[HOUSEHOLD]).toEqual(['Jones']);
    expect(hook.result.current.relations.state(0, HOUSEHOLD).cell).toEqual({
      items: [{ id: 'h2', label: 'Jones' }],
      count: 1
    });
  });

  it('sends only the added and removed ids on a many-side edit', async () => {
    const { hook, writes } = await mountSource();
    act(() =>
      hook.result.current.handleCellsEdit([
        {
          fieldKey: ADVISORS,
          rowIndex: 0,
          value: {
            kind: 'relation',
            added: [{ id: 'a3', label: 'Cy' }],
            removed: ['a1']
          }
        }
      ])
    );
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({
      relations: { advisors: { add: ['a3'], remove: ['a1'] } }
    });
  });

  it('never turns display text into a link, even if it matches a saved label', async () => {
    const { hook, writes } = await mountSource();
    act(() =>
      hook.result.current.handleCellsEdit([
        name,
        { fieldKey: HOUSEHOLD, rowIndex: 0, value: 'Smith' }
      ])
    );
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toMatchObject({ data: { name: 'Cara' } });
    expect(writes()[0]).not.toHaveProperty('relations');
  });

  it('rolls back a rejected link without losing an unrelated queued edit', async () => {
    const { hook, writes, dataHubAction } = await mountSource();
    dataHubAction
      .mockRejectedValueOnce(new Error('Link refused'))
      .mockResolvedValueOnce({
        updated: 1,
        relations: { household: entries[0].relations.household }
      });
    act(() => {
      hook.result.current.handleCellsEdit([replacement]);
      hook.result.current.handleCellsEdit([name]);
    });
    await waitFor(() => expect(hook.result.current.saving).toBe(false));
    expect(writes()).toHaveLength(2);
    expect(writes()[1]).not.toHaveProperty('relations');
    expect(hook.result.current.cellErrors['0:' + HOUSEHOLD]).toBe(
      'Link refused'
    );
    expect(hook.result.current.relations.state(0, HOUSEHOLD).cell).toEqual(
      entries[0].relations.household
    );
    expect(hook.result.current.hubFieldValues[NAME]).toEqual(['Cara']);
  });

  it('does not replay a dropped link if its row is restored after a refused delete', async () => {
    const { hook, writes, dataHubAction } = await mountSource();
    dataHubAction.mockRejectedValueOnce(new Error('Delete refused'));
    act(() => {
      hook.result.current.handleCellsEdit([replacement]);
      hook.result.current.handleDeleteRow(0);
    });
    await waitFor(() => expect(hook.result.current.saving).toBe(false));
    expect(hook.result.current.entryIds).toEqual(['entry1']);
    act(() => hook.result.current.handleCellsEdit([name]));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[0].operation).toBe('delete');
    expect(writes()[1]).not.toHaveProperty('relations');
  });

  it('keeps known relation defaults after a failed same-hub schema refresh', async () => {
    const { hook, writes, getHubSchemas } = await mountSource({
      hidden_hub_fields: ['hf2'],
      row_defaults: [{ hub_field_id: 'hf2', source: 'static', value: 'h1' }]
    });
    getHubSchemas.mockRejectedValueOnce(new Error('Unavailable'));
    act(() => hook.result.current.refetch());
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => hook.result.current.handleInsertRow(0));
    act(() => hook.result.current.handleCellsEdit([name]));
    await waitFor(() => expect(hook.result.current.saving).toBe(false));
    expect(writes()).toMatchObject([
      { operation: 'create', relations: { household: ['h1'] } }
    ]);
  });

  it('does not treat a cached schema as proof of deletion after a failed refresh', async () => {
    const { hook, writes, getHubSchemas } = await mountSource({
      row_defaults: [{ hub_field_id: 'gone', source: 'static', value: 'x' }]
    });
    getHubSchemas.mockRejectedValueOnce(new Error('Unavailable'));
    act(() => hook.result.current.refetch());
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => hook.result.current.handleInsertRow(0));
    act(() => hook.result.current.handleCellsEdit([name]));
    await waitFor(() => expect(hook.result.current.saving).toBe(false));
    expect(writes()).toHaveLength(0);
    expect(hook.result.current.entryIds[0]).toBeNull();
  });

  it.each([true, false])(
    'creates after a defaulted column is removed (editable relations %s)',
    async (editable) => {
      const { hook, writes } = await mountSource({
        hidden_hub_fields: editable ? [] : ['hf2', 'hf3'],
        row_defaults: [
          {
            hub_field_id: 'gone',
            hub_field_key: 'old',
            source: 'static',
            value: 'x'
          }
        ]
      });
      expect(hook.result.current.relationsEnabled).toBe(editable);
      act(() => hook.result.current.handleInsertRow(0));
      act(() => hook.result.current.handleCellsEdit([name]));
      await waitFor(() =>
        expect(hook.result.current.entryIds[0]).toBe('entry-new')
      );
      expect(writes()[0]).toMatchObject({
        operation: 'create',
        data: { name: 'Cara' }
      });
      expect(writes()[0]).not.toHaveProperty('data.old');
    }
  );

  it.each([true, false])(
    'keeps the locked default on create retry and omits it on update (editable relations %s)',
    async (editable) => {
      Object.assign(fieldValues, { selected: 'h1' });
      const { hook, writes, dataHubAction } = await mountSource({
        hidden_hub_fields: editable ? ['hf2'] : ['hf2', 'hf3'],
        row_defaults: [
          { hub_field_id: 'hf2', source: 'field', field_key: 'selected' }
        ]
      });
      expect(hook.result.current.relationsEnabled).toBe(editable);
      act(() => hook.result.current.handleInsertRow(0));
      Object.assign(fieldValues, { selected: 'h9' });
      dataHubAction.mockRejectedValueOnce(new Error('Invalid name'));
      act(() =>
        hook.result.current.handleCellsEdit([{ ...name, value: 'Car' }])
      );
      await waitFor(() => expect(hook.result.current.saving).toBe(false));
      expect(hook.result.current.entryIds[0]).toBeNull();
      act(() => hook.result.current.handleCellsEdit([name]));
      await waitFor(() =>
        expect(hook.result.current.entryIds[0]).toBe('entry-new')
      );
      Object.assign(fieldValues, { selected: 'h3' });
      act(() =>
        hook.result.current.handleCellsEdit([{ ...name, value: 'Carla' }])
      );
      await waitFor(() => expect(writes()).toHaveLength(3));
      expect(writes()).toEqual([
        {
          hubId: 'hub1',
          operation: 'create',
          data: { name: 'Car' },
          relations: { household: ['h1'] }
        },
        {
          hubId: 'hub1',
          operation: 'create',
          data: { name: 'Cara' },
          relations: { household: ['h1'] }
        },
        {
          hubId: 'hub1',
          operation: 'update',
          where: [{ entryId: 'entry-new' }],
          data: { name: 'Carla' }
        }
      ]);
    }
  );
});
