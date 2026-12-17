import {
  DROPDOWN_CHEVRON_RESERVE,
  inputBoxAttrs,
  resetStyles
} from '../../styles';

import React, { useEffect, useRef, useState } from 'react';
import InlineTooltip from '../../components/InlineTooltip';
import useBorder from '../../components/useBorder';
import countryData from '../../components/data/countries';
import { getStateOptions, hasState } from '../../components/data/states';
import { css, Global } from '@emotion/react';
import { hoverStylesGuard, iosScrollOnFocus } from '../../../utils/browser';
import { fieldValues } from '../../../utils/init';
import { toAscii } from '../../../utils/ascii';
import { isTakenByOtherRow } from '../../../utils/repeat';
import useSalesforceSync from '../../../hooks/useSalesforceSync';

export default function DropdownField({
  element,
  responsiveStyles,
  fieldLabel,
  inlineError,
  required = false,
  disabled = false,
  fieldVal = '',
  repeatIndex = null,
  countryCode = '',
  formSettings,
  editMode,
  rightToLeft,
  onChange = () => {},
  setRef = () => {},
  elementProps = {},
  errorAttributes = {},
  children
}: any) {
  const asciiOnly = formSettings?.asciiOnly ?? false;
  const { borderStyles, customBorder } = useBorder({
    element,
    error: inlineError,
    breakpoint: responsiveStyles.getMobileBreakpoint()
  });
  const [focused, setFocused] = useState(false);
  const [curCountry, setCurCountry] = useState(null);
  const containerRef = useRef(null);
  const servar = element.servar;
  const short = servar.metadata.store_abbreviation;
  const { dynamicOptions, loadingDynamicOptions, shouldSalesforceSync } =
    useSalesforceSync(servar, editMode, asciiOnly, formSettings?.formKey);

  useEffect(() => {
    if (servar.type === 'gmap_state') {
      const code = countryCode.toLowerCase() || servar.metadata.default_country;
      if (
        code &&
        fieldVal &&
        !hasState(code, fieldVal, short, true, asciiOnly)
      ) {
        fieldVal = '';
        // The form's own reset of a state the country does not have, so it
        // is not the filler's input
        onChange({ target: { value: fieldVal } }, { isFormReset: true });
      }
      setCurCountry(code || 'us');
    }
  }, [countryCode, setCurCountry, asciiOnly]);

  let options;
  if (shouldSalesforceSync) {
    options = dynamicOptions.map((option) => (
      <option key={option.value} value={option.value}>
        {option.label}
      </option>
    ));
  } else if (servar.type === 'gmap_state') {
    if (curCountry === null) options = [];
    else if (
      fieldVal &&
      !hasState(curCountry, fieldVal, short, false, asciiOnly)
    ) {
      // If user selected a country without states defined
      options = [
        <option key={fieldVal} value={fieldVal}>
          {fieldVal}
        </option>
      ];
    } else
      options = getStateOptions(
        curCountry,
        short,
        servar.metadata.include_territories,
        asciiOnly
      );
  } else if (servar.type === 'gmap_country') {
    const translation = element.properties.translate || {};
    options = countryData.map(({ countryCode, countryName }) => {
      const val = servar.metadata.store_abbreviation
        ? countryCode
        : countryName;
      const label = translation[countryCode] || countryName;
      return (
        <option key={countryCode} value={asciiOnly ? toAscii(val) : val}>
          {label}
        </option>
      );
    });
  } else {
    const labels = servar.metadata.option_labels;
    const tooltips = servar.metadata.option_tooltips;
    if (repeatIndex !== null && servar.metadata.repeat_options?.[repeatIndex]) {
      const repeatOptions = servar.metadata.repeat_options[repeatIndex];
      options = repeatOptions.map((option: any) => {
        const value = option.value ?? option;
        const label = option.label ?? option;
        const tooltip = option.tooltip ?? '';

        return (
          <option key={value} value={value} title={tooltip}>
            {label}
          </option>
        );
      });
    } else {
      options = servar.metadata.options.map((option: any, index: number) => {
        const label = labels && labels[index] ? labels[index] : option;
        const tooltip = tooltips?.[index] ?? '';
        if (
          isTakenByOtherRow(servar, option, fieldValues[servar.key], fieldVal)
        )
          return null;
        return (
          <option key={`${index}${option}`} value={option} title={tooltip}>
            {label}
          </option>
        );
      });
    }
  }

  responsiveStyles.applyFontStyles('field', !fieldVal);
  return (
    <div
      ref={containerRef}
      css={{
        maxWidth: '100%',
        width: '100%',
        height: '100%',
        position: 'relative',
        pointerEvents: editMode ? 'none' : 'auto',
        ...responsiveStyles.getTarget('fc')
      }}
      {...elementProps}
    >
      {children}
      {fieldLabel}
      <div
        css={{
          position: 'relative',
          width: '100%',
          whiteSpace: 'nowrap',
          // Prevent placeholder overflow
          overflowX: 'clip',
          ...responsiveStyles.getTarget('sub-fc'),
          ...(disabled ? responsiveStyles.getTarget('disabled') : {}),
          '&:hover': hoverStylesGuard(
            disabled
              ? {}
              : {
                  ...responsiveStyles.getTarget('hover'),
                  ...borderStyles.hover
                }
          ),
          '&&': focused
            ? {
                ...responsiveStyles.getTarget('active'),
                ...borderStyles.active
              }
            : {}
        }}
        {...inputBoxAttrs(servar.type)}
      >
        <Global
          styles={css`
            option {
              color: black;
            }
          `}
        />
        {customBorder}
        <select
          css={{
            width: '100%',
            height: '100%',
            border: 'none',
            margin: 0,
            boxShadow: 'none',
            backgroundColor: 'transparent',
            appearance: 'none',
            WebkitAppearance: 'none',
            MozAppearance: 'none',
            backgroundImage: `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6' fill='none'><path d='M0 0.776454L0.970744 0L5 4.2094L9.02926 0L10 0.776454L5 6L0 0.776454Z' fill='%23${element.styles.font_color}'/></svg>")`,
            backgroundRepeat: 'no-repeat',
            // Split from the shorthand so the themed vertical placement on the
            // field target survives -- the chevron rides the value's line. The
            // inline offset is the custom property the theme emits, so a
            // mobile padding override moves the glyph with the text.
            backgroundPositionX: `${
              rightToLeft ? 'left' : 'right'
            } var(--fe-chevron-x, 10px)`,
            backgroundPositionY: 'center',
            position: 'relative',
            ...resetStyles,
            paddingInlineEnd: DROPDOWN_CHEVRON_RESERVE,
            // Spread last, as every other input-box field does, so themed
            // padding and alignment win over the defaults above.
            ...responsiveStyles.getTarget('field')
          }}
          id={servar.key}
          name={servar.key}
          value={fieldVal ?? ''}
          required={required}
          disabled={disabled || loadingDynamicOptions}
          aria-label={element.properties.aria_label}
          {...errorAttributes}
          onChange={onChange}
          onFocus={(event) => {
            setFocused(true);
            iosScrollOnFocus(event);
          }}
          onBlur={() => setFocused(false)}
          ref={setRef}
        >
          <option key='' value='' disabled={required} />
          {options}
        </select>
        <span
          css={{
            position: 'absolute',
            pointerEvents: 'none',
            insetInlineStart: '0.75rem',
            transition: '0.2s ease all',
            top: '50%',
            // getTargets merges @media blocks; a spread would drop the resting one.
            ...responsiveStyles.getTargets(
              'placeholder',
              fieldVal ? 'placeholderFocus' : ''
            ),
            [`input:focus + &`]: responsiveStyles.getTargets(
              'placeholderFocus',
              'placeholderActive'
            )
          }}
        >
          {element.properties.placeholder || ''}
        </span>
        <InlineTooltip
          containerRef={containerRef}
          id={element.id}
          text={element.properties.tooltipText}
          responsiveStyles={responsiveStyles}
          repeat={element.repeat}
        />
      </div>
    </div>
  );
}
