import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import TableElement from '../index';
import { fieldValues } from '../../../../utils/init';
import {
  editedRowsByColumn,
  allSaved,
  tableChangeTriggers,
  writesAfterRowDeletes
} from '../utils';

const COLUMNS = [
  { name: 'Plan', field_id: 'f1', field_type: 'hidden', field_key: 'plans' },
  {
    name: 'Carrier',
    field_id: 'f2',
    field_type: 'hidden',
    field_key: 'carriers'
  }
];

const responsiveStyles = {
  addTargets: jest.fn(),
  apply: jest.fn(),
  getTarget: () => ({})
};

const table = (
  onCellsChange: jest.Mock,
  properties: Record<string, any> = {}
) => (
  <TableElement
    element={{
      id: 'table-1',
      properties: {
        columns: COLUMNS,
        actions: [],
        search: false,
        sort: false,
        pagination: 0,
        transpose: false,
        enable_editing: true,
        add_delete_rows: true,
        ...properties
      }
    }}
    responsiveStyles={responsiveStyles}
    updateFieldValues={(values: Record<string, any>) =>
      Object.assign(fieldValues, values)
    }
    submitCustom={jest.fn()}
    onCellsChange={onCellsChange}
    editMode={false}
  />
);

const edit = (from: string, to: string) => {
  fireEvent.click(screen.getByText(from));
  const editor = screen.getByRole('textbox');
  fireEvent.change(editor, { target: { value: to } });
  fireEvent.keyDown(editor, { key: 'Enter' });
};

beforeEach(() => {
  Object.assign(fieldValues, {
    plans: ['Gold', 'Silver'],
    carriers: ['Aetna', 'Cigna']
  });
});

afterEach(() => {
  delete (fieldValues as any).plans;
  delete (fieldValues as any).carriers;
});

describe('a cell edit tells the form what changed', () => {
  test('with the field and the stored row, after the value is in place', () => {
    const onCellsChange = jest.fn(() =>
      // What a change rule would read at this point.
      expect((fieldValues as any).plans).toEqual(['Gold', 'Bronze'])
    );
    render(table(onCellsChange));
    edit('Silver', 'Bronze');

    expect(onCellsChange).toHaveBeenCalledTimes(1);
    expect(onCellsChange).toHaveBeenCalledWith([
      { fieldKey: 'plans', rowIndex: 1, value: 'Bronze' }
    ]);
  });

  test('in a flipped table too, by the stored row and not the screen row', () => {
    const onCellsChange = jest.fn();
    render(table(onCellsChange, { transpose: true }));
    edit('Cigna', 'Kaiser');
    expect(onCellsChange).toHaveBeenCalledWith([
      { fieldKey: 'carriers', rowIndex: 1, value: 'Kaiser' }
    ]);
  });

  test('not when an edit leaves the value as it was', () => {
    const onCellsChange = jest.fn();
    render(table(onCellsChange));
    edit('Silver', 'Silver');
    expect(onCellsChange).not.toHaveBeenCalled();
  });

  test('not for a table whose rows are not form fields', () => {
    const onCellsChange = jest.fn();
    render(table(onCellsChange, { data_source: '2d_array' }));
    edit('Silver', 'Bronze');
    expect(onCellsChange).not.toHaveBeenCalled();
  });

  test('not for adding a row, which writes no cell', () => {
    const onCellsChange = jest.fn();
    render(table(onCellsChange));
    fireEvent.click(screen.getByRole('button', { name: /add row/i }));
    expect(onCellsChange).not.toHaveBeenCalled();
  });
});

describe('values a rule writes while the table is on screen', () => {
  test('show on the next render of the form', () => {
    const view = render(table(jest.fn()));
    expect(screen.getByText('Aetna')).toBeInTheDocument();

    // A rule replaces the column's array, and the form re-renders its elements.
    act(() => {
      (fieldValues as any).carriers = ['Kaiser', 'Cigna'];
    });
    view.rerender(table(jest.fn()));

    expect(screen.getByText('Kaiser')).toBeInTheDocument();
    expect(screen.queryByText('Aetna')).toBeNull();
  });
});

describe('editedRowsByColumn', () => {
  test('groups a pasted block into one entry per column', () => {
    const rows = editedRowsByColumn([
      { fieldKey: 'a', rowIndex: 3 },
      { fieldKey: 'b', rowIndex: 3 },
      { fieldKey: 'a', rowIndex: 4 },
      { fieldKey: 'a', rowIndex: 3 }
    ]);
    expect(Array.from(rows.entries())).toEqual([
      ['a', [3, 4]],
      ['b', [3]]
    ]);
  });
});

describe('tableChangeTriggers', () => {
  test('one trigger per edited column, with the table, field and rows', () => {
    const servarByKey = new Map([['plans', { id: 'servar-1' }]]);
    expect(
      tableChangeTriggers(
        'table-1',
        [
          { fieldKey: 'plans', rowIndex: 2 },
          { fieldKey: 'plans', rowIndex: 0 },
          { fieldKey: 'carriers', rowIndex: 2 }
        ],
        servarByKey
      )
    ).toEqual([
      {
        id: 'plans',
        _servarId: 'servar-1',
        _elementId: 'table-1',
        repeatIndex: 2,
        rowIndices: [2, 0],
        type: 'table'
      },
      {
        id: 'carriers',
        // A hidden-field column has no form field to match a rule by.
        _servarId: undefined,
        _elementId: 'table-1',
        repeatIndex: 2,
        rowIndices: [2],
        type: 'table'
      }
    ]);
  });
});

describe('writesAfterRowDeletes', () => {
  test('moves each write up by the deleted rows above it', () => {
    expect(
      writesAfterRowDeletes(
        [
          { fieldKey: 'a', rowIndex: 0 },
          { fieldKey: 'a', rowIndex: 2 },
          { fieldKey: 'b', rowIndex: 5 }
        ],
        [4, 1]
      )
    ).toEqual([
      { fieldKey: 'a', rowIndex: 0 },
      { fieldKey: 'a', rowIndex: 1 },
      { fieldKey: 'b', rowIndex: 3 }
    ]);
  });

  test('drops a write to a row that was deleted', () => {
    expect(
      writesAfterRowDeletes([{ fieldKey: 'a', rowIndex: 1 }], [1])
    ).toEqual([]);
  });
});

describe('allSaved', () => {
  test('is true only when every save went through', async () => {
    expect(await allSaved([Promise.resolve(), Promise.resolve()])).toBe(true);
  });

  test('waits for a pending save even after another one failed', async () => {
    let finish = () => {};
    const pending = new Promise<void>((resolve) => (finish = resolve));
    let settled = false;
    const result = allSaved([Promise.reject(new Error('x')), pending]).then(
      (ok) => {
        settled = true;
        return ok;
      }
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    expect(await result).toBe(false);
  });
});
