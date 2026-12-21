import {
  FieldOptions,
  FieldProperties,
  FieldStyles
} from './fieldHelperFunctions';
import Field from './entities/Field';
import { InlineErrors } from './inlineErrors';
import SimplifiedProduct from '../integrations/stripe/SimplifiedProduct';
import Cart from '../integrations/stripe/Cart';
import Collaborator from './entities/Collaborator';
import FeatheryClient from './featheryClient';
import { LogicRule, Subgrid } from '../types/Form';
import type { FormActionHandlers } from './formActions/utils';
import type { FormToolsStepWrites } from './formTools/types';
import type { TableHandlers } from './formActions/tables';
import {
  ExtractionActionOptions,
  FillQuikParams,
  ForwardInboxEmailOptions,
  PageSelectionInput
} from '@feathery/client-utils';
import type { DocumentReviewTrigger } from '../types/Form';

export type AlloyEntities = Record<string, any>[];
export type LoanProCustomerObject = Record<string, any>;
export type RunComputerAgentOptions = {
  waitForCompletion?: boolean;
  onStatusUpdate?: (data: any) => void;
  onComplete?: (data: any) => void;
};
export type GetConfigParams = {
  filter?: Record<string, any>;
  keys?: string[];
  unique?: boolean;
};
export type GetConfig = ({
  filter,
  keys,
  unique
}: GetConfigParams) => Promise<Record<string, any>[]>;
export type SanctionsScreenParams = {
  name: string;
  // Omit to match people and organizations alike
  entityType?: 'individual' | 'entity' | 'vessel' | 'aircraft';
  // 80-100, default 90. Higher only flags closer names.
  threshold?: number;
};
export type SanctionsMatch = {
  score: number;
  matched_name: string;
  matched_name_kind: 'primary' | 'alias';
  primary_name: string;
  list_uid: string;
  source: 'sdn' | 'consolidated';
  entity_type: string;
  programs: string[];
  addresses: string[];
  dates_of_birth: string[];
  remarks: string;
};
// As the API returns it. `matches` is empty and `match_count` null when
// `matches_hidden`, i.e. the person filling the form may be the one screened.
export type SanctionsScreening = {
  screening_id: string;
  result: 'clear' | 'potential_match' | 'unavailable';
  reason?: 'list_missing' | 'list_stale' | 'name_unsupported' | 'error';
  threshold: number;
  screened_at: string;
  list_versions: { source: string; published_at: string; version_id: string }[];
  matches: SanctionsMatch[];
  match_count: number | null;
  matches_hidden: boolean;
};
// A phone number for an authentication method: an E.164 string, or the split
// form ({ countryCode, number }) that identity_verification requires.
type DocusignPhoneNumber = string | { countryCode: string; number: string };
// Identity verification DocuSign requires before the signer opens the
// envelope. Each method must be enabled on the DocuSign account.
type DocusignSignerAuthentication = {
  method:
    | 'access_code'
    | 'sms'
    | 'phone'
    | 'knowledge_based'
    | 'identity_verification';
  // Required for 'sms'; for 'phone' unless recipientMayProvideNumber; optional
  // for an 'identity_verification' workflow with a phone step
  phoneNumbers?: DocusignPhoneNumber[];
  accessCode?: string; // required for 'access_code'
  // Send the access code in DocuSign's notification email (defaults false)
  addAccessCodeToEmail?: boolean;
  // 'phone' only: let the recipient enter their own number
  recipientMayProvideNumber?: boolean;
  // Required for 'identity_verification' - a workflow GUID from the account's
  // DocuSign ID Verification settings
  workflowId?: string;
};
type DocusignSigner = {
  // Required for esign signers; omit for paper signers (not a DocuSign recipient)
  email?: string;
  name: string;
  // 'esign' (default) signs electronically; 'paper' is excluded from the
  // envelope (no recipient/tabs) for offline signing
  signMethod?: 'esign' | 'paper';
  // Optional signing-order override; equal values sign in parallel
  routingOrder?: string;
  // Document visibility: 0-based document indices to hide from this signer
  excludedDocuments?: number[];
  // Identity verification this signer must clear to open the envelope
  authentication?: DocusignSignerAuthentication;
};
// A document entry can be a plain template UUID string, or an object form for
// multi-instance envelopes: fill a template fresh (documentId + fillData) or
// reuse a previously generated envelope (envelopeId). signerMap routes a
// template field's signer_index -> an index in `signers`.
type DocusignDocument =
  | string
  | {
      documentId?: string;
      envelopeId?: string;
      fillData?: Record<string, any>;
      signerMap?: Record<string, number>;
      // Selects which repeating/array field value fills this instance
      // (0-based), so the same template can be sent once per repetition
      repeatIndex?: number;
    };
