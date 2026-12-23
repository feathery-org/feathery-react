import React from 'react';
import { render } from '@testing-library/react';
import {
  createTextFieldElement,
  createTextFieldProps,
  resetMockFieldValue
} from './test-utils';
import ResponsiveStyles from '../../../styles';
import Fields, { applyFieldStyles, preloadStepFields } from '../../index';
import {
  FieldHelperText,
  showsOptionalLabel
} from '../../../components/FieldDecorations';
import { fieldValues } from '../../../../utils/init';
import {
  clearOptionLabels,
  registerOptionLabels
} from '../../../../utils/optionLabels';

const TextField = (Fields as any).TextField;

const lock = {
  icon: 'IconLock',
  glyph: { variant: 'outline', nodes: [['path', { d: 'M12 5v14' }]] }
};

const textElement = (
  properties: any = {},
  styles: any = {},
  servar: any = {}
) => {
  const element: any = createTextFieldElement('text_field', {}, styles);
  // Text fields read the theme background when building their dropdown styles
  element.styles.background_color ??= 'ffffffff';
  Object.assign(element.properties, properties);
  Object.assign(element.servar, { name: 'Full name', ...servar });
  return element;
};

// Renders through the real field wrapper (label, helper text, decorations),
// as the form does
const fieldProps = (element: any, props: any = {}, handleMobile = false) => {
  // The wrapper builds the label from servar.name
  const { fieldLabel, ...rest } = createTextFieldProps(element, {
    responsiveStyles: new ResponsiveStyles(element, [], handleMobile),
    ...props
  });
  return rest;
};

const renderField = (element: any, props: any = {}, handleMobile = false) =>
  render(<TextField {...fieldProps(element, props, handleMobile)} />);

// Every declaration emotion applies to a node, media queries included
const appliedCss = (node: Element) => {
  const collect = (rules: CSSRuleList): string[] =>
    Array.from(rules).flatMap((rule: any) => {
      if (rule.cssRules)
        return collect(rule.cssRules).map(
          (text) => `${rule.conditionText ?? rule.media?.mediaText}{${text}}`
        );
      try {
        return rule.selectorText && node.matches(rule.selectorText)
          ? [rule.style.cssText]
          : [];
      } catch {
        return [];
      }
    });
  return Array.from(document.styleSheets)
    .flatMap((sheet) => collect(sheet.cssRules))
    .join('\n');
};

