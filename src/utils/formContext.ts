import type { GenerateDocumentRef } from './featheryClient/integrationClient';
import {
  cloneCopyValues,
  collapseTemplateCopies,
  type TemplateCopyInput
} from './templateCopies';
import Field from './entities/Field';
import { featheryWindow } from './browser';
import { getAllElements } from './formHelperFunctions';
import { changeStep } from './stepHelperFunctions';
import { FieldOptions, formatAllFormFields } from './fieldHelperFunctions';
import {
  defaultClient,
  FieldValues,
  getFieldValues,
  initState,
  setFieldValuesByLogic,
  updateTheme,
  updateUserId
} from './init';
import type {
  ComputerAgentError,
  ComputerAgentRun,
  ElementHideRule,
  FormProgress,
  GeneratedDocuments,
  HubActionResult,
  IntegrationActionResult,
  PartnerResult,
  QuikAccountForm,
  QuikForm,
  StepProperties
} from '../types/FormContextResults';
import internalState, {
  AlloyEntities,
  GetConfigParams,
  CreateEgnyteFolderParams,
  DocusignNotification,
  GetDocusignEnvelopeParams,
  GetEgnyteFileParams,
  ListEgnyteFolderParams,
  UploadFileToEgnyteParams,
  LoanProCustomerObject,
  RunComputerAgentOptions,
  SendDocusignParams,
  UpdateDocusignEnvelopeParams,
  setFormInternalState
} from './internalState';
import type { FormRuntimeEvent } from './internalState';
import { validateElements } from './validation';
import { getPanelRuntimeSnapshot } from './panelRuntime';
import { linkRequestHeaders } from './accessLink';
import { fillFields, FillFieldInput } from './formActions/fillFields';
import { liveDocumentAccessor } from '../robin/document/mounts';
import { navigateToStep } from './formActions/navigateToStep';
import { clickElement } from './formActions/clickElement';
import { runLogicRule, RunLogicRuleParams } from './formActions/runLogicRule';
import {
  addTableRow,
  deleteTableRow,
  focusTableCell,
  getTableIssues,
  getHubTableScopes,
  getTablePendingEdits,
  getTableRows,
  saveTableEdits,
  setTableCells,
  SetTableCellsInput,
  setTableFindings,
  SetTableFindingsInput,
  TableRowTarget,
  triggerTableAction
} from './formActions/tables';
import { STEP_EVENT_SKIP } from './stepEvents';
import { AnswersPendingError } from './offlineRequestHandler';
import { buildHubFileRefs } from './hubFileRefs';
import {
  ExtractionActionOptions,
  FillQuikParams,
  ForwardInboxEmailOptions,
  HubActionOptions,
  HubAssociation,
  IntegrationActionIds,
  IntegrationActionOptions,
  PageSelectionInput,
  SanctionsScreenParams
} from '@feathery/client-utils';

const uploadFieldIdByKey = (steps: any, fieldKey: string): string | null => {
  for (const step of Object.values(steps ?? {}) as any[]) {
    const match = (step?.servar_fields ?? []).find(
      ({ servar }: any) =>
        servar.key === fieldKey && servar.type === 'file_upload'
    );
    if (match) return match.servar.id;
  }
  return null;
};

/** The id of the document editor container named by `ref` (its id or key), or
 * '' when no step holds one. */
const documentEditorContainerId = (steps: any, ref: string): string => {
  for (const step of Object.values(steps ?? {}) as any[]) {
    const match = (step?.subgrids ?? []).find(
      (container: any) =>
        !!container?.properties?.document_editor &&
        (container.id === ref || (!!container.key && container.key === ref))
    );
    if (match) return match.id;
  }
  return '';
};

/** Whether any step of the form holds a document editor container, the current step or not. */
const formHasDocumentElement = (steps: any): boolean =>
  (Object.values(steps ?? {}) as any[]).some((step) =>
    (step?.subgrids ?? []).some(
      (container: any) => !!container?.properties?.document_editor
    )
  );

/** Wait for step saves already started by this form, including a newer save
 * queued while an earlier one was settling. */
export const waitForPendingStepSubmission = async (client: any) => {
  let submission = client.submitQueue;
  while (submission) {
    try {
      await submission;
    } catch (error) {
      // A reconnect can acknowledge a failed save without replacing its promise.
      // Only the original write's acknowledgement can recover that rejection.
      if (!(await client.hasRecoveredSubmission?.(submission, error)))
        throw error;
    }
    if (submission === client.submitQueue) return;
    submission = client.submitQueue;
  }
};

/**
 * Used by contextRef in <Form />, renderAt for vanillajs, and the lifecycle
 * methods
 *
 * @param formUuid
 * @returns Form context object
 */
