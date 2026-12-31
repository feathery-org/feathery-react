import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import TableElement from '../index';
import Field from '../../../../utils/entities/Field';
import internalState from '../../../../utils/internalState';
import { fieldValues } from '../../../../utils/init';
import {
  _clearShownHubRecords,
  isHostWrittenValue,
  isShownRecord,
  noteHostWrittenValues,
  publishShownRecords,
  shownLabel
} from '../../../../utils/shownHubRecords';
import * as formActionUtils from '../../../../utils/formActions/utils';
import {
  TableHandlers,
  getTableRows,
  setTableCells,
  SetTableCellsInput
} from '../../../../utils/formActions/tables';
import {
  SpreadsheetTable,
  SpreadsheetTableHandle
} from '../spreadsheet/SpreadsheetTable';

const FORM = 'host-handlers-form';
const TABLE = 'table1';

const FIELD_COLUMNS = [
  { name: 'Name', field_id: 'f1', field_type: 'text', field_key: 'name_key' },
  {
    name: 'Age',
    field_id: 'f2',
    field_type: 'integer_field',
    field_key: 'age_key'
  }
];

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

const mockStyles = () => ({
  addTargets: jest.fn(),
  apply: jest.fn(),
  getTarget: jest.fn(() => ({}))
});

const makeElement = (propsOverride: Record<string, any> = {}) => ({
  id: TABLE,
  styles: {},
  properties: {
    columns: FIELD_COLUMNS,
    actions: [],
    search: false,
    sort: false,
    pagination: 0,
    transpose: false,
    enable_editing: true,
    add_delete_rows: true,
    ...propsOverride
  }
});

const dataHubAction = ({ operation }: any) =>
  operation === 'get'
    ? Promise.resolve([
        { id: 'entry1', data: { name: 'Alice', email: 'alice@test.com' } },
        { id: 'entry2', data: { name: 'Bob', email: 'bob@test.com' } }
      ])
    : Promise.resolve({ updated: 1 });

// jsdom lays nothing out, so the spreadsheet's virtualizers need a viewport to render cells
let restoreLayout: (() => void) | undefined;
const stubLayout = () => {
  const width = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'offsetWidth'
  );
  const height = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'offsetHeight'
  );
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 900
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 600
  });
  restoreLayout = () => {
    if (width)
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width);
    if (height)
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', height);
  };
};

const handlers = (): TableHandlers =>
  (internalState as any)[FORM].tables.get(TABLE);

const cell = (text: string) =>
  screen.getByText(text).closest('[role="gridcell"]')!;

// A host save waits for the table to render what was written ahead of it. An
// `act` scope holds renders back until it closes, so the save runs outside one.
const settle = async (saving: Promise<unknown>): Promise<any> => {
  let outcome: unknown;
  saving.then((answer) => {
    outcome = answer;
  });
  await waitFor(() => expect(outcome).toBeDefined());
  return outcome;
};
const confirmedSave = () =>
  handlers().saveEdits(handlers().getPendingEdits()?.revision ?? '');
const hostSave = () => settle(confirmedSave());

beforeEach(() => {
  (internalState as any)[FORM] = {};
});

afterEach(() => {
  _clearShownHubRecords();
  delete (internalState as any)[FORM];
  delete (fieldValues as any).name_key;
  delete (fieldValues as any).age_key;
  delete (fieldValues as any).household_pick;
  delete (fieldValues as any).constructor;
  sessionStorage.clear();
});

