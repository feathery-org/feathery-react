import BaseClient from './baseClient';
import type IntegrationClient from './integrationClient';
import {
  API_URL,
  CDN_URL,
  S3_URL,
  STATIC_URL,
  updateLocalBackendUrl,
  updateRegionApiUrls
} from './urls';
import { isAsciiTextField } from '../ascii';
import {
  fieldValues,
  fileDeduplicationCount,
  filePathMap,
  fileRetryStatus,
  initFormsPromise,
  initInfo,
  initState,
  markStepCompleted,
  registerKnownFieldKeys,
  registerTextVariableFields,
  restoredFileKeys,
  setFieldValues,
  normalizeKnownAsciiValues
} from '../init';
import { dataURLToFile, isBase64Image } from '../image';
import { encodeGetParams } from '../primitives';
import {
  getABVariant,
  isStoreFieldValueAction,
  shapeSelectionValues,
  updateSessionValues
} from '../formHelperFunctions';
import {
  FILE_FIELD_TYPES,
  getDefaultFormFieldValue,
  isRepeatedFileField
} from '../fieldHelperFunctions';
import { loadPhoneValidator } from '../validation';
import {
  isFontDeclaredByHost,
  loadGoogleFonts,
  setFontFallbacks
} from '../fonts';
import { initializeIntegrations } from '../../integrations/utils';
import { downloadAllFileUrls, featheryDoc, featheryWindow } from '../browser';
import {
  forgetLinkToken,
  getStoredLinkCredentials,
  isRejectedLinkMessage,
  linkRequestHeaders,
  retainLinkToken,
  type LinkRedemption
} from '../accessLink';
import { authState } from '../../auth/authState';
import { gatherTrustedFormFields } from '../../integrations/trustedform';
import { SUPERSEDED_WRITE } from '../offlineErrors';
import type { RequestOptions } from '../offlineQueueProxy';
import {
  completeUpload,
  failUpload,
  queueUpload,
  startUpload
} from '../fileUploadProgress';
import debounce from 'lodash.debounce';
import type { DebouncedFunc } from 'lodash';
import { generateId } from '../id';
import { GetConfigParams, RunComputerAgentOptions } from '../internalState';
import {
  dataHubAction as apiDataHubAction,
  extractAIDocument,
  ExtractionActionOptions,
  forwardInboxEmail,
  ForwardInboxEmailOptions,
  generateFormDocuments as apiGenerateFormDocuments,
  HubActionOptions,
  HubAssociation,
  inviteFormCollaborator as apiInviteFormCollaborator,
  setTaskStatus as apiSetTaskStatus,
  PageSelectionInput,
  parseAPIError,
  pollForCompletion,
  SanctionsScreenParams,
  screenSanctions as apiScreenSanctions
} from '@feathery/client-utils';
import { resolveSecret } from '../accessLinkRequest';
import {
  FEATHERY_INTERACTION_EVENT,
  isInteractionDetected,
  setInteractionDetected
} from '../interactionState';
import { EventQueue } from '../eventQueue';
import { getFieldsSetOnlyByLogic } from '../fieldValueSources';
import { STEP_EVENT_LOAD, STEP_EVENT_SUBMIT } from '../stepEvents';
import { consumePrefetchedSchemaFetch } from '../../bootstrap/prefetch';

export {
  API_URL,
  CDN_URL,
  STATIC_URL,
  S3_URL,
  updateRegionApiUrls,
  updateLocalBackendUrl
};

declare const __PACKAGE_VERSION__: string;

// An event held until the user interacts, with the submit queue it follows
interface HeldEvent {
  eventData: any;
  earlierSubmissions: Promise<any>;
}

/**
 * The number of milliseconds waited until another submitCustom call
 */
const SUBMIT_CUSTOM_DEBOUNCE_WINDOW = 1000;

// Display names for the file upload progress toast. Resolved file values are
// File objects or S3 path strings; signature blobs may have no usable name.
const getUploadFileNames = (fileValue: any): string[] => {
  const files = Array.isArray(fileValue) ? fileValue : [fileValue];
  return files
    .map((file) => {
      if (typeof file === 'string') return file.split('/').pop() ?? '';
      return file?.name ?? '';
    })
    .filter(Boolean);
};

/**
 * The invite endpoint hands its error body back as unparsed text, so a friendly
 * `{"message": ...}` 400 would otherwise be shown to the user as raw JSON.
 * Anything we can't read a message out of falls back to the body as-is.
 */
function parseInviteError(body?: string) {
  if (!body) return 'Failed to invite collaborators';
  try {
    const parsed = JSON.parse(body);
    if (typeof parsed?.message === 'string') return parsed.message;
  } catch (e) {
    // Not JSON - fall through to the raw body
  }
  return body;
}

// Step answers still being submitted. Custom field writes wait on them because
// some SDK field updates use a shared client while a form submits on its own
// client, and other writes must follow the form client's offline queue.
let stepAnswersInFlight: Promise<void> | null = null;

const trackStepAnswers = (answers: Promise<unknown>) => {
  const settled: Promise<void> = Promise.all([
    stepAnswersInFlight,
    answers.catch(() => undefined)
  ]).then(() => {
    if (stepAnswersInFlight === settled) stepAnswersInFlight = null;
  });
  stepAnswersInFlight = settled;
};

let cachedIntegrationClientClass: typeof IntegrationClient | null = null;

type IntegrationOnlyMethods = Omit<IntegrationClient, keyof BaseClient>;

// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface FeatheryClient extends IntegrationOnlyMethods {}

class FeatheryClient extends BaseClient {
  private _integrationClientInstance: IntegrationClient | null = null;
  private _integrationClientPromise: Promise<IntegrationClient> | null = null;

  private _syncIntegrationClient(inst: IntegrationClient): IntegrationClient {
    inst.formKey = this.formKey;
    inst.version = this.version;
    inst._noSave = this._noSave;
    inst.draft = this.draft;
    inst.bypassCDN = this.bypassCDN;
    inst.ignoreNetworkErrors = this.ignoreNetworkErrors;
    inst.offlineRequestHandler = this.offlineRequestHandler;
    inst._fetch = this._fetch.bind(this);
    return inst;
  }

  private _getIntegrationClientSync(): IntegrationClient | null {
    if (this._integrationClientInstance) {
      return this._syncIntegrationClient(this._integrationClientInstance);
    }
    if (cachedIntegrationClientClass) {
      const IC = cachedIntegrationClientClass;
      this._integrationClientInstance = new IC(
        this.formKey,
        this.ignoreNetworkErrors,
        this.draft,
        this.bypassCDN
      );
      return this._syncIntegrationClient(this._integrationClientInstance);
    }
    return null;
  }

  private async _getIntegrationClient(): Promise<IntegrationClient> {
    const syncInst = this._getIntegrationClientSync();
    if (syncInst) return syncInst;
    if (!this._integrationClientPromise) {
      this._integrationClientPromise = import('./integrationClient').then(
        ({ default: IC }) => {
          cachedIntegrationClientClass = IC;
          const inst = new IC(
            this.formKey,
            this.ignoreNetworkErrors,
            this.draft,
            this.bypassCDN
          );
          this._integrationClientInstance = inst;
          return inst;
        }
      );
    }
    const inst = await this._integrationClientPromise;
    return this._syncIntegrationClient(inst);
  }

  private submissionResults = new WeakMap<
    Promise<unknown>,
    Promise<PromiseSettledResult<unknown>[]>
  >();

  async hasRecoveredSubmission(submission: Promise<unknown>, error: unknown) {
    if (!this.offlineRequestHandler.hasRecoveredWrite(error)) return false;
    const results = this.submissionResults.get(submission);
    if (!results) return false;
    return (await results).every(
      (result) =>
        result.status === 'fulfilled' ||
        this.offlineRequestHandler.hasRecoveredWrite(result.reason)
    );
  }

  /**
   * Used to aggregate field value updates for successive calls to
   * submitCustom within the debounce window
   */
  pendingCustomFieldUpdates: { [key: string]: any };
  pendingRepeatedFileKeys: Set<string>;

