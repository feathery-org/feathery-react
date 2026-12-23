import React from 'react';

const SIZE = 16;
const DEFAULT_COLOR = '#D1D5DB';
const DEFAULT_SELECTED_COLOR = '#9ca3af';

/**
 * Radio dot or checkbox shown at the start of a button group option. It only
 * reflects the option's selected state; the option itself handles clicks and
 * keyboard input.
 */
export default function OptionIndicator({
  type,
  selected,
  styles,
  alignTop = false
}: {
  type: 'radio' | 'checkbox';
  selected: boolean;
  styles: any;
  // Line up with the first text line in card-style options; centre otherwise
  alignTop?: boolean;
}) {
  const radio = type === 'radio';

  return (
    <span
      aria-hidden='true'
      data-feathery-option-indicator={type}
      data-selected={selected || undefined}
      css={{
        flexShrink: 0,
        alignSelf: alignTop ? 'flex-start' : 'center',
        boxSizing: 'border-box',
        width: `${SIZE}px`,
        height: `${SIZE}px`,
        marginTop: alignTop ? '0.15em' : 0,
        marginInlineEnd: '10px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radio ? '50%' : '4px',
        borderStyle: 'solid',
        borderWidth: radio && selected ? '5px' : '1.5px',
        // The selected color (mobile override included) sets `color`, which
        // the border and a checked box's fill follow
        color: selected ? DEFAULT_SELECTED_COLOR : DEFAULT_COLOR,
        ...(selected ? styles.getTarget('indicatorSelected') : {}),
        borderColor: 'currentColor',
        // The centre shows the option's own background, so it suits light
        // and dark themes alike
        backgroundColor: !radio && selected ? 'currentColor' : 'transparent',
        transition: '0.15s ease all',
        pointerEvents: 'none',
        ...styles.getTarget(alignTop ? 'indicatorLayoutTop' : 'indicatorLayout')
      }}
    >
      {!radio && selected && (
        <svg
          width='10'
          height='10'
          viewBox='0 0 24 24'
          fill='none'
          // White reads on any indicator color the box is filled with
          stroke='#ffffff'
          strokeWidth='3.5'
          strokeLinecap='round'
          strokeLinejoin='round'
        >
          <polyline points='20 6 9 17 4 12' />
        </svg>
      )}
    </span>
  );
}