describe('a field-backed table', () => {
  const renderTable = (propsOverride: Record<string, any> = {}) => {
    Object.assign(fieldValues, {
      name_key: ['Alice', 'Bob'],
      age_key: [30, 40]
    });
    const updateFieldValues = jest.fn((updates: Record<string, unknown>) =>
      Object.assign(fieldValues, updates)
    );
    const onClick = jest.fn();
    render(
      <TableElement
        element={makeElement(propsOverride)}
        formId={FORM}
        responsiveStyles={mockStyles()}
        updateFieldValues={updateFieldValues}
        submitCustom={jest.fn()}
        onClick={onClick}
      />
    );
    return { updateFieldValues, onClick };
  };

  it('publishes what the grid allows and the rows the person sees', () => {
    renderTable({ actions: [{ label: 'Send' }] });

    expect(handlers().getLiveState()).toEqual({
      columns: [
        { name: 'Name', fieldKey: 'name_key' },
        { name: 'Age', fieldKey: 'age_key' }
      ],
      rowCount: 2,
      canEditCells: true,
      canAddRows: true,
      canDeleteRows: true,
      showsActions: true,
      allowsRowClick: false,
      buffersEdits: false,
      showsGrid: false
    });
    expect(handlers().getRows({ offset: 0, limit: 10, search: 'bob' })).toEqual(
      {
        rowCount: 1,
        rows: [{ rowIndex: 1, values: { name_key: 'Bob', age_key: 40 } }]
      }
    );
  });

  it('reads rows in the order the person sorted them, keeping each source index', () => {
    renderTable({ sort: true });
    fireEvent.click(screen.getByText('Name'));
    fireEvent.click(screen.getByText('Name'));

    expect(handlers().getRows({ offset: 0, limit: 10 })).toEqual({
      rowCount: 2,
      rows: [
        { rowIndex: 1, values: { name_key: 'Bob', age_key: 40 } },
        { rowIndex: 0, values: { name_key: 'Alice', age_key: 30 } }
      ]
    });
  });

  it('keeps rows the person searched away readable by their source index', () => {
    renderTable({ search: true });
    fireEvent.change(screen.getByPlaceholderText('Search'), {
      target: { value: 'Alice' }
    });

    expect(handlers().getRows({ offset: 0, limit: 10, search: 'bob' })).toEqual(
      {
        rowCount: 1,
        rows: [{ rowIndex: 1, values: { name_key: 'Bob', age_key: 40 } }]
      }
    );
  });

  it('writes a batch through the person’s edit path, parsing each cell like typing', () => {
    const { updateFieldValues } = renderTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'age_key', value: '35' },
        { rowIndex: 1, fieldKey: 'name_key', value: null },
        { rowIndex: 1, fieldKey: 'nope', value: 'x' }
      ]);
    });

    expect(outcomes).toEqual([
      { ok: true, value: 35 },
      { ok: true, value: null },
      {
        ok: false,
        reason: 'unknown_column',
        message: expect.stringContaining('nope')
      }
    ]);
    expect(updateFieldValues).toHaveBeenCalledTimes(1);
    expect(updateFieldValues).toHaveBeenCalledWith({
      age_key: [35, 40],
      name_key: ['Alice', null]
    });
  });

  it('records a cell it wrote as a value the host put in a form field', () => {
    renderTable();

    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'name_key', value: 'entry-9' }
      ]);
    });

    expect(isHostWrittenValue(FORM, 'entry-9')).toBe(true);
    expect(isHostWrittenValue(FORM, 'Bob')).toBe(false);
  });
  it('keeps a scalar named constructor editable in a field-backed spreadsheet', () => {
    Object.assign(fieldValues, { constructor: ['Alice'] });
    const { updateFieldValues } = renderTable({
      display_mode: 'spreadsheet',
      columns: [{ ...FIELD_COLUMNS[0], field_key: 'constructor' }]
    });

    expect(handlers().getLiveState().columns).toEqual([
      { name: 'Name', fieldKey: 'constructor' }
    ]);
    act(() => {
      expect(
        handlers().editCells([
          { rowIndex: 0, fieldKey: 'constructor', value: 'Al' }
        ])
      ).toEqual([{ ok: true, value: 'Al' }]);
    });
    expect(handlers().getRows({ offset: 0, limit: 1 }).rows).toEqual([
      { rowIndex: 0, values: { constructor: 'Al' }, pending: true }
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(updateFieldValues).toHaveBeenCalledWith({ constructor: ['Al'] });
  });

  it('adds a row at the top, where the classic add-row button puts one', () => {
    const { updateFieldValues } = renderTable();

    let addedAt: number | undefined;
    act(() => {
      addedAt = handlers().addRow();
    });

    expect(addedAt).toBe(0);
    expect(updateFieldValues).toHaveBeenCalledWith({
      name_key: ['', 'Alice', 'Bob'],
      age_key: ['', 30, 40]
    });
  });

  it('allows a bare row click only on a table the person cannot edit', () => {
    const { onClick } = renderTable({ enable_editing: false });

    expect(handlers().getLiveState()).toMatchObject({
      canEditCells: false,
      allowsRowClick: true
    });
    return handlers()
      .runAction(1)
      .then(() =>
        expect(onClick).toHaveBeenCalledWith({
          rowIndex: 1,
          rowData: { Name: 'Bob', Age: 40 }
        })
      );
  });

  it('sends a named action with the row keyed by column name', async () => {
    const { onClick } = renderTable({ actions: [{ label: 'Send' }] });

    await handlers().runAction(0, 'Send');

    expect(onClick).toHaveBeenCalledWith({
      action: 'Send',
      rowIndex: 0,
      rowData: { Name: 'Alice', Age: 30 }
    });
  });

  it('has no save of its own, since a classic table writes each edit through', async () => {
    renderTable();
    expect(handlers().getPendingEdits()).toBeNull();
    await expect(confirmedSave()).resolves.toMatchObject({
      ok: false,
      reason: 'not_buffered'
    });
  });

  it('saves a spreadsheet display’s buffered edits into the form’s fields', async () => {
    const { updateFieldValues } = renderTable({ display_mode: 'spreadsheet' });

    act(() => {
      handlers().editCells([{ rowIndex: 1, fieldKey: 'age_key', value: '41' }]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toEqual({
        revision: expect.any(String),
        edits: 1,
        deletions: 0,
        newRows: 0,
        blocked: false
      })
    );
    expect(updateFieldValues).not.toHaveBeenCalled();

    const outcome = await hostSave();

    expect(outcome).toEqual({ ok: true, saved: 1, created: [], rowErrors: [] });
    expect(updateFieldValues).toHaveBeenCalledWith({ age_key: [30, 41] });
  });

  it('registers nothing in the builder and unregisters on unmount', () => {
    const { unmount } = render(
      <TableElement
        element={makeElement()}
        formId={FORM}
        responsiveStyles={mockStyles()}
        editMode
      />
    );
    expect((internalState as any)[FORM].tables).toBeUndefined();
    unmount();

    const live = render(
      <TableElement
        element={makeElement()}
        formId={FORM}
        responsiveStyles={mockStyles()}
      />
    );
    expect(handlers()).toBeDefined();
    live.unmount();
    expect((internalState as any)[FORM].tables.get(TABLE)).toBeUndefined();
  });
});

describe('a hub spreadsheet table', () => {
  const renderHubTable = async (
    propsOverride: Record<string, any> = {},
    clientOverride: Record<string, any> = {}
  ) => {
    render(
      <TableElement
        element={makeElement({
          columns: HUB_COLUMNS,
          data_source: 'hub',
          hub_id: 'hub1',
          display_mode: 'spreadsheet',
          ...propsOverride
        })}
        formId={FORM}
        responsiveStyles={mockStyles()}
        client={{
          dataHubAction,
          searchHubRelationOptions: async () => ({ results: [] }),
          ...clientOverride
        }}
      />
    );
    await screen.findByText('Alice');
  };

  beforeEach(() => {
    stubLayout();
  });

  afterEach(() => {
    restoreLayout?.();
    jest.restoreAllMocks();
  });

  const renderRelations = async (props: Record<string, unknown> = {}) => {
    jest.spyOn(formActionUtils, 'markInteraction').mockImplementation(() => {});
    (internalState as any)[FORM].currentStep = {
      tables: [{ id: TABLE, position: [0] }]
    };
    const fields = [
      { id: 'n', key: 'name', type: 'text' },
      ...['home', 'friends', 'neighbors'].map((key) => ({
        id: key,
        key,
        type: 'relation',
        relation_many: key !== 'home',
        relation_target_hub: 'house'
      }))
    ];
    const first = { id: 'h1', label: 'Smith', data: { private: 'hidden' } };
    const next = { id: 'h2', label: 'Brown' };
    const other = { id: 'h3', label: 'Lee' };
    const friends = { items: [first], count: 3 };
    const searchHubRelationOptions = jest.fn(async () => ({
      results: [
        { ...next, linked: false },
        { ...other, linked: true }
      ]
    }));
    const request = jest.fn(async ({ operation }: any) => {
      if (operation === 'get')
        return [
          {
            id: 'entry1',
            data: { name: 'Alice' },
            relations: {
              home: { items: [first], count: 1 },
              friends,
              neighbors: friends
            }
          }
        ];
      if (operation === 'create')
        return {
          id: 'entry2',
          data: { name: 'Bob' },
          relations: { home: { items: [next], count: 1 } }
        };
      return {
        updated: 1,
        relations: {
          home: { items: [next], count: 1 },
          friends: { items: [first], count: 4 }
        }
      };
    });
    await renderHubTable(props, {
      getHubSchemas: async () => ({ hubs: [{ id: 'hub1', fields }] }),
      dataHubAction: request,
      searchHubRelationOptions
    });
    // Alice is also visible with the fallback columns, before the host
    // handlers have registered the live Hub schema.
    await waitFor(() =>
      expect(handlers().getLiveState().columns[1]?.fieldKey).toBe('home')
    );
    request.mockClear();
    return { request, searchHubRelationOptions };
  };
  const write = (cells: SetTableCellsInput[]) => {
    let result;
    act(() => {
      result = setTableCells(FORM, TABLE, cells);
    });
    return result;
  };
  const link = (fieldKey: string) => ({
    rowIndex: 0,
    fieldKey,
    relation: { add: ['h2'] }
  });

  it('replaces a single link and exposes its pending ids and scalar display', async () => {
    const { request } = await renderRelations();
    expect(handlers().getLiveState().columns[1]).toMatchObject({
      relation: { many: false },
      readOnly: false
    });
    publishShownRecords(FORM, 'houses', 'house', [
      { id: 'h2', label: 'Brown' }
    ]);
    expect(write([link('home')])).toMatchObject({ ok: true, rejected: [] });
    expect(getTableRows(FORM, TABLE)).toMatchObject({
      rows: [
        {
          values: { home: 'Brown' },
          pending: true,
          relations: {
            home: { items: [{ id: 'h2', label: 'Brown' }], count: 1 }
          }
        }
      ]
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'update',
          relations: { home: { add: ['h2'], remove: ['h1'] } }
        })
      )
    );
  });

  it('applies a static relation default only to the new row without authorizing other links', async () => {
    const { request } = await renderRelations({
      readonly_hub_fields: ['home'],
      row_defaults: [{ hub_field_id: 'home', source: 'static', value: 'h2' }]
    });
    act(() => {
      handlers().addRow();
    });
    write([{ rowIndex: 1, fieldKey: 'name', value: 'Bob' }]);
    clickSave();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request).toHaveBeenCalledWith({
      hubId: 'hub1',
      operation: 'create',
      data: { name: 'Bob' },
      relations: { home: ['h2'] }
    });
    expect(write([link('friends')])).toMatchObject({
      applied: [],
      rejected: [{ reason: 'not_shown' }]
    });
  });

  it('accepts mixed writes in one create and refuses mismatched values', async () => {
    const { request } = await renderRelations();
    expect(
      write([{ rowIndex: 0, fieldKey: 'home', value: 'Smith' }, link('name')])
    ).toMatchObject({
      applied: [],
      rejected: [{ reason: 'invalid_value' }, { reason: 'invalid_value' }]
    });
    expect(
      setTableCells(FORM, TABLE, [
        { rowIndex: 0, fieldKey: 'home', value: 'Smith' }
      ])
    ).toMatchObject({ rejected: [{ reason: 'invalid_value' }] });
    act(() => {
      handlers().addRow();
    });
    publishShownRecords(FORM, 'houses', 'house', [
      { id: 'h2', label: 'Brown' }
    ]);
    write([
      { rowIndex: 1, fieldKey: 'name', value: 'Bob' },
      { ...link('home'), rowIndex: 1 }
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request).toHaveBeenCalledWith({
      operation: 'create',
      hubId: 'hub1',
      data: { name: 'Bob' },
      relations: { home: ['h2'] }
    });
  });

  it('preserves unlisted links and refuses an unproven addition on truncated cells', async () => {
    const { request } = await renderRelations();
    publishShownRecords(FORM, 'other', 'different-hub', [
      { id: 'h2', label: 'Brown' }
    ]);
    expect(write([link('friends')])).toMatchObject({
      rejected: [{ reason: 'not_shown' }]
    });
    expect(
      write([
        { rowIndex: 0, fieldKey: 'friends', relation: { clear: true } },
        { rowIndex: 0, fieldKey: 'friends', relation: { remove: ['h3'] } },
        { rowIndex: 0, fieldKey: 'friends', value: null }
      ])
    ).toMatchObject({
      applied: [],
      rejected: Array(3).fill({ reason: 'invalid_value' })
    });
    expect(
      write([
        { entryId: 'entry1', fieldKey: 'friends', relation: { remove: ['h1'] } }
      ])
    ).toMatchObject({ rejected: [] });
    expect(getTableRows(FORM, TABLE)).toMatchObject({
      rows: [{ relations: { friends: { items: [], count: 2 } } }]
    });
    await hostSave();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        relations: { friends: { add: [], remove: ['h1'] } }
      })
    );
  });

  it('exposes just identity and label, keeping duplicate names distinct', async () => {
    await renderRelations();
    publishShownRecords(FORM, 'houses', 'house', [
      { id: 'h2', label: 'Smith' }
    ]);
    expect(write([link('friends')])).toMatchObject({ rejected: [] });
    expect(
      handlers().getRows({ offset: 0, limit: 1 }).rows[0].relations?.friends
    ).toEqual({
      items: [
        { id: 'h1', label: 'Smith' },
        { id: 'h2', label: 'Smith' }
      ],
      count: 4
    });
  });

  it('refuses ambiguous cell and relation tags without changing the buffer', async () => {
    await renderRelations();
    publishShownRecords(FORM, 'houses', 'house', [
      { id: 'h2', label: 'Brown' }
    ]);
    expect(
      write([
        { ...link('home'), value: 'Alice' },
        { ...link('home'), entryLabel: 'Smith' } as SetTableCellsInput,
        { ...link('home'), relation: { add: ['h2'], remove: [] } },
        { ...link('home'), relation: { add: ['h2'], remove: ['h2'] } },
        { rowIndex: 0, fieldKey: 'name' } as SetTableCellsInput,
        { ...link('home'), relation: { clear: true, add: ['h2'] } },
        {
          ...link('home'),
          relation: { add: ['h2'], replace: true } as { add: string[] }
        }
      ])
    ).toMatchObject({
      applied: [],
      rejected: Array(7).fill({ reason: 'invalid_value' })
    });
    expect(handlers().getPendingEdits()).toMatchObject({ edits: 0 });
  });

  it('composes separate host calls made before the spreadsheet rerenders', async () => {
    const { request } = await renderRelations();
    publishShownRecords(FORM, 'houses', 'house', [
      { id: 'h2', label: 'Brown' }
    ]);
    act(() => {
      setTableCells(FORM, TABLE, [link('friends')]);
      setTableCells(FORM, TABLE, [
        { rowIndex: 0, fieldKey: 'friends', relation: { remove: ['h1'] } }
      ]);
    });
    expect(getTableRows(FORM, TABLE)).toMatchObject({
      rows: [
        {
          pending: true,
          values: { friends: 'Brown, +2 more' },
          relations: {
            friends: { items: [{ id: 'h2', label: 'Brown' }], count: 3 }
          }
        }
      ]
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: 'update',
          relations: { friends: { add: ['h2'], remove: ['h1'] } }
        })
      )
    );
  });

  it.each(['classic', 'spreadsheet'])(
    'refuses locked links in %s while keeping scalar edits available',
    async (mode) => {
      const { searchHubRelationOptions } = await renderRelations(
        mode === 'classic'
          ? { display_mode: undefined }
          : { readonly_hub_fields: ['home', 'friends', 'neighbors'] }
      );
      expect(handlers().getLiveState().columns[1]).toMatchObject({
        readOnly: true
      });
      expect(
        write([
          link('home'),
          { rowIndex: 0, fieldKey: 'name', value: 'Changed' }
        ])
      ).toMatchObject({
        applied: [{ value: 'Changed' }],
        rejected: [{ reason: 'read_only' }]
      });
      expect(searchHubRelationOptions).not.toHaveBeenCalled();
    }
  );
  it('refuses relation edits when cell editing is disabled', async () => {
    await renderRelations({ enable_editing: false });
    expect(write([link('home')])).toMatchObject({
      ok: false,
      reason: 'not_allowed'
    });
  });

  const relationSchemas = () =>
    Promise.resolve({
      hubs: [
        {
          id: 'hub1',
          label_field_id: 'hf1',
          fields: [
            { id: 'hf1', key: 'name', type: 'text' },
            { id: 'hf2', key: 'email', type: 'text' },
            {
              id: 'hf3',
              key: 'household',
              type: 'relation',
              relation_target_hub: 'hub-households',
              relation_many: false
            },
            {
              id: 'hf4',
              key: 'advisors',
              type: 'relation',
              relation_target_hub: 'hub-advisors',
              relation_many: true
            }
          ]
        }
      ]
    });

  it('keeps the displayed hub and filters when host changes cannot reload over pending edits', async () => {
    const schema = await relationSchemas();
    const names = ['Alice', 'Bob'];
    Object.assign(fieldValues, { name_key: names, household_pick: 'people' });
    const getHubSchemas = async () => ({
      hubs: [{ ...schema.hubs[0], key: 'people' }]
    });
    await renderHubTable(
      {
        hub_dynamic: true,
        hub_id_field: 'hub-picker',
        hub_id_field_key: 'household_pick',
        hub_filters: [
          {
            hub_field_id: 'hf1',
            hub_field_key: 'name',
            field_id: 'names',
            field_key: 'name_key',
            operator: 'in'
          }
        ]
      },
      { getHubSchemas }
    );
    act(() => {
      handlers().editCells([{ rowIndex: 0, fieldKey: 'name', value: 'Ann' }]);
    });
    noteHostWrittenValues(FORM, ['orgs', 'Cara']);
    names.push('Cara');
    Object.assign(fieldValues, { household_pick: 'orgs' });
    fireEvent.focus(window);
    expect(handlers().getHubScope()).toEqual({
      fieldValues: { 'hub-picker': 'people', names: ['Alice', 'Bob'] }
    });
  });

  it('reports no scope before a successful read, including after a failed read', async () => {
    const client = {
      dataHubAction: jest
        .fn()
        .mockRejectedValueOnce(new Error('Offline'))
        .mockImplementation(dataHubAction)
    };
    render(
      <TableElement
        element={makeElement({
          columns: HUB_COLUMNS,
          data_source: 'hub',
          hub_id: 'hub1'
        })}
        formId={FORM}
        responsiveStyles={mockStyles()}
        client={client}
      />
    );
    expect(handlers().getHubScope()).toBeNull();
    await screen.findByText('Offline');
    expect(handlers().getHubScope()).toBeNull();
    fireEvent.focus(window);
    await screen.findByText('Alice');
    await waitFor(() =>
      expect(handlers().getHubScope()).toEqual({ fieldValues: {} })
    );
  });

  it('identifies the pending edits by the hub name returned by the schema', async () => {
    const schema = await relationSchemas();
    await renderHubTable(
      {},
      {
        getHubSchemas: async () => ({
          hubs: [{ ...schema.hubs[0], key: 'People' }]
        })
      }
    );
    expect(handlers().getPendingEdits()).toMatchObject({
      tableLabel: 'People'
    });
  });

  it('publishes the rows it loads as records the form has shown, labelled by the hub', async () => {
    await renderHubTable({}, { getHubSchemas: relationSchemas });

    await waitFor(() =>
      expect(isShownRecord(FORM, 'hub1', 'entry1')).toBe(true)
    );
    expect(shownLabel(FORM, 'hub1', 'entry2')).toBe('Bob');
  });

  it('names rows by entry id and columns by hub field key, with the hub in the live state', async () => {
    await renderHubTable();

    expect(handlers().getLiveState()).toMatchObject({
      hubId: 'hub1',
      columns: [
        { name: 'Name', fieldKey: 'name' },
        { name: 'Email', fieldKey: 'email' }
      ],
      rowCount: 2,
      canEditCells: true,
      showsActions: false,
      allowsRowClick: false,
      buffersEdits: true,
      entryIds: ['entry1', 'entry2']
    });
    expect(handlers().getRow(1)).toEqual({
      name: 'Bob',
      email: 'bob@test.com'
    });
  });

  it('holds a write in the save bar, overlays it on reads, and refuses a read-only column', async () => {
    await renderHubTable({ readonly_hub_fields: ['hf1'] });

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 1, fieldKey: 'email', value: 'bob@new.com' },
        { rowIndex: 0, fieldKey: 'name', value: 'Al' }
      ]);
    });

    expect(outcomes).toEqual([
      { ok: true, value: 'bob@new.com' },
      {
        ok: false,
        reason: 'read_only',
        message: expect.stringContaining('name')
      }
    ]);
    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({
        columns: [
          { name: 'Name', fieldKey: 'name', readOnly: true },
          { name: 'Email', fieldKey: 'email' }
        ],
        pending: { edits: 1, deletions: 0 }
      })
    );
    expect(handlers().getRows({ offset: 0, limit: 10 })).toEqual({
      rowCount: 2,
      rows: [
        {
          rowIndex: 0,
          entryId: 'entry1',
          values: { name: 'Alice', email: 'alice@test.com' }
        },
        {
          rowIndex: 1,
          entryId: 'entry2',
          values: { name: 'Bob', email: 'bob@new.com' },
          pending: true
        }
      ]
    });
  });

  it('parses a typed hub column the way the grid does', async () => {
    const getHubSchemas = () =>
      Promise.resolve({
        hubs: [
          {
            id: 'hub1',
            fields: [
              { id: 'hf1', key: 'name', type: 'text' },
              { id: 'hf2', key: 'email', type: 'number' }
            ]
          }
        ]
      });
    await renderHubTable({}, { getHubSchemas });
    await waitFor(() =>
      expect(handlers().getLiveState().columns[1]).not.toHaveProperty(
        'readOnly'
      )
    );

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 1, fieldKey: 'email', value: '42' }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: 42 }]);
  });

  it('keeps a deleted row out of reads and writes until the save, and appends a fresh row', async () => {
    await renderHubTable();

    act(() => {
      handlers().deleteRow(1);
    });
    await waitFor(() => expect(screen.queryByText('Bob')).toBeNull());

    expect(handlers().getLiveState()).toMatchObject({
      rowCount: 2,
      pending: { edits: 0, deletions: 1 }
    });
    expect(handlers().getRow(1)).toBeNull();
    expect(
      handlers().editCells([{ rowIndex: 1, fieldKey: 'email', value: 'x' }])
    ).toEqual([
      { ok: false, reason: 'row_deleted', message: expect.any(String) }
    ]);
    expect(handlers().getRows({ offset: 0, limit: 10 }).rows).toHaveLength(1);

    let addedAt: number | undefined;
    act(() => {
      addedAt = handlers().addRow();
    });
    expect(addedAt).toBe(2);
    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({
        rowCount: 3,
        entryIds: ['entry1', 'entry2', null]
      })
    );
  });

  it('marks a cell by its row, replaces the set on the next call, and clears a finding when its cell is edited', async () => {
    await renderHubTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().setFindings([
        { rowIndex: 1, fieldKey: 'email', message: 'Check this email' }
      ]);
    });
    expect(outcomes).toEqual([]);
    await waitFor(() =>
      expect(cell('bob@test.com')).toHaveAttribute('title', 'Check this email')
    );
    expect(cell('Bob')).not.toHaveAttribute('title');
    expect(handlers().getLiveState()).toMatchObject({
      showsGrid: true,
      findings: 1
    });

    act(() => {
      handlers().setFindings([{ rowIndex: 0, message: 'Row looks wrong' }]);
    });
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('title', 'Row looks wrong')
    );
    expect(cell('alice@test.com')).toHaveAttribute('title', 'Row looks wrong');
    expect(cell('bob@test.com')).not.toHaveAttribute('title');

    act(() => {
      handlers().setFindings([
        { rowIndex: 1, fieldKey: 'email', message: 'Check this email' },
        { rowIndex: 0, fieldKey: 'name', message: 'Check this name' }
      ]);
    });
    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'email', value: 'bob@new.com' }
      ]);
    });
    await waitFor(() =>
      expect(cell('bob@new.com')).not.toHaveAttribute('title')
    );
    expect(cell('Alice')).toHaveAttribute('title', 'Check this name');
    expect(handlers().getLiveState()).toMatchObject({
      findings: 1,
      pending: { edits: 1, deletions: 0 }
    });
  });

  it('clears a row finding when any cell in its row is edited, and keeps findings elsewhere', async () => {
    await renderHubTable();

    act(() => {
      handlers().setFindings([
        { rowIndex: 1, message: 'Duplicate of row 1' },
        { rowIndex: 0, fieldKey: 'email', message: 'Check this email' }
      ]);
    });
    await waitFor(() =>
      expect(cell('Bob')).toHaveAttribute('title', 'Duplicate of row 1')
    );

    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'name', value: 'Robert' }
      ]);
    });
    await waitFor(() =>
      expect(cell('bob@test.com')).not.toHaveAttribute('title')
    );
    expect(cell('Robert')).not.toHaveAttribute('title');
    expect(cell('alice@test.com')).toHaveAttribute('title', 'Check this email');
    expect(handlers().getLiveState()).toMatchObject({ findings: 1 });
  });

  it('rejects a finding on a row the grid is not showing or an unknown column, and keeps the rest', async () => {
    await renderHubTable();
    act(() => {
      handlers().deleteRow(1);
    });
    await waitFor(() => expect(screen.queryByText('Bob')).toBeNull());

    let outcomes: any;
    act(() => {
      outcomes = handlers().setFindings([
        { rowIndex: 1, message: 'Gone' },
        { rowIndex: 0, fieldKey: 'phone', message: 'No column' },
        { rowIndex: 0, message: 'Kept' }
      ]);
    });

    expect(outcomes).toEqual([
      { index: 0, reason: 'row_hidden', message: expect.stringContaining('1') },
      {
        index: 1,
        reason: 'unknown_column',
        message: expect.stringContaining('phone')
      }
    ]);
    await waitFor(() => expect(cell('Alice')).toHaveAttribute('title', 'Kept'));
    expect(handlers().getLiveState()).toMatchObject({ findings: 1 });
  });

  it('drops a finding on an unsaved row once rows shift, and keeps one on a saved row', async () => {
    await renderHubTable();
    act(() => {
      handlers().addRow();
    });
    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({ rowCount: 3 })
    );
    act(() => {
      handlers().setFindings([
        { rowIndex: 2, fieldKey: 'name', message: 'Fill in' },
        { rowIndex: 0, fieldKey: 'name', message: 'Saved' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({ findings: 2 })
    );

    act(() => {
      handlers().deleteRow(1);
    });

    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({ findings: 1 })
    );
    expect(cell('Alice')).toHaveAttribute('title', 'Saved');
  });

  it('focuses a cell after committing an open draft, shows the selection and viewport, and refuses what it cannot show', async () => {
    await renderHubTable();
    fireEvent.doubleClick(cell('bob@test.com'));
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'bob@new.com' }
    });

    let outcome: any;
    act(() => {
      outcome = handlers().focusCell(0, 'name');
    });

    expect(outcome).toEqual({ ok: true });
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(handlers().getLiveState()).toMatchObject({
      pending: { edits: 1, deletions: 0 },
      selection: {
        rowIndex: 0,
        entryId: 'entry1',
        fieldKey: 'name',
        columnName: 'Name',
        value: 'Alice',
        row: { name: 'Alice', email: 'alice@test.com' }
      },
      viewport: { visibleRowIndexes: [0, 1] }
    });
    expect(handlers().focusCell(0, 'phone')).toMatchObject({
      ok: false,
      reason: 'unknown_column'
    });

    act(() => {
      handlers().deleteRow(1);
    });
    await waitFor(() => expect(screen.queryByText('Bob')).toBeNull());
    expect(handlers().focusCell(1, 'name')).toMatchObject({
      ok: false,
      reason: 'row_hidden'
    });
  });

  it('reads a row’s rule errors and findings, a row-level finding answered once', async () => {
    const getHubSchemas = () =>
      Promise.resolve({
        hubs: [
          {
            id: 'hub1',
            fields: [
              { id: 'hf1', key: 'name', type: 'text' },
              { id: 'hf2', key: 'email', type: 'number' }
            ]
          }
        ]
      });
    await renderHubTable({}, { getHubSchemas });
    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({
        ruleErrors: { total: 2 }
      })
    );
    act(() => {
      handlers().setFindings([{ rowIndex: 1, message: 'Row looks wrong' }]);
    });

    const issues = handlers().getIssues(1);
    expect(issues).toEqual(
      expect.arrayContaining([
        {
          rowIndex: 1,
          entryId: 'entry2',
          message: 'Row looks wrong',
          severity: 'warning',
          source: 'assistant'
        },
        expect.objectContaining({
          rowIndex: 1,
          entryId: 'entry2',
          fieldKey: 'email',
          columnName: 'email',
          severity: 'error',
          source: 'rule'
        })
      ])
    );
    expect(issues).toHaveLength(2);
    expect(handlers().getIssues()).toHaveLength(3);

    act(() => {
      handlers().focusCell(0, 'email');
    });
    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({
        selection: { fieldKey: 'email', error: expect.any(String) }
      })
    );
  });

  it('shows no grid on a classic display, so nothing to select or scroll', async () => {
    await renderHubTable({ display_mode: undefined });

    await waitFor(() =>
      expect(handlers().getLiveState()).toMatchObject({
        rowCount: 2,
        showsGrid: false
      })
    );
    const live = handlers().getLiveState();
    expect(live).not.toHaveProperty('viewport');
    expect(live).not.toHaveProperty('selection');
  });

  const relationRows = ({ operation }: any) =>
    operation === 'get'
      ? Promise.resolve([
          {
            id: 'entry1',
            data: { name: 'Alice', email: 'alice@test.com' },
            relations: {
              household: { items: [{ id: 'h1', label: 'Smith' }], count: 1 },
              advisors: { items: [{ id: 'a1', label: 'Ann' }], count: 1 }
            }
          }
        ])
      : Promise.resolve({ updated: 1 });

  const renderRelationTable = async (props: Record<string, any> = {}) => {
    await renderHubTable(props, {
      dataHubAction: relationRows,
      getHubSchemas: relationSchemas
    });
    await waitFor(() =>
      expect(
        handlers()
          .getLiveState()
          .columns.find((column) => column.fieldKey === 'household')?.relation
      ).toEqual({ hubId: 'hub-households', many: false })
    );
  };

  it('reports a relation column as writable for the host and reads its links', async () => {
    await renderRelationTable();

    const household = handlers()
      .getLiveState()
      .columns.find((column) => column.fieldKey === 'household');
    expect(household?.readOnly).toBe(false);
    expect(
      handlers().getRows({ offset: 0, limit: 10 }).rows[0].relations
    ).toEqual({
      household: { items: [{ id: 'h1', label: 'Smith' }], count: 1 },
      advisors: { items: [{ id: 'a1', label: 'Ann' }], count: 1 }
    });
  });

  it('adds a shown record to a many-side cell beside the one it already links', async () => {
    publishShownRecords(FORM, 'advisors-table', 'hub-advisors', [
      { id: 'a2', label: 'Ben' }
    ]);
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'advisors', relation: { add: ['a1', 'a2'] } }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: 'Ann, Ben' }]);
    await waitFor(() =>
      expect(handlers().getRow(0)).toMatchObject({ advisors: 'Ann, Ben' })
    );
  });

  it('refuses a record the form has not shown beside one the cell already links, naming the new one', async () => {
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        {
          rowIndex: 0,
          fieldKey: 'advisors',
          relation: { add: ['a1', 'a-unseen'] }
        }
      ]);
    });

    expect(outcomes).toEqual([
      {
        ok: false,
        reason: 'not_shown',
        message: expect.stringContaining("'a-unseen'")
      }
    ]);
    expect(handlers().getRow(0)).toMatchObject({ advisors: 'Ann' });
  });

  it('counts a record named twice in one value once', async () => {
    publishShownRecords(FORM, 'households-table', 'hub-households', [
      { id: 'h2', label: 'Jones' }
    ]);
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', relation: { add: ['h2', 'h2'] } }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: 'Jones' }]);
  });

  it('refuses a list for a column that is not a relation', async () => {
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        // @ts-expect-error Runtime callers may pass a list instead of a scalar.
        { rowIndex: 0, fieldKey: 'email', value: ['a@test.com', 'b@test.com'] }
      ]);
    });

    expect(outcomes).toEqual([
      {
        ok: false,
        reason: 'invalid_value',
        message: expect.any(String)
      }
    ]);
    expect(handlers().getRow(0)).toMatchObject({ email: 'alice@test.com' });
  });

  it('records a hub cell it wrote as a value the host supplied', async () => {
    await renderRelationTable();

    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'email', value: 'entry-9' }
      ]);
    });

    expect(isHostWrittenValue(FORM, 'entry-9')).toBe(true);
  });

  it('links a record another table of the form has shown, by its entry id', async () => {
    publishShownRecords(FORM, 'households-table', 'hub-households', [
      { id: 'h2', label: 'Jones' }
    ]);
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', relation: { add: ['h2'] } }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: 'Jones' }]);
    await waitFor(() =>
      expect(handlers().getRow(0)).toMatchObject({ household: 'Jones' })
    );
  });

  it.each([{ held: 'h9' }, { held: ['h1', 'h9'] }])(
    'links a record independently held by a field ($held)',
    async ({ held }) => {
      Object.assign(fieldValues, { household_pick: held });
      await renderRelationTable();

      let outcomes: any;
      act(() => {
        outcomes = handlers().editCells([
          { rowIndex: 0, fieldKey: 'household', relation: { add: ['h9'] } }
        ]);
      });

      expect(outcomes).toEqual([{ ok: true, value: 'h9' }]);
      delete (fieldValues as any).household_pick;
    }
  );

  it('refuses a record the host itself wrote into a form field, until a table shows it', async () => {
    Object.assign(fieldValues, { household_pick: 'h9' });
    noteHostWrittenValues(FORM, ['h9']);
    await renderRelationTable();
    const linkHostWrittenRecord = () => {
      let outcomes: any;
      act(() => {
        outcomes = handlers().editCells([
          { rowIndex: 0, fieldKey: 'household', relation: { add: ['h9'] } }
        ]);
      });
      return outcomes;
    };

    expect(linkHostWrittenRecord()).toEqual([
      {
        ok: false,
        reason: 'not_shown',
        message: expect.stringContaining('h9')
      }
    ]);

    publishShownRecords(FORM, 'households-table', 'hub-households', [
      { id: 'h9', label: 'Nine' }
    ]);
    expect(linkHostWrittenRecord()).toEqual([{ ok: true, value: 'Nine' }]);
  });

  it('refuses a record the form has not shown, and two records on a single side', async () => {
    publishShownRecords(FORM, 'households-table', 'hub-households', [
      { id: 'h2', label: 'Jones' },
      { id: 'h3', label: 'Diaz' }
    ]);
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', relation: { add: ['h-unseen'] } },
        { rowIndex: 0, fieldKey: 'household', relation: { add: ['h2', 'h3'] } }
      ]);
    });

    expect(outcomes).toEqual([
      {
        ok: false,
        reason: 'not_shown',
        message: expect.stringContaining('h-unseen')
      },
      {
        ok: false,
        reason: 'invalid_value',
        message: expect.stringContaining('one record')
      }
    ]);
  });

  it('clears a complete relation cell explicitly', async () => {
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', relation: { clear: true } }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: '' }]);
    await waitFor(() =>
      expect(handlers().getRow(0)).toMatchObject({ household: '' })
    );
  });

  it('refuses a relation value that is not an entry id, leaving the cell linked', async () => {
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', value: 7 }
      ]);
    });

    expect(outcomes).toEqual([
      {
        ok: false,
        reason: 'invalid_value',
        message: expect.any(String)
      }
    ]);
    expect(handlers().getRow(0)).toMatchObject({ household: 'Smith' });
    expect(handlers().getLiveState().pending).toEqual({
      edits: 0,
      deletions: 0
    });
  });

  it('keeps a relation column the builder marked read-only closed to the host', async () => {
    await renderRelationTable({ readonly_hub_fields: ['hf3'] });

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', relation: { add: ['h1'] } }
      ]);
    });

    expect(outcomes).toEqual([
      { ok: false, reason: 'read_only', message: expect.any(String) }
    ]);
  });

  const hubWrites = (hub: jest.Mock) =>
    hub.mock.calls.filter(([options]: any) => options.operation !== 'get');

  const renderDefaultRelation = async (
    setting = 'hidden_hub_fields',
    fieldType = 'hidden'
  ) => {
    const hub = jest.fn(({ operation }: { operation: string }) =>
      operation === 'create'
        ? Promise.resolve({ id: 'entry3', data: { name: 'Cara' } })
        : dataHubAction({ operation })
    );
    await renderHubTable(
      {
        [setting]: ['hf3'],
        row_defaults: [
          {
            hub_field_id: 'hf3',
            hub_field_key: 'household',
            source: 'field',
            field_type: fieldType,
            field_key: 'household_pick'
          }
        ]
      },
      { dataHubAction: hub, getHubSchemas: relationSchemas }
    );
    return hub;
  };

  it('saves the hidden relation default when a person adds a row in the grid', async () => {
    Object.assign(fieldValues, { household_pick: 'h2' });
    const hub = await renderDefaultRelation();
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
    const names = screen
      .getAllByRole('gridcell')
      .filter((cell) => cell.getAttribute('aria-colindex') === '1');
    fireEvent.doubleClick(names[2]);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Cara' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    clickSave();
    await waitFor(() => expect(hubWrites(hub)).toHaveLength(1));
    expect(hubWrites(hub)[0][0]).toMatchObject({
      operation: 'create',
      data: { name: 'Cara' },
      relations: { household: ['h2'] }
    });
  });

  it.each(['missing', 'host-written'])(
    'blocks an unlinked create when a hidden relation default is %s',
    async (source) => {
      if (source === 'host-written') {
        Object.assign(fieldValues, { household_pick: 'h9' });
        noteHostWrittenValues(FORM, ['h9']);
      }
      const hub = await renderDefaultRelation();
      let rowIndex = -1;
      act(() => {
        rowIndex = handlers().addRow();
      });
      act(() => {
        handlers().editCells([{ rowIndex, fieldKey: 'name', value: 'Cara' }]);
      });
      expect(handlers().getPendingEdits()).toMatchObject({ blocked: true });
      expect(handlers().getIssues(rowIndex)).toEqual([
        {
          rowIndex,
          severity: 'error',
          source: 'rule',
          message: expect.stringMatching(
            source === 'missing'
              ? /select.*linked record.*form/i
              : /Robin.*not.*shown/i
          )
        }
      ]);
      expect(handlers().getIssues(0)).toEqual([]);
      expect(handlers().getIssues()).toEqual(handlers().getIssues(rowIndex));
      expect(handlers().getIssues(rowIndex)[0].message).not.toMatch(
        /household_pick|h9/
      );
      expect(handlers().getLiveState().ruleErrors).toEqual({ total: 1 });
      expect(await hostSave()).toMatchObject({ ok: false, reason: 'blocked' });
      expect(hubWrites(hub)).toHaveLength(0);
    }
  );

  it('explains that a locked link needs a single-value source when the field holds a list', async () => {
    Object.assign(fieldValues, { household_pick: ['h1', 'h2'] });
    const hub = await renderDefaultRelation(
      'readonly_hub_fields',
      'multiselect'
    );
    act(() => handlers().addRow());
    act(() => {
      handlers().editCells([{ rowIndex: 2, fieldKey: 'name', value: 'Cara' }]);
    });
    expect(handlers().getIssues(2)).toMatchObject([
      { message: expect.stringMatching(/single.value.*field/i) }
    ]);
    expect(await hostSave()).toMatchObject({ ok: false, reason: 'blocked' });
    expect(hubWrites(hub)).toHaveLength(0);
  });

  it('names the field that supplied the winning locked default', async () => {
    Object.assign(fieldValues, { name_key: 'h1', household_pick: 'h9' });
    noteHostWrittenValues(FORM, ['h9']);
    internalState[FORM].fields = {
      household_pick: new Field('household_pick', FORM)
    };
    internalState[FORM].steps = {
      start: {
        servar_fields: [
          { servar: { key: 'household_pick', name: 'Choose family' } }
        ]
      }
    };
    await renderRelationTable({
      readonly_hub_fields: ['hf3'],
      row_defaults: [
        { hub_field_id: 'hf3', source: 'field', field_key: 'name_key' },
        { hub_field_id: 'hf3', source: 'field', field_key: 'household_pick' },
        { hub_field_id: 'hf3', source: 'field', field_key: 'age_key' }
      ]
    });
    act(() => handlers().addRow());
    act(() => {
      handlers().editCells([{ rowIndex: 1, fieldKey: 'name', value: 'Cara' }]);
    });
    expect(handlers().getIssues(1)).toMatchObject([
      { message: expect.stringContaining('Choose family') }
    ]);
  });

  it('directs the person to a table and accepts the same host-written default on a replacement row once shown', async () => {
    Object.assign(fieldValues, { household_pick: 'h9' });
    noteHostWrittenValues(FORM, ['h9']);
    publishShownRecords(FORM, 'advisors-table', 'hub-advisors', [
      { id: 'h9', label: 'Advisor' }
    ]);
    const hub = await renderDefaultRelation();
    const addRow = () => {
      let rowIndex = -1;
      act(() => {
        rowIndex = handlers().addRow();
      });
      act(() => {
        handlers().editCells([{ rowIndex, fieldKey: 'name', value: 'Cara' }]);
      });
      return rowIndex;
    };

    const blockedRow = addRow();
    expect(handlers().getIssues(blockedRow)[0].message).toMatch(/\btable\b/i);
    publishShownRecords(FORM, 'households-table', 'hub-households', [
      { id: 'h9', label: 'Nine' }
    ]);
    expect(await hostSave()).toMatchObject({ ok: false, reason: 'blocked' });
    act(() => handlers().deleteRow(blockedRow));
    addRow();
    expect(await hostSave()).toMatchObject({ ok: true, rowErrors: [] });
    expect(hubWrites(hub).map(([options]) => options)).toMatchObject([
      { operation: 'create', relations: { household: ['h9'] } }
    ]);
  });

  it('names the visible selector and clears the block when the row is replaced', async () => {
    internalState[FORM].fields = {
      household_pick: new Field('household_pick', FORM)
    };
    internalState[FORM].steps = {
      start: {
        servar_fields: [
          { servar: { key: 'household_pick', name: 'Choose family' } }
        ]
      }
    };
    const hub = await renderDefaultRelation('readonly_hub_fields', 'dropdown');
    act(() => {
      handlers().addRow();
    });
    act(() => {
      handlers().editCells([{ rowIndex: 2, fieldKey: 'name', value: 'Cara' }]);
    });
    expect(handlers().getIssues(2)).toMatchObject([
      { message: expect.stringContaining('Choose family') }
    ]);
    Object.assign(fieldValues, { household_pick: 'h2' });
    act(() => handlers().deleteRow(2));
    expect(handlers().getIssues()).toEqual([]);
    expect(handlers().getPendingEdits()).toMatchObject({ blocked: false });
    act(() => {
      handlers().addRow();
    });
    act(() => {
      handlers().editCells([{ rowIndex: 3, fieldKey: 'name', value: 'Cara' }]);
    });
    expect(await hostSave()).toMatchObject({ ok: true, rowErrors: [] });
    expect(hubWrites(hub).map(([options]) => options)).toMatchObject([
      { operation: 'create', relations: { household: ['h2'] } }
    ]);
  });

  it.each([
    ['hidden_hub_fields', 'unknown_column'],
    ['readonly_hub_fields', 'read_only']
  ])(
    'creates a row with its %s relation default without allowing reassignment',
    async (setting, reason) => {
      Object.assign(fieldValues, { household_pick: 'h2' });
      const hub = await renderDefaultRelation(setting);
      let rowIndex = -1;
      act(() => {
        rowIndex = handlers().addRow();
      });
      Object.assign(fieldValues, { household_pick: 'h3' });
      act(() => {
        handlers().editCells([{ rowIndex, fieldKey: 'name', value: 'Cara' }]);
      });
      expect(hubWrites(hub)).toHaveLength(0);
      expect(await hostSave()).toMatchObject({
        created: [{ rowIndex, entryId: 'entry3' }]
      });
      const [[created]] = hubWrites(hub);
      expect(created).toMatchObject({
        operation: 'create',
        relations: { household: ['h2'] }
      });
      expect(created.data).not.toHaveProperty('household');
      const row = handlers().getRows({ offset: rowIndex, limit: 1 }).rows[0];
      if (setting === 'hidden_hub_fields') {
        expect(row.relations?.household).toBeUndefined();
      } else {
        expect(row.relations?.household).toEqual({
          items: [{ id: 'h2', label: null }],
          count: 1
        });
      }
      expect(
        handlers().editCells([
          { rowIndex, fieldKey: 'household', relation: { add: ['h3'] } }
        ])
      ).toMatchObject([{ ok: false, reason }]);
      act(() => {
        handlers().editCells([{ rowIndex, fieldKey: 'name', value: 'Carla' }]);
      });
      await hostSave();
      const [, [updated]] = hubWrites(hub);
      expect(updated.operation).toBe('update');
      expect(updated).not.toHaveProperty('relations');
    }
  );

  const refusal = (message: string) =>
    Promise.reject({ response: { data: { error: message } } });
  const stagedRows = () =>
    Promise.resolve([
      {
        id: 'entry1',
        data: { name: 'Alice', email: 'alice@test.com' },
        verified: false
      },
      {
        id: 'entry2',
        data: { name: 'Bob', email: 'bob@test.com' },
        verified: false
      }
    ]);

  it.each(['scalar', 'mixed', 'relation'])(
    'does not verify an unconfirmed %s update',
    async (mode) => {
      const hub = jest.fn(async ({ operation }: { operation: string }) =>
        operation === 'get' ? stagedRows() : {}
      );
      await renderHubTable(
        { hub_verification: 'unverified', hub_auto_verify: true },
        {
          dataHubAction: hub,
          ...(mode !== 'scalar' ? { getHubSchemas: relationSchemas } : {})
        }
      );
      Object.assign(fieldValues, { household_pick: 'h2' });
      act(() => {
        handlers().editCells(
          mode === 'relation'
            ? [
                {
                  rowIndex: 0,
                  fieldKey: 'household',
                  relation: { add: ['h2'] }
                }
              ]
            : [{ rowIndex: 0, fieldKey: 'name', value: 'Alicia' }]
        );
      });
      expect(await hostSave()).toMatchObject({
        rowErrors: [{ rowIndex: 0, message: expect.any(String) }]
      });
      expect(hubWrites(hub).map(([options]) => options.operation)).toEqual([
        'update'
      ]);
    }
  );

  it.each(['missing count', 'zero', 'multiple', 'unknown field'])(
    'reports an unconfirmed verification with %s',
    async (reply) => {
      const hub = async ({ operation }: { operation: string }) => {
        if (operation === 'get') return stagedRows();
        if (operation === 'update') return { updated: 1 };
        if (reply === 'unknown field')
          throw {
            response: {
              data: { errors: [{ field_errors: { other: 'Invalid record' } }] }
            }
          };
        if (reply === 'missing count') return {};
        return { verified_count: reply === 'zero' ? 0 : 2 };
      };
      await renderHubTable(
        { hub_verification: 'unverified', hub_auto_verify: true },
        { dataHubAction: hub, getHubSchemas: relationSchemas }
      );
      act(() => {
        handlers().editCells([
          { rowIndex: 0, fieldKey: 'name', value: 'Alicia' }
        ]);
      });
      expect(await hostSave()).toMatchObject({
        rowErrors: [{ rowIndex: 0, message: expect.any(String) }]
      });
    }
  );

  it('can create an unverified row when an optional inverse default is blank', async () => {
    const schema = await relationSchemas();
    Object.assign(schema.hubs[0].fields[2], { relation_inverse: 'people' });
    const hub = jest.fn(async ({ operation }: { operation: string }) =>
      operation === 'create'
        ? { id: 'entry3', data: { name: 'Cara' } }
        : dataHubAction({ operation })
    );
    await renderHubTable(
      {
        hub_verification: 'all',
        row_defaults: [
          { hub_field_id: 'hf3', source: 'field', field_key: 'household_pick' }
        ]
      },
      { dataHubAction: hub, getHubSchemas: async () => schema }
    );
    act(() => handlers().addRow());
    act(() => {
      handlers().editCells([{ rowIndex: 2, fieldKey: 'name', value: 'Cara' }]);
    });
    expect(await hostSave()).toMatchObject({ ok: true, rowErrors: [] });
    expect(hubWrites(hub)[0][0]).not.toHaveProperty('relations');
  });

  it.each(['unverified', 'all'])(
    'blocks an inverse default before creating an unverified row (verification %s)',
    async (verification) => {
      const schema = await relationSchemas();
      Object.assign(schema.hubs[0].fields[2], { relation_inverse: 'people' });
      const hub = jest.fn(dataHubAction);
      await renderHubTable(
        {
          hub_verification: verification,
          hidden_hub_fields: ['hf3'],
          row_defaults: [{ hub_field_id: 'hf3', source: 'static', value: 'h2' }]
        },
        { dataHubAction: hub, getHubSchemas: async () => schema }
      );
      act(() => handlers().addRow());
      act(() => {
        handlers().editCells([
          { rowIndex: 2, fieldKey: 'name', value: 'Cara' }
        ]);
      });
      expect(handlers().getIssues(2)).toMatchObject([
        { message: expect.stringMatching(/unverified/i) }
      ]);
      expect(await hostSave()).toMatchObject({ ok: false, reason: 'blocked' });
      expect(hubWrites(hub)).toHaveLength(0);
    }
  );

  it.each(['verified', 'unverified'])(
    'enforces a required locked link with a blank static default on %s rows',
    async (verification) => {
      const schema = await relationSchemas();
      Object.assign(schema.hubs[0].fields[2], { required: true });
      const hub = jest.fn(async ({ operation }: { operation: string }) => {
        if (operation === 'get')
          return verification === 'verified'
            ? dataHubAction({ operation })
            : stagedRows();
        if (operation === 'create')
          return { id: 'entry3', data: { name: 'Cara' } };
        return refusal('Household is required');
      });
      await renderHubTable(
        {
          hidden_hub_fields: ['hf3'],
          hub_verification: verification,
          hub_auto_verify: true,
          row_defaults: [{ hub_field_id: 'hf3', source: 'static', value: ' ' }]
        },
        { dataHubAction: hub, getHubSchemas: async () => schema }
      );
      act(() => {
        handlers().addRow();
      });
      act(() => {
        handlers().editCells([
          { rowIndex: 2, fieldKey: 'name', value: 'Cara' }
        ]);
      });
      const result = await hostSave();
      if (verification === 'verified') {
        expect(handlers().getIssues(2)).toMatchObject([
          { message: expect.stringMatching(/configur/i) }
        ]);
        expect(result).toMatchObject({ ok: false, reason: 'blocked' });
        expect(hubWrites(hub)).toHaveLength(0);
      } else {
        expect(hubWrites(hub).map(([options]) => options)).toMatchObject([
          { operation: 'create', verification: 'unverified' },
          { operation: 'verify', where: [{ entryId: 'entry3' }] }
        ]);
        expect(result.rowErrors).toEqual([
          { rowIndex: 2, message: 'Household is required' }
        ]);
      }
    }
  );

  it.each(['present', 'missing', 'untyped', 'another hub'])(
    'refuses a create without schema when a locked default is %s',
    async (value) => {
      if (value !== 'missing')
        Object.assign(fieldValues, { household_pick: 'h2' });
      const hub = jest.fn(dataHubAction);
      await renderHubTable(
        {
          hidden_hub_fields: ['hf3'],
          row_defaults: [
            {
              hub_field_id: 'hf3',
              hub_field_key: 'household',
              source: 'field',
              field_key: 'household_pick'
            }
          ]
        },
        {
          dataHubAction: hub,
          getHubSchemas: async () => {
            if (value === 'untyped' || value === 'another hub') {
              const schema = await relationSchemas();
              if (value === 'untyped') schema.hubs[0].fields[2].type = '';
              else schema.hubs[0].id = 'other';
              return schema;
            }
            throw new Error('Schema unavailable');
          }
        }
      );
      act(() => {
        handlers().addRow();
      });
      act(() => {
        handlers().editCells([
          { rowIndex: 2, fieldKey: 'name', value: 'Cara' }
        ]);
      });
      expect(handlers().getIssues(2)).toMatchObject([
        { message: expect.stringMatching(/schema/i) }
      ]);
      expect(await hostSave()).toMatchObject({ ok: false, reason: 'blocked' });
      expect(hubWrites(hub)).toHaveLength(0);
    }
  );

  it('ignores a late load from an unmounted table without losing the newer records across tabs', async () => {
    let finish!: (rows: unknown[]) => void;
    const loading = new Promise<unknown[]>((resolve) => {
      finish = resolve;
    });
    const old = render(
      <TableElement
        element={makeElement({
          data_source: 'hub',
          hub_id: 'hub1',
          columns: HUB_COLUMNS
        })}
        formId={FORM}
        responsiveStyles={mockStyles()}
        client={{ dataHubAction: () => loading }}
      />
    );
    old.unmount();
    await renderHubTable();
    cleanup();
    expect(isShownRecord(FORM, 'hub1', 'entry1')).toBe(true);
    await act(async () => {
      finish([{ id: 'unseen', data: { name: 'Old' } }]);
    });
    expect(isShownRecord(FORM, 'hub1', 'unseen')).toBe(false);
    expect(isShownRecord(FORM, 'hub1', 'entry1')).toBe(true);
  });

  it('reports an unconfirmed deletion even after its row left the grid', async () => {
    await renderHubTable();
    act(() => handlers().deleteRow(1));
    expect(await hostSave()).toMatchObject({
      rowErrors: [{ rowIndex: 1, message: expect.any(String) }]
    });
  });
  it('reports what is waiting to be saved', async () => {
    await renderHubTable();
    expect(handlers().getPendingEdits()).toEqual({
      revision: expect.any(String),
      edits: 0,
      deletions: 0,
      newRows: 0,
      blocked: false
    });

    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'email', value: 'b@x.com' }
      ]);
      handlers().addRow();
    });

    await waitFor(() =>
      expect(handlers().getPendingEdits()).toEqual({
        revision: expect.any(String),
        edits: 1,
        deletions: 0,
        newRows: 1,
        blocked: false
      })
    );
  });

  it('saves the buffered edits and reports the row it created', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      Promise.resolve(
        operation === 'get'
          ? [
              {
                id: 'entry1',
                data: { name: 'Alice', email: 'alice@test.com' }
              },
              { id: 'entry2', data: { name: 'Bob', email: 'bob@test.com' } }
            ]
          : operation === 'create'
          ? { id: 'entry3', data: { name: 'Cara' } }
          : { updated: 1 }
      )
    );
    await renderHubTable({}, { dataHubAction });

    let newRow = -1;
    act(() => {
      newRow = handlers().addRow();
    });
    act(() => {
      handlers().editCells([
        { rowIndex: newRow, fieldKey: 'name', value: 'Cara' },
        { rowIndex: 1, fieldKey: 'email', value: 'bob@new.com' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 2 })
    );

    const outcome = await hostSave();

    expect(outcome).toEqual({
      ok: true,
      saved: 2,
      created: [{ rowIndex: newRow, entryId: 'entry3' }],
      rowErrors: []
    });
    expect(hubWrites(dataHubAction)).toHaveLength(2);
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toEqual({
        revision: expect.any(String),
        edits: 0,
        deletions: 0,
        newRows: 0,
        blocked: false
      })
    );
  });

  it('refuses a save with nothing waiting, and reports a row the Hub rejected', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      operation === 'get'
        ? Promise.resolve([
            { id: 'entry1', data: { name: 'Alice', email: 'a@x.com' } }
          ])
        : refusal('Email is taken')
    );
    await renderHubTable({}, { dataHubAction });

    let outcome = await hostSave();
    expect(outcome).toMatchObject({ ok: false, reason: 'nothing_to_save' });

    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'email', value: 'b@x.com' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    outcome = await hostSave();
    expect(outcome).toMatchObject({
      ok: true,
      rowErrors: [{ rowIndex: 0, message: 'Email is taken' }]
    });
  });

  it('holds a save back while a validated row breaks a rule, as the table’s own Save is', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      Promise.resolve(
        operation === 'get'
          ? [{ id: 'entry1', data: { name: 'Alice', email: 'not a number' } }]
          : { updated: 1 }
      )
    );
    const getHubSchemas = () =>
      Promise.resolve({
        hubs: [
          {
            id: 'hub1',
            fields: [
              { id: 'hf1', key: 'name', type: 'text' },
              { id: 'hf2', key: 'email', type: 'number' }
            ]
          }
        ]
      });
    await renderHubTable({}, { dataHubAction, getHubSchemas });

    act(() => {
      handlers().editCells([{ rowIndex: 0, fieldKey: 'name', value: 'Al' }]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toEqual({
        revision: expect.any(String),
        edits: 1,
        deletions: 0,
        newRows: 0,
        blocked: true
      })
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    const outcome = await hostSave();

    expect(outcome).toMatchObject({ ok: false, reason: 'blocked' });
    expect(hubWrites(dataHubAction)).toHaveLength(0);
    expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 });
  });

  it('reports only the rows the Hub refused in this save, not an error an earlier save left', async () => {
    const dataHubAction = jest.fn(({ operation, where }: any) =>
      operation === 'get'
        ? stagedRows()
        : where[0].entryId === 'entry1'
        ? refusal('Email is taken')
        : Promise.resolve({ updated: 1 })
    );
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });

    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'email', value: 'taken@test.com' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    let outcome = await hostSave();
    expect(outcome).toMatchObject({
      rowErrors: [{ rowIndex: 0, message: 'Email is taken' }]
    });
    await waitFor(() =>
      expect(handlers().getIssues(0)).toEqual([
        expect.objectContaining({
          fieldKey: 'email',
          message: 'Email is taken'
        })
      ])
    );

    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'name', value: 'Robert' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({
        edits: 1,
        blocked: false
      })
    );
    outcome = await hostSave();

    expect(outcome).toEqual({ ok: true, saved: 1, created: [], rowErrors: [] });
  });

  it('reports a row the Hub would not delete, back where the table restored it', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      operation === 'get'
        ? stagedRows()
        : operation === 'delete'
        ? refusal('Entry is locked')
        : Promise.resolve({ updated: 1 })
    );
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });

    act(() => {
      handlers().deleteRow(1);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toEqual({
        revision: expect.any(String),
        edits: 0,
        deletions: 1,
        newRows: 0,
        blocked: false
      })
    );
    const outcome = await hostSave();

    expect(outcome).toEqual({
      ok: true,
      saved: 1,
      created: [],
      rowErrors: [{ rowIndex: 1, message: 'Entry is locked' }]
    });
    await waitFor(() =>
      expect(handlers().getRow(1)).toMatchObject({ name: 'Bob' })
    );
  });

  it('reports a staged row the Hub stored with a rule error, a new one beside the entry it got', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      operation === 'get'
        ? stagedRows()
        : Promise.resolve(
            operation === 'create'
              ? { id: 'entry3', data: {}, error: 'Name must be unique' }
              : { updated: 1, error: 'Email looks wrong' }
          )
    );
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });

    let newRow = -1;
    act(() => {
      newRow = handlers().addRow();
    });
    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'email', value: 'alice' },
        { rowIndex: newRow, fieldKey: 'name', value: 'Alice' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 2 })
    );
    const outcome = await hostSave();

    expect(outcome).toEqual({
      ok: true,
      saved: 2,
      created: [{ rowIndex: newRow, entryId: 'entry3' }],
      rowErrors: [
        { rowIndex: 0, message: 'Email looks wrong' },
        { rowIndex: newRow, message: 'Name must be unique' }
      ]
    });
  });

  it('reports a saved row the Hub then would not validate', async () => {
    const dataHubAction = jest.fn(({ operation, where }: any) =>
      operation === 'get'
        ? stagedRows()
        : operation !== 'verify'
        ? Promise.resolve({ updated: 1 })
        : where[0].entryId === 'entry1'
        ? Promise.reject({
            response: {
              data: { errors: [{ field_errors: { hf2: 'Email is required' } }] }
            }
          })
        : refusal('Validation is unavailable')
    );
    const getHubSchemas = () =>
      Promise.resolve({
        hubs: [
          {
            id: 'hub1',
            unverified_enabled: true,
            fields: [
              { id: 'hf1', key: 'name', type: 'text' },
              { id: 'hf2', key: 'email', type: 'text' }
            ]
          }
        ]
      });
    await renderHubTable(
      { hub_verification: 'unverified', hub_auto_verify: true },
      { dataHubAction, getHubSchemas }
    );

    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'name', value: 'Al' },
        { rowIndex: 1, fieldKey: 'name', value: 'Rob' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 2 })
    );
    const outcome = await hostSave();

    expect(outcome).toEqual({
      ok: true,
      saved: 2,
      created: [],
      rowErrors: [
        { rowIndex: 0, message: 'Email is required' },
        { rowIndex: 1, message: 'Validation is unavailable' }
      ]
    });
  });

  // A Hub whose writes stay unanswered until the test answers them
  const heldHub = (rows: () => Promise<unknown>) => {
    const held: Array<{
      options: any;
      resolve: (answer: unknown) => void;
      reject: (error: unknown) => void;
    }> = [];
    const dataHubAction = jest.fn((options: any) =>
      options.operation === 'get'
        ? rows()
        : new Promise((resolve, reject) =>
            held.push({ options, resolve, reject })
          )
    );
    return { dataHubAction, held };
  };
  const clickSave = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  it.each([false, true])(
    'does not publish a create settling after unmount (relations enabled %s)',
    async (enabled) => {
      const { dataHubAction, held } = heldHub(stagedRows);
      await renderHubTable(
        {},
        {
          dataHubAction,
          ...(enabled ? { getHubSchemas: relationSchemas } : {})
        }
      );
      act(() => {
        handlers().addRow();
      });
      act(() => {
        handlers().editCells([
          { rowIndex: 2, fieldKey: 'name', value: 'Cara' }
        ]);
      });
      clickSave();
      await waitFor(() => expect(held).toHaveLength(1));
      cleanup();
      await act(async () =>
        held[0].resolve({ id: 'unseen', data: { name: 'Cara' } })
      );
      expect(isShownRecord(FORM, 'hub1', 'unseen')).toBe(false);
      expect(isShownRecord(FORM, 'hub1', 'entry1')).toBe(true);
    }
  );

  it('waits behind a write the person’s own save still has out, and reports neither its new row nor its error', async () => {
    const { dataHubAction, held } = heldHub(stagedRows);
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });

    let newRow = -1;
    act(() => {
      newRow = handlers().addRow();
    });
    act(() => {
      handlers().editCells([
        { rowIndex: newRow, fieldKey: 'name', value: 'Cara' },
        { rowIndex: 0, fieldKey: 'email', value: 'taken@test.com' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 2 })
    );
    clickSave();
    await waitFor(() => expect(held).toHaveLength(1));

    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'name', value: 'Robert' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    const saving = confirmedSave();

    expect(held[0].options.operation).toBe('create');
    held[0].resolve({ id: 'entry3', data: {} });
    await waitFor(() => expect(held).toHaveLength(2));
    expect(held[1].options.where).toEqual([{ entryId: 'entry1' }]);
    held[1].reject({ response: { data: { error: 'Email is taken' } } });
    await waitFor(() => expect(held).toHaveLength(3));
    expect(held[2].options).toMatchObject({
      operation: 'update',
      where: [{ entryId: 'entry2' }],
      data: { name: 'Robert' }
    });
    held[2].resolve({ updated: 1 });

    expect(await settle(saving)).toEqual({
      ok: true,
      saved: 1,
      created: [],
      rowErrors: []
    });
  });

  it('answers blocked when the write it waited behind leaves a validated row refused', async () => {
    const { dataHubAction, held } = heldHub(() =>
      Promise.resolve([
        { id: 'entry1', data: { name: 'Alice', email: 'alice@test.com' } },
        { id: 'entry2', data: { name: 'Bob', email: 'bob@test.com' } }
      ])
    );
    await renderHubTable({}, { dataHubAction });

    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'email', value: 'taken@test.com' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    clickSave();
    await waitFor(() => expect(held).toHaveLength(1));

    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'name', value: 'Robert' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    const saving = confirmedSave();
    held[0].reject({ response: { data: { error: 'Email is taken' } } });

    expect(await settle(saving)).toMatchObject({
      ok: false,
      reason: 'blocked'
    });
    expect(held).toHaveLength(1);
    expect(handlers().getPendingEdits()).toEqual({
      revision: expect.any(String),
      edits: 1,
      deletions: 0,
      newRows: 0,
      blocked: true
    });
  });

  it('rejects a changed value with the same edit count even when changed after save was requested', async () => {
    const hub = jest.fn(dataHubAction);
    await renderHubTable({}, { dataHubAction: hub });
    act(() => {
      handlers().editCells([{ rowIndex: 0, fieldKey: 'name', value: 'Al' }]);
    });
    const pending = handlers().getPendingEdits();
    let saving!: Promise<unknown>;
    act(() => {
      saving = confirmedSave();
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'name', value: 'Alicia' }
      ]);
    });
    expect(await settle(saving)).toMatchObject({
      ok: false,
      reason: 'stale_revision'
    });
    expect(handlers().getPendingEdits()?.revision).not.toBe(pending?.revision);
    expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 });
    expect(hubWrites(hub)).toHaveLength(0);
    expect(await hostSave()).toMatchObject({ ok: true, saved: 1 });
    expect(hubWrites(hub)[0][0]).toMatchObject({ data: { name: 'Alicia' } });
  });

  it('saves nothing for a table that went away while the save waited', async () => {
    const { dataHubAction, held } = heldHub(stagedRows);
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });

    act(() => {
      handlers().editCells([{ rowIndex: 0, fieldKey: 'name', value: 'Al' }]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    clickSave();
    await waitFor(() => expect(held).toHaveLength(1));
    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'name', value: 'Robert' }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    const saving = confirmedSave();

    cleanup();
    held[0].resolve({ updated: 1 });

    expect(await settle(saving)).toMatchObject({
      ok: false,
      reason: 'nothing_to_save'
    });
    expect(held).toHaveLength(1);
  });

  it('saves nothing for a table that goes away while the save waits for it to render', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      operation === 'get' ? stagedRows() : Promise.resolve({ updated: 1 })
    );
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });
    act(() => {
      handlers().editCells([{ rowIndex: 0, fieldKey: 'name', value: 'Al' }]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );

    let saving: Promise<unknown> = Promise.resolve();
    await act(async () => {
      saving = confirmedSave();
      // The scope holds the render back, so the save is left waiting for it
      await new Promise((resolve) => setTimeout(resolve, 0));
      cleanup();
    });

    expect(await settle(saving)).toMatchObject({
      ok: false,
      reason: 'nothing_to_save'
    });
    expect(hubWrites(dataHubAction)).toHaveLength(0);
  });

  it('runs a second save only after the first has answered, on the buffer the first left', async () => {
    const { dataHubAction, held } = heldHub(stagedRows);
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });

    act(() => {
      handlers().editCells([{ rowIndex: 0, fieldKey: 'name', value: 'Al' }]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    clickSave();
    await waitFor(() => expect(held).toHaveLength(1));
    act(() => {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'name', value: 'Robert' }
      ]);
      handlers().deleteRow(0);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({
        edits: 1,
        deletions: 1
      })
    );
    const first = confirmedSave();
    const second = confirmedSave();

    held[0].resolve({ updated: 1 });
    await waitFor(() => expect(held).toHaveLength(2));
    held[1].resolve({ updated: 1 });
    await waitFor(() => expect(held).toHaveLength(3));
    held[2].resolve({ deleted: 1 });

    expect(await settle(first)).toEqual({
      ok: true,
      saved: 2,
      created: [],
      rowErrors: []
    });
    expect(await settle(second)).toMatchObject({
      ok: false,
      reason: 'nothing_to_save'
    });
    expect(held.slice(1).map(({ options }) => options)).toEqual([
      expect.objectContaining({
        operation: 'update',
        where: [{ entryId: 'entry2' }],
        data: { name: 'Robert' }
      }),
      expect.objectContaining({
        operation: 'delete',
        where: [{ entryId: 'entry1' }]
      })
    ]);
  });

  it('answers only once the Hub has answered a relation link saved with the edits', async () => {
    publishShownRecords(FORM, 'households-table', 'hub-households', [
      { id: 'h2', label: 'Jones' }
    ]);
    const dataHubAction = jest.fn((options: any) =>
      options.operation === 'get'
        ? relationRows(options)
        : refusal('Household is closed')
    );
    await renderHubTable({}, { dataHubAction, getHubSchemas: relationSchemas });
    await waitFor(() =>
      expect(
        handlers()
          .getLiveState()
          .columns.some((column) => column.fieldKey === 'household')
      ).toBe(true)
    );

    act(() => {
      handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', relation: { add: ['h2'] } }
      ]);
    });
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 1 })
    );
    const outcome = await hostSave();

    expect(hubWrites(dataHubAction)).toEqual([
      [
        expect.objectContaining({
          operation: 'update',
          relations: { household: { add: ['h2'], remove: ['h1'] } }
        })
      ]
    ]);
    expect(outcome).toEqual({
      ok: true,
      saved: 1,
      created: [],
      rowErrors: [{ rowIndex: 0, message: 'Household is closed' }]
    });
  });
});

