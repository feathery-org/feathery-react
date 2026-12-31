import React from 'react';
import {
  publishShownRecords,
  _clearShownHubRecords
} from '../../../../utils/shownHubRecords';
import TableElement from '../index';
import {
  act,
  renderHook,
  waitFor,
  fireEvent,
  render,
  screen
} from '@testing-library/react';
import { fieldValues } from '../../../../utils/init';
import internalState, {
  setFormInternalState
} from '../../../../utils/internalState';
import { useHubTableSource } from '../useHubTableSource';
import type { HubVerification } from '../useHubTableSource';
import { useTableMutations } from '../useTableMutations';
import { useSpreadsheetHistory } from '../spreadsheet/useSpreadsheetHistory';
import { usePendingEdits } from '../spreadsheet/usePendingEdits';
import type { CellWrite } from '../types';

const deferred = () => {
  let finish!: (value: unknown) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { promise, resolve: finish, reject: fail };
};

const COLUMNS = [
  { name: 'Name', field_id: 'f1', field_type: 'text', field_key: 'name_key' },
  { name: 'Age', field_id: 'f2', field_type: 'text', field_key: 'age_key' }
];

describe('field-source batched writes', () => {
  const setup = () => {
    Object.assign(fieldValues, {
      name_key: ['Alice', 'Bob', 'Cara'],
      age_key: ['30', '40', '50']
    });
    const updateFieldValues = jest.fn();
    const submitCustom = jest.fn();
    const result = renderHook(() =>
      useTableMutations({
        columns: COLUMNS,
        updateFieldValues,
        submitCustom,
        editMode: false,
        editModeFieldValues: {},
        enablePagination: false,
        setCurrentPage: jest.fn(),
        setSearchQuery: jest.fn(),
        searchQuery: '',
        onMutate: jest.fn()
      })
    );
    return { result, updateFieldValues, submitCustom };
  };

  afterEach(() => {
    delete (fieldValues as any).name_key;
    delete (fieldValues as any).age_key;
  });

  test('a multi-cell edit submits ONCE, not once per cell', () => {
    const { result, updateFieldValues, submitCustom } = setup();

    act(() =>
      result.result.current.handleCellsEdit([
        { fieldKey: 'name_key', rowIndex: 0, value: 'X' },
        { fieldKey: 'name_key', rowIndex: 2, value: 'Z' },
        { fieldKey: 'age_key', rowIndex: 1, value: 99 }
      ])
    );

    expect(updateFieldValues).toHaveBeenCalledTimes(1);
    expect(submitCustom).toHaveBeenCalledTimes(1);
  });

  test('several cells in one column land in the same array', () => {
    const { result, updateFieldValues } = setup();

    act(() =>
      result.result.current.handleCellsEdit([
        { fieldKey: 'name_key', rowIndex: 0, value: 'X' },
        { fieldKey: 'name_key', rowIndex: 2, value: 'Z' }
      ])
    );

    // Writing each cell separately would rebuild the column from fieldValues
    // twice, and the second write would drop the first.
    expect(updateFieldValues).toHaveBeenCalledWith({
      name_key: ['X', 'Bob', 'Z']
    });
  });

  test('untouched columns are left out of the submission', () => {
    const { result, updateFieldValues } = setup();

    act(() =>
      result.result.current.handleCellsEdit([
        { fieldKey: 'age_key', rowIndex: 1, value: 99 }
      ])
    );

    expect(updateFieldValues).toHaveBeenCalledWith({
      age_key: ['30', 99, '50']
    });
  });

  test('an empty batch does nothing', () => {
    const { result, updateFieldValues, submitCustom } = setup();
    act(() => result.result.current.handleCellsEdit([]));
    expect(updateFieldValues).not.toHaveBeenCalled();
    expect(submitCustom).not.toHaveBeenCalled();
  });
});