type DocusignLibraryDocuments = {
  library: 'quik';
  groups: {
    forms: { id: string }[];
    rolePrefixes: string[];
    index: number;
  }[];
  field_mapping: { roleField: string; featheryField: string }[];
  // Quik esign field names that get no DocuSign tab, as an exact name
  // ('1own.44252.2.Sign') or a pattern covering every role
  // ('*.44252.2.Sign'). The page still ships; only the tab is dropped.
  skipEsignFields?: string[];
};
// Reminder + expiration schedule in days. Each field given overrides the
// DocuSign card's Email Reminder settings, then the account default applies.
export type DocusignNotification = {
  reminders?: { enabled?: boolean; delay?: number; frequency?: number };
  expirations?: { enabled?: boolean; after?: number; warn?: number };
};
export type SendDocusignParams = {
  // UUID strings for simple envelopes, or objects to fill the same template
  // multiple times / route copies to different signers (see DocusignDocument).
  documents?: DocusignDocument[];
  libraryDocuments?: DocusignLibraryDocuments;
  existingEnvelopeId?: string;
  signers?: DocusignSigner[];
  // Copied the completed envelope once every signer finishes; they take no
  // action themselves. Either a bare email or { email, name }. Added to
  // whatever the integration already CCs rather than replacing it. New
  // envelopes only - rejected alongside existingEnvelopeId, which adds
  // documents to an envelope whose recipients are already set.
  // excludedDocuments hides those documents from the copy, as on a signer.
  // No excludedPackets here: this endpoint has no merge_groups, so a packet
  // name could never resolve — it belongs only on generateDocuments.
  ccRecipients?: (
    | string
    | {
        email: string;
        name?: string;
        excludedDocuments?: number[];
      }
  )[];
  fillData?: Record<string, any>;
  emailSubject?: string;
  emailBlurb?: string;
  draft?: boolean;
  // Designate the envelope for wet (on-paper) signing; signers become optional
  wetSign?: boolean;
  // Show recipients the account's Electronic Record and Signature Disclosure
  useDisclosure?: boolean;
  // Custom reminder/expiration schedule for the envelope
  notification?: DocusignNotification;
  // DocuSign brand profile GUID to apply to the envelope
  brandId?: string;
  // Enforce per-recipient document visibility (auto-on when a signer or cc
  // recipient has excludedDocuments)
  enforceSignerVisibility?: boolean;
  // Fill documents only from fillData, ignoring the template's field mapping
  // to the fuser's stored field values
  ignoreTemplateFieldMapping?: boolean;
};
export type GetDocusignEnvelopeParams = {
  envelopeId: string;
  // false returns status + timestamps only (no document downloads)
  includeDocuments?: boolean;
};
export type EgnyteFile = {
  name: string;
  data: string; // base64
  // DocuSign's document type (content/summary/certificate), not a MIME type
  type?: string;
};
export type UploadFileToEgnyteParams = {
  // A getDocusignEnvelope document can be passed straight through
  file: EgnyteFile;
  // Relative to the root folder configured on the Egnyte integration
  path?: string;
  name?: string; // overrides file.name
  createFolder?: boolean; // defaults to true
};
export type CreateEgnyteFolderParams = {
  path: string;
};
export type ListEgnyteFolderParams = {
  // Relative to the root folder configured on the Egnyte integration.
  // Omit to list the root itself.
  path?: string;
  count?: number;
  offset?: number;
};
export type GetEgnyteFileParams = {
  // File path relative to the root. Pass a path from listEgnyteFolder as it
  // is: paths are percent-decoded once, so a listing returns a % in a name
  // as %25.
  path: string;
};
export type UpdateDocusignEnvelopeParams = {
  envelopeId: string;
  // 'sent' (send a draft) | 'voided' (cancel) | 'discarded' (move to the
  // recycle bin, deleting a draft)
  status: 'sent' | 'voided' | 'discarded';
  voidedReason?: string; // required by the backend when status is 'voided'
  // status 'sent' only: applied to the draft before it is sent; blocks left
  // out keep the draft's own schedule
  notification?: DocusignNotification;
};

