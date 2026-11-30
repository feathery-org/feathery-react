import {
  replaceTextVariables,
  TEXT_VARIABLE_PATTERN
} from '../../../elements/components/TextNodes';
import { featheryDoc } from '../../../utils/browser';
import { applyCspNonceToTree, getCspNonce } from '../../../utils/csp';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

/**
 * The live HTML for a custom HTML element, with {{variables}} filled in.
 *
 * With a CSP nonce set, the nonce marks the form author's scripts and styles
 * as trusted, so it's applied to the template before substitution and only to
 * tags with no {{variables}} in them: a field value (typed or prefilled from a
 * URL param) inside a script could still inject code even if escaped. The
 * values are HTML-escaped so they can't add tags of their own. Without a
 * nonce, behavior is unchanged.
 */
export function renderCustomHtml(template: string): string {
  if (!getCspNonce()) return replaceTextVariables(template);

  const container = featheryDoc().createElement('template');
  container.innerHTML = template;
  applyCspNonceToTree(
    container.content,
    (el) => !el.outerHTML.match(TEXT_VARIABLE_PATTERN)
  );
  return container.innerHTML.replace(
    TEXT_VARIABLE_PATTERN,
    (variable: string) =>
      escapeHtml(String(replaceTextVariables(variable) ?? ''))
  );
}