describe('Data Hub batched writes', () => {
  const HUB_COLUMNS = [
    {
      name: 'Name',
      field_id: '',
      field_type: '',
      field_key: '',
      hub_field_id: 'hf1',
      hub_field_key: 'name'
    },
    {
      name: 'Email',
      field_id: '',
      field_type: '',
      field_key: '',
      hub_field_id: 'hf2',
      hub_field_key: 'email'
    }
  ];

  const element = {
    id: 'table1',
    properties: { columns: HUB_COLUMNS, hub_id: 'hub1' }
  };

  const twoEntries = [
    { id: 'entry1', data: { name: 'Alice', email: 'alice@test.com' } },
    { id: 'entry2', data: { name: 'Bob', email: 'bob@test.com' } }
  ];

  // `client` and `element` must keep their identity across re-renders: the
  // hook's loader is memoized on them, and a fresh object each render would
  // re-fetch forever. TableElement passes stable props for the same reason.
  const setup = (
    dataHubAction: jest.Mock,
    getHubSchemas?: jest.Mock,
    table = element
  ) => {
    const client = {
      dataHubAction,
      getHubSchemas,
      searchHubRelationOptions: jest.fn()
    } as any;
    return renderHook(
      ({ element }) => useHubTableSource({ element, client, enabled: true }),
      { initialProps: { element: table } }
    );
  };

  // Synthetic field keys are namespaced per table, so build them the same way
  // the hook does rather than hard-coding the format.
  const key = (hubFieldKey: string) => `__hub_table1_${hubFieldKey}`;

  test('a resync keeps the order the user built instead of re-sorting by id', async () => {
    // The Hub returns entries unordered, so the grid used to sort by id on
    // every load — and a row added at the top jumped to wherever its new id
    // sorted after Save.
    let served = twoEntries;
    const dataHubAction = jest.fn(({ operation }) => {
      if (operation === 'get') return Promise.resolve(served);
      if (operation === 'create') {
        return Promise.resolve({ id: 'entry9', data: { name: 'Zed' } });
      }
      return Promise.resolve({ updated: 1 });
    });
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));

    act(() => result.current.handleInsertRow(0));
    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Zed' }
      ])
    );
    await waitFor(() =>
      expect(result.current.entryIds).toEqual(['entry9', 'entry1', 'entry2'])
    );

    // 'entry9' sorts LAST by id; the resync must leave it where the user put
    // it. The synced name proves the refetch actually landed.
    served = [
      ...twoEntries,
      { id: 'entry9', data: { name: 'Zed (synced)', email: '' } }
    ];
    act(() => result.current.refetch());
    await waitFor(() =>
      expect(result.current.hubFieldValues[key('name')][0]).toBe('Zed (synced)')
    );
    expect(result.current.entryIds).toEqual(['entry9', 'entry1', 'entry2']);
  });

  test('entries the grid has not seen land at the top on a resync', async () => {
    let served: any[] = twoEntries;
    const dataHubAction = jest.fn(() => Promise.resolve(served));
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));

    served = [
      twoEntries[0],
      { id: 'entry3', data: { name: 'Cara', email: 'cara@test.com' } },
      twoEntries[1]
    ];
    act(() => result.current.refetch());

    await waitFor(() =>
      expect(result.current.entryIds).toEqual(['entry3', 'entry1', 'entry2'])
    );
  });

  test('a block edit costs one request per ROW, not per cell', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get'
        ? Promise.resolve(twoEntries)
        : Promise.resolve({ updated: 1 })
    );
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
    dataHubAction.mockClear();

    // Four cells spanning two rows and two columns.
    const writes: CellWrite[] = [
      { fieldKey: key('name'), rowIndex: 0, value: 'A1' },
      { fieldKey: key('email'), rowIndex: 0, value: 'a1@test.com' },
      { fieldKey: key('name'), rowIndex: 1, value: 'B1' },
      { fieldKey: key('email'), rowIndex: 1, value: 'b1@test.com' }
    ];
    act(() => result.current.handleCellsEdit(writes));

    const optimistic = result.current.hubFieldValues;
    await waitFor(() => expect(result.current.saving).toBe(false));
    expect(dataHubAction).toHaveBeenCalledTimes(2);
    expect(result.current.hubFieldValues).toBe(optimistic);
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'update',
      where: [{ entryId: 'entry1' }],
      data: { name: 'A1', email: 'a1@test.com' }
    });
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'update',
      where: [{ entryId: 'entry2' }],
      data: { name: 'B1', email: 'b1@test.com' }
    });
  });

  test('only the changed fields of a row are sent', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get'
        ? Promise.resolve(twoEntries)
        : Promise.resolve({ updated: 1 })
    );
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
    dataHubAction.mockClear();

    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('email'), rowIndex: 0, value: 'new@test.com' }
      ])
    );

    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'update',
      where: [{ entryId: 'entry1' }],
      data: { email: 'new@test.com' }
    });
  });

  test('a rejected batch rolls the row back and shades its cells', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get'
        ? Promise.resolve(twoEntries)
        : Promise.reject(new Error('Email must be unique'))
    );
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));

    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Alicia' },
        { fieldKey: key('email'), rowIndex: 0, value: 'taken@test.com' }
      ])
    );

    await waitFor(() =>
      expect(result.current.cellErrors).toEqual({
        [`0:${key('name')}`]: 'Email must be unique',
        [`0:${key('email')}`]: 'Email must be unique'
      })
    );
    // The stored values come back, so the grid keeps matching the Hub.
    expect(result.current.hubFieldValues[key('name')][0]).toBe('Alice');
    expect(result.current.hubFieldValues[key('email')][0]).toBe(
      'alice@test.com'
    );
  });

  test.each(['create', 'rejected update'])(
    'a queued classic edit reads the settled row after a %s',
    async (firstWrite) => {
      const held = deferred();
      const dataHubAction = jest
        .fn()
        .mockResolvedValueOnce(twoEntries)
        .mockReturnValueOnce(held.promise)
        .mockResolvedValue({ updated: 1 });
      const { result } = setup(dataHubAction);
      await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
      const creating = firstWrite === 'create';
      if (creating) act(() => result.current.handleAddRow());
      const rename = (value: string) =>
        act(() =>
          result.current.handleCellsEdit([
            { fieldKey: key('name'), rowIndex: 0, value }
          ])
        );
      rename('First');
      await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(2));
      expect(dataHubAction).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ name: 'First' })
        })
      );
      rename('Latest');
      expect(result.current.hubFieldValues[key('name')][0]).toBe('Latest');
      await act(async () => {
        if (creating) held.resolve({ id: 'new', data: { name: 'First' } });
        else held.reject(new Error('Name taken'));
      });
      await waitFor(() => expect(result.current.saving).toBe(false));
      const settled = creating ? 'First' : 'Alice';
      expect(dataHubAction).toHaveBeenCalledTimes(3);
      expect(dataHubAction).toHaveBeenLastCalledWith({
        hubId: 'hub1',
        operation: 'update',
        where: [{ entryId: creating ? 'new' : 'entry1' }],
        data: { name: settled }
      });
      expect(result.current.hubFieldValues[key('name')][0]).toBe(settled);
      expect(result.current.cellErrors).toEqual(
        creating ? {} : { [`0:${key('name')}`]: 'Name taken' }
      );
    }
  );

  test('a later successful write clears the shading it replaces', async () => {
    let failing = true;
    const dataHubAction = jest.fn(({ operation }) => {
      if (operation === 'get') return Promise.resolve(twoEntries);
      return failing
        ? Promise.reject(new Error('nope'))
        : Promise.resolve({ updated: 1 });
    });
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));

    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Bad' }
      ])
    );
    await waitFor(() =>
      expect(Object.keys(result.current.cellErrors)).toHaveLength(1)
    );

    failing = false;
    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Good' }
      ])
    );

    await waitFor(() => expect(result.current.cellErrors).toEqual({}));
  });

  test('an update that matched no row is a failure, not a silent success', async () => {
    // The Hub answers 200 with `updated: 0` when the row was deleted or
    // verified elsewhere since it was loaded. Treating that as saved would
    // leave the grid showing an edit the Hub never took.
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get'
        ? Promise.resolve(twoEntries)
        : Promise.resolve({ updated: 0 })
    );
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));

    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Alicia' }
      ])
    );

    await waitFor(() =>
      expect(result.current.cellErrors[`0:${key('name')}`]).toContain(
        'changed or removed'
      )
    );
    expect(result.current.hubFieldValues[key('name')][0]).toBe('Alice');
    expect(result.current.errors).toHaveLength(1);
  });

  test('a delete that matched no row puts the row back', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get'
        ? Promise.resolve(twoEntries)
        : Promise.resolve({ deleted: 0 })
    );
    const { result } = setup(dataHubAction);
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));

    act(() => result.current.handleDeleteRow(0));
    // Removed locally first, so the grid feels immediate…
    expect(result.current.entryIds).toEqual(['entry2']);

    // …and restored once the Hub says it matched nothing.
    await waitFor(() =>
      expect(result.current.entryIds).toEqual(['entry1', 'entry2'])
    );
    expect(result.current.errors[0]).toContain('changed or removed');
  });

  const spreadsheet = {
    ...element,
    properties: {
      ...element.properties,
      display_mode: 'spreadsheet',
      enable_editing: true
    }
  };

  test('editable relationships keep their projection when a schema refresh fails', async () => {
    const fields = [{ id: 'hf3', key: 'house', type: 'relation' }];
    const getHubSchemas = jest
      .fn()
      .mockResolvedValueOnce({ hubs: [{ id: 'hub1', fields }] })
      .mockRejectedValue(new Error('down'));
    const house = { items: [{ id: 'h1', label: 'Smith' }], count: 1 };
    const dataHubAction = jest.fn(async ({ fields }) => [
      { id: 'entry1', data: {}, relations: fields ? { house } : {} }
    ]);
    const { result } = setup(dataHubAction, getHubSchemas, spreadsheet);
    await waitFor(() => expect(result.current.entryIds).toEqual(['entry1']));
    await act(async () => result.current.refetch());
    expect(getHubSchemas).toHaveBeenCalledTimes(2);
    expect(dataHubAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ fields: ['house'] })
    );
    expect(result.current.relations.editable(0, key('house'))).toBe(true);
    expect(result.current.relations.state(0, key('house')).cell).toEqual(house);
  });

  test('creating a classic table row writes just its scalar fields', async () => {
    // Required relations are displayed as labels and excluded from writes.
    // A hidden target hub sends a null label, shown as the linked entry's id.
    const relations = {
      house: {
        items: [
          { id: 'h1', label: 'Smith' },
          { id: 'h2', label: null }
        ],
        count: 3
      }
    };
    const dataHubAction = jest.fn(({ operation, fields }) => {
      if (operation === 'get') {
        return Promise.resolve(
          twoEntries.map((entry) => (fields ? { ...entry, relations } : entry))
        );
      }
      if (operation === 'create') {
        return Promise.resolve({ id: 'entry3', data: {} });
      }
      return Promise.resolve({ updated: 1 });
    });
    const getHubSchemas = jest.fn(() =>
      Promise.resolve({
        hubs: [
          {
            id: 'hub1',
            fields: [
              { id: 'hf1', key: 'name', type: 'text' },
              { id: 'hf2', key: 'email', type: 'email' },
              { id: 'hf3', key: 'house', type: 'relation', required: true }
            ]
          }
        ]
      })
    );
    const { result, rerender } = setup(dataHubAction, getHubSchemas);
    await waitFor(() =>
      expect(result.current.hubFieldValues[key('house')]).toEqual([
        'Smith, h2, +1 more',
        'Smith, h2, +1 more'
      ])
    );
    expect(dataHubAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ fields: ['name', 'email', 'house'] })
    );
    expect(result.current.readOnlyKeys.has(key('house'))).toBe(true);
    expect(result.current.cellRules[key('house')]).toBeUndefined();
    act(() => result.current.handleAddRow());
    dataHubAction.mockClear();

    // The new row is prepended, so it is row 0.
    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Cara' },
        { fieldKey: key('email'), rowIndex: 0, value: 'cara@test.com' },
        { fieldKey: key('house'), rowIndex: 0, value: 'Smith' }
      ])
    );

    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'create',
      data: { name: 'Cara', email: 'cara@test.com' }
    });
    await waitFor(() => expect(result.current.entryIds[0]).toBe('entry3'));

    // With the schema unconfirmed, the cached field names may be stale, so the
    // rows are read again without them rather than filtered to old keys.
    getHubSchemas.mockImplementation(() => Promise.reject(new Error('down')));
    dataHubAction.mockClear();
    act(() => result.current.refetch());
    await waitFor(() =>
      expect(dataHubAction).toHaveBeenLastCalledWith({
        hubId: 'hub1',
        operation: 'get',
        verification: 'verified'
      })
    );

    // Another hub never reads with the previous hub's field names.
    dataHubAction.mockClear();
    rerender({
      element: {
        ...element,
        properties: { ...element.properties, hub_id: 'hub2' }
      }
    });
    await waitFor(() => expect(dataHubAction).toHaveBeenCalled());
    expect(dataHubAction.mock.calls).toEqual([
      [{ hubId: 'hub2', operation: 'get', verification: 'verified' }]
    ]);
    expect(result.current.readOnlyKeys.has(key('house'))).toBe(false);
  });
});

