import React from 'react';
import { replaceTextVariables } from './TextNodes';
import { hasIconGlyph, IconGlyph } from './icons/iconGlyph';
import { INNER_PADDING_LEFT } from '../styles';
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
    a ? { color: `#${a}`, opacity: 1 } : {}
  );
  styles.apply('optionalLabel', 'optional_label_color', (a: any) =>
    a ? { color: `#${a}`, opacity: 1 } : {}
  );
  // With a centred or end-aligned label the hint follows the label text
  // rather than being pushed to the end of the row
  styles.apply('optionalLabelRow', 'label_text_align', (a: any) => ({
    justifyContent: labelJustify[a ?? LABEL_TEXT_ALIGN_DEFAULT] ?? 'flex-start'
  }));
  styles.apply('optionalLabel', 'label_text_align', (a: any) =>
    labelJustify[a ?? LABEL_TEXT_ALIGN_DEFAULT] === 'flex-start'
      ? {}
      : { marginInlineStart: 0 }
  );
  styles.apply('inputIcon', 'input_icon_color', (a: any) =>
    a ? { color: `#${a}`, opacity: 1 } : {}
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
  // leaves; any other field keeps its own height
  styles.apply('decoratedField', 'height_unit', (unit: any) =>
    unit === '%'
      ? { flex: '1 1 0%', minHeight: 0 }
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

/** Help text shown under a field, e.g. "Encrypted and masked once saved." */
export function FieldHelperText({
  element,
  responsiveStyles
}: {
  element: any;
  responsiveStyles: any;
}) {
  const text = replaceTextVariables(
    element.properties?.helper_text ?? '',
    element.repeat,
    true
  );
  if (!text) return null;
  return (
    <div
      data-feathery-helper-text=''
      id={`${element.servar?.key ?? element.id}-helper`}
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
        fontWeight: 'normal',
        opacity: 0.6,
        ...responsiveStyles.getTarget('optionalLabel')
      }}
    >
      {text}
    </span>
  );
}
