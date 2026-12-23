import { authState } from '../auth/authState';
import { featheryWindow } from '../utils/browser';
import { applyCspNonce, getCspNonce } from '../utils/csp';
import { fieldValues, initInfo } from '../utils/init';
import type FeatheryClient from '../utils/featheryClient';

const IMPORTED_URLS = new Set();

let gtmInitialized = false;
let gtmModule: any = null;
let gaModule: any = null;
let rudderModule: any = null;

export function dynamicImport(
  dependencies: any,
  parallel = true,
  force = false
): any {
  if (typeof dependencies === 'string') dependencies = [dependencies];

  const newDependencies: string[] = [];
  dependencies.forEach((d: any) => {
    let dup = IMPORTED_URLS.has(d);

    if (dup && force) {
      const base = d;
      let counter = 1;
      while (dup) {
        d = `${base}?version=${counter}`;
        dup = IMPORTED_URLS.has(d);
        counter++;
      }
    }

    if (!dup) {
      IMPORTED_URLS.add(d);
      newDependencies.push(d);
    }
  });
  if (newDependencies.length === 0) return Promise.resolve();

  // scriptjs can't set a nonce on the tags it creates, so a strict CSP without
  // 'strict-dynamic' would block them. Load them ourselves in that case.
  if (getCspNonce()) {
    return parallel
      ? Promise.all(newDependencies.map(loadNoncedScript))
      : newDependencies.reduce<Promise<unknown>>(
          (prev, url) => prev.then(() => loadNoncedScript(url)),
          Promise.resolve()
        );
  }

  if (!global.scriptjsLoadPromise) {
    global.scriptjsLoadPromise = import(
      /* webpackChunkName: "scriptjs" */ 'scriptjs'
    );
  }

  if (parallel) {
    return new Promise((resolve) => {
      global.scriptjsLoadPromise.then(($script: any) => {
        $script.default(newDependencies, (lib: any) => {
          resolve(lib);
        });
      });
    });
  } else {
    return new Promise((resolve) => {
      global.scriptjsLoadPromise.then(($script: any) => {
        $script.default.order(newDependencies, resolve);
      });
    });
  }
}

// Resolves on error too, like scriptjs: callers check for the global they
// need, and an ad-blocked integration mustn't fail session init.
function loadNoncedScript(url: string): Promise<void> {
  return new Promise((resolve) => {
    const doc = featheryWindow().document;
    const script = applyCspNonce(doc.createElement('script'));
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      // Allow a later call to retry instead of treating the URL as loaded
      IMPORTED_URLS.delete(url);
      console.warn(`Feathery: failed to load script ${url}`);
      resolve();
    };
    doc.head.appendChild(script);
  });
}

