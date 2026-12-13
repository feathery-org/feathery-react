/**
 * PROTOTYPE: the typed surface that logic rule code sees as `feathery`.
 * Type-only; nothing imports it at runtime. `scripts/generate-logic-api-dts.mjs`
 * turns it into the editor's logic-api.d.ts and flags map.
 */
import type { getFormContext } from '../utils/formContext';
import type {
  HubEntryRead,
  HubActionCondition,
  HubActionOptions,
  HubAssociation,
  HubRelationWrites,
  IntegrationActionIds,
  PageSelectionInput,
  ExtractionFileInput,
  FillQuikParams,
  VERIFICATION_ENUM
} from '@feathery/client-utils';
import type {
  CreateEgnyteFolderParams,
  DocusignNotification,
  GetConfigParams,
  GetDocusignEnvelopeParams,
  SendDocusignParams,
  UpdateDocusignEnvelopeParams,
  UploadFileToEgnyteParams
} from '../utils/internalState';
import type {
  FileUploadDocumentSource,
  QuikDocumentSource
} from '../utils/featheryClient/integrationClient';
import type {
  DocumentReviewAction,
  FieldData,
  Trigger
} from '../types/Form';

/** One option of a dropdown, radio, checkbox group or button group field. */
export type LogicFieldOption =
  | string
  | { value: string; label?: string; image?: string; icon?: any };

/**
 * A form field or hidden field. Every field is reachable as
 * `feathery.fields.<fieldId>`, and fields whose id is a valid JavaScript
 * identifier are also globals in rule code (`Email.value`).
 *
 * Comparison methods take values or other fields and return a boolean, so
 * they can be chained into conditions:
 *
 * @example
 * if (Age.greaterThanOrEqual('18') && Country.equals('US', 'CA')) {
 *   feathery.goToStep('Eligible');
 * }
 */
