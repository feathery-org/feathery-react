import { act, renderHook, waitFor } from '@testing-library/react';
import { fieldValues } from '../../../../utils/init';
import {
  hubFilterFieldValues,
  hubFilterList,
  hubFilterWhere,
  useHubTableSource
} from '../useHubTableSource';
import type { HubFilter } from '../useHubTableSource';

const HUB_COLUMNS = [
  {
    name: 'Account',
    field_id: '',
    field_type: '',
    field_key: '',
    hub_field_id: 'hf1',
    hub_field_key: 'account'
  }
];

const equalsFilter: HubFilter = {
  hub_field_id: 'hf1',
  hub_field_key: 'account',
  operator: 'equals',
  field_id: 'hidden-1',
  field_type: 'hidden',
  field_key: 'account_id'
};

const inFilter: HubFilter = {
  ...equalsFilter,
  operator: 'in',
  field_id: 'hidden-2',
  field_key: 'account_ids'
};

const element = (filters: HubFilter[]) => ({
  id: 'table1',
  properties: { columns: HUB_COLUMNS, hub_id: 'hub1', hub_filters: filters }
});

describe('hubFilterWhere', () => {
  test('resolves each filter to a hub API condition on the form field value', () => {
    expect(
      hubFilterWhere([equalsFilter, inFilter], null, {
        account_id: 'acme',
        account_ids: 'acme, globex,,'
      })
    ).toEqual([
      { fieldId: 'account', value: 'acme' },
      { fieldId: 'account', operator: 'in', value: ['acme', 'globex'] }
    ]);
  });

  // Mirror test_form_scope.py without requiring a backend checkout.
  test.each<
    [string, HubFilter['operator'], unknown, Record<string, unknown>[]]
  >([
    [
      'array blanks',
      'in',
      ['NORDEN', '', null],
      [{ operator: 'in', value: ['NORDEN'] }]
    ],
    [
      'comma string',
      'in',
      'NORDEN, MISSING,,',
      [{ operator: 'in', value: ['NORDEN', 'MISSING'] }]
    ],
    [
      'zero and false',
      'in',
      [0, false, ''],
      [{ operator: 'in', value: [0, false] }]
    ],
    ['missing value', 'equals', undefined, []],
    ['empty input', 'equals', '', []],
    ['valueless empty', 'is_empty', undefined, [{ operator: 'is_empty' }]],
    ['valueless filled', 'is_filled', undefined, [{ operator: 'is_filled' }]],
    ['deleted column', 'equals', 'NORDEN', []],
    ['renamed key', 'equals', 'NORDEN', [{ value: 'NORDEN' }]]
  ])('matches Robin conditions for %s', (name, operator, value, expected) => {
    const column = {
      id: 'hf1',
      key: 'transition',
      type: 'text',
      required: false,
      unique: false
    };
    const schema =
      name === 'deleted column'
        ? [{ ...column, id: 'other', key: 'other' }]
        : [column];
    const filter = {
      ...equalsFilter,
      operator,
      hub_field_key: name === 'renamed key' ? 'old_transition' : 'transition'
    };
    const inputs = value === undefined ? {} : { account_id: value };
    expect(hubFilterWhere([filter], schema, inputs)).toEqual(
      expected.map((condition) => ({ fieldId: 'transition', ...condition }))
    );
  });

  test('an empty field drops its filter, so the table shows all rows', () => {
    expect(hubFilterWhere([equalsFilter], null, {})).toEqual([]);
    expect(hubFilterWhere([equalsFilter], null, { account_id: '' })).toEqual(
      []
    );
    expect(hubFilterWhere([inFilter], null, { account_ids: ' , ' })).toEqual(
      []
    );
    // Other filters still apply while one is empty.
    expect(
      hubFilterWhere([equalsFilter, inFilter], null, { account_ids: 'a' })
    ).toEqual([{ fieldId: 'account', operator: 'in', value: ['a'] }]);
  });

  test('a filter without a form field is skipped', () => {
    const orphan = { ...equalsFilter, field_key: undefined };
    expect(hubFilterWhere([orphan], null, { account_id: 'x' })).toEqual([]);
    expect(hubFilterWhere(undefined, null, {})).toEqual([]);
  });

  test('sends every operator, omitting the default one and binding no field for emptiness tests', () => {
    const op = (operator: any, field_key = 'account_id') =>
      ({ ...equalsFilter, operator, field_key } as HubFilter);
    expect(
      hubFilterWhere(
        [
          op('not_equals'),
          op('contains'),
          op('greater_than'),
          op('not_in', 'account_ids'),
          { ...op('is_empty'), field_key: undefined, field_id: '' },
          op('is_filled')
        ],
        null,
        { account_id: '5', account_ids: 'a,b' }
      )
    ).toEqual([
      { fieldId: 'account', operator: 'not_equals', value: '5' },
      { fieldId: 'account', operator: 'contains', value: '5' },
      { fieldId: 'account', operator: 'greater_than', value: '5' },
      { fieldId: 'account', operator: 'not_in', value: ['a', 'b'] },
      { fieldId: 'account', operator: 'is_empty' },
      { fieldId: 'account', operator: 'is_filled' }
    ]);
    // Emptiness tests do not depend on any form field value.
    expect(hubFilterWhere([op('is_empty')], null, {})).toEqual([
      { fieldId: 'account', operator: 'is_empty' }
    ]);
  });

  test('hubFilterList reads lists as-is and single values as comma-separated', () => {
    expect(hubFilterList(['NORDEN', '', null])).toEqual(['NORDEN']);
    expect(hubFilterList([0, false, ''])).toEqual([0, false]);
    expect(hubFilterList(['a', '', null, 'b'])).toEqual(['a', 'b']);
    expect(hubFilterList('a,b , c')).toEqual(['a', 'b', 'c']);
    expect(hubFilterList(7)).toEqual([7]);
    expect(hubFilterList('')).toEqual([]);
    expect(hubFilterList(undefined)).toEqual([]);
  });
});

