import React from 'react';
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import TableElement from '../index';
import { defaultClient, fieldValues } from '../../../../utils/init';
import internalState, {
  setFormInternalState
} from '../../../../utils/internalState';
import { SpreadsheetTable } from '../spreadsheet/SpreadsheetTable';

const COLUMNS = [
  { name: 'Name', field_id: 'f1', field_type: 'text', field_key: 'name_key' },
  { name: 'Age', field_id: 'f2', field_type: 'text', field_key: 'age_key' },
  { name: 'City', field_id: 'f3', field_type: 'text', field_key: 'city_key' }
];

const mockStyles = () => ({
  addTargets: jest.fn(),
  apply: jest.fn(),
  getTarget: jest.fn(() => ({}))
});

const makeElement = (propsOverride: Record<string, any> = {}) => ({
  id: 'table1',
  styles: {},
  properties: {
    columns: COLUMNS,
    actions: [],
    search: false,
    sort: false,
    pagination: 0,
    transpose: false,
    display_mode: 'spreadsheet',
    enable_editing: true,
    ...propsOverride
  }
});

// jsdom lays nothing out, so the row/column virtualizers would see a 0x0
// viewport and render no cells at all. Give every element a viewport big
// enough to hold the fixture.
let sizeSpies: Array<() => void> = [];

const stubLayout = () => {
  const original = {
    offsetWidth: Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetWidth'
    ),
    offsetHeight: Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetHeight'
    )
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 900
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 600
  });
  sizeSpies.push(() => {
    if (original.offsetWidth) {
      Object.defineProperty(
        HTMLElement.prototype,
        'offsetWidth',
        original.offsetWidth
      );
    }
    if (original.offsetHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        'offsetHeight',
        original.offsetHeight
      );
    }
  });
};

const renderTable = (props: Record<string, any> = {}) => {
  const updateFieldValues = jest.fn();
  const submitCustom = jest.fn();
  const view = render(
    <TableElement
      element={makeElement(props)}
      responsiveStyles={mockStyles()}
      updateFieldValues={updateFieldValues}
      submitCustom={submitCustom}
    />
  );
  return { view, updateFieldValues, submitCustom };
};

const grid = () => screen.getByRole('grid');
const cell = (text: string) =>
  screen.getByText(text).closest('[role="gridcell"]')!;
// Spreadsheet edits are buffered, so nothing reaches the data source until the
// user saves them.
const save = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

beforeEach(() => {
  stubLayout();
  Object.assign(fieldValues, {
    name_key: ['Alice', 'Bob', 'Cara'],
    age_key: [30, 40, 50],
    city_key: ['Denver', 'Austin', 'Reno']
  });
});

afterEach(() => {
  sizeSpies.forEach((restore) => restore());
  sizeSpies = [];
  ['name_key', 'age_key', 'city_key'].forEach((key) => {
    delete (fieldValues as any)[key];
  });
  sessionStorage.clear();
});

describe('spreadsheet grid rendering', () => {
  test('renders an ARIA grid rather than a <table>', () => {
    const { view } = renderTable();
    expect(grid()).toBeInTheDocument();
    expect(view.container.querySelector('table')).toBeNull();
  });

  test('headers show the column NAMES, not spreadsheet letters', () => {
    renderTable();
    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((header) => header.textContent)).toEqual([
      'Name',
      'Age',
      'City'
    ]);
  });

  test('numbers the rows in a gutter, starting at 1', () => {
    renderTable();
    expect(
      screen.getByRole('button', { name: 'Select row 1' })
    ).toHaveTextContent('1');
    expect(
      screen.getByRole('button', { name: 'Select row 3' })
    ).toHaveTextContent('3');
  });

  test('renders every cell value', () => {
    renderTable();
    ['Alice', 'Bob', 'Cara', 'Denver', 'Austin', 'Reno'].forEach((value) =>
      expect(screen.getByText(value)).toBeInTheDocument()
    );
  });

  test('spreadsheet style overrides a stored Flip Table setting', () => {
    // Flipping puts one field per row, which has no (row, column) coordinates
    // for selection, fill or the clipboard. Spreadsheet mode therefore ignores
    // it rather than silently falling back to the classic table.
    const { view } = renderTable({ transpose: true });
    expect(grid()).toBeInTheDocument();
    expect(view.container.querySelector('table')).toBeNull();
    expect(
      screen.getAllByRole('columnheader').map((h) => h.textContent)
    ).toEqual(['Name', 'Age', 'City']);
  });

  test('spreadsheet style overrides stored search and pagination', () => {
    renderTable({ search: true, sort: true, pagination: 2 });
    // No search box, and all three rows render rather than one page of two.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Cara')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Select row 3' })
    ).toBeInTheDocument();
  });

  test('the classic table still honours those settings', () => {
    const { view } = renderTable({ display_mode: 'classic', search: true });
    expect(view.container.querySelector('table')).not.toBeNull();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });
});

