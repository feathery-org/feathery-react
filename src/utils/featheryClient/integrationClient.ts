import { v5 as uuidv5 } from 'uuid';
import { fieldValues, initFormsPromise, initInfo, initState } from '../init';
import { encodeGetParams } from '../primitives';
import { API_URL, STATIC_URL } from '.';
import { OfflineRequestHandler } from '../offlineRequestHandler';
import {
  AlloyEntities,
  CreateEgnyteFolderParams,
  DocusignNotification,
  GetDocusignEnvelopeParams,
  GetEgnyteFileParams,
  ListEgnyteFolderParams,
  LoanProCustomerObject,
  SendDocusignParams,
  UpdateDocusignEnvelopeParams,
  UploadFileToEgnyteParams
} from '../internalState';
import { featheryWindow } from '../browser';
import { isFetchNetworkError } from '../error';
import {
  PROVIDER_LABELS,
  SALESFORCE_PROVIDER
} from '../../integrations/connectAccount/providers';
import {
  apiFetch,
  customRolloutAction as apiCustomRolloutAction,
  FormAuthenticationError,
  FormConflictError,
  generateFormDocuments as apiGenerateFormDocuments,
  generateQuikEnvelopes as apiGenerateQuikEnvelopes,
  getApiUrl,
  getQuikAccountForms as apiGetQuikAccountForms,
  getQuikFormRoles as apiGetQuikFormRoles,
  getQuikForms as apiGetQuikForms,
  HubAssociation,
  hubAssociationPayload,
  IntegrationActionIds,
  IntegrationActionOptions,
  parseAPIError,
  sendEmail as apiSendEmail
} from '@feathery/client-utils';
import { handleFormAuthenticationError, handleFormConflict } from './utils';
import {
  DocumentPersistenceError,
  documentErrorMessage,
  isDocumentPersistenceError,
  withDocumentDeadline
} from '../documentPersistence';
import {
  parseDocxVersion,
  parseEnvelopeDocument,
  parseVersionList
} from '../../elements/components/DocxEditor/history/validation';
import {
  allowsReviewAttachments,
  editorContainerId,
  isDocusignSignAction,
  signsViaDocusign
} from '../document';
import { withLinkRequestHeaders } from '../accessLinkRequest';

export type ReviewSignerExclusion = {
  email: string;
  signer_id?: string;
  name?: string;
  excluded_envelope_ids: string[];
};

// Long enough for a 20MB attachment on a slow connection.
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;

// A configured Generate Documents entry in the ordered `documents` array: a
// template UUID string, an explicit template, one Quik source, or a file
// upload field (a logic rule's `field_key` is resolved to its `field_id`).
export type QuikDocumentSource = {
  kind: 'quik';
  // Omit to use the configured Quik integration's forms and mappings.
  // When supplied, each entry is one PDF, including repeated form IDs.
  // Values use Quik field names and never fall back to saved form answers.
  forms?: {
    id: string | number;
    fields: Record<string, string>;
    // Opaque identity returned with the actual DocuSign document ID on completion.
    reference?: string;
    // DocuSign-only: Quik role prefix -> stable person ID, e.g. { '1own': 'client-123' }.
    signerIds?: Record<string, string>;
  }[];
};
// Every file uploaded to the field becomes a document, converted to PDF.
// Logic rules name the field by `field_key`, resolved to `field_id` before sending.
export type FileUploadDocumentSource =
  | { kind: 'file_upload'; field_id: string; field_key?: never }
  | { kind: 'file_upload'; field_key: string; field_id?: never };
export type GenerateDocumentRef =
  | string
  | QuikDocumentSource
  | FileUploadDocumentSource
  | {
      kind: 'template';
      document_id: string;
      // Exactly one opaque reference per generated copy, in repeat order.
      references?: string[];
      // Skip this many repeat rows, then one copy per page of rows (sized by
      // the template's slot mappings). Not allowed with open_in_editor.
      repeat_start?: number;
    };

// The template id a document entry names, or null for a non-template source.
export const documentRefTemplateId = (
  doc: GenerateDocumentRef
): string | null => {
  if (typeof doc === 'string') return doc;
  // A kind-less object is a template, as on the backend.
  const ref = doc as Record<string, any>;
  return (ref.kind ?? 'template') === 'template'
    ? ref.document_id ?? null
    : null;
};

// Must match the backend's document_cache_keys, which key the generate poll.
const documentRefCacheKey = (doc: GenerateDocumentRef) => {
  if (typeof doc === 'string') return doc;
  if (doc.kind === 'quik') return 'quik';
  if (doc.kind === 'file_upload') return `file_upload:${doc.field_id}`;
  return String(doc.document_id);
};

const firstErrorMessage = (value: any): string | undefined => {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return undefined;
  for (const item of Object.values(value)) {
    const message = firstErrorMessage(item);
    if (message) return message;
  }
  return undefined;
};

// A field error nests under its path ({signers: [{phone: [...]}]} from generate,
// [{phone: [...]}] from finalize), which parseAPIError renders as
// "[object Object]" or "Invalid".
const envelopeErrorMessage = (payload: any) => {
  const ownMessage = Array.isArray(payload)
    ? payload[0]?.message
    : payload?.message || payload?.error;
  return (!ownMessage && firstErrorMessage(payload)) || parseAPIError(payload);
};

// DRF errors come back as [{message, code}], a few as one {message, code}.
const errorCode = (payload: any) =>
  Array.isArray(payload) ? payload[0]?.code : payload?.code;

// Only the backend's own verdict says nothing went out; any other failure
// (expired poll, throttle, timeout, a DocuSign error) may have sent.
const finalizeRefused = (response: Response) =>
  response.headers?.get?.('X-Finalize-Verdict')?.toLowerCase() === 'refused';

const QUIK_DYNAMIC_ATTACHMENTS_OPTION = '__quik_dynamic_attachments__';
// Fixed namespace for request-derived grouped review generation IDs.
const GENERATION_ID_NAMESPACE = '86d04536-b824-4b8f-8cd1-a6d3d78fdb2e';
// Backend 400s meaning another tab closed, superseded or finalized the session.
const SESSION_CONFLICT =
  /session is (no longer current|already closed)|artifacts are already finalized/i;

const getQuikAttachmentPosition = (position: any) =>
  position === 'before' ? 'before' : 'after';

const isQuikDynamicAttachmentId = (id: any) =>
  typeof id === 'string' &&
  (id === QUIK_DYNAMIC_ATTACHMENTS_OPTION ||
    id.startsWith(`${QUIK_DYNAMIC_ATTACHMENTS_OPTION}:`));

const normalizeConfiguredQuikAttachments = (
  value: any,
  getDynamicAttachmentIds: (attachment: any) => string[] = () => []
): Record<string, any>[] => {
  if (value == null || value === '') return [];

  // Builder config stores attachment rows as a list. Normalize a list or single
  // row into one flat attachment list so runtime consumers get one shape.
  if (Array.isArray(value)) {
    return value.flatMap((attachment) =>
      normalizeConfiguredQuikAttachments(attachment, getDynamicAttachmentIds)
    );
  }

  if (typeof value === 'object') {
    const id = value.id;
    if (!id && !value.field_key) return [];

    // Dynamic rows are builder-configured placeholders. The hidden field
    // supplies only doc IDs; placement comes from this row's before/after slot.
    if (isQuikDynamicAttachmentId(id) || value.field_key) {
      return getDynamicAttachmentIds(value).map((attachmentId) => ({
        id: attachmentId,
        position: getQuikAttachmentPosition(value.position)
      }));
    }

    const attachment: Record<string, any> = { id };
    if (['before', 'after'].includes(value.position)) {
      attachment.position = value.position;
    }
    return [attachment];
  }

  return [];
};

const normalizeDynamicQuikAttachmentIds = (value: any): string[] => {
  if (!Array.isArray(value)) return [];

  // Dynamic hidden fields intentionally support only string ID arrays.
  // Invalid values are ignored instead of treated as attachment config.
  return value
    .filter((id) => typeof id === 'string')
    .map((id) => id.trim())
    .filter(Boolean);
};

const resolveQuikAttachments = (action: Record<string, any>) => {
  const getDynamicAttachmentIds = (attachment: any = {}) => {
    return normalizeDynamicQuikAttachmentIds(fieldValues[attachment.field_key]);
  };
  return normalizeConfiguredQuikAttachments(
    action.attachments,
    getDynamicAttachmentIds
  );
};

// Version-history metadata appended to the autosave PATCH so the backend can
// group saves into one EnvelopeVersion row.
export interface EnvelopeSaveMeta {
  sessionId: string;
  sessionStartedAt?: string; // ISO 8601
  authors?: Array<{ kind: 'user' | 'assistant'; label: string; key?: string }>;
  closeSession?: boolean;
}

