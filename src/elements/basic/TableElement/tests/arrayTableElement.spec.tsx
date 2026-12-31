import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import TableElement from '../index';
import { fieldValues } from '../../../../utils/init';
import { featheryWindow } from '../../../../utils/browser';
import { _clearUnsavedWorkRegistry } from '../../../../utils/unsavedWork';

const FIELD_KEY = 'table_data';

const makeElement = (propsOverride: Record<string, any> = {}) => ({
  id: 'table1',
  properties: {
    columns: [],
    actions: [],
    search: false,
    sort: false,
    pagination: 0,
    transpose: false,
    enable_editing: false,
    add_delete_rows: false,
    data_source: '2d_array',
    array_field_key: FIELD_KEY,
    ...propsOverride
  }
});

// applyTableStyles calls addTargets and apply; the render reads getTarget.
const responsiveStyles = {
  addTargets: jest.fn(),
  apply: jest.fn(),
  getTarget: () => ({})
};

const renderTable = (
  propsOverride: Record<string, any> = {},
  extra: Record<string, any> = {}
) =>
  render(
    <TableElement
      element={makeElement(propsOverride)}
      responsiveStyles={responsiveStyles}
      updateFieldValues={jest.fn()}
      submitCustom={jest.fn()}
      editMode={false}
      {...extra}
    />
  );

