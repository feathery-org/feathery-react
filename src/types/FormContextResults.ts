import type {
  HubActionOptions,
  HubEntryRead,
  EgnyteFileEntry,
  EgnyteFolderEntry
} from '@feathery/client-utils';

/** Percent complete from 0 to 100, or that plus how many segments the bar has. */
export type FormProgress = number | { progress: number; segments?: number };

/** A conditional show or hide rule on an element of the current step. */
export interface ElementHideRule {
  /** Kind of element, e.g. `'field'`, `'button'` or `'subgrid'` for a container. */
  elementType: string;
  /** Field ID of a field, or the element's key or ID. */
  name: string;
  /** Whether the element is shown or hidden when the rules match. */
  showOrHide: 'show' | 'hide';
  /** Containers only: IDs of the fields inside. */
  childFields?: string[];
  /** The conditions to compare. */
  rules: {
    comparisonField: string;
    comparator: string;
    comparisonValues: any[];
  }[];
}

/** Details of the current step. */
export interface StepProperties {
  /** Number of steps in the form. */
  totalSteps: number;
  /** Name of the current step. */
  stepName: string;
  /** Name of the step the user came from, or an empty string. */
  previousStepName: string;
  /** Hex color of the step's background, without the `#`. */
  backgroundColor: string;
  /** The form's language, if set. */
  language: string | undefined;
  /** Conditional show and hide rules on the step, by field ID or element ID. */
  hideRules: Record<string, ElementHideRule>;
}

/** A line of a computer agent run's progress. */
export interface ComputerAgentProgress {
  text: string;
  at: string;
  kind?: string;
  tool?: string;
  step?: string;
  tool_call_id?: string;
  approval_id?: string;
}

/** What a computer agent run reports. */
export interface ComputerAgentRun {
  /** ID of the run. */
  run_id: string;
  /** Link to the run in the dashboard. */
  run_url: string;
  /** With `waitForCompletion`: `'complete'` once the run succeeds. */
  status?: 'complete';
  /** With `waitForCompletion`: where the run ended, e.g. `'succeeded'`. */
  run_status?: string;
  /** With `waitForCompletion`: what the agent did, oldest first. */
  progress?: ComputerAgentProgress[];
  /** With `waitForCompletion`: what the agent reported when it finished. */
  result?: Record<string, any>;
  /** With `waitForCompletion`: the submission's field values. */
  data?: Record<string, any>;
  /** With `waitForCompletion`: the submission's file field values. */
  file_values?: Record<string, any>;
  /** Set only when the run fails. */
  message?: undefined;
}

/** A computer agent run that couldn't start, failed or timed out. */
export interface ComputerAgentError {
  status: 'error';
  /** Why the run failed. */
  message: string;
  /** ID of the run, if it started. */
  run_id?: string;
  /** Link to the run in the dashboard, if it started. */
  run_url?: string;
}

type HubFieldIssue = {
  /** Unverified entries only: the field rule the entry breaks. */
  error?: string;
};
type HubWrittenEntry = HubEntryRead & HubFieldIssue;
type HubUpdateResult = {
  updated: number;
  relations?: HubEntryRead['relations'];
} & HubFieldIssue;

/** What a data hub operation on every matching entry resolves with. */
interface HubActionResults {
  get: (HubEntryRead & { similarity_score?: number })[];
  create: HubWrittenEntry;
  update: HubUpdateResult;
  delete: { deleted: number };
  verify: { verified_count: number };
  unverify: { unverified_count: number };
}

/** What a data hub operation on one entry, given `entryId`, resolves with. */
interface HubEntryActionResults
  extends Omit<HubActionResults, 'get' | 'update' | 'delete'> {
  get: HubEntryRead;
  update: HubWrittenEntry;
  delete: null;
}

type HubBatchCreateResult = {
  entries: { entry_id: string; row_index: number }[];
  errors: { entry_id: string | null; row_index: number; message: string }[];
};

