import React, { useMemo } from 'react';

import useMobileViewport from '../../hooks/useMobileViewport';
import { hoverStylesGuard } from '../../utils/browser';
import { isNum } from '../../utils/primitives';
import {
  cssColor,
  hasImageMargins,
  imgMaxSizeStyles,
  INNER_PADDING_KEYS,
  mergeMobileStyles,
  nativeIconGapStyles
} from '../styles';
import {
  hasIconGlyph,
  IconGlyph,
  IconGlyphData
} from '../components/icons/iconGlyph';

type TabEntry = {
  id: string;
  label: string;
  step_key: string;
  icon_source?: string;
  icon_glyph?: IconGlyphData | null;
};

// The mobile gap may face another side than the desktop one, so clear the rest.
const AUTO_GAP_RESET = {
  marginTop: 0,
  marginRight: 0,
  marginBottom: 0,
  marginLeft: 0
};
// A state's icon takes its own color, else that state's text color, so the
// default icon color never overrides hover or active styling.
const stateIconColor = (iconColor?: string, fontColor?: string) => {
  const color = iconColor || fontColor;
  return color
    ? { '[data-feathery-tab-icon]': { color: cssColor(color) } }
    : {};
};
// Screen readers trim whitespace, so a blank label names nothing.
const hasLabel = (entry: TabEntry) => !!entry.label?.trim();
const GLYPH_FILL = { '& > svg': { width: '100%', height: '100%' } };
const IMAGE_MARGIN_KEYS = [
  'image_margin_top',
  'image_margin_right',
  'image_margin_bottom',
  'image_margin_left'
];

// Each viewport gets the automatic icon gap only when its own image margins,
// including the desktop ones mobile inherits, are all zero.
function getIconGapStyles(element: any, styles: any, mobileKey: string) {
  const desktop = element.styles ?? {};
  const mobile = { ...desktop, ...element.mobile_styles };
  const { [mobileKey]: mobileDirectionGap = {}, ...desktopGap } =
    styles.getTarget('iconGap');
  const hasDesktopGap = !hasImageMargins({ styles: desktop });
  const gapStyles: any = hasDesktopGap ? desktopGap : {};
  if (hasImageMargins({ styles: mobile })) return gapStyles;

  if (Object.keys(mobileDirectionGap).length > 0)
    gapStyles[mobileKey] = { ...AUTO_GAP_RESET, ...mobileDirectionGap };
  else if (!hasDesktopGap)
    gapStyles[mobileKey] = nativeIconGapStyles(mobile.flex_direction);
  return gapStyles;
}

function applyTabsStyles(element: any, responsiveStyles: any) {
  responsiveStyles.addTargets(
    'tabsContainer',
    'tab',
    'tabActive',
    'tabHover',
    'img',
    'iconGap'
  );

  responsiveStyles.apply('tabsContainer', 'gap', (gap: number) => ({
    gap: gap ? `${gap}px` : undefined
  }));

  responsiveStyles.applyBackgroundColorGradient('tab');
  responsiveStyles.applyCorners('tab');
  responsiveStyles.applyBoxShadow('tab');
  responsiveStyles.applyTextAlign('tab');
  responsiveStyles.apply(
    'tab',
    INNER_PADDING_KEYS,
    (top: unknown, right: unknown, bottom: unknown, left: unknown) => {
      const padding: React.CSSProperties = {};
      if (isNum(top)) padding.paddingTop = `${top}px`;
      if (isNum(right)) padding.paddingInlineEnd = `${right}px`;
      if (isNum(bottom)) padding.paddingBottom = `${bottom}px`;
      if (isNum(left)) padding.paddingInlineStart = `${left}px`;
      return padding;
    }
  );
  responsiveStyles.applyBorders({ target: 'tab' });
  responsiveStyles.applyFontStyles('tab', false, true);
  responsiveStyles.applyFlexDirection('tab');
  responsiveStyles.applyContentAlign('tab');
  responsiveStyles.applyImageStyles();
  // Theme style maps can omit sides; a missing side is 0 so one authored side still applies.
  responsiveStyles.apply('img', IMAGE_MARGIN_KEYS, (...sides: any[]) => ({
    margin: sides.map((side) => `${Number(side) || 0}px`).join(' ')
  }));

  responsiveStyles.applyColor(
    'tabHover',
    'hover_background_color',
    'background'
  );
  responsiveStyles.applyColor('tabHover', 'hover_font_color', 'color');
  responsiveStyles.apply(
    'tabHover',
    ['hover_icon_color', 'hover_font_color'],
    stateIconColor
  );
  responsiveStyles.applyBorders({ target: 'tabHover', prefix: 'hover_' });

  responsiveStyles.applyColor(
    'tabActive',
    'selected_background_color',
    'background'
  );
  responsiveStyles.applyColor('tabActive', 'selected_font_color', 'color');
  responsiveStyles.apply(
    'tabActive',
    ['selected_icon_color', 'selected_font_color'],
    stateIconColor
  );
  responsiveStyles.applyBorders({ target: 'tabActive', prefix: 'selected_' });

  return responsiveStyles;
}