describe('spreadsheet selection', () => {
  test('clicking a cell selects it', async () => {
    renderTable();
    fireEvent.mouseDown(cell('Bob'));
    await waitFor(() =>
      expect(cell('Bob')).toHaveAttribute('aria-selected', 'true')
    );
  });

  test('arrow keys move the selection', async () => {
    renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );

    fireEvent.keyDown(grid(), { key: 'ArrowDown' });
    await waitFor(() =>
      expect(cell('Bob')).toHaveAttribute('aria-selected', 'true')
    );
    expect(cell('Alice')).toHaveAttribute('aria-selected', 'false');
  });

  test('shift+arrow extends the selection into a range', async () => {
    renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );

    fireEvent.keyDown(grid(), { key: 'ArrowDown', shiftKey: true });
    await waitFor(() =>
      expect(cell('Bob')).toHaveAttribute('aria-selected', 'true')
    );
    // The anchor stays selected, so the range covers both rows.
    expect(cell('Alice')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('spreadsheet editing', () => {
  test('typing a printable character opens an editor seeded with it', async () => {
    renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );

    fireEvent.keyDown(grid(), { key: 'Z' });

    const input = await screen.findByRole('textbox');
    expect(input).toHaveValue('Z');
  });

  test('double-clicking opens an editor holding the current value', async () => {
    renderTable();
    fireEvent.doubleClick(cell('Alice'));
    const input = await screen.findByRole('textbox');
    expect(input).toHaveValue('Alice');
  });

  test('committing an edit writes the value through', async () => {
    const { updateFieldValues, submitCustom } = renderTable();
    fireEvent.doubleClick(cell('Alice'));
    const input = await screen.findByRole('textbox');

    fireEvent.change(input, { target: { value: 'Alicia' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(updateFieldValues).not.toHaveBeenCalled();
    save();

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: ['Alicia', 'Bob', 'Cara']
      })
    );
    expect(submitCustom).toHaveBeenCalledTimes(1);
  });

  test('numeric text is stored as a number, not a string', async () => {
    const { updateFieldValues } = renderTable();
    fireEvent.doubleClick(cell('30'));
    const input = await screen.findByRole('textbox');

    fireEvent.change(input, { target: { value: '31' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    save();

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        age_key: [31, 40, 50]
      })
    );
  });

  test('Escape abandons the edit without writing', async () => {
    const { updateFieldValues } = renderTable();
    fireEvent.doubleClick(cell('Alice'));
    const input = await screen.findByRole('textbox');

    fireEvent.change(input, { target: { value: 'Discarded' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(updateFieldValues).not.toHaveBeenCalled();
  });

  test('committing an unchanged value does not submit', async () => {
    const { updateFieldValues } = renderTable();
    fireEvent.doubleClick(cell('Alice'));
    const input = await screen.findByRole('textbox');

    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(updateFieldValues).not.toHaveBeenCalled();
  });
});

describe('spreadsheet range operations', () => {
  test('Delete clears every cell in the selected range in one write', async () => {
    const { updateFieldValues, submitCustom } = renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );
    fireEvent.keyDown(grid(), { key: 'ArrowDown', shiftKey: true });
    await waitFor(() =>
      expect(cell('Bob')).toHaveAttribute('aria-selected', 'true')
    );

    fireEvent.keyDown(grid(), { key: 'Delete' });
    save();

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: [null, null, 'Cara']
      })
    );
    // Two cells, one submission.
    expect(submitCustom).toHaveBeenCalledTimes(1);
  });

  test('pasting a block writes all of its cells in a single submission', async () => {
    const { updateFieldValues, submitCustom } = renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );

    fireEvent.paste(grid(), {
      clipboardData: {
        getData: () => 'Xavier\t21\nYolanda\t22'
      }
    });
    save();

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: ['Xavier', 'Yolanda', 'Cara'],
        age_key: [21, 22, 50]
      })
    );
    // Four cells across two columns and two rows: still one request.
    expect(submitCustom).toHaveBeenCalledTimes(1);
  });

  test('undo restores what a paste overwrote', async () => {
    const { updateFieldValues } = renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );
    fireEvent.paste(grid(), {
      clipboardData: { getData: () => 'Xavier' }
    });
    await waitFor(() => expect(cell('Xavier')).toBeInTheDocument());

    // `Mod` resolves per platform, and jsdom's user agent reports neither mac
    // nor windows, so the undo chord here is Control+Z (Cmd+Z on a real Mac).
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true });
    await waitFor(() => expect(cell('Alice')).toBeInTheDocument());
    save();

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: ['Alice', 'Bob', 'Cara']
      })
    );
  });
});

