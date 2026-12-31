import FingerprintJS from '@fingerprintjs/fingerprintjs';
import { v4 as uuidv4 } from 'uuid';

import FeatheryClient, {
  updateLocalBackendUrl,
  updateRegionApiUrls
} from './featheryClient';
import * as errors from './error';
import {
  featheryWindow,
  getCookie,
  runningInClient,
  setCookie
} from './browser';
import {
  getLinkTokenFromUrl,
  getStoredLinkSecret,
  LINK_TOKEN_PARAM,
  storeLinkSecret,
  type LinkRedemption
} from './accessLink';
import { remountAllForms, rerenderAllForms } from './formHelperFunctions';
import internalState from './internalState';
import { parseUserVal } from './entities/Field';
import { authState } from '../auth/LoginForm';
// mask.ts imports nothing, so this stays free of the import cycles the rest of
// the elements tree would introduce here.
import { showsFormatInText } from '../elements/fields/TextField/mask';
import { registerOptionLabels } from './optionLabels';
import { normalizeAsciiFieldValues } from './ascii';
import {
  markFieldsSetByLogic,
  resetFieldValueSources
} from './fieldValueSources';
import { setCspNonce } from './csp';
import {
  isSelectionField,
  toSelectionFieldValue
} from './fieldHelperFunctions';

export type FeatheryFieldTypes =
  | null
  | boolean
  | string
  | string[]
  | number
  | number[]
  | Promise<File>
  | Promise<File>[]
  | Record<string, any>;

export type FieldValues = {
  [fieldKey: string]: FeatheryFieldTypes;
};

/** Options accepted by {@link init}. */
type InitOptions = {
  /**
   * Unique ID of the user filling out forms. Anything unique per user works.
   * If omitted, Feathery generates one and tracks it with `userTracking`.
   */
  userId?: string;
  /**
   * When `userId` is passed and differs from the ID in the tracking cookie,
   * save it to the cookie so later visits resume as that user. Defaults to `true`.
   */
  cacheUserId?: boolean;
  /** @internal */
  collaboratorId?: string;
  /** @internal */
  collaboratorReview?: '' | 'readOnly' | 'editable';
  /**
   * IDs of forms to fetch during initialization, so they render faster later.
   */
  preloadForms?: string[];
  /**
   * How Feathery generates and remembers user IDs when `userId` isn't passed.
   * Cookies can be cleared by the user; fingerprints persist. Defaults to `'cookie'`.
   */
  userTracking?: 'cookie' | 'fingerprint';
  /**
   * Comma-separated ISO 639-1 codes, in priority order, e.g. `'es,fr'`. Forms show
   * in the first language that has an uploaded translation, or as written in the editor otherwise.
   */
  language?: string;
  /**
   * Name of a dashboard theme to apply to every form shown this session instead of
   * each form's own theme, e.g. for dark mode. Assets missing from the new theme
   * are swapped for same-named assets or dropped.
   */
  theme?: string;
  /** Don't send form data to Feathery's servers. Available on the Business plan. */
  noSave?: boolean;
  /**
   * Token from a one-time or expiring access link. Read from the `_lt` URL
   * param when not passed.
   */
  linkToken?: string;
  /**
   * The form's secret, which lets a login-protected form render in an embed you
   * trust. Show only one form with a secret per page if it uses API connectors,
   * AI extractions, invites or document generation.
   */
  // The one-form limit lasts until @feathery/client-utils forwards request
  // options to its header provider.
  secret?: string;
  /**
   * Content-Security-Policy nonce of the host page. Feathery adds it to every
   * script and style tag it injects, including those inside custom component
   * iframes, so forms render under a strict CSP without `'unsafe-inline'`.
   */
  cspNonce?: string;
  /** @internal */
  _enterpriseRegion?: string;
  _localBackendUrl?: string;
};