export interface LogicField {
  /** The field's id, as set in the form designer. */
  readonly id: string;
  /**
   * The raw value. Setting it saves the new value.
   *
   * Repeating fields hold an array, one entry per repetition, so
   * `field.value[0] = 'x'` sets the first repetition. File fields hold
   * `Promise<File>` (or an array of them).
   *
   * @example
   * FullName.value = `${FirstName.value} ${LastName.value}`;
   */
  value: any;
  /** Resets the field to its default value (or `null` for hidden fields). */
  clear(): void;
  /**
   * The field's options. Assign a new array to change them; repeating fields
   * get one options array per repetition.
   *
   * @example
   * State.options = [{ value: 'CA', label: 'California' }, 'NY'];
   */
  options: LogicFieldOption[];
  /** The field's label in the form designer. Read-only; '' for hidden fields. */
  readonly displayText: string;
  /** Placeholder text. Repeating fields take one entry per repetition. */
  placeholder: string | string[];
  /** Whether the field is disabled. Assign to toggle it. */
  disabled: boolean;
  /** Whether the field is required. Assign to toggle it. */
  required: boolean;
  /** Whether the field is on this form, as opposed to another form of the account. */
  readonly onThisForm: boolean;
  /** Whether this is a hidden field (a value with no visible input), not whether it is hidden. */
  readonly isHiddenField: boolean;
  /** The field's type, e.g. `'text_field'`, `'dropdown'`, `'file_upload'`. Read-only. */
  readonly type: string;
  /**
   * Shows an error on the field. For repeating fields pass the repetition.
   *
   * @param error - The message, or `{ index, message }` for one repetition.
   * @example
   * if (!Email.value.endsWith('@acme.com')) Email.setError('Use your work email');
   */
  setError(error: string | { index: number; message: string }): void;
  /**
   * Overrides the field's styles, e.g. `{ background_color: 'FFEEEE' }`.
   *
   * @param styles - Style properties as the designer stores them.
   */
  setStyles(styles: Record<string, any>): void;
  /** True if the value equals any of the given values or fields. */
  equals(...values: (string | { id: string })[]): boolean;
  /** True if the value equals none of the given values or fields. */
  notEquals(...values: (string | { id: string })[]): boolean;
  /** Case-insensitive `equals`. */
  equalsIgnoreCase(...values: (string | { id: string })[]): boolean;
  /** Case-insensitive `notEquals`. */
  notEqualsIgnoreCase(...values: (string | { id: string })[]): boolean;
  /** True if the value is numerically greater than the given value or field. */
  greaterThan(...values: (string | { id: string })[]): boolean;
  /** True if the value is numerically greater than or equal to the given value or field. */
  greaterThanOrEqual(...values: (string | { id: string })[]): boolean;
  /** True if the value is numerically less than the given value or field. */
  lessThan(...values: (string | { id: string })[]): boolean;
  /** True if the value is numerically less than or equal to the given value or field. */
  lessThanOrEqual(...values: (string | { id: string })[]): boolean;
  /** True if the field has a value. */
  isFilled(): boolean;
  /** True if the field has no value. */
  isEmpty(): boolean;
  /** True if the value is a number. */
  isNumerical(): boolean;
  /** True if the value is text. */
  isText(): boolean;
  /** True if the value contains any of the given values. */
  contains(...values: (string | { id: string })[]): boolean;
  /** True if the value contains none of the given values. */
  doesNotContain(...values: (string | { id: string })[]): boolean;
  /** Case-insensitive `contains`. */
  containsIgnoreCase(...values: (string | { id: string })[]): boolean;
  /** Case-insensitive `doesNotContain`. */
  doesNotContainIgnoreCase(...values: (string | { id: string })[]): boolean;
  /** True if the value starts with any of the given values. */
  startsWith(...values: (string | { id: string })[]): boolean;
  /** True if the value starts with none of the given values. */
  doesNotStartWith(...values: (string | { id: string })[]): boolean;
  /** True if the value ends with any of the given values. */
  endsWith(...values: (string | { id: string })[]): boolean;
  /** True if the value ends with none of the given values. */
  doesNotEndWith(...values: (string | { id: string })[]): boolean;
  /** True if the value is `true`. */
  isTrue(): boolean;
  /** True if the value is `false`. */
  isFalse(): boolean;
  /** For multi-select fields: true if the selections include any of the given values. */
  selectionsInclude(...values: (string | { id: string })[]): boolean;
  /** For multi-select fields: true if the selections include none of the given values. */
  selectionsDoNotInclude(...values: (string | { id: string })[]): boolean;
  /** For repeating fields: true if this field has as many repetitions as the given field. */
  hasSameLengthAs(...values: (string | { id: string })[]): boolean;
  /** For repeating fields: true if this field has a different number of repetitions. */
  doesNotHaveSameLengthAs(...values: (string | { id: string })[]): boolean;
}

/** What an `http` helper resolves to. */
export interface LogicHttpResponse {
  /** The response body. */
  data?: any;
  /** The upstream HTTP status. */
  statusCode?: number;
  /** @deprecated Use `statusCode`. */
  status_code?: number;
}

/**
 * Calls an external API through Feathery's servers, so secrets stay out of
 * the browser. Field values can be interpolated into the URL, body and headers
 * with `{{fieldId}}`.
 */
