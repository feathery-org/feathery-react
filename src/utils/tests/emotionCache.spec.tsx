import { act, render } from '@testing-library/react';
import { FeatheryCacheProvider } from '../emotionCache';
import { setCspNonce } from '../csp';

function Styled() {
  return <div css={{ color: 'rgb(1, 2, 3)' }}>styled</div>;
}

describe('FeatheryCacheProvider', () => {
  afterEach(() => setCspNonce(undefined));

  it('re-inserts styles with the nonce when init() sets it after render', () => {
    render(
      <FeatheryCacheProvider>
        <Styled />
      </FeatheryCacheProvider>
    );
    const nonced = () =>
      Array.from(
        document.querySelectorAll('style[data-emotion^="feathery"]')
      ).filter((tag) => tag.getAttribute('nonce') === 'late1');
    expect(nonced()).toHaveLength(0);

    act(() => setCspNonce('late1'));

    expect(nonced().length).toBeGreaterThan(0);
  });
});