type InitState = {
  initialized: boolean;
  sdkKey: string;
  overrideUserId: boolean;
  formSchemas: { [formId: string]: any };
  formSessions: { [formId: string]: any };
  fieldValuesInitialized: boolean;
  redirectCallbacks: Record<string, any>;
  renderCallbacks: Record<string, Record<string, any>>;
  remountCallbacks: Record<string, any>;
  defaultErrors: Record<string, string>;
  isTestEnv: boolean;
  theme: string;
  region: string;
  initNoSave: boolean;
  _internalUserId: string;
  authenticationError?: string;
  // Device secret this browser received when it redeemed `linkToken`. Empty
  // until the link's Continue screen is confirmed, and for expiring links,
  // which are not single use and so never need redeeming.
  linkSecret: string;
  formSecrets: Record<string, string>;
  // Step keys the user has completed (i.e. submitted), loaded lazily when a
  // stepper renders and updated as the user advances. Used to render stepper
  // completion so a step skipped over (navigated past without submitting)
  // stays uncompleted.
  completedSteps: Set<string>;
  // Form keys whose completed steps have already been fetched, so a stepper
  // only triggers the request once per form.
  completedStepsLoaded: Set<string>;
  // Every field key defined on the loaded forms and the org, whether or not the
  // user has a value for it. Lets text variables tell an unfilled field apart
  // from a name that doesn't resolve to any field.
  knownFieldKeys: Set<string>;
  // Number fields that opted into showing their format in text variables,
  // keyed by field key — all a text variable carries. A key that isn't here
  // interpolates its raw value, which is what every field did before the
  // option existed.
  textVariableFormats: Record<string, any>;
} & InitOptions;

let initFormsPromise: Promise<void> = Promise.resolve();
export const defaultClient = new FeatheryClient();
const initState: InitState = {
  initialized: false,
  userTracking: 'cookie',
  _internalUserId: '',
  sdkKey: '',
  userId: '',
  collaboratorId: '',
  collaboratorReview: '',
  overrideUserId: false,
  linkToken: '',
  linkSecret: '',
  secret: '',
  formSecrets: {},
  language: '',
  formSchemas: {},
  formSessions: {},
  defaultErrors: {},
  // Since all field values are fetched with each session, only fetch field
  // values on the first session request
  fieldValuesInitialized: false,
  redirectCallbacks: {},
  renderCallbacks: {},
  remountCallbacks: {},
  isTestEnv: false,
  initNoSave: false,
  theme: '',
  region: '',
  completedSteps: new Set(),
  completedStepsLoaded: new Set(),
  knownFieldKeys: new Set(),
  textVariableFormats: {}
};
let fieldValues: FieldValues = {};
let filePathMap: Record<string, null | string | (string | null)[]> = {};
// Tracks number of files in last submission (prevents duplicate successful uploads)
export const fileDeduplicationCount: Record<string, string> = {};
// Tracks last submission result (true=success, false=failed, undefined=never tried)
export const fileRetryStatus: Record<string, boolean> = {};
// File fields whose values were restored from the server, not uploaded here
export const restoredFileKeys = new Set<string>();

/**
 * Initializes the SDK with your SDK key and the current user. Call it once, before
 * rendering a form or using any other SDK function.
 *
 * @param sdkKey - Admin or user SDK key, from your Feathery dashboard. With a user SDK key the user ID is inferred from the key.
 * @param options - User, preloading, language and theme options.
 * @returns A promise that resolves with the user ID the session ended up with.
 *
 * @remarks
 * Only the first call takes effect; later calls resolve with the current user ID
 * and ignore their options. Use {@link updateUserId} or {@link updateTheme} to
 * change the user or theme afterwards.
 *
 * Throws if `sdkKey` is missing or if `options.userId` is passed but empty.
 *
 * @example
 * ```tsx
 * import { init, Form } from '@feathery/react';
 *
 * init('<SDKKey>', {
 *   userId: 'user-123',
 *   preloadForms: ['aBcDeF'],
 *   language: 'es,fr'
 * });
 *
 * export default function App() {
 *   return <Form formId='aBcDeF' />;
 * }
 * ```
 *
 * @example
 * ```js
 * Feathery.init('<SDKKey>', {
 *   userId: 'user-123',
 *   preloadForms: ['aBcDeF'],
 *   language: 'es,fr'
 * });
 * Feathery.renderAt('container', { formId: 'aBcDeF' });
 * ```
 *
 * @example
 * Wait for the user ID Feathery assigned:
 * ```ts
 * const userId = await init('<SDKKey>');
 * ```
 *
 * @category Setup
 */
