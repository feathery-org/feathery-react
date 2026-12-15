import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import TableElement from '../index';
import internalState from '../../../../utils/internalState';
import { fieldValues } from '../../../../utils/init';
import type { TableHandlers } from '../../../../utils/formActions/tables';
import {
  headerCheckState,
  keepUnmovedRows,
  resolveSelection,
  shiftForDelete,
  shiftForInsert
} from '../rowSelection';

const FORM = 'row-selection-form';
const TABLE = 'table1';

const COLUMNS = [
  { name: 'Name', field_id: 'f1', field_type: 'text', field_key: 'name_key' },
  { name: 'Age', field_id: 'f2', field_type: 'text', field_key: 'age_key' }
];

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

const mockStyles = () => ({
  addTargets: jest.fn(),
  apply: jest.fn(),
  getTarget: jest.fn(() => ({}))
});

const makeElement = (propsOverride: Record<string, any> = {}) => ({
  id: TABLE,
  styles: {},
  properties: {
    columns: COLUMNS,
    actions: [],
    search: false,
    sort: false,
    pagination: 0,
    transpose: false,
    enable_editing: false,
    row_selection: true,
    bulk_actions: [{ label: 'Archive' }, { label: 'Approve' }],
    ...propsOverride
  }
});

const renderTable = (
  propsOverride: Record<string, any> = {},
  extra: Record<string, any> = {}
) =>
  render(
    <TableElement
      element={makeElement(propsOverride)}
      formId={FORM}
      responsiveStyles={mockStyles()}
      {...extra}
    />
  );

const rowBox = (name: string) =>
  screen.getByRole('checkbox', { name: `Select row ${name}` });
const headerBox = () =>
  screen.getByRole('checkbox', { name: 'Select all rows' });
const handlers = (): TableHandlers =>
  (internalState as any)[FORM].tables.get(TABLE);

beforeEach(() => {
  Object.assign(fieldValues, {
    name_key: ['Alice', 'Bob', 'Cara'],
    age_key: ['30', '40', '50']
  });
  (internalState as any)[FORM] = {};
});

afterEach(() => {
  delete (fieldValues as any).name_key;
  delete (fieldValues as any).age_key;
  delete (internalState as any)[FORM];
  sessionStorage.clear();
});

describe('selection keys', () => {
  it('keys hub rows by row id and field rows by index, following inserts and deletes', () => {
    const rowIds = ['entry:e1', 'new:0', 'new:1'];
    const hubKeys = new Set(['h:new:1']);
    expect(resolveSelection(hubKeys, 3, rowIds)).toEqual([2]);
    // A failed delete ahead of it is rolled back: the row keeps its own key
    const afterDelete = shiftForDelete(hubKeys, 0, rowIds);
    expect(resolveSelection(afterDelete, 2, ['new:0', 'new:1'])).toEqual([1]);
    expect(resolveSelection(afterDelete, 3, rowIds)).toEqual([2]);
    // A row inserted at the top moves field index keys
    const fieldKeys = shiftForInsert(new Set(['r:2']), 0);
    expect(resolveSelection(fieldKeys, 4)).toEqual([3]);
    // Deleting a selected field row drops it; rows below move up
    expect([...shiftForDelete(new Set(['r:0', 'r:2']), 0)]).toEqual(['r:1']);
    // A deleted hub row leaves the selection
    expect(resolveSelection(new Set(['h:gone']), 2, rowIds)).toEqual([]);
  });

  it('keeps only unmoved field rows when rows change outside the table', () => {
    const keys = new Set(['r:0', 'r:2', 'h:new:0']);
    // Row 0 removed: row 0 is now another row, row 2 is gone
    expect([...keepUnmovedRows(keys, 3, 2, () => false)]).toEqual(['h:new:0']);
    // A row appended: the selected rows are where they were
    expect([...keepUnmovedRows(keys, 3, 4, () => true)]).toEqual([...keys]);
    // Same count is an in-place edit
    expect([...keepUnmovedRows(keys, 3, 3, () => false)]).toEqual([...keys]);
  });

  it('derives the header state from the rows matching the search', () => {
    expect(headerCheckState([], [0, 1])).toBe('none');
    expect(headerCheckState([0], [0, 1])).toBe('some');
    expect(headerCheckState([0, 1, 2], [0, 1])).toBe('all');
    expect(headerCheckState([2], [0, 1])).toBe('none');
  });
});

