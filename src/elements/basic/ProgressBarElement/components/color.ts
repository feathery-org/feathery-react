/**
 * A builder color as CSS, or undefined when unset. Builder colors are hex
 * without '#', but a '#'-prefixed value or 'transparent' passes through.
 */
export const hex = (color?: string) =>
  !color
    ? undefined
    : color === 'transparent' || color.startsWith('#')
    ? color
    : `#${color}`;
