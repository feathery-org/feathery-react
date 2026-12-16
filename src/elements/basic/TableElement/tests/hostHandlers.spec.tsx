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
import type { TableHandlers } from '../../../../utils/formActions/tables';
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
const hostSave = () => settle(handlers().saveEdits());

beforeEach(() => {
  (internalState as any)[FORM] = {};
});

afterEach(() => {
  _clearShownHubRecords();
  delete (internalState as any)[FORM];
  delete (fieldValues as any).name_key;
  delete (fieldValues as any).age_key;
  delete (fieldValues as any).household_pick;
  sessionStorage.clear();
});

describe('a field-backed classic table', () => {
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
    await expect(handlers().saveEdits()).resolves.toMatchObject({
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
        client={{ dataHubAction, ...clientOverride }}
      />
    );
    await screen.findByText('Alice');
  };

  beforeEach(() => {
    stubLayout();
  });

  afterEach(() => {
    restoreLayout?.();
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
          .columns.find((column) => column.fieldKey === 'household')?.links
      ).toEqual({ hubId: 'hub-households', many: false })
    );
  };

  it('reports a relation column as writable for the host and reads its links', async () => {
    await renderRelationTable();

    const household = handlers()
      .getLiveState()
      .columns.find((column) => column.fieldKey === 'household');
    expect(household).not.toHaveProperty('readOnly');
    expect(handlers().getRows({ offset: 0, limit: 10 }).rows[0].links).toEqual({
      household: [{ id: 'h1', label: 'Smith' }],
      advisors: [{ id: 'a1', label: 'Ann' }]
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
        { rowIndex: 0, fieldKey: 'advisors', value: ['a1', 'a2'] }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: ['a1', 'a2'] }]);
    await waitFor(() =>
      expect(handlers().getRow(0)).toMatchObject({ advisors: 'Ann, Ben' })
    );
  });

  it('refuses a record the form has not shown beside one the cell already links, naming the new one', async () => {
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'advisors', value: ['a1', 'a-unseen'] }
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
        { rowIndex: 0, fieldKey: 'household', value: ['h2', 'h2'] }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: ['h2'] }]);
  });

  it('refuses a list for a column that is not a relation', async () => {
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'email', value: ['a@test.com', 'b@test.com'] }
      ]);
    });

    expect(outcomes).toEqual([
      {
        ok: false,
        reason: 'invalid_value',
        message: expect.stringContaining('not a list')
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
        { rowIndex: 0, fieldKey: 'household', value: 'h2' }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: ['h2'] }]);
    await waitFor(() =>
      expect(handlers().getRow(0)).toMatchObject({ household: 'Jones' })
    );
  });

  it('links a record a form field holds as its value', async () => {
    Object.assign(fieldValues, { household_pick: 'h9' });
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', value: 'h9' }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: ['h9'] }]);
    delete (fieldValues as any).household_pick;
  });

  it('refuses a record the host itself wrote into a form field, until a table shows it', async () => {
    Object.assign(fieldValues, { household_pick: 'h9' });
    noteHostWrittenValues(FORM, ['h9']);
    await renderRelationTable();
    const linkHostWrittenRecord = () => {
      let outcomes: any;
      act(() => {
        outcomes = handlers().editCells([
          { rowIndex: 0, fieldKey: 'household', value: 'h9' }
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
    expect(linkHostWrittenRecord()).toEqual([{ ok: true, value: ['h9'] }]);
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
        { rowIndex: 0, fieldKey: 'household', value: 'h-unseen' },
        { rowIndex: 0, fieldKey: 'household', value: ['h2', 'h3'] }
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

  it('clears a relation cell with a blank value', async () => {
    await renderRelationTable();

    let outcomes: any;
    act(() => {
      outcomes = handlers().editCells([
        { rowIndex: 0, fieldKey: 'household', value: null }
      ]);
    });

    expect(outcomes).toEqual([{ ok: true, value: [] }]);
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
        message: expect.stringContaining('entry id')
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
        { rowIndex: 0, fieldKey: 'household', value: 'h1' }
      ]);
    });

    expect(outcomes).toEqual([
      { ok: false, reason: 'read_only', message: expect.any(String) }
    ]);
  });

  const hubWrites = (hub: jest.Mock) =>
    hub.mock.calls.filter(([options]: any) => options.operation !== 'get');

  const renderDefaultRelation = async (setting = 'hidden_hub_fields') => {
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
            field_type: 'hidden',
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
      expect(await hostSave()).toMatchObject({
        created: [],
        rowErrors: [
          { rowIndex, message: expect.stringContaining('linked record') }
        ]
      });
      expect(hubWrites(hub)).toHaveLength(0);
    }
  );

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
        expect(row.links?.household).toBeUndefined();
      } else {
        expect(row.links?.household).toEqual([{ id: 'h2', label: null }]);
      }
      expect(
        handlers().editCells([{ rowIndex, fieldKey: 'household', value: 'h3' }])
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

  it('reports what is waiting to be saved', async () => {
    await renderHubTable();
    expect(handlers().getPendingEdits()).toEqual({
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
    const saving = handlers().saveEdits();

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
    const saving = handlers().saveEdits();
    held[0].reject({ response: { data: { error: 'Email is taken' } } });

    expect(await settle(saving)).toMatchObject({
      ok: false,
      reason: 'blocked'
    });
    expect(held).toHaveLength(1);
    expect(handlers().getPendingEdits()).toEqual({
      edits: 1,
      deletions: 0,
      newRows: 0,
      blocked: true
    });
  });

  it('saves an edit buffered just before it, before the table has rendered that edit', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      operation === 'get' ? stagedRows() : Promise.resolve({ updated: 1 })
    );
    await renderHubTable({ hub_verification: 'unverified' }, { dataHubAction });

    // Outside an `act` scope React renders on its own schedule, as it does
    // for two bridge calls run back to back
    const reactGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    reactGlobal.IS_REACT_ACT_ENVIRONMENT = false;
    let saving: Promise<unknown>;
    try {
      handlers().editCells([
        { rowIndex: 1, fieldKey: 'email', value: 'bob@new.com' }
      ]);
      saving = handlers().saveEdits();
    } finally {
      reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    }

    expect(await settle(saving)).toEqual({
      ok: true,
      saved: 1,
      created: [],
      rowErrors: []
    });
    expect(hubWrites(dataHubAction)).toEqual([
      [
        expect.objectContaining({
          operation: 'update',
          where: [{ entryId: 'entry2' }],
          data: { email: 'bob@new.com' }
        })
      ]
    ]);
    await waitFor(() =>
      expect(handlers().getPendingEdits()).toMatchObject({ edits: 0 })
    );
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
    const saving = handlers().saveEdits();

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
      saving = handlers().saveEdits();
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
    const first = handlers().saveEdits();
    const second = handlers().saveEdits();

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
        { rowIndex: 0, fieldKey: 'household', value: 'h2' }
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
          relations: { household: ['h2'] }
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
