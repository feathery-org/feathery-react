/* eslint-disable no-restricted-globals */
import { act, fireEvent, render } from '@testing-library/react';
import ProgressBarElement from '.';
import { fieldValues, initState } from '../../../utils/init';

const responsiveStyles = {
  addTargets: jest.fn(),
  applyFontStyles: jest.fn(),
  apply: jest.fn(),
  applyCorners: jest.fn(),
  getTarget: jest.fn().mockReturnValue({}),
  getMobileBreakpoint: () => 478
};

const element = {
  properties: {
    checklist: true,
    checklist_entries: [
      { label: 'Registration', fields: [{ field_key: 'reg' }] },
      {
        label: 'Revocation',
        fields: [{ field_key: 'rev' }, { field_key: 'rev_name' }]
      },
      { label: 'Tax status', fields: [{ field_key: 'tax' }] }
    ]
  },
  styles: {}
};

const step = {
  servar_fields: [
    {
      servar: { key: 'reg', type: 'text_field', required: true },
      position: [0]
    },
    {
      servar: { key: 'rev', type: 'text_field', required: true },
      position: [1]
    },
    {
      servar: { key: 'rev_name', type: 'text_field', required: true },
      position: [2]
    },
    {
      servar: { key: 'tax', type: 'text_field', required: true },
      position: [3]
    }
  ]
};

