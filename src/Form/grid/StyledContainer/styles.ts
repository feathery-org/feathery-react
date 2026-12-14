import ResponsiveStyles from '../../../elements/styles';
import { isFill, isFit, isPx } from '../../../utils/hydration';
import { getElementType, isTableElement } from './utils';
import { isNum } from '../../../utils/primitives';
import { STICKY_CONTAINER_Z_INDEX } from '../../../utils/styles';

export const DEFAULT_MIN_SIZE = 50;
// Offset from the top of the viewport a sticky container pins at, in px
export const DEFAULT_STICKY_TOP = 16;

const STICKY_KEYS = ['position', 'sticky_top', 'parent_axis'];

// gig's parent_axis is inverted vs CSS: 'column' lays the parent's children
// side by side (flex-direction: row), so alignSelf is vertical there. Only
// then does a sticky container need pinning to the top, since stretching to
// the row's height leaves it no room to stick.
const pinsToTop = (position: any, parentAxis: any) =>
  position === 'sticky' && parentAxis === 'column';

/**
 * Sticky containers use native position: sticky, keeping their place in the
 * layout. A viewport that isn't sticky gets neutral values so a mobile
 * override can undo a desktop sticky (and vice versa). Neutrals go first so
 * later alignment rules still set alignSelf; sticky values go last to win.
 */
const applyStickyNeutral = (styles: ResponsiveStyles) => {
  const desktop = styles.styles ?? {};
  // Only a desktop pin has to be undone (on mobile); resetting alignSelf
  // anywhere else would override alignment rules that emit nothing on mobile
  const desktopPinned = pinsToTop(desktop.position, desktop.parent_axis);
  styles.apply('container', STICKY_KEYS, (position: any, _: any, axis: any) => {
    const s: any = {};
    if (desktopPinned && !pinsToTop(position, axis)) s.alignSelf = 'auto';
    if (position === 'sticky') return s;
    s.top = 'auto';
    // Fixed containers have their position and stacking set by the fixed copy
    if (position !== 'fixed') {
      s.position = 'relative';
      s.zIndex = 'auto';
    }
    return s;
  });
};

const applySticky = (styles: ResponsiveStyles) =>
  styles.apply(
    'container',
    STICKY_KEYS,
    (position: any, stickyTop: any, axis: any) => {
      if (position !== 'sticky') return {};
      const top = isNum(stickyTop)
        ? Math.max(0, parseFloat(stickyTop))
        : DEFAULT_STICKY_TOP;
      const s: any = {
        position: 'sticky',
        top: `${top}px`,
        zIndex: STICKY_CONTAINER_Z_INDEX
      };
      if (pinsToTop(position, axis)) s.alignSelf = 'flex-start';
      return s;
    }
  );

export const getCellStyle = (
  cell: any,
  viewport: 'desktop' | 'mobile' | undefined,
  breakpoint: number
) => {
  const styles = new ResponsiveStyles(
    cell,
    ['cell', 'cellHover', 'cellActive'],
    true,
    breakpoint
  );
  styles.applyBorders({ target: 'cell' });
  styles.applyCorners('cell');
  styles.applyBoxShadow('cell');
  styles.applyBackgroundImageStyles('cell');
  styles.applyBackgroundColorGradient('cell');
  styles.applySelectorStyles('cellActive', {
    prefix: 'selected_',
    important: true,
    background: true
  });
  styles.applySelectorStyles('cellHover', {
    prefix: 'hover_',
    background: true
  });

  return [
    styles.getTarget('cell', false, viewport === 'mobile'),
    styles.getTarget('cellHover', false, viewport === 'mobile'),
    styles.getTarget('cellActive', false, viewport === 'mobile')
  ];
};