describe('TableElement - 2d_array source', () => {
  afterEach(() => {
    delete (fieldValues as any)[FIELD_KEY];
    sessionStorage.clear();
    jest.clearAllMocks();
  });

  it('renders the first row as headers and the rest as data', () => {
    (fieldValues as any)[FIELD_KEY] = [
      ['Name', 'Age'],
      ['Alice', 30],
      ['Bob', 40]
    ];
    renderTable();

    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Age')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    // A number cell is cast to a string for display.
    expect(screen.getByText('30')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
  });

  it('parses a value that arrived as a JSON string', () => {
    (fieldValues as any)[FIELD_KEY] = '[["Name"],["Alice"]]';
    renderTable();

    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
  });

  it('shows an error banner instead of the table for a malformed value', () => {
    for (const bad of ['hello', { a: 1 }, [['A'], 'notarow']]) {
      (fieldValues as any)[FIELD_KEY] = bad;
      const { unmount } = renderTable();

      expect(screen.getByRole('alert')).toHaveTextContent(
        'table_data must be an array of arrays'
      );
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('shows the plain empty state, with no error, when the field is unset', () => {
    renderTable();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('No data available')).toBeInTheDocument();
  });

  it('writes the whole array back on a cell edit, keeping untouched types', () => {
    (fieldValues as any)[FIELD_KEY] = [
      ['Name', 'Age'],
      ['Alice', 30]
    ];
    const updateFieldValues = jest.fn();
    const submitCustom = jest.fn();
    renderTable({ enable_editing: true }, { updateFieldValues, submitCustom });

    fireEvent.click(screen.getByText('Alice'));
    const editor = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: 'Alicia' } });
    fireEvent.blur(editor);

    const expected = [
      ['Name', 'Age'],
      ['Alicia', 30]
    ];
    expect(updateFieldValues).toHaveBeenCalledWith({ [FIELD_KEY]: expected });
    expect(submitCustom).toHaveBeenCalledWith({ [FIELD_KEY]: expected });
  });

  it('writes back a JSON string when the value came in as one', () => {
    (fieldValues as any)[FIELD_KEY] = '[["Name"],["Alice"]]';
    const updateFieldValues = jest.fn();
    renderTable({ enable_editing: true }, { updateFieldValues });

    fireEvent.click(screen.getByText('Alice'));
    const editor = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: 'Alicia' } });
    fireEvent.blur(editor);

    expect(updateFieldValues).toHaveBeenCalledWith({
      [FIELD_KEY]: JSON.stringify([['Name'], ['Alicia']])
    });
  });

  it('hides Add Row until there is a header row defining the columns', () => {
    renderTable({ enable_editing: true, add_delete_rows: true });
    expect(screen.queryByText('+ Add Row')).not.toBeInTheDocument();

    (fieldValues as any)[FIELD_KEY] = [['Name']];
    renderTable({ enable_editing: true, add_delete_rows: true });
    expect(screen.getByText('+ Add Row')).toBeInTheDocument();
  });

  it('hides Add Row when the header row is empty, as there are no columns', () => {
    (fieldValues as any)[FIELD_KEY] = [[]];
    renderTable({ enable_editing: true, add_delete_rows: true });

    expect(screen.queryByText('+ Add Row')).not.toBeInTheDocument();
    expect(screen.getByText('No data available')).toBeInTheDocument();
  });

  it('edits the right underlying row when the table is sorted', () => {
    (fieldValues as any)[FIELD_KEY] = [['Name'], ['Alice'], ['Bob'], ['Carol']];
    const updateFieldValues = jest.fn();
    renderTable({ enable_editing: true, sort: true }, { updateFieldValues });

    // Sort descending so display order (Carol, Bob, Alice) no longer matches
    // the array order.
    const header = screen.getByText('Name');
    fireEvent.click(header);
    fireEvent.click(header);
    expect(screen.getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Carol',
      'Bob',
      'Alice'
    ]);

    // Editing the top display row must write Carol's row, not Alice's.
    fireEvent.click(screen.getByText('Carol'));
    const editor = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: 'Caroline' } });
    fireEvent.blur(editor);

    expect(updateFieldValues).toHaveBeenCalledWith({
      [FIELD_KEY]: [['Name'], ['Alice'], ['Bob'], ['Caroline']]
    });
  });

  it('writes the padded array back when the stored array is ragged', () => {
    (fieldValues as any)[FIELD_KEY] = [
      ['Name', 'Age'],
      ['Alice', 30, true],
      ['Bob']
    ];
    const updateFieldValues = jest.fn();
    const submitCustom = jest.fn();
    renderTable({}, { updateFieldValues, submitCustom });

    // Padding only: 30 stays a number and true stays a boolean.
    const normalized = {
      [FIELD_KEY]: [
        ['Name', 'Age', ''],
        ['Alice', 30, true],
        ['Bob', '', '']
      ]
    };
    expect(updateFieldValues).toHaveBeenCalledWith(normalized);
    expect(submitCustom).toHaveBeenCalledWith(normalized);
  });

  it('normalizes a second ragged value that replaces a first one', () => {
    (fieldValues as any)[FIELD_KEY] = [['A', 'B'], ['1']];
    const updateFieldValues = jest.fn();
    const element = makeElement();
    const { rerender } = render(
      <TableElement
        element={element}
        responsiveStyles={responsiveStyles}
        updateFieldValues={updateFieldValues}
        submitCustom={jest.fn()}
        editMode={false}
      />
    );
    expect(updateFieldValues).toHaveBeenLastCalledWith({
      [FIELD_KEY]: [
        ['A', 'B'],
        ['1', '']
      ]
    });

    // The mock does not apply writes, so the table is still ragged when a
    // logic rule replaces the value with another ragged one.
    (fieldValues as any)[FIELD_KEY] = [['X'], ['1', '2']];
    rerender(
      <TableElement
        element={element}
        responsiveStyles={responsiveStyles}
        updateFieldValues={updateFieldValues}
        submitCustom={jest.fn()}
        editMode={false}
      />
    );
    expect(updateFieldValues).toHaveBeenLastCalledWith({
      [FIELD_KEY]: [
        ['X', ''],
        ['1', '2']
      ]
    });
  });

  it('does not write back when the array is already rectangular', () => {
    (fieldValues as any)[FIELD_KEY] = [
      ['Name', 'Age'],
      ['Alice', 30]
    ];
    const updateFieldValues = jest.fn();
    const submitCustom = jest.fn();
    renderTable({}, { updateFieldValues, submitCustom });

    expect(updateFieldValues).not.toHaveBeenCalled();
    expect(submitCustom).not.toHaveBeenCalled();
  });

  it('does not write back a malformed value it cannot normalize', () => {
    (fieldValues as any)[FIELD_KEY] = 'hello';
    const updateFieldValues = jest.fn();
    renderTable({}, { updateFieldValues });

    expect(updateFieldValues).not.toHaveBeenCalled();
  });

  it('writes the padded array back as a string when read as one', () => {
    (fieldValues as any)[FIELD_KEY] = '[["A","B"],["1","2","3"]]';
    const updateFieldValues = jest.fn();
    renderTable({}, { updateFieldValues });

    expect(updateFieldValues).toHaveBeenCalledWith({
      [FIELD_KEY]: JSON.stringify([
        ['A', 'B', ''],
        ['1', '2', '3']
      ])
    });
  });

  it('picks up an in-place mutation of the array, matching the field source', () => {
    // A logic rule doing `table_data.value.forEach((row) => row.push('x'))`
    // mutates behind the same reference. The form-field source shows that
    // because it shares the row arrays, so this source must too.
    const rows: any[][] = [
      ['Name', 'Age'],
      ['Alice', 30]
    ];
    (fieldValues as any)[FIELD_KEY] = rows;
    const { rerender } = renderTable();
    expect(screen.getByText('Alice')).toBeInTheDocument();

    rows.forEach((row) => row.push('added'));
    rerender(
      <TableElement
        element={makeElement()}
        responsiveStyles={responsiveStyles}
        updateFieldValues={jest.fn()}
        submitCustom={jest.fn()}
        editMode={false}
      />
    );

    expect(
      [...document.querySelectorAll('.feathery-table-header-cell')].map(
        (e) => e.textContent
      )
    ).toEqual(['Name', 'Age', 'added']);
    expect(
      [...document.querySelectorAll('.feathery-table-cell')].map(
        (e) => e.textContent
      )
    ).toEqual(['Alice', '30', 'added']);
  });

  it('shows the error banner, not a crash, for a value JSON cannot hold', () => {
    const circular: any = { a: 1 };
    circular.self = circular;
    for (const bad of [circular, BigInt(1)]) {
      (fieldValues as any)[FIELD_KEY] = bad;
      const { unmount } = renderTable();

      expect(screen.getByRole('alert')).toHaveTextContent(
        'table_data must be an array of arrays'
      );
      unmount();
    }
  });

  it('renders cells JSON cannot hold instead of crashing', () => {
    const circular: any = { a: 1 };
    circular.self = circular;
    (fieldValues as any)[FIELD_KEY] = [
      ['Name', 'Count'],
      [circular, BigInt(7)]
    ];
    renderTable();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('[object Object]')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  it('renders placeholder columns in the builder, where the value is unknown', () => {
    renderTable({}, { editMode: true });

    expect(screen.getByText('Column 1')).toBeInTheDocument();
    expect(screen.getByText('Column 3')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('TableElement - 2d_array source in Spreadsheet mode', () => {
  // jsdom lays nothing out, so the virtualizers would see a 0x0 viewport and
  // render no cells. Give every element a viewport big enough for the fixture.
  const originalWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'offsetWidth'
  );
  const originalHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'offsetHeight'
  );

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get: () => 900
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => 600
    });
    (fieldValues as any)[FIELD_KEY] = [
      ['Name', 'Email'],
      ['Alice', 'alice@test.com'],
      ['Bob', 'bob@test.com'],
      ['Carol', 'carol@test.com']
    ];
  });

  afterEach(() => {
    if (originalWidth) {
      Object.defineProperty(
        HTMLElement.prototype,
        'offsetWidth',
        originalWidth
      );
    }
    if (originalHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        'offsetHeight',
        originalHeight
      );
    }
    _clearUnsavedWorkRegistry();
    Object.keys(fieldValues).forEach((key) => {
      if (key === FIELD_KEY || key.startsWith('__array_')) {
        delete (fieldValues as any)[key];
      }
    });
    jest.clearAllMocks();
  });

  // Applies each write to the global field values, as the form does, so a
  // later action reads what an earlier one wrote.
  const renderSpreadsheet = () => {
    const updateFieldValues = jest.fn((updates: Record<string, any>) =>
      Object.assign(fieldValues, updates)
    );
    const submitCustom = jest.fn();
    render(
      <TableElement
        element={{
          ...makeElement({
            display_mode: 'spreadsheet',
            enable_editing: true,
            add_delete_rows: true
          }),
          styles: {}
        }}
        responsiveStyles={responsiveStyles}
        updateFieldValues={updateFieldValues}
        submitCustom={submitCustom}
        editMode={false}
      />
    );
    return { updateFieldValues, submitCustom };
  };

  const cell = (text: string) =>
    screen.getByText(text).closest('[role="gridcell"]')!;
  const editCell = (from: string, to: string) => {
    fireEvent.doubleClick(cell(from));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: to } });
    fireEvent.keyDown(input, { key: 'Enter' });
  };
  const deleteRow = (row: number) => {
    fireEvent.contextMenu(
      screen.getByRole('button', { name: `Select row ${row}` })
    );
    fireEvent.click(
      screen.getByRole('menuitem', { name: `Delete row ${row}` })
    );
  };
  const save = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const discard = () => {
    const confirmSpy = jest
      .spyOn(featheryWindow(), 'confirm')
      .mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    confirmSpy.mockRestore();
  };
  const syntheticKeys = () =>
    Object.keys(fieldValues).filter((key) => key.startsWith('__array_'));

  it('keeps the saved cell edits when the same Save also deletes a row', () => {
    const { submitCustom } = renderSpreadsheet();
    editCell('Alice', 'Alicia');
    deleteRow(2);
    save();

    const expected = [
      ['Name', 'Email'],
      ['Alicia', 'alice@test.com'],
      ['Carol', 'carol@test.com']
    ];
    // One Save is one write of the whole array.
    expect(submitCustom).toHaveBeenCalledTimes(1);
    expect(submitCustom).toHaveBeenCalledWith({ [FIELD_KEY]: expected });
    expect((fieldValues as any)[FIELD_KEY]).toEqual(expected);
  });

  it('removes every row deleted in one Save', () => {
    const { submitCustom } = renderSpreadsheet();
    deleteRow(3);
    deleteRow(2);
    save();

    const expected = [
      ['Name', 'Email'],
      ['Alice', 'alice@test.com']
    ];
    expect(submitCustom).toHaveBeenCalledTimes(1);
    expect(submitCustom).toHaveBeenCalledWith({ [FIELD_KEY]: expected });
    expect((fieldValues as any)[FIELD_KEY]).toEqual(expected);
  });

  it('Discard removes an inserted row and leaks no column keys', () => {
    const { submitCustom } = renderSpreadsheet();
    fireEvent.click(screen.getByRole('button', { name: '+ Add row' }));
    // The provisional row is in the array, but not submitted.
    expect((fieldValues as any)[FIELD_KEY]).toHaveLength(5);
    expect(submitCustom).not.toHaveBeenCalled();

    editCell('Alice', 'Alicia');
    discard();

    expect((fieldValues as any)[FIELD_KEY]).toEqual([
      ['Name', 'Email'],
      ['Alice', 'alice@test.com'],
      ['Bob', 'bob@test.com'],
      ['Carol', 'carol@test.com']
    ]);
    expect(submitCustom).not.toHaveBeenCalled();
    expect(syntheticKeys()).toEqual([]);
  });
});