  /**
   * Debounced implementation of submitCustom
   */
  debouncedSubmitCustom: DebouncedFunc<(override: boolean) => Promise<void>>;
  customSubmitInFlight: Record<string, any>;
  // Set by the form when its autosave setting is on
  autosaveEnabled = false;
  // The latest autosave upload of each file field, so uploads of one field
  // land in order and the step submit waits for them
  private fileAutosaves: Record<string, Promise<unknown>> = {};
  // Field saves that have taken their values and are on their way to the
  // server. Unlike customSubmitInFlight, none of these still waits on a step
  private fieldSavesSending = new Set<Promise<unknown>>();
  // A Robin form-fill driver's session, whose saves and events never complete
  // the form
  formFill: boolean;

  /**
   * Queue for events triggered before user interaction
   */
  private userEventQueue: EventQueue = new EventQueue();

  constructor(
    formKey = '',
    ignoreNetworkErrors?: any,
    draft = false,
    bypassCDN = false,
    formFill = false
  ) {
    super(formKey, ignoreNetworkErrors, draft, bypassCDN);
    this.formFill = formFill;
    this.pendingCustomFieldUpdates = {};
    this.pendingRepeatedFileKeys = new Set();
    this.customSubmitInFlight = {};
    this.debouncedSubmitCustom = debounce((override: boolean) => {
      const save = this._debouncedSubmitCustom(override);
      // A timer-fired save has no caller awaiting it. flush() callers still
      // get the rejection from the returned promise
      save.catch((error) => console.warn('Error saving field values', error));
      return save;
    }, SUBMIT_CUSTOM_DEBOUNCE_WINDOW);

    this.handleInteraction = this.handleInteraction.bind(this);
    if (typeof CustomEvent !== 'undefined') {
      featheryWindow().addEventListener?.(
        FEATHERY_INTERACTION_EVENT,
        this.handleInteraction
      );
    } else {
      console.warn('CustomEvent is not available');
      setInteractionDetected();
    }
  }

  private async handleInteraction() {
    featheryWindow().removeEventListener?.(
      FEATHERY_INTERACTION_EVENT,
      this.handleInteraction
    );

    // replay queued events, then flush fields
    await this.replayQueuedEvents();
    await this.submitCustom({}, { shouldFlush: true });
  }

  private async replayQueuedEvents() {
    if (this.userEventQueue.isEmpty()) return;

    await this.userEventQueue.replayAll(
      async ({ eventData, earlierSubmissions }: HeldEvent) =>
        this._registerEventInternal(eventData, earlierSubmissions)
    );
  }

  // A submission counts as an interaction, so it releases the held events,
  // without waiting on them: an event held while it runs waits on it.
  private releaseHeldEvents() {
    this.handleInteraction().catch((error) =>
      console.warn('Error releasing held events', error)
    );
  }

  // Resolves once events held for the first interaction have been replayed
  public whenUserEventsReplayed() {
    return this.userEventQueue.whenIdle();
  }

  public destroy() {
    featheryWindow().removeEventListener?.(
      FEATHERY_INTERACTION_EVENT,
      this.handleInteraction
    );
  }

  async _submitJSONData(
    servars: any,
    stepKey: string,
    noComplete: boolean,
    logicSetFieldKeys: string[] = []
  ) {
    if (servars.length === 0) return Promise.resolve();

    const { userId, collaboratorId } = initInfo();
    const url = `${API_URL}panel/step/submit/v3/`;
    const data: Record<string, any> = {
      fuser_key: userId,
      step_key: stepKey,
      servars: servars.map((servar: any) =>
        Object.fromEntries(
          Object.entries(servar).map(([type, value]) => [
            type,
            isAsciiTextField(type)
              ? normalizeKnownAsciiValues(
                  { [servar.key]: value },
                  this.formKey
                )[servar.key]
              : value
          ])
        )
      ),
      panel_key: this.formKey,
      __feathery_version: this.version,
      __feathery_sdk_version: __PACKAGE_VERSION__,
      no_complete: noComplete
    };
    if (collaboratorId) data.collaborator_user = collaboratorId;
    if (this.formFill) data.robin_fill = true;
    if (logicSetFieldKeys.length) data.logic_set_fields = logicSetFieldKeys;

    const options: RequestOptions = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify(data)
    };