export interface LogicHttp {
  /**
   * Sends a GET request.
   * @param url - The URL, may contain `{{fieldId}}`.
   * @param data - Query parameters.
   * @param headers - Request headers.
   */
  get(url: string, data?: any, headers?: Record<string, string>): Promise<LogicHttpResponse>;
  /**
   * Sends a POST request.
   * @param url - The URL, may contain `{{fieldId}}`.
   * @param data - The JSON body.
   * @param headers - Request headers.
   * @example
   * const { data } = await feathery.http.post('https://api.acme.com/leads', { email: Email.value });
   */
  post(url: string, data?: any, headers?: Record<string, string>): Promise<LogicHttpResponse>;
  /** Sends a PATCH request. */
  patch(url: string, data?: any, headers?: Record<string, string>): Promise<LogicHttpResponse>;
  /** Sends a PUT request. */
  put(url: string, data?: any, headers?: Record<string, string>): Promise<LogicHttpResponse>;
  /** Sends a DELETE request. */
  delete(url: string, data?: any, headers?: Record<string, string>): Promise<LogicHttpResponse>;
  /**
   * Runs an API connector configured on the form, by name. Field values the
   * connector maps from its response are saved automatically.
   * @param connectorName - The connector's name in the API Connectors tab.
   * @param data - Extra values for the connector's request.
   * @param headers - Extra headers.
   */
  connect(connectorName: string, data?: any, headers?: Record<string, string>): Promise<LogicHttpResponse>;
}

/** A document `generateDocuments` produces: a template id, an upload field, or a source object. */
export type LogicDocumentSource =
  | string
  | LogicField
  | QuikDocumentSource
  | FileUploadDocumentSource
  | { kind: 'template'; document_id: string; references?: string[] };

/** Options for `feathery.generateDocuments`. */
export interface GenerateDocumentsOptions {
  /**
   * The documents to produce, in order: document template ids, file upload
   * fields (every file in the field becomes a PDF), or `{ kind: 'quik' }`.
   * @example [templateId, FileUpload1]
   */
  documentIds: LogicDocumentSource[];
  /**
   * What happens after generation.
   * - `'sign'` sends the envelope for signature
   * - `'fill'` lets the filler complete fields before continuing
   * - `'download'` downloads the files
   * - `'save'` saves the files on the submission
   * - `'open_in_editor'` opens the review editor (see `toolbarActions`)
   */
  envelopeAction?: 'sign' | 'fill' | 'download' | 'save' | 'open_in_editor';
  /** Who runs the signing: Feathery's own signing page or DocuSign. */
  signMethod?: 'feathery' | 'docusign';
  /**
   * Per-document, per-role signers. A document with no entry gets no signer.
   * Omit `roleId` to cover every role of the document.
   */
  signers?: {
    /** The template id this signer signs. */
    documentId: string;
    /** One of the template's signer roles; omit for every role. */
    roleId?: string;
    /** Zero-based copy when `repeatable` is true. Requires `roleId`. */
    repeatIndex?: number;
    /** DocuSign only: one identity across documents, instead of grouping by email. */
    signerId?: string;
    /** The signer's email. */
    email: string;
    /** The signer's name. */
    name?: string;
    /** DocuSign only: E.164 number to challenge by SMS before the envelope opens. */
    phone?: string;
    /** True for whoever signs inline in the form rather than by emailed link. */
    filler?: boolean;
  }[];
  /** DocuSign only: create a draft without opening the editor or emailing signers. */
  draft?: boolean;
  /** For `'open_in_editor'`: the buttons the editor toolbar offers. `'draft'` is DocuSign only. */
  toolbarActions?: ('sign' | 'download' | 'save' | 'draft')[];
  /** For `'open_in_editor'`: lock PDF fields in the review viewer. Defaults to false. */
  readOnly?: boolean;
  /** For `'open_in_editor'`: false keeps the editor open after a toolbar action. Defaults to true. */
  closeOnAction?: boolean;
  /** DocuSign only: subject of the signing email. */
  emailSubject?: string;
  /** DocuSign only: body of the signing email. */
  emailBlurb?: string;
  /** DocuSign only: reminder and expiration schedule, in days. */
  notification?: DocusignNotification;
  /** DocuSign only: copied on the completed envelope, in addition to the integration's own recipients. */
  ccRecipients?: SendDocusignParams['ccRecipients'];
  /** DocuSign only: envelope custom fields (metadata, not PDF fields). */
  customFields?: Record<string, string | { listItems: string[]; value?: string }>;
  /** Generate one copy per value of the template's repeating field. */
  repeatable?: boolean;
  /** Download the generated files. */
  download?: boolean;
  /** Merge all documents into one PDF. */
  merge?: boolean;
  /** File name of the merged PDF. */
  mergedFileName?: string;
  /** File name of the zip when several files download. */
  zipName?: string;
  /** Save the generated files into this file upload field. */
  saveDocumentFieldKey?: string;
  /** Where the signing page sends the filler when they finish; true for back to the form. */
  redirect?: boolean | string;
  /** File the generated documents into this data hub entry. Requires a form with log in. */
  hubAssociation?: HubAssociation;
}

