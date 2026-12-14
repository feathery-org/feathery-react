import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { createButtonGroupProps, resetMockFieldValue } from './test-utils';
import { createBaseElement } from '../../shared/tests/field-test-utils';
import ButtonGroupField from '../index';
import ResponsiveStyles, { optionDetailLayoutStyles } from '../../../styles';
import { applyFieldStyles } from '../../index';
import {
  buttonGroupHasNoSourceOptions,
  getButtonGroupSourceFieldReferences,
  getInitials,
  getSourceOptions
} from '../options';
import { fieldValues } from '../../../../utils/init';
import {
  clearOptionLabels,
  getOptionLabel
} from '../../../../utils/optionLabels';

const flag = {
  icon: 'IconFlag',
  glyph: { variant: 'outline', nodes: [['path', { d: 'M12 5v14' }]] }
};

const element = (metadata: any = {}, properties: any = {}, styles: any = {}) =>
  createBaseElement(
    'bg',
    'button_group',
    {
      options: ['revocable', 'irrevocable'],
      option_labels: ['Revocable', 'Irrevocable'],
      option_tooltips: [],
      option_images: [],
      ...metadata
    },
    properties,
    styles
  );

const renderField = (el: any, props: any = {}) =>
  render(
    <ButtonGroupField
      {...createButtonGroupProps(el, {
        responsiveStyles: applyFieldStyles(
          el,
          new ResponsiveStyles(el, [], false)
        ),
        ...props
      })}
    />
  );