export const getFormContext = (formUuid: string) => {
  // If internal state for the formUuid doesn't exist, initialize it so that
  // there will be object stability for the for state object props.  Important for
  // use of certain props in the callback functions.
  let formState = internalState[formUuid];
  if (!formState) {
    formState = { fields: {} } as any;
    setFormInternalState(formUuid, formState);
  }

  return {
    /**
     * ID of the user in the current session.
     * @category Form state
     */
    userId: initState.userId,
    /** @internal */
    sdkKey: initState.sdkKey,
    /**
     * Name of the form.
     * @category Form state
     */
    formName: formState.formName,
    /**
     * ID of the form.
     * @category Form state
     */
    formId: formState.formId,
    /** @internal */
    _getInternalUserId: () => initState._internalUserId,
    /**
     * Every form field and hidden field you have, keyed by field ID, as {@link Field} objects.
     * Read and write values, options, errors and more through them.
     *
     * @example
     * ```ts
     * context.fields.full_name.value = 'Ada Lovelace';
     * const { age, guardian_email } = context.fields;
     * if (age.lessThan('18')) guardian_email.required = true;
     * ```
     * @category Form state
     */
    fields: formState.fields,
    /**
     * Purchasable Stripe products keyed by product ID, when the Stripe integration is connected.
     * @category Form state
     */
    products: formState.products,
    /**
     * The Stripe purchase cart and its items, when the Stripe integration is connected.
     * @category Form state
     */
    cart: formState.cart,
    /**
     * The active collaborator, in forms with collaboration enabled.
     *
     * @remarks
     * Besides its role and permissions, it has `assignedToEmail` (whoever holds
     * the task after a reassign or claim on the Tasks page, else `null`),
     * `invitedEmails` (emails invited directly to the role, not through a user
     * group) and `email`: who the task is for, which is `assignedToEmail`, else
     * the role's only direct invitee, else `null`.
     * @category Form state
     */
    collaborator: formState.collaborator,
    /**
     * Marks the form as completed for the current user.
     *
     * @remarks
     * Returns a promise. It rejects, and alerts the user, if answers are still being saved.
     * @category Navigation & validation
     */
    setFormCompletion: (): Promise<void> => {
      const { client, currentStep } = formState;
      return client
        .registerEvent({
          step_key: currentStep.key,
          next_step_key: '',
          event: STEP_EVENT_SKIP,
          completed: true
        })
        .catch((error: unknown) => {
          // Completion is refused while answers are still being saved. Tell
          // the user, and reject so the calling logic does not carry on as if
          // the form were complete.
          if (error instanceof AnswersPendingError)
            featheryWindow().alert(error.message);
          throw error;
        });
    },
    /**
     * Sets the progress bar on the current step.
     *
     * @remarks
     * Pass a number from 0 to 100, or `{ progress, segments }` for a segmented progress bar.
     *
     * @example
     * ```ts
     * context.setProgress({ progress: 40, segments: 5 });
     * ```
     * @category Navigation & validation
     */
    setProgress: (val: FormProgress) => formState.setUserProgress(val),
    /** @internal */
    openDataMapping: ({ hubs }: { hubs: any[] }) =>
      formState.setDataMappingState?.({ show: true, hubs }),
    // Documented once, as the top-level functions
    /** @internal */
    updateUserId,
    /** @internal */
    updateTheme,
    /**
     * Moves the user straight to the step with this name, e.g. `goToStep('Pricing')`.
     *
     * @remarks
     * Skips the step's navigation rules and validation. To submit and navigate the way a
     * click would, check `validateStep()` first.
     * @category Navigation & validation
     */
    goToStep: (stepKey: string) => {
      const { currentStep, navigate, steps, setStepKey, client, trackHashes } =
        formState;
      const changed = changeStep(
        stepKey,
        currentStep.key,
        steps,
        setStepKey,
        navigate,
        client,
        trackHashes
      );
      if (changed) formState.latestStepName = stepKey;
    },
    /**
     * Returns `true` when the form runs in test mode rather than live.
     * @category Form state
     */
    isTestForm: () => initState.isTestEnv,
    // What the person sees right now: current step, every field's value, hidden fields
    /** @internal */
    snapshot: () => getPanelRuntimeSnapshot(formUuid, { masked: true }),
    // What a host sends with its own backend requests to act as this submission, read when the request is made
    /** @internal */
    requestIdentity: (): {
      fuserKey?: string;
      headers: Record<string, string>;
    } => ({
      fuserKey: initState.userId,
      headers: {
        ...linkRequestHeaders(initState.linkToken, initState.linkSecret),
        ...(initState.collaboratorId
          ? { 'X-Feathery-Collaborator': initState.collaboratorId }
          : {})
      }
    }),
    /** @internal */
    subscribe: (listener: (event: FormRuntimeEvent) => void) => {
      const listeners = (formState.runtimeListeners ??= new Set());
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // Acting for the person on the current step, with the same checks as their own edits and clicks
    /** @internal */
    fillFields: (fields: FillFieldInput[]) => fillFields(formUuid, fields),
    // Robin's document editing: the mounted document's descriptor for the request context, one bridge
    // payload in and its response out, and the end of the editing turn when Robin's turn settles
    /** @internal */
    liveDocument: liveDocumentAccessor(formUuid, {
      hasDocumentElement: () =>
        formHasDocumentElement(internalState[formUuid]?.steps)
    }),
    // Moves through the step's own navigation like the person's click, unlike goToStep
    /** @internal */
    navigateToStep: (stepKey: string) => navigateToStep(formUuid, stepKey),
    /** @internal */
    clickElement: (elementId: string, repeatIndex?: number) =>
      clickElement(formUuid, elementId, repeatIndex),
    // Runs one of the designer's tool rules for the person and reports what it changed
    /** @internal */
    runLogicRule: (ruleId: string, params?: RunLogicRuleParams) =>
      runLogicRule(formUuid, ruleId, params),
    // Reads and edits a table on the current step through its own grid, where the person's edits land
    /** @internal */
    getTableRows: (
      tableId: string,
      query?: { offset?: number; limit?: number; search?: string }
    ) => getTableRows(formUuid, tableId, query),
    /** @internal */
    setTableCells: (tableId: string, cells: SetTableCellsInput[]) =>
      setTableCells(formUuid, tableId, cells),
    /** @internal */
    addTableRow: (tableId: string) => addTableRow(formUuid, tableId),
    /** @internal */
    deleteTableRow: (tableId: string, target: TableRowTarget) =>
      deleteTableRow(formUuid, tableId, target),
    /** @internal */
    triggerTableAction: (
      tableId: string,
      target: TableRowTarget,
      actionLabel?: string
    ) => triggerTableAction(formUuid, tableId, target, actionLabel),
    // Marks, focuses and reads the cells of a spreadsheet table the person is looking at
    /** @internal */
    setTableFindings: (tableId: string, findings: SetTableFindingsInput[]) =>
      setTableFindings(formUuid, tableId, findings),
    /** @internal */
    focusTableCell: (
      tableId: string,
      target: TableRowTarget & { fieldKey?: string }
    ) => focusTableCell(formUuid, tableId, target),
    /** @internal */
    getTableIssues: (
      tableId: string,
      query: TableRowTarget & { scope: 'table' | 'row' }
    ) => getTableIssues(formUuid, tableId, query),
    // Reads and saves what a spreadsheet table holds in its save bar
    /** @internal */
    getTablePendingEdits: (tableId: string) =>
      getTablePendingEdits(formUuid, tableId),
    /** @internal */
    saveTableEdits: (tableId: string, expectedRevision: string) =>
      saveTableEdits(formUuid, tableId, expectedRevision),
    // The hub tables showing now, so a data hub read can be held to their rows
    /** @internal */
    getHubTableScopes: () => getHubTableScopes(formUuid),
    /**
     * Returns `true` when the current step is the last one the user needs to complete.
     * @category Form state
     */
    isLastStep: () => {
      const step = formState.currentStep;
      return step.next_conditions.length === 0;
    },
    /**
     * Returns details of the current step: `stepName`, `previousStepName`, `totalSteps`,
     * `backgroundColor` (hex), `language` (if set) and `hideRules`, the conditional
     * show/hide rules of its elements keyed by element.
     *
     * @example
     * ```ts
     * const { stepName, totalSteps } = context.getStepProperties();
     * ```
     * @category Form state
     */
    getStepProperties: (): StepProperties => {
      const state = formState;
      const step = state?.currentStep ?? {};
      const rootStyles = step
        ? step.subgrids.find((grid: any) => grid.position.length === 0).styles
        : {};

      const containerIdByPosition: Record<string, string> = {};
      step.subgrids.forEach((grid: any) => {
        containerIdByPosition[grid.position.join(',')] = grid.id;
      });

      const fieldKeysByContainer: Record<string, string[]> = {};

      // add field key to every position prefix
      step.servar_fields?.forEach((field: any) => {
        const pos = field.position;
        for (let i = pos.length - 1; i > 0; i--) {
          const posPrefix = pos.slice(0, i).join(',');
          const containerId = containerIdByPosition[posPrefix];
          if (containerId) {
            if (!fieldKeysByContainer[containerId]) {
              fieldKeysByContainer[containerId] = [];
            }
            fieldKeysByContainer[containerId].push(field.servar.key);
          }
        }
      });

      const hideIfMap: Record<string, ElementHideRule> = {};
      getAllElements(step).forEach(([el, type]) => {
        if (!el.hide_ifs.length) return;
        const id = type === 'field' ? el.servar.key : el.id;
        hideIfMap[id] = {
          elementType: type,
          name: type === 'field' ? el.servar.key : el.key ?? el.id,
          showOrHide: el.show_logic ? 'show' : 'hide',
          childFields:
            type === 'subgrid' ? fieldKeysByContainer[el.id] : undefined,
          rules: el.hide_ifs.map((hideIf: any) => ({
            comparisonField: hideIf.field_key,
            comparator: hideIf.comparison,
            comparisonValues: hideIf.values
          }))
        };
      });
      return {
        totalSteps: Object.keys(state.steps).length,
        stepName: step.key ?? '',
        previousStepName: state.previousStepName,
        backgroundColor: rootStyles?.background_color ?? 'FFFFFF',
        language: state.language,
        hideRules: hideIfMap
      };
    },
    /**
     * Runs the current step's validation, built-in and dashboard rules, and returns an
     * error message per field (an empty string for valid fields).
     *
     * @remarks
     * Errors are shown to the user unless you pass `false`.
     *
     * @example
     * ```ts
     * const errors = context.validateStep(false);
     * const valid = Object.values(errors).flat().every((e) => !e);
     * ```
     * @category Navigation & validation
     */
    validateStep: (showErrors = true) => {
      const {
        currentStep,
        visiblePositions,
        formRef,
        formSettings,
        getErrorCallback,
        setInlineErrors
      } = formState;

      const { errors } = validateElements({
        step: currentStep,
        visiblePositions,
        internalId: formUuid,
        triggerErrors: showErrors,
        errorType: formSettings.errorType,
        formRef,
        errorCallback: getErrorCallback(),
        setInlineErrors
      });
      return errors;
    },
    /**
     * Opens a URL. `target` defaults to `'_blank'` (new tab); pass `'_self'` to navigate the current tab.
     *
     * @remarks
     * With any target other than `'_blank'`, pending field saves are flushed first so no data is lost.
     * @category Navigation & validation
     */
    openUrl: async (url: string, target = '_blank') => {
      if (target !== '_blank') {
        const formClient = formState.client;
        await Promise.all([
          defaultClient.flushCustomFields(),
          formClient.flushCustomFields(),
          formClient.submitQueue,
          formClient.eventQueue
        ]);
        // submitQueue may have updated when awaiting the first time
        await formClient.submitQueue;
      }
      featheryWindow()?.open(url, target, 'noopener');
    },
    /**
     * Runs integration actions set up with the Custom Logic trigger, in order.
     *
     * @remarks
     * Pass one action ID or an array. With `waitForCompletion` (the default) the promise
     * resolves with `{ ok, error?, payload? }` from the last action once it finishes;
     * otherwise it resolves right away. `multiple: true` allows running the same action
     * more than once per submission.
     *
     * @example
     * ```ts
     * const result = await context.runIntegrationActions(['action-id'], {
     *   waitForCompletion: true
     * });
     * if (!result.ok) context.fields.email.setError('Lookup failed');
     * ```
     * @category Automation & data
     */
    runIntegrationActions: (
      actionIds: IntegrationActionIds,
      options: IntegrationActionOptions
    ): Promise<IntegrationActionResult> =>
      formState.client.customRolloutAction(
        actionIds,
        options
      ) as Promise<IntegrationActionResult>,
    /**
     * Runs a computer agent for the current submission.
     *
     * @remarks
     * Resolves with `{ run_id, run_url }` once the run is created. Pass
     * `waitForCompletion: true` to wait for its result instead, for up to 30 minutes.
     * `onStatusUpdate` and `onComplete` are called as the run progresses and ends. If
     * the run can't start, resolves with `{ status: 'error', message }`.
     * @category Automation & data
     */
    runComputerAgent: async (
      agentId: string,
      options?: RunComputerAgentOptions
    ): Promise<ComputerAgentRun | ComputerAgentError> => {
      const res = await formState.runComputerAgent(agentId, options);
      return res.ok
        ? (res.payload as ComputerAgentRun)
        : { status: 'error', message: res.error ?? '' };
    },
    /**
     * Runs an AI document extraction and resolves with its data.
     *
     * @remarks
     * Options: `waitForCompletion` (wait for the result instead of returning right away),
     * `variantId` (run with that variant), and `pages`, an array of page numbers to
     * run once on, or an array of arrays to run once per page group. The extraction's
     * file fields are submitted first.
     *
     * @param pages - Deprecated. Set `pages` in the options instead.
     *
     * @example
     * ```ts
     * const data = await context.runAIExtraction('extraction-id', {
     *   waitForCompletion: true,
     *   pages: [1, 2]
     * });
     * ```
     * @category Automation & data
     */
    runAIExtraction: async (
      extractionId: string,
      options: ExtractionActionOptions | boolean = { waitForCompletion: false },
      pages?: PageSelectionInput
    ) => formState.runAIExtraction(extractionId, options, pages),
    /**
     * Forwards the email that triggered an extraction. Runs in server-side logic rules.
     *
     * @remarks
     * Send it to a list of `emails` or a configured `emailGroup`. `prefix` is added to
     * the start of the subject, `submissionId` links the email to a submission, and
     * `combineRecipients` sends one email to everyone instead of one each.
     * @category Automation & data
     */
    forwardInboxEmail: (options: ForwardInboxEmailOptions) =>
      formState.forwardInboxEmail(options),
    /**
     * Points an embedded Calendly scheduler at a different Calendly URL.
     * @category Third-party integrations
     */
    setCalendlyUrl: (url: string) => formState.setCalendlyUrl(url),
    /**
     * Sends documents for signature through the form's DocuSign integration.
     *
     * @remarks
     * `ccRecipients` entries are an email or `{ email, name, excludedDocuments }`.
     * The call rejects if one sets `excludedPackets`, which only
     * `generateDocuments` supports.
     * @category Third-party integrations
     */
    sendDocusignEnvelope: (params: SendDocusignParams) =>
      formState.sendDocusignEnvelope(params),
    /**
     * Fetches a DocuSign envelope, with its documents unless `includeDocuments` is
     * `false`.
     *
     * @remarks
     * Rejects with an error named `DocusignEnvelopeError` when the lookup fails: its
     * `status` is the HTTP status (`404` for an unknown envelope, `429`, `400` or
     * `502`) and `errorCode` is DocuSign's own code, e.g. `ENVELOPE_DOES_NOT_EXIST`,
     * or `null`. It also rejects on network failures instead of resolving empty.
     * @category Third-party integrations
     */
    getDocusignEnvelope: (params: GetDocusignEnvelopeParams) =>
      formState.getDocusignEnvelope(params),
    /**
     * Sends a draft DocuSign envelope, or cancels or discards one.
     *
     * @remarks
     * Set `status` to `'sent'` to send a draft, `'voided'` to cancel an envelope
     * (requires `voidedReason`), or `'discarded'` to move it to the recycle bin.
     * `notification` changes a draft's reminder and expiration schedule as it's sent.
     * @category Third-party integrations
     */
    updateDocusignEnvelope: (params: UpdateDocusignEnvelopeParams) =>
      formState.updateDocusignEnvelope(params),
    /**
     * Lists the brands in the connected DocuSign account.
     * @category Third-party integrations
     */
    getDocusignBrands: () => formState.getDocusignBrands(),
    /**
     * Uploads a base64 file (`{ name, data }`) to the form's Egnyte integration, at
     * `path` under its root folder. Files over 25MB are refused.
     *
     * @remarks
     * `name` overrides the file's own name. Missing folders on the path are created
     * unless `createFolder` is `false`. A document from `getDocusignEnvelope` can be
     * passed as `file` as is; that call rejects with a `DocusignEnvelopeError`
     * when the envelope can't be fetched, so catch it before uploading.
     * @category Third-party integrations
     */
    uploadFileToEgnyte: (params: UploadFileToEgnyteParams) =>
      formState.uploadFileToEgnyte(params),
    /**
     * Creates a folder at `path` under the root folder of the form's Egnyte integration.
     * @category Third-party integrations
     */
    createEgnyteFolder: (params: CreateEgnyteFolderParams) =>
      formState.createEgnyteFolder(params),
    /**
     * Lists the files and folders at `path` under the root folder of the form's Egnyte
     * integration, or the root itself when `path` is omitted.
     *
     * @remarks
     * Requires reading to be allowed in the form's Egnyte integration settings.
     * Resolves with `{ path, files, folders, count, offset, total_count }`; each file
     * has `name`, `path`, `size` and `last_modified`, each folder `name` and `path`.
     * Large folders come back in pages: pass `count` (up to 1000) and `offset` to walk
     * them.
     *
     * @example
     * ```ts
     * const { files } = await context.listEgnyteFolder({ path: 'Clients/Acme' });
     * const file = await context.getEgnyteFile({ path: files[0].path });
     * ```
     * @category Third-party integrations
     */
    listEgnyteFolder: (params: ListEgnyteFolderParams = {}) =>
      formState.listEgnyteFolder(params),
    /**
     * Downloads the file at `path` under the root folder of the form's Egnyte
     * integration.
     *
     * @remarks
     * Requires reading to be allowed in the form's Egnyte integration settings.
     * Resolves with `{ name, path, content_type, data, size }`, where `data` is the
     * file as base64. Pass a `path` from `listEgnyteFolder()` unchanged.
     * @category Third-party integrations
     */
    getEgnyteFile: (params: GetEgnyteFileParams) =>
      formState.getEgnyteFile(params),
    /**
     * Submits an application to an Alloy journey.
     *
     * @remarks
     * `entities` lists the people or businesses to evaluate. Resolves with
     * `{ ok: true, payload }`, or `{ ok: false, error }` if it fails.
     * @category Third-party integrations
     */
    applyAlloyJourney: (
      journeyToken: string,
      entities: AlloyEntities
    ): Promise<PartnerResult> =>
      formState.client.alloyJourneyApplication(
        journeyToken,
        entities
      ) as Promise<PartnerResult>,
    /**
     * Finds LoanPro customers that match the current user's verified email.
     * Resolves with `{ ok, payload }` or `{ ok, error }`.
     * @category Third-party integrations
     */
    searchLoanProCustomer: () =>
      formState.client.searchLoanProCustomerByAuthorizedEmail() as Promise<
        PartnerResult<string | object>
      >,
    /**
     * Creates a LoanPro customer with the current user's verified email.
     * Resolves with `{ ok, payload }` or `{ ok, error }`.
     * @category Third-party integrations
     */
    createLoanProCustomer: (bodyParams: LoanProCustomerObject) =>
      formState.client.createLoanProCustomerWithAuthorizedEmail(
        bodyParams
      ) as Promise<PartnerResult<string | object>>,
    /**
     * Marks a collaborator's part of the form as complete, by collaborator template ID.
     * @category Form state
     */
    setCollaboratorAsCompleted: async (templateId: string): Promise<void> => {
      await waitForPendingStepSubmission(formState.client);
      await Promise.all([
        formState.client.flushCustomFields(),
        defaultClient.flushCustomFields()
      ]);
      return formState.client.setCollaboratorAsCompleted(templateId);
    },
    /**
     * Sets the status of a collaborator's task, by collaborator template ID and task status ID.
     * @category Form state
     */
    setTaskStatus: (templateId: string, taskStatusId: string): Promise<void> =>
      formState.client.setTaskStatus(templateId, taskStatusId),
    /**
     * Creates, reads, updates or deletes data hub entries. Requires data hubs to be
     * enabled and the form to have login enabled.
     *
     * @remarks
     * Takes one options object with the `hubId` to use, an `operation` and that
     * operation's options:
     * - `get` returns the entries that match `where`, or all of them without it.
     *   `fields` picks what each entry returns, `sort` and `sortDirection` order the
     *   entries, and `limit` caps how many come back.
     * - `create` saves `data` and returns the new entry.
     * - `update` saves `data` to the entries that match `where` and returns
     *   `{ updated: <count> }`.
     * - `delete` removes the entries that match `where` and returns
     *   `{ deleted: <count> }`.
     * - `verify` and `unverify` change whether entries are verified and return
     *   `{ verified_count: <count> }` or `{ unverified_count: <count> }`.
     *
     * An entry is `{ id, data }`, with its values in `data` by field key. `verification`
     * picks `'verified'`, `'unverified'` or `'all'` entries.
     *
     * `where` is a list of conditions that must all match: `{ entryId }` or
     * `{ fieldId, value }`, with an optional `operator`. `relations` saves related
     * entries.
     *
     * To act on one entry, pass `entryId` instead. Then `get` and `update` return that
     * entry rather than a list or a count, and `delete` returns `null`. Passing `create`
     * a list of rows adds them all as unverified and returns `{ entries, errors }`.
     *
     * To rank a `get` by similarity, pass
     * `fuzzySearch: { parameters: [{ fieldId, term, weight }], threshold }`. It returns
     * entries that score at least `threshold` (0 to 1), most similar first, each with a
     * `similarity_score`. Weights must be above 0 and add up to 1. Without `limit`, at
     * most 10,000 entries come back.
     *
     * @example
     * ```ts
     * const [client] = await context.dataHubAction({
     *   hubId: 'clients',
     *   operation: 'get',
     *   where: [{ fieldId: 'email', value: context.fields.email.value }]
     * });
     * ```
     * @category Automation & data
     */
    dataHubAction: async <O extends HubActionOptions>(
      options: O
    ): Promise<HubActionResult<O>> => {
      const {
        hubId,
        operation,
        entryId,
        data,
        where,
        verification,
        fields,
        sort,
        sortDirection,
        limit,
        relations,
        fuzzySearch
      }: HubActionOptions = options;
      // Create/update file a form file field from the server's copy, uploading
      // it first if unsubmitted. Other operations never file, so pass `data`.
      const refs =
        operation === 'create' || operation === 'update'
          ? buildHubFileRefs(data, formState.steps)
          : { data, submissions: [], fields: [] };
      // Drafts and no-save forms keep no files server-side to file from.
      const { client } = formState;
      if (refs.fields.length && (client.draft || client.getNoSave())) {
        const names = refs.fields.join(', ');
        throw new Error(
          `Form file fields (${names}) can't be filed into a data hub from ` +
            "a preview, draft or a form that doesn't save data"
        );
      }
      if (refs.submissions.length)
        await formState.client.submitFiles(refs.submissions);
      return formState.client.dataHubAction({
        hubId,
        operation,
        entryId,
        data: refs.data,
        where,
        verification,
        fields,
        sort,
        sortDirection,
        limit,
        relations,
        fuzzySearch
      });
    },
    /**
     * Generates documents from templates for the current user.
     *
     * @remarks
     * Pass `documentIds` (template IDs, file upload fields, or source objects). With
     * `download: true` the user is prompted to download the files; `merge: true` merges
     * PDFs into one, in the order given. `signMethod`, `signers` and `envelopeAction`
     * route the documents to signing or the document editor. Options beyond plain
     * template IDs require the form to be on the page.
     *
     * To generate several copies of a PDF template, pass `{ documentId, values }`
     * once per copy. `values` fills that copy by field key, ahead of the form's
     * own answers.
     *
     * `editorContainer`, with `envelopeAction: 'open_in_editor'`, opens the document
     * in the Document Editor container with that ID or key instead of an overlay. A
     * container holds one Word document. Documents it can't edit open in the overlay.
     *
     * `mergeGroups` merges documents into packets instead of all into one, and
     * can't be combined with `merge`. Each packet is a list of document IDs, or
     * `{ name, documents, fileName }` to name it and its merged file.
     *
     * In a DocuSign envelope, everyone sees every document by default. To hide some
     * from a signer, set `excludedDocuments` on their `signers` entry to a list of
     * template IDs, document references, `quik:<form_id>` for every copy of a Quik form,
     * or positions starting at 0 when each template produces one PDF:
     * - The signer needs an email. Every entry for that person that sets exclusions must
     *   set the same ones.
     * - DocuSign shows signers every document that has fields. Each signer must exclude
     *   other signers' documents they have no fields on, or generation fails.
     * - Exclusions don't work with `merge` or `download`. If you set `envelopeAction`,
     *   use `sign`, or `open_in_editor` offering Sign or Draft.
     * - With `mergeGroups`, exclude every document in the packet you want to hide.
     *
     * `ccRecipients` (DocuSign only) adds people who get a completed copy: an email, or
     * `{ email, name, excludedDocuments, excludedPackets }`. For them,
     * `excludedDocuments` is a list of positions starting at 0 and can't be used with
     * `mergeGroups`, and `excludedPackets` is a list of packet names from `mergeGroups`.
     *
     * @example
     * ```ts
     * await context.generateDocuments({
     *   documentIds: ['template-id'],
     *   download: true
     * });
     * ```
     * @category Automation & data
     */
    generateDocuments: ({
      documentIds: documentInputs,
      signers,
      envelopeAction,
      signMethod,
      draft,
      toolbarActions,
      readOnly,
      closeOnAction,
      editorContainer,
      emailSubject,
      emailBlurb,
      notification,
      smsAuthentication,
      ccRecipients,
      customFields,
      repeatable,
      download,
      merge,
      mergeGroups,
      mergedFileName,
      zipName,
      saveDocumentFieldKey,
      redirect,
      hubAssociation
    }: {
      // A plain template UUID string, a file upload field itself (e.g.
      // `FileUpload1`), or a source object such as the Quik item
      // `{ kind: 'quik' }` — mirroring the action config.
      // `{ documentId, values }` generates one copy of a PDF template filled
      // with its own values (by field key) ahead of the saved answers; repeat
      // it for each copy. `repeatable` is not needed.
      documentIds: (GenerateDocumentRef | Field | TemplateCopyInput)[];
      // Per-document, per-role signer emails; a document with no entry here
      // gets no signer. `roleId` targets one of the document's signer roles,
      // or is left off to cover every role of that document. `filler` marks
      // whoever signs inline in the form rather than being emailed a link —
      // only their signing token comes back.
      // `phone` challenges that recipient by SMS before the envelope opens
      // (DocuSign only), unless SMS authentication is off for the send. Give
      // it in E.164 form, e.g. '+15555555555'; a number with no country code
      // is taken as +1.
      // `repeatIndex` targets a zero-based PDF copy when repeatable=true, or
      // a template's nth `{ documentId, values }` copy.
      // It requires roleId. Omit it to apply that role to every copy; a
      // copy-specific entry overrides the default for the same role.
      signers?: {
        // Omit only for an exclusion-only entry, e.g. a Quik recipient.
        documentId?: string;
        roleId?: string;
        repeatIndex?: number;
        // DocuSign-only identity across documents; omit for email grouping.
        signerId?: string;
        email: string;
        name?: string;
        phone?: string;
        filler?: boolean;
        // DocuSign visibility only; the filler still sees every PDF in review.
        // Use template IDs, quik:<form_id> (all copies of that Quik form), or
        // per-copy document references for mixed/repeated packets. The quik:
        // prefix is reserved for Quik forms. Numeric positions require one PDF
        // per template source. Uploaded files cannot be exclusion targets in v1.
        // DocuSign enables envelope-wide tab-based visibility. Each signer must
        // explicitly exclude other signers' tabbed documents they have no fields
        // on, or generation fails rather than silently hiding more documents.
        // Unsigned documents remain visible unless explicitly excluded.
        // With mergeGroups, exclude every member of a hidden group. Exclusions
        // resolve to final document IDs after merging.
        // Nonempty lists must agree on every row for the same person.
        excludedDocuments?: (number | string)[];
      }[];
      envelopeAction?: 'sign' | 'fill' | 'download' | 'save' | 'open_in_editor';
      signMethod?: 'feathery' | 'docusign';
      // Create a DocuSign draft without opening the editor or emailing signers.
      // Requires signMethod 'docusign'; envelopeAction defaults to 'sign'.
      draft?: boolean;
      // Only for envelopeAction 'open_in_editor': which buttons the editor
      // toolbar offers. 'draft' is DocuSign-only (it finalizes as a sign with
      // draft=true); 'print' shows only in the overlay review screen.
      toolbarActions?: ('sign' | 'download' | 'save' | 'draft' | 'print')[];
      // Only for envelopeAction 'open_in_editor': true locks the PDF fields in
      // the review viewer, like the Generate Documents action's editor "Read
      // only" setting. In the overlay it has no effect on docx or pptx
      // documents; with editorContainer it locks the Word editor too.
      // Defaults to false.
      readOnly?: boolean;
      // Only for envelopeAction 'open_in_editor': false keeps the editor open
      // after a toolbar action, and the flow continues once the filler closes
      // it. Defaults to true.
      closeOnAction?: boolean;
      // Only for envelopeAction 'open_in_editor': the id or key of a Document
      // Editor container to open the documents in, instead of the overlay —
      // what a Generate Documents button with that container as its editor
      // does. The container may be on any step; it shows the documents once
      // it's on screen. The method resolves as soon as they're handed over
      // (with `editorContainer` set to the container's id); the container's
      // toolbar then runs Sign / Draft / Download / Save, firing
      // document_review rules. As with the button, the server opens the
      // overlay instead when the documents can't be edited natively (mixed or
      // non-template sources, merge groups, PDF-converted templates); the
      // method then resolves like an overlay review, without editorContainer.
      // A container holds one Word document, so generating several (including
      // repeatable copies) rejects.
      editorContainer?: string;
      // Only for signMethod 'docusign': the subject and body of the envelope's
      // signing email, as sendDocusignEnvelope takes them.
      emailSubject?: string;
      emailBlurb?: string;
      // Only for signMethod 'docusign': reminder/expiration schedule that
      // overrides the card's Email Reminder settings field by field.
      notification?: DocusignNotification;
      // Only for signMethod 'docusign': overrides the DocuSign integration's
      // Require SMS Authentication for this send. true requires a phone for
      // every signer; false sends with no SMS, even for a signer's phone.
      smsAuthentication?: boolean;
      // Completion copies added to the integration's configured recipients.
      // excludedDocuments hides documents by 0-based position (not allowed with
      // mergeGroups, since positions shift on merge); excludedPackets hides them
      // by mergeGroups packet name instead — each name must be a named packet in
      // this call's mergeGroups.
      ccRecipients?: (
        | string
        | {
            email: string;
            name?: string;
            excludedDocuments?: number[];
            excludedPackets?: string[];
          }
      )[];
      // DocuSign envelope metadata (not PDF fields), e.g. account_submission_id.
      customFields?: Record<
        string,
        string | { listItems: string[]; value?: string }
      >;
      repeatable?: boolean;
      download?: boolean;
      merge?: boolean;
      // Packets: each entry merges its document references / template ids into
      // one PDF (one DocuSign document, or one download file). An entry is a
      // plain id list, or { name, documents, fileName? }: name makes the packet
      // referenceable from ccRecipients.excludedPackets (names must be unique);
      // fileName names the merged file (defaults to name). DocuSign review edits
      // individual source PDFs; Draft, Sign and Download use their merged output.
      mergeGroups?: (
        | string[]
        | { name: string; documents: string[]; fileName?: string }
      )[];
      mergedFileName?: string;
      zipName?: string;
      saveDocumentFieldKey?: string;
      // Where the signing page sends the filler when they finish.
      redirect?: boolean | string;
      // The data hub entry the generated files are filed in.
      hubAssociation?: HubAssociation;
    }): Promise<GeneratedDocuments> => {
      if (ccRecipients !== undefined && signMethod !== 'docusign') {
        return Promise.reject(
          new Error(
            "generateDocuments: ccRecipients require signMethod 'docusign'"
          )
        );
      }
      const ccCopies = ccRecipients?.map((cc) =>
        typeof cc === 'string'
          ? cc
          : {
              email: cc.email,
              name: cc.name,
              excluded_documents: cc.excludedDocuments
                ? [...cc.excludedDocuments]
                : undefined,
              ...(cc.excludedPackets?.length
                ? { excluded_packets: [...cc.excludedPackets] }
                : {})
            }
      );
      if (smsAuthentication !== undefined && signMethod !== 'docusign') {
        return Promise.reject(
          new Error(
            "generateDocuments: smsAuthentication requires signMethod 'docusign'"
          )
        );
      }
      if (customFields !== undefined && signMethod !== 'docusign') {
        return Promise.reject(
          new Error(
            "generateDocuments: customFields require signMethod 'docusign'"
          )
        );
      }
      for (const signer of signers ?? []) {
        const excluded = signer.excludedDocuments;
        if (excluded === undefined) continue;
        if (
          !Array.isArray(excluded) ||
          !excluded.every(
            (value) =>
              (typeof value === 'number' &&
                Number.isInteger(value) &&
                value >= 0) ||
              (typeof value === 'string' &&
                value.trim().length > 0 &&
                value.length <= 255)
          )
        ) {
          return Promise.reject(
            new Error(
              'generateDocuments: excludedDocuments must be an array of nonnegative integer positions or document IDs/references'
            )
          );
        }
        if (!excluded.length) continue;
        if (typeof signer.email !== 'string' || !signer.email.trim()) {
          return Promise.reject(
            new Error(
              'generateDocuments: signer exclusions require a nonempty email'
            )
          );
        }
        if (
          signMethod !== 'docusign' ||
          merge ||
          download ||
          (envelopeAction &&
            envelopeAction !== 'sign' &&
            !(
              envelopeAction === 'open_in_editor' &&
              toolbarActions?.some(
                (action) => action === 'sign' || action === 'draft'
              )
            ))
        ) {
          return Promise.reject(
            new Error(
              'generateDocuments: signer exclusions require separate-document DocuSign signing or a review with Draft/Sign'
            )
          );
        }
      }
      // Capture before pending field saves or document review can yield.
      customFields =
        customFields === undefined
          ? undefined
          : Object.fromEntries(
              Object.entries(customFields).map(([name, value]) => [
                name,
                typeof value === 'string'
                  ? value
                  : { ...value, listItems: [...value.listItems] }
              ])
            );
      signers = signers?.map((signer) => ({
        ...signer,
        ...(signer.excludedDocuments?.length
          ? { excludedDocuments: [...signer.excludedDocuments] }
          : {})
      }));
      let documentSources: (GenerateDocumentRef | Field)[];
      try {
        documentSources = collapseTemplateCopies(documentInputs);
      } catch (e) {
        return Promise.reject(e);
      }
      if (
        signMethod !== 'docusign' &&
        (signers?.some((signer) => signer.signerId?.trim()) ||
          documentSources.some(
            (doc) =>
              !(doc instanceof Field) &&
              typeof doc !== 'string' &&
              doc.kind === 'quik' &&
              doc.forms?.some(
                (form) => Object.keys(form.signerIds ?? {}).length
              )
          ))
      ) {
        return Promise.reject(
          new Error(
            "generateDocuments: signer IDs require signMethod 'docusign'"
          )
        );
      }
      let containerId = '';
      if (editorContainer !== undefined) {
        if (envelopeAction !== 'open_in_editor') {
          return Promise.reject(
            new Error(
              "generateDocuments: editorContainer requires envelopeAction 'open_in_editor'"
            )
          );
        }
        if (!formState.generateEnvelopeFlow) {
          return Promise.reject(
            new Error(
              'generateDocuments: editorContainer requires a mounted <Form />'
            )
          );
        }
        containerId = documentEditorContainerId(
          formState.steps,
          editorContainer
        );
        if (!containerId) {
          return Promise.reject(
            new Error(
              `generateDocuments: no document editor container with id or key ${editorContainer}`
            )
          );
        }
      }
      if (draft) {
        if (
          signMethod !== 'docusign' ||
          (envelopeAction && envelopeAction !== 'sign') ||
          download ||
          toolbarActions?.length
        ) {
          return Promise.reject(
            new Error(
              "generateDocuments: draft requires signMethod 'docusign' and " +
                "envelopeAction 'sign' (or omitted), without download or toolbarActions"
            )
          );
        }
        if (!formState.generateEnvelopeFlow) {
          return Promise.reject(
            new Error('generateDocuments: draft requires a mounted <Form />')
          );
        }
        envelopeAction = 'sign';
      }
      // A field passed as-is is named by key, resolved to its id below.
      let documentIds: GenerateDocumentRef[] = documentSources.map((doc) =>
        doc instanceof Field ? { kind: 'file_upload', field_key: doc.id } : doc
      );
      const usesRichOptions =
        !!signMethod ||
        !!signers?.length ||
        !!envelopeAction ||
        !!toolbarActions?.length ||
        !!repeatable ||
        !!mergeGroups?.length ||
        documentIds.some((doc) => typeof doc !== 'string');
      // Captured before awaits below, like the document sources.
      mergeGroups = mergeGroups?.map((group) =>
        Array.isArray(group)
          ? [...group]
          : {
              name: group.name,
              documents: [...group.documents],
              // fileName (API) -> file_name (wire); the backend defaults it to
              // the packet name when omitted.
              ...(group.fileName ? { file_name: group.fileName } : {})
            }
      ) as typeof mergeGroups;
      // Capture explicit Quik inputs before awaiting saves or opening review.
      // Caller edits to the original object must not change this request.
      documentIds = documentIds.map((doc) =>
        typeof doc !== 'string' && doc.kind === 'quik' && doc.forms
          ? {
              ...doc,
              forms: doc.forms.map((form) => ({
                ...form,
                fields: { ...form.fields },
                ...(form.signerIds ? { signerIds: { ...form.signerIds } } : {})
              }))
            }
          : typeof doc !== 'string' && doc.kind === 'template'
          ? {
              ...doc,
              ...(doc.references ? { references: [...doc.references] } : {}),
              ...(doc.values ? { values: doc.values.map(cloneCopyValues) } : {})
            }
          : doc
      );
      const hasReferences = documentIds.some(
        (doc) =>
          typeof doc !== 'string' &&
          ((doc.kind === 'template' && doc.references !== undefined) ||
            (doc.kind === 'quik' &&
              doc.forms?.some((form) => form.reference !== undefined)))
      );
      if (hasReferences && (signMethod !== 'docusign' || merge)) {
        return Promise.reject(
          new Error(
            "generateDocuments: references require signMethod 'docusign' and cannot be merged"
          )
        );
      }
      if (mergeGroups?.length && merge) {
        // Legacy merge-all and selective groups are mutually exclusive.
        return Promise.reject(
          new Error('generateDocuments: mergeGroups cannot combine with merge')
        );
      }
      // A packet call with no signing inputs means fill, not the flow's
      // default sign; undefined below becomes 'sign' in generateEnvelopes.
      const resolvedEnvelopeAction =
        envelopeAction ??
        (!signMethod && !signers?.length && !toolbarActions?.length && !redirect
          ? download
            ? 'download'
            : mergeGroups?.length
            ? 'fill'
            : undefined
          : undefined);
      if (
        mergeGroups?.length &&
        signMethod !== 'docusign' &&
        (resolvedEnvelopeAction === undefined ||
          resolvedEnvelopeAction === 'sign' ||
          resolvedEnvelopeAction === 'open_in_editor')
      ) {
        // Signing a packet needs DocuSign; otherwise the backend 400s only
        // after field flushes and source-file saves. Fail fast instead.
        return Promise.reject(
          new Error(
            "generateDocuments: mergeGroups signing requires signMethod 'docusign'; " +
              'set envelopeAction to fill/download/save, or signMethod to docusign'
          )
        );
      }
      const unknownUploadKeys: string[] = [];
      let missingUploadField = false;
      documentIds = documentIds.map((doc) => {
        if (typeof doc === 'string' || doc.kind !== 'file_upload') return doc;
        // Headless forms have no steps; the mounted-<Form /> error below applies.
        if (!formState.generateEnvelopeFlow) return doc;
        if (doc.field_id) return doc;
        if (!doc.field_key) {
          missingUploadField = true;
          return doc;
        }
        const fieldId = uploadFieldIdByKey(formState.steps, doc.field_key);
        if (!fieldId) unknownUploadKeys.push(doc.field_key);
        return { kind: 'file_upload', field_id: fieldId ?? '' };
      });
      if (missingUploadField) {
        return Promise.reject(
          new Error(
            'generateDocuments: a file upload source needs its field, e.g. ' +
              'documentIds: [templateId, FileUpload1]'
          )
        );
      }
      if (unknownUploadKeys.length) {
        return Promise.reject(
          new Error(
            'generateDocuments: no file upload field with key ' +
              unknownUploadKeys.join(', ')
          )
        );
      }
      // Document generation reads whatever the fuser has on file, so pending
      // field edits have to land before it runs or it fills/signs stale data.
      const flushFields = async () => {
        await waitForPendingStepSubmission(formState.client);
        await Promise.all([
          formState.client.flushCustomFields(),
          defaultClient.flushCustomFields()
        ]);
      };
      // Source objects, DocuSign, signers, the editor, and the sign/save
      // envelope actions all need the same endpoint + editor flow the Generate
      // Documents action uses, so route through the <Form />-registered flow
      // when any are requested. Otherwise keep the simple, backward-compatible
      // client path (template fill / merge / download).
      if (formState.generateEnvelopeFlow && usesRichOptions) {
        return flushFields().then(() =>
          formState.generateEnvelopeFlow!({
            type: 'open_fuser_envelopes',
            documents: documentIds,
            // The flow has no separate download flag; it's an envelope action,
            // unless the call already asks to sign (see resolvedEnvelopeAction).
            envelope_action: resolvedEnvelopeAction,
            sign_method: signMethod,
            ...(draft !== undefined ? { draft } : {}),
            // Omitted rather than nulled: the backend's role_id rejects an
            // explicit null, and leaving it off spreads the email across
            // every role of that document. A phone is omitted the same way,
            // since a present one is the request to challenge that recipient.
            envelope_signers: signers?.map(
              ({
                documentId,
                roleId,
                repeatIndex,
                signerId,
                email,
                name,
                phone,
                filler,
                excludedDocuments
              }) => ({
                document_id: documentId,
                ...(roleId ? { role_id: roleId } : {}),
                ...(repeatIndex !== undefined
                  ? { repeat_index: repeatIndex }
                  : {}),
                email,
                ...(signerId?.trim() ? { signer_id: signerId.trim() } : {}),
                ...(name ? { name } : {}),
                ...(phone ? { phone } : {}),
                filler: !!filler,
                ...(excludedDocuments?.length
                  ? { excluded_documents: excludedDocuments }
                  : {})
              })
            ),
            editor_toolbar_actions: toolbarActions,
            ...(readOnly !== undefined
              ? { editor_read_only: readOnly === true }
              : {}),
            ...(closeOnAction !== undefined
              ? { editor_close_on_action: closeOnAction }
              : {}),
            ...(containerId ? { editor_mode: containerId } : {}),
            email_subject: emailSubject,
            email_blurb: emailBlurb,
            notification,
            ...(smsAuthentication !== undefined
              ? { sms_authentication: smsAuthentication }
              : {}),
            cc_recipients: ccCopies,
            custom_fields: customFields,
            repeatable,
            merge_docs: merge,
            merge_groups: mergeGroups,
            merged_file_name: mergedFileName,
            envelope_zip_name: zipName,
            save_document_field_key: saveDocumentFieldKey,
            redirect,
            hub_association: hubAssociation,
            run_async: true
          })
        );
      }
      // Reached only when no <Form /> flow is registered (headless/vanillajs).
      // The simple client path interpolates documentIds straight into its poll
      // URL, so a source object would stringify to "[object Object]" and poll
      // against a key the backend never wrote — until it timed out. Per-role
      // signers have no home on that path either, and dropping them silently
      // would generate an envelope nobody is ever asked to sign. Say so.
      if (documentIds.some((doc) => typeof doc !== 'string')) {
        return Promise.reject(
          new Error(
            'generateDocuments: document source objects (e.g. the Quik item) ' +
              'require a mounted <Form />; pass template ids only here.'
          )
        );
      }
      if (signers?.length) {
        return Promise.reject(
          new Error(
            'generateDocuments: per-role signers require a mounted <Form />.'
          )
        );
      }
      if (mergeGroups?.length) {
        return Promise.reject(
          new Error(
            'generateDocuments: mergeGroups require a mounted <Form />.'
          )
        );
      }
      if (ccRecipients !== undefined) {
        return Promise.reject(
          new Error(
            'generateDocuments: ccRecipients require a mounted <Form />.'
          )
        );
      }
      if (smsAuthentication !== undefined) {
        return Promise.reject(
          new Error(
            'generateDocuments: smsAuthentication requires a mounted <Form />.'
          )
        );
      }
      return flushFields().then(() =>
        formState.client.generateDocuments({
          documentIds: documentIds as string[],
          download,
          merge,
          repeatable,
          mergedFileName,
          zipName,
          hubAssociation
        })
      );
    },
    /**
     * Fills Quik forms with the current submission's data.
     *
     * @remarks
     * `fillType` is `'html'` or `'pdf'`, and `docusignConnectionId` is the DocuSign
     * connection to sign with. `attachments` adds document templates or existing
     * envelopes `'before'` or `'after'` (the default) the Quik forms.
     * @category Third-party integrations
     */
    fillQuikForms: (params: FillQuikParams) => formState.fillQuikForms(params),
    /**
     * Lists the Quik forms available for the given dealers: a list for one dealer, or
     * lists keyed by dealer name for several.
     * @category Third-party integrations
     */
    getQuikForms: (props: {
      dealerNames: string[];
    }): Promise<QuikForm[] | Record<string, QuikForm[]>> =>
      formState.client.getQuikForms(props),
    /**
     * Lists the signer roles on the given Quik forms.
     * @category Third-party integrations
     */
    getQuikFormRoles: (props: {
      formIds: number[];
    }): Promise<Record<string, any>[]> =>
      formState.client.getQuikFormRoles(props),
    /**
     * Lists the Quik forms needed to open an account type at a custodian. Set
     * `isTransition` for an account moving from another firm.
     * @category Third-party integrations
     */
    getQuikAccountForms: (props: {
      custodian: string;
      accountType: string;
      isTransition?: boolean;
    }): Promise<QuikAccountForm[]> =>
      formState.client.getQuikAccountForms(props),
    /**
     * Returns rows from your uploaded logic config.
     *
     * @remarks
     * `filter` maps column headers to the values to match, `keys` picks the columns to
     * return, and `unique` drops duplicate rows. Leave them out to get everything.
     * @category Automation & data
     */
    getConfig: (params: GetConfigParams): Promise<Record<string, any>[]> =>
      formState.client.getConfig(params),
    /**
     * Screens a name against sanctions lists, with
     * `sanctions.screen({ name, entityType, threshold })`. Requires sanctions screening
     * to be enabled for your account.
     *
     * @remarks
     * Resolves with a `result` of `'clear'`, `'potential_match'` or `'unavailable'`. Only
     * `'clear'` is a pass. Rejects if the screening couldn't run, for example because the
     * form doesn't save data, so don't treat an error as clear.
     * @category Automation & data
     */
    sanctions: {
      screen: (params: SanctionsScreenParams) =>
        formState.client.screenSanctions(params)
    },
    // deprecated
    /**
     * @deprecated Set `context.fields[<fieldId>].value` instead.
     * @category Deprecated
     */
    setFieldValues: (userVals: FieldValues): void => {
      console.warn(
        'setFieldValues is deprecated.  Please use the fields object and set the value directly in individual fields instead.'
      );
      return setFieldValuesByLogic(userVals);
    },
    // deprecated
    /**
     * @deprecated Read `context.fields` instead.
     * @category Deprecated
     */
    getFieldValues: () => {
      console.warn(
        'getFieldValues is deprecated.  Please use the fields object instead.'
      );
      return getFieldValues();
    },
    // @deprecated
    // TODO: remove when support for setFieldOptions is dropped
    /**
     * @deprecated Set `context.fields[<fieldId>].options` instead.
     * @category Deprecated
     */
    setFieldOptions: (newOptions: FieldOptions) => {
      console.warn(
        'setFieldOptions is deprecated.  Please use the fields object instead and set the options directly on individual fields.'
      );
      return formState.updateFieldOptions(newOptions);
    },
    // @deprecated
    // TODO: remove when support for getFormFields is dropped
    /**
     * @deprecated Read `context.fields` instead. Returns submitted-field data for every field on the form.
     * @category Deprecated
     */
    getFormFields: () => {
      console.warn(
        'getFormFields is deprecated.  Please use the fields object instead.'
      );
      return formatAllFormFields(formState.steps, true);
    },
    // @deprecated
    // TODO: remove when support for setFieldErrors is dropped
    /**
     * @deprecated Call `context.fields[<fieldId>].setError()` instead.
     * @category Deprecated
     */
    setFieldErrors: (
      errors: Record<string, string | { index: number; message: string }>
    ) => {
      console.warn(
        'setFieldErrors is deprecated.  Please use the fields object instead and set the error directly on a field.'
      );
      return formState.setFieldErrors(errors);
    }
  };
};