/** Options for `feathery.dataHubAction`. */
export interface DataHubActionOptions {
  /** The data hub's id. */
  hubId: string;
  /**
   * - `'get'` reads entries matching `where`
   * - `'create'` adds entries from `data`
   * - `'update'` changes entries matching `where` (or `entryId`)
   * - `'delete'` removes entries matching `where`
   * - `'verify'` / `'unverify'` marks entries verified
   */
  operation: 'get' | 'create' | 'update' | 'delete' | 'verify' | 'unverify';
  /** A single entry to act on, instead of `where`. */
  entryId?: string;
  /**
   * Column values for create/update, keyed by column id. Pass an array to
   * create several entries. For a file column pass a file field (all its
   * files) or entries of its `.value`, unawaited.
   */
  data?: Record<string, any> | Record<string, any>[];
  /** Related-entry links to set, add or remove, keyed by relation column. */
  relations?: HubRelationWrites | (HubRelationWrites | null)[];
  /** Columns to return from a get. Defaults to all. */
  fields?: string[];
  /**
   * Filters for get/update/delete. Several conditions are ANDed.
   * @example [{ fieldId: 'email', value: Email.value }]
   */
  where?: HubActionCondition[];
  /** Column to sort a get by. */
  sort?: string;
  /** Sort direction. Defaults to ascending. */
  sortDirection?: 'asc' | 'desc';
  /** Maximum entries a get returns. */
  limit?: number;
  /** Which entries a get includes by verification state. Defaults to `'verified'`. */
  verification?: VERIFICATION_ENUM;
  /** @deprecated Use `where: [{ fieldId, value }]`. */
  idFieldId?: string;
  /** @deprecated Use `where: [{ fieldId, value }]`. */
  idValue?: string;
}

/** What `feathery.generateDocuments` resolves to. */
export interface GenerateDocumentsResult {
  /** URLs of the generated files, when they were downloaded or saved. */
  files?: string[];
  /** Other keys depend on `envelopeAction`, e.g. the envelopes a sign created. */
  [key: string]: any;
}

/** What `feathery.dataHubAction` resolves to, by operation. */
export type DataHubActionResult =
  | HubEntryRead[]
  | { id: string; data: Record<string, any> }
  | { entries: { id: string; data: Record<string, any> }[]; errors: any[] }
  | { updated: number }
  | { deleted: number }
  | { verified_count: number }
  | null;

/** What `feathery.runIntegrationActions` resolves to. */
export interface RunIntegrationActionsResult {
  /** Whether the actions ran. */
  ok: boolean;
  /** The actions' output, when `ok`. */
  payload?: any;
  /** Why they failed, when not `ok`. */
  error?: string;
}

/** Options for `feathery.runIntegrationActions`. */
export interface RunIntegrationActionsOptions {
  /** Wait for the actions to finish before the rule continues. */
  waitForCompletion?: boolean;
  /** Run the actions once per repetition. */
  multiple?: boolean;
}

/** Options for `feathery.runAIExtraction`. */
export interface RunAIExtractionOptions {
  /** Wait for the extraction to finish. Defaults to false. */
  waitForCompletion?: boolean;
  /** Pages to extract from, per file. */
  pages?: PageSelectionInput;
  /** Run a specific variant of the extraction. */
  variantId?: string;
  /** A meeting URL to extract from instead of files. */
  meetingUrl?: string;
  /** Pick a variant per file. */
  variantPerFile?: boolean;
  /** How variants combine across files. */
  variantMode?: 'independent' | 'combined';
  /** Wait for confidence scores as well as values. */
  waitForConfidenceScores?: boolean;
  /** The files to extract from; defaults to the extraction's configured sources. */
  files?: ExtractionFileInput[];
  /** File the source and results in this data hub entry. */
  hubAssociation?: HubAssociation;
}

