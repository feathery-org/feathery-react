import React from 'react';
import { render, screen } from '@testing-library/react';
import ThumbnailRenderer from './ThumbnailRenderer';
import { featheryWindow } from '../utils/browser';

const step = {
  id: 'step-id',
  key: 'step-key',
  next_conditions: [],
  subgrids: [
    {
      id: 'root',
      key: 'root',
      position: [],
      properties: {},
      styles: {},
      mobile_styles: {},
      width: 'fill',
      height: 'fit'
    },
    {
      id: 'text-position',
      key: 'text-position',
      position: [0],
      properties: {},
      styles: {},
      mobile_styles: {},
      width: 'fill',
      height: 'fit'
    }
  ],
  texts: [
    {
      id: 'text-id',
      key: 'text-id',
      position: [0],
      type: 'text',
      properties: {
        text: 'Thumbnail text',
        text_formatted: [{ insert: 'Thumbnail text', attributes: {} }]
      },
      styles: {},
      mobile_styles: {}
    }
  ],
  buttons: [],
  servar_fields: [],
  progress_bars: [],
  images: [],
  videos: [],
  tables: []
};

describe('ThumbnailRenderer integration', () => {
  beforeAll(() => {
    const browserWindow = featheryWindow();
    browserWindow.matchMedia =
      browserWindow.matchMedia ||
      (() =>
        ({
          matches: false,
          addEventListener: jest.fn(),
          removeEventListener: jest.fn()
        } as any));
  });

  it('renders a visual step for thumbnail capture', () => {
    render(<ThumbnailRenderer formId='form-id' step={step} />);

    expect(screen.getByText('Thumbnail text')).toBeInTheDocument();
  });

  it('renders an element in a custom style state while its conditions hold', () => {
    const statefulStep = {
      ...step,
      style_states: [
        {
          id: 'warn',
          label: 'Warning',
          conditions: [
            {
              field_type: 'servar',
              field_id: 'plan-id',
              field_key: 'plan',
              comparison: 'equal',
              values: ['free'],
              index: 0
            }
          ]
        }
      ],
      texts: [
        {
          ...step.texts[0],
          properties: {
            text: 'Thumbnail text',
            text_formatted: [
              {
                insert: 'Thumbnail text',
                attributes: { font_color: '000000FF' }
              }
            ]
          },
          styles: { cond_warn_font_color: 'FF0000FF' }
        }
      ]
    };

    const textColor = () =>
      getComputedStyle(screen.getByText('Thumbnail text')).color;

    const renderWithPlan = (plan: string) =>
      render(
        <ThumbnailRenderer
          formId='form-id'
          step={statefulStep}
          values={{ plan }}
        />
      );

    const { unmount } = renderWithPlan('paid');
    expect(textColor()).toBe('rgba(0, 0, 0, 1)');
    unmount();

    renderWithPlan('free');
    expect(textColor()).toBe('rgba(255, 0, 0, 1)');
  });
});
