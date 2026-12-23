import type { PartStyles } from './contract';
import { applyCspNonce } from '../utils/csp';
import { featheryDoc } from '../utils/browser';

const NATIVE_STATES = ['hover', 'focus', 'active', 'disabled'];

function stateSelectors(selector: string, state: string): string {
  if (state === 'base') return selector;
  const attr = `${selector}[data-${state}]`;
  return NATIVE_STATES.includes(state) ? `${selector}:${state}, ${attr}` : attr;
}

// Values come from the dashboard's style panel, but a stray brace or
// semicolon must not be able to close the rule and start another.
const UNSAFE_CSS = /[{};<>]/;
const NAME = /^[\w-]+$/;

function declarations(values: Record<string, string>): string[] {
  const lines = Object.entries(values ?? {})
    .filter(
      ([prop, value]) =>
        value !== '' &&
        value != null &&
        /^[a-z-]+$/.test(prop) &&
        !UNSAFE_CSS.test(String(value))
    )
    .map(([prop, value]) => `  ${prop}: ${value};`);
  if (values?.['border-width']) lines.push('  border-style: solid;');
  return lines;
}

/** One instance's stylesheet from its saved part styles. */
export function compilePartStyles(
  instanceId: string,
  partStyles: PartStyles | undefined
): string {
  const rules: string[] = [];
  Object.entries(partStyles ?? {}).forEach(([part, states]) => {
    Object.entries(states ?? {}).forEach(([state, values]) => {
      if (!NAME.test(part) || !NAME.test(state)) return;
      const lines = declarations(values);
      if (!lines.length) return;
      const selector = `[data-el="${instanceId.replace(
        /[^\w-]/g,
        ''
      )}"] [data-part="${part}"]`;
      rules.push(
        `${stateSelectors(selector, state)} {\n${lines.join('\n')}\n}`
      );
    });
  });
  return rules.join('\n');
}

/** Author CSS, scoped (native nesting) so it cannot touch other elements. */
export function scopeDefinitionCss(
  key: string,
  version: number | string,
  css: string
): string {
  return css?.trim() ? `[data-element="${key}@${version}"] {\n${css}\n}` : '';
}

// The label and error the platform draws. :where() keeps these at zero
// specificity so part styles and author CSS always win.
const CHROME_CSS = `:where([data-element] > [data-chrome] > [data-part="label"]) { display: block; margin-bottom: 4px; }
:where([data-element] > [data-chrome] > [data-part="error"]) { margin: 4px 0 0; color: #c0392b; font-size: 0.85em; }
:where([data-element] > [data-chrome] > [data-help]) { margin: 0 0 4px; opacity: 0.7; font-size: 0.85em; }
:where([data-element] [data-required]) { color: #c0392b; }`;

const CHROME_STYLE_ID = 'chrome';
const sheets: Record<string, { tag: HTMLStyleElement; users: number }> = {};

/**
 * Keeps one <style> in the document head per id while anything uses it.
 * Returns the release function.
 */
function acquireSheet(id: string, css: string): () => void {
  const doc = featheryDoc();
  if (!doc.head) return () => {};
  let sheet = sheets[id];
  if (!sheet) {
    const tag = applyCspNonce(doc.createElement('style')) as HTMLStyleElement;
    tag.setAttribute('data-feathery-element-style', id);
    doc.head.appendChild(tag);
    sheet = sheets[id] = { tag, users: 0 };
  }
  // A draft preview rebuilds the same key@version with new CSS
  if (sheet.tag.textContent !== css) sheet.tag.textContent = css;
  sheet.users += 1;
  return () => {
    sheet.users -= 1;
    if (sheet.users > 0) return;
    sheet.tag.remove();
    delete sheets[id];
  };
}

/** The definition version's scoped CSS plus the shared field chrome rules. */
export function acquireDefinitionStyles(
  key: string,
  version: number | string,
  css: string
): () => void {
  const releaseChrome = acquireSheet(CHROME_STYLE_ID, CHROME_CSS);
  const scoped = scopeDefinitionCss(key, version, css);
  const releaseDefinition = scoped
    ? acquireSheet(`${key}@${version}`, scoped)
    : () => {};
  return () => {
    releaseDefinition();
    releaseChrome();
  };
}
