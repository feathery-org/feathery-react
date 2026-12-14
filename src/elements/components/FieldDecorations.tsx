import React from 'react';
import { replaceTextVariables } from './TextNodes';
import { hasIconGlyph, IconGlyph } from './icons/iconGlyph';
import { cssColor, INNER_PADDING_LEFT } from '../styles';
import { LABEL_TEXT_ALIGN_DEFAULT } from '../utils/labelStyleResolver';

// Default inline start padding of an input box (see RESET_INPUT_PADDING_X)
const DEFAULT_INPUT_PADDING = 12;
const ICON_SIZE = 16;
const ICON_GAP = 8;
// Shown when neither the element nor the form's translations name the hint
const DEFAULT_OPTIONAL_TEXT = 'Optional';

const labelJustify: Record<string, string> = {
  left: 'flex-start',
  start: 'flex-start',
  justify: 'flex-start',
  center: 'center',
  right: 'flex-end',
  end: 'flex-end'
};

// Where the icon starts: the input box's own start padding
const iconStart = (padding: unknown) =>
  typeof padding === 'number' && padding >= 0 ? padding : DEFAULT_INPUT_PADDING;

export function hasLeadingIcon(element: any): boolean {
  return hasIconGlyph(element.properties?.input_icon?.glyph);
}

/**
 * Styles for helper text, the "Optional" label hint and the leading input
 * icon. The icon's position and the text start it pushes the input and
 * placeholder to are targets too, so a mobile inner_padding_left applies.
 */
export function applyFieldDecorationStyles(styles: any) {
  styles.addTargets(
    'helperText',
    'optionalLabel',
    'optionalLabelAlign',
    'optionalLabelRow',
    'inputIcon',
    'inputIconText',
    'inputIconPlaceholder',
    'decoratedField'
  );
  styles.apply('helperText', 'helper_text_font_size', (a: any) =>
    a ? { fontSize: `${a}px` } : {}
  );
  styles.apply('helperText', 'helper_text_color', (a: any) =>
    // An explicit color replaces the default dimmed text
    a ? { color: cssColor(a), opacity: 1 } : {}
  );
  styles.apply('optionalLabel', 'optional_label_color', (a: any) =>
    a ? { color: cssColor(a), opacity: 1 } : {}
  );
  // With a centred or end-aligned label the hint follows the label text
  // rather than being pushed to the end of the row. The label row and the
  // hint both read these desktop-only, as the label's own inline styles do,
  // so a mobile label_text_align can't move one without the other.
  styles.apply('optionalLabelRow', 'label_text_align', (a: any) => ({
    justifyContent: labelJustify[a ?? LABEL_TEXT_ALIGN_DEFAULT] ?? 'flex-start'
  }));
  styles.apply('optionalLabelAlign', 'label_text_align', (a: any) => ({
    marginInlineStart:
      labelJustify[a ?? LABEL_TEXT_ALIGN_DEFAULT] === 'flex-start' ? 'auto' : 0
  }));
  styles.apply('inputIcon', 'input_icon_color', (a: any) =>
    a ? { color: cssColor(a), opacity: 1 } : {}
  );
  if (hasLeadingIcon(styles.element)) {
    const textStart = (padding: unknown) =>
      `${iconStart(padding) + ICON_SIZE + ICON_GAP}px !important`;
    styles.apply('inputIcon', INNER_PADDING_LEFT, (a: any) => ({
      insetInlineStart: `${iconStart(a)}px`
    }));
    styles.apply('inputIconText', INNER_PADDING_LEFT, (a: any) => ({
      paddingInlineStart: textStart(a)
    }));
    styles.apply('inputIconPlaceholder', INNER_PADDING_LEFT, (a: any) => ({
      insetInlineStart: textStart(a)
    }));
  }
  // Under helper text, a field set to fill its cell takes the height the text
  // leaves (as applyInputBoxLabelFlow fills with '1 1 auto'); any other field
  // keeps its own height
  styles.apply('decoratedField', 'height_unit', (unit: any) =>
    unit === '%'
      ? { flex: '1 1 auto', minHeight: 0 }
      : { flex: '0 0 auto', height: 'auto' }
  );
}

/** An icon at the start of an input box, e.g. a lock on an SSN field */
export function InputLeadingIcon({
  element,
  responsiveStyles,
  zIndex
}: {
  element: any;
  responsiveStyles: any;
  zIndex?: number;
}) {
  const icon = element.properties?.input_icon;
  if (!hasIconGlyph(icon?.glyph)) return null;
  return (
    <span
      aria-hidden='true'
      data-feathery-input-icon={icon.icon}
      css={{
        position: 'absolute',
        insetInlineStart: `${DEFAULT_INPUT_PADDING}px`,
        top: '50%',
        transform: 'translateY(-50%)',
        width: `${ICON_SIZE}px`,
        height: `${ICON_SIZE}px`,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: 'none',
        opacity: 0.6,
        ...(zIndex !== undefined ? { zIndex } : {}),
        ...responsiveStyles.getTarget('inputIcon')
      }}
    >
      <IconGlyph glyph={icon.glyph} size={`${ICON_SIZE}px`} />
    </span>
  );
}

/**
 * A field's helper text with {{field}} variables filled in. The builder canvas
 * shows the template, as text elements do.
 */
export function resolveHelperText(element: any, editMode?: unknown): string {
  const template = element.properties?.helper_text ?? '';
  return editMode
    ? template
    : replaceTextVariables(template, element.repeat, true);
}

/**
 * Help text shown under a field, e.g. "Encrypted and masked once saved." Kept
 * in the DOM (hidden) while its variables resolve to nothing, so the field
 * beside it isn't remounted as the text comes and goes.
 */
export function FieldHelperText({
  text,
  id,
  responsiveStyles
}: {
  text: string;
  // Referenced by the field's aria-describedby
  id?: string;
  responsiveStyles: any;
}) {
  return (
    <div
      data-feathery-helper-text=''
      id={text ? id : undefined}
      hidden={!text}
      css={{
        marginTop: '6px',
        fontSize: '0.85em',
        // Don't inherit a bold field font (e.g. a checkbox label's weight)
        fontWeight: 'normal',
        lineHeight: 1.4,
        opacity: 0.7,
        whiteSpace: 'pre-wrap',
        flexShrink: 0,
        ...responsiveStyles.getTarget('helperText')
      }}
    >
      {text}
    </div>
  );
}

/** Whether to mark the field "Optional" next to its label */
export function showsOptionalLabel(element: any, required: boolean): boolean {
  return !!element.properties?.show_optional_label && !required;
}

export function OptionalLabel({
  element,
  responsiveStyles
}: {
  element: any;
  responsiveStyles: any;
}) {
  const props = element.properties ?? {};
  // The form's translations can name the default, as for other built-in text
  const text =
    props.optional_label_text ||
    props.translate?.optional_label ||
    DEFAULT_OPTIONAL_TEXT;
  return (
    <span
      data-feathery-optional-label=''
      css={{
        marginInlineStart: 'auto',
        paddingInlineStart: '8px',
        // Stays whole beside a long, wrapping label
        flexShrink: 0,
        whiteSpace: 'nowrap',
        fontWeight: 'normal',
        opacity: 0.6,
        ...responsiveStyles.getTarget('optionalLabelAlign', true),
        ...responsiveStyles.getTarget('optionalLabel')
      }}
    >
      {text}
    </span>
  );
}
