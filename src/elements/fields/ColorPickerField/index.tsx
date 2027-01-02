import React, { useState } from 'react';
import { FORM_Z_INDEX } from '../../../utils/styles';
import Sketch from '@uiw/react-color-sketch';
import HiddenValueInput from '../../components/HiddenValueInput';

function alphaToHex(alpha: number): string {
  const clampedAlpha = Math.max(0, Math.min(1, alpha));
  const hexVal = Math.round(clampedAlpha * 255);
  return hexVal.toString(16).toUpperCase().padStart(2, '0');
}

function ColorPickerField({
  element,
  fieldLabel,
  responsiveStyles,
  fieldVal = 'FFFFFFFF',
  editMode,
  onChange = () => {},
  elementProps = {},
  errorAttributes = {},
  disabled = false,
  children
}: any) {
  const [showPicker, setShowPicker] = useState(false);
  const servar = element.servar;
  return (
    <div
      css={{
        maxWidth: '100%',
        width: '100%',
        position: 'relative',
        pointerEvents: editMode || disabled ? 'none' : 'auto',
        ...responsiveStyles.getTarget('fc')
      }}
      {...elementProps}
    >
      {children}
      {fieldLabel}
      <div
        id={`${servar.key}-swatch`}
        role='button'
        {...errorAttributes}
        aria-label={element.properties.aria_label || servar.name}
        tabIndex={disabled || editMode ? -1 : 0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.currentTarget.click();
          }
        }}
        css={{
          width: '100%',
          background: `#${fieldVal}`,
          cursor: 'pointer',
          ...responsiveStyles.getTarget('field')
        }}
        onClick={() => {
          if (!editMode && !disabled)
            setShowPicker((showPicker) => !showPicker);
        }}
      />
      {showPicker ? (
        <div
          css={{
            // In flow but taking no room, so the picker opens just below the
            // swatch whether the element is a block or a column
            // (applyLabelFlow), and never widens a narrow one.
            position: 'relative',
            width: 0,
            height: 0,
            zIndex: FORM_Z_INDEX + 1
          }}
        >
          <div
            css={{
              position: 'fixed',
              top: '0px',
              right: '0px',
              bottom: '0px',
              left: '0px'
            }}
            onClick={() => setShowPicker(false)}
          />
          <Sketch
            aria-label={element.properties.aria_label}
            color={`#${fieldVal}`}
            onChange={(color) => {
              const hex = color.hex.substring(1, 7);
              const alpha = alphaToHex(color.rgba.a);
              onChange(`${hex}${alpha}`);
            }}
          />
        </div>
      ) : null}
      <HiddenValueInput name={servar.key} value={fieldVal} />
    </div>
  );
}

export default ColorPickerField;
