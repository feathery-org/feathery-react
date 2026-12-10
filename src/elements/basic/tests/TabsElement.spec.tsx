import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TabsElement from '../TabsElement';
import ResponsiveStyles from '../../styles';

// jsdom does not expose the device hover capability used by this guard.
jest.mock('../../../utils/browser', () => ({
  ...jest.requireActual('../../../utils/browser'),
  hoverStylesGuard: (styles: any) => styles
}));

const entries = [
  { id: 'claims-tab', label: 'Claims', step_key: 'claim-history' },
  { id: 'summary-tab', label: 'Summary', step_key: 'ai-summary' }
];

describe('native dashboard Tabs', () => {
  it.each(['vertical', 'horizontal'])(
    'renders saved %s tabs and selects the real step key',
    async (direction) => {
      const user = userEvent.setup();
      const element = {
        id: 'underwriter-tabs',
        properties: { entries, direction, link_id: 'underwriter-navigation' },
        styles: { gap: 8 }
      };
      const onTabClick = jest.fn();
      render(
        <TabsElement
          element={element}
          responsiveStyles={new ResponsiveStyles(element, [], true)}
          stepKey='claim-history'
          onTabClick={onTabClick}
        />
      );

      const claims = screen.getByRole('button', { name: 'Claims' });
      const summary = screen.getByRole('button', { name: 'Summary' });
      expect(claims).toHaveClass('active');
      expect(summary).not.toHaveClass('active');
      expect(claims.parentElement).toHaveStyle({
        'flex-direction': direction === 'vertical' ? 'column' : 'row',
        gap: '8px'
      });
      await user.click(summary);
      expect(onTabClick).toHaveBeenCalledWith(entries[1], 1);
    }
  );

  it.each(['vertical', 'horizontal'])(
    'renders authored row padding and alignment for %s tabs',
    (direction) => {
      const element = {
        id: 'padded-tabs',
        properties: { entries, direction },
        styles: {
          inner_padding_top: 8,
          inner_padding_right: 12,
          inner_padding_bottom: 8,
          inner_padding_left: 12,
          text_align: 'left',
          selected_background_color: 'E8ECF0',
          selected_font_color: '173B66'
        },
        mobile_styles: { inner_padding_left: 4 }
      };
      const styles = new ResponsiveStyles(element, [], true);
      render(
        <TabsElement
          element={element}
          responsiveStyles={styles}
          stepKey='claim-history'
        />
      );
      const claims = screen.getByRole('button', { name: 'Claims' });
      expect(claims).toHaveStyle({
        'padding-top': '8px',
        'padding-inline-end': '12px',
        'padding-bottom': '8px',
        'padding-inline-start': '12px',
        'text-align': 'left',
        background: '#E8ECF0',
        color: '#173B66'
      });
      expect(claims.parentElement).not.toHaveStyle({ 'padding-left': '12px' });
      expect(styles.getTarget('tab', false, true)).toMatchObject({
        paddingTop: '8px',
        paddingInlineStart: '4px'
      });
    }
  );

  it('leaves unset row padding inherited while honoring an explicit zero', () => {
    const element = {
      id: 'partial-padding-tabs',
      properties: { entries, direction: 'vertical' },
      styles: { inner_padding_left: 0 }
    };
    const styles = new ResponsiveStyles(element, [], true);
    render(<TabsElement element={element} responsiveStyles={styles} />);
    expect(screen.getByRole('button', { name: 'Claims' })).toHaveStyle({
      'padding-inline-start': '0px'
    });
    expect(styles.getTarget('tab', true)).not.toHaveProperty('paddingTop');
  });

  it('keeps editor clicks from navigating the form', async () => {
    const user = userEvent.setup();
    const element = { id: 'tabs', properties: { entries }, styles: {} };
    const onTabClick = jest.fn();
    render(
      <TabsElement
        element={element}
        responsiveStyles={new ResponsiveStyles(element, [], true)}
        editMode='editable'
        stepKey='claim-history'
        onTabClick={onTabClick}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Summary' }));
    expect(onTabClick).not.toHaveBeenCalled();
  });

  it.each([
    { viewport: 'desktop', presentation: 'menu', mobile_presentation: '' },
    { viewport: 'mobile', presentation: 'tabs', mobile_presentation: 'menu' },
    { viewport: 'mobile', presentation: 'menu', mobile_presentation: '' }
  ])('navigates through a section menu: %j', async (properties) => {
    const user = userEvent.setup();
    const { viewport, ...presentation } = properties;
    const element = {
      id: 'workspace-menu',
      properties: { entries, ...presentation },
      styles: {}
    };
    const onTabClick = jest.fn();
    render(
      <TabsElement
        element={element}
        responsiveStyles={new ResponsiveStyles(element, [], true)}
        viewport={viewport}
        stepKey='claim-history'
        onTabClick={onTabClick}
      />
    );
    const menu = screen.getByRole('combobox', { name: 'Workspace navigation' });
    expect(menu).toHaveValue('claim-history');
    expect(screen.queryByRole('button', { name: 'Summary' })).toBeNull();
    await user.selectOptions(menu, 'ai-summary');
    expect(onTabClick).toHaveBeenCalledWith(entries[1], 1);
  });

  it('lets a mobile tabs override retain tabs when desktop uses a menu', () => {
    const element = {
      id: 'workspace-menu',
      properties: {
        entries,
        presentation: 'menu',
        mobile_presentation: 'tabs'
      },
      styles: {}
    };
    render(
      <TabsElement
        element={element}
        responsiveStyles={new ResponsiveStyles(element, [], true)}
        viewport='mobile'
        stepKey='claim-history'
      />
    );
    expect(screen.getByRole('button', { name: 'Claims' })).toHaveClass(
      'active'
    );
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('keeps the menu from navigating inside the editor', async () => {
    const user = userEvent.setup();
    const element = {
      id: 'workspace-menu',
      properties: { entries, presentation: 'menu' },
      styles: {}
    };
    const onTabClick = jest.fn();
    render(
      <TabsElement
        element={element}
        responsiveStyles={new ResponsiveStyles(element, [], true)}
        editMode='editable'
        stepKey='claim-history'
        onTabClick={onTabClick}
      />
    );
    const menu = screen.getByRole('combobox');
    expect(menu).toBeDisabled();
    await user.selectOptions(menu, 'ai-summary');
    expect(onTabClick).not.toHaveBeenCalled();
  });

  it('switches at the custom form breakpoint without losing the active step', () => {
    const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    let onChange: ((event: { matches: boolean }) => void) | undefined;
    const removeEventListener = jest.fn();
    const matchMedia = jest.fn(() => ({
      matches: false,
      addEventListener: (_event: string, listener: typeof onChange) => {
        onChange = listener;
      },
      removeEventListener
    }));
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: matchMedia
    });
    const element = {
      id: 'responsive-tabs',
      properties: {
        entries,
        direction: 'vertical',
        mobile_presentation: 'menu'
      },
      styles: {}
    };
    const styles = new ResponsiveStyles(element, [], true, 640);
    try {
      const view = render(
        <TabsElement
          element={element}
          responsiveStyles={styles}
          stepKey='ai-summary'
        />
      );
      expect(screen.getByRole('button', { name: 'Summary' })).toHaveClass(
        'active'
      );
      expect(matchMedia).toHaveBeenCalledWith('(max-width: 640px)');
      act(() => onChange?.({ matches: true }));
      expect(screen.getByRole('combobox')).toHaveValue('ai-summary');
      act(() => onChange?.({ matches: false }));
      expect(screen.getByRole('button', { name: 'Summary' })).toHaveClass(
        'active'
      );
      view.unmount();
      expect(removeEventListener).toHaveBeenCalledWith('change', onChange);
    } finally {
      if (previous) Object.defineProperty(window, 'matchMedia', previous);
      else Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  it('uses logical inline sides for asymmetric padding in RTL forms', () => {
    const element = {
      id: 'rtl-tabs',
      properties: { entries },
      styles: { inner_padding_left: 4, inner_padding_right: 16 }
    };
    render(
      <div dir='rtl'>
        <TabsElement
          element={element}
          responsiveStyles={new ResponsiveStyles(element, [], true)}
        />
      </div>
    );
    expect(screen.getByRole('button', { name: 'Claims' })).toHaveStyle({
      paddingInlineStart: '4px',
      paddingInlineEnd: '16px'
    });
  });
  describe('tab icons', () => {
    const glyph = { nodes: [['path', { d: 'M12 5l0 14' }]] };
    const mediaEntries = [
      { ...entries[0], image: 'https://cdn.example.com/claims.png' },
      entries[1],
      {
        id: 'notes-tab',
        label: 'Notes',
        step_key: 'notes',
        icon_source: 'notes',
        icon_glyph: glyph
      }
    ];

    it.each(['vertical', 'horizontal'])(
      'renders a %s tab icon before its label and ignores image sources',
      (direction) => {
        const element = {
          id: 'media-tabs',
          properties: { entries: mediaEntries, direction },
          styles: {
            flex_direction: 'column',
            image_width: 20,
            image_width_unit: 'px'
          }
        };
        render(
          <TabsElement
            element={element}
            responsiveStyles={new ResponsiveStyles(element, [], true)}
          />
        );

        // Tabs only take icons, so an image source is not drawn.
        for (const name of ['Claims', 'Summary']) {
          const tab = screen.getByRole('button', { name });
          expect(tab.querySelector('img, [data-feathery-tab-icon]')).toBeNull();
          expect(tab).not.toHaveStyle({ display: 'flex' });
        }

        const notes = screen.getByRole('button', { name: 'Notes' });
        const icon = notes.querySelector('[data-feathery-tab-icon]');
        expect(icon).toHaveAttribute('data-feathery-tab-icon', 'notes');
        expect(icon?.querySelector('svg')).toHaveStyle({
          width: '100%',
          height: '100%'
        });
        expect(notes.firstChild).toBe(icon);
        expect(icon).toHaveStyle({ width: '20px' });
        expect(notes).toHaveStyle({
          display: 'flex',
          'flex-direction': 'column'
        });
      }
    );

    it('applies an authored icon color and keeps mobile sizing', () => {
      const element = {
        id: 'colored-tabs',
        properties: { entries: mediaEntries },
        styles: { icon_color: '336699' },
        mobile_styles: { image_width: 12, image_width_unit: 'px' }
      };
      const styles = new ResponsiveStyles(element, [], true);
      render(<TabsElement element={element} responsiveStyles={styles} />);

      expect(styles.getTarget('img', true)).toMatchObject({ color: '#336699' });
      expect(
        (styles.getTargets('img') as any)['@media (max-width: 478px)']
      ).toMatchObject({ width: '12px' });
    });

    it('lets saved hover and selected image colors leave tab icons alone', () => {
      const element = {
        id: 'legacy-state-colors',
        properties: { entries: mediaEntries },
        styles: {
          icon_color: '',
          selected_font_color: '3B82F6',
          hover_image_color: 'black',
          selected_image_color: 'black'
        }
      };
      render(
        <TabsElement
          element={element}
          responsiveStyles={new ResponsiveStyles(element, [], true)}
          stepKey='notes'
        />
      );

      const notes = screen.getByRole('button', { name: 'Notes' });
      expect(notes).toHaveClass('active');
      const icon = notes.querySelector('[data-feathery-tab-icon]');
      expect(icon).not.toHaveStyle({ filter: 'brightness(0%)' });
    });

    describe('state icon colors', () => {
      // jsdom picks a color by rule order, not specificity, so the state
      // rules are read from the style targets the tab button nests them in.
      const stateIconColors = (styles: any, mobile_styles?: any) => {
        const element = {
          id: 'state-icon-tabs',
          properties: { entries: mediaEntries },
          styles,
          mobile_styles
        };
        const responsive = new ResponsiveStyles(element, [], true);
        render(
          <TabsElement
            element={element}
            responsiveStyles={responsive}
            stepKey='notes'
          />
        );
        const iconColor = (target: string) =>
          responsive.getTarget(target)['[data-feathery-tab-icon]']?.color;
        return {
          base: responsive.getTarget('img').color,
          hover: iconColor('tabHover'),
          active: iconColor('tabActive'),
          mobileActive: (responsive.getTargets('tabActive') as any)[
            '@media (max-width: 478px)'
          ]?.['[data-feathery-tab-icon]']?.color
        };
      };

      it('keeps each state text color when the default icon color is set', () => {
        expect(
          stateIconColors({
            icon_color: 'FFA500',
            hover_font_color: '1D4ED8',
            selected_font_color: '3B82F6'
          })
        ).toMatchObject({
          base: '#FFA500',
          hover: '#1D4ED8',
          active: '#3B82F6'
        });
      });

      it('lets a state icon color win over that state text color', () => {
        expect(
          stateIconColors(
            {
              icon_color: 'FFA500',
              hover_font_color: '1D4ED8',
              hover_icon_color: 'EF4444',
              selected_font_color: '3B82F6',
              selected_icon_color: '22C55E'
            },
            { selected_icon_color: 'A855F7' }
          )
        ).toMatchObject({
          hover: '#EF4444',
          active: '#22C55E',
          mobileActive: '#A855F7'
        });
      });

      it('keeps a transparent state text color unprefixed on the icon', () => {
        expect(
          stateIconColors({ selected_font_color: 'transparent' })
        ).toMatchObject({ active: 'transparent' });
      });

      it('leaves the default icon color in place when a state sets no color', () => {
        expect(stateIconColors({ icon_color: 'FFA500' })).toMatchObject({
          base: '#FFA500',
          hover: undefined,
          active: undefined
        });
      });
    });

    it.each(['', '   '])(
      'names an icon-only tab labeled %j by its step key and centers the icon',
      (label) => {
        const element = {
          id: 'icon-only-tabs',
          properties: {
            entries: [
              mediaEntries[2],
              {
                ...mediaEntries[2],
                id: 'icon-only',
                label,
                step_key: 'files'
              }
            ]
          },
          styles: {}
        };
        render(
          <TabsElement
            element={element}
            responsiveStyles={new ResponsiveStyles(element, [], true)}
          />
        );

        const icon = (name: string) =>
          screen
            .getByRole('button', { name })
            .querySelector('[data-feathery-tab-icon]');
        expect(icon('Notes')).toHaveStyle({ 'margin-right': '0.5em' });
        expect(icon('files')).not.toHaveStyle({ 'margin-right': '0.5em' });
        expect(
          screen.getByRole('button', { name: 'Notes' })
        ).not.toHaveAttribute('aria-label');
      }
    );

    it('sizes the icon glyph and moves its gap with mobile-only styles', () => {
      const renderMobileIconCss = (id: string, mobileStyles: any) => {
        const element = {
          id,
          properties: { entries: [mediaEntries[2]] },
          styles: { flex_direction: 'row' },
          mobile_styles: {
            image_width: 16,
            image_width_unit: 'px',
            ...mobileStyles
          }
        };
        const { unmount } = render(
          <TabsElement
            element={element}
            responsiveStyles={new ResponsiveStyles(element, [], true)}
          />
        );
        const icon = screen
          .getByRole('button', { name: 'Notes' })
          .querySelector('[data-feathery-tab-icon]') as HTMLElement;
        const iconClass = `.${icon.classList[0]}`;
        const mobileCss = Array.from(document.styleSheets)
          .flatMap((sheet) => Array.from(sheet.cssRules))
          .map((rule) => rule.cssText)
          .filter(
            (text) =>
              text.startsWith('@media (max-width: 478px)') &&
              text.includes(iconClass)
          )
          .join('');
        expect(icon).toHaveStyle({ marginRight: '0.5em' });
        expect(mobileCss).toContain(
          `${iconClass}>svg {width: 100%; height: 100%;}`
        );
        expect(icon.querySelector('svg')).toHaveAttribute('width', '1em');
        unmount();
        return { iconClass, mobileCss };
      };

      const moved = renderMobileIconCss('mobile-icon-tabs', {
        flex_direction: 'column'
      });
      expect(moved.mobileCss).toContain(
        `${moved.iconClass} {width: 16px; margin-top: 0; margin-right: 0; margin-bottom: 0.5em; margin-left: 0;}`
      );

      const inherited = renderMobileIconCss('mobile-width-tabs', {});
      expect(inherited.mobileCss).toContain(
        `${inherited.iconClass} {width: 16px;}`
      );
      expect(inherited.mobileCss).not.toContain('margin');
    });

    it('decides the automatic icon gap separately for each viewport', () => {
      const zeroMargins = {
        image_margin_top: 0,
        image_margin_right: 0,
        image_margin_bottom: 0,
        image_margin_left: 0
      };
      const renderIcon = (id: string, desktop: any, mobile: any) => {
        const element = {
          id,
          properties: { entries: [mediaEntries[2]] },
          styles: { flex_direction: 'row', ...zeroMargins, ...desktop },
          mobile_styles: mobile
        };
        const { unmount } = render(
          <TabsElement
            element={element}
            responsiveStyles={new ResponsiveStyles(element, [], true)}
          />
        );
        const icon = screen
          .getByRole('button', { name: 'Notes' })
          .querySelector('[data-feathery-tab-icon]') as HTMLElement;
        const iconClass = `.${icon.classList[0]}`;
        const mobileCss = Array.from(document.styleSheets)
          .flatMap((sheet) => Array.from(sheet.cssRules))
          .map((rule) => rule.cssText)
          .filter(
            (text) =>
              text.startsWith('@media (max-width: 478px)') &&
              text.includes(iconClass)
          )
          .join('');
        const desktopMarginRight = getComputedStyle(icon).marginRight;
        unmount();
        return { desktopMarginRight, mobileCss };
      };

      // Mobile-only padding keeps the desktop gap and replaces it on mobile.
      const mobileOnly = renderIcon(
        'mobile-margin-tabs',
        {},
        {
          image_margin_left: 12
        }
      );
      expect(mobileOnly.desktopMarginRight).toBe('0.5em');
      expect(mobileOnly.mobileCss).toContain('margin: 0px 0px 0px 12px');
      expect(mobileOnly.mobileCss).not.toContain('0.5em');

      // Desktop padding drops the desktop gap; mobile zeroing it brings it back.
      const desktopOnly = renderIcon(
        'desktop-margin-tabs',
        { image_margin_left: 12 },
        zeroMargins
      );
      expect(desktopOnly.desktopMarginRight).not.toBe('0.5em');
      expect(desktopOnly.mobileCss).toContain('margin-right: 0.5em');

      // A theme missing the other sides still applies one authored mobile side.
      const partial = renderIcon(
        'partial-margin-tabs',
        {
          image_margin_top: undefined,
          image_margin_right: undefined,
          image_margin_bottom: undefined,
          image_margin_left: undefined
        },
        { image_margin_right: 12 }
      );
      expect(partial.desktopMarginRight).toBe('0.5em');
      expect(partial.mobileCss).toContain('margin: 0px 12px 0px 0px');
      expect(partial.mobileCss).not.toContain('0.5em');
    });

    it('ignores tab icons in the menu presentation', () => {
      const element = {
        id: 'menu-tabs',
        properties: { entries: mediaEntries, presentation: 'menu' },
        styles: {}
      };
      const { container } = render(
        <TabsElement
          element={element}
          responsiveStyles={new ResponsiveStyles(element, [], true)}
        />
      );
      expect(container.querySelector('img, svg')).toBeNull();
    });

    it.each(['', '   '])(
      'names a menu option labeled %j by its step key',
      (label) => {
        const element = {
          id: 'menu-tabs',
          properties: {
            entries: [{ ...mediaEntries[2], label }],
            presentation: 'menu'
          },
          styles: {}
        };
        render(
          <TabsElement
            element={element}
            responsiveStyles={new ResponsiveStyles(element, [], true)}
          />
        );
        expect(screen.getByRole('option', { name: 'notes' })).toHaveValue(
          'notes'
        );
      }
    );
  });
});