describe('read-only spreadsheet', () => {
  test('keeps selection but refuses to edit or clear', async () => {
    const { updateFieldValues } = renderTable({ enable_editing: false });

    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );

    fireEvent.doubleClick(cell('Alice'));
    fireEvent.keyDown(grid(), { key: 'Z' });
    fireEvent.keyDown(grid(), { key: 'Delete' });

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(updateFieldValues).not.toHaveBeenCalled();
  });
});

describe('row insertion and deletion', () => {
  const openRowMenu = (rowNumber: number) => {
    const header = screen.getByRole('button', {
      name: `Select row ${rowNumber}`
    });
    fireEvent.contextMenu(header);
  };

  test('Enter on the last row appends a row and selects the same column', async () => {
    const { updateFieldValues, submitCustom } = renderTable({
      add_delete_rows: true
    });
    updateFieldValues.mockImplementation((updates) =>
      Object.assign(fieldValues, updates)
    );
    fireEvent.mouseDown(cell('Reno'));
    fireEvent.keyDown(grid(), { key: 'Enter' });

    await waitFor(() => expect(grid()).toHaveAttribute('aria-rowcount', '5'));
    const newCell = screen.getAllByRole('gridcell').at(-1)!;
    expect(newCell).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(grid());
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(submitCustom).not.toHaveBeenCalled();

    fireEvent.keyDown(grid(), { key: 'N' });
    expect(await screen.findByRole('textbox')).toHaveValue('N');
    expect(newCell).toContainElement(screen.getByRole('textbox'));
  });

  test('Enter commits the last-row edit before appending and keeps both rows editable', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    updateFieldValues.mockImplementation((updates) =>
      Object.assign(fieldValues, updates)
    );
    fireEvent.doubleClick(cell('Cara'));
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: 'Caroline' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(grid()).toHaveAttribute('aria-rowcount', '5'));
    expect(cell('Caroline')).toBeInTheDocument();
    expect(screen.getAllByRole('gridcell')[9]).toHaveAttribute(
      'aria-selected',
      'true'
    );
    fireEvent.keyDown(grid(), { key: 'D' });
    const newInput = await screen.findByRole('textbox');
    fireEvent.change(newInput, { target: { value: 'Dana' } });
    fireEvent.keyDown(newInput, { key: 'Tab' });
    save();

    // The appended row is saved for the first time, so every column goes up.
    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenLastCalledWith({
        name_key: ['Alice', 'Bob', 'Caroline', 'Dana'],
        age_key: [30, 40, 50, ''],
        city_key: ['Denver', 'Austin', 'Reno', '']
      })
    );
  });

  test('Enter append preserves undo and redo for the committed edit and earlier edits', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    updateFieldValues.mockImplementation((updates) =>
      Object.assign(fieldValues, updates)
    );
    fireEvent.doubleClick(cell('Alice'));
    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'Alicia' }
    });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Tab' });
    fireEvent.doubleClick(cell('Cara'));
    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'Caroline' }
    });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    await waitFor(() => expect(grid()).toHaveAttribute('aria-rowcount', '5'));

    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true });
    expect(cell('Cara')).toBeInTheDocument();
    expect(cell('Alicia')).toBeInTheDocument();
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true });
    expect(cell('Alice')).toBeInTheDocument();
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true, shiftKey: true });
    expect(cell('Alicia')).toBeInTheDocument();
    expect(cell('Caroline')).toBeInTheDocument();
    expect(grid()).toHaveAttribute('aria-rowcount', '5');
  });

  test('inserting before existing rows still clears index-keyed undo history', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    updateFieldValues.mockImplementation((updates) =>
      Object.assign(fieldValues, updates)
    );
    fireEvent.doubleClick(cell('Cara'));
    fireEvent.change(await screen.findByRole('textbox'), {
      target: { value: 'Caroline' }
    });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Tab' });
    openRowMenu(2);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row above' }));
    await waitFor(() => expect(grid()).toHaveAttribute('aria-rowcount', '5'));

    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true });
    expect(cell('Caroline')).toBeInTheDocument();
    expect(cell('Bob')).toBeInTheDocument();
    expect(screen.queryByText('Cara')).toBeNull();
  });

  test.each([
    ['Shift+Enter', { key: 'Enter', shiftKey: true }],
    ['ArrowDown', { key: 'ArrowDown', shiftKey: false }]
  ])('%s on the last row does not append', (_name, key) => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    fireEvent.mouseDown(cell('Cara'));
    fireEvent.keyDown(grid(), key);
    expect(updateFieldValues).not.toHaveBeenCalled();
    expect(cell(key.shiftKey ? 'Bob' : 'Cara')).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  test.each([
    { add_delete_rows: false },
    { add_delete_rows: true, enable_editing: false }
  ])('Enter does not append when row editing is disabled: %j', (props) => {
    const { updateFieldValues } = renderTable(props);
    fireEvent.mouseDown(cell('Cara'));
    fireEvent.keyDown(grid(), { key: 'Enter' });
    const input = screen.queryByRole('textbox');
    if (input) fireEvent.keyDown(input, { key: 'Enter' });
    expect(updateFieldValues).not.toHaveBeenCalled();
    expect(grid()).toHaveAttribute('aria-rowcount', '4');
  });

  test('Shift+Enter from the last-row editor commits and moves up without appending', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    fireEvent.doubleClick(cell('Cara'));
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: 'Caroline' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(cell('Bob')).toHaveAttribute('aria-selected', 'true');
    expect(cell('Caroline')).toBeInTheDocument();
    expect(updateFieldValues).not.toHaveBeenCalled();
  });

  const dropdownProps = (
    overrides: Partial<React.ComponentProps<typeof SpreadsheetTable>>
  ) => ({
    columns: COLUMNS,
    rowIndices: [0, 1, 2],
    fieldValues,
    canEdit: true,
    onCellsEdit: jest.fn(),
    cellRules: {
      city_key: {
        label: 'City',
        type: 'text' as const,
        options: ['Denver', 'Austin', 'Reno']
      }
    },
    ...overrides
  });
  const option = (text: string) =>
    within(screen.getByRole('listbox')).getByRole('option', { name: text });

  test.each([false, true])(
    'Enter on the dropdown menu commits and honors row navigation (shift: %s)',
    (shiftKey) => {
      const onInsertRow = jest.fn();
      render(<SpreadsheetTable {...dropdownProps({ onInsertRow })} />);
      fireEvent.doubleClick(cell('Reno'));
      expect(screen.getByRole('listbox')).toBeInTheDocument();
      fireEvent.keyDown(grid(), { key: 'Enter', shiftKey });

      expect(screen.queryByRole('listbox')).toBeNull();
      if (shiftKey) {
        expect(onInsertRow).not.toHaveBeenCalled();
        expect(cell('Austin')).toHaveAttribute('aria-selected', 'true');
      } else {
        // The last row: Enter moves down into a new row.
        expect(onInsertRow).toHaveBeenCalledWith(3);
      }
    }
  );

  test.each(['Enter', 'mouse'])(
    'picking a dropdown value with %s commits immediately and only Enter appends',
    (gesture) => {
      const onInsertRow = jest.fn();
      const onCellsEdit = jest.fn();
      render(
        <SpreadsheetTable {...dropdownProps({ onCellsEdit, onInsertRow })} />
      );
      fireEvent.doubleClick(cell('Reno'));
      if (gesture === 'Enter') {
        // Home is the clear row; the first choice sits under it.
        fireEvent.keyDown(grid(), { key: 'Home' });
        fireEvent.keyDown(grid(), { key: 'ArrowDown' });
        fireEvent.keyDown(grid(), { key: 'Enter' });
      } else {
        fireEvent.click(option('Denver'));
      }
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(onCellsEdit).toHaveBeenCalledWith([
        { rowIndex: 2, fieldKey: 'city_key', value: 'Denver' }
      ]);

      if (gesture === 'Enter') {
        expect(onInsertRow).toHaveBeenCalledWith(3);
      } else {
        // A mouse pick is not a request to move on, let alone add a row.
        expect(onInsertRow).not.toHaveBeenCalled();
        fireEvent.keyDown(grid(), { key: 'ArrowUp' });
        expect(cell('Austin')).toHaveAttribute('aria-selected', 'true');
      }
    }
  );

  test('only pinning in the row menu, and no add strip, when adding and deleting are off', () => {
    renderTable({ add_delete_rows: false });
    openRowMenu(2);
    expect(
      within(screen.getByRole('menu'))
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Pin row']);
    expect(screen.queryByRole('button', { name: '+ Add row' })).toBeNull();
  });

  test('right-clicking a row header offers insert and delete', () => {
    renderTable({ add_delete_rows: true });
    openRowMenu(2);

    const menu = screen.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual([
      'Pin row',
      'Insert row above',
      'Insert row below',
      'Delete row 2'
    ]);
  });

  test('insert above adds a blank row at that index', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    openRowMenu(2);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row above' }));

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: ['Alice', '', 'Bob', 'Cara'],
        age_key: [30, '', 40, 50],
        city_key: ['Denver', '', 'Austin', 'Reno']
      })
    );
  });

  test('insert below adds a blank row after that index', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    openRowMenu(2);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row below' }));

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: ['Alice', 'Bob', '', 'Cara'],
        age_key: [30, 40, '', 50],
        city_key: ['Denver', 'Austin', '', 'Reno']
      })
    );
  });

  test('delete removes that row', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    openRowMenu(2);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete row 2' }));
    // The row leaves the grid immediately, but the source keeps it until save.
    await waitFor(() => expect(screen.queryByText('Bob')).toBeNull());
    expect(updateFieldValues).not.toHaveBeenCalled();
    save();

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: ['Alice', 'Cara'],
        age_key: [30, 50],
        city_key: ['Denver', 'Reno']
      })
    );
  });

  test('a new row is not submitted until a cell is edited', async () => {
    const { submitCustom } = renderTable({ add_delete_rows: true });
    openRowMenu(1);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Insert row below' }));

    // An empty row would just fail required fields on the backend.
    await waitFor(() => expect(submitCustom).not.toHaveBeenCalled());
  });

  test('Escape dismisses the menu', async () => {
    renderTable({ add_delete_rows: true });
    openRowMenu(2);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  test('the trailing add strip appends a row at the end', async () => {
    const { updateFieldValues } = renderTable({ add_delete_rows: true });
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));

    await waitFor(() =>
      expect(updateFieldValues).toHaveBeenCalledWith({
        name_key: ['Alice', 'Bob', 'Cara', ''],
        age_key: [30, 40, 50, ''],
        city_key: ['Denver', 'Austin', 'Reno', '']
      })
    );
  });

  test('the toolbar add button gives way to the trailing strip', () => {
    renderTable({ add_delete_rows: true });
    // Two "add row" affordances would be one too many.
    expect(screen.queryByText('+ Add Row')).toBeNull();
    expect(
      screen.getByRole('button', { name: '+ Add row' })
    ).toBeInTheDocument();
  });

  test('the classic table keeps its toolbar add button', () => {
    renderTable({ add_delete_rows: true, display_mode: 'classic' });
    expect(screen.getByText('+ Add Row')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Add row' })).toBeNull();
  });
});