/** The person filling the form in a collaborative workflow. */
export interface LogicCollaborator {
  /** The collaborator's role name. */
  readonly role: string;
  /** Position of this collaborator in the workflow, from 0. */
  readonly orderNumber: number;
  /** `'all'` or `'custom'`. */
  readonly permission: string;
  /** For `'custom'` permission, the fields this collaborator may edit. */
  readonly permissionFields: string[];
}

/** One line of the Stripe cart. */
export interface LogicCartItem {
  readonly id: string;
  readonly name: string;
  /** Unit price as en-US decimal text, e.g. `'1,250.00'`. */
  readonly price: string;
  readonly price_formatted: string;
  readonly quantity: number;
  readonly subtotal: string | number;
  readonly subtotal_formatted: string;
}

/** The Stripe cart. */
export interface LogicCart {
  /** Cart lines, keyed by product id. */
  readonly items: Record<string, LogicCartItem>;
  /** Cart total as en-US decimal text, e.g. `'1,250.00'`. */
  readonly total: string;
  readonly total_formatted: string;
  /**
   * Adds a product to the cart.
   * @param productId - The Stripe product id.
   * @param quantity - How many.
   * @param replace - Replace the current quantity instead of adding to it. Defaults to true.
   */
  addProductToCart(productId: string, quantity: number, replace?: boolean): Record<string, any>;
  /** Removes a product from the cart. */
  removeProductFromCart(productId: string): Record<string, any>;
}

/** A Stripe product configured on the form. */
export interface LogicProduct {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly active: boolean;
  /** Unit price as en-US decimal text, e.g. `'1,250.00'`. */
  readonly price: string;
  readonly price_formatted: string;
  readonly currency: string;
  readonly subscription_interval: string;
  readonly pricing_type: string;
  readonly recurring_billing_type: string;
  readonly mode: string;
  /** Quantity in the cart as decimal text. */
  readonly cart_quantity: string;
  readonly cart_subtotal: string | number;
  readonly cart_subtotal_formatted: string;
  /**
   * Adds this product to the cart.
   * @param quantity - How many.
   * @param replace - Replace the current quantity instead of adding to it. Defaults to true.
   */
  addToCart(quantity: number, replace?: boolean): Record<string, any>;
  /** Removes this product from the cart. */
  removeFromCart(): Record<string, any>;
}

/** What `getStepProperties` returns. */
export interface LogicStepProperties {
  totalSteps: number;
  stepName: string;
  previousStepName: string;
  backgroundColor: string;
  language?: string;
  /** Show/hide rules of the step's elements, keyed by field id or element id. */
  hideRules: Record<string, any>;
}

/**
 * The `feathery` object every client-side logic rule receives. Members tagged
 * `@flag` exist only while that form setting or integration is on.
 */