describe('ButtonGroupField option extensions', () => {
  beforeEach(() => {
    resetMockFieldValue();
    const mockUseSalesforceSync =
      require('../../../../hooks/useSalesforceSync').default;
    mockUseSalesforceSync.mockReturnValue({
      dynamicOptions: [],
      loadingDynamicOptions: false,
      shouldSalesforceSync: false
    });
  });

  afterEach(() => {
    delete fieldValues.people;
    delete fieldValues.people_names;
    clearOptionLabels();
  });

  it('keeps the plain label layout when no extension is used', () => {
    const { container } = renderField(element());
    expect(
      container.querySelector('[data-feathery-option-content]')
    ).toBeNull();
  });

  it('renders a description and tag under the label', () => {
    const { container, getByRole } = renderField(
      element({
        option_descriptions: ['The grantor can change it.', null],
        option_tags: [null, 'W-9 · 8']
      })
    );
    const first = getByRole('button', { name: /Revocable/ });
    expect(
      first.querySelector('[data-feathery-option-description]')?.textContent
    ).toBe('The grantor can change it.');
    const tags = container.querySelectorAll('[data-feathery-option-tag]');
    expect(tags).toHaveLength(1);
    expect(tags[0].textContent).toBe('W-9 · 8');
  });

  it('shows a radio indicator reflecting the selection', () => {
    const { container } = renderField(
      element({}, { show_option_indicator: true }),
      { fieldVal: ['irrevocable'] }
    );
    const indicators = container.querySelectorAll(
      '[data-feathery-option-indicator="radio"]'
    );
    expect(indicators).toHaveLength(2);
    expect(indicators[0]).not.toHaveAttribute('data-selected');
    expect(indicators[1]).toHaveAttribute('data-selected', 'true');
  });

  it('uses a checkbox indicator for multi-select groups', () => {
    const { container } = renderField(
      element({ multiple: true }, { show_option_indicator: true }),
      { fieldVal: ['revocable'] }
    );
    expect(
      container.querySelectorAll('[data-feathery-option-indicator="checkbox"]')
    ).toHaveLength(2);
    expect(container.querySelector('[data-selected] svg')).toBeTruthy();
  });

  it('shows initials avatars', () => {
    const { container } = renderField(
      element(
        { options: ['tim', 'john'], option_labels: ['Tim Barr', 'John Bond'] },
        { show_option_avatars: true }
      )
    );
    const avatars = Array.from(
      container.querySelectorAll('[data-feathery-option-avatar]')
    ).map((node) => node.textContent);
    expect(avatars).toEqual(['TB', 'JB']);
  });

  it('hides the avatar when a label has no initials', () => {
    const { container } = renderField(
      element(
        { options: ['a', 'b'], option_labels: ['🙂', 'Tim Barr'] },
        { show_option_avatars: true }
      )
    );
    const avatars = Array.from(
      container.querySelectorAll('[data-feathery-option-avatar]')
    ).map((node) => node.textContent);
    expect(avatars).toEqual(['TB']);
  });

  it('lets a disabled but selected option be removed from a multi-select', () => {
    const onClick = jest.fn();
    const { getByRole } = renderField(
      element({ multiple: true, option_disabled: [true, true] }),
      { onClick, fieldVal: ['revocable'] }
    );
    const selected = getByRole('button', { name: 'Revocable' });
    expect(selected).not.toHaveAttribute('aria-disabled');
    expect(selected).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(selected, { key: 'Enter' });
    expect(onClick).toHaveBeenCalledWith('revocable');

    // An unselected disabled option still can't be picked
    const unselected = getByRole('button', { name: 'Irrevocable' });
    expect(unselected).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(unselected);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps a selected disabled option locked in a single select', () => {
    const onClick = jest.fn();
    const { getByRole } = renderField(element({ option_disabled: [true] }), {
      onClick,
      fieldVal: ['revocable']
    });
    const selected = getByRole('button', { name: 'Revocable' });
    expect(selected).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(selected);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('does not select or focus a disabled option', () => {
    const onClick = jest.fn();
    const { getByRole } = renderField(
      element({ option_disabled: [true, false] }),
      { onClick }
    );
    const disabled = getByRole('button', { name: 'Revocable' });
    expect(disabled).toHaveAttribute('aria-disabled', 'true');
    expect(disabled).toHaveAttribute('tabindex', '-1');
    fireEvent.click(disabled);
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.click(getByRole('button', { name: 'Irrevocable' }));
    expect(onClick).toHaveBeenCalledWith('irrevocable');
  });

  it('ignores Enter and Space on a disabled option', () => {
    const onClick = jest.fn();
    const { getByRole } = renderField(
      element({ option_disabled: [true, false] }),
      { onClick }
    );
    const disabled = getByRole('button', { name: 'Revocable' });
    fireEvent.keyDown(disabled, { key: 'Enter' });
    fireEvent.keyDown(disabled, { key: ' ' });
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.keyDown(getByRole('button', { name: 'Irrevocable' }), {
      key: 'Enter'
    });
    expect(onClick).toHaveBeenCalledWith('irrevocable');
  });

  it('lays the title out as a block so it follows text_align', () => {
    const { getByText } = renderField(
      element({ option_descriptions: ['The grantor can change it.', null] })
    );
    // eslint-disable-next-line no-restricted-globals -- jsdom test
    expect(window.getComputedStyle(getByText('Revocable')).display).toBe(
      'block'
    );
  });

  it('takes its options from the source field', () => {
    fieldValues.people = ['p1', 'p2', '', 'p1'];
    fieldValues.people_names = ['Tim Barr', 'John Bond', '', 'Dup'];
    const { getByRole, queryAllByRole } = renderField(
      element(
        {},
        {
          options_source_field_key: 'people',
          options_source_label_field_key: 'people_names'
        }
      )
    );
    expect(queryAllByRole('button')).toHaveLength(2);
    expect(getByRole('button', { name: 'Tim Barr' })).toBeInTheDocument();
    expect(getByRole('button', { name: 'John Bond' })).toBeInTheDocument();
  });

  describe('a selection the source field no longer offers', () => {
    const sourced = () => element({}, { options_source_field_key: 'people' });

    it('is dropped, keeping the options still offered', () => {
      fieldValues.people = ['p1', 'p3'];
      const onSourceOptionsChange = jest.fn();
      renderField(sourced(), {
        fieldVal: ['p1', 'p2'],
        onSourceOptionsChange
      });
      expect(onSourceOptionsChange).toHaveBeenCalledWith(['p1']);
    });

    it('is cleared when the source field is emptied', () => {
      fieldValues.people = [];
      const onSourceOptionsChange = jest.fn();
      renderField(sourced(), { fieldVal: ['p2'], onSourceOptionsChange });
      expect(onSourceOptionsChange).toHaveBeenCalledWith([]);
    });

    it('is left alone while every selection is still offered', () => {
      fieldValues.people = ['p1', 'p2'];
      const onSourceOptionsChange = jest.fn();
      renderField(sourced(), { fieldVal: ['p2'], onSourceOptionsChange });
      expect(onSourceOptionsChange).not.toHaveBeenCalled();
    });

    it('is kept before the source field has a value, and in the builder', () => {
      const onSourceOptionsChange = jest.fn();
      renderField(sourced(), { fieldVal: ['p2'], onSourceOptionsChange });
      fieldValues.people = [];
      renderField(sourced(), {
        fieldVal: ['p2'],
        onSourceOptionsChange,
        editMode: 'editable'
      });
      expect(onSourceOptionsChange).not.toHaveBeenCalled();
    });

    it('is left alone when the options are not from a field', () => {
      const onSourceOptionsChange = jest.fn();
      renderField(element(), { fieldVal: ['gone'], onSourceOptionsChange });
      expect(onSourceOptionsChange).not.toHaveBeenCalled();
    });
  });

  it('shows the static options in the builder canvas', () => {
    fieldValues.people = ['p1', 'p2', 'p3'];
    const { queryAllByRole, container } = renderField(
      element({}, { options_source_field_key: 'people' }),
      { editMode: 'editable' }
    );
    expect(queryAllByRole('button').map((b) => b.textContent)).toEqual([
      'Revocable',
      'Irrevocable'
    ]);
    // ...with a note that the live form reads them from the field
    expect(
      container.querySelector('[data-feathery-option-source-note]')?.textContent
    ).toBe('Options from people');
  });

  it('notes a source field the builder has only by id', () => {
    const { container } = renderField(
      element(
        {},
        { options_source_field: 'abc', options_source_field_type: 'hidden' }
      ),
      { editMode: 'editable' }
    );
    expect(
      container.querySelector('[data-feathery-option-source-note]')?.textContent
    ).toBe('Options from a field');
  });

  it('adds no source note on the live form or without a source', () => {
    fieldValues.people = ['p1'];
    const live = renderField(
      element({}, { options_source_field_key: 'people' })
    );
    expect(
      live.container.querySelector('[data-feathery-option-source-note]')
    ).toBeNull();
    const plain = renderField(element(), { editMode: 'editable' });
    expect(
      plain.container.querySelector('[data-feathery-option-source-note]')
    ).toBeNull();
  });

  it('does not give sourced options the static images or icons', () => {
    fieldValues.people = ['p1', 'p2'];
    const { container } = renderField(
      element(
        {
          option_images: ['https://example.com/a.png', ''],
          option_icons: [null, flag]
        },
        { options_source_field_key: 'people' }
      )
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-feathery-option-icon]')).toBeNull();
  });

  it('still shows static images and icons for static options', () => {
    const { container } = renderField(
      element({
        option_images: ['https://example.com/a.png', ''],
        option_icons: [null, flag]
      })
    );
    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      'https://example.com/a.png'
    );
    expect(
      container.querySelector('[data-feathery-option-icon="IconFlag"]')
    ).toBeTruthy();
  });

  it('shows an empty state when the source field has no values', () => {
    fieldValues.people = [];
    const el = element({}, { options_source_field_key: 'people' });
    const { container, queryAllByRole } = renderField(el);
    expect(queryAllByRole('button')).toHaveLength(0);
    expect(
      container.querySelector('[data-feathery-option-empty]')?.textContent
    ).toBe('No options');
    expect(buttonGroupHasNoSourceOptions(el)).toBe(true);
  });

  it("uses the form's translation for the empty state", () => {
    fieldValues.people = [];
    const { container } = renderField(
      element(
        {},
        {
          options_source_field_key: 'people',
          translate: { no_options: '選択肢がありません' }
        }
      )
    );
    expect(
      container.querySelector('[data-feathery-option-empty]')?.textContent
    ).toBe('選択肢がありません');
  });

  it('prefers the custom empty-state text over the translation', () => {
    fieldValues.people = [];
    const { container } = renderField(
      element(
        {},
        {
          options_source_field_key: 'people',
          no_options_text: 'Add a person first',
          translate: { no_options: '選択肢がありません' }
        }
      )
    );
    expect(
      container.querySelector('[data-feathery-option-empty]')?.textContent
    ).toBe('Add a person first');
  });

  it('registers sourced labels for text variables', () => {
    fieldValues.people = ['p1', 'p2'];
    fieldValues.people_names = ['Tim Barr', 'John Bond'];
    const el = element(
      {},
      {
        options_source_field_key: 'people',
        options_source_label_field_key: 'people_names'
      }
    );
    renderField(el);
    expect(getOptionLabel(el.servar.key, 'p1')).toBe('Tim Barr');
    expect(getOptionLabel(el.servar.key, ['p1', 'p2'])).toBe(
      'Tim Barr,John Bond'
    );
  });

  it('applies description, tag, indicator and selected shadow styles', () => {
    const el = element(
      {},
      {},
      {
        description_font_size: 13,
        description_font_color: '6b7280',
        tag_background_color: 'eef2ff',
        tag_font_color: '3730a3',
        indicator_color: 'd1d5db',
        selected_indicator_color: '2563eb',
        selected_shadow_spread_radius: 3,
        selected_shadow_color: '2563eb33'
      }
    );
    const styles = applyFieldStyles(el, new ResponsiveStyles(el, [], false));
    expect(styles.getTarget('description')).toMatchObject({
      fontSize: '13px',
      color: '#6b7280',
      opacity: 1
    });
    expect(styles.getTarget('tag')).toMatchObject({
      backgroundColor: '#eef2ff',
      color: '#3730a3'
    });
    expect(styles.getTarget('indicator').color).toBe('#d1d5db');
    expect(styles.getTarget('indicatorSelected').color).toBe('#2563eb');
    expect(styles.getTarget('active').boxShadow).toBe(
      '0px 0px 0px 3px #2563eb33'
    );
  });

  it('keeps the selected indicator color under a mobile unselected override', () => {
    const el: any = element(
      {},
      {},
      { indicator_color: 'd1d5db', selected_indicator_color: '2563eb' }
    );
    el.mobile_styles = { indicator_color: '9ca3af' };
    const styles = applyFieldStyles(el, new ResponsiveStyles(el, [], true));
    const selected = styles.getTarget('indicatorSelected');
    expect(selected.color).toBe('#2563eb');
    expect(selected['@media (max-width: 478px)']).toEqual({
      color: '#2563eb'
    });
    expect(styles.getTarget('indicator')['@media (max-width: 478px)']).toEqual({
      color: '#9ca3af'
    });
  });

  it('falls back to the unselected indicator color when selected', () => {
    const el = element({}, {}, { indicator_color: 'd1d5db' });
    const styles = applyFieldStyles(el, new ResponsiveStyles(el, [], false));
    expect(styles.getTarget('indicatorSelected').color).toBe('#d1d5db');
  });

  it("passes 'transparent' and '#'-prefixed colors through", () => {
    const el = element(
      {},
      {},
      {
        description_font_color: 'transparent',
        selected_shadow_color: '#2563eb33'
      }
    );
    const styles = applyFieldStyles(el, new ResponsiveStyles(el, [], false));
    expect(styles.getTarget('description').color).toBe('transparent');
    expect(styles.getTarget('active').boxShadow).toBe('0px 0px 0px #2563eb33');
  });

  it('applies no selected shadow without a color', () => {
    const el = element({}, {}, { selected_shadow_spread_radius: 3 });
    const styles = applyFieldStyles(el, new ResponsiveStyles(el, [], false));
    expect(styles.getTarget('active').boxShadow).toBeUndefined();
  });
});

describe('button group option helpers', () => {
  afterEach(() => {
    delete fieldValues.people;
    delete fieldValues.people_names;
  });

  it('builds initials', () => {
    expect(getInitials('Tim Barr')).toBe('TB');
    expect(getInitials('Barr Family Trust')).toBe('BT');
    expect(getInitials('cher')).toBe('C');
    expect(getInitials('  ')).toBe('');
    expect(getInitials('Élodie Ñúñez')).toBe('ÉÑ');
  });

  it('builds initials in any script and skips name suffixes', () => {
    expect(getInitials('John Smith Jr.')).toBe('JS');
    expect(getInitials('Martin Luther King III')).toBe('MK');
    expect(getInitials('山田 太郎')).toBe('山太');
    expect(getInitials('محمد علي')).toBe('مع');
    expect(getInitials('דוד כהן')).toBe('דכ');
    expect(getInitials('🙂')).toBe('');
  });

  it('returns null without a source field', () => {
    expect(getSourceOptions({})).toBeNull();
  });

  it('skips source entries that are objects', () => {
    fieldValues.people = ['p1', { id: 'p2' } as any, 'p3'];
    fieldValues.people_names = ['Tim', 'John', { name: 'Ann' } as any];
    const options = getSourceOptions({
      options_source_field_key: 'people',
      options_source_label_field_key: 'people_names'
    })!;
    expect(options.map(({ value, label }) => [value, label])).toEqual([
      ['p1', 'Tim'],
      ['p3', 'p3']
    ]);
    expect(JSON.stringify(options)).not.toContain('[object Object]');
  });

  it('labels nested rows from the matching nested label row', () => {
    fieldValues.people = [['p1', 'p2'], ['p3']] as any;
    fieldValues.people_names = [['Tim', 'Ann'], ['Bo']] as any;
    const props = {
      options_source_field_key: 'people',
      options_source_label_field_key: 'people_names'
    };
    const pairs = () =>
      getSourceOptions(props)!.map(({ value, label }) => [value, label]);
    expect(pairs()).toEqual([
      ['p1', 'Tim'],
      ['p2', 'Ann'],
      ['p3', 'Bo']
    ]);
    // A flat label can't name each value in a nested row
    fieldValues.people_names = ['Row one', 'Row two'];
    expect(pairs()).toEqual([
      ['p1', 'p1'],
      ['p2', 'p2'],
      ['p3', 'p3']
    ]);
  });

  it('collects the source fields of button groups on a step', () => {
    const step = {
      servar_fields: [
        element(
          {},
          {
            options_source_field_key: 'people',
            options_source_label_field_key: 'people_names'
          }
        ),
        element({}, { options_source_field_key: '' }),
        {
          servar: { type: 'text_field' },
          properties: { options_source_field_key: 'other' }
        }
      ]
    };
    expect([...getButtonGroupSourceFieldReferences(step)].sort()).toEqual([
      'people',
      'people_names'
    ]);
    expect(getButtonGroupSourceFieldReferences({}).size).toBe(0);
  });

  it('is not optionless while Salesforce or per-row options apply', () => {
    fieldValues.people = [];
    const sourced = (metadata: any) =>
      element(metadata, { options_source_field_key: 'people' });
    expect(buttonGroupHasNoSourceOptions(sourced({}))).toBe(true);
    expect(
      buttonGroupHasNoSourceOptions(
        sourced({ salesforce_sync: { object_name: 'Contact' } })
      )
    ).toBe(false);
    const perRow = sourced({ repeat_options: [undefined, ['a', 'b']] });
    expect(buttonGroupHasNoSourceOptions(perRow, 1)).toBe(false);
    expect(buttonGroupHasNoSourceOptions(perRow, 0)).toBe(true);
    expect(buttonGroupHasNoSourceOptions(perRow)).toBe(true);
  });

  it('flags a source field with no values', () => {
    const el: any = element({}, { options_source_field_key: 'people' });
    fieldValues.people = ['p1'];
    expect(buttonGroupHasNoSourceOptions(el)).toBe(false);
    fieldValues.people = '';
    expect(buttonGroupHasNoSourceOptions(el)).toBe(true);
    expect(buttonGroupHasNoSourceOptions(element())).toBe(false);
  });
});

describe('optionDetailLayoutStyles', () => {
  const indicator = optionDetailLayoutStyles('10px', 'center');
  const cardIndicator = optionDetailLayoutStyles('10px', 'top');

  it('spaces towards the icon and text along the flex direction', () => {
    expect(indicator(undefined)).toMatchObject({
      marginInlineEnd: '10px',
      marginBottom: 0,
      alignSelf: 'center'
    });
    expect(indicator('row-reverse')).toMatchObject({
      marginInlineStart: '10px',
      marginInlineEnd: 0
    });
    expect(indicator('column')).toMatchObject({
      marginBottom: '10px',
      marginInlineEnd: 0,
      alignSelf: 'auto'
    });
    expect(indicator('column-reverse')).toMatchObject({
      marginTop: '10px',
      marginBottom: 0
    });
  });

  it('lines a card indicator up with the first text line only in a row', () => {
    expect(cardIndicator('row')).toMatchObject({
      alignSelf: 'flex-start',
      marginTop: '0.15em'
    });
    expect(cardIndicator('column')).toMatchObject({
      alignSelf: 'auto',
      marginTop: 0
    });
  });

  it('leaves the avatar alignment alone', () => {
    expect(optionDetailLayoutStyles('8px')('column')).not.toHaveProperty(
      'alignSelf'
    );
  });
});