/** What `dataHubAction` resolves with, which depends on the operation. */
export type HubActionResult<O extends HubActionOptions> = O extends {
  operation: 'create';
  data: any[];
}
  ? HubBatchCreateResult
  : O extends { entryId: string }
  ? HubEntryActionResults[O['operation']]
  : HubActionResults[O['operation']];

/** The generated documents. */
export interface GeneratedDocuments {
  /** URLs of the generated files. */
  files?: string[] | null;
  /** The generated documents, when the form is on the page. */
  envelopes?: Record<string, any>[];
  /** The people asked to sign, when the form is on the page. */
  signers?: Record<string, any>[];
  /** ID of the DocuSign envelope, when signing with DocuSign. */
  docusign_envelope_id?: string;
  /** ID or key of the Document Editor container the document opened in. */
  editorContainer?: string;
  /** What the user chose on the review screen, e.g. `'sign'` or `'draft'`. */
  reviewAction?: string;
}

/** What running integration actions resolves with. */
export type IntegrationActionResult =
  | { ok: true; payload: any; error?: undefined }
  | { ok: false; error: string; payload?: undefined };

/** A partner's response, or why the request failed. */
export type PartnerResult<E = string> =
  | { ok: true; payload: Record<string, any>; error?: undefined }
  | { ok: false; error: E; payload?: undefined };

/** A document inside a DocuSign envelope. */
export interface DocusignEnvelopeDocument {
  /** ID of the document in the envelope. */
  document_id: string;
  name: string;
  /** DocuSign's document type: `content`, `summary` or `certificate`. */
  type: string;
  /** The file as base64. */
  data: string;
}

/** A DocuSign envelope. */
export interface DocusignEnvelope {
  /** DocuSign's envelope status, e.g. `'sent'` or `'completed'`. */
  status: string;
  /** The envelope's documents. Empty when `includeDocuments` is `false`. */
  documents: DocusignEnvelopeDocument[];
  /** When it was created, or `null`. */
  created_date_time: string | null;
  /** When it was sent, or `null`. */
  sent_date_time: string | null;
  /** When every signer had opened it, or `null`. */
  delivered_date_time: string | null;
  /** When every signer finished, or `null`. */
  completed_date_time: string | null;
  /** When a signer declined it, or `null`. */
  declined_date_time: string | null;
  /** When it was canceled, or `null`. */
  voided_date_time: string | null;
}

/** The brands in a DocuSign account. */
export interface DocusignBrands {
  /** Every brand in the account. */
  brands: {
    brand_id: string;
    brand_name: string;
    brand_company: string | null;
    is_sending_default: boolean | null;
    is_signing_default: boolean | null;
  }[];
  /** ID of the brand signers see by default. */
  recipient_brand_id_default: string | null;
  /** ID of the brand senders use by default. */
  sender_brand_id_default: string | null;
}

/** A file stored in Egnyte. */
export interface EgnyteUploadedFile {
  /** Path of the file in Egnyte. */
  path?: string;
  /** Anything else Egnyte returns, such as its checksum. */
  [key: string]: any;
}

/** A page of the files and folders in an Egnyte folder. */
export interface EgnyteListing {
  /** Path of the folder, relative to the root folder. */
  path: string;
  /** Files in the folder. */
  files: EgnyteFileEntry[];
  /** Folders in the folder. */
  folders: EgnyteFolderEntry[];
  /** How many items came back. */
  count: number | null;
  /** How many items were skipped. */
  offset: number | null;
  /** How many items the folder holds. */
  total_count: number | null;
}

/** A file downloaded from Egnyte. */
export interface EgnyteDownload {
  /** Name of the file. */
  name: string;
  /** Path of the file, relative to the root folder. */
  path: string;
  /** MIME type of the file. */
  content_type: string;
  /** The file as base64. */
  data: string;
  /** Size in bytes. */
  size: number;
}

/** A Quik form offered by a dealer. */
export interface QuikForm {
  /** ID of the form in Quik. */
  id: number;
  /** Short name of the form. */
  short_name: string;
}

/** A Quik form needed to open an account. */
export interface QuikAccountForm {
  /** ID of the form in Quik. */
  id: string;
  /** Name of the form. */
  name: string;
}
