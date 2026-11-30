import {
  applyCspNonce,
  cspNonceAttr,
  getCspNonce,
  setCspNonce
} from '../csp';
import { createTemplate } from '../../elements/fields/CustomField/template';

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
});