function init(sdkKey: string, options: InitOptions = {}): Promise<string> {
  if (!sdkKey || typeof sdkKey !== 'string') {
    throw new errors.SDKKeyError();
  }

  // If client attempts to set userId but it's not yet valid, don't initialize
  // until it becomes valid
  if (
    options.userId !== undefined &&
    (!options.userId || typeof options.userId !== 'string')
  ) {
    throw new errors.UserIdError();
  }

  if (initState.initialized) return Promise.resolve(initState.userId ?? ''); // can only be initialized one time per load
  logFeatheryBadge();

  initState.initialized = true;
  // Clear any previous authentication errors on new initialization
  initState.authenticationError = undefined;

  initState.sdkKey = sdkKey;
  if (options._enterpriseRegion)
    initState.region = options._enterpriseRegion.toLowerCase();
  updateLocalBackendUrl(options._localBackendUrl);
  updateRegionApiUrls(initState.region);

  if (options.userId) {
    initState.userId = options.userId;
    initState.overrideUserId = true;
  }
  if (options.noSave) initState.initNoSave = true;
  if (options.userTracking) initState.userTracking = options.userTracking;
  if (options.theme) initState.theme = options.theme;
  if (options.collaboratorId) initState.collaboratorId = options.collaboratorId;
  if (options.linkToken) initState.linkToken = options.linkToken;
  if (options.secret) initState.secret = options.secret.trim();
  if (options.collaboratorReview)
    initState.collaboratorReview = options.collaboratorReview;
  if (options.cspNonce) setCspNonce(options.cspNonce);
  if (options.language) {
    const langPieces = options.language.split(',');
    initState.language = langPieces.map((piece) => piece.trim()).join(',');
  }

  // NextJS support
  if (runningInClient()) {
    // Dynamically load libraries that must be client side
    global.scriptjsLoadPromise = import(
      /* webpackChunkName: "scriptjs" */ 'scriptjs'
    );

    // An explicit option wins over the URL so a host page can pass a token it
    // resolved itself.
    if (!initState.linkToken) initState.linkToken = getLinkTokenFromUrl();
    if (initState.linkToken)
      initState.linkSecret = getStoredLinkSecret(initState.linkToken);

    // Client-side tracking logic. A link token does not suppress this: the link
    // only decides the submission once the backend accepts it, and a token
    // minted for another form is ignored there. The session endpoint overrides
    // `fuser_key` whenever a link resolves and answers with `new_user_id`, so
    // sending the tracked id alongside the header costs nothing and keeps every
    // form on the page that the link does not open working normally.
    if (initState.userTracking === 'cookie') {
      const cookieKey = `feathery-user-id-${sdkKey}`;
      const cookieId = getCookie(cookieKey) || uuidv4();
      if (!initState.userId) {
        initState.userId = cookieId;
        setCookie(cookieKey, cookieId);
      } else if (
        initState.userId !== cookieId &&
        (options.cacheUserId ?? true)
      ) {
        // If user ID is manually specified, override and save cookie
        setCookie(cookieKey, initState.userId);
      }
    } else if (initState.userTracking === 'fingerprint') {
      if (!initState.userId) {
        initFormsPromise = FingerprintJS.load()
          .then((fingerprintAgent) => fingerprintAgent.get())
          .then((result) => {
            initState.userId = result.visitorId;
          });
      }
    }
  }

  initFormsPromise = initFormsPromise.then(() =>
    _fetchFormData(options.preloadForms ?? [])
  );
  return initFormsPromise.then(() => initState.userId ?? '');
}

// must be called after userId loads
function _fetchFormData(formIds: string[]) {
  formIds.forEach((key) => {
    const formClient = new FeatheryClient(key);
    formClient
      .fetchCacheForm(undefined, { suppressAuthError: true })
      .then((stepsResponse: any) => {
        if (!stepsResponse?.steps) return;
        initState.formSchemas[key] = stepsResponse;
        registerTextVariableFields(stepsResponse);
      });
  });
}

