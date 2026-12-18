/* eslint-disable no-restricted-globals */
import { act, render, screen } from '@testing-library/react';
import ProgressBarElement from '.';

jest.mock('../../../utils/init', () => ({
  ...jest.requireActual('../../../utils/init'),
  loadCompletedSteps: () => Promise.resolve(),
  getCompletedStepKeys: () => new Set()
}));

const responsiveStyles = {
  addTargets: jest.fn(),
  applyFontStyles: jest.fn(),
  apply: jest.fn(),
  applyCorners: jest.fn(),
  getTarget: jest.fn().mockReturnValue({}),
  getMobileBreakpoint: () => 640
};

const stepper = (properties: any = {}, styles: any = {}, extra: any = {}) => ({
  id: 'stepper',
  properties: {
    stepper: true,
    entries: [
      { label: 'Household', step_key: 'household' },
      { label: 'People', step_key: 'people' }
    ],
    ...properties
  },
  styles: { percent_text_layout: 'bottom', ...styles },
  ...extra
});

const renderStepper = async (element: any, props: any = {}) => {
  const view = render(
    <ProgressBarElement
      element={element}
      responsiveStyles={responsiveStyles}
      stepKey='household'
      steps={{ household: {}, people: {} }}
      {...props}
    />
  );
  // Let the completed-steps load re-render the stepper
  await act(async () => {});
  return view;
};

describe('ProgressBarElement stepper', () => {
  it('reads mobile style overrides under the breakpoint, live', async () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    let onChange: ((event: { matches: boolean }) => void) | undefined;
    const matchMedia = jest.fn(() => ({
      matches: true,
      addEventListener: (_: string, listener: typeof onChange) => {
        onChange = listener;
      },
      removeEventListener: jest.fn()
    }));
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: matchMedia
    });
    try {
      await renderStepper(
        stepper(
          {},
          {
            stepper_active_label_color: 'ff0000',
            stepper_active_label_weight: 700
          },
          {
            // Unset overrides fall back to desktop
            mobile_styles: {
              stepper_active_label_color: '00ff00',
              stepper_active_label_weight: null
            }
          }
        )
      );
      expect(matchMedia).toHaveBeenCalledWith('(max-width: 640px)');
      const style = () =>
        window.getComputedStyle(screen.getByText('Household'));
      expect(style().color).toBe('rgb(0, 255, 0)');
      expect(style().fontWeight).toBe('700');
      act(() => onChange?.({ matches: false }));
      expect(style().color).toBe('rgb(255, 0, 0)');
    } finally {
      if (previous) Object.defineProperty(window, 'matchMedia', previous);
      else Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  const withMobileViewport = async (run: () => Promise<void>) => {
    const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: jest.fn(() => ({
        matches: true,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn()
      }))
    });
    try {
      await run();
    } finally {
      if (previous) Object.defineProperty(window, 'matchMedia', previous);
      else Reflect.deleteProperty(window, 'matchMedia');
    }
  };

  it('reads the mobile bar direction and text placement', () =>
    withMobileViewport(async () => {
      const { container } = await renderStepper(
        stepper(
          {},
          { bar_direction: 'horizontal' },
          {
            mobile_styles: {
              bar_direction: 'vertical',
              percent_text_layout: 'none'
            }
          }
        )
      );
      // Vertical (no horizontal grid) and without labels
      expect(container.querySelector('[style*="grid"]')).toBeNull();
      expect(screen.queryByText('Household')).toBeNull();
    }));

  it("ignores mobile overrides in the editor's desktop preview", () =>
    withMobileViewport(async () => {
      await renderStepper(
        stepper(
          {},
          { stepper_active_label_color: 'ff0000' },
          { mobile_styles: { stepper_active_label_color: '00ff00' } }
        ),
        { editMode: 'editable' }
      );
      expect(window.getComputedStyle(screen.getByText('Household')).color).toBe(
        'rgb(255, 0, 0)'
      );
    }));
});