describe('useHubTableSource row filters', () => {
  const client = (dataHubAction: jest.Mock) => ({ dataHubAction } as any);

  afterEach(() => {
    delete (fieldValues as any).account_id;
    delete (fieldValues as any).account_ids;
  });

  test('sends the resolved where clause with the read and omits it when unfiltered', async () => {
    Object.assign(fieldValues, { account_id: 'acme' });
    const dataHubAction = jest.fn(() => Promise.resolve([]));
    const filtered = element([equalsFilter]);
    const filteredClient = client(dataHubAction);
    renderHook(() =>
      useHubTableSource({
        element: filtered,
        client: filteredClient,
        enabled: true
      })
    );
    await waitFor(() =>
      expect(dataHubAction).toHaveBeenCalledWith({
        hubId: 'hub1',
        operation: 'get',
        verification: 'verified',
        where: [{ fieldId: 'account', value: 'acme' }]
      })
    );

    const plainAction = jest.fn(() => Promise.resolve([]));
    const plain = element([]);
    const plainClient = client(plainAction);
    renderHook(() =>
      useHubTableSource({ element: plain, client: plainClient, enabled: true })
    );
    await waitFor(() =>
      expect(plainAction).toHaveBeenCalledWith({
        hubId: 'hub1',
        operation: 'get',
        verification: 'verified'
      })
    );
  });

  test('withholds scope when a narrowing filter has no form field id to send', async () => {
    Object.assign(fieldValues, { account_id: 'acme' });
    const el = element([{ ...equalsFilter, field_id: '' }]);
    const c = client(
      jest.fn(async () => [{ id: 'e1', data: { account: 'acme' } }])
    );
    const { result } = renderHook(() =>
      useHubTableSource({ element: el, client: c, enabled: true })
    );
    await waitFor(() => expect(result.current.entryIds).toEqual(['e1']));
    expect(result.current.getHubScope()).toBeNull();
  });

  test('a filter change held back by pending edits is applied once they clear', async () => {
    Object.assign(fieldValues, { account_id: 'acme' });
    const dataHubAction = jest.fn(() => Promise.resolve([]));
    const el = element([equalsFilter]);
    const c = client(dataHubAction);
    const { rerender } = renderHook(
      ({ blockRefetch }: { blockRefetch: boolean }) =>
        useHubTableSource({
          element: el,
          client: c,
          enabled: true,
          blockRefetch
        }),
      { initialProps: { blockRefetch: false } }
    );
    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));

    // Edits are buffered: the changed filter must not replace the rows yet.
    rerender({ blockRefetch: true });
    Object.assign(fieldValues, { account_id: 'globex' });
    rerender({ blockRefetch: true });
    await act(async () => {});
    expect(dataHubAction).toHaveBeenCalledTimes(1);

    // Saved: catch up with the filter that arrived meanwhile.
    rerender({ blockRefetch: false });
    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(2));
    expect(dataHubAction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: [{ fieldId: 'account', value: 'globex' }]
      })
    );

    // A block that lifts with the filters unchanged costs no extra fetch.
    rerender({ blockRefetch: true });
    rerender({ blockRefetch: false });
    await act(async () => {});
    expect(dataHubAction).toHaveBeenCalledTimes(2);
  });

  test('reloads the rows when a compared field changes, and only then', async () => {
    Object.assign(fieldValues, { account_id: 'acme' });
    const dataHubAction = jest.fn(({ where }: any) =>
      Promise.resolve(
        where[0].value === 'acme'
          ? [{ id: 'e1', data: { account: 'acme' } }]
          : [{ id: 'e2', data: { account: 'globex' } }]
      )
    );
    const el = element([equalsFilter]);
    const c = client(dataHubAction);
    const { result, rerender } = renderHook(() =>
      useHubTableSource({ element: el, client: c, enabled: true })
    );
    await waitFor(() => expect(result.current.entryIds).toEqual(['e1']));
    expect(dataHubAction).toHaveBeenCalledTimes(1);

    // A render with the same field value must not refetch.
    rerender();
    await act(async () => {});
    expect(dataHubAction).toHaveBeenCalledTimes(1);

    Object.assign(fieldValues, { account_id: 'globex' });
    rerender();
    await waitFor(() => expect(result.current.entryIds).toEqual(['e2']));
    expect(dataHubAction).toHaveBeenCalledTimes(2);
    expect(dataHubAction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: [{ fieldId: 'account', value: 'globex' }]
      })
    );
  });

  test('a filter change while a write is in flight is applied once the queue drains', async () => {
    Object.assign(fieldValues, { account_id: 'acme' });
    let finishUpdate: () => void = () => {};
    const dataHubAction = jest.fn(({ operation }: any) => {
      if (operation === 'update') {
        return new Promise<any>((resolve) => {
          finishUpdate = () => resolve({ updated: 1 });
        });
      }
      return Promise.resolve([{ id: 'e1', data: { account: 'acme' } }]);
    });
    const gets = () =>
      dataHubAction.mock.calls.filter(([o]: any) => o.operation === 'get');
    const el = element([equalsFilter]);
    const c = client(dataHubAction);
    const { result, rerender } = renderHook(() =>
      useHubTableSource({ element: el, client: c, enabled: true })
    );
    await waitFor(() => expect(result.current.entryIds).toEqual(['e1']));

    // Save: the buffer is cleared and the write is enqueued in one go, so the
    // filter change lands while the queue is busy.
    act(() => result.current.handleCellEdit('__hub_table1_account', 0, 'x'));
    Object.assign(fieldValues, { account_id: 'globex' });
    rerender();
    await act(async () => {});
    expect(gets()).toHaveLength(1);
    expect(result.current.getHubScope()).toEqual({
      fieldValues: { 'hidden-1': 'acme' }
    });

    await act(async () => finishUpdate());
    await waitFor(() => expect(gets()).toHaveLength(2));
    expect(gets()[1][0]).toEqual(
      expect.objectContaining({
        where: [{ fieldId: 'account', value: 'globex' }]
      })
    );
    await waitFor(() =>
      expect(result.current.getHubScope()).toEqual({
        fieldValues: { 'hidden-1': 'globex' }
      })
    );
    // Nothing further once the rows reflect the current filters.
    await act(async () => {});
    expect(gets()).toHaveLength(2);
  });

  test('a filter on a renamed hub column recovers once the live schema loads', async () => {
    Object.assign(fieldValues, { account_id: 'acme' });
    const getHubSchemas = jest.fn(() =>
      Promise.resolve({
        hubs: [{ id: 'hub1', fields: [{ id: 'hf1', key: 'customer' }] }]
      })
    );
    // The stored key `account` no longer exists on the Hub.
    const dataHubAction = jest.fn(({ where }: any) =>
      where?.[0]?.fieldId === 'customer'
        ? Promise.resolve([{ id: 'e1', data: { customer: 'acme' } }])
        : Promise.reject({
            response: { data: { error: 'Unexpected field: account' } }
          })
    );
    const el = element([equalsFilter]);
    const c = { dataHubAction, getHubSchemas } as any;
    const { result } = renderHook(() =>
      useHubTableSource({ element: el, client: c, enabled: true })
    );
    await waitFor(() => expect(result.current.entryIds).toEqual(['e1']));
    expect(result.current.errors).toEqual([]);
    expect(dataHubAction).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: [{ fieldId: 'customer', value: 'acme' }]
      })
    );
  });
});

