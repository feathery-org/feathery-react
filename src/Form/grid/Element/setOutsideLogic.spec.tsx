import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Element from '.';
import { preloadStepFields } from '../../../elements/fields';
import { featheryWindow } from '../../../utils/browser';
import { fieldValues, initState } from '../../../utils/init';

const fieldElement = (
  key: string,
  label: string,
  type: string,
  metadata: Record<string, any>,
  position: number
) => ({
  id: `field-${key}`,
  type: 'field',
  position: [position],
  properties: { aria_label: label },
  styles: {
    background_color: 'ffffffff',
    font_size: 14,
    flex_direction: 'row',
    text_align: 'left'
  },
  mobile_styles: {},
  servar: { key, name: label, type, required: false, repeated: false, metadata }
});

const amountField = fieldElement(
  'amount',
  'Amount',
  'integer_field',
  { decimal_places: 2 },
  0
);
const fruitField = fieldElement(
  'fruit',
  'Fruit',
  'text_field',
  { options: ['Apple', 'Banana'] },
  1
);
const dateField = fieldElement('start', 'Start date', 'date_selector', {}, 2);
const stateField = fieldElement(
  'state',
  'State',
  'gmap_state',
  { default_country: 'us' },
  3
);
const step = {
  servar_fields: [amountField, fruitField, dateField, stateField],
  buttons: [],
  subgrids: []
};
const visiblePositions = {
  '0': [true],
  '1': [true],
  '2': [true],
  '3': [true]
};

// Whether a changeValue call marked the field as set outside logic
const marksOutsideLogic = (call: any[]) => call[3]?.markSetOutsideLogic ?? true;
const marksOf = (changeValue: jest.Mock) =>
  changeValue.mock.calls.map(marksOutsideLogic);

const FieldHost = ({
  node,
  changeValue
}: {
  node: any;
  changeValue: jest.Mock;
}) => (
  <Element
    node={node}
    form={{
      activeStep: step,
      formSettings: {},
      formRef: { current: null },
      focusRef: { current: null },
      onViewElements: [],
      inlineErrors: {},
      setInlineErrors: () => {},
      changeValue,
      fieldOnChange: () => () => {},
      elementProps: {}
    }}
  />
);

const renderField = (node: any, changeValue: jest.Mock) =>
  render(<FieldHost node={node} changeValue={changeValue} />);

describe('writes a field reports to changeValue', () => {
  const originalSdkKey = initState.sdkKey;
  const originalResizeObserver = global.ResizeObserver;

  beforeAll(async () => {
    // The autocomplete overlay sizes itself with a ResizeObserver, which jsdom lacks
    global.ResizeObserver = jest.fn().mockImplementation(() => ({
      observe: jest.fn(),
      unobserve: jest.fn(),
      disconnect: jest.fn()
    }));
    featheryWindow().matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn()
    });
    await preloadStepFields(step, visiblePositions);
  });

  beforeEach(() => {
    initState.sdkKey = 'test-sdk-key';
  });

  afterAll(() => {
    global.ResizeObserver = originalResizeObserver;
  });

  afterEach(() => {
    initState.sdkKey = originalSdkKey;
    delete fieldValues.amount;
    delete fieldValues.fruit;
    delete fieldValues.start;
    delete fieldValues.state;
  });

  it('does not count the mask rounding a value logic set as a non-logic write', () => {
    fieldValues.amount = 100.125;
    const changeValue = jest.fn<boolean, any[]>(() => true);

    renderField(amountField, changeValue);

    expect(changeValue).toHaveBeenCalled();
    expect(marksOf(changeValue)).toEqual(
      changeValue.mock.calls.map(() => false)
    );
  });

  it('does not count rounding on blur a value logic set while the field had focus', () => {
    fieldValues.amount = '';
    const changeValue = jest.fn<boolean, any[]>(() => true);
    const { rerender } = renderField(amountField, changeValue);
    const input = screen.getByLabelText('Amount');
    act(() => {
      fireEvent.focus(input);
    });

    fieldValues.amount = 100.125;
    rerender(<FieldHost node={amountField} changeValue={changeValue} />);
    act(() => {
      fireEvent.blur(input);
    });

    expect(changeValue.mock.calls.map((call: any[]) => call[0])).toContain(
      '100.13'
    );
    expect(marksOf(changeValue)).toEqual(
      changeValue.mock.calls.map(() => false)
    );
  });

  it('counts a number the filler types as a non-logic write', () => {
    fieldValues.amount = '';
    const changeValue = jest.fn<boolean, any[]>(() => true);
    renderField(amountField, changeValue);

    act(() => {
      const input = screen.getByLabelText('Amount');
      fireEvent.focus(input);
      fireEvent.input(input, { target: { value: '42' } });
    });

    const typedCalls = changeValue.mock.calls.filter(
      (call: any[]) => call[0] === '42'
    );
    expect(typedCalls).toHaveLength(1);
    expect(marksOutsideLogic(typedCalls[0])).toBe(true);
  });

  it('counts an autocomplete pick as a non-logic write', () => {
    fieldValues.fruit = '';
    const changeValue = jest.fn<boolean, any[]>(() => true);
    renderField(fruitField, changeValue);

    fireEvent.keyDown(screen.getByLabelText('Fruit'), { key: 'a' });
    fireEvent.click(screen.getByText('Apple'));

    const pickedCalls = changeValue.mock.calls.filter(
      (call: any[]) => call[0] === 'Apple'
    );
    expect(pickedCalls).toHaveLength(1);
    expect(marksOutsideLogic(pickedCalls[0])).toBe(true);
  });

  it('does not count closing a date calendar without an edit as a non-logic write', async () => {
    fieldValues.start = '2024-05-01';
    const changeValue = jest.fn<boolean, any[]>(() => true);
    renderField(dateField, changeValue);
    const user = userEvent.setup();

    await user.click(screen.getByRole('textbox'));
    await user.tab();

    expect(changeValue).toHaveBeenCalled();
    expect(marksOf(changeValue)).toEqual(
      changeValue.mock.calls.map(() => false)
    );
  });

  it('counts a date the filler types as a non-logic write', async () => {
    fieldValues.start = '';
    const changeValue = jest.fn<boolean, any[]>(() => true);
    renderField(dateField, changeValue);
    const user = userEvent.setup();

    const input = screen.getByRole('textbox');
    await user.click(input);
    await user.type(input, '05/02/2024');
    await user.tab();

    const typedCalls = changeValue.mock.calls.filter((call: any[]) =>
      String(call[0]).startsWith('2024-05-02')
    );
    expect(typedCalls).toHaveLength(1);
    expect(marksOutsideLogic(typedCalls[0])).toBe(true);
  });

  it('does not count clearing a state that is not in the country as a non-logic write', () => {
    fieldValues.state = 'Ontario';
    const changeValue = jest.fn<boolean, any[]>(() => true);

    renderField(stateField, changeValue);

    expect(changeValue.mock.calls.map((call: any[]) => call[0])).toEqual(['']);
    expect(marksOf(changeValue)).toEqual([false]);
  });

  it('counts a state the filler picks as a non-logic write', () => {
    fieldValues.state = '';
    const changeValue = jest.fn<boolean, any[]>(() => true);
    renderField(stateField, changeValue);

    fireEvent.change(screen.getByLabelText('State'), {
      target: { value: 'California' }
    });

    expect(changeValue.mock.calls.map((call: any[]) => call[0])).toEqual([
      'California'
    ]);
    expect(marksOf(changeValue)).toEqual([true]);
  });
});
