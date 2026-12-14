import React, { useEffect, useMemo, useRef } from 'react';
import {
  hasImageMargins,
  imgMaxSizeStyles,
  mergeMobileStyles,
  noTextSelectStyles
} from '../../styles';
import useBorder from '../../components/useBorder';
import { hoverStylesGuard } from '../../../utils/browser';
import InlineTooltip from '../../components/InlineTooltip';
import ErrorInput from '../../components/ErrorInput';
import HiddenValueInput from '../../components/HiddenValueInput';
import useSalesforceSync from '../../../hooks/useSalesforceSync';
import { hasIconGlyph, IconGlyph } from '../../components/icons/iconGlyph';
import { getInitials, resolveButtonGroupOptions } from './options';
import { fieldValues } from '../../../utils/init';
import OptionIndicator from './OptionIndicator';
import { registerDynamicOptionLabels } from '../../../utils/optionLabels';

// Fallback for the empty state when the form sets no text or translation for
// it, matching the multiselect dropdown's
const DEFAULT_NO_OPTIONS = 'No options';

function ButtonGroupField({
  element,
  responsiveStyles,
  fieldLabel,
  inlineError,
  fieldVal = null,
  repeatIndex = null,
  editMode,
  formSettings,
  onClick = () => {},
  // Sets the selection when field-sourced options no longer offer some of it
  onSourceOptionsChange = () => {},
  elementProps = {},
  errorAttributes = {},
  disabled = false,
  children
}: any) {
  const asciiOnly = formSettings?.asciiOnly ?? false;
  const containerRef = useRef(null);
  const servar = element.servar;
  const properties = element.properties ?? {};
  const { dynamicOptions, loadingDynamicOptions, shouldSalesforceSync } =
    useSalesforceSync(servar, editMode, asciiOnly, formSettings?.formKey);

  const selectedOptMap = useMemo(
    () =>
      Array.isArray(fieldVal)
        ? fieldVal.reduce((map: any, selected: any) => {
            map[selected] = true;
            return map;
          }, {})
        : {},
    [fieldVal]
  );
  const { borderStyles, customBorder } = useBorder({
    element,
    error: inlineError,
    breakpoint: responsiveStyles.getMobileBreakpoint()
  });

  const { options, fromSource } = resolveButtonGroupOptions({
    servar,
    properties,
    repeatIndex,
    shouldSalesforceSync,
    dynamicOptions,
    editMode: !!editMode
  });

  // A selection the source field no longer offers (e.g. a name deleted on an
  // earlier step) would stay invisible yet pass required validation and be
  // submitted, so drop it. Only once the source field holds a value, so a
  // saved answer isn't cleared before its source has loaded.
  const sourceValuesKey = fromSource
    ? JSON.stringify(options.map(({ value }) => value))
    : '';
  const sourceFieldKey = properties.options_source_field_key;
  const sourceLoaded = !!sourceFieldKey && sourceFieldKey in fieldValues;
  useEffect(() => {
    if (!sourceValuesKey || !sourceLoaded || editMode) return;
    if (!Array.isArray(fieldVal) || !fieldVal.length) return;
    const offered = new Set<string>(JSON.parse(sourceValuesKey));
    const kept = fieldVal.filter((value: any) => offered.has(String(value)));
    if (kept.length !== fieldVal.length) onSourceOptionsChange(kept);
  }, [sourceValuesKey, sourceLoaded, fieldVal]);

  // Field-sourced options never reach servar.metadata, so register their
  // labels for text variables like {{field}} the way fetched options are
  const sourceLabelsKey = fromSource
    ? JSON.stringify(options.map(({ value, label }) => [value, label]))
    : '';
  useEffect(() => {
    if (!sourceLabelsKey) return;
    const pairs: [string, string][] = JSON.parse(sourceLabelsKey);
    registerDynamicOptionLabels(
      servar.key,
      pairs.map(([value, label]) => ({ value, label }))
    );
  }, [servar.key, sourceLabelsKey]);

  // In the builder, say where the options come from, since the canvas shows
  // the static ones in their place
  const sourceKey =
    properties.options_source_field_key ||
    (properties.options_source_field ? '' : null);
  const editSourceNote =
    editMode && sourceKey !== null
      ? sourceKey
        ? `Options from ${sourceKey}`
        : 'Options from a field'
      : '';

  const showIndicator = !!properties.show_option_indicator;
  const showAvatars = !!properties.show_option_avatars;
  const indicatorType = servar.metadata?.multiple ? 'checkbox' : 'radio';

  const iconImgStyles = responsiveStyles.getTargets('img');
  const iconGapStyles = hasImageMargins(element)
    ? {}
    : responsiveStyles.getTarget('iconGap');
  const fieldInactive = editMode || disabled || loadingDynamicOptions;

  return (
    <div
      ref={containerRef}
      css={{
        position: 'relative',
        width: '100%',
        height: '100%',
        pointerEvents: fieldInactive ? 'none' : 'auto',
        ...responsiveStyles.getTarget('fc')
      }}
    >
      {children}
      {fieldLabel}
      <div
        css={{
          display: 'flex',
          flexWrap: 'wrap',
          width: '100%',
          ...responsiveStyles.getTarget('bc')
        }}
        {...elementProps}
      >
        {editSourceNote && (
          <div
            data-feathery-option-source-note=''
            css={{
              width: '100%',
              fontSize: '0.85em',
              fontStyle: 'italic',
              opacity: 0.7
            }}
          >
            {editSourceNote}
          </div>
        )}
        {fromSource && !options.length && (
          // The source field has no values yet, so there's nothing to choose
          <div data-feathery-option-empty='' css={{ width: '100%' }}>
            {properties.no_options_text ||
              properties.translate?.no_options ||
              DEFAULT_NO_OPTIONS}
          </div>
        )}
        {options.map((option: any, index: number) => {
          const value = option.value ?? option;
          const label = option.label ?? option;
          // Static images and icons line up with the static options by
          // index, which field-sourced options don't
          const imageUrl =
            option.image ||
            (fromSource ? undefined : servar.metadata.option_images?.[index]);
          const icon =
            option.icon ??
            (!shouldSalesforceSync && !fromSource && !option.image
              ? servar.metadata.option_icons?.[index]
              : undefined);
          const tooltip = option.tooltip ?? '';
          const description = option.description ?? '';
          const tag = option.tag ?? '';
          const optionDisabled = !!option.disabled;
          const selected = !!selectedOptMap[value];
          const optionIconGapStyles = label ? iconGapStyles : {};
          // Options with a description, tag, indicator or avatar lay their
          // text out as a title row over a description instead of one label
          const initials = showAvatars ? getInitials(label) : '';
          const rich = !!(description || tag || showIndicator || showAvatars);
          // A disabled option can't be picked, but one already selected (e.g.
          // prefilled) can still be removed from a multi-select
          const optionLocked =
            optionDisabled && !(selected && servar.metadata?.multiple);
          const optionInactive = fieldInactive || optionLocked;

          // Block in the rich layout so a short title follows text_align like
          // the description under it does
          const labelNode = label && (
            <div
              css={{
                display: rich ? 'block' : 'flex',
                maxWidth: '100%',
                ...responsiveStyles.getTargets('label'),
                // Do not highlight text when clicking the button
                ...noTextSelectStyles,
                pointerEvents: 'none'
              }}
            >
              {label}
            </div>
          );

          return (
            <div
              role='button'
              {...errorAttributes}
              tabIndex={optionInactive ? -1 : 0}
              aria-pressed={selected}
              aria-disabled={optionLocked || undefined}
              data-feathery-option-disabled={optionDisabled || undefined}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.currentTarget.click();
                }
              }}
              onClick={() => {
                if (!optionInactive) onClick(value);
              }}
              key={`${servar.key}-${index}`}
              id={`${servar.key}-${index}`}
              css={{
                position: 'relative',
                display: 'flex',
                justifyContent: 'center',
                // Options with a description read top-down like a card
                alignItems: description ? 'flex-start' : 'center',
                boxSizing: 'border-box',
                cursor: optionLocked ? 'not-allowed' : 'pointer',
                ...responsiveStyles.getTarget('field'),
                ...(optionDisabled ? { opacity: 0.5 } : {}),
                '&:hover': hoverStylesGuard(
                  optionInactive
                    ? {}
                    : {
                        ...responsiveStyles.getTarget('hover'),
                        ...borderStyles.hover
                      }
                ),
                '&&': selected
                  ? {
                      ...responsiveStyles.getTarget('active'),
                      ...borderStyles.active
                    }
                  : {}
              }}
            >
              {customBorder}
              {showIndicator && (
                <OptionIndicator
                  type={indicatorType}
                  selected={selected}
                  styles={responsiveStyles}
                  alignTop={!!description}
                />
              )}
              {initials && (
                <span
                  aria-hidden='true'
                  data-feathery-option-avatar=''
                  css={{
                    flexShrink: 0,
                    width: '2em',
                    height: '2em',
                    borderRadius: '50%',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.8em',
                    fontWeight: 600,
                    backgroundColor: 'rgba(0, 0, 0, 0.06)',
                    marginInlineEnd: '8px',
                    pointerEvents: 'none',
                    ...responsiveStyles.getTarget('avatar')
                  }}
                >
                  {initials}
                </span>
              )}
              {hasIconGlyph(icon?.glyph) ? (
                <span
                  data-feathery-option-icon={icon.icon}
                  css={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    ...imgMaxSizeStyles,
                    ...iconImgStyles,
                    ...optionIconGapStyles,
                    ...mergeMobileStyles(
                      iconImgStyles,
                      optionIconGapStyles,
                      responsiveStyles.getMobileBreakpoint()
                    ),
                    pointerEvents: 'none'
                  }}
                >
                  <IconGlyph
                    glyph={icon.glyph}
                    size={element.styles.image_width ? '100%' : '1em'}
                  />
                </span>
              ) : (
                imageUrl && (
                  <img
                    src={imageUrl}
                    css={{
                      ...imgMaxSizeStyles,
                      ...responsiveStyles.getTargets('img'),
                      pointerEvents: 'none'
                    }}
                  />
                )
              )}
              {rich ? (
                <div
                  data-feathery-option-content=''
                  css={{
                    display: 'flex',
                    flexDirection: 'column',
                    flex: '1 1 auto',
                    minWidth: 0,
                    gap: '2px',
                    textAlign: 'start',
                    // Long unbroken words (e.g. emails) wrap inside the card
                    overflowWrap: 'anywhere',
                    pointerEvents: 'none',
                    // Follows the option label's text alignment
                    ...responsiveStyles.getTarget('optionContent')
                  }}
                >
                  {(label || tag) && (
                    <div
                      css={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '8px'
                      }}
                    >
                      {/* Title wraps on its own line; the tag stays pinned right */}
                      <div css={{ flex: '1 1 auto', minWidth: 0 }}>
                        {labelNode}
                      </div>
                      {tag && (
                        <span
                          data-feathery-option-tag=''
                          css={{
                            flexShrink: 0,
                            display: 'inline-block',
                            // A long tag truncates rather than overflowing
                            maxWidth: '50%',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            padding: '1px 6px',
                            borderRadius: '4px',
                            fontSize: '0.75em',
                            lineHeight: 1.5,
                            whiteSpace: 'nowrap',
                            backgroundColor: 'rgba(0, 0, 0, 0.06)',
                            ...noTextSelectStyles,
                            ...responsiveStyles.getTarget('tag')
                          }}
                        >
                          {tag}
                        </span>
                      )}
                    </div>
                  )}
                  {description && (
                    <div
                      data-feathery-option-description=''
                      css={{
                        fontSize: '0.875em',
                        // Don't inherit the option title's weight
                        fontWeight: 'normal',
                        lineHeight: 1.45,
                        opacity: 0.75,
                        whiteSpace: 'pre-wrap',
                        ...noTextSelectStyles,
                        ...responsiveStyles.getTarget('description')
                      }}
                    >
                      {description}
                    </div>
                  )}
                </div>
              ) : (
                labelNode
              )}
              {tooltip && (
                <InlineTooltip
                  containerRef={containerRef}
                  id={`${element.id}-${label}`}
                  text={tooltip}
                  responsiveStyles={responsiveStyles}
                  absolute={false}
                  repeat={element.repeat}
                />
              )}
            </div>
          );
        })}
        {/* This input must always be rendered so we can set field errors */}
        <ErrorInput
          id={servar.key}
          name={servar.key}
          aria-label={element.properties.aria_label}
        />
        <HiddenValueInput
          name={servar.key}
          value={(Array.isArray(fieldVal) ? fieldVal : []).join(', ')}
        />
      </div>
    </div>
  );
}

export default ButtonGroupField;
