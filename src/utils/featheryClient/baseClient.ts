import {
  apiFetch,
  FormAuthenticationError,
  FormConflictError
} from '@feathery/client-utils';
import { initInfo, initState } from '../init';
import { featheryWindow } from '../browser';
import { isFetchNetworkError } from '../error';
import { handleFormAuthenticationError, handleFormConflict } from './utils';
import {
  withActiveRequestFormKey,
  withLinkRequestHeaders
} from '../accessLinkRequest';
import { OfflineQueueProxy } from '../offlineQueueProxy';

export default class BaseClient {
  formKey: string;
  version?: string;
  _noSave?: boolean;
  ignoreNetworkErrors: any;
  draft: boolean;
  bypassCDN: boolean;
  submitQueue: Promise<any>;
  eventQueue: Promise<any>;
  offlineRequestHandler: any;

  constructor(
    formKey = '',
    ignoreNetworkErrors?: any,
    draft = false,
    bypassCDN = false
  ) {
    this.formKey = formKey;
    this.ignoreNetworkErrors = ignoreNetworkErrors;
    this.draft = draft;
    this.bypassCDN = bypassCDN;
    this.submitQueue = Promise.resolve();
    this.eventQueue = Promise.resolve();
    this.offlineRequestHandler = new OfflineQueueProxy(formKey, (message) =>
      this.errorCallback(message)
    );
  }

  // Alerts a failure the offline queue reports. The queue reports each
  // message once per replay, so a failing replay cannot stack dialogs.
  errorCallback(message: string) {
    featheryWindow().alert(message);
  }

  _fetch(
    url: any,
    options?: any,
    parseResponse = true,
    propagateNetworkErrors = false,
    suppressAuthError = false
  ) {
    const { sdkKey } = initInfo();
    // Stop making requests if authentication error has occurred
    if (initState.authenticationError) {
      return Promise.resolve(undefined);
    }
    const requestOptions = withLinkRequestHeaders(url, options, this.formKey);
    return withActiveRequestFormKey(this.formKey, () =>
      apiFetch(sdkKey, url, requestOptions, parseResponse)
    ).catch((e) => {
      if (e instanceof FormConflictError) {
        handleFormConflict();
        return;
      }

      if (e instanceof FormAuthenticationError) {
        if (!suppressAuthError) {
          handleFormAuthenticationError(e.message);
        }
        return;
      }

      // Ignore TypeErrors if form has redirected because `fetch` in
      // Safari will error after redirect
      const ignore =
        this.ignoreNetworkErrors?.current || isFetchNetworkError(e);
      if (ignore && !propagateNetworkErrors && e instanceof TypeError) return;
      throw e;
    });
  }
}