export interface FeatheryLogicContext {
  /** The current submission's user id. */
  readonly userId: string | undefined;
  /** The form's id. */
  readonly formId: string;
  /** The form's name. */
  readonly formName: string;
  /** The account's SDK key. */
  readonly sdkKey: string;
  /**
   * Every form field and hidden field, by id.
   * @example
   * feathery.fields['my-field'].value = 'x';
   */
  readonly fields: Record<string, LogicField>;
  /** Server-proxied HTTP helpers and API connectors. */
  readonly http: LogicHttp;
  /**
   * The inputs a tool rule was called with, by parameter name. Empty for
   * event-triggered rules.
   */
  readonly params: Record<string, any>;
  /**
   * Navigates to a step, skipping the step's own navigation rules.
   * @param stepId - The step's name.
   * @example
   * if (Plan.equals('enterprise')) feathery.goToStep('Contact Sales');
   */
  goToStep(stepId: string): void;
  /**
   * Opens a URL. With a target other than `'_blank'` the form first saves
   * pending answers.
   * @param url - The URL to open.
   * @param target - The window target. Defaults to `'_blank'`.
   */
  openUrl(url: string, target?: '_blank' | '_self' | string): Promise<void>;
  /**
   * Runs integration actions configured in the form's Integrations tab.
   * @param actionIds - One action id or a list.
   * @param options - Whether to wait, and whether to run once per repetition.
   * @example
   * await feathery.runIntegrationActions(['abc123'], { waitForCompletion: true });
   */
  runIntegrationActions(actionIds: IntegrationActionIds, options?: RunIntegrationActionsOptions): Promise<RunIntegrationActionsResult>;
  /** Properties of the current step: name, total steps, background color, show/hide rules. */
  getStepProperties(): LogicStepProperties;
  /** Marks the submission complete. Rejects while answers are still saving. */
  setFormCompletion(): Promise<any>;
  /**
   * Validates the current step's fields.
   * @param showErrors - Show the errors on the fields. Defaults to true.
   * @returns The errors, keyed by field id.
   */
  validateStep(showErrors?: boolean): Record<string, any>;
  /**
   * Switches the form to another user id.
   * @param newUserId - The new id; a random one if omitted.
   * @param merge - Keep the current submission's data under the new id.
   */
  updateUserId(newUserId?: string, merge?: boolean): Promise<void>;
  /**
   * Switches the form's theme.
   * @param theme - The theme's id.
   */
  updateTheme(theme?: string): Promise<void>;
  /**
   * Sets the progress bar.
   * @param progress - A number from 0 to 100, or `{ progress, segments }`.
   */
  setProgress(progress: number | { progress: number; segments?: number }): void;
  /** True if the current step has no next step. */
  isLastStep(): boolean;
  /** True when the form is running as a test (preview) submission. */
  isTestForm(): boolean;
  /**
   * Reads rows of a reusable logic config spreadsheet.
   * @param params - `filter`: column values rows must have; `keys`: columns to return; `unique`: dedupe rows.
   * @example
   * const rows = await feathery.getConfig({ filter: { state: State.value }, keys: ['rate'] });
   */
  getConfig(params: GetConfigParams): Promise<Record<string, any>[]>;
  /**
   * Sets several field values at once.
   * @deprecated Set `feathery.fields.<id>.value` instead.
   * @param fieldValues - Values keyed by field id.
   */
  setFieldValues(fieldValues: Record<string, any>): void;
  /**
   * All field values, keyed by field id.
   * @deprecated Read `feathery.fields.<id>.value` instead.
   */
  getFieldValues(): Record<string, any>;
  /**
   * All form fields with their type, label and value.
   * @deprecated Use `feathery.fields` instead.
   */
  getFormFields(): Record<string, any>;
  /** @internal The internal user id of the submission. */
  _getInternalUserId(): string | undefined;