function initInfo() {
  const { sdkKey } = initState;
  if (!sdkKey) throw new errors.SDKKeyError('SDK key has not been set');
  return initState;
}

function handleNewUserSearchParams(newUserId: string) {
  // removes any search params starting with '_'
  // if _id is present, replace it with new user id
  const searchParams = new URLSearchParams(location.search);
  const paramsToDelete: string[] = [];

  let hadIdParam = false;
  searchParams.forEach(function (value, key) {
    if (key === '_id') {
      hadIdParam = true;
    }
    // The access link token outlives a user-id rewrite: the device that
    // redeemed the link keeps reopening the form through it.
    if (
      key.charAt(0) === '_' &&
      !['_slug', '_locale', LINK_TOKEN_PARAM].includes(key)
    ) {
      paramsToDelete.push(key);
    }
  });

  for (let i = 0; i < paramsToDelete.length; i++) {
    searchParams.delete(paramsToDelete[i]);
  }

  if (hadIdParam) {
    searchParams.set('_id', newUserId);
  }

  const newSearch = searchParams.toString();
  const newUrl = location.pathname + (newSearch ? '?' + newSearch : '');

  featheryWindow().history.replaceState({}, '', newUrl);
}

/**
 * Drop everything scoped to the submission being filled out. Called whenever
 * the SDK switches to a different submission, so the previous one's values,
 * files, and cached sessions can't bleed into the new one.
 */
function resetSubmissionState(): void {
  fieldValues = {};
  filePathMap = {};
  restoredFileKeys.clear();
  resetFieldValueSources();
  initState.formSessions = {};
  initState.fieldValuesInitialized = false;
}

/**
 * Switches the session to a different user, or renames the current user.
 *
 * @param newUserId - The user ID to switch to. If omitted, Feathery generates a new unique ID.
 * @param merge - If `true`, the current user's data (field values, metrics) is merged into `newUserId` and the form stays mounted. If `false`, the session starts fresh as `newUserId`. Defaults to `false`.
 *
 * @remarks
 * Without `merge`, field values from the previous user are cleared, internal `_`
 * URL parameters are stripped, and every rendered form remounts (the page reloads
 * if the user is logged in).
 *
 * The new ID is saved to the tracking cookie when `userTracking` is `'cookie'`.
 *
 * @example
 * ```ts
 * import { updateUserId } from '@feathery/react';
 *
 * // After your own login, attach the anonymous session to the real user
 * await updateUserId(account.id, true);
 * ```
 *
 * @category Setup
 */
async function updateUserId(newUserId?: string, merge = false): Promise<void> {
  if (!newUserId) newUserId = uuidv4();
  if (merge) await defaultClient.updateUserId(newUserId, true);
  initState.userId = newUserId;
  if (initState.userTracking === 'cookie') {
    setCookie(`feathery-user-id-${initState.sdkKey}`, newUserId);
  }
  if (!merge) {
    resetSubmissionState();
    // Clear URL hash on new session if not tracking location
    handleNewUserSearchParams(newUserId);
    // Need to fully reload page if auth since LoginForm isn't yet accounted
    // for by rerenderAllForms
    if (authState.authId) location.reload();
    else remountAllForms();
  } else {
    // A merge keeps the forms mounted, so hosts are told the submission identity changed
    Object.values(internalState).forEach((formState) =>
      formState?.runtimeListeners?.forEach((listener) =>
        listener({ type: 'identity' })
      )
    );
  }
}

/**
 * Point the SDK at the submission a redeemed access link opens. Like a user id
 * change this switches submissions mid-session, so it clears the previous one's
 * values, files, and cached sessions.
 *
 * `overrideUserId` marks the submission as preassigned rather than tracked. The
 * session endpoint reads it as "this form tracks users" (so a reopened link
 * comes back with its saved step, back nav, and completion state), and AB
 * variant assignment skips a preassigned submission since it is already bound
 * to the form the link was minted against.
 */