function TabsElement({
  element,
  responsiveStyles,
  editMode,
  onTabClick,
  stepKey,
  viewport,
  elementProps = {}
}: any) {
  const styles = useMemo(
    () => applyTabsStyles(element, responsiveStyles),
    [responsiveStyles]
  );

  const isMobileViewport = useMobileViewport(styles.getMobileBreakpoint());
  // The editor previews a viewport inside a desktop browser window.
  const isMobile = viewport ? viewport === 'mobile' : isMobileViewport;
  const presentation =
    (isMobile && element.properties.mobile_presentation) ||
    element.properties.presentation ||
    'tabs';
  const entries: TabEntry[] = element.properties.entries ?? [];
  const direction =
    element.properties.direction === 'vertical' ? 'column' : 'row';

  const containerStyles = styles.getTarget('tabsContainer');
  const baseTabStyles = styles.getTarget('tab');
  const activeStyles = styles.getTarget('tabActive');
  const hoverStyles = hoverStylesGuard(styles.getTarget('tabHover'));
  const imgStyles = styles.getTargets('img');
  const breakpoint = styles.getMobileBreakpoint();
  const mobileKey = `@media (max-width: ${breakpoint}px)`;
  const getIconStyles = (gapStyles: any) => ({
    ...imgMaxSizeStyles,
    ...imgStyles,
    ...gapStyles,
    ...(element.styles?.image_width && GLYPH_FILL),
    [mobileKey]: {
      // The gap's own @media block would replace the image's, so merge the two.
      ...mergeMobileStyles(imgStyles, gapStyles, breakpoint)[mobileKey],
      ...(element.mobile_styles?.image_width && GLYPH_FILL)
    }
  });
  const labeledIconStyles = getIconStyles(
    getIconGapStyles(element, styles, mobileKey)
  );
  // With no label to space from, the gap would push the icon off center.
  const iconOnlyStyles = getIconStyles({});

  const renderMedia = (entry: TabEntry) => {
    if (!hasIconGlyph(entry.icon_glyph)) return null;
    const iconStyles = hasLabel(entry) ? labeledIconStyles : iconOnlyStyles;
    return (
      <span
        data-feathery-tab-icon={entry.icon_source}
        aria-hidden
        css={{ display: 'inline-flex', alignItems: 'center', ...iconStyles }}
      >
        <IconGlyph glyph={entry.icon_glyph as IconGlyphData} />
      </span>
    );
  };

  if (presentation === 'menu') {
    const hasActiveEntry = entries.some((entry) => entry.step_key === stepKey);
    return (
      <div
        id={element.id}
        css={{ width: '100%', minWidth: 0 }}
        {...elementProps}
      >
        <select
          aria-label={element.properties.aria_label || 'Workspace navigation'}
          value={hasActiveEntry ? stepKey : ''}
          disabled={!!editMode || entries.length === 0}
          css={{
            width: '100%',
            minWidth: 0,
            minHeight: 44,
            boxSizing: 'border-box',
            border: '1px solid #c0c4cc',
            borderRadius: 4,
            padding: '8px 12px',
            background: '#fff',
            font: 'inherit',
            color: 'inherit',
            ...baseTabStyles
          }}
          onChange={(event) => {
            if (editMode) return;
            const index = entries.findIndex(
              (entry) => entry.step_key === event.target.value
            );
            if (index < 0 || !entries[index].step_key) return;
            onTabClick?.(entries[index], index);
          }}
        >
          {!hasActiveEntry && (
            <option value='' disabled>
              {element.properties.aria_label || 'Choose a section'}
            </option>
          )}
          {entries.map((entry) => (
            <option key={entry.id} value={entry.step_key}>
              {hasLabel(entry) ? entry.label : entry.step_key}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div
      id={element.id}
      css={{
        display: 'flex',
        flexDirection: direction as any,
        width: '100%',
        height: '100%',
        boxSizing: 'border-box',
        ...containerStyles
      }}
      {...elementProps}
    >
      {editMode && entries.length === 0 && (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px dashed #c0c4cc',
            color: '#888',
            fontSize: 13,
            padding: '20px 16px',
            minHeight: 50,
            minWidth: 200,
            borderRadius: 4,
            textAlign: 'center',
            boxSizing: 'border-box'
          }}
        >
          Add tabs in the properties panel
        </div>
      )}
      {entries.map((entry, index) => {
        const isActive = entry.step_key === stepKey;
        const media = renderMedia(entry);
        return (
          <button
            key={entry.id}
            type='button'
            aria-label={media && !hasLabel(entry) ? entry.step_key : undefined}
            className={isActive ? 'active' : undefined}
            css={{
              flex: 1,
              border: 'none',
              cursor: editMode ? 'default' : 'pointer',
              transition: '0.2s ease all',
              ...(media && {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }),
              ...baseTabStyles,
              '&:hover': hoverStyles,
              '&.active': activeStyles
            }}
            onClick={() => {
              if (editMode || !entry.step_key) return;
              onTabClick?.(entry, index);
            }}
          >
            {media}
            {entry.label}
          </button>
        );
      })}
    </div>
  );
}

export default TabsElement;