export async function initializeIntegrations(
  integs: Record<string, any>,
  featheryClient: FeatheryClient
) {
  if (!integs) return;

  const tasks: Promise<any>[] = [];

  if (integs.argyle) {
    tasks.push(
      import('./argyle').then(({ installArgyle }) => installArgyle(true))
    );
  }
  if (integs.plaid) {
    tasks.push(
      import('./plaid').then(({ installPlaid }) => installPlaid(true))
    );
  }
  if (integs.firebase) {
    tasks.push(
      import('./firebase').then(({ installFirebase }) =>
        installFirebase(integs.firebase)
      )
    );
  }
  if (integs.stripe) {
    tasks.push(
      import('./stripe').then(({ installStripe }) =>
        installStripe(integs.stripe)
      )
    );
  }
  if (integs.segment) {
    tasks.push(
      import('./segment').then(({ installSegment }) =>
        installSegment(integs.segment)
      )
    );
  }
  if (integs['google-analytics']) {
    tasks.push(
      import('./googleAnalytics').then((mod) => {
        gaModule = mod;
        return mod.installGoogleAnalytics(integs['google-analytics']);
      })
    );
  }
  if (integs.heap) {
    tasks.push(
      import('./heap').then(({ installHeap }) => installHeap(integs.heap))
    );
  }
  if (integs.amplitude) {
    tasks.push(
      import('./amplitude').then(({ installAmplitude }) =>
        installAmplitude(integs.amplitude)
      )
    );
  }
  if (integs.mixpanel) {
    tasks.push(
      import('./mixpanel').then(({ installMixpanel }) =>
        installMixpanel(integs.mixpanel)
      )
    );
  }
  if (integs['intercom-embedded']) {
    tasks.push(
      import('./intercom').then(({ installIntercom }) =>
        installIntercom(integs['intercom-embedded'])
      )
    );
  }
  if (integs.rudderstack) {
    tasks.push(
      import('./rudderstack').then((mod) => {
        rudderModule = mod;
        return mod.installRudderStack(integs.rudderstack);
      })
    );
  }
  if (integs.persona) {
    tasks.push(
      import('./persona').then(({ installPersona }) =>
        installPersona(integs.persona)
      )
    );
  }
  if (integs.alloy) {
    tasks.push(
      import('./alloy').then(({ installAlloy }) => installAlloy(integs.alloy))
    );
  }
  if (integs.trustedform) {
    tasks.push(
      import('./trustedform').then(({ installTrustedForm }) =>
        installTrustedForm(integs.trustedform, featheryClient.formKey)
      )
    );
  }

  await Promise.all(tasks);

  const gtm = integs['google-tag-manager'];
  if (gtm) {
    const [{ initializeTagManager }, tagManagerMod] = await Promise.all([
      import('./googleTagManager'),
      import('react-gtm-module')
    ]);
    gtmModule = tagManagerMod.default ?? tagManagerMod;
    initializeTagManager(gtm);
    gtmInitialized = true;
  }
  if (integs.firebase) {
    authState.authFormKey = featheryClient.formKey;
    const { default: Auth } = await import(
      '../auth/internal/AuthIntegrationInterface'
    );
    return Auth.inferLoginOnLoad(featheryClient);
  }
}

export interface ActionData {
  pmField?: any;
  triggerElement?: any;
  triggerElementType?: 'button' | 'container';
  client: any;
  formattedFields?: any;
  updateFieldValues: any;
  integrationData: any;
  targetElement?: any;
}

// Restrict a field-data payload to a configured subset of field keys.
// An empty or absent selection means "send all fields" (the default behavior).
export const filterTrackedFields = <T>(
  fields: Record<string, T>,
  selectedKeys?: string[]
): Record<string, T> => {
  if (!selectedKeys?.length) return fields;
  return selectedKeys.reduce((acc, key) => {
    if (key in fields) acc[key] = fields[key];
    return acc;
  }, {} as Record<string, T>);
};

export function trackEvent(
  integrations: any,
  title: string,
  stepId: string,
  formName: string,
  fieldData?: any
) {
  const metadata: Record<string, string> = {
    formName,
    userId: initInfo().userId ?? ''
  };
  if (stepId) metadata.stepId = stepId;

  // Google Tag Manager
  if (gtmInitialized && gtmModule?.initialized) {
    let gtmData = { ...metadata };
    if (fieldData?.['google-tag-manager'])
      gtmData = { ...gtmData, ...fieldData['google-tag-manager'] };
    gtmModule.dataLayer({ dataLayer: { ...gtmData, event: title } });
  }
  // RudderStack
  if (rudderModule?.rudderStackInstalled) {
    const rudderData: Record<string, any> = { ...metadata };
    if (title === 'FeatheryFormComplete') rudderData.fieldData = fieldValues;
    rudderModule.trackRudderEvent(title, rudderData, integrations?.rudderstack);
  }
  // Google Analytics
  if (gaModule?.gaInstalled) gaModule.trackGAEvent(formName, title, stepId);
  // Segment
  if (featheryWindow().analytics) {
    const segmentData: any = { ...metadata };
    // Only include userId when identify_user is enabled and userId is non-empty
    if (!integrations?.segment?.metadata?.identify_user || !segmentData.userId)
      delete segmentData.userId;
    if (fieldData?.segment) segmentData.submittedData = fieldData.segment;
    try {
      featheryWindow().analytics.track(title, segmentData);
    } catch (error) {
      console.error(
        `Feathery: Segment integration failed to send event "${title}"`,
        error
      );
    }
  }

  const amplitudeData: any = { ...metadata };
  if (fieldData?.amplitude) amplitudeData.submittedData = fieldData.amplitude;
  if (featheryWindow().amplitude)
    featheryWindow().amplitude.track(title, amplitudeData);

  if (featheryWindow().mixpanel)
    featheryWindow().mixpanel.track(title, metadata);
}