describe('Data Hub relationship writes', () => {
  const formId = 'relationship-writes';
  const handlers = () => {
    const table = internalState[formId].tables?.get('links');
    if (!table) throw new Error('Table handlers missing');
    return table;
  };
  const house = () =>
    handlers().getRows({ offset: 0, limit: 1 }).rows[0].relations?.house;
  const first = { id: 'h1', label: 'Smith' };
  const second = { id: 'h2', label: 'Brown' };
  const extra = { id: 'x', label: 'Jones' };
  const listed = { items: [first, second], count: 3 };
  const key = '__hub_links_house';
  const save = () => screen.getByRole('button', { name: 'Save' });
  const grid = () => screen.getByRole('grid');
  const cell = (field = 'house', row = 0) => {
    const element = grid().querySelector<HTMLElement>(
      `[data-column-id="__hub_links_${field}"][data-row-id="r${row}"]`
    );
    if (!element) throw new Error(`Missing ${field} cell on row ${row}`);
    return element;
  };
  const done = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  const toggle = async (name: string) => {
    fireEvent.click(await screen.findByRole('option', { name }));
  };
  const pick = async (name: string) => {
    fireEvent.doubleClick(cell());
    await toggle(name);
    if (screen.queryByRole('button', { name: 'Done' })) done();
  };
  const saveDiff = async (
    write: jest.Mock,
    add: string[],
    remove: string[],
    entryId = 'e'
  ) => {
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith({
        operation: 'update',
        hubId: 'hub',
        where: [{ entryId }],
        relations: { house: { add, remove } }
      })
    );
  };
  const editName = (row = 0, value = 'Cara') => {
    fireEvent.doubleClick(cell('name', row));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  };
  const undo = (shiftKey = false) =>
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true, shiftKey });

  beforeEach(() => {
    setFormInternalState(formId, {});
    jest
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockReturnValue(900);
    jest
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(600);
  });
  afterEach(() => {
    _clearShownHubRecords();
    delete internalState[formId];
    jest.restoreAllMocks();
    sessionStorage.clear();
  });

  const setup = async (
    write: jest.Mock,
    many: boolean | null = true,
    options: Record<string, unknown> = {},
    entries: { id: string; data: { name: unknown }; verified?: boolean }[] = [
      { id: 'e', data: { name: 'Alice' } }
    ]
  ) => {
    const { relation_inverse, unverified_enabled, ...props } = options;
    const fields = [
      { id: 'n', key: 'name', type: 'text' },
      {
        id: 'h',
        key: 'house',
        type: 'relation',
        relation_many: many,
        relation_target_hub: 'houses',
        relation_inverse,
        required: !many
      }
    ];
    // Use null for a scalar-only schema.
    if (many === null) fields.pop();
    const client = {
      dataHubAction: (options: any) =>
        options.operation === 'get'
          ? Promise.resolve(
              entries.map((entry) => ({
                ...entry,
                relations:
                  many === null
                    ? undefined
                    : {
                        house: many ? listed : { items: [first], count: 1 }
                      }
              }))
            )
          : write(options),
      getHubSchemas: async () => ({
        hubs: [{ id: 'hub', unverified_enabled, fields: [...fields] }]
      }),
      searchHubRelationOptions: async () => ({
        results: [
          { ...first, linked: true },
          { ...second, linked: many },
          { ...extra, linked: false }
        ]
      })
    };
    render(
      <TableElement
        formId={formId}
        element={{
          id: 'links',
          styles: {},
          properties: {
            columns: [],
            actions: [],
            data_source: 'hub',
            hub_id: 'hub',
            display_mode: 'spreadsheet',
            enable_editing: true,
            add_delete_rows: true,
            ...props
          }
        }}
        responsiveStyles={{
          addTargets: jest.fn(),
          apply: jest.fn(),
          getTarget: () => ({})
        }}
        client={client}
      />
    );
    await screen.findByText('Alice');
    return fields;
  };

  test.each([
    ['same field', {}, 1],
    ['new field id', { id: 'replacement' }, 0],
    ['new field type', { type: 'text' }, 0]
  ] as const)(
    'undo after a schema refresh with the same row and key (%s)',
    async (_, change, edits) => {
      const write = jest.fn().mockResolvedValue({
        updated: 1,
        relations: { house: { items: [extra], count: 1 } }
      });
      const fields = await setup(write, false);
      await pick('Brown');
      await pick('Jones');
      await saveDiff(write, ['x'], ['h1']);
      fields[1] = { ...fields[1], ...change };
      await act(async () => {
        fireEvent.focus(window);
      });
      expect(cell()).not.toHaveTextContent('Jones');
      undo();
      expect(handlers().getLiveState().pending?.edits).toBe(edits);
      if (edits) expect(cell()).toHaveTextContent('Brown');
    }
  );

  test('reopening composes with pending changes, reconciles and undoes a saved diff', async () => {
    const write = jest.fn().mockResolvedValue({
      updated: 1,
      relations: {
        house: {
          items: [second, { ...extra, label: 'Jones synced' }],
          count: 4
        }
      }
    });
    await setup(write);
    editName();
    fireEvent.doubleClick(cell());
    expect(screen.queryByText('Clear all')).toBeNull();
    await toggle('Smith');
    done();
    expect(cell()).toHaveTextContent('Brown, +1 more');
    await pick('Jones');
    expect(cell()).toHaveTextContent('Brown, Jones, +1 more');
    fireEvent.click(save());
    await waitFor(() =>
      expect(cell()).toHaveTextContent('Brown, Jones synced, +2 more')
    );
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({
      operation: 'update',
      hubId: 'hub',
      where: [{ entryId: 'e' }],
      data: { name: 'Cara' },
      relations: { house: { add: ['x'], remove: ['h1'] } }
    });
    undo();
    undo();
    await saveDiff(write, ['h1'], ['x']);
  });

  test.each([false, true])(
    'relinking cancels the removal, including through undo and redo (%s)',
    async (replay) => {
      const write = jest.fn().mockResolvedValue({ updated: 1 });
      await setup(write);
      editName();
      await pick('Smith');
      await pick('Smith');
      if (replay) {
        undo();
        expect(cell()).toHaveTextContent('Brown, +1 more');
        undo(true);
      }
      expect(cell()).toHaveTextContent('Smith, Brown, +1 more');
      fireEvent.click(save());
      await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      expect(write.mock.calls[0][0]).not.toHaveProperty('relations');
    }
  );

  test('a second change stays over the submitted links and saves only its own diff', async () => {
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({
        updated: 1,
        relations: { house: { items: [second, extra], count: 3 } }
      });
    await setup(write);
    await pick('Jones');
    await saveDiff(write, ['x'], []);
    expect(cell()).toHaveTextContent('Smith, Brown, Jones, +1 more');
    await pick('Smith');
    expect(cell()).toHaveTextContent('Brown, Jones, +1 more');
    await act(async () => {
      held.resolve({
        updated: 1,
        relations: { house: { items: [first, second, extra], count: 4 } }
      });
    });
    expect(cell()).toHaveTextContent('Brown, Jones, +1 more');
    await saveDiff(write, [], ['h1']);
  });

  test.each(['while saving', 'after rejection'])(
    'a replacement made %s retries against the stored single link',
    async (when) => {
      const held = deferred();
      const replacement = { items: [second], count: 1 };
      const write = jest
        .fn()
        .mockReturnValueOnce(held.promise)
        .mockResolvedValue({ updated: 1, relations: { house: replacement } });
      await setup(write, false);
      editName();
      await pick('Jones');
      fireEvent.click(save());
      await waitFor(() =>
        expect(write).toHaveBeenCalledWith(
          expect.objectContaining({
            data: { name: 'Cara' },
            relations: { house: { add: ['x'], remove: ['h1'] } }
          })
        )
      );
      if (when === 'while saving') await pick('Brown');
      const message =
        'Record x already links a record through `owner`, which holds only one';
      await act(async () => {
        held.reject(new Error(message));
      });
      if (when === 'after rejection') {
        expect(screen.getByRole('alert')).toHaveTextContent(message);
        expect(cell()).toHaveStyle({ backgroundColor: '#fef3f2' });
        await pick('Brown');
      }
      expect(cell('name')).toHaveTextContent('Cara');
      expect(cell('name')).not.toHaveStyle({ backgroundColor: '#fef3f2' });
      expect(house()).toEqual(replacement);
      expect(save()).toBeEnabled();
      fireEvent.click(save());
      await waitFor(() =>
        expect(write).toHaveBeenLastCalledWith({
          operation: 'update',
          hubId: 'hub',
          where: [{ entryId: 'e' }],
          data: { name: 'Cara' },
          relations: { house: { add: ['h2'], remove: ['h1'] } }
        })
      );
    }
  );

  test('undo and redo of a replacement skip the rejected single link', async () => {
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({
        updated: 1,
        relations: { house: { items: [second], count: 1 } }
      });
    await setup(write, false);
    await pick('Jones');
    await saveDiff(write, ['x'], ['h1']);
    await pick('Brown');
    await act(async () => {
      held.reject(new Error('Already linked'));
    });
    expect(house()).toEqual({ items: [second], count: 1 });
    undo();
    expect(house()).toEqual({ items: [first], count: 1 });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    undo(true);
    await saveDiff(write, ['h2'], ['h1']);
    undo();
    expect(house()).toEqual({ items: [first], count: 1 });
  });

  test('restoring a failed deletion moves an open many-picker draft with its row', async () => {
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({
        updated: 1,
        relations: { house: { items: [second, extra], count: 3 } }
      });
    await setup(write, true, {}, [
      { id: 'a', data: { name: 'Alice' } },
      { id: 'b', data: { name: 'Bob' } }
    ]);
    act(() => handlers().deleteRow(0));
    fireEvent.click(save());
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    fireEvent.doubleClick(cell());
    await toggle('Smith');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Jo' } });
    await toggle('Jones');
    await act(async () => {
      held.resolve({ deleted: 0 });
    });
    expect(screen.getByRole('combobox')).toHaveValue('Jo');
    expect(screen.getByRole('option', { name: 'Jones' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByRole('option', { name: 'Smith' })).toHaveAttribute(
      'aria-selected',
      'false'
    );
    done();
    expect(house()).toEqual(listed);
    await saveDiff(write, ['x'], ['h1'], 'b');
  });

  test('restoring a failed deletion keeps a pending link on its original entry', async () => {
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({
        updated: 1,
        relations: { house: { items: [extra], count: 1 } }
      });
    await setup(write, false, {}, [
      { id: 'a', data: { name: 'Alice' } },
      { id: 'b', data: { name: 'Bob' } }
    ]);
    act(() => handlers().deleteRow(0));
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'delete',
          where: [{ entryId: 'a' }]
        })
      )
    );
    await pick('Jones');
    await act(async () => {
      held.resolve({ deleted: 0 });
    });
    expect(cell()).toHaveTextContent('Smith');
    expect(cell('house', 1)).toHaveTextContent('Jones');
    await saveDiff(write, ['x'], ['h1'], 'b');
  });

  test.each(['undo', 'redo', 'blur'])(
    '%s cannot replay an appended row edit on a restored entry',
    async (action) => {
      const held = deferred();
      const write = jest.fn().mockReturnValueOnce(held.promise);
      await setup(write);
      act(() => handlers().deleteRow(0));
      fireEvent.click(save());
      await waitFor(() =>
        expect(write).toHaveBeenCalledWith(
          expect.objectContaining({ operation: 'delete' })
        )
      );
      fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
      editName();
      await pick('Jones');
      expect(cell()).toHaveTextContent('Jones');
      // Leave the name edit on the undo stack and the link on the redo stack.
      undo();
      expect(cell('name')).toHaveTextContent('Cara');
      expect(cell()).not.toHaveTextContent('Jones');
      if (action === 'blur') {
        fireEvent.doubleClick(cell('name'));
        fireEvent.change(screen.getByRole('textbox'), {
          target: { value: 'Dana' }
        });
      }
      await act(async () => {
        held.resolve({ deleted: 0 });
      });
      if (action === 'blur') fireEvent.blur(screen.getByRole('textbox'));
      else undo(action === 'redo');
      expect(cell('name')).toHaveTextContent('Alice');
      expect(house()).toEqual(listed);
      expect(cell('name', 1)).toHaveTextContent(
        action === 'blur' ? 'Dana' : 'Cara'
      );
      expect(cell('house', 1)).not.toHaveTextContent('Jones');
    }
  );

  test('a pending addition already in the response counts once and can be undone', async () => {
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({
        updated: 1,
        relations: { house: { items: [second], count: 2 } }
      });
    await setup(write);
    await pick('Smith');
    await saveDiff(write, [], ['h1']);
    await pick('Jones');
    const confirmed = { items: [second, extra], count: 3 };
    await act(async () => {
      held.resolve({ updated: 1, relations: { house: confirmed } });
    });
    expect(house()).toEqual(confirmed);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    undo();
    expect(house()).toEqual({ items: [second], count: 2 });
    await saveDiff(write, [], ['x']);
  });

  test('undo removes a saved addition even when the response omits it from the list', async () => {
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({ updated: 1, relations: { house: listed } });
    await setup(write);
    await pick('Jones');
    await saveDiff(write, ['x'], []);
    await pick('Smith');
    await act(async () => {
      held.resolve({
        updated: 1,
        relations: { house: { ...listed, count: 4 } }
      });
    });
    expect(house()).toEqual({ items: [second], count: 3 });
    undo();
    expect(house()).toEqual({ ...listed, count: 4 });
    undo();
    expect(house()).toEqual(listed);
    await saveDiff(write, [], ['x']);
  });

  test('only the missing relationship blocks a verified create and selecting it allows retry', async () => {
    const write = jest
      .fn()
      .mockRejectedValueOnce(new Error('Missing required fields: house'))
      .mockResolvedValue({
        id: 'new',
        data: { name: 'Cara' },
        relations: { house: { items: [extra], count: 1 } }
      });
    await setup(write, false);
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
    editName(1);
    fireEvent.click(save());
    await waitFor(() =>
      expect(cell('house', 1)).toHaveStyle({ backgroundColor: '#fef3f2' })
    );
    expect(cell('name', 1)).not.toHaveStyle({ backgroundColor: '#fef3f2' });
    await waitFor(() => expect(save()).toBeDisabled());
    fireEvent.doubleClick(cell('house', 1));
    expect(screen.queryByText('(empty)')).toBeNull();
    await toggle('Jones');
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith({
        operation: 'create',
        hubId: 'hub',
        data: { name: 'Cara' },
        relations: { house: ['x'] }
      })
    );
  });

  test('a scalar uniqueness error on create keeps the link and allows a scalar-only correction', async () => {
    const message = 'Field `name` must be unique; value `house` already exists';
    const write = jest
      .fn()
      .mockRejectedValueOnce(new Error(message))
      .mockResolvedValue({
        id: 'new',
        data: { name: 'Cara' },
        relations: { house: { items: [extra], count: 1 } }
      });
    await setup(write, false);
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
    editName(1, 'house');
    fireEvent.doubleClick(cell('house', 1));
    await toggle('Jones');
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(cell('name', 1)).toHaveStyle({ backgroundColor: '#fef3f2' });
    expect(cell('house', 1)).not.toHaveStyle({ backgroundColor: '#fef3f2' });
    expect(cell('house', 1)).toHaveTextContent('Jones');
    await waitFor(() => expect(save()).toBeDisabled());
    editName(1);
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith({
        operation: 'create',
        hubId: 'hub',
        data: { name: 'Cara' },
        relations: { house: ['x'] }
      })
    );
  });

  test('undo restores staged JSON with a relation discriminator as scalar data', async () => {
    const json = { kind: 'relation', added: [], removed: [], note: 'raw' };
    const write = jest.fn().mockResolvedValue({ updated: 1 });
    await setup(write, true, { hub_verification: 'all' }, [
      { id: 'a', data: { name: 'Alice' } },
      { id: 'b', verified: false, data: { name: json } }
    ]);
    editName(1);
    expect(handlers().getRow(1)?.name).toBe('Cara');
    undo();
    expect(handlers().getRow(1)?.name).toEqual(json);
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith({
        operation: 'update',
        hubId: 'hub',
        where: [{ entryId: 'b' }],
        verification: 'unverified',
        data: { name: json }
      })
    );
  });

  test('a scalar-only spreadsheet keeps an unclassified server error during a pending edit', async () => {
    const write = jest.fn().mockRejectedValue(new Error('Name taken'));
    await setup(write, null);
    editName();
    fireEvent.click(save());
    await screen.findByRole('alert');
    editName(0, 'Dora');
    expect(cell('name')).toHaveTextContent('Dora');
    expect(cell('name')).toHaveStyle({ backgroundColor: '#fef3f2' });
    expect(save()).toBeDisabled();
    expect(write).toHaveBeenCalledTimes(1);
  });

  test('a failed update restores server links', async () => {
    await setup(jest.fn().mockRejectedValue(new Error('Already linked')));
    await pick('Smith');
    fireEvent.click(save());
    await screen.findByRole('alert');
    expect(cell()).toHaveTextContent('Smith, Brown, +1 more');
    expect(cell()).toHaveStyle({ backgroundColor: '#fef3f2' });
  });

  test('undoing a removal made during create restores the rejected partner and blocks save', async () => {
    const message =
      'Record x already links a record through `owner`, which holds only one';
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({
        id: 'new',
        data: { name: 'Cara' },
        relations: { house: { items: [first], count: 1 } }
      });
    await setup(write);
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
    editName(1);
    fireEvent.doubleClick(cell('house', 1));
    await toggle('Jones');
    done();
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'create',
          relations: { house: ['x'] }
        })
      )
    );
    act(() => {
      publishShownRecords(formId, 'shown', 'houses', [first]);
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'house', relation: { add: ['h1'] } }
      ]);
    });
    fireEvent.doubleClick(cell('house', 1));
    await toggle('Jones');
    done();
    await act(async () => {
      held.reject(new Error(message));
    });
    expect(cell('house', 1)).toHaveTextContent('Smith');
    expect(handlers().getIssues(1)).toEqual([]);
    expect(save()).toBeEnabled();
    undo();
    expect(cell('house', 1)).toHaveTextContent('Jones, Smith');
    expect(handlers().getIssues(1)).toMatchObject([
      { fieldKey: 'house', message }
    ]);
    expect(save()).toBeDisabled();
    fireEvent.doubleClick(cell('house', 1));
    await toggle('Jones');
    done();
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith({
        operation: 'create',
        hubId: 'hub',
        data: { name: 'Cara' },
        relations: { house: ['h1'] }
      })
    );
  });

  test('undoing a single-link replacement made during create restores the rejected partner and blocks save', async () => {
    const message =
      'Record x already links a record through `owner`, which holds only one';
    const held = deferred();
    const write = jest.fn().mockReturnValue(held.promise);
    await setup(write, false);
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
    editName(1);
    fireEvent.doubleClick(cell('house', 1));
    await toggle('Jones');
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'create',
          relations: { house: ['x'] }
        })
      )
    );
    fireEvent.doubleClick(cell('house', 1));
    await toggle('Brown');
    await act(async () => {
      held.reject(new Error(message));
    });
    expect(cell('house', 1)).toHaveTextContent('Brown');
    expect(handlers().getIssues(1)).toEqual([]);
    expect(save()).toBeEnabled();
    undo();
    expect(cell('house', 1)).toHaveTextContent('Jones');
    expect(handlers().getIssues(1)).toMatchObject([
      { fieldKey: 'house', message }
    ]);
    expect(save()).toBeDisabled();
  });

  test('a refused move stays on the cell through an unrelated many-link change', async () => {
    const message =
      'Record x already links a record through `owner`, which holds only one';
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({
        updated: 1,
        relations: { house: { items: [second], count: 2 } }
      });
    await setup(write);
    await pick('Jones');
    await saveDiff(write, ['x'], []);
    await pick('Smith');
    await act(async () => {
      held.reject(new Error(message));
    });
    expect(cell()).toHaveTextContent('Brown, +1 more');
    expect(cell()).toHaveStyle({ backgroundColor: '#fef3f2' });
    expect(handlers().getIssues(0)).toMatchObject([
      { fieldKey: 'house', message }
    ]);
    expect(save()).toBeEnabled();
    await saveDiff(write, [], ['h1']);
    expect(handlers().getIssues(0)).toMatchObject([
      { fieldKey: 'house', message }
    ]);
    await pick('Jones');
    expect(handlers().getIssues(0)).toEqual([]);
  });

  test.each(['before save', 'while saving', 'after rejection'])(
    'a refused many-side move leaves a name edited %s available to save alone',
    async (when) => {
      const message =
        'Record x already links a record through `owner`, which holds only one';
      const held = deferred();
      const write = jest
        .fn()
        .mockReturnValueOnce(held.promise)
        .mockResolvedValue({ updated: 1 });
      await setup(write);
      if (when !== 'after rejection') editName();
      await pick('Jones');
      fireEvent.click(save());
      await waitFor(() =>
        expect(write).toHaveBeenCalledWith({
          operation: 'update',
          hubId: 'hub',
          where: [{ entryId: 'e' }],
          ...(when !== 'after rejection' && { data: { name: 'Cara' } }),
          relations: { house: { add: ['x'], remove: [] } }
        })
      );
      if (when === 'while saving') editName(0, 'Dana');
      await act(async () => {
        held.reject(new Error(message));
      });
      expect(screen.getByRole('alert')).toHaveTextContent(message);
      expect(cell()).toHaveTextContent('Smith, Brown, +1 more');
      expect(cell()).toHaveStyle({ backgroundColor: '#fef3f2' });
      if (when === 'after rejection') editName();
      const name = when === 'while saving' ? 'Dana' : 'Cara';
      expect(cell('name')).toHaveTextContent(name);
      expect(handlers().getIssues(0)).toMatchObject([
        { fieldKey: 'house', message }
      ]);
      const status = screen.getByRole('status');
      expect(status).toHaveTextContent('1 rejected relationship change');
      expect(status).toHaveTextContent('1 unsaved change');
      expect(save()).toBeEnabled();
      fireEvent.click(save());
      await waitFor(() =>
        expect(write).toHaveBeenLastCalledWith({
          operation: 'update',
          hubId: 'hub',
          where: [{ entryId: 'e' }],
          data: { name }
        })
      );
    }
  );

  const duplicateName =
    'Field `name` must be unique; value `Cara` already exists';

  test.each([false, true])(
    'a refused name keeps Jones pending for the corrected update (remove Smith while saving: %s)',
    async (removeSmith) => {
      const held = deferred();
      const write = jest
        .fn()
        .mockReturnValueOnce(held.promise)
        .mockResolvedValue({ updated: 1 });
      await setup(write);
      editName();
      await pick('Jones');
      fireEvent.click(save());
      await waitFor(() =>
        expect(write).toHaveBeenCalledWith({
          operation: 'update',
          hubId: 'hub',
          where: [{ entryId: 'e' }],
          data: { name: 'Cara' },
          relations: { house: { add: ['x'], remove: [] } }
        })
      );
      if (removeSmith) await pick('Smith');
      await act(async () => {
        held.reject(new Error(duplicateName));
      });
      expect(handlers().getIssues(0)).toMatchObject([
        { fieldKey: 'name', message: duplicateName }
      ]);
      expect(cell()).toHaveTextContent(
        removeSmith ? 'Brown, Jones, +1 more' : 'Smith, Brown, Jones, +1 more'
      );
      expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
      editName(0, 'Dana');
      fireEvent.click(save());
      await waitFor(() =>
        expect(write).toHaveBeenLastCalledWith({
          operation: 'update',
          hubId: 'hub',
          where: [{ entryId: 'e' }],
          data: { name: 'Dana' },
          relations: {
            house: { add: ['x'], remove: removeSmith ? ['h1'] : [] }
          }
        })
      );
    }
  );

  test('a refused name rolls back an inverse link if the row was marked unvalidated while saving', async () => {
    const held = deferred();
    const write = jest
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce({ unverified_count: 1 })
      .mockResolvedValue({ updated: 1 });
    await setup(write, true, {
      relation_inverse: 'other',
      unverified_enabled: true,
      hub_allow_unverify: true,
      hub_verification: 'all'
    });
    editName();
    await pick('Jones');
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { name: 'Cara' },
          relations: { house: { add: ['x'], remove: [] } }
        })
      )
    );
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Select row 1' }));
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Mark as unvalidated (row 1)' })
    );
    expect(cell()).toHaveAttribute('aria-readonly', 'true');
    await act(async () => {
      held.reject(new Error(duplicateName));
    });
    expect(handlers().getLiveState().pending?.edits).toBe(0);
    expect(house()).toEqual(listed);
    expect(cell()).toHaveStyle({ backgroundColor: '#fef3f2' });
    expect(screen.getByRole('status')).toHaveTextContent(
      '1 rejected relationship change'
    );
    editName(0, 'Dana');
    fireEvent.click(save());
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith({
        operation: 'update',
        hubId: 'hub',
        where: [{ entryId: 'e' }],
        verification: 'unverified',
        data: { name: 'Dana' }
      })
    );
    expect(handlers().getIssues(0)).toMatchObject([
      {
        fieldKey: 'house',
        message:
          'This link change was not saved because the row was marked as unvalidated.'
      }
    ]);
  });

  test('undoing a newer single pick restores the pending link after a name refusal', async () => {
    const held = deferred();
    const write = jest.fn().mockReturnValueOnce(held.promise);
    await setup(write, false);
    editName();
    await pick('Jones');
    fireEvent.click(save());
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await pick('Brown');
    await act(async () => {
      held.reject(new Error(duplicateName));
    });
    expect(house()).toEqual({ items: [second], count: 1 });
    undo();
    expect(house()).toEqual({ items: [extra], count: 1 });
  });

  test('staged and unverifying rows lock inverse edits, and a pending inverse edit blocks unverify', async () => {
    let finish!: () => void;
    const client = {
      getHubSchemas: async () => ({
        hubs: [
          {
            id: 'hub',
            key: 'hub',
            unverified_enabled: true,
            fields: [
              {
                id: 'h',
                key: 'house',
                type: 'relation',
                required: false,
                unique: false,
                relation_inverse: 'other',
                relation_many: true
              }
            ]
          }
        ]
      }),
      searchHubRelationOptions: jest.fn(),
      dataHubAction: jest.fn(({ operation }) =>
        operation === 'get'
          ? Promise.resolve([
              { id: 'a', data: {}, verified: true },
              { id: 'b', data: {}, verified: false }
            ])
          : new Promise((resolve) => {
              finish = () => resolve({ unverified_count: 1 });
            })
      )
    };
    const element = {
      id: 'links',
      properties: {
        hub_id: 'hub',
        columns: [],
        display_mode: 'spreadsheet',
        enable_editing: true,
        hub_allow_unverify: true,
        hub_verification: 'all' as const
      }
    };
    const { result } = renderHook(() => {
      const pendingEdits = usePendingEdits();
      return {
        pendingEdits,
        hub: useHubTableSource({ element, client, enabled: true, pendingEdits })
      };
    });
    await waitFor(() =>
      expect(result.current.hub.entryIds).toEqual(['a', 'b'])
    );
    expect(result.current.hub.relations.editable(1, key)).toBe(false);
    act(() =>
      result.current.pendingEdits.record([
        {
          fieldKey: key,
          rowIndex: 0,
          value: { kind: 'relation', added: [extra], removed: [] }
        }
      ])
    );
    act(() => result.current.hub.handleUnverifyRows([0]));
    expect(result.current.hub.errors[0]).toContain('Save or discard');
    expect(result.current.hub.relations.editable(0, key)).toBe(true);
    act(() => result.current.pendingEdits.clear());
    act(() => result.current.hub.handleUnverifyRows([0]));
    expect(result.current.hub.relations.editable(0, key)).toBe(false);
    await waitFor(() => expect(finish).toBeDefined());
    await act(async () => {
      finish();
    });
    expect(result.current.hub.relations.editable(0, key)).toBe(false);
  });

  test('a staged create can carry just a forward link when all scalar columns are hidden', async () => {
    const write = jest.fn().mockResolvedValue({
      id: 'new',
      data: {},
      relations: { house: { items: [extra], count: 1 } }
    });
    const client = {
      dataHubAction: jest.fn((options) =>
        options.operation === 'get' ? Promise.resolve([]) : write(options)
      ),
      getHubSchemas: async () => ({
        hubs: [
          {
            id: 'hub',
            key: 'hub',
            fields: [
              {
                id: 'h',
                key: 'house',
                type: 'relation',
                required: false,
                unique: false
              },
              {
                id: 'n',
                key: 'name',
                type: 'text',
                required: false,
                unique: false
              }
            ]
          }
        ]
      }),
      searchHubRelationOptions: jest.fn()
    };
    const element = {
      id: 'links',
      properties: {
        hub_id: 'hub',
        columns: [],
        display_mode: 'spreadsheet',
        enable_editing: true,
        hidden_hub_fields: ['n'],
        hub_verification: 'unverified' as const
      }
    };
    const { result } = renderHook(() =>
      useHubTableSource({ element, client, enabled: true })
    );
    await waitFor(() =>
      expect(result.current.relations.editable(null, key)).toBe(true)
    );
    act(() => result.current.handleAddRow());
    act(() =>
      result.current.handleCellsEdit([
        {
          fieldKey: key,
          rowIndex: 0,
          value: { kind: 'relation', added: [extra], removed: [] }
        }
      ])
    );
    await waitFor(() => expect(result.current.entryIds).toEqual(['new']));
    expect(write).toHaveBeenCalledWith({
      hubId: 'hub',
      operation: 'create',
      verification: 'unverified',
      data: {},
      relations: { house: ['x'] }
    });
  });

  test('classic mode never opens a text editor on links', async () => {
    await setup(jest.fn(), false, { display_mode: 'classic' });
    fireEvent.doubleClick(screen.getByText('Smith'));
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('useSpreadsheetHistory', () => {
  const setup = () => {
    const applied: CellWrite[][] = [];
    const view = renderHook(() =>
      useSpreadsheetHistory((writes) => applied.push(writes))
    );
    return { view, applied };
  };

  const patch = (rowIndex: number, before: any, after: any) => ({
    rowIndex,
    fieldKey: 'name_key',
    before,
    after
  });

  test('executing applies the new values and enables undo', () => {
    const { view, applied } = setup();

    act(() => view.result.current.execute('Edit', [patch(0, 'Alice', 'X')]));

    expect(applied).toEqual([
      [{ fieldKey: 'name_key', rowIndex: 0, value: 'X' }]
    ]);
    expect(view.result.current.canUndo).toBe(true);
    expect(view.result.current.canRedo).toBe(false);
  });

  test('undo replays the previous values back through the write path', () => {
    const { view, applied } = setup();

    act(() => view.result.current.execute('Edit', [patch(0, 'Alice', 'X')]));
    act(() => view.result.current.undo());

    // Undo is a real write, not a local rewind, so it persists like any edit.
    expect(applied[1]).toEqual([
      { fieldKey: 'name_key', rowIndex: 0, value: 'Alice' }
    ]);
    expect(view.result.current.canUndo).toBe(false);
    expect(view.result.current.canRedo).toBe(true);
  });

  test('redo re-applies the undone values', () => {
    const { view, applied } = setup();

    act(() => view.result.current.execute('Edit', [patch(0, 'Alice', 'X')]));
    act(() => view.result.current.undo());
    act(() => view.result.current.redo());

    expect(applied[2]).toEqual([
      { fieldKey: 'name_key', rowIndex: 0, value: 'X' }
    ]);
    expect(view.result.current.canRedo).toBe(false);
  });

  test('a new edit after an undo drops the redo branch', () => {
    const { view } = setup();

    act(() => view.result.current.execute('Edit', [patch(0, 'Alice', 'X')]));
    act(() => view.result.current.undo());
    act(() => view.result.current.execute('Edit', [patch(1, 'Bob', 'Y')]));

    expect(view.result.current.canRedo).toBe(false);
  });

  test('reset clears the stack, since row indices have shifted', () => {
    const { view, applied } = setup();

    act(() => view.result.current.execute('Edit', [patch(0, 'Alice', 'X')]));
    act(() => view.result.current.reset());

    expect(view.result.current.canUndo).toBe(false);
    expect(view.result.current.canRedo).toBe(false);
    act(() => view.result.current.undo());
    // Nothing more was written: a stale patch would have hit the wrong row.
    expect(applied).toHaveLength(1);
  });

  test('an empty patch list is not recorded', () => {
    const { view, applied } = setup();
    act(() => view.result.current.execute('Edit', []));
    expect(applied).toHaveLength(0);
    expect(view.result.current.canUndo).toBe(false);
  });
});

describe('Data Hub verification filter', () => {
  const HUB_COLUMNS = [
    {
      name: 'Name',
      field_id: '',
      field_type: '',
      field_key: '',
      hub_field_id: 'hf1',
      hub_field_key: 'name'
    }
  ];

  const makeElement = (hubVerification?: HubVerification) => ({
    id: 'table1',
    properties: {
      columns: HUB_COLUMNS,
      hub_id: 'hub1',
      ...(hubVerification ? { hub_verification: hubVerification } : {})
    }
  });

  const key = (hubFieldKey: string) => `__hub_table1_${hubFieldKey}`;

  const mixedEntries = [
    { id: 'entry1', data: { name: 'Alice' }, verified: true },
    { id: 'entry2', data: { name: 'Bob' }, verified: false }
  ];

  const setup = (
    dataHubAction: jest.Mock,
    hubVerification?: HubVerification
  ) => {
    const client = { dataHubAction } as any;
    const element = makeElement(hubVerification);
    return renderHook(() =>
      useHubTableSource({ element, client, enabled: true })
    );
  };

  test('defaults to verified, matching the Hub API default', async () => {
    const dataHubAction = jest.fn(() => Promise.resolve([]));
    setup(dataHubAction);
    await waitFor(() => expect(dataHubAction).toHaveBeenCalled());

    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'get',
      verification: 'verified'
    });
  });

  test.each(['all', 'unverified'] as const)(
    'sends the configured %s filter through to the Hub',
    async (verification) => {
      const dataHubAction = jest.fn(() => Promise.resolve([]));
      setup(dataHubAction, verification);
      await waitFor(() => expect(dataHubAction).toHaveBeenCalled());

      expect(dataHubAction).toHaveBeenCalledWith({
        hubId: 'hub1',
        operation: 'get',
        verification
      });
    }
  );

  test.each(['all', 'unverified'] as const)(
    'a row added while reading %s rows is created in the staged set',
    async (verification) => {
      const dataHubAction = jest.fn(({ operation }) =>
        operation === 'get'
          ? Promise.resolve(mixedEntries)
          : Promise.resolve({
              id: 'entry3',
              data: { name: 'Cara' },
              verified: false,
              error: 'Field `name` is required'
            })
      );
      const { result } = setup(dataHubAction, verification);
      await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
      dataHubAction.mockClear();

      act(() => result.current.handleInsertRow(2));
      expect(result.current.rowVerified[2]).toBe(false);
      act(() =>
        result.current.handleCellsEdit([
          { fieldKey: key('name'), rowIndex: 2, value: 'Cara' }
        ])
      );

      await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));
      // A single staged row is APPENDED; the list form would replace the set.
      expect(dataHubAction).toHaveBeenCalledWith({
        hubId: 'hub1',
        operation: 'create',
        verification: 'unverified',
        data: { name: 'Cara' }
      });
      await waitFor(() => expect(result.current.entryIds[2]).toBe('entry3'));
      // The Hub stored it but reported the rule it breaks, as a warning.
      expect(result.current.cellErrors[`2:${key('name')}`]).toBe(
        'Field `name` is required'
      );
    }
  );

  test('a row added while reading verified rows is created verified', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get'
        ? Promise.resolve([mixedEntries[0]])
        : Promise.resolve({ id: 'entry3', data: { name: 'Cara' } })
    );
    const { result } = setup(dataHubAction, 'verified');
    await waitFor(() => expect(result.current.entryIds).toHaveLength(1));
    dataHubAction.mockClear();

    act(() => result.current.handleInsertRow(1));
    expect(result.current.rowVerified[1]).toBe(true);
    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 1, value: 'Cara' }
      ])
    );

    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'create',
      data: { name: 'Cara' }
    });
  });

  test('correcting an unverified row names that set on the update', async () => {
    // Update defaults to the verified set server-side, so a staged row has to
    // be targeted explicitly or the write would match nothing.
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get' ? Promise.resolve(mixedEntries) : Promise.resolve({})
    );
    const { result } = setup(dataHubAction, 'all');
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
    dataHubAction.mockClear();

    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 1, value: 'Robert' }
      ])
    );

    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'update',
      verification: 'unverified',
      where: [{ entryId: 'entry2' }],
      data: { name: 'Robert' }
    });
    expect(result.current.hubFieldValues[key('name')][1]).toBe('Robert');
  });

  test('a verified row is updated without a verification filter', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get' ? Promise.resolve(mixedEntries) : Promise.resolve({})
    );
    const { result } = setup(dataHubAction, 'all');
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
    dataHubAction.mockClear();

    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Alicia' }
      ])
    );

    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'update',
      where: [{ entryId: 'entry1' }],
      data: { name: 'Alicia' }
    });
  });

  test('a mixed batch writes each row against its own set', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get' ? Promise.resolve(mixedEntries) : Promise.resolve({})
    );
    const { result } = setup(dataHubAction, 'all');
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
    dataHubAction.mockClear();

    act(() =>
      result.current.handleCellsEdit([
        { fieldKey: key('name'), rowIndex: 0, value: 'Alicia' },
        { fieldKey: key('name'), rowIndex: 1, value: 'Robert' }
      ])
    );

    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(2));
    const calls = dataHubAction.mock.calls.map(([options]: any[]) => options);
    expect(
      calls.find((c) => c.where[0].entryId === 'entry1').verification
    ).toBe(undefined);
    expect(
      calls.find((c) => c.where[0].entryId === 'entry2').verification
    ).toBe('unverified');
  });

  test('deleting an unverified row targets that set too', async () => {
    const dataHubAction = jest.fn(({ operation }) =>
      operation === 'get' ? Promise.resolve(mixedEntries) : Promise.resolve({})
    );
    const { result } = setup(dataHubAction, 'all');
    await waitFor(() => expect(result.current.entryIds).toHaveLength(2));
    dataHubAction.mockClear();

    act(() => result.current.handleDeleteRow(1));

    await waitFor(() => expect(dataHubAction).toHaveBeenCalledTimes(1));
    expect(dataHubAction).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'delete',
      verification: 'unverified',
      where: [{ entryId: 'entry2' }]
    });
    expect(result.current.entryIds).toEqual(['entry1']);
  });
});

