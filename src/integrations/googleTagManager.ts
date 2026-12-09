import TagManager from 'react-gtm-module';
import { initInfo } from '../utils/init';
import { applyCspNonce, getCspNonce } from '../utils/csp';
import { featheryDoc, featheryWindow } from '../utils/browser';

// react-gtm-module injects inline snippets it can't nonce, so under a nonce
// CSP do what the snippet does with a nonced external tag instead.
function loadNoncedTagManager(gtmId: string, dataLayer: Record<string, any>) {
  const win = featheryWindow() as any;
  win.dataLayer = win.dataLayer || [];
  win.dataLayer.push(dataLayer);
  win.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });

  const doc = featheryDoc();
  const script = applyCspNonce(doc.createElement('script'));
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(
    gtmId
  )}`;
  doc.head.insertBefore(script, doc.head.firstChild);
}

export function initializeTagManager(gtmConfig: any) {
  // @ts-expect-error TS(2551): Property 'initialized' does not exist on type '{ d... Remove this comment to see the full error message
  if (!TagManager.initialized) {
    // @ts-expect-error TS(2551): Property 'initialized' does not exist on type '{ d... Remove this comment to see the full error message
    TagManager.initialized = true;
    const dataLayer = { userId: initInfo().userId };
    if (getCspNonce()) {
      loadNoncedTagManager(gtmConfig.api_key, dataLayer);
      return;
    }
    TagManager.initialize({ gtmId: gtmConfig.api_key, dataLayer });
  }
}