export const getContainerStyles = (
  node: any,
  rawNode: any | undefined,
  viewport: 'desktop' | 'mobile' | undefined, // Passed only by the editor, not hosted forms,
  breakpoint: number
): ResponsiveStyles => {
  const hasChildren = node.children && node.children.length > 0;
  const styles = new ResponsiveStyles(
    rawNode ?? node,
    ['container'],
    true,
    breakpoint
  );

  // node.uuid indicates that the node is from the editor. Like the editor,
  // only containers below the root can stick.
  const isSticky =
    !node.uuid &&
    !node.isElement &&
    Boolean(node.parent) &&
    [styles.styles?.position, styles.mobileStyles?.position].includes('sticky');
  if (isSticky) applyStickyNeutral(styles);

  // Apply flex basis rule
  if (node.parent) {
    styles.apply('container', 'parent_height', (parentHeight: any) => {
      return {
        flexBasis: isFit(parentHeight) || !node.isElement ? 0 : 'fit-content'
      };
    });
  }

  /**
   * Apply width styles
   */
  styles.apply(
    'container',
    [
      'width',
      'width_unit',
      'parent_axis',
      'external_padding_left',
      'external_padding_right',
      'padding_left',
      'padding_right',
      'content_responsive',
      'layout'
    ],
    (
      width: any,
      widthUnit: any,
      parentAxis: any,
      marginLeft: any,
      marginRight: any,
      paddingLeft: any,
      paddingRight: any,
      contentResponsive: any,
      horizontalLayout: any
    ) => {
      const s: any = {};
      const xTotalMargin = node.isElement
        ? paddingLeft + paddingRight
        : marginLeft + marginRight;

      const elementType = getElementType(node);

      if (contentResponsive) {
        // Button group individual buttons are responsive but not the overall container
        contentResponsive = elementType !== 'button_group';
      }

      // if element is multi dropdown, don't apply min-width: min-content in order to allow for selected items
      // to wrap. Other elements should have min-width: min-content to prevent them from overflowing and becoming
      // too small.
      // Tables scroll horizontally inside their own container, so their cell
      // must shrink to the configured width instead of the full table width,
      // or a wide grid pushes the step (and every fit-width ancestor) out past
      // the available space.
      const isTable = isTableElement(node);
      if (isTable) s.minWidth = 0;
      else if (elementType !== 'dropdown_multi') s.minWidth = 'min-content';
      s.width = '100%';

      const isFillWidth = isFill(width) || isFill(widthUnit);

      if (!isFillWidth && horizontalLayout) {
        let targetStyle = horizontalLayout;
        if (targetStyle === 'left') targetStyle = 'flex-start';
        else if (targetStyle === 'right') targetStyle = 'flex-end';
        const alignDirection =
          parentAxis === 'row' ? 'alignSelf' : 'justifySelf';
        s[alignDirection] = targetStyle;
      }

      if (node.isElement) {
        s.flex = '0 1 auto';

        if (isFill(widthUnit)) {
          s.maxWidth = '100%';
        }

        if (isFit(widthUnit)) {
          s.maxWidth = 'fit-content';
        }

        if (widthUnit === 'px' || widthUnit === '%') {
          if (elementType === 'checkbox') {
            s.maxWidth = 'max-content';
          } else if (elementType !== 'pin_input' || widthUnit === '%') {
            s.maxWidth = `${width}${widthUnit}`;
          }
        }

        if (xTotalMargin && s.width) {
          s.width = `calc(${s.width} - ${xTotalMargin}px)`;
        }

        if (contentResponsive) {
          s.minWidth = 'fit-content !important';
        }

        return s;
      }

      if (parentAxis === 'column') {
        s.flexGrow = 0;
        s.flexShrink = 1;
        s.flexBasis = 'auto';
      }

      if (widthUnit === 'px') {
        s.maxWidth = `${width}${widthUnit}`;
      }

      if (isFit(width) || isFit(widthUnit)) {
        // A fit-width table still must not grow to its full grid width.
        s.minWidth = isTable ? 0 : 'min-content';
        s.maxWidth = 'fit-content';

        if (!hasChildren) {
          s.maxWidth = `${DEFAULT_MIN_SIZE}px`;

          if (parentAxis === 'column') {
            s.minWidth = `${DEFAULT_MIN_SIZE}px`;
          } else {
            s.width = `${DEFAULT_MIN_SIZE}px`;
          }
        }
      }

      if (isFillWidth) {
        s.maxWidth = '100%';

        if (parentAxis === 'column') {
          s.flexGrow = 1;
          s.flexShrink = 100;
        } else {
          s.width = '100%';
        }

        if (!hasChildren) {
          s.minWidth = `${DEFAULT_MIN_SIZE}px`;
        }
      }

      if (xTotalMargin && s.width) {
        s.width = `calc(${s.width} - ${xTotalMargin}px)`;
      }

      if (contentResponsive) {
        s.minWidth = 'fit-content !important';
      }

      // The document editor owns its internal scrolling and must be able to
      // shrink with a configured container, even when its toolbar is wider.
      if (node.properties?.document_editor) s.minWidth = 0;

      return s;
    }
  );

  /**
   * Apply height styles
   */
  styles.apply(
    'container',
    [
      'height',
      'height_unit',
      'parent_axis',
      'external_padding_top',
      'external_padding_bottom',
      'padding_top',
      'padding_bottom',
      'overflow',
      'vertical_layout'
    ],
    (
      height: any,
      heightUnit: any,
      parentAxis: any,
      marginTop: any,
      marginBottom: any,
      paddingTop: any,
      paddingBottom: any,
      overflow: any,
      verticalLayout: any
    ) => {
      const s: any = {};
      const yTotalMargin = node.isElement
        ? paddingTop + paddingBottom
        : marginTop + marginBottom;

      s.minHeight = 'fit-content';
      s.height = 'auto';

      const isFillHeight = isFill(height) || isFill(heightUnit);

      if (!isFillHeight && verticalLayout) {
        // Apply vertical self-alignment
        const alignDirection =
          parentAxis === 'row' ? 'justifySelf' : 'alignSelf';
        s[alignDirection] = verticalLayout;
      }

      if (node.isElement) {
        s.flex = '0 1 auto';

        if (isFill(heightUnit)) {
          s.maxHeight = '100%';
          // A scrolling table has to GROW into the available space, not
          // merely cap at it: capping alone leaves the grid at its natural
          // height with empty space below. Only a table, though — every
          // other fill-height element (an image, a text block) has always
          // capped, and existing forms are laid out around that. gig's
          // parent_axis naming is inverted vs CSS — 'row' means the parent
          // stacks its children vertically, so height is the main axis there.
          if (isTableElement(node)) {
            if (parentAxis === 'row') {
              s.flex = '1 1 auto';
              s.minHeight = 0;
            } else {
              s.height = '100%';
            }
          }
        }

        if (isFit(heightUnit)) {
          s.maxHeight = 'fit-content';
        }

        if (heightUnit === '%') {
          s.height = '100%';
          s.maxHeight = `${height}${heightUnit}`;

          if (parentAxis === 'column') {
            s.height = `100%`;
          }
        }

        if (yTotalMargin && s.height === '100%' && heightUnit !== 'px') {
          s.height = `calc(100% - ${yTotalMargin}px)`;
        }

        return s;
      }

      if (parentAxis === 'row') {
        s.flexGrow = 0;
        s.flexShrink = 0;
        s.flexBasis = 'auto';
      }

      // Pixel containers
      if (heightUnit === 'px') {
        s.minHeight = `${height}${heightUnit}`;
        s.maxHeight = `max-content`;

        if (node.properties?.document_editor) {
          s.height = `${height}${heightUnit}`;
          s.maxHeight = `${height}${heightUnit}`;
          s.overflow = 'hidden';
        }

        if (!node.uuid && overflow) {
          if (overflow === 'scroll') overflow = 'auto';
          s.height = `${height}${heightUnit}`;
          s.maxHeight = `${height}${heightUnit}`;
          s.overflowY = overflow;
        }

        if (!hasChildren) {
          s.maxHeight = `${height}${heightUnit}`; // This is to enforce pixel heights on empty containers by not allowing them to expand past it
        }
      }

      // Fit containers
      if (isFit(height) || isFit(heightUnit)) {
        s.maxHeight = 'fit-content';

        // Only on the editor, apply a min height if there are no children to the fit container (node.uuid indicates that the node is from the editor)
        if (!hasChildren && node.uuid) {
          if (parentAxis === 'row') {
            s.minHeight = `${DEFAULT_MIN_SIZE}px`;
          } else {
            s.height = `${DEFAULT_MIN_SIZE}px`;
          }
        }
      }

      // Fill containers
      if (isFillHeight) {
        s.maxHeight = '100%';

        if (parentAxis === 'row') {
          s.flexGrow = 1;
        } else {
          s.alignSelf = 'stretch';
        }

        if (!hasChildren) {
          s.minHeight = `${DEFAULT_MIN_SIZE}px`;
        }

        if (node.properties?.document_editor) {
          // The document editor owns scrolling inside its viewport. Its slide
          // stage must not give a fill-height container an intrinsic minimum
          // that stretches the form beyond the available parent height.
          if (!node.parent) s.maxHeight = '100vh';
          s.minHeight = 0;
          s.overflow = 'hidden';
          if (parentAxis === 'row') {
            s.flexShrink = 1;
            s.flexBasis = 0;
          }
        }
      }

      if (yTotalMargin && s.height === '100%' && heightUnit !== 'px') {
        s.height = `calc(100% - ${yTotalMargin}px)`;
      }

      return s;
    }
  );

  /**
   * Apply empty root container styles
   */
  if (!node.parent && !hasChildren) {
    styles.apply(
      'container',
      ['height', 'width'],
      (height: any, width: any) => {
        const s: any = {};

        if (isFit(width)) s.minWidth = `${DEFAULT_MIN_SIZE}px`;
        if (isFit(height)) s.minHeight = `${DEFAULT_MIN_SIZE}px`;

        return s;
      }
    );
  }

  /**
   * Apply margin
   */
  styles.apply(
    'container',
    [
      'external_padding_top',
      'external_padding_right',
      'external_padding_bottom',
      'external_padding_left'
    ],
    (marginTop: any, marginRight: any, marginBottom: any, marginLeft: any) => {
      const s: any = {};

      s.marginTop = marginTop ?? 0;
      s.marginRight = marginRight ?? 0;
      s.marginBottom = marginBottom ?? 0;
      s.marginLeft = marginLeft ?? 0;

      return s;
    }
  );

  // Apply padding
  styles.apply(
    'container',
    ['padding_top', 'padding_right', 'padding_bottom', 'padding_left'],
    (
      paddingTop: any,
      paddingRight: any,
      paddingBottom: any,
      paddingLeft: any
    ) => {
      const s: any = {};
      const style = node.isElement ? 'margin' : 'padding';

      if (isNum(paddingTop)) s[`${style}Top`] = `${paddingTop}px`;
      if (isNum(paddingRight)) s[`${style}Right`] = `${paddingRight}px`;
      if (isNum(paddingBottom)) s[`${style}Bottom`] = `${paddingBottom}px`;
      if (isNum(paddingLeft)) s[`${style}Left`] = `${paddingLeft}px`;

      return s;
    }
  );

  // Apply visibility
  styles.apply('container', 'visibility', (visibility: any) => {
    const s: any = {};

    // Apply visibility depending on if the node is from the editor or hosted forms.
    // (node.uuid indicates that the node is from the editor)
    if (node.uuid) {
      s.opacity = visibility === 'hidden' ? '0.25' : '1';
    } else {
      s.display = visibility === 'hidden' ? 'none' : 'flex';
    }

    return s;
  });

  if (isSticky) applySticky(styles);

  /**
   * Apply root container styles
   */
  if (!node.parent) {
    styles.apply(
      'container',
      ['viewport', 'width', 'width_unit'],
      (_viewport: any, width: any, widthUnit: any) => {
        const vp = viewport || _viewport;
        const s: any = {};

        if (!isPx(widthUnit) && vp !== 'mobile') {
          s.boxSizing = 'content-box';
        }

        // The following styles allow Fill containers to shrink regardless of margin in their children on mobile viewport
        if (isFill(width)) {
          s.minWidth = 'auto';
          s.boxSizing = 'border-box';
        }

        return s;
      }
    );
  }

  return styles.getTarget('container', undefined, viewport === 'mobile');
};