    return this.offlineRequestHandler.runOrSaveRequest(
      () => this._fetch(url, options, true, true),
      url,
      options,
      'submit',
      stepKey
    );
  }

  async _getFileValue(servar: any) {
    let fileValue;
    if ('file_upload' in servar) {
      fileValue = servar.file_upload;
    } else if ('signature' in servar) {
      fileValue = servar.signature;
    } else if ('audio_recording' in servar) {
      fileValue = servar.audio_recording;
    }

    if (!fileValue) return null;

    // If we've already stored the file from a previous session
    // There will be an entry in filePathMap for it
    // If so we just need to send the S3 path to the backend, not the full file
    const resolveFile = async (
      file: any,
      index: number | null = null,
      { rethrowOnFailure = false }: { rethrowOnFailure?: boolean } = {}
    ) => {
      let path;
      try {
        path = filePathMap[servar.key];
        if (path && index !== null && Array.isArray(path)) {
          path = path[index];
        }
        return path && path !== '' ? path : await file;
      } catch (error) {
        if (rethrowOnFailure) {
          throw error instanceof Error
            ? error
            : new Error('File resolution failed');
        }
        return null;
      }
    };

    if (Array.isArray(fileValue)) {
      // Keep every position: a repeat row with no file stays null so its index
      // survives to the wire instead of the later files shifting up.
      const isHole = (v: any) => v === null || v === undefined || v === '';
      const failures: Error[] = [];
      const resolved = await Promise.all(
        fileValue.map(async (f, i) => {
          // An empty row must not resolve to whatever path is still stored at
          // its index. filePathMap outlives the value for any writer that
          // clears a row without sweeping the map -- the `field.value` setter
          // and repeat_single both do -- and resurrecting it here would submit
          // one file at two rows at once.
          if (isHole(f)) return null;
          try {
            const value = await resolveFile(f, i, { rethrowOnFailure: true });
            return value === undefined ? null : value;
          } catch (error) {
            failures.push(
              error instanceof Error ? error : new Error('File upload failed')
            );
            return null;
          }
        })
      );

      if (!failures.length) return resolved;

      // The submit replaces the whole field, so letting a failed row through as
      // a hole would delete the file already stored at that row. Every row that
      // was meant to hold a file has to resolve, or the user hears about it.
      if (isRepeatedFileField(servar)) throw failures[0];

      // A plain multi-file field holds no positions worth keeping, so one bad
      // upload out of three still sends the other two, as it did before repeat
      // holes existed. Only losing all of them is worth an error.
      const uploaded = resolved.filter((v) => !isHole(v));
      if (!uploaded.length) throw failures[0];
      return uploaded;
    } else {
      return await resolveFile(fileValue, null, { rethrowOnFailure: true });
    }
  }

  async _submitFileData(servar: any, stepKey: string) {
    const { userId } = initInfo();
    const url = `${API_URL}panel/step/submit/file/${userId}/`;

    const formData = new FormData();
    const fileValue = await this._getFileValue(servar);

    let numFiles = 0;
    const keepIndices: number[] = [];
    const newIndices: number[] = [];

    if (fileValue || fileValue === '') {
      if (Array.isArray(fileValue)) {
        // Only real files go on the wire; their repeat indices travel alongside
        // so the backend can rebuild the holes.
        fileValue.forEach((file, index) => {
          if (!file || file === '') return;
          formData.append(servar.key, file);
          // A string is an S3 path the backend should keep, anything else is a
          // fresh upload. request.data merges those two sources, so they are
          // indexed separately.
          (typeof file === 'string' ? keepIndices : newIndices).push(index);
        });
        numFiles = keepIndices.length + newIndices.length;
      } else if (fileValue !== '') {
        formData.append(servar.key, fileValue);
        numFiles = 1;
      }
    }

    // If no files, check if we need to send clear request
    if (numFiles === 0) {
      const hasPreviousSuccess = fileRetryStatus[servar.key] !== undefined;

      // Skip fields never submitted. A file restored from the server counts as
      // submitted, so removing it clears the server copy.
      if (
        !restoredFileKeys.has(servar.key) &&
        fileDeduplicationCount[servar.key] === undefined &&
        !hasPreviousSuccess &&
        !(await this.offlineRequestHandler
          .hasRejectedFileWrite(stepKey, servar.key)
          .catch(() => false))
      ) {
        return Promise.resolve();
      }
      formData.append(servar.key, '');
    }

    // Only block duplicate submissions if the previous attempt SUCCEEDED
    // This allows retries after failures while preventing duplicate successful
    // uploads. Keyed on the indices, not just the count: moving a file between
    // repeat rows leaves the count identical but is a real change.
    const fingerprint = `${numFiles}:${keepIndices.join()}:${newIndices.join()}`;
    const hadSuccess = fileRetryStatus[servar.key];
    if (hadSuccess && fileDeduplicationCount[servar.key] === fingerprint)
      return Promise.resolve();

    fileDeduplicationCount[servar.key] = fingerprint;

    // Don't surface field-clearing requests in the upload progress toast.
    // numFiles is passed separately from the names because a value with no
    // usable name (a signature blob) still counts toward the row's label.
    if (numFiles > 0)
      startUpload(
        this.formKey,
        servar.key,
        getUploadFileNames(fileValue),
        numFiles
      );

    // Only a repeated file field has repeat rows to index. A non-repeated
    // multi-file field is a flat list, so sending indices for it would flip its
    // rows off the legacy dense representation for no gain, and would do so on
    // nearly every file submission.
    if (numFiles > 0 && servar.repeated && Array.isArray(fileValue))
      formData.set(
        '__feathery_file_indices',
        JSON.stringify({
          [servar.key]: {
            keep: keepIndices,
            new: newIndices,
            // The repeat row count. It bounds the indices server-side to rows
            // that exist, so a bug here cannot make one file expand into
            // thousands of slots in every reader.
            length: fileValue.length
          }
        })
      );

    formData.set('__feathery_form_key', this.formKey);
    formData.set('__feathery_step_key', stepKey);
    formData.set('__feathery_sdk_version', __PACKAGE_VERSION__);
    if (this.version) formData.set('__feathery_version', this.version);

    const options: RequestOptions = {
      method: 'POST',
      body: formData,
      // In Safari, request fails with keepalive = true if over 64kb payload.
      keepalive: false
    };

    // Only a queued request stays pending in the progress toast — the replay
    // engine reports its eventual outcome. Every other path has to resolve the
    // row here, including the auth and conflict failures that resolve with no
    // response at all.
    let queuedForReplay = false;
    try {
      // Reset retry attempts for this field before retrying so new submissions get the full budget
      await this.offlineRequestHandler
        .resetRetryAttemptsByUrl(url, {
          fieldKey: servar.key
        })
        .catch((error: any) =>
          console.warn('Error resetting upload retries', error)
        );

      const result = await this.offlineRequestHandler.runOrSaveRequest(
        () => this._fetch(url, options, true, true),
        url,
        options,
        'submit',
        stepKey,
        { fieldKey: servar.key },
        () => {
          queuedForReplay = true;
          // Waiting on connectivity, not stalled mid-upload
          queueUpload(this.formKey, servar.key);
        }
      );
      // A newer upload of this field landed first and keeps its status
      if (result === SUPERSEDED_WRITE) return;
      // Queuing an offline upload is not a server acknowledgement. Keep its
      // request and allow the next manual submission to retry the file.
      if (queuedForReplay) {
        fileRetryStatus[servar.key] = false;
        delete fileDeduplicationCount[servar.key];
        return result;
      }
      // Mark as successful upload - will block duplicate attempts. The queue
      // drops only this user's older uploads of the field itself; a newer one
      // that failed while this was in flight stays queued.
      fileRetryStatus[servar.key] = true;
      completeUpload(this.formKey, servar.key);
      return result;
    } catch (error) {
      // Mark as failed - allows retry on next submission
      fileRetryStatus[servar.key] = false;
      delete fileDeduplicationCount[servar.key];
      if (!queuedForReplay) failUpload(this.formKey, servar.key);
      throw error;
    }
  }

  updateUserId(newUserId: string, merge = false) {
    const { userId: oldUserId } = initInfo();
    const data = {
      new_fuser_key: newUserId,
      merge,
      ...(oldUserId ? { fuser_key: oldUserId } : {})
    };
    const url = `${API_URL}fuser/update_key/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
      body: JSON.stringify(data)
    };
    return this._fetch(url, options);
  }

  pollUserData() {
    const { userId } = initInfo();
    const url = `${API_URL}fuser/poll/?fuser_key=${userId}`;
    return this._fetch(url);
  }

  setDefaultFormValues({ steps, additionalValues }: any) {
    const values: Record<string, any> = {};
    steps.forEach((step: any) => {
      step.servar_fields.forEach((field: any) => {
        const servar = field.servar;
        if (isBase64Image(additionalValues[servar.key])) {
          // All base64 strings need to be wrapped in a File
          additionalValues[servar.key] = dataURLToFile(
            additionalValues[servar.key],
            `${servar.key}.png`
          );
        }

        values[servar.key] = getDefaultFormFieldValue(field);
      });
    });
    registerKnownFieldKeys({ servars: Object.keys(values) });
    Object.assign(
      fieldValues,
      normalizeKnownAsciiValues(
        {
          ...values,
          ...additionalValues,
          ...fieldValues
        },
        this.formKey
      )
    );
  }

  _loadFormPackages(res: any) {
    // Load default fonts
    loadGoogleFonts(res.fonts);
    setFontFallbacks(res.font_fallbacks ?? {});
    // Load user-uploaded fonts
    Object.entries(res.uploaded_fonts).forEach(([family, fontStyles]) => {
      (
        fontStyles as {
          source: string;
          style: string;
          weight: string | number;
        }[]
      ).forEach(({ source, style, weight }) => {
        // Skip variants the host page already declared in document.fonts
        if (isFontDeclaredByHost(family, `${weight}`, `${style}`)) return;
        const loadFont = (url: string) =>
          new FontFace(family, `url(${url})`, { style, weight: `${weight}` })
            .load()
            .then((font) => featheryDoc().fonts.add(font));
        loadFont(source).catch(() => {
          // Cloudfront might run into CORS issues so fall back to
          // S3 directly if needed
          const fallback = new URL(source);
          fallback.hostname = S3_URL;
          loadFont(fallback.toString()).catch((e) =>
            console.warn(`Font load issue: ${e}`)
          );
        });
      });
    });
    // Load Lottie if form needs animations
    let needLottie = false;
    // Load phone number validator for phone and login fields
    let needPhoneVal = false;
    let needQRScanner = false;

    res.steps.some((step: any) => {
      // If we've loaded everything available, we don't need to keep looking
      if (needLottie && needPhoneVal) return true;
      step.buttons.some((button: any) => {
        if (needLottie) return true; // Already loaded
        const { loading_icon: li, loading_icon_type: lit } = button.properties;
        needLottie = li && lit === 'application/json';
        if (needLottie)
          import('../../elements/components/Lottie').then(
            ({ loadLottieLight }) => loadLottieLight()
          );
      });
      step.servar_fields.some((field: any) => {
        const fieldType = field.servar.type;
        if (!needPhoneVal) {
          needPhoneVal = ['phone', 'phone_number'].includes(fieldType);
          if (needPhoneVal) loadPhoneValidator();
        }
        if (!needQRScanner) {
          needQRScanner = fieldType === 'qr_scanner';
          if (needQRScanner)
            import('../../elements/fields/QRScanner/qrLoader').then(
              ({ loadQRScanner }) => loadQRScanner()
            );
        }
      });
      step.images.forEach((image: any) => {
        // Preload images for better performance
        const url = image.properties.source_image;
        if (url) new Image().src = url;
      });
    });
  }

  fetchCacheForm(
    formLanguage?: string,
    { suppressAuthError = false }: { suppressAuthError?: boolean } = {}
  ) {
    const { formSchemas, language: globalLanguage, theme } = initInfo();
    if (!formLanguage && this.formKey in formSchemas) {
      const cacheForm = formSchemas[this.formKey];
      this._loadFormPackages(cacheForm);
      return Promise.resolve(cacheForm);
    }

    const params = encodeGetParams({
      form_key: this.formKey,
      draft: this.draft,
      theme
    });
    // Embed secrets travel in X-Feathery-Embed-Secret; route directly to the
    // API origin so the CDN neither strips the header nor caches auth responses.
    const hasSecret = Boolean(resolveSecret(this.formKey));
    const baseURL = this.bypassCDN || hasSecret ? API_URL : CDN_URL;
    const url = `${baseURL}panel/v20/?${params}`;
    const options: Record<string, any> = {
      importance: 'high',
      headers: { 'Accept-Encoding': 'gzip' }
    };
    let language = formLanguage ?? globalLanguage;
    if (language) {
      const defaults = navigator.languages.join(',');
      if (defaults) language = language + ',' + defaults;
      options.headers['Accept-Language'] = language;
    }

    const prefetched = consumePrefetchedSchemaFetch(url);
    const requestPromise = prefetched
      ? prefetched.then((response) =>
          response !== undefined
            ? response
            : this._fetch(url, options, true, false, suppressAuthError)
        )
      : this._fetch(url, options, true, false, suppressAuthError);

    return requestPromise.then(async (response) => {
      if (!response) return {};

      let res = await response.json();
      if (res.data) {
        res = getABVariant(res);
        this._loadFormPackages(res);
      }
      initState.defaultErrors = res.default_errors;
      initState.isTestEnv = !res.production;
      // Cache the loaded schema so in-form consumers can scan it — e.g. the
      // document-editor container resolves its document from the Generate
      // Documents button action that targets it. Otherwise formSchemas is only
      // populated via init({ preloadForms }), which hosted forms don't use.
      if (res.steps) initState.formSchemas[this.formKey] = res;
      registerTextVariableFields(res);
      return res;
    });
  }

  async fetchForm(initVals: any, language?: string) {
    const res = await this.fetchCacheForm(language);
    // If form is disabled, data will equal `null`
    if (!res.steps) return { steps: [], formOff: true };

    // Update form ID & version if using AB test variant
    if (res.new_form_id) this.formKey = res.new_form_id;
    this.version = res.version;
    this._noSave = res.no_save_data;
    this.setDefaultFormValues({ steps: res.steps, additionalValues: initVals });
    return res;
  }

  // Lazily fetch the step keys the user has already completed. Queried only
  // when a stepper element renders, so it stays out of the session payload.
  async fetchCompletedSteps(): Promise<string[]> {
    await initFormsPromise;
    const { userId, collaboratorId, overrideUserId } = initInfo();

    let params: Record<string, any> = {
      form_key: this.formKey,
      override: overrideUserId
    };
    if (userId) params.fuser_key = userId;
    if (collaboratorId) params.collaborator_user = collaboratorId;
    // @ts-expect-error encodeGetParams returns the encoded query string
    params = encodeGetParams(params);
    const url = `${API_URL}panel/step/completion/?${params}`;

    const response = await this._fetch(url, {});
    if (!response) return [];
    const data = await response.json().catch(() => ({}));
    return data.completed_steps ?? [];
  }

  /**
   * Stop sending a token the server has rejected for good: this device's stored
   * copy, and the in-memory pair every request reads if it is still that token.
   */
  private forgetRejectedLink(token: string) {
    forgetLinkToken(this.formKey, token);
    if (initState.linkToken === token) {
      initState.linkToken = '';
      initState.linkSecret = '';
    }
  }

  async fetchSession(formPromise = null, block = false) {
    // Block if there's a chance user id isn't available yet
    await (block ? initFormsPromise : Promise.resolve());

    const { userId, overrideUserId, formSessions } = initInfo();

    // The token leaves the address bar as soon as the server accepts it, so a
    // reload or a new tab arrives with a plain url and nothing to read. The
    // copy this device kept for the form is what resumes the link session.
    let linkToCheck: { token: string; secret: string } | undefined;
    if (!initState.linkToken) {
      const keptLink = getStoredLinkCredentials(this.formKey);
      // A page that names a submission resumes the link only when it names the
      // one the link opened. A token kept with no record of which one that is
      // goes on this form's session request alone, whose answer tells.
      if (keptLink.token && overrideUserId && !keptLink.userId)
        linkToCheck = keptLink;
      else if (
        keptLink.token &&
        (!overrideUserId || keptLink.userId === userId)
      ) {
        initState.linkToken = keptLink.token;
        initState.linkSecret = keptLink.secret;
      }
    }

    if (this.formKey in formSessions) {
      const formData = await (formPromise ?? Promise.resolve());
      return [formSessions[this.formKey], formData];
    }

    return this.requestSession(formPromise, linkToCheck);
  }

  /**
   * Ask for this form's session. `linkToCheck` is a kept token whose submission
   * this device never recorded: only this request carries it, and the page
   * takes it up only if the session it opens is the one the page names.
   */
  private async requestSession(
    formPromise: Promise<any> | null,
    linkToCheck?: { token: string; secret: string }
  ): Promise<any[]> {
    const {
      userId,
      collaboratorId,
      collaboratorReview,
      overrideUserId,
      fieldValuesInitialized: noData
    } = initInfo();

    initState.fieldValuesInitialized = true;
    let params: Record<string, any> = {
      form_key: this.formKey,
      draft: this.draft,
      override: overrideUserId,
      // This version reads a null in file_values as an empty repeat row.
      // Versions before it map over the array dereferencing `.url`, so the
      // backend holds the dense shape back until a client asks like this.
      repeat_holes: 'true'
    };
    if (userId) params.fuser_key = userId;
    if (collaboratorId) params.collaborator_user = collaboratorId;
    if (collaboratorReview) params.collaborator_review = !!collaboratorReview;
    if (authState.authId) params.auth_id = authState.authId;
    // Only a full answer names the submission a checked link opens
    if (noData && !linkToCheck) params.no_data = 'true';
    // @ts-expect-error TS(2322): Type 'string' is not assignable to type '{ form_ke... Remove this comment to see the full error message
    params = encodeGetParams(params);
    const url = `${API_URL}panel/session/v3/?${params}`;
    const options: Record<string, any> = { importance: 'high' };
    // The page holds no link token while one is checked, so this header is the
    // only link the request carries
    if (linkToCheck)
      options.headers = linkRequestHeaders(
        linkToCheck.token,
        linkToCheck.secret
      );

    // `_fetch` sends nothing once any form on the page is blocked, and the error
    // it leaves is page-wide, so only this request's own token can be at fault
    const sentToken = initState.authenticationError
      ? ''
      : linkToCheck?.token ?? initState.linkToken;
    // Network errors propagate so the form falls back to its origin step,
    // rather than reading a missing session as a closed form
    const response = await this._fetch(url, options, true, true);
    if (!response) {
      if (sentToken && isRejectedLinkMessage(initState.authenticationError))
        this.forgetRejectedLink(sentToken);
      return [];
    }

    const session = await response.json().catch((reason) => {
      throw new Error(
        reason + ' ' + userId + ' ' + this.formKey + response.status
      );
    });

    if (linkToCheck) {
      // An answer that does not show the token opening the named submission is
      // not used: the page asks again without it, recording the submission it
      // opened if the answer named one
      if (!(session.link?.resolved && session.new_user_id === userId)) {
        if (session.link?.resolved)
          retainLinkToken(this.formKey, linkToCheck.token, session.new_user_id);
        initState.fieldValuesInitialized = noData;
        return this.requestSession(formPromise);
      }
      // A link another request put on the page meanwhile is left in place
      if (!initState.linkToken) {
        initState.linkToken = linkToCheck.token;
        initState.linkSecret = linkToCheck.secret;
      }
    }

    // Turn form off if invalid collaborator for submission
    const collab = session.collaborator ?? {};
    if (collab.invalid || collab.completed || collab.direct_submission_disabled)
      // will cause form to be disabled
      return [{ collaborator: collab }];

    // An access link answers with no form data until the device is settled:
    // `confirm` needs the user to redeem a single-use link here, `required`
    // means the form only opens from a link and none was presented.
    const link = session.link ?? {};
    if (link.confirm || link.required) {
      if (link.confirm) {
        // This answer carried no values, and the Continue screen sits here for
        // as long as the user takes to click it, so the fetch must not pass as
        // the one that loaded them: a form mounting in that window would be
        // told to skip values that never arrived. Redeeming resets this too,
        // through resetSubmissionState. `required` needs neither - it is
        // terminal for this form, and no fetch follows it.
        initState.fieldValuesInitialized = false;
        // The server recognized the token as this form's, so it can move out of
        // the url now. `required` is the opposite - no usable link was
        // presented - and leaves both the url and storage alone.
        retainLinkToken(this.formKey, initState.linkToken);
      }
      return [{ link }];
    }

    // Keep the token only for the form the server actually resolved with it. A
    // session that came back without `resolved` was opened by the tracked user
    // instead, which means the token was minted for another form and ignored
    // here; storing it would send another form's credential on every later
    // visit to this one.
    if (link.resolved)
      retainLinkToken(
        this.formKey,
        linkToCheck?.token ?? initState.linkToken,
        session.new_user_id
      );

    // If tracking disabled or ID overridden, update user id from backend
    if (!noData && session.new_user_id) initState.userId = session.new_user_id;

    // Auth session only contains new field data
    const authSession = await initializeIntegrations(
      session.integrations,
      this
    );

    const trueSession = { ...session, ...authSession };
    // Registered even when the session carries no data, since the field keys are
    // returned regardless and text variables need them to resolve empty fields
    registerKnownFieldKeys(trueSession);
    if (!noData) updateSessionValues(trueSession, this.formKey);

    // submitAuthInfo can set formCompleted before the session is set, so we don't want to override completed flags
    if (initState.formSessions[this.formKey]?.form_completed)
      trueSession.form_completed = true;
    initState.formSessions[this.formKey] = trueSession;
    initState._internalUserId = trueSession.internal_id;

    const formData = await (formPromise ?? Promise.resolve());
    // The form schema can arrive after values are stored, whether they came
    // from this session, another form's session, or setFieldValues before
    // mount, so shape every stored value once it is loaded
    shapeSelectionValues(fieldValues);
    Object.assign(
      fieldValues,
      normalizeKnownAsciiValues(fieldValues, this.formKey)
    );
    return [trueSession, formData];
  }

  /**
   * Claim a single-use access link for this device, which is what the Continue
   * screen is gating. Returns the submission the link opens plus the device
   * secret that lets this browser reopen it; `collaborator_id` is null outside
   * collaborative forms. A rejected link (expired, already used elsewhere,
   * revoked) comes back as a 403, which `_fetch` turns into the blocked form
   * state and reports here as no redemption. Rate limits and server errors
   * throw instead, since those leave the link unredeemed and are worth retrying.
   */
  async redeemLink(token: string): Promise<LinkRedemption | undefined> {
    const url = `${API_URL}panel/link/redeem/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({ token })
    };
    // Same reasoning as the session fetch: only a request this form sent
    const sent = !initState.authenticationError;
    const response = await this._fetch(url, options);
    if (!response) {
      if (sent && isRejectedLinkMessage(initState.authenticationError))
        this.forgetRejectedLink(token);
      return undefined;
    }
    return response.json();
  }

  async submitAuthInfo({ authId, authData = {} }: any) {
    const { userId } = initInfo();
    await authState.onLogin();

    const data = {
      auth_id: authId,
      auth_data: authData,
      auth_form_key: authState.authFormKey,
      // This response also feeds updateSessionValues, so it needs the same
      // hole signal the session fetch sends.
      repeat_holes: true,
      ...(userId ? { fuser_key: userId } : {})
    };
    const url = `${API_URL}panel/update_auth/v3/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'PATCH',
      body: JSON.stringify(data)
    };
    return this._fetch(url, options)
      .then((response) => {
        return response ? response.json() : Promise.resolve();
      })
      .then((data: any) => {
        if (!data) return Promise.resolve();

        let toReturn;
        if (data?.no_merge) {
          setFieldValues(data.field_values);
        } else {
          data.completed_forms.forEach((formKey: string) => {
            if (!initState.formSessions[formKey])
              initState.formSessions[formKey] = {};
            initState.formSessions[formKey].form_completed = true;
          });
          toReturn = data;
        }

        // Need to wait until form_completed has been fetched before setting
        // authId, otherwise we would flash the onboarding questions before
        // LoginForm renders its children
        authState.setAuthId(authId);

        return Promise.resolve(toReturn);
      });
  }

  /**
   * Debounceable function responsible for pinging `/api/panel/custom/submit/<version>`
   */
  async _debouncedSubmitCustom(override: boolean) {
    if (Object.keys(this.pendingCustomFieldUpdates).length === 0) {
      // if no pending changes, no need to keep listening for unload events.
      this._removeCustomFieldListener();
      return;
    }

    if (!isInteractionDetected()) {
      return;
    }

    // If the previous flush hasn't finished yet, skip this cycle. The pending
    // updates stay queued and a new debounced cycle is scheduled so they get
    // submitted once the in-flight request completes.
    if (Object.keys(this.customSubmitInFlight).length) {
      this.debouncedSubmitCustom(override);
      return;
    }

    const uniqueId = generateId();
    let markSent: () => void = () => {};
    const sending = new Promise<void>((resolve) => (markSent = resolve));
    const req = (async () => {
      // Keep the whole flush registered as in flight, including this wait and
      // value resolution, so concurrent flushers cannot mistake it for a
      // completed request before the custom fields are sent.
      let stepAnswers = stepAnswersInFlight;
      while (stepAnswers) {
        await stepAnswers;
        if (stepAnswers === stepAnswersInFlight) break;
        stepAnswers = stepAnswersInFlight;
      }

      this.fieldSavesSending.add(sending);
      const customKeyValues = { ...this.pendingCustomFieldUpdates };
      this.pendingCustomFieldUpdates = {}; // Clear pending updates after copying them
      const repeatedFileKeys = this.pendingRepeatedFileKeys;
      this.pendingRepeatedFileKeys = new Set();

      const { userId } = initInfo();
      const url = `${API_URL}panel/custom/submit/v3/`;

      const jsonKeyVals: Record<string, any> = {};
      const formData = new FormData();
      const fileIndices: Record<string, { length: number; indices: number[] }> =
        {};

      await Promise.all(
        Object.entries(customKeyValues).map(async ([key, entry]) => {
          if (repeatedFileKeys.has(key)) {
            const vals = Array.isArray(entry)
              ? await Promise.all(entry)
              : entry == null
              ? []
              : [await entry];
            const indices: number[] = [];
            vals.forEach((val, index) => {
              if (val === null || val === undefined || val === '') return;
              if (!(val instanceof Blob))
                throw new Error(`${key} must contain files or empty rows`);
              formData.append('files', val);
              formData.append('file_keys', key);
              indices.push(index);
            });
            fileIndices[key] = { length: vals.length, indices };
            // The custom endpoint stores new uploads at new paths. It does not
            // return those paths, so a later step submit must resolve the files
            // again instead of sending paths from before this save.
            filePathMap[key] = null;
            delete fileDeduplicationCount[key];
            return;
          }
          if (Array.isArray(entry)) {
            // Need to resolve the promises for successful file upload.
            const vals = await Promise.all(entry);
            if (vals.some((val) => val instanceof Blob)) {
              vals.forEach((val) => {
                formData.append('files', val);
                formData.append('file_keys', key);
              });
              return;
            }
          }

          entry = await entry;
          if (entry instanceof Blob) {
            formData.append('files', entry);
            formData.append('file_keys', key);
            return;
          }

          jsonKeyVals[key] = entry;
        })
      );

      formData.set('custom_key_values', JSON.stringify(jsonKeyVals));
      if (Object.keys(fileIndices).length)
        formData.set(
          '__feathery_custom_file_indices',
          JSON.stringify(fileIndices)
        );
      // @ts-expect-error TS(2345): Argument of type 'boolean' is not assignable to pa... Remove this comment to see the full error message
      formData.set('override', override);
      if (this.formKey) {
        formData.set('form_key', this.formKey);
        if (this.version) formData.set('__feathery_version', this.version);
      }
      if (userId) formData.set('fuser_key', userId);

      const options: RequestOptions = {
        method: 'POST',
        body: formData,
        // Ran into a situation with Baldwin where request would not go through
        // with keepalive = true
        keepalive: false
      };

      // Here we can safely remove the listener because offlineRequestHandler has its own beforeunload
      this._removeCustomFieldListener();
      return this.offlineRequestHandler.runOrSaveRequest(
        () => this._fetch(url, options, true, true),
        url,
        options,
        'submit'
      );
    })();
    // Keep the wait and send under the same entry. Flushers only resolve once
    // the request, including its initial step-answer wait, has settled.
    const removeInFlight = () => {
      delete this.customSubmitInFlight[uniqueId];
      this.fieldSavesSending.delete(sending);
      markSent();
    };
    this.customSubmitInFlight[uniqueId] = req.then(
      removeInFlight,
      removeInFlight
    );
    return await req;
  }

  /**
   * If there is a pending invocation of submitCustom, this method calls it immediately
   */
  async flushCustomFields(override = true) {
    // we call the debounced method and then flush() to immediately submit changes
    // see: https://github.com/lodash/lodash/issues/4185#issuecomment-462388355
    this.debouncedSubmitCustom(override);
    let ret = await this.debouncedSubmitCustom.flush();
    // A flush cycle is skipped if a previous submission is still in flight, so
    // wait for in-flight submissions to settle and re-flush until any updates
    // still pending have actually been submitted
    while (Object.keys(this.customSubmitInFlight).length) {
      await Promise.all(Object.values(this.customSubmitInFlight));
      if (!Object.keys(this.pendingCustomFieldUpdates).length) break;
      this.debouncedSubmitCustom(override);
      ret = await this.debouncedSubmitCustom.flush();
    }
    return ret;
  }

  /**
   * `beforeunload` event handler that flushes the pending submit custom changes
   * when a user is attempting to exit the page.
   * Defined via an arrow function so that event handler has a consistent reference
   * when adding and removing the listener
   * @param event `BeforeUnloadEvent`
   * @returns
   */
  _flushCustomFieldsBeforeUnload = (event: BeforeUnloadEvent) => {
    // allow navigation if user has not interacted with form
    if (!isInteractionDetected()) return;

    event.preventDefault();
    this.flushCustomFields();
    return (event.returnValue = '');
  };

  _removeCustomFieldListener() {
    featheryWindow().removeEventListener(
      'beforeunload',
      this._flushCustomFieldsBeforeUnload
    );
  }

  _addCustomFieldListener() {
    featheryWindow().addEventListener(
      'beforeunload',
      this._flushCustomFieldsBeforeUnload
    );
  }

  getNoSave() {
    if (this._noSave !== undefined) return this._noSave;
    return initInfo().initNoSave;
  }

  async submitCustom(
    customKeyValues: { [key: string]: any },
    // Options
    {
      override = true,
      shouldFlush = false,
      repeatedFileKeys = []
    }: {
      override?: boolean;
      shouldFlush?: boolean;
      repeatedFileKeys?: string[];
    } = {}
  ) {
    if (this.draft || this.getNoSave()) return;
    if (Object.keys(customKeyValues).length === 0 && !shouldFlush) return;
    // If there are values passed, aggregate them in the pending queue
    Object.entries(
      this.formKey
        ? normalizeKnownAsciiValues(customKeyValues, this.formKey)
        : customKeyValues
    ).forEach(([key, value]) => {
      if (value !== undefined) this.pendingCustomFieldUpdates[key] = value;
    });
    repeatedFileKeys.forEach((key) => this.pendingRepeatedFileKeys.add(key));
    // if we don't want to override the existing values or the caller tells us to flush, immediately flush
    if (!override || shouldFlush) {
      return this.flushCustomFields(override);
    }
    if (Object.keys(this.pendingCustomFieldUpdates).length) {
      // if there are pending changes, prevent user from exiting page and losing them
      this._addCustomFieldListener();
    }
    // otherwise, ping the API in normal debounced cadence
    return this.debouncedSubmitCustom(override);
  }

  // servars = [{key: <servarKey>, <type>: <value>}]
  async submitStep(servars: any, step: any, hasNext: boolean) {
    if (this.draft || this.getNoSave()) return;

    const items = [
      ...step.buttons.filter(isStoreFieldValueAction),
      ...step.subgrids.filter(isStoreFieldValueAction)
    ];
    const hiddenFields: Record<string, any> = {};
    items.forEach(({ properties }: any) => {
      const fieldKey = properties.custom_store_field_key;
      const value = fieldValues[fieldKey];
      // need to include value === '' so that we can clear out hidden fields
      if (value !== undefined) hiddenFields[fieldKey] = value;
    });
    gatherTrustedFormFields(hiddenFields, this.formKey);

    const isFileServar = (servar: any) =>
      FILE_FIELD_TYPES.some((type) => type in servar);
    const jsonServars = servars.filter((servar: any) => !isFileServar(servar));
    const fileServars = servars.filter(isFileServar);
    // Read now, alongside the values the Form captured for this submit
    const logicSetFieldKeys = getFieldsSetOnlyByLogic(
      jsonServars.map((servar: any) => servar.key)
    );

    this.releaseHeldEvents();
    const earlierSubmissions = this.submitQueue;
    // Resolved once every answer request for this step settles. Registered before
    // anything is awaited so a rule that runs right after this call sees it.
    let answersSent: () => void = () => {};
    trackStepAnswers(
      new Promise<void>((resolve) => {
        answersSent = resolve;
      })
    );
    let answersStarted = false;
    const runSubmission = async (): Promise<unknown[]> => {
      // A step submission is the user's manual retry for answers still queued
      // from earlier steps, including a confirmation step with no fields.
      await this.offlineRequestHandler
        .resetAnswerWriteRetries()
        .catch((error: any) =>
          console.warn('Error resetting saved answer retries', error)
        );
      // With autosave, a field save already on its way lands before the step's
      // answers, so its older value can't replace them. Saves still waiting on
      // this step are left out: they follow its answers anyway
      const fieldSaves = this.autosaveEnabled
        ? [...this.fieldSavesSending]
        : [];
      const answerRequests = [
        fieldSaves.length
          ? Promise.all(fieldSaves).then(() =>
              this._submitJSONData(
                jsonServars,
                step.key,
                hasNext,
                logicSetFieldKeys
              )
            )
          : this._submitJSONData(
              jsonServars,
              step.key,
              hasNext,
              logicSetFieldKeys
            ),
        // An autosave upload of the same field finishes first, so the step's
        // upload is deduped against it rather than racing it
        ...fileServars.map((servar: any) =>
          this._afterFileAutosave(servar.key).then(() =>
            this._submitFileData(servar, step.key)
          )
        )
      ];
      answersStarted = true;
      // A failed request must not release custom writes while a sibling upload
      // can still finish and overwrite them. Keep submission rejection separate.
      Promise.allSettled(answerRequests).then(answersSent);
      const tasks = [
        earlierSubmissions.catch(() => undefined),
        this.submitCustom(hiddenFields, { shouldFlush: true }),
        ...answerRequests
      ];
      this.submissionResults.set(submission, Promise.allSettled(tasks));
      return Promise.all([tasks[0], tasks[1], Promise.all(answerRequests)]);
    };
    const submission = runSubmission();
    submission.catch(() => {
      // Setup can fail before any answer requests exist; those failures must
      // release the gate too, without bypassing the all-settled wait above.
      if (!answersStarted) answersSent();
    });

    // Maintain submitQueue semantics so downstream consumers (like registerEvent)
    // still see actual success/failure while preventing previous rejections
    // from blocking new submit attempts. It is set before anything is awaited,
    // so an event registered right after this call waits behind this save.
    this.submitQueue = submission;

    return submission;
  }

  // Submit only specific file/signature servars without submitting the rest of
  // the step. Used to auto-submit an AI extraction's file field(s) on trigger,
  // independent of the button's "Validate & Submit Step" toggle. Re-submitting
  // an already-submitted file is a safe no-op (deduped client-side by field and
  // server-side by S3 path).
  // fileEntries = [{servar: {key, <type>: <value>}, stepKey}]
  async submitFiles(fileEntries: { servar: any; stepKey: string }[]) {
    if (this.draft || this.getNoSave()) return;
    if (!fileEntries.length) return;

    this.releaseHeldEvents();
    const tasks = [
      this.submitQueue.catch(() => undefined),
      ...fileEntries.map(({ servar, stepKey }) =>
        this._submitFileData(servar, stepKey)
      )
    ];
    const submission = Promise.all(tasks);
    this.submissionResults.set(submission, Promise.allSettled(tasks));
    this.submitQueue = submission;
    return submission;
  }

  // Uploads autosaved files one at a time per field. Kept out of submitQueue,
  // so a failed background upload doesn't fail the step's events
  autosaveFiles(fileEntries: { servar: any; stepKey: string }[]) {
    if (this.draft || this.getNoSave()) return Promise.resolve();
    return Promise.all(
      fileEntries.map(({ servar, stepKey }) => {
        const upload = this._afterFileAutosave(servar.key).then(() =>
          this._submitFileData(servar, stepKey)
        );
        this.fileAutosaves[servar.key] = upload;
        return upload;
      })
    );
  }

  _afterFileAutosave(fieldKey: string) {
    return (this.fileAutosaves[fieldKey] ?? Promise.resolve()).catch(
      () => undefined
    );
  }

  // After the server's copy of a field's files is cleared, so the next submit
  // uploads them again rather than deduping against the old upload
  forgetUploadedFile(fieldKey: string) {
    fileRetryStatus[fieldKey] = false;
    delete fileDeduplicationCount[fieldKey];
  }

  // Withdraws an autosaved value not sent yet, unless something newer replaced it
  discardPendingCustomField(fieldKey: string, value: unknown) {
    if (
      fieldKey in this.pendingCustomFieldUpdates &&
      this.pendingCustomFieldUpdates[fieldKey] === value
    )
      delete this.pendingCustomFieldUpdates[fieldKey];
  }

  async registerEvent(eventData: any) {
    if (this.draft) return;

    // A submit event means the step was submitted — record it so the
    // stepper reflects which steps are completed vs merely skipped over.
    if (eventData.event === STEP_EVENT_SUBMIT)
      markStepCompleted(eventData.step_key);

    // Stamp now so queued or replayed events keep when they actually happened
    const timedEvent = { ...eventData, timestamp: new Date().toISOString() };

    if (!isInteractionDetected() || this.userEventQueue.isReplayingEvents()) {
      // It waits behind the submissions made so far once replayed, not the
      // ones in flight when it is replayed
      const heldEvent: HeldEvent = {
        eventData: timedEvent,
        earlierSubmissions: this.submitQueue
      };
      return this.userEventQueue.enqueue(heldEvent);
    }

    return this._registerEventInternal(timedEvent);
  }

  // `earlierSubmissions` is the submit queue the event waits behind; by default
  // the current one, read when the event is about to go out
  private async _registerEventInternal(
    eventData: any,
    earlierSubmissions?: Promise<any>
  ) {
    await initFormsPromise;

    const { userId, collaboratorId } = initInfo();

    const url = `${API_URL}event/`;
    const data: Record<string, any> = {
      form_key: this.formKey,
      ...eventData,
      ...(userId ? { fuser_key: userId } : {}),
      __feathery_sdk_version: __PACKAGE_VERSION__,
      event_id: generateId()
    };
    if (collaboratorId) data.collaborator_user = collaboratorId;
    if (this.formFill) data.robin_fill = true;
    if (this.version) data.__feathery_version = this.version;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify(data)
    };

    let prom = null;
    let stepKey = '';
    if (eventData.event === STEP_EVENT_LOAD) {
      stepKey = eventData.previous_step_key;
    } else {
      stepKey = eventData.step_key;
      prom = this.flushCustomFields();
    }

    const triggerEvent = async () => {
      // Let a failed submit enter the offline queue before the event handler
      // checks that queue. The event itself may proceed after a network error,
      // but only after its save has been queued for replay.
      await (earlierSubmissions ?? this.submitQueue).catch((error) => {
        if (!(error instanceof TypeError)) throw error;
      });
      return this.offlineRequestHandler.runOrSaveRequest(
        () => this._fetch(url, options, true, true),
        url,
        options,
        'registerEvent',
        stepKey,
        { requireAcknowledgement: !!eventData.completed }
      );
    };

    // Completion must not be acknowledged before the custom field writes
    // settle; on a network failure the queued write makes completion refuse.
    // Any other event goes out regardless of the flush, as step tracking and
    // backend integrations depend on it.
    let eventPromise: Promise<any>;
    if (!prom) eventPromise = triggerEvent();
    else if (eventData.completed)
      eventPromise = prom
        .catch((error) => {
          if (!(error instanceof TypeError)) throw error;
        })
        .then(triggerEvent);
    else {
      const sending = triggerEvent();
      // Its outcome reaches the caller through eventPromise, which may only
      // pick it up once the flush settles
      sending.catch(() => {});
      // Settles once the event is out, then reports a failed flush
      eventPromise = prom.then(
        () => sending,
        async (flushError) => {
          await sending;
          throw flushError;
        }
      );
    }

    // Callers still see the rejection; the shared chain must not stay rejected
    this.eventQueue = this.eventQueue.then(() => eventPromise.catch(() => {}));
    return eventPromise;
  }

  runServerSideLogicRule(id: string) {
    const { userId, collaboratorId } = initInfo();
    const data: any = {
      id: id,
      form_key: this.formKey,
      fuser_key: userId
    };
    if (collaboratorId) data.collaborator_id = collaboratorId;

    const url = `${API_URL}panel/logic-rule/execute/`;
    const options = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify(data),
      keepalive: false
    };

    return this._fetch(url, options).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  AI_CHECK_INTERVAL = 2000;
  AI_MAX_TIME = 10 * 60 * 1000;
  COMPUTER_AGENT_MAX_TIME = 30 * 60 * 1000;

  // AI
  async runAIExtraction({
    extractionId,
    options,
    pages,
    setPollFuserData,
    onStatusUpdate
  }: {
    extractionId: string;
    options: ExtractionActionOptions | boolean;
    pages?: PageSelectionInput;
    setPollFuserData?: any;
    onStatusUpdate?: any;
  }) {
    const { userId, sdkKey, collaboratorId } = initInfo();
    return await extractAIDocument(
      sdkKey,
      extractionId,
      options,
      userId,
      pages,
      undefined,
      collaboratorId,
      this.AI_CHECK_INTERVAL,
      this.AI_MAX_TIME,
      () => setPollFuserData?.(true),
      onStatusUpdate,
      this.formKey
    );
  }

  async runComputerAgent(
    agentId: string,
    options: RunComputerAgentOptions = {}
  ) {
    const { userId, sdkKey } = initInfo();
    await this.submitQueue;
    const url = `${API_URL}computer-agent/run/`;
    const reqOptions = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({
        agent_id: agentId,
        fuser_key: userId,
        panel_key: this.formKey
      })
    };
    const res = await this._fetch(url, reqOptions, false);
    if (!res || res.status !== 201)
      return { ok: false, error: (await res?.text()) ?? '' };

    const payload = await res.json();
    const pollUrl =
      `${API_URL}computer-agent/run/completion/` +
      `?fid=${userId}&rid=${payload.run_id}`;
    const poll = pollForCompletion(
      sdkKey,
      pollUrl,
      this.AI_CHECK_INTERVAL,
      this.COMPUTER_AGENT_MAX_TIME,
      'Computer agent',
      options.onStatusUpdate
    ).then((data) => {
      options.onComplete?.(data);
      return data;
    });

    if (!options.waitForCompletion) return { ok: true, payload };
    return { ok: true, payload: { ...payload, ...(await poll) } };
  }

  async forwardInboxEmail({ options }: { options: ForwardInboxEmailOptions }) {
    const { userId, sdkKey } = initInfo();
    const forwardUserId = options.submissionId || userId;

    if (!forwardUserId) {
      throw new Error('No submission ID or user ID available for forwarding');
    }

    await forwardInboxEmail(
      sdkKey,
      forwardUserId,
      options,
      undefined,
      this.formKey
    );
  }

  async getConfig(configParams: GetConfigParams) {
    const url = `${API_URL}account/config/`;
    const reqOptions = {
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
      body: JSON.stringify({ ...configParams, form_key: this.formKey })
    };
    const res = await this._fetch(url, reqOptions, false);
    if (res && res.status === 200) return await res.json();
    else return [];
  }

  // Shared with server-side rules. An unavailable screening resolves: only clear is a pass
  screenSanctions(params: SanctionsScreenParams) {
    const { sdkKey, userId, initNoSave } = initInfo();
    // The record keeps the name, and the API can't see an embed's noSave
    if (this.getNoSave() || initNoSave)
      return Promise.reject(
        new Error(
          'Sanctions screening failed: Sanctions screening needs a form that saves data, to keep its record'
        )
      );
    return apiScreenSanctions(sdkKey, params, this.formKey, userId);
  }

  // Collaboration
  async verifyCollaborator(email: string) {
    const { userId, collaboratorId } = initInfo();
    const params: Record<string, any> = {
      fuser_key: userId,
      email,
      form_key: this.formKey
    };
    if (collaboratorId) params.collaborator_user = collaboratorId;
    const url = `${API_URL}collaborator/verify/?${encodeGetParams(params)}`;
    return this._fetch(url).then((response) =>
      response ? response.json() : Promise.resolve()
    );
  }

  async inviteCollaborator(usersGroups: string[], templateId: string) {
    const { userId, collaboratorId, sdkKey } = initInfo();
    const res = await apiInviteFormCollaborator(
      sdkKey,
      this.formKey,
      templateId,
      usersGroups,
      userId,
      collaboratorId
    );

    if (res && res.ok) {
      return res;
    } else throw Error(parseInviteError(res?.error));
  }

  async rewindCollaboration(templateId: string, rewindEmailKey: string) {
    const { userId } = initInfo();
    const data: Record<string, any> = {
      form_key: this.formKey,
      fuser_key: userId,
      template_id: templateId
    };
    const email = fieldValues[rewindEmailKey];
    if (email) data.rewind_email = email;

    const url = `${API_URL}collaborator/rewind/`;
    return this._fetch(
      url,
      {
        headers: { 'Content-Type': 'application/json' },
        method: 'PATCH',
        body: JSON.stringify(data)
      },
      false
    ).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  async setTaskStatus(templateId: string, taskStatusId: string) {
    const { userId, collaboratorId, sdkKey } = initInfo();
    const res = await apiSetTaskStatus(
      sdkKey,
      this.formKey,
      templateId,
      taskStatusId,
      userId,
      collaboratorId
    );

    if (res && res.ok) {
      return res.payload;
    } else throw Error(parseAPIError(res));
  }

  async setCollaboratorAsCompleted(templateId: string) {
    const { userId } = initInfo();
    const data: Record<string, any> = {
      form_key: this.formKey,
      fuser_key: userId,
      template_id: templateId
    };

    const url = `${API_URL}collaborator/complete/`;
    return this._fetch(
      url,
      {
        headers: { 'Content-Type': 'application/json' },
        method: 'PATCH',
        body: JSON.stringify(data)
      },
      false
    ).then(async (response) => {
      if (response) {
        if (response.ok) return await response.json();
        else throw Error(parseAPIError(await response.json()));
      }
    });
  }

  async generateDocuments({
    documentIds,
    download = false,
    merge = false,
    repeatable = false,
    zipName,
    mergedFileName,
    hubAssociation
  }: {
    documentIds: string[];
    download?: boolean;
    merge?: boolean;
    repeatable?: boolean;
    zipName?: string;
    mergedFileName?: string;
    hubAssociation?: HubAssociation;
  }) {
    const { userId, sdkKey } = initInfo();
    const payload = this.draft
      ? await (
          (await this._getIntegrationClient()) as any
        ).generateEnvelopesForEditor({
          documentIds,
          signers: [],
          repeatable,
          runAsync: true,
          toolbarActions: [],
          mergeDocs: merge,
          mergedFileName,
          openInEditor: false,
          envelopeAction: 'fill',
          hubAssociation
        })
      : await apiGenerateFormDocuments({
          sdkKey,
          formId: this.formKey,
          documentIds,
          userId,
          envelopeAction: 'fill',
          mergeDocuments: merge,
          repeatable,
          mergedFileName,
          hubAssociation
        });
    if (!payload || payload.status === 'error')
      throw Error(payload?.message || 'Document generation failed');

    const files = payload?.files;
    if (download) await downloadAllFileUrls(files, zipName);
    return { files };
  }

  async resetPendingFileUploads(fieldKeys: string[]) {
    if (!fieldKeys.length) return;
    await initFormsPromise;
    const { userId } = initInfo();
    if (!userId) return;
    const url = `${API_URL}panel/step/submit/file/${userId}/`;
    await Promise.all(
      fieldKeys.map((key) =>
        this.offlineRequestHandler.resetRetryAttemptsByUrl(url, {
          fieldKey: key
        })
      )
    );
    this.offlineRequestHandler.replayRequests().catch(() => {});
  }

  // Delegates to client-utils so the browser and the server-side lambdas
  // share one request shape. `create` + verification 'unverified'
  // stages `rows` as an import batch; when the button action configures an
  // ID field, the current user's key is the batch value - stamped into that
  // field server-side - so a pending import survives reloads without a
  // dedicated backend column.
  async dataHubAction(options: HubActionOptions) {
    const { sdkKey, userId } = initInfo();
    const resolved =
      options.operation === 'create' && options.idFieldId && !options.idValue
        ? { ...options, idValue: userId }
        : options;
    return apiDataHubAction(sdkKey, resolved, this.formKey, userId);
  }

  async searchHubRelationOptions(
    hubId: string,
    fieldKey: string,
    {
      search = '',
      entryId,
      signal
    }: { search?: string; entryId?: string; signal?: AbortSignal } = {}
  ): Promise<{ results: { id: string; label: string; linked?: boolean }[] }> {
    const params = new URLSearchParams({ field: fieldKey, search });
    if (entryId) params.set('entry_id', entryId);
    if (this.formKey) params.set('form_key', this.formKey);
    const res = await this._fetch(
      `${API_URL}hub/${hubId}/relation_options/?${params.toString()}`,
      { method: 'GET', signal },
      false,
      true
    );
    if (!res) throw Error('Could not load relationship options');
    if (!res.ok) {
      const error = await res.json();
      const detail =
        Array.isArray(error) && typeof error[0] === 'string'
          ? error[0]
          : error.detail ?? error;
      throw Error(parseAPIError(detail));
    }
    return res.json();
  }

  // `hubKeys` resolves hubs by key as well as id, for a table whose hub is
  // named at runtime by a hidden field's value.
  async getHubSchemas(hubIds: string[], hubKeys: string[] = []) {
    const params = new URLSearchParams({ hub_ids: hubIds.join(',') });
    if (hubKeys.length) params.set('hub_keys', hubKeys.join(','));
    if (this.formKey) params.set('form_key', this.formKey);
    const url = `${API_URL}hub/schema/?${params.toString()}`;
    const res = await this._fetch(
      url,
      { headers: { 'Content-Type': 'application/json' }, method: 'GET' },
      false
    );
    if (res) {
      if (res.ok) return await res.json();
      throw Error(parseAPIError(await res.json()));
    }
    return { hubs: [] };
  }
}

const LAZY_INTEGRATION_METHODS: (keyof IntegrationOnlyMethods)[] = [
  'fetchPlaidLinkToken',
  'fetchPlaidVerificationStatus',
  'submitPlaidUserData',
  'fetchArgyleUserToken',
  'listSalesforceDocumentSync',
  'retrySalesforceDocumentSync',
  'listAccountCredentials',
  'selectAccountCredential',
  'disconnectAccount',
  'deleteAccountCredential',
  'startAccountConnect',
  'getAccountConnectStatus',
  'completeAccountConnect',
  'browseAccountResources',
  'saveAccountConfig',
  'triggerFlinksIframeAuthorization',
  'triggerFlinksLoginId',
  'addressSearchResults',
  'addressDetail',
  'verifyRecaptchaToken',
  'setupPaymentIntent',
  'retrievePaymentMethodData',
  'createPayment',
  'createCheckoutSession',
  'sendEmailOTP',
  'sendSMSMessage',
  'verifyOTP',
  'generateEnvelopes',
  'saveEnvelopeFile',
  'listEnvelopeVersions',
  'getEnvelopeVersion',
  'closeEnvelopeVersion',
  'restoreEnvelopeVersion',
  'renameEnvelopeVersion',
  'finalizeEnvelope',
  'downloadEnvelopePdf',
  'getCurrentEnvelope',
  'finalizeEnvelopeReview',
  'sendDocusignEnvelope',
  'getDocusignEnvelope',
  'getDocusignBrands',
  'updateDocusignEnvelope',
  'uploadFileToEgnyte',
  'createEgnyteFolder',
  'listEgnyteFolder',
  'getEgnyteFile',
  'generateQuikEnvelopes',
  'getQuikForms',
  'getQuikFormRoles',
  'getQuikAccountForms',
  'pollPersonaResponse',
  'telesignSilentVerification',
  'telesignPhoneType',
  'telesignSendOTP',
  'telesignVerifyOTP',
  'sendEmail',
  'alloyJourneyApplication',
  'createLoanProCustomerWithAuthorizedEmail',
  'searchLoanProCustomerByAuthorizedEmail',
  'schwabCreateContact',
  'customRolloutAction',
  'fetchSalesforcePicklistOptions'
];

for (const method of LAZY_INTEGRATION_METHODS) {
  (FeatheryClient.prototype as any)[method] = function (
    this: FeatheryClient,
    ...args: any[]
  ) {
    const syncIc = (this as any)._getIntegrationClientSync();
    if (syncIc) return (syncIc as any)[method](...args);
    return (this as any)
      ._getIntegrationClient()
      .then((ic: any) => ic[method](...args));
  };
}

export default FeatheryClient;
