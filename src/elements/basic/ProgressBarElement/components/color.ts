/** A builder color (hex without '#') as CSS, or undefined when unset */
export const hex = (color?: string) => (color ? `#${color}` : undefined);