export const getInnerContainerStyles = (
  node: any,
  rawNode: any | undefined,
  viewport: 'desktop' | 'mobile' | undefined, // Passed only by the editor, not hosted forms
  breakpoint: number
): ResponsiveStyles => {
  const hasChildren = node.children && node.children.length > 0;
  const styles = new ResponsiveStyles(
    rawNode ?? node,
    ['inner-container'],
    true,
    breakpoint
  );

  /**
   * Apply styles for when parent is the root without pixel dimensions
   */
  if (node.parent && !node.parent.parent && !node.isElement) {
    styles.apply(
      'inner-container',
      ['parent_height', 'viewport', 'height', 'height_unit'],
      (parentHeight: any, _viewport: any, height: any, heightUnit: any) => {
        const vp = viewport || _viewport;
        const s: any = {};

        if (!isPx(parentHeight) && heightUnit === 'px') {
          // Ensure to set `auto` if mobile to unset the desktop property
          s.minHeight = vp !== 'mobile' ? `${height}${heightUnit}` : 'auto';
        }

        return s;
      }
    );
  }

  /**
   * Apply height styles
   */
  styles.apply(
    'inner-container',
    ['height', 'height_unit', 'padding_top', 'padding_bottom'],
    (height: any, heightUnit: any, pt: any, pb: any) => {
      const s: any = {};

      if (heightUnit === 'px') {
        s.minHeight = node.properties?.document_editor
          ? 0
          : `${height - (pt ?? 0) - (pb ?? 0)}${heightUnit}`;
      }

      if (
        node.properties?.document_editor &&
        (isFill(height) || isFill(heightUnit))
      ) {
        s.minHeight = 0;
        s.maxHeight = '100%';
        s.overflow = 'hidden';
      }

      return s;
    }
  );

  /**
   * Apply grid styles
   */
  if (hasChildren) {
    // Apply flex direction
    styles.apply('inner-container', 'axis', (axis: any) => {
      return {
        flexDirection: axis === 'column' ? 'row' : 'column'
      };
    });

    // Apply gap
    styles.apply('inner-container', 'gap', (gap: any) => {
      if (gap !== null && gap !== undefined) {
        return {
          gap: `${gap}px`
        };
      }

      return {};
    });
  }

  // Apply alignment
  styles.apply(
    'inner-container',
    ['vertical_align', 'horizontal_align', 'axis'],
    (verticalAlign: any, horizontalAlign: any, axis: any) => {
      const s: any = {};

      if (axis === 'column') {
        s.alignItems = verticalAlign ?? 'flex-start';
        s.justifyContent = horizontalAlign ?? 'left';
      } else {
        s.alignItems = horizontalAlign ?? 'flex-start';
        s.justifyContent = verticalAlign ?? 'left';
      }

      return s;
    }
  );

  /**
   * Apply overflow styles
   */
  styles.apply(
    'inner-container',
    ['height_unit', 'overflow'],
    (heightUnit: any, overflow: any) => {
      const s: any = {};

      // A document editor fills its container with height: 100% and scrolls
      // inside itself, so its inner container must keep the pixel height.
      // Growing to content collapses the editor to its own minimum height.
      if (
        !node.uuid &&
        overflow &&
        heightUnit === 'px' &&
        !node.properties?.document_editor
      ) {
        s.minHeight = 'fit-content';
        s.height = 'max-content';
      }

      return s;
    }
  );

  return styles.getTarget('inner-container', undefined, viewport === 'mobile');
};