function adoptLinkRedemption(token: string, redemption: LinkRedemption): void {
  initState.linkSecret = redemption.device_secret;
  storeLinkSecret(token, redemption.device_secret);

  initState.userId = redemption.fuser_key;
  initState.overrideUserId = true;
  // Always assigned: a link outside a collaborative form redeems to null, and
  // that has to clear any collaborator the page was opened with.
  initState.collaboratorId = redemption.collaborator_id ?? '';

  resetSubmissionState();
}

/**
 * Switches every rendered form to a different dashboard theme, e.g. to follow the
 * site's dark mode.
 *
 * @param newTheme - Name of the theme as it appears in your dashboard. Pass an empty string to go back to each form's own theme.
 *
 * @remarks
 * Forms remount to apply the theme. It overrides the `theme` option passed to {@link init}.
 *
 * @example
 * ```ts
 * import { updateTheme } from '@feathery/react';
 *
 * const dark = window.matchMedia('(prefers-color-scheme: dark)');
 * dark.addEventListener('change', (e) => updateTheme(e.matches ? 'Dark' : ''));
 * ```
 *
 * @category Setup
 */
async function updateTheme(newTheme = '') {
  initState.theme = newTheme;
  await remountAllForms(true);
}

export function normalizeKnownAsciiValues<T extends Record<string, any>>(
  values: T,
  formKey?: string
): T {
  const fields = new Map<string, { type: string }>();
  Object.entries(initState.formSchemas).forEach(([key, schema]) => {
    if (
      !schema.ascii_only ||
      (formKey && key !== formKey && schema.new_form_id !== formKey)
    )
      return;
    Object.values(schema.steps ?? {}).forEach((step: any) => {
      (step.servar_fields ?? []).forEach(({ servar }: any) =>
        fields.set(servar.key, servar)
      );
    });
  });
  return normalizeAsciiFieldValues(values, fields, fields.size > 0);
}

// fieldValues is shared by every loaded form, so a key is converted only when
// every form that has it agrees it is a selection field with the same repeat
// shape. Keys on no loaded form are left alone.
export function findSelectionServars(keys: string[]): Map<string, any> {
  const servarsByKey = new Map<string, any[]>(keys.map((key) => [key, []]));
  Object.values(initState.formSchemas).forEach((schema) => {
    Object.values(schema.steps ?? {}).forEach((step: any) => {
      (step.servar_fields ?? []).forEach(({ servar }: any) =>
        servarsByKey.get(servar.key)?.push(servar)
      );
    });
  });

  const selectionServars = new Map<string, any>();
  servarsByKey.forEach((servars, key) => {
    const [firstServar] = servars;
    const isUnambiguousSelection =
      firstServar &&
      servars.every(
        (servar) =>
          isSelectionField(servar) &&
          Boolean(servar.repeated) === Boolean(firstServar.repeated)
      );
    if (isUnambiguousSelection) selectionServars.set(key, firstServar);
  });
  return selectionServars;
}

/**
 * Store field values from users and the server. Selection fields get the list
 * shape the backend accepts, and files become the promises file fields expect.
 */
function setFieldValues(
  userVals: FieldValues,
  rerender = true,
  skipServerSubmit = false
): void {
  const selectionServars = findSelectionServars(Object.keys(userVals));
  const result: FieldValues = {};
  Object.entries(userVals).forEach(([key, userVal]) => {
    const selectionServar = selectionServars.get(key);
    const value = selectionServar
      ? toSelectionFieldValue(selectionServar, userVal)
      : userVal;
    if (Array.isArray(value))
      result[key] = value.map((entry) => parseUserVal(entry, key));
    else result[key] = parseUserVal(value, key);
  });

  Object.assign(fieldValues, result);
  if (!skipServerSubmit) defaultClient.submitCustom(result);

  if (rerender) rerenderAllForms();
}