// Payload for the version close endpoint: final SFDT plus its change list.
export interface EnvelopeClosePayload {
  finalSfdtGz: Blob;
  changesJson?: Blob;
  changeCount: number | null;
  formatChangeCount: number | null;
  finalSha256: string;
  startSha256: string;
  authors: Array<{ kind: 'user' | 'assistant'; label: string; key?: string }>;
}

// THIRD-PARTY INTEGRATIONS
// The backend's code for a failed DocuSign envelope lookup
const DOCUSIGN_LOOKUP_FAILED = 'docusign_lookup_failed';

/** A failed envelope lookup; `errorCode` is DocuSign's, e.g. ENVELOPE_DOES_NOT_EXIST */
export class DocusignEnvelopeError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly errorCode: string | null
  ) {
    super(message);
    // The es5 build otherwise returns a plain Error, so instanceof is false
    Object.setPrototypeOf(this, DocusignEnvelopeError.prototype);
    this.name = 'DocusignEnvelopeError';
  }
}

export default class IntegrationClient {
  formKey: string;
  version?: string;
  _noSave?: boolean;
  ignoreNetworkErrors: any; // this should be a ref
  draft: boolean;
  bypassCDN: boolean;
  submitQueue: Promise<any>;
  eventQueue: Promise<any>;
  offlineRequestHandler: OfflineRequestHandler;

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
    this.offlineRequestHandler = new OfflineRequestHandler(formKey, (message) =>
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
    propagateNetworkErrors = false
  ) {
    const { sdkKey } = initInfo();
    // Stop making requests if authentication error has occurred
    if (initState.authenticationError) {
      return Promise.resolve(undefined);
    }
    const requestOptions = withLinkRequestHeaders(url, options);
    return apiFetch(sdkKey, url, requestOptions, parseResponse).catch((e) => {
      if (e instanceof FormConflictError) {
        handleFormConflict();
        return;
      }

      if (e instanceof FormAuthenticationError) {
        handleFormAuthenticationError(e.message);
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

  async fetchPlaidLinkToken(kwargs: Record<string, any>) {
    await initFormsPromise;
    const { userId } = initInfo();
    const params = encodeGetParams({
      form_key: this.formKey,
      fuser_key: userId,
      ...kwargs
    });

    const res = await this._fetch(`${API_URL}plaid/link_token/?${params}`);
    if (!res) return { err: 'Ran into an error' };

    const payload = await res.json();
    if (res?.status === 200) return { token: payload.link_token };
    return { err: parseAPIError(payload) || 'Ran into an error' };
  }

  async fetchPlaidVerificationStatus(sessionId: string) {
    await initFormsPromise;
    const { userId } = initInfo();
    const params = encodeGetParams({
      session_id: sessionId,
      form_key: this.formKey,
      fuser_key: userId
    });
    const url = `${API_URL}plaid/verification_status/?${params}`;
    return this._fetch(url).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  async submitPlaidUserData(publicToken: string) {
    await initFormsPromise;
    const { userId } = initInfo();
    const url = `${API_URL}plaid/user_data/`;
    const data = {
      public_token: publicToken,
      form_key: this.formKey,
      fuser_key: userId
    };
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify(data)
    };
    return this._fetch(url, options).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  async fetchArgyleUserToken() {
    await initFormsPromise;
    const { userId } = initInfo();
    const params = encodeGetParams({
      form_key: this.formKey,
      fuser_key: userId
    });
    const url = `${API_URL}argyle/user_token/?${params}`;
    return this._fetch(url).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  async listSalesforceDocumentSync() {
    await initFormsPromise;
    const { userId } = initInfo();
    const params = encodeGetParams({
      form_key: this.formKey,
      fuser_key: userId,
      provider: SALESFORCE_PROVIDER
    });
    const response = await this._fetch(
      `${API_URL}account-connect/salesforce-sync/?${params}`,
      undefined,
      false
    );
    if (!response) throw new Error('Unable to load Salesforce document sync.');
    const payload = await response.json();
    if (!response.ok) throw new Error(parseAPIError(payload));
    return payload;
  }

  async retrySalesforceDocumentSync(runId: string) {
    return this._accountConnectPost('salesforce-sync', {
      provider: SALESFORCE_PROVIDER,
      run_id: runId
    });
  }

  async listAccountCredentials(provider: string) {
    await initFormsPromise;
    const { userId } = initInfo();
    // With the submission key the server also reports whether its current
    // connection is the caller's own to manage (`attached.owner`) or another
    // user's, which the caller may only replace.
    const params = encodeGetParams({
      form_key: this.formKey,
      ...(userId ? { fuser_key: userId } : {}),
      provider
    });
    const response = await this._fetch(
      `${API_URL}account-connect/credentials/?${params}`,
      undefined,
      false
    );
    // A public form or signed-out collaborator has no account-level list.
    // Do not expose errors or credential metadata from an auth denial.
    if (response?.status === 401 || response?.status === 403) return null;
    if (!response) throw new Error('Unable to load saved accounts.');
    const payload = await response.json();
    if (response.status === 200) return payload;
    throw new Error(parseAPIError(payload) || 'Unable to load saved accounts.');
  }

  async selectAccountCredential(
    provider: string,
    credentialId: string,
    remember = false
  ) {
    return this._accountConnectPost('select', {
      provider,
      credential_id: credentialId,
      ...(remember ? { remember: true } : {})
    });
  }

  async disconnectAccount(provider: string) {
    return this._accountConnectPost('disconnect', { provider });
  }

  async deleteAccountCredential(provider: string, credentialId: string) {
    return this._accountConnectPost('delete', {
      provider,
      credential_id: credentialId
    });
  }

  async startAccountConnect(
    provider: string,
    parentOrigin: string,
    saveCredential = false
  ) {
    await initFormsPromise;
    const { userId } = initInfo();
    const params = encodeGetParams({
      form_key: this.formKey,
      fuser_key: userId,
      provider,
      parent_origin: parentOrigin,
      ...(saveCredential ? { save_credential: true } : {})
    });
    const response = await this._fetch(
      `${API_URL}account-connect/start/?${params}`,
      undefined,
      false
    );
    if (!response) throw new Error('Unable to start authorization.');
    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `Please sign in to connect or manage your ${
          PROVIDER_LABELS[provider] ?? provider
        } account.`
      );
    }

    const payload = await response.json();
    if (response.status === 200) return payload;
    throw new Error(parseAPIError(payload) || 'Unable to start authorization.');
  }

  async getAccountConnectStatus(state: string) {
    await initFormsPromise;
    const { userId } = initInfo();
    const params = encodeGetParams({
      form_key: this.formKey,
      fuser_key: userId,
      state
    });
    const response = await this._fetch(
      `${API_URL}account-connect/status/?${params}`,
      undefined,
      false
    );
    if (!response) return { status: 'pending' };

    const payload = await response.json();
    if (response.status === 200) return payload;
    throw new Error(
      parseAPIError(payload) || 'Unable to check authorization status.'
    );
  }

  async completeAccountConnect(
    provider: string,
    state: string,
    completionSecret: string
  ) {
    return this._accountConnectPost('complete', {
      provider,
      state,
      completion_secret: completionSecret
    });
  }

  async browseAccountResources(
    provider: string,
    parent: string,
    { marker = '', create = '' }: { marker?: string; create?: string } = {}
  ) {
    return this._accountConnectPost('browse', {
      provider,
      parent,
      marker,
      create
    });
  }

  async saveAccountConfig(provider: string, selection: Record<string, any>) {
    return this._accountConnectPost('config', { provider, selection });
  }

  async _accountConnectPost(path: string, body: Record<string, any>) {
    await initFormsPromise;
    const { userId } = initInfo();
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        form_key: this.formKey,
        fuser_key: userId,
        ...body
      })
    };
    const response = await this._fetch(
      `${API_URL}account-connect/${path}/`,
      options,
      false
    );
    if (!response) throw new Error('Unable to reach the connected account.');

    const payload = await response.json();
    if (response.status === 200) {
      if (
        body.provider === SALESFORCE_PROVIDER &&
        ['complete', 'select', 'disconnect'].includes(path)
      ) {
        featheryWindow().dispatchEvent(
          new CustomEvent('feathery:salesforce-connection-changed')
        );
      }
      return payload;
    }
    throw new Error(
      parseAPIError(payload) || 'Unable to reach the connected account.'
    );
  }

  async triggerFlinksIframeAuthorization() {
    await initFormsPromise;
    const { userId } = initInfo();
    const params: Record<string, any> = {
      form_key: this.formKey,
      fuser_key: userId
    };
    const url = `${API_URL}flinks/authorize-iframe/?${encodeGetParams(params)}`;
    return this._fetch(url);
  }

  async triggerFlinksLoginId(
    accountId: string,
    token: string,
    loginId?: string
  ) {
    await initFormsPromise;
    const { userId } = initInfo();
    const params: Record<string, any> = {
      form_key: this.formKey,
      fuser_key: userId,
      account_id: accountId
    };
    if (loginId) params.login_id = loginId;
    if (token) params.token = token;
    const url = `${API_URL}flinks/login-id/?${encodeGetParams(params)}`;
    return this._fetch(url);
  }

  addressSearchResults(searchTerm: any, country: any, city: boolean) {
    const params = encodeGetParams({
      search_term: searchTerm,
      country,
      city_search: city ? 'true' : ''
    });
    const url = `${API_URL}integration/address/search/?${params}`;
    return this._fetch(url).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  addressDetail(addressId: any) {
    const params = encodeGetParams({ address_id: addressId });
    const url = `${API_URL}integration/address/detail/?${params}`;
    return this._fetch(url).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  verifyRecaptchaToken(token: string) {
    const url = `${API_URL}google/recaptcha/verify/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({ token })
    };
    return this._fetch(url, options).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  // Stripe
  async setupPaymentIntent(paymentMethodFieldId: any) {
    await initFormsPromise;
    const { userId } = initInfo();
    const url = `${API_URL}stripe/payment_method/`;
    const data = {
      form_key: this.formKey,
      ...(userId ? { user_id: userId } : {}),
      field_id: paymentMethodFieldId
    };
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify(data)
    };
    return this._fetch(url, options).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  // Stripe
  async retrievePaymentMethodData(
    paymentMethodFieldId: any,
    stripePaymentMethodId: any
  ) {
    await initFormsPromise;
    const { userId } = initInfo();
    const params = encodeGetParams({
      field_id: paymentMethodFieldId,
      form_key: this.formKey,
      ...(userId ? { user_id: userId } : {}),
      stripe_payment_method_id: stripePaymentMethodId
    });
    const url = `${API_URL}stripe/payment_method/card/?${params}`;
    return this._fetch(url).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  // Stripe
  async _payment(method: 'POST' | 'PUT', extraParams = {}) {
    await initFormsPromise;
    const { userId } = initInfo();
    const url = `${API_URL}stripe/payment/`;
    const data = {
      form_key: this.formKey,
      user_id: userId,
      ...extraParams
    };
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method,
      body: JSON.stringify(data)
    };
    return this._fetch(url, options).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  createPayment() {
    return this._payment('POST');
  }

  async createCheckoutSession(successUrl: string, cancelUrl?: string) {
    await initFormsPromise;
    const { userId } = initInfo();
    const url = `${API_URL}stripe/checkout/`;
    const data = {
      form_key: this.formKey,
      user_id: userId,
      success_url: successUrl,
      cancel_url: cancelUrl || ''
    };
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify(data)
    };
    return this._fetch(url, options).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  async sendEmailOTP(receiverEmail: string) {
    const { userId } = initInfo();
    const url = `${API_URL}otp/send/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        email_address: receiverEmail,
        form_key: this.formKey,
        fuser_key: userId,
        type: 'email-otp'
      })
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  async sendSMSMessage(phoneNumber: string, message: any) {
    const { userId } = initInfo();
    const url = `${API_URL}otp/send/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        phone_number: phoneNumber,
        form_key: this.formKey,
        fuser_key: userId,
        message,
        type: message ? 'sms-message' : 'sms-otp'
      })
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  async verifyOTP(otp: string, type: string) {
    const { userId } = initInfo();
    const url = `${API_URL}otp/verify/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        otp,
        fuser_key: userId,
        form_key: this.formKey,
        otp_type: type
      })
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  ENVELOPE_CHECK_INTERVAL = 2000;
  ENVELOPE_MAX_TIME = 8 * 60 * 1000;

  async generateEnvelopes(action: Record<string, any>) {
    if (
      action.sign_method !== 'docusign' &&
      ((action.envelope_signers ?? []).some((entry: any) =>
        entry.signer_id?.trim()
      ) ||
        (action.documents ?? []).some(
          (doc: any) =>
            doc?.kind === 'quik' &&
            doc.forms?.some(
              (form: any) =>
                Object.keys(form.signerIds ?? form.signer_ids ?? {}).length
            )
        ))
    ) {
      throw new Error(
        "generateDocuments: signer IDs require signMethod 'docusign'"
      );
    }
    const { userId, sdkKey } = initInfo();
    const openInEditor = action.envelope_action === 'open_in_editor';
    // The server resolves container eligibility before suppressing signers;
    // mixed selections need them when falling back to the PDF overlay.
    const isDraftView =
      !openInEditor &&
      (!!editorContainerId(action) || !!action.view_draft_container);
    // The configured field names whoever signs inline, in the form. Nobody does
    // on a DocuSign action - every recipient is mailed by DocuSign, and the
    // per-role mappings are what name them - so the field is ignored there
    // rather than quietly routing to it on top of the roles.
    const configuredFiller = signsViaDocusign(action)
      ? undefined
      : fieldValues[action.envelope_signer_field_key];
    const fillerEmail = isDraftView ? '' : configuredFiller?.toString() ?? '';
    const envelopeAction =
      !action.envelope_action || action.envelope_action === 'sign'
        ? 'sign'
        : 'fill';
    const documentIds = action.documents ?? [];
    const repeatable = action.repeatable ?? false;
    const runAsync = action.run_async ?? true;
    // One list: the configured per-role signers, plus the shared signer field
    // for any document without a role. `filler` marks the entries the form
    // filler signs themselves, which are opened inline rather than emailed —
    // only those signing tokens come back.
    const envelopeSigners = isDraftView ? [] : action.envelope_signers ?? [];
    // Whichever entries are the filler's own are flagged, so the backend
    // opens those inline instead of emailing a link, and hands back only
    // their signing token.
    const isFiller = (email: string) =>
      !!fillerEmail && email.toLowerCase() === fillerEmail.toLowerCase();
    const roleSigners = envelopeSigners
      .map((entry: any) => {
        // The action config only ever maps a field, and names the filler by
        // matching the shared signer field; the logic-rule method supplies
        // both the email and the flag outright.
        const email =
          (entry.email ?? fieldValues[entry.field_key])?.toString() ?? '';
        return {
          document_id: entry.document_id,
          // Omitted rather than nulled: the backend's role_id rejects an
          // explicit null, and leaving it off spreads the email across
          // every role.
          ...(entry.role_id ? { role_id: entry.role_id } : {}),
          ...(entry.repeat_index !== undefined
            ? { repeat_index: entry.repeat_index }
            : {}),
          email,
          ...(entry.signer_id?.trim()
            ? { signer_id: entry.signer_id.trim() }
            : {}),
          ...(entry.name ? { name: entry.name.toString() } : {}),
          // Omitted rather than blanked, so an empty phone never stands in for
          // the signer's mapped one.
          ...(entry.phone ? { phone: entry.phone.toString() } : {}),
          filler: entry.filler ?? isFiller(email),
          ...(entry.excluded_documents?.length
            ? { excluded_documents: entry.excluded_documents }
            : {})
        };
      })
      .filter((entry: any) => entry.email);
    // Only a document whose roles actually resolved to someone opts out of the
    // shared signer field. A mapping whose field came back empty routes to
    // nobody, so the field covers every role there instead.
    const roleDocumentIds = new Set(
      roleSigners.map((entry: any) => entry.document_id)
    );
    // Only templates have signer roles; other sources have no document id.
    const templateIdOrNull: (string | null)[] = documentIds.map(
      documentRefTemplateId
    );
    const templateIds = templateIdOrNull.filter(
      (documentId): documentId is string => !!documentId
    );
    const signers = [
      ...roleSigners,
      ...templateIds
        .filter((documentId: any) => !roleDocumentIds.has(documentId))
        .map((documentId: any) => ({
          document_id: documentId,
          email: fillerEmail,
          filler: true
        }))
    ].filter((entry: any) => entry.email);

    // `@feathery/client-utils`'s generateFormDocuments only forwards a fixed
    // set of known fields, so it can't carry the review-step flag or
    // DocuSign's sign_method through to the endpoint. Call the endpoint
    // directly (reusing this client's own fetch/poll handling) whenever
    // either is requested; other sign_method values (e.g. Feathery's own
    // hosted eSign) still go through the maintained library path below.
    //
    // Container requests also go directly: the backend resolves the source
    // types and returns native envelopes or a PDF overlay payload.
    // A polymorphic entry has to take the direct call too. client-utils'
    // generateFormDocuments interpolates `documentIds` straight into its poll
    // URL, so an object entry stringifies to "[object Object]" and never
    // matches the backend's document_cache_keys (e.g. "quik"). The
    // documents generate fine and then the first poll 400s "No document
    // generation". generateEnvelopesForEditor maps the keys correctly.
    const hasPolymorphicDocument = documentIds.some(
      (doc: GenerateDocumentRef) => typeof doc !== 'string'
    );

    if (
      !openInEditor &&
      editorContainerId(action) &&
      templateIdOrNull.includes(null)
    ) {
      return {
        status: 'error',
        message:
          'A document editor container can only open template documents. ' +
          'Remove the Quik or file upload sources from this action.'
      };
    }

    // The usual container action (open_in_editor) is handled above via
    // generateEnvelopesForEditor, which forwards these. This catches the
    // leftover case — a container with a non-overlay editor_mode that isn't
    // open_in_editor — which falls through to client-utils and would silently
    // drop them; error rather than deliver unmerged/unchunked copies.
    if (
      editorContainerId(action) &&
      (action.merge_groups?.length ||
        documentIds.some(
          (doc: GenerateDocumentRef) =>
            typeof doc !== 'string' &&
            (doc as Record<string, any>).repeat_start !== undefined
        ))
    ) {
      return {
        status: 'error',
        message:
          'Merge groups and repeat_start are not supported with a document ' +
          'editor container action.'
      };
    }

    if (
      openInEditor ||
      ((isDocusignSignAction(action) ||
        hasPolymorphicDocument ||
        // client-utils can't forward merge_groups either.
        action.merge_groups?.length) &&
        !editorContainerId(action))
    ) {
      return await this.generateEnvelopesForEditor({
        documentIds,
        signers,
        repeatable,
        runAsync,
        toolbarActions: action.editor_toolbar_actions ?? [],
        mergeDocs: action.merge_docs ?? false,
        mergeGroups: action.merge_groups,
        mergedFileName: action.merged_file_name,
        openInEditor,
        editorMode: openInEditor ? action.editor_mode : undefined,
        allowAttachments: allowsReviewAttachments(action),
        envelopeAction,
        signMethod: action.sign_method,
        draft: action.draft,
        emailSubject: action.email_subject,
        emailBlurb: action.email_blurb,
        notification: action.notification,
        smsAuthentication: action.sms_authentication,
        sourceElementId: action.source_element_id,
        ccRecipients: action.cc_recipients,
        customFields: action.custom_fields,
        hubAssociation: action.hub_association
      });
    }

    // client-utils interpolates ids into its poll URL, so template objects
    // are sent as their plain ids.
    return await apiGenerateFormDocuments({
      sdkKey,
      formId: this.formKey,
      documentIds: templateIdOrNull as string[],
      userId,
      signers: signers.map((signer) => {
        const legacySigner = { ...signer };
        delete legacySigner.signer_id;
        delete legacySigner.name;
        return legacySigner;
      }),
      repeatable,
      runAsync,
      envelopeAction,
      hubAssociation: action.hub_association,
      checkInterval: this.ENVELOPE_CHECK_INTERVAL,
      maxTime: this.ENVELOPE_MAX_TIME
    });
  }

  // Replace a generated envelope's file with an edited version, e.g. from the
  // in-form document editor. Returns { id, file, editor_file, updated_at }
  // with fresh signed URLs: `file` is the public copy (content controls
  // stripped server-side), `editor_file` the control-bearing editor copy.
  private documentRequest(
    url: string,
    options: RequestInit = {}
  ): Promise<any> {
    if (initState.authenticationError)
      return Promise.reject(
        new DocumentPersistenceError(
          String(initState.authenticationError),
          'auth',
          403
        )
      );
    return withDocumentDeadline(async (signal) => {
      const response = await this._fetch(
        url,
        { ...options, signal },
        false,
        true
      );
      if (!response)
        throw new DocumentPersistenceError(
          'Document request failed',
          'network'
        );
      if (response.status === 204) return null;
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        if (response.ok)
          throw new DocumentPersistenceError(
            'Invalid document response',
            'invalid',
            response.status
          );
        // Gateways can return HTML/empty error bodies; status still determines
        // authentication and retry behavior.
        payload = null;
      }
      if (response.ok) return payload;
      const message =
        documentErrorMessage(payload) || 'Document request failed';
      const status = response.status;
      const kind =
        status === 401 || status === 403
          ? 'auth'
          : status === 409 || SESSION_CONFLICT.test(message)
          ? 'conflict'
          : status === 408 || status === 429 || status >= 500
          ? 'network'
          : 'invalid';
      const retryHeader = response.headers?.get?.('Retry-After');
      const retryAfterMs = retryHeader
        ? Math.max(
            0,
            Number.isFinite(Number(retryHeader))
              ? Number(retryHeader) * 1000
              : Date.parse(retryHeader) - Date.now()
          )
        : undefined;
      throw new DocumentPersistenceError(
        message,
        kind,
        status,
        Number.isFinite(retryAfterMs) ? retryAfterMs : undefined,
        errorCode(payload) || undefined
      );
    });
  }