describe('TableElement row selection', () => {
  it('renders no checkboxes or bar with row selection off', () => {
    const onClick = jest.fn();
    renderTable({ row_selection: undefined }, { onClick });
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    fireEvent.click(screen.getByText('Alice'));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it('toggles rows without firing the row click and selects all from the header', () => {
    const onClick = jest.fn();
    renderTable({}, { onClick });

    fireEvent.click(rowBox('Alice'));
    expect(onClick).not.toHaveBeenCalled();
    expect(rowBox('Alice')).toBeChecked();
    expect(headerBox()).toHaveAttribute('aria-checked', 'mixed');
    expect((headerBox() as HTMLInputElement).indeterminate).toBe(true);
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    fireEvent.click(headerBox());
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    expect(headerBox()).toBeChecked();

    fireEvent.click(headerBox());
    expect(screen.queryByText(/selected$/)).toBeNull();
    expect(rowBox('Alice')).not.toBeChecked();
  });

  it('selects all only the rows matching the search, and keeps the selection across search', () => {
    renderTable({ search: true });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'b' } });
    fireEvent.click(headerBox());
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
    expect(rowBox('Bob')).toBeChecked();
    expect(rowBox('Alice')).not.toBeChecked();
    expect(headerBox()).toHaveAttribute('aria-checked', 'mixed');
  });

  it('runs a bulk action once with every selected row and then clears', async () => {
    const onClick = jest.fn(() => Promise.resolve());
    renderTable({}, { onClick });
    fireEvent.click(rowBox('Alice'));
    fireEvent.click(rowBox('Bob'));
    fireEvent.click(rowBox('Cara'));
    expect(screen.getByText('3 selected')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(screen.queryByText(/selected$/)).toBeNull());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledWith({
      action: 'Archive',
      rowIndexes: [0, 1, 2],
      rows: [
        { Name: 'Alice', Age: '30' },
        { Name: 'Bob', Age: '40' },
        { Name: 'Cara', Age: '50' }
      ]
    });
  });

  it('keeps rows checked while a slow bulk action ran', async () => {
    let finish: () => void = () => {};
    const onClick = jest.fn(
      () => new Promise<void>((resolve) => (finish = resolve))
    );
    renderTable({}, { onClick });
    fireEvent.click(rowBox('Alice'));
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    fireEvent.click(rowBox('Bob'));
    await act(async () => finish());

    expect(rowBox('Alice')).not.toBeChecked();
    expect(rowBox('Bob')).toBeChecked();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('keeps the selection after a bulk action when clearing is off, and Clear empties it', async () => {
    const onClick = jest.fn(() => Promise.resolve());
    renderTable({ clear_selection_after_bulk_action: false }, { onClick });
    fireEvent.click(rowBox('Bob'));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(onClick).toHaveBeenCalledTimes(1));
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it('keeps the selection across sorting and pages', () => {
    renderTable({ sort: true, pagination: 2 });
    fireEvent.click(rowBox('Alice'));
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(rowBox('Cara'));
    fireEvent.click(screen.getByRole('button', { name: /previous/i }));
    expect(rowBox('Alice')).toBeChecked();
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Name'));
    fireEvent.click(screen.getByText('Name'));
    // Descending: Cara and Bob on the first page
    expect(rowBox('Cara')).toBeChecked();
    expect(rowBox('Bob')).not.toBeChecked();
  });

  it('drops a deleted row from the selection and keeps the rows below it', () => {
    const updateFieldValues = (updates: Record<string, any>) =>
      Object.assign(fieldValues, updates);
    const { container } = renderTable(
      { enable_editing: true, add_delete_rows: true },
      { updateFieldValues }
    );
    fireEvent.click(rowBox('Alice'));
    fireEvent.click(rowBox('Cara'));

    const firstRow = container.querySelectorAll('tbody tr')[0] as HTMLElement;
    fireEvent.click(
      within(firstRow).getByRole('button', { name: '' }) as HTMLElement
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(screen.queryByText('Alice')).toBeNull();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(rowBox('Cara')).toBeChecked();
    expect(handlers().getSelection().rowIndexes).toEqual([1]);
  });

  it('does not slide the selection when a rule removes rows from a read-only table', () => {
    const { rerender } = renderTable();
    fireEvent.click(rowBox('Alice'));
    fireEvent.click(rowBox('Cara'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    // A logic rule drops the first row; the form re-renders the table
    Object.assign(fieldValues, {
      name_key: ['Bob', 'Cara'],
      age_key: ['40', '50']
    });
    rerender(
      <TableElement
        element={makeElement({ columns: COLUMNS.map((c) => ({ ...c })) })}
        formId={FORM}
        responsiveStyles={mockStyles()}
      />
    );

    expect(screen.queryByText('Alice')).toBeNull();
    expect(rowBox('Bob')).not.toBeChecked();
    expect(rowBox('Cara')).not.toBeChecked();
    expect(handlers().getSelection()).toEqual({ rowIndexes: [], rows: [] });
  });

  it('reads and sets the selection through the logic handlers', () => {
    renderTable();
    act(() => handlers().setSelection([0, 2]));
    expect(rowBox('Alice')).toBeChecked();
    expect(rowBox('Cara')).toBeChecked();
    expect(handlers().getLiveState().selectsRows).toBe(true);
    expect(handlers().getSelection()).toEqual({
      rowIndexes: [0, 2],
      rows: [
        { Name: 'Alice', Age: '30' },
        { Name: 'Cara', Age: '50' }
      ]
    });

    fireEvent.click(rowBox('Bob'));
    expect(handlers().getSelection().rowIndexes).toEqual([0, 1, 2]);
    // A rule reads its own write before React renders
    act(() => {
      handlers().setSelection([1]);
      expect(handlers().getSelection().rowIndexes).toEqual([1]);
    });
    act(() => handlers().setSelection([]));
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it('follows Data Hub rows by entry id when another row is deleted', async () => {
    const dataHubAction = jest.fn(({ operation }: any) =>
      operation === 'get'
        ? Promise.resolve([
            { id: 'entry1', data: { name: 'Alice' } },
            { id: 'entry2', data: { name: 'Bob' } }
          ])
        : Promise.resolve({ updated: 1 })
    );
    const onClick = jest.fn(() => Promise.resolve());
    const { container } = renderTable(
      {
        columns: HUB_COLUMNS,
        data_source: 'hub',
        hub_id: 'hub1',
        enable_editing: true,
        add_delete_rows: true
      },
      { client: { dataHubAction }, onClick }
    );
    await screen.findByText('Alice');
    fireEvent.click(rowBox('Bob'));

    fireEvent.click(
      container.querySelector('.feathery-table-delete-button') as HTMLElement
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Alice')).toBeNull());

    expect(rowBox('Bob')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() =>
      expect(onClick).toHaveBeenCalledWith({
        action: 'Archive',
        rowIndexes: [0],
        rows: [{ Name: 'Bob' }]
      })
    );
  });

  it('keeps an unsaved Data Hub row selected once its first save gives it an entry id', async () => {
    const dataHubAction = jest.fn(({ operation }: any) => {
      if (operation === 'get') {
        return Promise.resolve([{ id: 'entry1', data: { name: 'Alice' } }]);
      }
      if (operation === 'create') {
        return Promise.resolve({ id: 'entry9', data: { name: 'Zed' } });
      }
      return Promise.resolve(null);
    });
    renderTable(
      {
        columns: HUB_COLUMNS,
        data_source: 'hub',
        hub_id: 'hub1',
        enable_editing: true,
        add_delete_rows: true
      },
      { client: { dataHubAction } }
    );
    await screen.findByText('Alice');
    fireEvent.click(screen.getByRole('button', { name: '+ Add Row' }));
    fireEvent.click(rowBox('1'));

    fireEvent.click(screen.getByText('Click to edit'));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Zed' } });
    fireEvent.blur(input);
    await waitFor(() =>
      expect(dataHubAction).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'create' })
      )
    );

    await waitFor(() => expect(rowBox('Zed')).toBeChecked());
    expect(rowBox('Alice')).not.toBeChecked();
    expect(handlers().getSelection().rowIndexes).toEqual([0]);
  });

  it('leaves spreadsheet and transposed tables without row selection', () => {
    const { unmount } = renderTable({ transpose: true });
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    unmount();
    renderTable({ display_mode: 'spreadsheet' });
    expect(
      screen.queryByRole('checkbox', { name: 'Select all rows' })
    ).toBeNull();
  });
});