describe('ProgressBarElement checklist', () => {
  beforeEach(() => {
    Object.keys(fieldValues).forEach((k) => delete (fieldValues as any)[k]);
    Object.assign(fieldValues, { reg: 'Revocable', rev: 'Tim' });
  });

  const renderChecklist = (props: any = {}) =>
    render(
      <ProgressBarElement
        element={element}
        responsiveStyles={responsiveStyles}
        activeStep={step}
        visiblePositions={{
          '0': [true],
          '1': [true],
          '2': [true],
          '3': [true]
        }}
        {...props}
      />
    );

  it('shows each section as complete, in progress or not started', () => {
    const { container } = renderChecklist();
    const statuses = [
      ...container.querySelectorAll('[data-feathery-checklist-status]')
    ].map((el) => el.getAttribute('data-feathery-checklist-status'));
    expect(statuses).toEqual(['complete', 'partial', 'empty']);
  });

  it('names a clickable row by its visible text', () => {
    const { getByRole } = renderChecklist();
    expect(getByRole('button', { name: 'Revocation' })).toBeTruthy();
  });

  it('reads mobile style overrides under the breakpoint', () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    let onChange: ((event: { matches: boolean }) => void) | undefined;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: jest.fn(() => ({
        matches: true,
        addEventListener: (_: string, listener: typeof onChange) => {
          onChange = listener;
        },
        removeEventListener: jest.fn()
      }))
    });
    try {
      const { container } = renderChecklist({
        element: {
          ...element,
          styles: { checklist_gap: 20, checklist_complete_color: 'ff0000' },
          // Blank overrides fall back to desktop
          mobile_styles: { checklist_gap: 0, checklist_complete_color: '' }
        }
      });
      const list = container.querySelector(
        '[data-feathery-checklist]'
      ) as HTMLElement;
      const icon = container.querySelector(
        '[data-feathery-checklist-icon="complete"]'
      ) as HTMLElement;
      expect(list.style.gap).toBe('0px');
      expect(icon.style.backgroundColor).toBe('rgb(255, 0, 0)');
      act(() => onChange?.({ matches: false }));
      expect(list.style.gap).toBe('20px');
    } finally {
      if (previous) Object.defineProperty(window, 'matchMedia', previous);
      else Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  it('scrolls to the first field of a clicked section', () => {
    const input = document.createElement('input');
    input.id = 'rev';
    input.type = 'text';
    input.scrollIntoView = jest.fn();
    document.body.appendChild(input);
    const { getByText } = renderChecklist();
    fireEvent.click(getByText('Revocation'));
    expect(input.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    input.remove();
  });

  it.each([
    ['color picker', 'reg-swatch'],
    ['file upload', 'reg-add'],
    ['matrix', 'reg-0-0'],
    ['rating', 'reg-1']
  ])('scrolls to a %s by its first control', (_, id) => {
    const target = document.createElement('div');
    target.id = id;
    target.tabIndex = 0;
    target.scrollIntoView = jest.fn();
    document.body.appendChild(target);
    const { getByText } = renderChecklist();
    fireEvent.click(getByText('Registration'));
    expect(target.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(target);
    target.remove();
  });

  it('is a static preview in the builder', () => {
    const { container } = renderChecklist({ editMode: 'editable' });
    expect(container.querySelector('[role="button"]')).toBeNull();
    expect(
      container.querySelectorAll('[data-feathery-checklist-status="empty"]')
    ).toHaveLength(3);
  });

  it('shows a detail per section, with a fallback while not started', () => {
    const { getByText } = renderChecklist({
      element: {
        ...element,
        properties: {
          ...element.properties,
          checklist_entries: [
            {
              label: 'Trustee',
              fields: [{ field_key: 'reg' }],
              detail: '{{reg}}'
            },
            {
              label: 'Successor trustee',
              fields: [{ field_key: 'tax' }],
              detail: '{{tax}}',
              empty_detail: 'None yet'
            }
          ]
        }
      }
    });
    expect(getByText('Revocable')).toBeTruthy();
    expect(getByText('None yet')).toBeTruthy();
  });
});

describe('ProgressBarElement checklist navigation', () => {
  const steps = {
    intro: { key: 'intro', ...step },
    details: {
      key: 'details',
      servar_fields: [
        {
          servar: { key: 'ssn', type: 'text_field', required: true },
          position: [0]
        }
      ]
    }
  };
  const navElement = {
    id: 'checklist',
    properties: {
      checklist: true,
      checklist_entries: [
        { label: 'Registration', fields: [{ field_key: 'reg' }] },
        { label: 'Tax ID', fields: [{ field_key: 'ssn' }] },
        { label: 'Notes', fields: [{ field_key: 'notes_hidden' }] }
      ]
    },
    styles: {}
  };
  afterEach(() => initState.completedSteps.clear());

  it('opens the step holding a section whose fields are elsewhere', () => {
    initState.completedSteps.add('details');
    const runElementActions = jest.fn();
    const { getByRole } = render(
      <ProgressBarElement
        element={navElement}
        responsiveStyles={responsiveStyles}
        activeStep={steps.intro}
        steps={steps}
        visiblePositions={{ '0': [true] }}
        runElementActions={runElementActions}
      />
    );
    fireEvent.click(getByRole('button', { name: /^Tax ID/ }));
    expect(runElementActions).toHaveBeenCalledWith(
      expect.objectContaining({
        actions: [{ type: 'next', next_step_key: 'details' }]
      })
    );
  });

  it('renders sections it cannot reach as plain rows, not buttons', () => {
    const renderNav = (properties = {}) =>
      render(
        <ProgressBarElement
          element={{
            ...navElement,
            properties: { ...navElement.properties, ...properties }
          }}
          responsiveStyles={responsiveStyles}
          activeStep={steps.intro}
          steps={steps}
          visiblePositions={{ '0': [true] }}
          runElementActions={jest.fn()}
        />
      );
    // Like the stepper, a step not yet completed can't be jumped to
    const { getAllByRole, getByText, unmount } = renderNav();
    expect(getAllByRole('button')).toHaveLength(1);
    expect(getByText('Tax ID').closest('button')).toBeNull();
    expect(getByText('Notes').closest('button')).toBeNull();
    unmount();
    // ...unless navigation to all steps is on
    expect(
      renderNav({ navigate_to_all_steps: true }).getAllByRole('button')
    ).toHaveLength(2);
  });
});