  saveEnvelopeFile(
    envelopeId: string,
    file: Blob,
    fileName = 'document.docx',
    meta?: EnvelopeSaveMeta
  ) {
    const { userId } = initInfo();
    const formData = new FormData();
    formData.append('fuser_key', userId ?? '');
    formData.append('file', file, fileName);
    // Version-history metadata: when a session id is present the backend groups
    // this save into one EnvelopeVersion row. Absent → the PATCH is unchanged.
    if (meta?.sessionId) {
      formData.append('form_key', this.formKey);
      formData.append('session_id', meta.sessionId);
      if (meta.sessionStartedAt)
        formData.append('session_started_at', meta.sessionStartedAt);
      const collaboratorId = initState.collaboratorId;
      if (collaboratorId) formData.append('collaborator_id', collaboratorId);
      if (meta.authors)
        formData.append('authors', JSON.stringify(meta.authors));
      if (meta.closeSession) formData.append('close_session', 'true');
    }
    const url = `${API_URL}document/envelope/${envelopeId}/file/`;
    const options = {
      method: 'PATCH',
      body: formData,
      // apiFetch defaults PATCH to keepalive, and Chromium rejects keepalive
      // requests whose body exceeds 64kb — exported .docx files routinely do.
      keepalive: false
    };
    return this.documentRequest(url, options).then(parseEnvelopeDocument);
  }