/**
 * Sets field values for the current user and saves them to Feathery.
 *
 * @param userVals - Object of the shape `{ <fieldId>: <value> }`, keyed by form field or hidden field ID.
 * @param rerender - Rerender rendered forms so they show the new values. Defaults to `true`.
 * @param skipServerSubmit - Only update the values in the browser, without saving them. Defaults to `false`.
 *
 * @remarks
 * Value types depend on the field: a `File` (or array of them) for file upload
 * fields, a Base64 PNG data URL for signature fields, an array for repeating or
 * multi-select fields, and a string, number or boolean otherwise. Base64 images
 * are converted to PNG files, and files are stored as promises of `File`.
 *
 * Inside event handlers you can also write `context.fields[<fieldId>].value` directly.
 *
 * @example
 * ```ts
 * import { setFieldValues } from '@feathery/react';
 *
 * setFieldValues({
 *   first_name: 'Ada',
 *   plan: 'pro',          // hidden field
 *   id_document: file     // File from an <input type="file">
 * });
 * ```
 *
 * @category Field values
 */
function setFieldValuesByLogic(
  userVals: FieldValues,
  rerender = true,
  skipServerSubmit = false
): void {
  setFieldValues(userVals, rerender, skipServerSubmit);
  // The host page's code sets these values, so they count as set by logic
  markFieldsSetByLogic(Object.keys(userVals));
}

/**
 * Returns all form and hidden field values of the current user.
 *
 * @returns A copy of the values, shaped `{ <fieldId>: <value> }`.
 *
 * @remarks
 * File values, including signatures set from a Base64 image, are promises of a
 * `File`. Repeating fields hold an array. Values load when a form session starts,
 * so they may be empty before the first form renders.
 *
 * The result is a copy: changing it doesn't update the form. Use {@link setFieldValues}.
 *
 * @example
 * ```ts
 * import { getFieldValues } from '@feathery/react';
 *
 * const values = getFieldValues();
 * const email = values.email as string;
 * const idFile = await (values.id_document as Promise<File>);
 * ```
 *
 * @category Field values
 */
function getFieldValues() {
  // Make a copy so users can't set fieldValues directly
  return { ...fieldValues };
}

/**
 * Record the field keys a session declares. Servars are scoped to the form (plus
 * its draft and AB variant), hidden fields are org-wide. Not reset with the user
 * ID since field definitions don't belong to a submitter.
 */
function registerKnownFieldKeys(session: any) {
  const hidden = session?.hidden_fields;
  [
    ...(session?.servars ?? []),
    // v3 sessions key hidden fields by type; older ones send a flat list
    ...(Array.isArray(hidden) ? hidden : Object.keys(hidden ?? {}))
  ].forEach((key: string) => initState.knownFieldKeys.add(key));
}

/**
 * Record what a field's value renders as inside a text variable: the number
 * format it opted into, and the labels its options display as. Driven off the
 * form schema rather than the session, since only the schema carries servar
 * metadata, and re-run per schema load so a change in the builder — or a
 * language switch, which reloads the schema with translated labels — takes
 * effect on the next fetch.
 */
function registerTextVariableFields(schema: any) {
  // Steps arrive keyed by step id from the API and as an array when a form is
  // off; Object.values covers both.
  Object.values(schema?.steps ?? {}).forEach((step: any) => {
    (step?.servar_fields ?? []).forEach((field: any) => {
      const servar = field?.servar;
      if (!servar?.key) return;
      registerOptionLabels(
        servar,
        field.properties,
        schema.ascii_only === true
      );
      if (servar.type !== 'integer_field') return;
      // Drop rather than skip, so turning the option off releases a key that an
      // earlier load registered.
      if (showsFormatInText(servar))
        initState.textVariableFormats[servar.key] = servar;
      else delete initState.textVariableFormats[servar.key];
    });
  });
}

function getCompletedStepKeys() {
  // Make a copy so callers can't mutate the set directly
  return new Set(initState.completedSteps);
}

// Record a step as completed once it has been submitted
function markStepCompleted(stepKey: string) {
  if (stepKey) initState.completedSteps.add(stepKey);
}

