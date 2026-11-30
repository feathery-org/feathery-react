// Content-Security-Policy nonce support.
//
// Hosts with a strict CSP (no 'unsafe-inline') pass their per-request nonce via
// `init(sdkKey, { cspNonce })`. Every <script>, <style> and stylesheet <link>
// the SDK creates at runtime — including the tags inside custom component
// iframes, which are `srcdoc` documents and so inherit the host page's policy —
// gets that nonce so the browser lets it run.
//
// Kept in its own module (not init.ts) so low-level utilities can read it
// without an import cycle through init.

// CSP nonces are base64 / base64url values. Anything else is rejected rather
// than escaped, since the nonce is interpolated into the custom component
// iframe's HTML.
const NONCE_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/;

let cspNonce = '';

export function isValidCspNonce(nonce: string): boolean {
  return NONCE_PATTERN.test(nonce);
}

export function setCspNonce(nonce: string | undefined): void {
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
}

export function getCspNonce(): string {
  return cspNonce;
}

/** Sets the configured nonce on a script/style/link element, if there is one. */
export function applyCspNonce<T extends HTMLElement>(el: T): T {
  if (cspNonce) el.setAttribute('nonce', cspNonce);
  return el;
}

/** ` nonce="…"` for HTML strings, or '' when no nonce is configured. */
export function cspNonceAttr(): string {
  return cspNonce ? ` nonce="${cspNonce}"` : '';
}
