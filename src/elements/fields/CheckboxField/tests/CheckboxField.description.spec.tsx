import React from 'react';
import { render } from '@testing-library/react';
import { createCheckboxElement, createCheckboxProps } from './test-utils';
import CheckboxField from '../index';

describe('CheckboxField description', () => {
  it('shows helper text under the inline label', () => {
    const element = createCheckboxElement();
    element.properties.helper_text =
      'Select if the agreement gives a beneficiary a vested interest.';
    // The field wrapper resolves the text and its id
    const { container } = render(
      <CheckboxField
        {...createCheckboxProps(element, {
          fieldLabel: <label>A beneficiary has a vested interest</label>,
          helperText:
            'Select if the agreement gives a beneficiary a vested interest.',
          helperTextId: 'helper-1'
        })}
      />
    );
    const helper = container.querySelector('[data-feathery-helper-text]');
    expect(helper?.textContent).toBe(
      'Select if the agreement gives a beneficiary a vested interest.'
    );
    // The label and description stack in one column beside the checkbox
    expect(helper?.previousElementSibling?.tagName).toBe('LABEL');
    expect(helper?.id).toBe('helper-1');
  });

  it('renders the label alone without helper text', () => {
    const element = createCheckboxElement();
    const { container } = render(
      <CheckboxField {...createCheckboxProps(element)} />
    );
    expect(container.querySelector('[data-feathery-helper-text]')).toBeNull();
  });
});