describe('hubFilterFieldValues', () => {
  const filters = [
    {
      hub_field_id: 'hf1',
      hub_field_key: 'transition',
      operator: 'equals' as const,
      field_id: 'form-field-1',
      field_type: 'hidden',
      field_key: 'transition_pick'
    }
  ];

  it('names each filter field by its id with the value the form holds now', () => {
    expect(
      hubFilterFieldValues(
        { hub_filters: filters },
        { transition_pick: 'NORDEN', unrelated: 'x' }
      )
    ).toEqual({ 'form-field-1': 'NORDEN' });
  });

  it('adds the field a dynamic table reads its hub from', () => {
    expect(
      hubFilterFieldValues(
        {
          hub_filters: filters,
          hub_dynamic: true,
          hub_id_field: 'form-field-2',
          hub_id_field_key: 'hub_pick'
        },
        { transition_pick: 'NORDEN', hub_pick: 'accounts' }
      )
    ).toEqual({ 'form-field-1': 'NORDEN', 'form-field-2': 'accounts' });
  });

  it('sends the dynamic hub reference as the trimmed text the table resolves its hub from', () => {
    const dynamic = {
      hub_dynamic: true,
      hub_id_field: 'form-field-2',
      hub_id_field_key: 'hub_pick'
    };

    expect(hubFilterFieldValues(dynamic, { hub_pick: ' accounts ' })).toEqual({
      'form-field-2': 'accounts'
    });
    expect(hubFilterFieldValues(dynamic, { hub_pick: 42 })).toEqual({
      'form-field-2': '42'
    });
    expect(hubFilterFieldValues(dynamic, { hub_pick: '  ' })).toEqual({});
  });

  it('leaves out a field with no value and a filter whose field is gone', () => {
    expect(
      hubFilterFieldValues(
        {
          hub_filters: [
            ...filters,
            { ...filters[0], field_id: 'form-field-9', field_key: undefined }
          ]
        },
        {}
      )
    ).toEqual({});
  });
});