describe('Tab and the grid boundary', () => {
  test('Tab moves the selection along the row', async () => {
    renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );
    // Focus must live on the grid, never a cell: a focusable cell that the
    // virtualizer unmounts while scrolling takes the keyboard with it.
    expect(cell('Alice')).not.toHaveAttribute('tabindex');
    expect(document.activeElement).toBe(grid());

    // fireEvent returns false once the default has been prevented, i.e. the
    // grid took the key rather than the browser.
    expect(fireEvent.keyDown(grid(), { key: 'Tab' })).toBe(false);
    await waitFor(() =>
      expect(cell('30')).toHaveAttribute('aria-selected', 'true')
    );
    expect(fireEvent.keyDown(grid(), { key: 'Tab', shiftKey: true })).toBe(
      false
    );
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );
  });

  test('Tab on the last cell and Shift+Tab on the first leave the grid to the browser', async () => {
    // Row ends wrap to the next row (see "tab order across rows"); only the
    // grid's own ends let go, otherwise a keyboard user could never reach
    // the rest of the form.
    renderTable();
    fireEvent.mouseDown(cell('Reno'));
    await waitFor(() =>
      expect(cell('Reno')).toHaveAttribute('aria-selected', 'true')
    );
    expect(fireEvent.keyDown(grid(), { key: 'Tab' })).toBe(true);
    expect(cell('Reno')).toHaveAttribute('aria-selected', 'true');

    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );
    expect(fireEvent.keyDown(grid(), { key: 'Tab', shiftKey: true })).toBe(
      true
    );
    expect(cell('Alice')).toHaveAttribute('aria-selected', 'true');
  });

  test('the grid announces its exit, and Escape clears the selection then leaves', async () => {
    render(
      <>
        <TableElement
          element={makeElement()}
          responsiveStyles={mockStyles()}
          updateFieldValues={jest.fn()}
          submitCustom={jest.fn()}
        />
        <button type='button'>After the table</button>
      </>
    );
    const hint = document.getElementById(
      grid().getAttribute('aria-describedby')!
    );
    expect(hint).toHaveTextContent(/Escape/);

    fireEvent.mouseDown(cell('Bob'));
    await waitFor(() =>
      expect(cell('Bob')).toHaveAttribute('aria-selected', 'true')
    );
    expect(grid()).toHaveFocus();

    fireEvent.keyDown(grid(), { key: 'Escape' });
    await waitFor(() =>
      expect(cell('Bob')).toHaveAttribute('aria-selected', 'false')
    );
    expect(grid()).toHaveFocus();

    fireEvent.keyDown(grid(), { key: 'Escape' });
    expect(
      screen.getByRole('button', { name: 'After the table' })
    ).toHaveFocus();
  });
});