  // List an envelope's version-history rows, newest first (readable on signed
  // envelopes). Shape: EnvelopeVersionSerializer[].
  async listEnvelopeVersions(envelopeId: string) {
    const { userId } = initInfo();
    const params = encodeGetParams({
      fuser_key: userId,
      form_key: this.formKey
    });
    const url = `${API_URL}document/envelope/${envelopeId}/versions/?${params}`;
    return parseVersionList(await this.documentRequest(url));
  }

  async getEnvelopeVersion(envelopeId: string, versionId: string) {
    const params = encodeGetParams({
      fuser_key: initInfo().userId,
      form_key: this.formKey
    });
    return parseDocxVersion(
      await this.documentRequest(
        `${API_URL}document/envelope/${envelopeId}/versions/${versionId}/?${params}`
      )
    );
  }

  // Close a session, uploading the final SFDT (gzipped) and its anchored change
  // list. 204 → the session was eliminated as unchanged (no row). Returns the
  // version row otherwise.
  closeEnvelopeVersion(
    envelopeId: string,
    sessionId: string,
    payload: EnvelopeClosePayload
  ) {
    const { userId } = initInfo();
    const formData = new FormData();
    formData.append('fuser_key', userId ?? '');
    formData.append('form_key', this.formKey);
    const collaboratorId = initState.collaboratorId;
    if (collaboratorId) formData.append('collaborator_id', collaboratorId);
    formData.append('final_sfdt', payload.finalSfdtGz, 'final.sfdt.gz');
    if (payload.changesJson)
      formData.append('changes', payload.changesJson, 'changes.json');
    if (payload.changeCount != null)
      formData.append('change_count', String(payload.changeCount));
    if (payload.formatChangeCount != null)
      formData.append('format_change_count', String(payload.formatChangeCount));
    formData.append('final_sha256', payload.finalSha256);
    formData.append('start_sha256', payload.startSha256);
    formData.append('authors', JSON.stringify(payload.authors));
    const url = `${API_URL}document/envelope/${envelopeId}/versions/${sessionId}/close/`;
    const options = { method: 'POST', body: formData, keepalive: false };
    return this.documentRequest(url, options).then((value) =>
      value === null ? null : parseDocxVersion(value)
    );
  }

  // Restore an older version: its docx becomes the live document, saved as a new
  // version. Returns envelope_data + the new version row. `sessionId` is a fresh
  // uuid the caller mints for the restore's own version.
  restoreEnvelopeVersion(
    envelopeId: string,
    versionId: string,
    sessionId: string
  ) {
    const { userId } = initInfo();
    const formData = new FormData();
    formData.append('fuser_key', userId ?? '');
    formData.append('form_key', this.formKey);
    formData.append('session_id', sessionId);
    const collaboratorId = initState.collaboratorId;
    if (collaboratorId) formData.append('collaborator_id', collaboratorId);
    const url = `${API_URL}document/envelope/${envelopeId}/versions/${versionId}/restore/`;
    const options = { method: 'POST', body: formData, keepalive: false };
    return this.documentRequest(url, options).then(parseEnvelopeDocument);
  }

