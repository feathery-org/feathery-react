import {
  applyCspNonce,
  applyCspNonceToTree,
  cspNonceAttr,
  getCspNonce,
  setCspNonce,
  subscribeCspNonce
} from '../csp';
import { createTemplate } from '../../elements/fields/CustomField/template';
import { dynamicImport } from '../../integrations/utils';
import { ensureSpinnerStyles } from '../../elements/components/Spinner';
import { initializeTagManager } from '../../integrations/googleTagManager';
import { initState } from '../init';
import { installStripe } from '../../integrations/stripe';

describe('CSP nonce', () => {
  afterEach(() => setCspNonce(undefined));

  it('leaves elements and templates untouched when no nonce is configured', () => {
    const script = applyCspNonce(document.createElement('script'));

    expect(script.hasAttribute('nonce')).toBe(false);
    expect(cspNonceAttr()).toBe('');
    expect(createTemplate('export default () => null', '', 'el')).not.toContain(
      'nonce='
    );
  });

  it('sets the nonce on created elements', () => {
    setCspNonce('abc123+/=');

    const style = applyCspNonce(document.createElement('style'));

    expect(style.getAttribute('nonce')).toBe('abc123+/=');
  });

  it('nonces every script and style tag in the custom component iframe', () => {
    setCspNonce('r4nd0m_-Nonce');

    const html = createTemplate(
      "import x from 'lodash';\nexport default () => null",
      '',
      'el'
    );

    const tags = html.match(/<(script|style)\b[^>]*>/g) ?? [];
    expect(tags).toHaveLength(4); // babel, style, importmap, module
    tags.forEach((tag) => expect(tag).toContain('nonce="r4nd0m_-Nonce"'));
  });

  it('rejects values that could break out of the nonce attribute', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    setCspNonce('x" onload="alert(1)');

    expect(getCspNonce()).toBe('');
    expect(cspNonceAttr()).toBe('');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('nonces script, style and stylesheet tags in parsed HTML', () => {
    setCspNonce('n1');
    const doc = new DOMParser().parseFromString(
      '<script>1</script><style>a{}</style><link rel="stylesheet" href="x.css"><link rel="icon" href="i.png"><div></div>',
      'text/html'
    );

    applyCspNonceToTree(doc);

    expect(doc.querySelectorAll('[nonce="n1"]')).toHaveLength(3);
    expect(doc.querySelector('link[rel="icon"]')?.hasAttribute('nonce')).toBe(
      false
    );
  });

  it('resolves instead of rejecting when a nonced script fails to load', async () => {
    setCspNonce('n2');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const promise = dynamicImport('https://example.com/blocked.js');
    const script = document.head.querySelector<HTMLScriptElement>(
      'script[src="https://example.com/blocked.js"]'
    );
    expect(script?.getAttribute('nonce')).toBe('n2');
    script?.onerror?.(new Event('error'));

    await expect(promise).resolves.toEqual([undefined]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('recreates the spinner keyframes tag once a nonce is set', () => {
    ensureSpinnerStyles();
    expect(
      document.getElementById('feathery-spinner-styles')?.hasAttribute('nonce')
    ).toBe(false);

    setCspNonce('n3');
    ensureSpinnerStyles();

    const tags = document.querySelectorAll('#feathery-spinner-styles');
    expect(tags).toHaveLength(1);
    expect(tags[0].getAttribute('nonce')).toBe('n3');
  });

  it('loads GTM through a nonced tag instead of inline snippets', () => {
    setCspNonce('n4');
    initState.sdkKey = 'test-key';

    initializeTagManager({ api_key: 'GTM-TEST' });

    const scripts = Array.from(document.head.querySelectorAll('script'));
    const gtm = scripts.find((s) => s.src.includes('gtm.js?id=GTM-TEST'));
    expect(gtm?.getAttribute('nonce')).toBe('n4');
    expect(scripts.filter((s) => !s.src && s.textContent)).toHaveLength(0);
    expect((window as any).dataLayer).toEqual(
      expect.arrayContaining([expect.objectContaining({ event: 'gtm.js' })])
    );
  });

  it('notifies subscribers when the nonce is set after render', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeCspNonce(listener);

    setCspNonce('n5');
    unsubscribe();
    setCspNonce(undefined);

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("doesn't add a second Stripe.js when the host already loads one", () => {
    setCspNonce('n6');
    const hostScript = document.createElement('script');
    hostScript.src = 'https://js.stripe.com/v3/';
    document.head.appendChild(hostScript);

    installStripe({ metadata: { client_key: 'pk_test' } });

    expect(
      document.querySelectorAll('script[src^="https://js.stripe.com"]')
    ).toHaveLength(1);
    hostScript.remove();
  });
});