describe('an editor whose cell scrolls out of view', () => {
  test('is cancelled rather than left open on a cell the user cannot see', async () => {
    const count = 120;
    Object.assign(fieldValues, {
      name_key: Array.from({ length: count }, (_, i) => `Name ${i}`),
      age_key: Array.from({ length: count }, (_, i) => i),
      city_key: Array.from({ length: count }, (_, i) => `City ${i}`)
    });
    renderTable();
    fireEvent.mouseDown(cell('Name 0'));
    fireEvent.doubleClick(cell('Name 0'));
    expect(await screen.findByRole('textbox')).toBeInTheDocument();

    // Scroll far enough that the virtualizer drops the first row entirely.
    grid().scrollTop = 3000;
    fireEvent.scroll(grid());
    await waitFor(() => expect(screen.queryByText('Name 0')).toBeNull());
    expect(screen.queryByRole('textbox')).toBeNull();

    // Back at the top the cell shows its value again, not a reopened editor,
    // and the grid's keys work: the selection can move on.
    grid().scrollTop = 0;
    fireEvent.scroll(grid());
    await waitFor(() => expect(cell('Name 0')).toBeInTheDocument());
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.keyDown(grid(), { key: 'ArrowDown' });
    await waitFor(() =>
      expect(cell('Name 1')).toHaveAttribute('aria-selected', 'true')
    );
  });
});