// Runtime changes a host embedding the form may react to
export type FormRuntimeEvent =
  | { type: 'step'; stepId: string; stepKey: string }
  | { type: 'identity' };

// Closures formTools uses to write a field like a user change and wait for
// the rules it queued
export type FormToolsCallbacks = {
  // True when the write changed the stored value (and so re-renders the form)
  changeValue: (value: any, field: any, index?: number | null) => boolean;
  // Runs a change rule's pending debounced rerender now
  flushRerender: () => void;
  fieldOnChange: (args: {
    fieldID: string;
    fieldKey: string;
    servarId: string;
    elementRepeatIndex?: number;
  }) => (opts?: Record<string, any>) => void;
  getNextStepKey: (metadata: {
    elementType: string;
    elementIDs: string[];
  }) => string | null | undefined;
  buttonOnClick: (button: {
    id: string;
    properties: Record<string, any>;
    repeat?: any;
  }) => Promise<void>;
  // Resolves once the change rules queued by the last fieldOnChange finish
  awaitChangeRules: () => Promise<any>;
  // limit is the add button's max_repeats
  addRepeatedRow: (
    container: Subgrid | undefined,
    limit?: number | null
  ) => void;
  // Submits just these file/signature servars, not the rest of the step
  submitFiles: (
    fileEntries: { servar: any; stepKey: string }[]
  ) => Promise<any>;
};

