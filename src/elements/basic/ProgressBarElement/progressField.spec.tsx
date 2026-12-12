import { render } from '@testing-library/react';
import ProgressBarElement, { getFieldProgress, getProgressText } from '.';
import { fieldValues } from '../../../utils/init';

const responsiveStyles = {
  addTargets: jest.fn(),
  applyFontStyles: jest.fn(),
  apply: jest.fn(),
  applyCorners: jest.fn(),
  getTarget: jest.fn().mockReturnValue({}),
  getMobileBreakpoint: () => 478
};

describe('progress bar field value and text', () => {
  afterEach(() => {
    delete fieldValues.card_progress;
  });

  it('reads the percentage from the bound field, per repeat row', () => {
    fieldValues.card_progress = [33, '66.6', 'n/a', 150];
    const el = (repeat?: number) => ({
      properties: { progress_field_key: 'card_progress' },
      styles: {},
      repeat
    });
    expect(getFieldProgress(el(0))).toBe(33);
    expect(getFieldProgress(el(1))).toBe(67);
    // A bound field that isn't a number reads as 0
    expect(getFieldProgress(el(2))).toBe(0);
    expect(getFieldProgress(el(3))).toBe(100);
    expect(getFieldProgress({ properties: {}, styles: {} })).toBeUndefined();
  });

  it('prefers the bound field over setProgress', () => {
    fieldValues.card_progress = 25;
    const { container } = render(
      <ProgressBarElement
        element={{
          properties: { progress_field_key: 'card_progress' },
          styles: { percent_text_layout: 'top' }
        }}
        responsiveStyles={responsiveStyles}
        progress={90}
      />
    );
    expect(container.textContent).toContain('25% completed');
  });

  it('shows 0, not the step depth, while the bound field is empty', () => {
    fieldValues.card_progress = '';
    const { container } = render(
      <ProgressBarElement
        element={{
          properties: { progress_field_key: 'card_progress' },
          styles: { percent_text_layout: 'top' }
        }}
        responsiveStyles={responsiveStyles}
        curDepth={2}
        maxDepth={3}
      />
    );
    expect(container.textContent).toContain('0% completed');
  });

  it('formats a custom text and title', () => {
    const element = {
      properties: {
        progress_title: 'Application progress',
        progress_text: '{percent}%'
      },
      styles: { percent_text_layout: 'top' }
    };
    expect(getProgressText(element, 50)).toBe('50%');
    const { container } = render(
      <ProgressBarElement
        element={element}
        responsiveStyles={responsiveStyles}
        progress={50}
      />
    );
    const row = container.querySelector('[data-feathery-progress-title]');
    expect(row?.textContent).toBe('Application progress50%');
  });

  it("uses the form's translation of the default text", () => {
    const translate = { progress_text: '{percent} % terminé' };
    expect(getProgressText({ properties: { translate }, styles: {} }, 40)).toBe(
      '40 % terminé'
    );
    // A custom template still wins
    expect(
      getProgressText(
        { properties: { translate, progress_text: '{percent}/100' } },
        40
      )
    ).toBe('40/100');
  });
});