describe('fill handle', () => {
  const handle = () =>
    document.querySelector('.feathery-table-grid-fill-handle');

  test('is hidden while a cell is being edited', async () => {
    renderTable();
    fireEvent.mouseDown(cell('Alice'));
    await waitFor(() => expect(handle()).not.toBeNull());

    fireEvent.doubleClick(cell('Alice'));
    await waitFor(() =>
      expect(screen.getByRole('textbox')).toBeInTheDocument()
    );
    expect(handle()).toBeNull();

    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    await waitFor(() => expect(handle()).not.toBeNull());
  });
});

describe('designer preview', () => {
  const rowCount = () => Number(grid().getAttribute('aria-rowcount')) - 1;

  test('a sized spreadsheet preview fills its height with sample rows', () => {
    render(
      <TableElement
        element={{
          ...makeElement(),
          styles: { height: 400, height_unit: 'px' }
        }}
        responsiveStyles={mockStyles()}
        updateFieldValues={jest.fn()}
        submitCustom={jest.fn()}
        editMode
      />
    );
    expect(rowCount()).toBe(10);
  });

  test('a fit-height preview keeps the short sample', () => {
    render(
      <TableElement
        element={{
          ...makeElement(),
          styles: { height: '', height_unit: 'fit' }
        }}
        responsiveStyles={mockStyles()}
        updateFieldValues={jest.fn()}
        submitCustom={jest.fn()}
        editMode
      />
    );
    expect(rowCount()).toBe(2);
  });
});

describe('tab order across rows', () => {
  const selected = (text: string) =>
    expect(cell(text)).toHaveAttribute('aria-selected', 'true');

  test('Tab at the last column moves to the next row, and Shift+Tab back', () => {
    renderTable();
    fireEvent.mouseDown(cell('Denver'));
    fireEvent.keyDown(grid(), { key: 'Tab' });
    selected('Bob');
    fireEvent.keyDown(grid(), { key: 'Tab', shiftKey: true });
    selected('Denver');
  });

  test('Tab on the very last cell is left for the browser to move focus on', () => {
    renderTable();
    fireEvent.mouseDown(cell('Reno'));
    const tab = createEvent.keyDown(grid(), { key: 'Tab' });
    fireEvent(grid(), tab);
    expect(tab.defaultPrevented).toBe(false);
    selected('Reno');
  });

  test('Tab from an editor at the row end commits and lands on the next row', async () => {
    renderTable();
    fireEvent.mouseDown(cell('Denver'));
    fireEvent.doubleClick(cell('Denver'));
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: 'Boulder' } });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(cell('Boulder')).toBeInTheDocument();
    selected('Bob');
  });
});

