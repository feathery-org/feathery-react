import { fireEvent, render } from '@testing-library/react';
import StepperBar from './StepperBar';

jest.mock('../../../../utils/init', () => ({
  getCompletedStepKeys: () => new Set(),
  getFieldValues: () => ({})
}));

describe('StepperBar', () => {
  it('only navigates to non-active steps allowed by reachability', () => {
    const onStepClick = jest.fn();
    const styles = {
      getTarget: (target: string) =>
        target === 'bar' ? { backgroundColor: '#1677ff' } : {}
    };
    const stepConfigs = [
      { label: 'Health and lifestyle', step_key: 'health' },
      { label: 'Coverage preferences', step_key: 'coverage' },
      { label: 'Review and submit', step_key: 'review' }
    ];
    const { getByText, rerender } = render(
      <StepperBar
        styles={styles}
        stepConfigs={stepConfigs}
        stepKey='coverage'
        onStepClick={onStepClick}
      />
    );

    fireEvent.click(getByText('3'));
    expect(onStepClick).not.toHaveBeenCalled();

    rerender(
      <StepperBar
        styles={styles}
        stepConfigs={stepConfigs}
        stepKey='coverage'
        onStepClick={onStepClick}
        allowAllNavigation
      />
    );

    fireEvent.click(getByText('3'));
    fireEvent.click(getByText('2'));
    expect(onStepClick).toHaveBeenCalledTimes(1);
    expect(onStepClick).toHaveBeenCalledWith(
      expect.objectContaining({ step_key: 'review' })
    );
  });

  it('shows a spinner on the pending step and blocks other clicks', () => {
    const onStepClick = jest.fn();
    const styles = { getTarget: () => ({}) };
    const stepConfigs = [
      { label: 'One', step_key: 'one' },
      { label: 'Two', step_key: 'two' },
      { label: 'Three', step_key: 'three' }
    ];
    const { getByRole, getByText, queryByText } = render(
      <StepperBar
        styles={styles}
        stepConfigs={stepConfigs}
        stepKey='one'
        onStepClick={onStepClick}
        pendingStepKey='three'
        allowAllNavigation
      />
    );

    expect(getByRole('status')).toBeTruthy();
    expect(queryByText('3')).toBeNull();
    fireEvent.click(getByText('2'));
    expect(onStepClick).not.toHaveBeenCalled();
  });

  it('keeps an entry current on the other steps it spans', () => {
    const styles = { getTarget: () => ({}) };
    const stepConfigs = [
      { label: 'Household', step_key: 'household' },
      {
        label: 'People',
        step_key: 'trust_details',
        also_active_step_keys: ['trust_parties']
      },
      { label: 'Accounts', step_key: 'accounts' }
    ];
    const { getByText } = render(
      <StepperBar
        styles={styles}
        stepConfigs={stepConfigs}
        stepKey='trust_parties'
        vertical
        stepperStyle={{ activeLabelColor: 'ff0000' }}
      />
    );
    const color = (text: string) =>
      // eslint-disable-next-line no-restricted-globals -- jsdom test
      window.getComputedStyle(getByText(text)).color;
    expect(color('People')).toBe('rgb(255, 0, 0)');
    expect(color('Accounts')).not.toBe('rgb(255, 0, 0)');
  });

  it('applies the current label color and weight in the horizontal layout', () => {
    const { getByText } = render(
      <StepperBar
        styles={{ getTarget: () => ({}) }}
        stepConfigs={[
          { label: 'One', step_key: 'one' },
          { label: 'Two', step_key: 'two' }
        ]}
        stepKey='two'
        stepperStyle={{ activeLabelColor: 'ff0000', activeLabelWeight: 700 }}
      />
    );
    // eslint-disable-next-line no-restricted-globals -- jsdom test
    const style = (text: string) => window.getComputedStyle(getByText(text));
    expect(style('Two').color).toBe('rgb(255, 0, 0)');
    expect(style('Two').fontWeight).toBe('700');
    expect(style('One').color).not.toBe('rgb(255, 0, 0)');
  });

  it('sizes the horizontal node row and icons to the circle size', () => {
    const { container } = render(
      <StepperBar
        styles={{ getTarget: () => ({}) }}
        stepConfigs={[
          { label: 'One', step_key: 'one' },
          { label: 'Two', step_key: 'two' }
        ]}
        stepKey='two'
        pendingStepKey='one'
        stepperStyle={{ circleSize: 40 }}
      />
    );
    const grid = container.querySelector('[style*="grid-template-rows"]');
    expect((grid as HTMLElement).style.gridTemplateRows).toBe('40px auto');
    // eslint-disable-next-line no-restricted-globals -- jsdom test
    const spinner = window.getComputedStyle(
      container.querySelector('[role="status"]') as HTMLElement
    );
    expect(spinner.width).toBe('20px');
  });
});
