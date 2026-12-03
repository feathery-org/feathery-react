import React, { memo } from 'react';
import { featheryDoc, runningInClient } from '../../utils/browser';
import { applyCspNonce, getCspNonce } from '../../utils/csp';

const keyframes = {
  '@keyframes feathery-spinner-rotate': {
    to: { transform: 'rotate3d(0, 0, 1, 360deg)' }
  },
  '@keyframes feathery-spinner-arc': {
    from: { 'stroke-dasharray': '0 150', 'stroke-dashoffset': 0 },
    to: { 'stroke-dasharray': '250 150', 'stroke-dashoffset': -140 }
  }
};

const keyframesCSS = Object.entries(keyframes)
  .map(([selector, rules]) => {
    const ruleSet = Object.entries(rules)
      .map(([key, properties]) => {
        const propertySet = Object.entries(properties)
          .map(([property, value]) => `${property}:${value}`)
          .join(';');
        return `${key} { ${propertySet} }`;
      })
      .join('');
    return `${selector} { ${ruleSet} }`;
  })
  .join('');

const SPINNER_STYLE_ID = 'feathery-spinner-styles';

// Inject keyframes into the DOM without using styled-components. Done on first
// render rather than at import so the tag picks up the CSP nonce from init().
export function ensureSpinnerStyles(): void {
  if (!runningInClient()) return;
  const doc = featheryDoc();
  const existing = doc.getElementById(SPINNER_STYLE_ID);
  // Recreate a tag made before init() set the nonce
  // (Browsers hide the nonce attribute after insertion; the property keeps it.)
  const existingNonce =
    existing?.nonce ?? existing?.getAttribute('nonce') ?? '';
  if (existing && existingNonce === getCspNonce()) return;
  existing?.remove();
  const styleElement = applyCspNonce(doc.createElement('style'));
  styleElement.id = SPINNER_STYLE_ID;
  styleElement.textContent = keyframesCSS;
  doc.head.appendChild(styleElement);
}

function FeatherySpinner() {
  ensureSpinnerStyles();
  const spinnerSize = 4;
  const lineColor = '#333849';
  const lineAlpha = 1;
  const ringColor = '#DBDFE8';
  const ringAlpha = 1;
  const ringSize = 2;
  return (
    <svg
      viewBox='0 0 50 50'
      style={{
        fontSize: `calc(${spinnerSize} * 1em)`,
        width: '1em',
        height: '1em',
        maxWidth: '100%',
        maxHeight: '100%',
        borderRadius: '50%'
      }}
    >
      <circle
        style={{
          fill: 'none',
          stroke: ringColor,
          strokeWidth: ringSize,
          opacity: ringAlpha
        }}
        cx='25'
        cy='25'
        r='22.5'
      />
      <circle
        style={{
          fill: 'none',
          stroke: lineColor,
          strokeWidth: ringSize,
          opacity: lineAlpha,
          strokeLinecap: 'round',
          transformOrigin: '50% 50%',
          transform: 'rotate3d(0, 0, 1, 0deg)',
          animation:
            '2156ms feathery-spinner-arc ease-in-out infinite, 1829ms feathery-spinner-rotate linear infinite'
        }}
        cx='25'
        cy='25'
        r='22.5'
      />
    </svg>
  );
}

export default memo(FeatherySpinner);