describe('the spreadsheet handle', () => {
  const gridColumns = [
    { name: 'Name', field_id: 'f1', field_type: 'text', field_key: 'name' },
    { name: 'Age', field_id: 'f2', field_type: 'text', field_key: 'age' }
  ];

  beforeEach(() => {
    stubLayout();
  });

  afterEach(() => {
    restoreLayout?.();
  });

  it('refuses a row the grid is not showing and reports the rows it is', async () => {
    const ref = React.createRef<SpreadsheetTableHandle>();
    render(
      <SpreadsheetTable
        ref={ref}
        columns={gridColumns.slice(0, 1)}
        rowIndices={[0, 2]}
        fieldValues={{ name: ['Alice', 'Bob', 'Cara'] }}
        canEdit
        onCellsEdit={jest.fn()}
      />
    );
    await screen.findByText('Cara');

    expect(ref.current!.getSelection()).toBeNull();
    let focused: boolean | undefined;
    act(() => {
      focused = ref.current!.focusCell(1, 'name');
    });
    expect(focused).toBe(false);
    act(() => {
      focused = ref.current!.focusCell(2, 'name');
    });
    expect(focused).toBe(true);
    await waitFor(() =>
      expect(ref.current!.getSelection()).toEqual({
        rowIndex: 2,
        fieldKey: 'name'
      })
    );
    expect(ref.current!.getVisibleRowIndexes()).toEqual([0, 2]);
  });

  it('selects the whole row when no column is named', async () => {
    const ref = React.createRef<SpreadsheetTableHandle>();
    render(
      <SpreadsheetTable
        ref={ref}
        columns={gridColumns}
        rowIndices={[0, 1]}
        fieldValues={{ name: ['Alice', 'Bob'], age: ['30', '40'] }}
        canEdit
        onCellsEdit={jest.fn()}
      />
    );
    await screen.findByText('Bob');

    act(() => {
      ref.current!.focusCell(1);
    });
    await waitFor(() =>
      expect(ref.current!.getSelection()).toEqual({
        rowIndex: 1,
        fieldKey: 'name',
        extended: true
      })
    );
    expect(
      screen.getByText('Bob').closest('[aria-selected="true"]')
    ).not.toBeNull();
    expect(
      screen.getByText('40').closest('[aria-selected="true"]')
    ).not.toBeNull();
  });

  it('refuses a row a column filter hides and keeps the filter', async () => {
    const ref = React.createRef<SpreadsheetTableHandle>();
    render(
      <SpreadsheetTable
        ref={ref}
        columns={gridColumns.slice(0, 1)}
        rowIndices={[0, 1]}
        fieldValues={{ name: ['Alice', 'Bob'] }}
        canEdit
        onCellsEdit={jest.fn()}
      />
    );
    await screen.findByText('Bob');
    fireEvent.contextMenu(screen.getByRole('columnheader', { name: /^Name/ }), {
      clientX: 10,
      clientY: 10
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Filter…' }));
    const dialog = screen.getByRole('dialog', { name: 'Filter column Name' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Bob' }));
    const cellTexts = () =>
      screen.getAllByRole('gridcell').map((gridCell) => gridCell.textContent);
    expect(cellTexts()).not.toContain('Bob');

    let focused: boolean | undefined;
    act(() => {
      focused = ref.current!.focusCell(1, 'name');
    });
    expect(focused).toBe(false);
    expect(cellTexts()).not.toContain('Bob');
    expect(ref.current!.getSelection()).toBeNull();
  });
});