describe('field decorations', () => {
  // Fields load their component on first render; load it up front
  beforeAll(() =>
    preloadStepFields(
      { servar_fields: [{ servar: { type: 'text_field' }, position: [0] }] },
      { '0': [true] }
    )
  );
  beforeEach(() => resetMockFieldValue());
  afterEach(() => {
    delete fieldValues.plan;
    clearOptionLabels();
  });

  it('places helper text under the field in a full-height column', () => {
    const element = textElement({ helper_text: 'Encrypted once saved.' });
    const { container } = renderField(element);
    const helper = container.querySelector('[data-feathery-helper-text]')!;
    expect(helper.textContent).toBe('Encrypted once saved.');
    const wrapper = helper.parentElement!;
    expect(wrapper).toBe(container.firstElementChild);
    expect(wrapper.firstElementChild?.querySelector('input')).toBeTruthy();
    expect(getComputedStyle(wrapper).height).toBe('100%');
  });

  it('lets a field that fills its cell share the height with helper text', () => {
    const fill = renderField(
      textElement({ helper_text: 'Help' }, { height: 100, height_unit: '%' })
    );
    const fillField = fill.container.firstElementChild!.firstElementChild!;
    expect(appliedCss(fillField)).toMatch(/flex: 1 1 auto/);
    expect(appliedCss(fillField)).toMatch(/min-height: 0/);

    const fixed = renderField(
      textElement({ helper_text: 'Help' }, { height: 40, height_unit: 'px' })
    );
    const fixedField = fixed.container.firstElementChild!.firstElementChild!;
    expect(appliedCss(fixedField)).toMatch(/height: auto/);
  });

  it('describes the field with its helper text, with a unique id per row', () => {
    const element = textElement({ helper_text: 'Encrypted once saved.' });
    const first = renderField(element);
    const second = renderField(element);
    const describedBy = (view: any) =>
      view.container.querySelector('input')?.getAttribute('aria-describedby');
    const helperId = (view: any) =>
      view.container.querySelector('[data-feathery-helper-text]')?.id;
    expect(helperId(first)).toBeTruthy();
    expect(describedBy(first)).toBe(helperId(first));
    expect(helperId(second)).not.toBe(helperId(first));
  });

  it('keeps an inline error in aria-describedby beside the helper text', () => {
    const { container } = renderField(textElement({ helper_text: 'Help' }), {
      errorAttributes: { 'aria-describedby': 'error-1' }
    });
    const helperId = container.querySelector('[data-feathery-helper-text]')!.id;
    expect(
      container.querySelector('input')?.getAttribute('aria-describedby')
    ).toBe(`error-1 ${helperId}`);
  });

  it('hides helper text whose variables are empty, without describing the field', () => {
    fieldValues.plan = '';
    const { container } = renderField(textElement({ helper_text: '{{plan}}' }));
    const helper = container.querySelector('[data-feathery-helper-text]')!;
    expect(helper).toHaveAttribute('hidden');
    expect(container.querySelector('input')).not.toHaveAttribute(
      'aria-describedby'
    );
  });

  it('shows the helper text template in the builder', () => {
    fieldValues.plan = 'pro';
    const { container } = renderField(
      textElement({ helper_text: 'Billed on {{plan}}' }),
      { editMode: 'editable' }
    );
    expect(
      container.querySelector('[data-feathery-helper-text]')?.textContent
    ).toBe('Billed on {{plan}}');
  });

  it('renders the field alone without helper text', () => {
    const { container } = renderField(textElement());
    expect(container.querySelector('[data-feathery-helper-text]')).toBeNull();
    expect(container.firstElementChild?.querySelector('input')).toBeTruthy();
  });

  it('interpolates field values as option labels', () => {
    fieldValues.plan = 'pro';
    registerOptionLabels({
      key: 'plan',
      type: 'dropdown',
      metadata: { options: ['pro'], option_labels: ['Pro plan'] }
    });
    const { container } = renderField(
      textElement({ helper_text: 'Billed on {{plan}}' })
    );
    expect(
      container.querySelector('[data-feathery-helper-text]')?.textContent
    ).toBe('Billed on Pro plan');
  });

  it('applies helper text style overrides', () => {
    const element = textElement(
      { helper_text: 'Help' },
      { helper_text_font_size: 12, helper_text_color: '6b7280' }
    );
    const styles = applyFieldStyles(
      element,
      new ResponsiveStyles(element, [], false)
    );
    const { container } = render(
      <FieldHelperText text='Help' responsiveStyles={styles} />
    );
    expect(container.textContent).toBe('Help');
    expect(styles.getTarget('helperText')).toMatchObject({
      fontSize: '12px',
      color: '#6b7280',
      opacity: 1
    });
  });

  it('pads the input and placeholder past a leading icon', () => {
    const { container } = renderField(
      textElement({ input_icon: lock }, { font_color: '112233' })
    );
    expect(
      container.querySelector('[data-feathery-input-icon="IconLock"] svg')
    ).toBeTruthy();
    expect(appliedCss(container.querySelector('input')!)).toMatch(
      /padding-inline-start: 36px !important/
    );
    expect(
      appliedCss(container.querySelector('[data-feathery-input-icon]')!)
    ).toMatch(/inset-inline-start: 12px/);
    // Colored like the field's text, as the tooltip icon is
    expect(
      appliedCss(container.querySelector('[data-feathery-input-icon]')!)
    ).toMatch(/color: #112233/);
  });

  it('moves the icon with a mobile-only inner padding', () => {
    const element = textElement({ input_icon: lock });
    element.mobile_styles = { inner_padding_left: 20 };
    const { container } = renderField(element, {}, true);
    const css = appliedCss(container.querySelector('input')!);
    expect(css).toMatch(/padding-inline-start: 36px !important/);
    expect(css).toMatch(
      /max-width: \d+px\)\{.*padding-inline-start: 44px !important/
    );
    expect(
      appliedCss(container.querySelector('[data-feathery-input-icon]')!)
    ).toMatch(/max-width: \d+px\)\{.*inset-inline-start: 20px/);
  });

  it('adds no icon or padding without one', () => {
    const { container } = renderField(textElement());
    expect(container.querySelector('[data-feathery-input-icon]')).toBeNull();
    expect(appliedCss(container.querySelector('input')!)).not.toMatch(
      /padding-inline-start: 36px/
    );
  });

  it('marks only fields that are not required as optional', () => {
    const element = textElement();
    expect(showsOptionalLabel(element, false)).toBe(false);
    element.styles.show_optional_label = true;
    expect(showsOptionalLabel(element, false)).toBe(true);
    expect(showsOptionalLabel(element, true)).toBe(false);
  });

  it('shows the optional hint dimmed', () => {
    const { container } = renderField(
      textElement({}, { show_optional_label: true })
    );
    const hint = container.querySelector('[data-feathery-optional-label]')!;
    expect(hint.textContent).toBe('Optional');
    const style = getComputedStyle(hint);
    expect(style.opacity).toBe('0.6');
  });

  it("falls back to the form's translation of the optional hint", () => {
    const { container } = renderField(
      textElement(
        { translate: { optional_label: '任意' } },
        { show_optional_label: true }
      )
    );
    expect(
      container.querySelector('[data-feathery-optional-label]')?.textContent
    ).toBe('任意');
  });

  it('never shows a required field as optional, even on a trailing repeat row', () => {
    const { container } = renderField(
      textElement(
        {},
        { show_optional_label: true, mark_required_asterisk: true },
        { required: true }
      ),
      // isFieldActuallyRequired turns this off on a repeat trigger's last row
      { required: false }
    );
    expect(container.querySelector('label')?.textContent).toBe('Full name*');
    expect(
      container.querySelector('[data-feathery-optional-label]')
    ).toBeNull();
  });

  it('keeps the optional hint whole beside a long label', () => {
    const { container } = renderField(
      textElement({}, { show_optional_label: true })
    );
    const css = appliedCss(
      container.querySelector('[data-feathery-optional-label]')!
    );
    expect(css).toMatch(/flex-shrink: 0/);
    expect(css).toMatch(/white-space: nowrap/);
  });

  it('aligns the optional hint with the label, which reads desktop styles', () => {
    const element = textElement(
      {},
      { show_optional_label: true, label_text_align: 'left' }
    );
    element.mobile_styles = { label_text_align: 'center' };
    const { container } = renderField(element, {}, true);
    const css = appliedCss(
      container.querySelector('[data-feathery-optional-label]')!
    );
    expect(css).toMatch(/margin-inline-start: auto/);
    expect(css).not.toMatch(/max-width: \d+px\)\{.*margin-inline-start/);
  });

  it('keeps a centred label centred with the optional hint', () => {
    const { container } = renderField(
      textElement({}, { show_optional_label: true, label_text_align: 'center' })
    );
    expect(container.querySelector('label')?.style.justifyContent).toBe(
      'center'
    );
    const hint = container.querySelector('[data-feathery-optional-label]')!;
    expect(appliedCss(hint)).toMatch(/margin-inline-start: 0/);
  });
});
