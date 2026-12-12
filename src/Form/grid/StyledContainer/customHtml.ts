import {
  replaceTextVariables,
  TEXT_VARIABLE_PATTERN
} from '../../../elements/components/TextNodes';
import { featheryDoc } from '../../../utils/browser';
import { applyCspNonceToTree } from '../../../utils/csp';

const TEXT_NODE = 3;
const SHOW_ELEMENT_AND_TEXT = 0x1 | 0x4; // NodeFilter.SHOW_ELEMENT | SHOW_TEXT

function hasVariable(text: string): boolean {
  return text.match(TEXT_VARIABLE_PATTERN) !== null;
}

function substitute(text: string, repeat?: number): string {
  return text.replace(TEXT_VARIABLE_PATTERN, (variable: string) =>
    String(replaceTextVariables(variable, repeat) ?? '')
  );
}

/**
 * The live DOM for a custom HTML element when a CSP nonce is set.
 *
 * The nonce marks the form author's scripts and styles as trusted, so the
 * author's template is parsed once, the nonce goes on tags that contain no
 * {{variables}} (a field value inside a script could inject code however it's
 * escaped), and only then are values filled in — through text node data and
 * attribute values, never by re-parsing HTML. A value therefore can't add
 * tags or attributes, or move a tag boundary. Attribute names are left alone.
 * Parsed with createContextualFragment so the author's scripts still run when
 * the fragment is inserted. Inside a repeating container, `repeat` resolves
 * each {{variable}} to that row's value.
 */
export function createCustomHtmlFragment(
  template: string,
  repeat?: number
): DocumentFragment {
  const doc = featheryDoc();
  const fragment = doc.createRange().createContextualFragment(template);
  applyCspNonceToTree(fragment, (el) => !hasVariable(el.outerHTML));

  const walker = doc.createTreeWalker(fragment, SHOW_ELEMENT_AND_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === TEXT_NODE) {
      const text = node as Text;
      if (hasVariable(text.data)) text.data = substitute(text.data, repeat);
      continue;
    }
    const el = node as Element;
    Array.from(el.attributes).forEach((attr) => {
      if (hasVariable(attr.value))
        el.setAttribute(attr.name, substitute(attr.value, repeat));
    });
  }
  return fragment;
}
