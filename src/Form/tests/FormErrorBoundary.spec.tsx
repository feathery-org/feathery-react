import React from 'react';
import { render, screen } from '@testing-library/react';
import FormErrorBoundary from '../FormErrorBoundary';
import { LOAD_FAILED_MESSAGE } from '../../elements/components/FormOff';

function Broken(): React.ReactElement {
  throw new Error('bad schema');
}

describe('FormErrorBoundary', () => {
  it('shows the load failure instead of a blank form when rendering throws', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});

    render(
      <FormErrorBoundary>
        <Broken />
      </FormErrorBoundary>
    );

    expect(screen.getByText(LOAD_FAILED_MESSAGE)).toBeInTheDocument();
    expect(
      screen.queryByText('Create a Feathery form')
    ).not.toBeInTheDocument();
  });
});