  /**
   * Generates documents from templates or uploaded files, and optionally
   * sends them for signature, opens them for review or saves them.
   *
   * @flag documents
   * @param options - What to generate and what to do with it.
   * @returns The generated files, once the chosen action finishes.
   * @example
   * await feathery.generateDocuments({
   *   documentIds: ['<template id>', FileUpload1],
   *   envelopeAction: 'sign',
   *   signMethod: 'docusign',
   *   signers: [{ documentId: '<template id>', email: Email.value, name: FullName.value }]
   * });
   */
  generateDocuments(options: GenerateDocumentsOptions): Promise<GenerateDocumentsResult>;
  /**
   * Reads or writes data hub entries.
   *
   * @flag authEnabled
   * @param options - The hub, the operation and its data or filters.
   * @returns `'get'`: the matching entries. `'create'`/`'update'`: the written entry, or counts for bulk writes. `'delete'`: the count deleted. `'verify'`: the count verified.
   * @example
   * const entries = await feathery.dataHubAction({
   *   hubId: '<hub id>',
   *   operation: 'get',
   *   where: [{ fieldId: 'email', value: Email.value }]
   * });
   */
  dataHubAction(options: DataHubActionOptions): Promise<DataHubActionResult>;
  /**
   * The current collaborator in a collaborative workflow.
   * @flag collaboration
   */
  readonly collaborator: LogicCollaborator;
  /**
   * Marks the current collaborator's part as done.
   * @flag collaboration
   * @param templateId - The collaborator role's template id.
   */
  setCollaboratorAsCompleted(templateId: string): Promise<any>;
  /**
   * Runs an AI extraction.
   * @flag ai
   * @param extractionId - The extraction's id.
   * @param options - Options, or a boolean for `waitForCompletion`.
   * @param pages - Deprecated; use `options.pages`.
   * @returns The extracted values when `waitForCompletion` is true.
   * @example
   * await feathery.runAIExtraction('<extraction id>', { waitForCompletion: true });
   */
  runAIExtraction(extractionId: string, options?: RunAIExtractionOptions | boolean, pages?: PageSelectionInput): Promise<Record<string, any>>;
  /**
   * Forwards the submission's inbox email.
   * @flag ai
   * @param options - Recipients: `emails`, an `emailGroup`, and a subject `prefix`.
   */
  forwardInboxEmail(options: { prefix?: string; emails?: string[]; emailGroup?: string; submissionId?: string; combineRecipients?: boolean }): Promise<any>;
  /**
   * The Stripe cart.
   * @flag stripe
   */
  readonly cart: LogicCart;
  /**
   * The form's Stripe products, by product id.
   * @flag stripe
   */
  readonly products: Record<string, LogicProduct>;
  /**
   * Runs a computer agent.
   * @flag computerUse
   * @param agentId - The agent's id.
   * @param options - `waitForCompletion` and status callbacks.
   */
  runComputerAgent(agentId: string, options?: { waitForCompletion?: boolean; onStatusUpdate?: (data: any) => void; onComplete?: (data: any) => void }): Promise<any>;
  /**
   * Submits an Alloy journey application.
   * @flag alloy
   * @param journeyToken - The journey's token.
   * @param entities - The applicant entities.
   */
  applyAlloyJourney(journeyToken: string, entities: Record<string, any>[]): Promise<any>;
  /**
   * Finds the LoanPro customer for the logged-in email.
   * @flag loanpro
   */
  searchLoanProCustomer(): Promise<any>;
  /**
   * Creates a LoanPro customer for the logged-in email.
   * @flag loanpro
   * @param bodyParams - The customer fields.
   */
  createLoanProCustomer(bodyParams: Record<string, any>): Promise<any>;
  /**
   * Overrides the Calendly scheduling URL.
   * @flag calendly
   */
  setCalendlyUrl(url: string): void;
  /**
   * Sends a DocuSign envelope from templates or Quik library documents.
   * @flag docusign
   * @param params - Documents, signers, fill data and envelope options.
   */
  sendDocusignEnvelope(params: SendDocusignParams): Promise<any>;
  /**
   * Reads a DocuSign envelope's status and, optionally, its documents.
   * @flag docusign
   */
  getDocusignEnvelope(params: GetDocusignEnvelopeParams): Promise<any>;
  /**
   * Sends a draft, voids or discards a DocuSign envelope.
   * @flag docusign
   */
  updateDocusignEnvelope(params: UpdateDocusignEnvelopeParams): Promise<any>;
  /**
   * Lists the DocuSign account's brand profiles.
   * @flag docusign
   */
  getDocusignBrands(): Promise<any>;
  /**
   * Uploads a file to Egnyte; a `getDocusignEnvelope` document can be passed directly.
   * @flag egnyte
   */
  uploadFileToEgnyte(params: UploadFileToEgnyteParams): Promise<any>;
  /**
   * Creates an Egnyte folder under the integration's root folder.
   * @flag egnyte
   */
  createEgnyteFolder(params: CreateEgnyteFolderParams): Promise<any>;
  /**
   * Fills Quik forms and sends them through DocuSign.
   * @flag quik
   */
  fillQuikForms(params: FillQuikParams): Promise<any>;
  /**
   * Lists Quik forms for the given dealers.
   * @flag quik
   */
  getQuikForms(params: { dealerNames: string[] }): Promise<any>;
  /**
   * Lists the signer roles of Quik forms.
   * @flag quik
   */
  getQuikFormRoles(params: { formIds: number[] }): Promise<any>;
  /**
   * Lists the Quik forms an account type needs.
   * @flag quik
   */
  getQuikAccountForms(params: { custodian: string; accountType: string; isTransition?: boolean }): Promise<any>;
  /**
   * Sends an email template to the submission.
   * @flag sendEmail
   * @internal
   */
  _sendEmail(templateId: string): Promise<any>;
}