describe('spreadsheet relationship picker', () => {
  const formId = 'relationship-picker-form';
  const field = 'house & family';
  afterEach(() => {
    delete internalState[formId];
  });

  const setup = async (
    many: boolean,
    failure?: string,
    precedingRows: { id: string; data: { name: string } }[] = []
  ) => {
    setFormInternalState(formId, {});
    const request = jest.fn(async (_url: string, _options: RequestInit) => ({
      ok: !failure,
      json: async () =>
        failure
          ? [failure]
          : {
              results: [
                { id: 'older', label: 'Past the limit', linked: many },
                { id: 'next', label: 'Jones', linked: false }
              ]
            }
    }));
    const client = {
      _fetch: request,
      formKey: 'form + one',
      searchHubRelationOptions: defaultClient.searchHubRelationOptions,
      getHubSchemas: async () => ({
        hubs: [
          {
            id: 'hub1',
            fields: [
              { id: 'name', key: 'name', type: 'text' },
              { id: 'field', key: field, type: 'relation', relation_many: many }
            ]
          }
        ]
      }),
      dataHubAction: jest.fn().mockResolvedValue([
        ...precedingRows,
        {
          id: 'entry1',
          data: { name: 'Alice' },
          relations: {
            [field]: {
              items: [{ id: 'one', label: 'Smith' }],
              count: many ? 26 : 1
            }
          }
        }
      ])
    };
    render(
      <TableElement
        element={makeElement({
          data_source: 'hub',
          hub_id: 'hub1',
          add_delete_rows: true
        })}
        formId={formId}
        client={client}
        responsiveStyles={mockStyles()}
      />
    );
    const target = (
      await screen.findByText(many ? 'Smith, +25 more' : 'Smith')
    ).closest('[role="gridcell"]')!;
    return { target, request, action: client.dataHubAction };
  };

  test('typing searches once for the saved row, checks unlisted links and commits on Done', async () => {
    const { target, request } = await setup(true);
    fireEvent.mouseDown(target);
    fireEvent.keyDown(grid(), { key: 'p' });
    const input = await screen.findByPlaceholderText('Search records');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('p');
    fireEvent.change(input, { target: { value: 'pa' } });
    fireEvent.change(input, { target: { value: 'past & next' } });
    expect(
      await screen.findByRole('option', { name: 'Past the limit' })
    ).toHaveAttribute('aria-selected', 'true');
    expect(request).toHaveBeenCalledTimes(1);
    const [url, options] = request.mock.calls[0];
    expect(url).toContain('hub/hub1/relation_options/?');
    expect(Object.fromEntries(new URLSearchParams(url.split('?')[1]))).toEqual({
      field: 'house & family',
      search: 'past & next',
      entry_id: 'entry1',
      form_key: 'form + one'
    });
    expect(options.method).toBe('GET');
    expect(screen.queryByText('Clear all')).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'Jones' }));
    expect(screen.getByRole('option', { name: 'Jones' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(target).toHaveTextContent('Smith, Jones, +25 more');
    expect(options.signal?.aborted).toBe(true);
  });

  test('Space in a multiword search leaves the implicit result alone', async () => {
    const { target } = await setup(true);
    fireEvent.doubleClick(target);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Past' } });
    const option = await screen.findByRole('option', {
      name: 'Past the limit'
    });
    expect(input).toHaveAttribute('aria-activedescendant', option.id);
    expect(fireEvent.keyDown(input, { key: ' ' })).toBe(true);
    expect(option).toHaveAttribute('aria-selected', 'true');
    fireEvent.change(input, { target: { value: 'Past the' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  test('the combobox keeps the same active record across repeated Space toggles', async () => {
    const { target } = await setup(true);
    fireEvent.doubleClick(target);
    const input = screen.getByRole('combobox');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(input).toHaveAttribute(
      'aria-controls',
      screen.getByRole('listbox').id
    );
    const jones = await screen.findByRole('option', { name: 'Jones' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveAttribute('aria-activedescendant', jones.id);
    fireEvent.keyDown(input, { key: ' ' });
    expect(jones).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', jones.id);
    fireEvent.keyDown(input, { key: ' ' });
    expect(jones).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  test('Robin moving focus commits the open picker before changing cells', async () => {
    const { target } = await setup(true);
    fireEvent.doubleClick(target);
    fireEvent.click(screen.getByRole('option', { name: 'Smith' }));
    act(() => {
      const table = internalState[formId].tables?.get('table1');
      expect(table?.focusCell(0, 'name')).toEqual({ ok: true });
    });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(target).toHaveTextContent('+25 more');
    expect(target).not.toHaveTextContent('Smith');
    await waitFor(() =>
      expect(cell('Alice')).toHaveAttribute('aria-selected', 'true')
    );
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true });
    expect(target).toHaveTextContent('Smith, +25 more');
  });

  test('an open search refreshes after a saved link falls outside the listed items', async () => {
    const { target, request, action } = await setup(true);
    fireEvent.doubleClick(target);
    fireEvent.click(await screen.findByRole('option', { name: 'Jones' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    let resolveSave!: (value: unknown) => void;
    action.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSave = resolve;
      })
    );
    save();
    await waitFor(() =>
      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({
          relations: { [field]: { add: ['next'], remove: [] } }
        })
      )
    );

    fireEvent.doubleClick(target);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Jo' } });
    await screen.findByRole('option', { name: 'Past the limit' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    const jonesId = screen.getByRole('option', { name: 'Jones' }).id;
    expect(input).toHaveAttribute('aria-activedescendant', jonesId);
    const [url, options] = request.mock.calls[1];
    request.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        results: [
          { id: 'older', label: 'Past the limit', linked: true },
          { id: 'next', label: 'Jones', linked: true }
        ]
      })
    });
    await act(async () => {
      resolveSave({
        updated: 1,
        relations: {
          [field]: { items: [{ id: 'one', label: 'Smith' }], count: 27 }
        }
      });
    });
    expect(options.signal?.aborted).toBe(true);
    expect(input).toHaveValue('Jo');
    const jones = await screen.findByRole('option', { name: 'Jones' });
    expect(request.mock.calls[2][0]).toBe(url);
    expect(jones).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', jonesId);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(target).toHaveTextContent('Smith, +25 more');
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true });
    expect(target).toHaveTextContent('Smith, +26 more');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  test('undo cannot restore a removed last row’s link onto a newly appended row', async () => {
    const kept = { id: 'entry0', data: { name: 'Bob' } };
    const { target, action } = await setup(false, undefined, [kept]);
    fireEvent.doubleClick(target);
    fireEvent.click(await screen.findByRole('option', { name: 'Jones' }));
    action.mockResolvedValueOnce({
      updated: 1,
      relations: {
        [field]: { items: [{ id: 'next', label: 'Jones saved' }], count: 1 }
      }
    });
    save();
    await screen.findByText('Jones saved');
    expect(action).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: 'update',
        where: [{ entryId: 'entry1' }]
      })
    );

    action.mockResolvedValue([kept]);
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText('Alice')).toBeNull());
    expect(screen.getByText('Bob')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
    fireEvent.keyDown(grid(), { key: 'z', ctrlKey: true });
    expect(screen.queryByText('Smith')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  test('shows the API search error in the open picker', async () => {
    const message = 'That search took too long; type more of the name';
    const { target } = await setup(false, message);
    fireEvent.doubleClick(target);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByPlaceholderText('Search records')).toHaveFocus();
  });

  test('F2 then Enter keeps the current single link without a pending edit', async () => {
    const { target } = await setup(false);
    fireEvent.mouseDown(target);
    fireEvent.keyDown(grid(), { key: 'F2' });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(target).toHaveTextContent('Smith');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  test('paste cannot seed a link, single selection commits and Delete clears', async () => {
    const { target } = await setup(false);
    fireEvent.mouseDown(target);
    fireEvent.paste(grid(), { clipboardData: { getData: () => 'not a link' } });
    expect(target).toHaveTextContent('Smith');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    fireEvent.doubleClick(target);
    fireEvent.click(await screen.findByRole('option', { name: 'Jones' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(target).toHaveTextContent('Jones');
    fireEvent.keyDown(grid(), { key: 'Delete' });
    expect(target).not.toHaveTextContent('Jones');
  });

  test('many Delete opens the picker, Escape cancels and blur commits', async () => {
    const { target } = await setup(true);
    fireEvent.mouseDown(target);
    fireEvent.keyDown(grid(), { key: 'Delete' });
    const input = await screen.findByPlaceholderText('Search records');
    fireEvent.keyDown(input, { key: ' ' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(target).toHaveTextContent('Smith, +25 more');
    fireEvent.doubleClick(target);
    fireEvent.click(screen.getByRole('option', { name: 'Smith' }));
    fireEvent.blur(screen.getByPlaceholderText('Search records'));
    expect(target).toHaveTextContent('+25 more');
    expect(target).not.toHaveTextContent('Smith');
  });
});
