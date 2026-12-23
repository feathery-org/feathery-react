import { apiFetch } from '@feathery/client-utils';
import { API_URL, CDN_URL } from '../utils/featheryClient/urls';
import { initState } from '../utils/init';
import {
  resolveSecret,
  withActiveRequestFormKey,
  withLinkRequestHeaders
} from '../utils/accessLinkRequest';
import { runningInClient } from '../utils/browser';

interface PrefetchEntry {
  url: string;
  promise: Promise<Response | undefined>;
}

const inFlightSchemaFetches = new Map<string, PrefetchEntry>();

let formRuntimePromise: Promise<typeof import('../Form')> | null = null;

function encodeSimpleParams(params: Record<string, any>): string {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`
    )
    .join('&');
}

/**
 * Loads the Stage 2 Form Renderer & Runtime chunk. Deduplicated so parallel
 * forms share a single chunk download.
 */
export function loadFormRuntime(): Promise<typeof import('../Form')> {
  if (!formRuntimePromise) {
    formRuntimePromise = import('../Form').catch((err) => {
      formRuntimePromise = null;
      throw err;
    });
  }
  return formRuntimePromise;
}

/**
 * Stage 1 Parallel Bootstrap:
 * Fires the CDN/API schema HTTP request IMMEDIATELY in parallel with
 * downloading the Stage 2 Form Runtime JS chunk, eliminating any serial
 * waterfall between JS download and form schema TTFB.
 */
export function startFormBootstrap(options: {
  formId: string;
  draft?: boolean;
  bypassCDN?: boolean;
  language?: string;
  secret?: string;
}): Promise<typeof import('../Form')> {
  const runtimePromise = loadFormRuntime();

  if (!runningInClient() || !options.formId) return runtimePromise;
  const { sdkKey, formSchemas, language: globalLanguage, theme } = initState;
  if (!sdkKey || initState.authenticationError) return runtimePromise;
  if (!options.language && options.formId in formSchemas) return runtimePromise;

  const hasSecret = Boolean(
    options.secret?.trim() || resolveSecret(options.formId)
  );
  const baseURL = options.bypassCDN || hasSecret ? API_URL : CDN_URL;
  const params = encodeSimpleParams({
    form_key: options.formId,
    draft: Boolean(options.draft),
    theme: theme || ''
  });
  const url = `${baseURL}panel/v20/?${params}`;

  if (!inFlightSchemaFetches.has(url)) {
    const headers: Record<string, string> = { 'Accept-Encoding': 'gzip' };
    let lang = options.language ?? globalLanguage;
    if (lang) {
      const defaults =
        typeof navigator !== 'undefined' && Array.isArray(navigator.languages)
          ? navigator.languages.join(',')
          : '';
      if (defaults) lang = `${lang},${defaults}`;
      headers['Accept-Language'] = lang;
    }

    const requestOptions = withLinkRequestHeaders(
      url,
      { importance: 'high', headers },
      options.formId
    );
    if (options.secret?.trim()) {
      requestOptions.headers = {
        ...(requestOptions.headers || {}),
        'X-Feathery-Embed-Secret': options.secret.trim()
      };
    }

    const promise = withActiveRequestFormKey(options.formId, () =>
      apiFetch(sdkKey, url, requestOptions, true)
    ).catch(() => {
      // Let Stage 2's FeatheryClient retry with full error/auth handling.
      inFlightSchemaFetches.delete(url);
      return undefined;
    });

    inFlightSchemaFetches.set(url, { url, promise });
  }

  return runtimePromise;
}

/**
 * Consumes an in-flight Stage 1 schema fetch if its URL matches, avoiding a
 * duplicate HTTP request when Stage 2 FeatheryClient boots.
 */
export function consumePrefetchedSchemaFetch(
  url: string
): Promise<Response | undefined> | null {
  const entry = inFlightSchemaFetches.get(url);
  if (!entry) return null;
  inFlightSchemaFetches.delete(url);
  return entry.promise;
}