// Fetch the user's completed steps for a form once (deduped per form key) and
// seed them into init state. Triggered lazily by the stepper element when it
// renders; the stepper re-renders itself once this resolves.
async function loadCompletedSteps(client: any) {
  const formKey = client?.formKey;
  if (!formKey || initState.completedStepsLoaded.has(formKey)) return;
  initState.completedStepsLoaded.add(formKey);
  try {
    // Merge rather than replace so steps already completed locally aren't
    // dropped (completion is monotonic — a step never becomes uncompleted)
    (await client.fetchCompletedSteps()).forEach(markStepCompleted);
  } catch (e) {
    // Allow a retry on the next render if the request failed
    initState.completedStepsLoaded.delete(formKey);
  }
}

declare const __PACKAGE_VERSION__: string;

function logFeatheryBadge() {
  console.log(
    '%c Feathery %c v' + __PACKAGE_VERSION__ + ' ', // replaced with real version during build
    'background: #e2626e; color: white; padding: 2px 6px; border-radius: 3px 0 0 3px; font-weight: bold;',
    'background: #fce7e9; color: #c5495a; padding: 2px 6px; border-radius: 0 3px 3px 0;'
  );
}

// Tracks concurrent mounts per formId so unmounting one instance doesn't wipe
// the secret still needed by another mounted instance of the same form.
// Passing a per-mount `owner` symbol makes repeated registrations from the same
// instance (e.g., eager registration on A/B `new_form_id` followed by effect)
// idempotent so unmount never leaves a leaked entry behind.
type FormSecretEntry = { secret: string; owner?: symbol };
const formSecretRefs = new Map<string, FormSecretEntry[]>();

function setFormSecret(formId: string, secret?: string, owner?: symbol) {
  if (!formId) return;
  const trimmed = secret?.trim() ?? '';
  if (trimmed) {
    const stack = formSecretRefs.get(formId) ?? [];
    if (owner) {
      const existingIdx = stack.findIndex((entry) => entry.owner === owner);
      if (existingIdx !== -1) stack.splice(existingIdx, 1);
    }
    stack.push({ secret: trimmed, owner });
    formSecretRefs.set(formId, stack);
    initState.formSecrets[formId] = trimmed;
  } else if (owner) {
    clearFormSecret(formId, undefined, owner);
  } else {
    formSecretRefs.delete(formId);
    delete initState.formSecrets[formId];
  }
}

function clearFormSecret(formId: string, secret?: string, owner?: symbol) {
  if (!formId) return;
  const trimmed = secret?.trim() ?? '';
  if (!trimmed && !owner) {
    formSecretRefs.delete(formId);
    delete initState.formSecrets[formId];
    return;
  }
  const stack = formSecretRefs.get(formId);
  if (stack) {
    let idx = -1;
    if (owner) {
      idx = stack.findIndex((entry) => entry.owner === owner);
    } else {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].secret === trimmed) {
          idx = i;
          break;
        }
      }
    }
    if (idx !== -1) stack.splice(idx, 1);
    if (stack.length > 0) {
      initState.formSecrets[formId] = stack[stack.length - 1].secret;
      return;
    }
    formSecretRefs.delete(formId);
  }
  if (owner || initState.formSecrets[formId] === trimmed) {
    delete initState.formSecrets[formId];
  }
}

function clearOwnerFormSecrets(owner: symbol) {
  for (const [formId, stack] of Array.from(formSecretRefs.entries())) {
    const remaining = stack.filter((entry) => entry.owner !== owner);
    if (remaining.length === stack.length) continue;
    if (remaining.length > 0) {
      formSecretRefs.set(formId, remaining);
      initState.formSecrets[formId] = remaining[remaining.length - 1].secret;
    } else {
      formSecretRefs.delete(formId);
      delete initState.formSecrets[formId];
    }
  }
}

export {
  init,
  initInfo,
  updateUserId,
  updateTheme,
  setFieldValues,
  setFieldValuesByLogic,
  getFieldValues,
  registerKnownFieldKeys,
  registerTextVariableFields,
  getCompletedStepKeys,
  markStepCompleted,
  loadCompletedSteps,
  adoptLinkRedemption,
  setFormSecret,
  clearFormSecret,
  clearOwnerFormSecrets,
  initState,
  initFormsPromise,
  fieldValues,
  filePathMap
};
