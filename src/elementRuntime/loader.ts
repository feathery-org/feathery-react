import type { LoadedElement } from './contract';
import { installGlobals } from './define';

const pending: Record<string, Promise<LoadedElement>> = {};
const loaded: Record<string, LoadedElement> = {};
const failures: Record<string, number> = {};

// A browser remembers a failed import() per URL, so a retry needs a new one
function retryUrl(url: string): string {
  const attempt = failures[url];
  if (!attempt) return url;
  return `${url}${url.includes('?') ? '&' : '?'}retry=${attempt}`;
}

// A native import() of a runtime URL, as in pdfjsLoader: the magic comments
// stop webpack/vite from resolving it, and it works under a CSP without
// 'unsafe-eval'.
function dynamicImport(url: string): Promise<any> {
  return import(/* webpackIgnore: true */ /* @vite-ignore */ url);
}

function importElement(url: string): Promise<LoadedElement> {
  // The module reads react and @feathery/elements from the global as it evaluates
  installGlobals();
  return dynamicImport(url).then((module: any) => {
    const element = module?.default;
    if (typeof element?.render !== 'function')
      throw new Error('Element module has no defineElement default export');
    return element as LoadedElement;
  });
}

/** import() the artifact by URL, cached per URL. */
export function loadDefinition(artifactUrl: string): Promise<LoadedElement> {
  if (!pending[artifactUrl]) {
    pending[artifactUrl] = importElement(retryUrl(artifactUrl))
      .then((element) => {
        loaded[artifactUrl] = element;
        return element;
      })
      .catch((e: unknown) => {
        // Don't memoize a rejection: a transient network failure would
        // otherwise break the element for the whole session
        delete pending[artifactUrl];
        failures[artifactUrl] = (failures[artifactUrl] ?? 0) + 1;
        throw e;
      });
  }
  return pending[artifactUrl];
}

/** The element if its artifact has already been imported. */
export function getLoadedDefinition(
  artifactUrl: string
): LoadedElement | undefined {
  return loaded[artifactUrl];
}

/** Same, from build output text (blob URL); used for draft previews. */
export function loadDefinitionFromCode(code: string): Promise<LoadedElement> {
  const url = URL.createObjectURL(
    new Blob([code], { type: 'text/javascript' })
  );
  return importElement(url).finally(() => URL.revokeObjectURL(url));
}