  // Rename (or clear the name of) a version. Returns the updated version row.
  renameEnvelopeVersion(envelopeId: string, versionId: string, name: string) {
    const { userId } = initInfo();
    const formData = new FormData();
    formData.append('fuser_key', userId ?? '');
    formData.append('form_key', this.formKey);
    formData.append('name', name);
    const url = `${API_URL}document/envelope/${envelopeId}/versions/${versionId}/`;
    const options = { method: 'PATCH', body: formData, keepalive: false };
    return this.documentRequest(url, options).then(parseDocxVersion);
  }

  // Finalize an edited docx envelope for signing: the backend converts it to
  // PDF and injects signature fields (the same pipeline generation runs when
  // a signer is known up front). One-way — the envelope stops being editable.
  // Signers are supplied here rather than at generation: they're what makes
  // the backend convert the docx, so holding them back is what kept the draft
  // editable. Same list shape generation sends, where an omitted role_id means
  // the one email covers every role.
  // `signMethod` decides who does the sending: on DocuSign the rows are still
  // built here (they become its recipients) but no Feathery invite goes out.
  finalizeEnvelope(
    envelopeId: string,
    signers: Record<string, any>[] = [],
    signMethod?: string
  ) {
    const { userId } = initInfo();
    const url = `${API_URL}document/envelope/${envelopeId}/finalize/`;
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fuser_key: userId ?? '',
        signers,
        ...(signMethod ? { sign_method: signMethod } : {})
      }),
      keepalive: false
    };
    return this._fetch(url, options, false).then(async (response) => {
      // Surface swallowed network errors — the sign page must never open
      // against an unfinalized envelope.
      if (!response) throw Error('Document finalization failed');
      if (response.ok) return await response.json();
      throw Error(envelopeErrorMessage(await response.json()));
    });
  }

  // Download the envelope as PDF bytes. Docx envelopes are converted
  // server-side on the fly WITHOUT being persisted — unlike finalize, the
  // envelope stays an editable docx.
  downloadEnvelopePdf(envelopeId: string): Promise<Blob> {
    const { userId } = initInfo();
    const url = `${API_URL}document/envelope/${envelopeId}/pdf/`;
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fuser_key: userId ?? '' }),
      keepalive: false
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (!response) throw Error('PDF export failed');
      if (response.ok) return await response.blob();
      throw Error(parseAPIError(await response.json()));
    });
  }

  // The newest envelope for this submission + document, loaded by the in-form
  // document editor container. Returns {id, file, editor_file, type, signed}
  // or {} — the editor opens editor_file (controls intact) when present.
  getCurrentEnvelope(documentId: string) {
    const { userId } = initInfo();
    // The form key scopes the lookup to envelopes this form generated.
    const params = encodeGetParams({
      fuser_key: userId,
      document_id: documentId,
      ...(this.formKey ? { form_key: this.formKey } : {})
    });
    const url = `${API_URL}document/current-envelope/?${params}`;
    return this._fetch(url, {}, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  private async generateEnvelopesForEditor({
    documentIds,
    signers,
    repeatable,
    runAsync,
    toolbarActions,
    mergeDocs,
    mergeGroups,
    mergedFileName,
    openInEditor,
    editorMode,
    allowAttachments,
    envelopeAction,
    signMethod,
    draft,
    emailSubject,
    emailBlurb,
    notification,
    smsAuthentication,
    sourceElementId,
    ccRecipients,
    customFields,
    hubAssociation
  }: {
    documentIds: GenerateDocumentRef[];
    signers: Record<string, any>[];
    repeatable: boolean;
    runAsync: boolean;
    toolbarActions: string[];
    mergeDocs: boolean;
    // Packets: each inner list of document references / template ids merges
    // into one PDF (one download file, or one DocuSign document).
    mergeGroups?: (string[] | { name: string; documents: string[] })[];
    mergedFileName?: string;
    // False for a direct DocuSign sign, which also needs this call because
    // client-utils can't forward sign_method.
    openInEditor: boolean;
    editorMode?: string;
    // Reopen the review with the attachments the filler added before.
    allowAttachments?: boolean;
    envelopeAction: 'sign' | 'fill';
    signMethod?: string;
    draft?: boolean;
    // DocuSign sign only: subject and body of the envelope's signing email.
    emailSubject?: string;
    emailBlurb?: string;
    // DocuSign sign only: reminder and expiration schedule.
    notification?: DocusignNotification;
    // DocuSign sign only: overrides the integration's SMS setting for this send.
    smsAuthentication?: boolean;
    // The button or container that ran, for its signer phone mapping.
    sourceElementId?: string;
    ccRecipients?: (
      | string
      | {
          email: string;
          name?: string;
          excluded_documents?: number[];
        }
    )[];
    customFields?: Record<
      string,
      string | { listItems: string[]; value?: string }
    >;
    hubAssociation?: HubAssociation;
  }) {
    const { userId } = initInfo();
    const hasExclusions = signers.some(
      (entry) => entry.excluded_documents?.length
    );
    const reviewBeforeSend = hasExclusions && !openInEditor;
    const payload: Record<string, any> = {
      form_key: this.formKey,
      fuser_key: userId,
      documents: documentIds.map((document) =>
        typeof document !== 'string' &&
        document.kind === 'quik' &&
        document.forms
          ? {
              ...document,
              forms: document.forms.map(({ signerIds, ...form }) => ({
                ...form,
                ...(signerIds !== undefined ? { signer_ids: signerIds } : {})
              }))
            }
          : document
      ),
      run_async: runAsync,
      envelope_action:
        openInEditor || reviewBeforeSend ? 'open_in_editor' : envelopeAction,
      // Forwarded even though neither path merges at generate time: it lets the
      // backend reject an unsupported merge combination (merge_docs with a
      // DocuSign send) now, instead of after the filler has reviewed every
      // document and pressed a button that finalize would then refuse.
      merge_docs: mergeDocs
    };
    if (mergeGroups?.length) payload.merge_groups = mergeGroups;
    if (mergedFileName) payload.merged_file_name = mergedFileName;
    if (openInEditor || reviewBeforeSend) {
      // Generate reads the toolbar only to decide whether default field values
      // are baked in; the pressed action is sent to finalize separately.
      payload.editor_toolbar_actions = reviewBeforeSend
        ? ['sign']
        : toolbarActions;
      if (editorMode) payload.editor_mode = editorMode;
      if (allowAttachments) payload.editor_allow_attachments = true;
      // A builder preview: lets the backend honor the unpublished draft's gate.
      if (allowAttachments && this.draft) payload.form_draft = true;
    }
    if (draft !== undefined && !reviewBeforeSend) payload.draft = draft;
    if (signMethod) payload.sign_method = signMethod;
    if (emailSubject) payload.email_subject = emailSubject;
    if (emailBlurb) payload.email_blurb = emailBlurb;
    if (notification) payload.notification = notification;
    if (smsAuthentication != null)
      payload.sms_authentication = smsAuthentication;
    if (sourceElementId) payload.source_element_id = sourceElementId;
    if (ccRecipients !== undefined) payload.cc_recipients = ccRecipients;
    if (customFields !== undefined) payload.custom_fields = customFields;
    if (signers.length) payload.signers = signers;
    if (repeatable) payload.repeatable = repeatable;
    if (hubAssociation)
      payload.hub_association = hubAssociationPayload(hubAssociation);
    // Derived from the request: a duplicate still hits the backend's running
    // lock, while a different grouping, visibility or draft gets its own cache.
    const generationId =
      mergeGroups?.length && (openInEditor || reviewBeforeSend)
        ? uuidv5(
            JSON.stringify({ ...payload, draft }, (_key, value) =>
              value && typeof value === 'object' && !Array.isArray(value)
                ? Object.fromEntries(
                    Object.keys(value)
                      .sort()
                      .map((key) => [key, value[key]])
                  )
                : value
            ),
            GENERATION_ID_NAMESPACE
          )
        : undefined;
    if (generationId) payload.generation_id = generationId;

    const url = `${getApiUrl()}document/form/generate/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      keepalive: false,
      body: JSON.stringify(payload)
    };
    const response = await this._fetch(url, options, false);
    if (!response) return;
    const data = await response.json();
    if (!response.ok)
      return { status: 'error', message: envelopeErrorMessage(data) };
    const finish = async (result: any) => {
      if (
        result?.status !== 'error' &&
        generationId !== result?.generation_id
      ) {
        return {
          status: 'error',
          message:
            'Document review did not match this generation request. Nothing was sent. Generate the documents again.'
        };
      }
      if (
        hasExclusions &&
        result?.status !== 'error' &&
        (!Array.isArray(result?.signer_exclusions) ||
          !result.signer_exclusions.length)
      ) {
        return {
          status: 'error',
          message:
            'Document exclusions are not supported by this server. Nothing was sent.'
        };
      }
      if (!reviewBeforeSend || result?.status === 'error') return result;
      return this.finalizeEnvelopeReview(
        { ...payload, run_async: runAsync },
        {
          envelopes: result.documents.map(
            (document: { envelope_id: string }) => ({
              envelopeId: document.envelope_id
            })
          ),
          envelopeAction: 'sign',
          draft,
          signerExclusions: result.signer_exclusions
        }
      );
    };
    // A duplicate of a running grouped request gets {}; poll the shared result.
    const duplicate =
      !!generationId && !data.documents && !Object.keys(data).length;
    if ((!runAsync && !duplicate) || data.documents) return finish(data);

    // Interpolating the raw array would stringify an object entry to
    // "[object Object]" and never match the backend's cache keys.
    const dids = documentIds.map(documentRefCacheKey).join(',');
    const pollUrl = `${getApiUrl()}document/form/generate/poll/?fid=${userId}&dids=${dids}${
      generationId ? `&generation_id=${generationId}` : ''
    }`;
    return finish(
      await this.pollUntilComplete(
        pollUrl,
        this.ENVELOPE_CHECK_INTERVAL,
        this.ENVELOPE_MAX_TIME,
        'Document generation'
      )
    );
  }

  // Upload a file the filler attaches in the review viewer. Resolves to the
  // viewer document entry; finalize then takes its envelope id like any other.
  async uploadReviewAttachment(file: File) {
    const { userId } = initInfo();
    const formData = new FormData();
    formData.append('form_key', this.formKey);
    // Omitted when unset: the backend rejects a blank key.
    if (userId) formData.append('fuser_key', userId);
    // Any builder preview: the backend then also checks the unpublished draft.
    if (this.draft) formData.append('form_draft', 'true');
    formData.append('file', file, file.name);
    const url = `${getApiUrl()}document/form/attachment/`;
    try {
      return await withDocumentDeadline(async (signal) => {
        const response = await this._fetch(
          url,
          { method: 'POST', body: formData, keepalive: false, signal },
          false
        );
        // Undefined on a network failure, which _fetch swallows here.
        if (!response)
          throw new Error(
            'The upload failed. Check your connection and try again.'
          );
        // A proxy rejecting the upload (e.g. a 413) answers with HTML, not JSON.
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(data ? parseAPIError(data) : 'Upload failed');
        }
        // Appended to the packet as is, so it must name its envelope.
        if (!data?.envelope_id) throw new Error('Upload failed');
        return data;
      }, UPLOAD_TIMEOUT_MS);
    } catch (e) {
      if (isDocumentPersistenceError(e) && e.kind === 'timeout')
        throw new Error('The upload timed out. Try again.');
      throw e;
    }
  }

  // Remove an attachment so neither the submission nor a later review shows it.
  // The backend answers 204 for one already removed, so a retry is safe.
  async removeReviewAttachment(envelopeId: string) {
    const { userId } = initInfo();
    await this.documentRequest(
      `${getApiUrl()}document/form/attachment/remove/`,
      {
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
        body: JSON.stringify({
          form_key: this.formKey,
          ...(userId ? { fuser_key: userId } : {}),
          envelope_id: envelopeId
        })
      }
    );
  }

  FINALIZE_CHECK_INTERVAL = 2000;
  FINALIZE_MAX_TIME = 3 * 60 * 1000;

  async finalizeEnvelopeReview(
    action: Record<string, any>,
    {
      envelopes,
      envelopeAction,
      draft = false,
      refreshDraft = false,
      signerExclusions
    }: {
      // signerId: the filler's own signing token for that envelope, as handed
      // back by generate. Keeps finalize from emailing them an invite to a
      // document they open and sign inline.
      envelopes: { envelopeId: string; signerId?: string }[];
      envelopeAction: 'sign' | 'fill' | 'download' | 'save';
      // DocuSign sign only: create the envelope as a draft instead of sending.
      draft?: boolean;
      // Replace the documents on a DocuSign draft created earlier in the same
      // review, so it carries the filler's later edits.
      refreshDraft?: boolean;
      // Generated document IDs keep exclusions stable if review order changes.
      signerExclusions?: ReviewSignerExclusion[];
    }
  ) {
    if (!envelopes.length) {
      return { status: 'error', message: 'No envelopes to finalize' };
    }

    const { userId } = initInfo();
    const runAsync = action.run_async ?? true;
    const payload: Record<string, any> = {
      form_key: this.formKey,
      fuser_key: userId,
      envelopes: envelopes.map((envelope) => ({
        envelope_id: envelope.envelopeId,
        // Omitted rather than nulled: the backend rejects an explicit null.
        ...(envelope.signerId ? { signer_id: envelope.signerId } : {})
      })),
      envelope_action: envelopeAction,
      merge_docs: action.merge_docs ?? false,
      draft,
      run_async: runAsync
    };
    if (action.merged_file_name)
      payload.merged_file_name = action.merged_file_name;
    if (action.sign_method) payload.sign_method = action.sign_method;
    // Omitted unless set, so a backend without the flag sees the old body.
    if (refreshDraft) payload.refresh_draft = true;
    if (envelopeAction === 'sign' && signerExclusions !== undefined)
      payload.signer_exclusions = signerExclusions;
    // Carried to finalize too: an open_in_editor flow does not build the
    // DocuSign envelope until the filler presses Sign.
    if (action.email_subject) payload.email_subject = action.email_subject;
    if (action.email_blurb) payload.email_blurb = action.email_blurb;
    if (action.notification) payload.notification = action.notification;
    if (action.sms_authentication != null)
      payload.sms_authentication = action.sms_authentication;
    if (action.source_element_id)
      payload.source_element_id = action.source_element_id;
    if (action.cc_recipients !== undefined)
      // Named packet exclusions were persisted with the reviewed source PDFs.
      // Finalize restores their positions from that saved grouping.
      payload.cc_recipients = action.merge_groups?.length
        ? action.cc_recipients.map(
            (
              cc:
                | string
                | {
                    email: string;
                    name?: string;
                    excluded_packets?: string[];
                  }
            ) => {
              if (typeof cc === 'string') return cc;
              const recipient = { ...cc };
              delete recipient.excluded_packets;
              return recipient;
            }
          )
        : action.cc_recipients;
    if (action.custom_fields !== undefined)
      payload.custom_fields = action.custom_fields;

    const url = `${getApiUrl()}document/form/finalize/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      keepalive: false,
      body: JSON.stringify(payload)
    };
    const response = await this._fetch(url, options, false);
    if (!response) return;
    const data = await response.json();
    if (!response.ok)
      return {
        status: 'error',
        message: envelopeErrorMessage(data),
        ...(finalizeRefused(response) ? { rejected: true } : {})
      };
    // The sync response is already the final `{ files: [...] }` payload.
    // The async response is always `{}` immediately, regardless of the
    // requested envelope_action (sign/fill/download/save) — completion is
    // only ever signaled by the poll endpoint's `status: 'complete'`, never
    // by guessing at the shape of this intermediate body.
    //
    // `incomplete` is neither: a concurrent duplicate was already in flight and
    // this call did nothing, so poll for the owning call's outcome rather than
    // reporting a send that never happened.
    if (!runAsync && data?.status !== 'incomplete') return data;

    const envelopeIds = envelopes.map((envelope) => envelope.envelopeId);
    const pollUrl = `${getApiUrl()}document/form/finalize/poll/?fid=${userId}&eids=${envelopeIds}`;
    return await this.pollUntilComplete(
      pollUrl,
      this.FINALIZE_CHECK_INTERVAL,
      this.FINALIZE_MAX_TIME,
      'Document finalize'
    );
  }

  // Shared GET-poll loop for endpoints whose async path reports completion
  // via `{ status: 'complete', ... }` (mirrors the poll pattern used by
  // client-utils' generateFormDocuments / generateQuikEnvelopes, but routed
  // through this._fetch so auth/conflict handling stays consistent).
  // TODO (tyler): migrate the other polling endpoints (Quik envelope
  // generation, AI document extraction, persona) onto this helper instead of
  // each hand-rolling its own retry loop — the persona loop below still has
  // the parseResponse bug this one was just fixed for. Once it is shared,
  // move it out of the middle of the document methods.
  private pollUntilComplete(
    pollUrl: string,
    checkInterval: number,
    maxTime: number,
    operationName: string
  ): Promise<Record<string, any>> {
    return new Promise((resolve) => {
      let attempts = 0;
      const maxAttempts = maxTime / checkInterval;

      const retryOrTimeout = () => {
        if (attempts < maxAttempts) {
          setTimeout(checkCompletion, checkInterval);
        } else {
          const message = `${operationName} took too long...`;
          console.warn(message);
          resolve({ status: 'error', message });
        }
      };

      const checkCompletion = async (): Promise<void> => {
        attempts += 1;
        let response;
        try {
          // parseResponse=false is load-bearing: with the default `true`,
          // client-utils' checkResponseSuccess throws on every non-2xx poll,
          // which turns a hard 500 into a silent retry until timeout and
          // routes a 403 through handleFormAuthenticationError (poisoning
          // every later _fetch). Matches client-utils' own pollForCompletion.
          response = await this._fetch(pollUrl, { method: 'GET' }, false);
        } catch {
          // transient network error - retry on next interval
        }
        if (!response) return retryOrTimeout();

        let data;
        try {
          data = await response.json();
        } catch {
          // A non-JSON body (a gateway's HTML 502 page, a truncated
          // response) must not escape as an unhandled rejection: this runs
          // from a setTimeout inside the promise executor, so a throw here
          // would leave the outer promise permanently unsettled and the
          // caller's spinner running forever. Treat it as a bad poll and
          // retry until the timeout resolves the promise.
          return retryOrTimeout();
        }
        if (response.ok) {
          if (data.status === 'complete') return resolve(data);
          return retryOrTimeout();
        }
        return resolve({
          status: 'error',
          message: parseAPIError(data),
          // Only finalize's poll ever sends the verdict header.
          ...(finalizeRefused(response) ? { rejected: true } : {})
        });
      };

      setTimeout(checkCompletion, checkInterval);
    });
  }

  sendDocusignEnvelope({
    documents,
    libraryDocuments,
    fillData,
    emailSubject,
    emailBlurb,
    signers,
    ccRecipients,
    existingEnvelopeId,
    draft,
    wetSign,
    useDisclosure,
    notification,
    brandId,
    enforceSignerVisibility,
    ignoreTemplateFieldMapping
  }: SendDocusignParams) {
    const { userId } = initInfo();
    // excludedPackets only works on generateDocuments (merge packets). This
    // endpoint has no merge_groups to resolve a packet name against, so reject
    // it loudly: dropping it would send the CC every document the author meant
    // to hide (fail-open). Logic rules are untyped, so guard the runtime shape.
    if (
      ccRecipients?.some(
        (cc) => cc && typeof cc === 'object' && 'excludedPackets' in cc
      )
    )
      throw new Error(
        'ccRecipients.excludedPackets is only supported on generateDocuments (merge packets); sendDocusignEnvelope has no packets to exclude.'
      );
    const url = `${API_URL}docusign/envelope/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        fuser_key: userId,
        form_key: this.formKey,
        // Polymorphic: plain UUID strings pass through; object entries are
        // sent with snake_case keys for multi-instance envelopes.
        documents: documents?.map((doc) =>
          typeof doc === 'string'
            ? doc
            : {
                document_id: doc.documentId,
                envelope_id: doc.envelopeId,
                fill_data: doc.fillData,
                signer_map: doc.signerMap,
                repeat_index: doc.repeatIndex
              }
        ),
        library_documents: libraryDocuments,
        fill_data: fillData,
        email_subject: emailSubject,
        email_blurb: emailBlurb,
        signers: signers?.map((signer) => ({
          email: signer.email,
          name: signer.name,
          sign_method: signer.signMethod,
          routing_order: signer.routingOrder,
          excluded_documents: signer.excludedDocuments,
          // Omitted rather than nulled: the backend serializer treats a
          // present `authentication` as a request to challenge the recipient.
          ...(signer.authentication
            ? {
                authentication: {
                  method: signer.authentication.method,
                  // Phone entries pass through as E.164 strings; the object
                  // form is re-keyed to the backend's snake_case.
                  phone_numbers: signer.authentication.phoneNumbers?.map(
                    (phone) =>
                      typeof phone === 'string'
                        ? phone
                        : {
                            country_code: phone.countryCode,
                            number: phone.number
                          }
                  ),
                  access_code: signer.authentication.accessCode,
                  add_access_code_to_email:
                    signer.authentication.addAccessCodeToEmail,
                  recipient_may_provide_number:
                    signer.authentication.recipientMayProvideNumber,
                  workflow_id: signer.authentication.workflowId
                }
              }
            : {})
        })),
        // Bare emails pass through; object entries are sent with snake_case
        // keys. `?? undefined` drops the key rather than sending null: logic
        // rules are untyped, and the backend's list field rejects null with a
        // 400 that would fail the whole send.
        // Anything that isn't an object is left for the backend to validate,
        // so a malformed rule value is still a 400 rather than a throw here.
        cc_recipients:
          ccRecipients?.map((cc) =>
            cc && typeof cc === 'object'
              ? {
                  email: cc.email,
                  name: cc.name,
                  excluded_documents: cc.excludedDocuments
                  // No excluded_packets: this endpoint has no merge_groups.
                }
              : cc
          ) ?? undefined,
        docusign_envelope_id: existingEnvelopeId,
        draft,
        wet_sign: wetSign,
        use_disclosure: useDisclosure,
        notification,
        brand_id: brandId,
        enforce_signer_visibility: enforceSignerVisibility,
        ignore_template_field_mapping: ignoreTemplateFieldMapping
      })
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  async getDocusignEnvelope({
    envelopeId,
    includeDocuments = true
  }: GetDocusignEnvelopeParams) {
    const { userId } = initInfo();
    const params = encodeGetParams({
      fuser_key: userId,
      form_key: this.formKey,
      docusign_envelope_id: envelopeId,
      include_documents: includeDocuments
    });
    const url = `${API_URL}docusign/envelope/?${params}`;
    // Network failures reject, so a rule never mistakes them for an empty result
    const response = await this._fetch(url, {}, false, true);
    if (!response) return;
    if (response.ok) return await response.json();
    let payload: any = null;
    try {
      payload = JSON.parse(await response.text());
    } catch {
      // A proxy's HTML error page falls back to the status below
    }
    const error = Array.isArray(payload) ? payload[0] : payload;
    const message =
      typeof error?.message === 'string' && error.message
        ? error.message
        : `HTTP ${response.status}`;
    // Only the backend's DocuSign lookup errors carry DocuSign's code
    const errorCode =
      error?.code === DOCUSIGN_LOOKUP_FAILED &&
      typeof error.error_code === 'string'
        ? error.error_code
        : null;
    throw new DocusignEnvelopeError(message, response.status, errorCode);
  }

  getDocusignBrands() {
    const { userId } = initInfo();
    const params = encodeGetParams({
      fuser_key: userId,
      form_key: this.formKey
    });
    const url = `${API_URL}docusign/brands/?${params}`;
    return this._fetch(url, {}, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  updateDocusignEnvelope({
    envelopeId,
    status,
    voidedReason
  }: UpdateDocusignEnvelopeParams) {
    const { userId } = initInfo();
    const url = `${API_URL}docusign/envelope/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
      body: JSON.stringify({
        fuser_key: userId,
        form_key: this.formKey,
        docusign_envelope_id: envelopeId,
        status,
        voided_reason: voidedReason
      })
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  uploadFileToEgnyte({
    file,
    path,
    name,
    createFolder = true
  }: UploadFileToEgnyteParams) {
    const { userId } = initInfo();
    const url = `${API_URL}egnyte/file/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        fuser_key: userId,
        form_key: this.formKey,
        // Accepts a getDocusignEnvelope document unchanged
        file: { name: file.name, data: file.data, type: file.type },
        path,
        name,
        create_folder: createFolder
      })
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  createEgnyteFolder({ path }: CreateEgnyteFolderParams) {
    const { userId } = initInfo();
    const url = `${API_URL}egnyte/folder/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        fuser_key: userId,
        form_key: this.formKey,
        path
      })
    };
    return this._fetch(url, options, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  listEgnyteFolder({ path, count, offset }: ListEgnyteFolderParams = {}) {
    const { userId } = initInfo();
    const params = encodeGetParams({
      fuser_key: userId,
      form_key: this.formKey,
      ...(path ? { path } : {}),
      ...(count != null ? { count } : {}),
      ...(offset != null ? { offset } : {})
    });
    const url = `${API_URL}egnyte/folder/?${params}`;
    return this._fetch(url, {}, false).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  async getEgnyteFile(fileParams: GetEgnyteFileParams) {
    const path = fileParams?.path;
    if (!path)
      throw Error('getEgnyteFile needs the path of the file to download.');
    const { userId } = initInfo();
    const params = encodeGetParams({
      fuser_key: userId,
      form_key: this.formKey,
      path
    });
    const url = `${API_URL}egnyte/file/?${params}`;
    const response = await this._fetch(url, {}, false);
    if (!response) return;
    if (!response.ok) throw Error(parseAPIError(await response.json()));
    try {
      return await response.json();
    } catch {
      // The file is streamed inside the 200, so a transfer that fails part
      // way arrives as a body that ends early.
      throw Error(
        `The Egnyte download of "${path}" was cut short before the whole file arrived. Try again.`
      );
    }
  }

  QUIK_CHECK_INTERVAL = 2000;
  QUIK_MAX_TIME = 2 * 60 * 1000;

  async generateQuikEnvelopes(action: Record<string, any>) {
    const { userId, sdkKey } = initInfo();
    let tags: any[] = [];

    const fieldVal = fieldValues[action.quik_tags_field_key];

    if (action.quik_tags_field_key) {
      if (typeof fieldVal === 'string') {
        tags = (fieldVal as string).split(',').map((tag) => tag.trim());
      } else if (fieldVal instanceof Array) {
        tags = fieldVal;
      } else {
        tags = [JSON.stringify(fieldVal)];
      }
    }

    const resolvedAction = {
      ...action,
      attachments: resolveQuikAttachments(action)
    };

    return await apiGenerateQuikEnvelopes({
      sdkKey,
      formId: this.formKey,
      action: resolvedAction,
      userId,
      tags,
      checkInterval: this.QUIK_CHECK_INTERVAL,
      maxTime: this.QUIK_MAX_TIME
    });
  }

  async getQuikForms({ dealerNames }: { dealerNames: string[] }) {
    const { sdkKey } = initInfo();
    return await apiGetQuikForms({ sdkKey, formId: this.formKey, dealerNames });
  }

  async getQuikFormRoles({ formIds }: { formIds: number[] }) {
    const { sdkKey } = initInfo();
    return await apiGetQuikFormRoles({
      sdkKey,
      formId: this.formKey,
      formIdList: formIds
    });
  }

  async getQuikAccountForms({
    custodian,
    accountType,
    isTransition = false
  }: {
    custodian: string;
    accountType: string;
    isTransition?: boolean;
  }) {
    const { sdkKey } = initInfo();
    return await apiGetQuikAccountForms({
      sdkKey,
      formId: this.formKey,
      custodian,
      accountType,
      isTransition
    });
  }

  PERSONA_CHECK_INTERVAL = 2000;
  PERSONA_MAX_TIME = 60 * 2000;

  pollPersonaResponse() {
    return new Promise((resolve) => {
      let attempts = 0;
      const MAX_ATTEMPTS = this.PERSONA_MAX_TIME / this.PERSONA_CHECK_INTERVAL;
      const { userId } = initInfo();
      const pollUrl = `${STATIC_URL}persona/poll/?fuser_key=${userId}`;

      const checkCompletion = async (): Promise<void> => {
        try {
          const response = await this._fetch(pollUrl);

          if (response?.status === 400) {
            const errorData = await response.json();
            return resolve({ error: parseAPIError(errorData) });
          } else if (response?.status === 200) {
            const data = await response.json();
            if (data.status === 'complete') {
              return resolve(data);
            } else {
              attempts += 1;
              if (attempts < MAX_ATTEMPTS) {
                setTimeout(checkCompletion, this.PERSONA_CHECK_INTERVAL);
              } else {
                console.warn('Persona response took too long...');
                return resolve({
                  status: 'timeout',
                  error: 'Persona response timed out'
                });
              }
            }
          }
        } catch (error) {
          console.error('Failed to fetch Persona data:', error);
          return resolve({ error: 'Failed to fetch Persona data' });
        }
      };

      setTimeout(checkCompletion, this.PERSONA_CHECK_INTERVAL);
    });
  }

  // Telesign
  async telesignSilentVerification(phoneNumber: string) {
    const { userId } = initInfo();
    const initialUrl = `${API_URL}telesign/silent/initial/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        phone_number: phoneNumber,
        form_key: this.formKey,
        fuser_key: userId
      })
    };
    const initialResponse = await this._fetch(initialUrl, options, false);
    if (initialResponse) {
      const {
        verification,
        reference_id: referenceId,
        status
      } = await initialResponse.json();
      if (!status) return status;

      // Kick off process to establish session with carrier fron client side
      const {
        verification_url: verificationUrl,
        method,
        expected_response_code: expectedResponseCode,
        post_body: postBody,
        query_string_params: queryStringParams
      } = verification;
      // We have no control over the verificationUrl Telesign sent back, and it could be of http://
      // Enforce the url to be https:// to avoid Mixed Content error
      let sessionUrl = verificationUrl.replace(/^http:\/\//i, 'https://');
      if (queryStringParams) {
        const queryParams = new URLSearchParams(queryStringParams).toString();
        sessionUrl += `?${queryParams}`;
      }
      const sessionOptions: {
        method: string;
        body?: string;
      } = { method: method };
      if (postBody) {
        sessionOptions.body = JSON.stringify(postBody);
      }
      const carrierResponse = await fetch(sessionUrl, sessionOptions);
      if (carrierResponse.status !== expectedResponseCode) return false;

      // If carrier session is successful, proceed with finalizing verification
      const params: Record<string, any> = {
        verification: JSON.stringify(verification),
        reference_id: referenceId,
        form_key: this.formKey,
        fuser_key: userId
      };
      const finalUrl = `${API_URL}telesign/silent/final/?${encodeGetParams(
        params
      )}`;
      const finalResponse = await this._fetch(finalUrl, {});
      if (finalResponse) {
        if (finalResponse.ok) {
          const { final_status: finalStatus } = await finalResponse.json();
          return finalStatus;
        } else throw Error(parseAPIError(await finalResponse.json()));
      }
      return false;
    }
  }

  async telesignPhoneType(phoneNumber: string) {
    const { userId } = initInfo();
    const url = `${API_URL}telesign/phone_type/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        phone_number: phoneNumber,
        form_key: this.formKey,
        fuser_key: userId
      })
    };
    const response = await this._fetch(url, options, false);
    if (response) {
      const { phone_type: phoneType } = await response.json();
      return phoneType;
    }
  }

  async telesignSendOTP(phoneNumber: string, mode: 'voice' | 'sms' = 'voice') {
    const { userId } = initInfo();
    const url = `${API_URL}telesign/otp/${mode}/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        phone_number: phoneNumber,
        form_key: this.formKey,
        fuser_key: userId
      })
    };
    await this._fetch(url, options, false);
  }

  async telesignVerifyOTP(otp: string) {
    const { userId } = initInfo();
    const params: Record<string, any> = {
      otp,
      form_key: this.formKey,
      fuser_key: userId
    };
    const url = `${API_URL}telesign/otp/verify/?${encodeGetParams(params)}`;
    const response = await this._fetch(url);
    if (response) {
      if (response.ok) {
        const { otp_status: otpStatus } = await response.json();
        return otpStatus;
      } else throw Error(parseAPIError(await response.json()));
    }
  }

  async sendEmail(templateId: string) {
    const { userId, sdkKey } = initInfo();
    await apiSendEmail(sdkKey, userId ?? '', this.formKey, templateId);
  }

  async alloyJourneyApplication(journeyToken: string, entities: AlloyEntities) {
    const { userId } = initInfo();
    const url = `${API_URL}alloy/journey/application/`;
    const reqOptions = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        journey_token: journeyToken,
        entities,
        form_key: this.formKey,
        fuser_key: userId
      })
    };
    const res = await this._fetch(url, reqOptions, false);
    if (res && res.status === 201)
      return { ok: true, payload: await res.json() };
    else return { ok: false, error: (await res?.text()) ?? '' };
  }

  async createLoanProCustomerWithAuthorizedEmail(
    bodyParams: LoanProCustomerObject
  ) {
    const { userId } = initInfo();
    const url = `${API_URL}loanpro/customer/create/`;
    const reqOptions = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        body_params: bodyParams,
        form_key: this.formKey,
        fuser_key: userId
      })
    };
    const res = await this._fetch(url, reqOptions, false);
    if (res && res.status === 200) {
      return { ok: true, payload: await res.json() };
    }
    return { ok: false, error: (await res?.json()) ?? '' };
  }

  async searchLoanProCustomerByAuthorizedEmail() {
    const { userId } = initInfo();
    const url = `${API_URL}loanpro/customer/search/`;
    const reqOptions = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        form_key: this.formKey,
        fuser_key: userId
      })
    };
    const res = await this._fetch(url, reqOptions, false);
    if (res && res.status === 200) {
      return { ok: true, payload: await res.json() };
    }
    return { ok: false, error: (await res?.json()) ?? '' };
  }

  async schwabCreateContact() {
    const { userId } = initInfo();
    const url = `${API_URL}schwab/create_contact/`;
    const reqOptions = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        form_key: this.formKey,
        fuser_key: userId
      })
    };
    const res = await this._fetch(url, reqOptions, false);
    if (res && res.status === 201)
      return { ok: true, payload: await res.json() };
    else return { ok: false, error: (await res?.text()) ?? '' };
  }

  async customRolloutAction(
    automationIds: IntegrationActionIds,
    options: IntegrationActionOptions
  ) {
    const { userId, sdkKey } = initInfo();
    await this.submitQueue;
    return apiCustomRolloutAction(
      sdkKey,
      automationIds,
      this.formKey,
      fieldValues,
      options,
      userId
    );
  }

  async fetchSalesforcePicklistOptions(
    objectName: string,
    fieldName: string,
    credentialKey: string,
    authSource = 'rollout'
  ) {
    const url = `${API_URL}salesforce/field/options/`;
    const params = new URLSearchParams({
      object_name: objectName,
      field_name: fieldName,
      credential_key: credentialKey || '',
      auth_source: authSource,
      form_key: this.formKey,
      fuser_key: initInfo().userId || ''
    }).toString();
    const response = await this._fetch(`${url}?${params}`);
    if (response && response.ok) {
      return await response.json();
    }
    return { options: [] };
  }
}
