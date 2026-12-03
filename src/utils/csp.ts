// Content-Security-Policy nonce support.
//
// Hosts with a strict CSP (no 'unsafe-inline') pass their per-request nonce via
// `init(sdkKey, { cspNonce })`, before the first Feathery component renders.
// Every <script>, <style> and stylesheet <link> the SDK creates at runtime —
// including the tags inside custom component iframes and Quik documents, which
// are `srcdoc` documents and so inherit the host page's policy, the form's
// custom head code and custom HTML, and the GA/GTM/Stripe loaders — gets that
// nonce so the browser lets it run. Inline event handlers (onclick="…") can't
// be nonced and still need the host's policy to allow them.
//
// Kept in its own module (not init.ts) so low-level utilities can read it
// without an import cycle through init.

// CSP nonces are base64 / base64url values. Anything else is rejected rather
// than escaped, since the nonce is interpolated into the custom component
// iframe's HTML.
const NONCE_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/;

let cspNonce = '';
const listeners = new Set<() => void>();

// Webpack's runtime reads this when it creates <script> tags for lazy chunks
// (the UMD build's field chunks, or a host that bundles the ESM build with
// webpack). Outside webpack the free variable doesn't exist and the assignment
// throws in strict mode, which is fine to ignore.
// eslint-disable-next-line camelcase, @typescript-eslint/no-unused-vars
declare let __webpack_nonce__: string | undefined;

function setWebpackNonce(nonce: string): void {
  try {
    // eslint-disable-next-line camelcase, @typescript-eslint/no-unused-vars
    __webpack_nonce__ = nonce;
  } catch {
    // Not bundled by webpack
  }
}

export function isValidCspNonce(nonce: string): boolean {
  return NONCE_PATTERN.test(nonce);
}

export function setCspNonce(nonce: string | undefined): void {
  storeCspNonce(nonce);
  listeners.forEach((listener) => listener());
}

function storeCspNonce(nonce: string | undefined): void {
  if (!nonce) {
    cspNonce = '';
    return;
  }
  if (!isValidCspNonce(nonce)) {
    console.warn(
      'Feathery: ignoring cspNonce — expected a base64 or base64url value'
    );
    cspNonce = '';
    return;
  }
  cspNonce = nonce;
  setWebpackNonce(nonce);
}

/** For useSyncExternalStore: re-render when init() sets the nonce late. */
export function subscribeCspNonce(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCspNonce(): string {
  return cspNonce;
}

/** Sets the configured nonce on a script/style/link element, if there is one. */
export function applyCspNonce<T extends HTMLElement>(el: T): T {
  if (cspNonce) el.setAttribute('nonce', cspNonce);
  return el;
}

const NONCEABLE_SELECTOR = 'script, style, link[rel~="stylesheet"]';

/**
 * Sets the nonce on every script/style/stylesheet link under `root` — for
 * parsed HTML (custom head code, custom HTML elements, Quik documents) before
 * it's inserted. This trusts form-config HTML the way the host trusts the SDK;
 * it must not run on HTML that end-user values were substituted into (see
 * renderCustomHtml).
 */
export function applyCspNonceToTree(
  root: ParentNode,
  shouldNonce: (el: Element) => boolean = () => true
): void {
  if (!cspNonce) return;
  root.querySelectorAll(NONCEABLE_SELECTOR).forEach((el) => {
    if (shouldNonce(el)) el.setAttribute('nonce', cspNonce);
  });
}

/** ` nonce="…"` for HTML strings, or '' when no nonce is configured. */
export function cspNonceAttr(): string {
  return cspNonce ? ` nonce="${cspNonce}"` : '';
}
