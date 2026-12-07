import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import TableElement from '../index';
import { fieldValues } from '../../../../utils/init';

// What the published form sends: the column says only "servar" or "hidden".
const COLUMNS = [
  { name: 'Name', field_id: 'f1', field_type: 'servar', field_key: 'name_key' },
  { name: 'Plan', field_id: 'f2', field_type: 'servar', field_key: 'plan_key' }
];

const servars = (options: string[]) =>
  new Map<string, any>([
    ['name_key', { type: 'text_field', metadata: {} }],
    ['plan_key', { type: 'dropdown', metadata: { options } }]
  ]);

const mockStyles = () => ({
  addTargets: jest.fn(),
  apply: jest.fn(),
  getTarget: jest.fn(() => ({}))
});

const table = (
  servarByKey?: Map<string, any>,
  display_mode = 'spreadsheet'
) => (
  <TableElement
    element={{
      id: 'table1',
      styles: {},
      properties: {
        columns: COLUMNS,
        actions: [],
        search: false,
        sort: false,
        pagination: 0,
        transpose: false,
        display_mode,
        enable_editing: true
      }
    }}
    responsiveStyles={mockStyles()}
    updateFieldValues={jest.fn()}
    submitCustom={jest.fn()}
    servarByKey={servarByKey}
  />
);

const cell = (text: string) =>
  screen
    .getAllByText(text)
    .find((node) => !node.closest('[role="listbox"]'))!
    .closest('[role="gridcell"]') as HTMLElement;
const menuOptions = () =>
  within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent);

// jsdom lays nothing out, so the virtualizers need a viewport to render cells.
const sizes = ['offsetWidth', 'offsetHeight'] as const;
const original = sizes.map((key) =>
  Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)
);

beforeEach(() => {
  sizes.forEach((key, index) =>
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => (index ? 600 : 900)
    })
  );
  Object.assign(fieldValues, {
    name_key: ['Alice', 'Bob'],
    plan_key: ['PPO', 'HMO']
  });
});

afterEach(() => {
  sizes.forEach((key, index) => {
    const descriptor = original[index];
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, key, descriptor);
  });
  delete (fieldValues as any).name_key;
  delete (fieldValues as any).plan_key;
});

describe('a field-backed column bound to a dropdown field', () => {
  test('is a plain text cell when the table is given no fields', () => {
    render(table());
    expect(within(cell('PPO')).queryByRole('button')).toBeNull();
  });

  test('offers the field options in a menu', () => {
    render(table(servars(['PPO', 'HMO', 'HDHP'])));
    fireEvent.click(within(cell('PPO')).getByRole('button'));
    expect(menuOptions()).toEqual(['(empty)', 'PPO', 'HMO', 'HDHP']);
    // The text column next to it is untouched.
    expect(within(cell('Alice')).queryByRole('button')).toBeNull();
  });

  test('follows options a rule sets after the table has rendered', () => {
    const view = render(table(servars(['PPO', 'HMO'])));
    view.rerender(table(servars(['PPO', 'HMO', 'EPO'])));
    fireEvent.click(within(cell('PPO')).getByRole('button'));
    expect(menuOptions()).toEqual(['(empty)', 'PPO', 'HMO', 'EPO']);
  });

  test('is picked from a list in the classic table too', () => {
    render(table(servars(['PPO', 'HMO', 'HDHP']), 'classic'));
    fireEvent.click(screen.getByText('PPO'));
    const menu = screen.getByRole('combobox') as HTMLSelectElement;
    expect(Array.from(menu.options).map((option) => option.value)).toEqual([
      '',
      'PPO',
      'HMO',
      'HDHP'
    ]);
    // The text column still opens a text editor.
    fireEvent.keyDown(menu, { key: 'Escape' });
    fireEvent.click(screen.getByText('Alice'));
    expect(screen.getByRole('textbox')).toHaveValue('Alice');
  });
});