export interface FormInternalState {
  language: string | undefined;
  currentStep: any;
  latestStepName?: string; // live step key, updated before currentStep.key catches up
  previousStepName: string;
  backNavMap?: Record<string, string>;
  visiblePositions: any;
  logicRules?: LogicRule[];
  formActions?: FormActionHandlers;
  tables?: Map<string, TableHandlers>;
  formToolsCallbacks?: FormToolsCallbacks;
  // Most recent step save, so feathery_next_step's `saved` reflects its own click
  formToolsLastSave?: Promise<any>;
  // Bumped once per <Form/> commit; undefined when no <Form/> is mounted
  formToolsRenderTick?: number;
  // What fill_step wrote on the current step, across its calls
  formToolsStepWrites?: FormToolsStepWrites;
  // Set when a rerender is requested, cleared by the commit it produces
  formToolsRenderOwed?: boolean;
  runtimeListeners?: Set<(event: FormRuntimeEvent) => void>;
  client: FeatheryClient;
  formName: string;
  formId: string;
  fields: Record<string, Field>;
  products: Record<string, SimplifiedProduct>;
  cart: Cart;
  collaborator: Collaborator;
  trackHashes?: boolean;
  formRef: React.MutableRefObject<any>;
  formSettings: any;
  getErrorCallback: (
    props1?: Record<string, unknown>
  ) => (props2?: Record<string, unknown>) => Promise<boolean>;
  navigate: any;
  inlineErrors: InlineErrors;
  setInlineErrors: React.Dispatch<React.SetStateAction<InlineErrors>>;
  // Resolves once an asynchronously-published inline error (e.g. a button
  // submit error) has been written, so programmatic callers can await it.
  pendingInlineErrorPublish?: Promise<void>;
  setUserProgress: React.Dispatch<React.SetStateAction<null>>;
  setDataMappingState?: (state: { show: boolean; hubs: any[] }) => void;
  steps: any;
  setStepKey: (key: string) => void;
  updateFieldOptions: (newOptions: FieldOptions, repeatIndex?: number) => void;
  updateFieldStyles: (fieldKey: string, newStyles: FieldStyles) => void;
  updateFieldProperties: (
    fieldKey: string,
    newProperties: FieldProperties,
    onServar?: boolean
  ) => void;
  setFieldErrors: (
    errors: Record<string, string | { index: number; message: string }>
  ) => void;
  setCalendlyUrl: (url: string) => void;
  runAIExtraction: (
    extractionId: string,
    options: ExtractionActionOptions | boolean,
    pages?: PageSelectionInput
  ) => Promise<Record<string, string>>;
  runComputerAgent: (
    agentId: string,
    options?: RunComputerAgentOptions
  ) => Promise<Record<string, any>>;
  forwardInboxEmail: (options: ForwardInboxEmailOptions) => Promise<void>;
  fillQuikForms: (params: FillQuikParams) => Promise<void>;
  sendDocusignEnvelope: (params: SendDocusignParams) => Promise<void>;
  getDocusignEnvelope: (params: GetDocusignEnvelopeParams) => Promise<any>;
  updateDocusignEnvelope: (
    params: UpdateDocusignEnvelopeParams
  ) => Promise<any>;
  uploadFileToEgnyte: (params: UploadFileToEgnyteParams) => Promise<any>;
  createEgnyteFolder: (params: CreateEgnyteFolderParams) => Promise<any>;
  listEgnyteFolder: (params?: ListEgnyteFolderParams) => Promise<any>;
  getEgnyteFile: (params: GetEgnyteFileParams) => Promise<any>;
  getDocusignBrands: () => Promise<any>;
  getConfig: GetConfig;
  // Registered by <Form /> so the `feathery.generateDocuments` logic-rule
  // method can run the full Generate Documents flow (generate → optional review
  // modal → envelope action), reaching component-only state like the review
  // viewer. Absent in headless/vanillajs contexts, where the method falls back
  // to the simpler client path.
  generateEnvelopeFlow?: (action: Record<string, any>) => Promise<any>;
  // Registered by <Form /> so a document-editor container can report its
  // signing outcome in the same toast the generate flow uses.
  showEnvelopeOutcome?: (label: string, documents?: string[]) => void;
  // Registered by <Form /> so a document-editor container, which finalizes
  // its own signing action outside the generate flow, can fire the
  // `document_review` logic rules for it.
  runDocumentReviewLogic?: (trigger: DocumentReviewTrigger) => Promise<any>;
}

type InternalState = {
  [formUuid: string]: FormInternalState;
};

const internalState: InternalState = {};

// Function that will take a formUuid string and create a new internalState object for the form.
// It also takes an object of stateValues to set on the internalState object for the form
export const setFormInternalState = (
  formUuid: string,
  stateValues: Record<string, any>,
  keysToKeepStable: string[] = []
) => {
  // if the formUuid is already in the internalState object, use it
  const state = internalState[formUuid] ?? {};

  // now overlay each of the stateValues entries onto the corresponding property in the internalState object using Object.assign
  Object.entries(stateValues).forEach(([key, value]) => {
    // if the key in the state object is null or undefined or not and object,
    // then set it to the value from the stateValues object.
    // Otherwise, overlay the obj value from the stateValues object onto the obj value in the state object using Object.assign
    const stateKey: keyof FormInternalState = key as keyof FormInternalState;
    if (
      state[stateKey] === undefined ||
      state[stateKey] === null ||
      typeof state[stateKey] !== 'object' ||
      !keysToKeepStable.includes(stateKey as string)
    )
      state[stateKey] = value;
    else {
      Object.assign(state[stateKey], value);
    }
  });

  // return the form's internalState object
  internalState[formUuid] = state;
  return internalState[formUuid];
};

export default internalState;
