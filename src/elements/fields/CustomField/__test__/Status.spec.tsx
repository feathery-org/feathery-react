import React from 'react';
import { render, screen } from '@testing-library/react';
import Status from '../Status';

describe('custom field status', () => {
  it('shows the error it was given', () => {
    render(<Status.Error error='Bad code' />);

    expect(screen.getByText('Error: Bad code')).toBeTruthy();
  });
});
