import ReactGA from 'react-ga4';
import { getCspNonce } from '../utils/csp';

export let gaInstalled = false;

export function installGoogleAnalytics(gaConfig: any) {
  if (gaConfig && !gaInstalled) {
    gaInstalled = true;
    ReactGA.initialize(gaConfig.metadata.api_key, {
      nonce: getCspNonce() || undefined
    });
  }

  return Promise.resolve();
}

export function trackGAEvent(category: string, action: string, label: string) {
  ReactGA.event({ category, action, label });
}