describe('usePendingEdits', () => {
  test('holds one entry per cell, not per keystroke', () => {
    const { result } = renderHook(() => usePendingEdits());

    act(() =>
      result.current.record([{ fieldKey: 'a', rowIndex: 0, value: '1' }])
    );
    act(() =>
      result.current.record([{ fieldKey: 'a', rowIndex: 0, value: '2' }])
    );

    expect(result.current.count).toBe(1);
    expect(result.current.writes).toEqual([
      { fieldKey: 'a', rowIndex: 0, value: '2' }
    ]);
  });

  test('a field key containing a colon survives the round trip', () => {
    const { result } = renderHook(() => usePendingEdits());
    act(() =>
      result.current.record([{ fieldKey: 'a:b:c', rowIndex: 7, value: 'x' }])
    );
    expect(result.current.writes).toEqual([
      { fieldKey: 'a:b:c', rowIndex: 7, value: 'x' }
    ]);
  });

  test('deleting a row drops the edits that were queued for it', () => {
    const { result } = renderHook(() => usePendingEdits());
    act(() =>
      result.current.record([
        { fieldKey: 'a', rowIndex: 0, value: '0' },
        { fieldKey: 'a', rowIndex: 1, value: '1' }
      ])
    );

    act(() => result.current.recordDelete(1));

    expect(result.current.isRowDeleted(1)).toBe(true);
    expect(result.current.writes).toEqual([
      { fieldKey: 'a', rowIndex: 0, value: '0' }
    ]);
    // The edit is gone, the deletion takes its place.
    expect(result.current.count).toBe(2);
  });

  test('deletions come back highest-index-first so they stay applicable', () => {
    const { result } = renderHook(() => usePendingEdits());
    act(() => {
      result.current.recordDelete(0);
      result.current.recordDelete(4);
      result.current.recordDelete(2);
    });
    expect(result.current.deletedRows).toEqual([4, 2, 0]);
  });

  test('an inserted row renumbers the edits at and below it', () => {
    const { result } = renderHook(() => usePendingEdits());
    act(() =>
      result.current.record([
        { fieldKey: 'a', rowIndex: 0, value: 'above' },
        { fieldKey: 'a', rowIndex: 2, value: 'below' }
      ])
    );
    act(() => result.current.recordDelete(3));

    act(() => result.current.shiftForInsert(2));

    expect(result.current.writes).toEqual(
      expect.arrayContaining([
        { fieldKey: 'a', rowIndex: 0, value: 'above' },
        { fieldKey: 'a', rowIndex: 3, value: 'below' }
      ])
    );
    expect(result.current.deletedRows).toEqual([4]);
  });

  test('discard empties the buffer', () => {
    const { result } = renderHook(() => usePendingEdits());
    act(() =>
      result.current.record([{ fieldKey: 'a', rowIndex: 0, value: '1' }])
    );
    act(() => result.current.discard());
    expect(result.current.count).toBe(0);
  });
});
