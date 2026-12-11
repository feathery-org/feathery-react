import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import TableElement from '../index';
import { fieldValues } from '../../../../utils/init';
import { getNextEditableCell } from '../utils';

// One field per rendered row, one stored row ("plan") per rendered column.
const COLUMNS = [
  { name: 'Plan', field_id: 'f1', field_type: 'hidden', field_key: 'plans' },
  {
    name: 'Type',
    field_id: 'f2',
    field_type: 'hidden',
    field_key: 'types',
    options_field_key: 'type_options'
  }
];

const servarByKey = new Map<string, any>([
  [
    'type_options',
    {
      type: 'dropdown',
      metadata: { options: ['', 'Embedded', 'Non-embedded'] }
    }
  ]
]);

const responsiveStyles = {
  addTargets: jest.fn(),
  apply: jest.fn(),
  getTarget: () => ({})
};

const renderTable = (properties: Record<string, any> = {}) => {
  const updateFieldValues = jest.fn();
  const submitCustom = jest.fn();
  const onClick = jest.fn();
  render(
    <TableElement
      element={{
        id: 'table-1',
        properties: {
          columns: COLUMNS,
          actions: [],
          search: false,
          sort: false,
          pagination: 0,
          transpose: true,
          enable_editing: true,
          add_delete_rows: true,
          ...properties
        }
      }}
      responsiveStyles={responsiveStyles}
      updateFieldValues={updateFieldValues}
      submitCustom={submitCustom}
      onClick={onClick}
      servarByKey={servarByKey}
      editMode={false}
    />
  );
  return { updateFieldValues, submitCustom, onClick };
};

beforeEach(() => {
  Object.assign(fieldValues, {
    plans: ['Gold', 'Silver'],
    types: ['Embedded', 'Non-embedded']
  });
});

afterEach(() => {
  delete (fieldValues as any).plans;
  delete (fieldValues as any).types;
});

describe('editing a transposed table', () => {
  test('a text cell writes to its field at its stored row', () => {
    const { updateFieldValues, submitCustom, onClick } = renderTable();

    fireEvent.click(screen.getByText('Silver'));
    const editor = screen.getByRole('textbox');
    fireEvent.change(editor, { target: { value: 'Bronze' } });
    fireEvent.keyDown(editor, { key: 'Enter' });

    expect(updateFieldValues).toHaveBeenCalledWith({
      plans: ['Gold', 'Bronze']
    });
    expect(submitCustom).toHaveBeenCalledWith({ plans: ['Gold', 'Bronze'] });
    // An editable cell edits; it does not also fire the table's click action.
    expect(onClick).not.toHaveBeenCalled();
  });

  test('a column with options is edited by picking from them', () => {
    const { updateFieldValues } = renderTable();

    // "Embedded" also appears nowhere else until the menu opens.
    fireEvent.click(screen.getByText('Embedded'));
    const menu = screen.getByRole('combobox') as HTMLSelectElement;
    // One blank to clear the cell, then the field's own non-blank options.
    expect(Array.from(menu.options).map((option) => option.value)).toEqual([
      '',
      'Embedded',
      'Non-embedded'
    ]);

    fireEvent.change(menu, { target: { value: 'Non-embedded' } });
    expect(updateFieldValues).toHaveBeenCalledWith({
      types: ['Non-embedded', 'Non-embedded']
    });
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  test('only cells in a column with options are marked as dropdowns', () => {
    renderTable();
    const marked = screen
      .getAllByRole('button')
      .filter((node) => node.getAttribute('aria-haspopup') === 'listbox')
      .map((node) => node.textContent);
    expect(marked).toEqual(['Embedded', 'Non-embedded']);
  });

  test('an empty dropdown cell invites a pick instead of typing', () => {
    (fieldValues as any).types = ['Embedded', ''];
    renderTable();
    fireEvent.click(screen.getByText('Select'));
    expect(screen.getByRole('combobox')).toHaveValue('');
  });

  test('the field-name column is not editable and rows cannot be added', () => {
    renderTable();
    fireEvent.click(screen.getByText('Plan'));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText(/add row/i)).toBeNull();
  });

  test('stays read-only when editing is off, and still reports clicks', () => {
    const { onClick } = renderTable({ enable_editing: false });
    fireEvent.click(screen.getByText('Silver'));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(onClick).toHaveBeenCalledWith(
      expect.objectContaining({ rowIndex: 1, columnKey: 'plans' })
    );
  });

  test('Tab steps over the field-name column', () => {
    renderTable();
    fireEvent.click(screen.getByText('Silver'));
    // Last plan of the first field: Tab lands on the first plan of the next.
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Tab' });
    expect(screen.getByRole('combobox')).toHaveValue('Embedded');
  });
});

describe('getNextEditableCell with a leading read-only column', () => {
  test('wraps to the first editable column, forward and backward', () => {
    expect(
      getNextEditableCell([0, 1], 3, { rowIndex: 0, colIndex: 2 }, false, 1)
    ).toEqual({ rowIndex: 1, colIndex: 1 });
    expect(
      getNextEditableCell([0, 1], 3, { rowIndex: 1, colIndex: 1 }, true, 1)
    ).toEqual({ rowIndex: 0, colIndex: 2 });
    expect(
      getNextEditableCell([0, 1], 3, { rowIndex: 0, colIndex: 1 }, true, 1)
    ).toBeNull();
  });
});