/** The element or field that set off an event. */
export type LogicTrigger = Trigger;

/** @event submit */
export interface LogicSubmitEvent {
  /** The submitted fields with their label, type and value. */
  readonly submitFields: FieldData;
  /** The button or field that submitted the step. */
  readonly trigger: LogicTrigger;
}

/** @event change */
export interface LogicChangeEvent {
  /** The field that changed. */
  readonly trigger: LogicTrigger;
  /** For repeating fields, which repetition changed. */
  readonly valueRepeatIndex: number;
  /** For address autocomplete, the selected place. */
  readonly integrationData: { id?: string; addressComponents?: any[]; geometry?: { latitude: string; longitude: string } } & Record<string, any>;
}

/** @event action */
export interface LogicActionEvent {
  /** The button or container that was clicked. */
  readonly trigger: LogicTrigger;
  /** True on the run before the click's own actions, false on the run after them. */
  readonly beforeClickActions: boolean;
  /** The click's action types, e.g. `['next', 'url']`. */
  readonly actions: string[];
  /** The click's actions with their configuration. */
  readonly actionData: (Record<string, any> & { type: string })[];
}

/** @event error */
export interface LogicErrorEvent {
  readonly trigger: LogicTrigger;
  /** The field with the error. */
  readonly errorFieldId: string;
  readonly errorFieldType: string;
  readonly errorMessage: string;
}

/** @event view */
export interface LogicViewEvent {
  /** The element whose visibility changed. */
  readonly visibilityStatus: { elementId: string; isVisible: boolean };
}

/** @event document_review */
export interface LogicDocumentReviewEvent {
  /** The toolbar action taken on the Generate Documents review screen. */
  readonly trigger: {
    id: string;
    type: 'document_review';
    action: DocumentReviewAction;
    envelopeIds: string[];
    documentIds: (string | Record<string, any>)[];
    files?: string[];
    docusignEnvelopeId?: string;
  };
}

// Compile-time drift guards against the runtime context; never emitted.
type Assert<T extends true> = T;
type RuntimeContext = ReturnType<typeof getFormContext>;
type NotInFormContext = 'http' | 'params' | '_sendEmail';
type Documented = Omit<FeatheryLogicContext, NotInFormContext>;
export type _AssertRuntimeHasEveryMember = Assert<
  Exclude<keyof Documented, keyof RuntimeContext> extends never ? true : false
>;
export type _AssertHubOptionsMatch = Assert<
  [keyof HubActionOptions] extends [keyof DataHubActionOptions]
    ? [keyof DataHubActionOptions] extends [keyof HubActionOptions]
      ? true
      : false
    : false
>;
type MismatchedMembers = {
  [K in keyof Documented]: RuntimeContext[K & keyof RuntimeContext] extends Documented[K]
    ? never
    : K;
}[keyof Documented];
export type _AssertRuntimeMembersMatch = Assert<
  [MismatchedMembers] extends [never] ? true : false
>;
