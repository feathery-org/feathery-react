import type { GenerateDocumentRef } from './featheryClient/integrationClient';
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
  setFieldValues,
  updateTheme,
  updateUserId
} from './init';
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
  getTableRows,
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
  PageSelectionInput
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

const resolveEditorContainer = (
  steps: any,
  ref: string
): { id: string; enabled: boolean } | null => {
  let byKey: { id: string; enabled: boolean } | null = null;
  for (const step of Object.values(steps ?? {}) as any[]) {
    for (const container of step?.subgrids ?? []) {
      if (!container?.id) continue;
      if (container.id === ref) {
        return {
          id: container.id,
          enabled: !!container?.properties?.document_editor
        };
      }
      if (!byKey && container.key === ref) {
        byKey = {
          id: container.id,
          enabled: !!container?.properties?.document_editor
        };
      }
    }
  }
  return byKey;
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
    userId: initState.userId,
    sdkKey: initState.sdkKey,
    formName: formState.formName,
    formId: formState.formId,
    _getInternalUserId: () => initState._internalUserId,
    fields: formState.fields,
    products: formState.products,
    cart: formState.cart,
    collaborator: formState.collaborator,
    setFormCompletion: () => {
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
    setProgress: (val: any) => formState.setUserProgress(val),
    openDataMapping: ({ hubs }: { hubs: any[] }) =>
      formState.setDataMappingState?.({ show: true, hubs }),
    updateUserId,
    updateTheme,
    goToStep: (stepKey: any) => {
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
    isTestForm: () => initState.isTestEnv,
    // What the person sees right now: current step, every field's value, hidden fields
    snapshot: () => getPanelRuntimeSnapshot(formUuid, { masked: true }),
    // What a host sends with its own backend requests to act as this submission, read when the request is made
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
    subscribe: (listener: (event: FormRuntimeEvent) => void) => {
      const listeners = (formState.runtimeListeners ??= new Set());
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // Acting for the person on the current step, with the same checks as their own edits and clicks
    fillFields: (fields: FillFieldInput[]) => fillFields(formUuid, fields),
    // Robin's document editing: the mounted document's descriptor for the request context, one bridge
    // payload in and its response out, and the end of the editing turn when Robin's turn settles
    liveDocument: liveDocumentAccessor(formUuid, {
      hasDocumentElement: () =>
        formHasDocumentElement(internalState[formUuid]?.steps)
    }),
    // Moves through the step's own navigation like the person's click, unlike goToStep
    navigateToStep: (stepKey: string) => navigateToStep(formUuid, stepKey),
    clickElement: (elementId: string, repeatIndex?: number) =>
      clickElement(formUuid, elementId, repeatIndex),
    // Runs one of the designer's tool rules for the person and reports what it changed
    runLogicRule: (ruleId: string, params?: RunLogicRuleParams) =>
      runLogicRule(formUuid, ruleId, params),
    // Reads and edits a table on the current step through its own grid, where the person's edits land
    getTableRows: (
      tableId: string,
      query?: { offset?: number; limit?: number; search?: string }
    ) => getTableRows(formUuid, tableId, query),
    setTableCells: (tableId: string, cells: SetTableCellsInput[]) =>
      setTableCells(formUuid, tableId, cells),
    addTableRow: (tableId: string) => addTableRow(formUuid, tableId),
    deleteTableRow: (tableId: string, target: TableRowTarget) =>
      deleteTableRow(formUuid, tableId, target),
    triggerTableAction: (
      tableId: string,
      target: TableRowTarget,
      actionLabel?: string
    ) => triggerTableAction(formUuid, tableId, target, actionLabel),
    // Marks, focuses and reads the cells of a spreadsheet table the person is looking at
    setTableFindings: (tableId: string, findings: SetTableFindingsInput[]) =>
      setTableFindings(formUuid, tableId, findings),
    focusTableCell: (
      tableId: string,
      target: TableRowTarget & { fieldKey?: string }
    ) => focusTableCell(formUuid, tableId, target),
    getTableIssues: (
      tableId: string,
      query: TableRowTarget & { scope: 'table' | 'row' }
    ) => getTableIssues(formUuid, tableId, query),
    isLastStep: () => {
      const step = formState.currentStep;
      return step.next_conditions.length === 0;
    },
    getStepProperties: () => {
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

      const hideIfMap: Record<string, any> = {};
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
    runIntegrationActions: (
      actionIds: IntegrationActionIds,
      options: IntegrationActionOptions
    ) => formState.client.customRolloutAction(actionIds, options),
    runComputerAgent: async (
      agentId: string,
      options?: RunComputerAgentOptions
    ) => {
      const res = await formState.runComputerAgent(agentId, options);
      return res.ok ? res.payload : { status: 'error', message: res.error };
    },
    runAIExtraction: async (
      extractionId: string,
      options: ExtractionActionOptions | boolean = { waitForCompletion: false },
      pages?: PageSelectionInput
    ) => formState.runAIExtraction(extractionId, options, pages),
    forwardInboxEmail: (options: ForwardInboxEmailOptions) =>
      formState.forwardInboxEmail(options),
    setCalendlyUrl: (url: string) => formState.setCalendlyUrl(url),
    fillQuikForms: (params: FillQuikParams) => formState.fillQuikForms(params),
    sendDocusignEnvelope: (params: SendDocusignParams) =>
      formState.sendDocusignEnvelope(params),
    getDocusignEnvelope: (params: GetDocusignEnvelopeParams) =>
      formState.getDocusignEnvelope(params),
    updateDocusignEnvelope: (params: UpdateDocusignEnvelopeParams) =>
      formState.updateDocusignEnvelope(params),
    uploadFileToEgnyte: (params: UploadFileToEgnyteParams) =>
      formState.uploadFileToEgnyte(params),
    createEgnyteFolder: (params: CreateEgnyteFolderParams) =>
      formState.createEgnyteFolder(params),
    listEgnyteFolder: (params: ListEgnyteFolderParams = {}) =>
      formState.listEgnyteFolder(params),
    getEgnyteFile: (params: GetEgnyteFileParams) =>
      formState.getEgnyteFile(params),
    getDocusignBrands: () => formState.getDocusignBrands(),
    applyAlloyJourney: (journeyToken: string, entities: AlloyEntities) =>
      formState.client.alloyJourneyApplication(journeyToken, entities),
    searchLoanProCustomer: () =>
      formState.client.searchLoanProCustomerByAuthorizedEmail(),
    createLoanProCustomer: (bodyParams: LoanProCustomerObject) =>
      formState.client.createLoanProCustomerWithAuthorizedEmail(bodyParams),
    setCollaboratorAsCompleted: async (templateId: string) => {
      await waitForPendingStepSubmission(formState.client);
      await Promise.all([
        formState.client.flushCustomFields(),
        defaultClient.flushCustomFields()
      ]);
      return formState.client.setCollaboratorAsCompleted(templateId);
    },
    setTaskStatus: (templateId: string, taskStatusId: string) =>
      formState.client.setTaskStatus(templateId, taskStatusId),
    dataHubAction: async ({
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
    }: HubActionOptions) => {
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
    generateDocuments: ({
      documentIds: documentSources,
      signers,
      envelopeAction,
      editorContainer,
      signMethod,
      draft,
      toolbarActions,
      readOnly,
      closeOnAction,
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
      documentIds: (GenerateDocumentRef | Field)[];
      // Per-document, per-role signer emails; a document with no entry here
      // gets no signer. `roleId` targets one of the document's signer roles,
      // or is left off to cover every role of that document. `filler` marks
      // whoever signs inline in the form rather than being emailed a link —
      // only their signing token comes back.
      // `phone` challenges that recipient by SMS before the envelope opens
      // (DocuSign only), unless SMS authentication is off for the send. Give
      // it in E.164 form, e.g. '+15555555555'; a number with no country code
      // is taken as +1.
      // `repeatIndex` targets a zero-based PDF copy when repeatable=true.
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
      // Document Editor container element to open the generated document(s) in
      // instead of the overlay review modal. Accepts the container's ID (key
      // shown in the builder) or internal UUID. Requires Document Editor to be
      // enabled on that container, and defaults envelopeAction to
      // 'open_in_editor' when omitted. If the server falls back to 'overlay'
      // (e.g. PDF or mixed document types), the review modal opens instead.
      editorContainer?: string;
      signMethod?: 'feathery' | 'docusign';
      // Create a DocuSign draft without opening the editor or emailing signers.
      // Requires signMethod 'docusign'; envelopeAction defaults to 'sign'.
      draft?: boolean;
      // Only for envelopeAction 'open_in_editor': which buttons the editor
      // toolbar offers. 'draft' is DocuSign-only (it finalizes as a sign with
      // draft=true); 'print' shows only in the overlay review screen.
      toolbarActions?: ('sign' | 'download' | 'save' | 'draft' | 'print')[];
      // Only for envelopeAction 'open_in_editor': true locks fields/editing in
      // the review viewer or Document Editor container, like the Generate
      // Documents action's editor "Read only" setting. Defaults to false.
      readOnly?: boolean;
      // Only for envelopeAction 'open_in_editor': false keeps the editor open
      // after a toolbar action, and the flow continues once the filler closes
      // it. Defaults to true.
      closeOnAction?: boolean;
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
    }) => {
      let resolvedEditorContainerId: string | undefined;
      if (editorContainer !== undefined) {
        const trimmed =
          typeof editorContainer === 'string' ? editorContainer.trim() : '';
        if (!trimmed) {
          return Promise.reject(
            new Error(
              'generateDocuments: editorContainer must be a non-empty container id'
            )
          );
        }
        if (draft) {
          return Promise.reject(
            new Error(
              'generateDocuments: draft cannot combine with editorContainer'
            )
          );
        }
        if (envelopeAction && envelopeAction !== 'open_in_editor') {
          return Promise.reject(
            new Error(
              "generateDocuments: editorContainer requires envelopeAction 'open_in_editor' (or omitted)"
            )
          );
        }
        if (!formState.generateEnvelopeFlow) {
          return Promise.reject(
            new Error(
              'generateDocuments: editorContainer requires a mounted <Form />.'
            )
          );
        }
        const container = resolveEditorContainer(formState.steps, trimmed);
        if (!container) {
          return Promise.reject(
            new Error(
              `generateDocuments: no container found with id '${trimmed}'`
            )
          );
        }
        if (!container.enabled) {
          return Promise.reject(
            new Error(
              `generateDocuments: container '${trimmed}' does not have Document Editor enabled`
            )
          );
        }
        resolvedEditorContainerId = container.id;
        envelopeAction = 'open_in_editor';
      }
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
        !!resolvedEditorContainerId ||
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
              ...(doc.references ? { references: [...doc.references] } : {})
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
      if (
        resolvedEditorContainerId &&
        (mergeGroups?.length ||
          documentIds.some(
            (doc) =>
              typeof doc !== 'string' &&
              doc.kind === 'template' &&
              doc.repeat_start !== undefined
          ))
      ) {
        return Promise.reject(
          new Error(
            'generateDocuments: editorContainer cannot combine with mergeGroups or repeat_start'
          )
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
      const generateEnvelopeFlow = formState.generateEnvelopeFlow;
      if (generateEnvelopeFlow && usesRichOptions) {
        return flushFields().then(() =>
          generateEnvelopeFlow({
            type: 'open_fuser_envelopes',
            documents: documentIds,
            // The flow has no separate download flag; it's an envelope action,
            // unless the call already asks to sign (see resolvedEnvelopeAction).
            envelope_action: resolvedEnvelopeAction,
            ...(resolvedEditorContainerId
              ? { editor_mode: resolvedEditorContainerId }
              : {}),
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
    openDocumentEditor: ({
      editorContainer,
      envelopes,
      envelopeIds,
      documentIds,
      toolbarActions,
      readOnly,
      closeOnAction,
      signMethod,
      signers,
      emailSubject,
      emailBlurb,
      notification,
      smsAuthentication,
      ccRecipients,
      customFields,
      merge,
      mergedFileName,
      zipName,
      saveDocumentFieldKey,
      redirect,
      hubAssociation
    }: {
      // Document Editor container key/UUID, 'overlay', or omitted (defaults to
      // 'overlay').
      editorContainer?: string;
      // Existing envelope object(s) (e.g. from feathery.generateDocuments()).
      envelopes?:
        | {
            id: string;
            file?: string | null;
            editor_file?: string | null;
            document?: string | null;
            key?: string;
            type?: string;
            signed?: boolean;
            sent?: boolean;
            sent_via?: 'feathery' | 'docusign' | null;
          }
        | {
            id: string;
            file?: string | null;
            editor_file?: string | null;
            document?: string | null;
            key?: string;
            type?: string;
            signed?: boolean;
            sent?: boolean;
            sent_via?: 'feathery' | 'docusign' | null;
          }[];
      // Existing envelope UUID(s) to hydrate and open.
      envelopeIds?: string | string[];
      // Template UUID(s) whose latest generated envelope should be opened.
      documentIds?: string | string[];
      toolbarActions?: ('sign' | 'download' | 'save' | 'draft' | 'print')[];
      readOnly?: boolean;
      closeOnAction?: boolean;
      signMethod?: 'feathery' | 'docusign';
      signers?: {
        documentId?: string;
        roleId?: string;
        repeatIndex?: number;
        signerId?: string;
        email: string;
        name?: string;
        phone?: string;
        filler?: boolean;
        excludedDocuments?: (number | string)[];
      }[];
      emailSubject?: string;
      emailBlurb?: string;
      notification?: DocusignNotification;
      smsAuthentication?: boolean;
      ccRecipients?: (
        | string
        | {
            email: string;
            name?: string;
            excludedDocuments?: number[];
          }
      )[];
      customFields?: Record<
        string,
        string | { listItems: string[]; value?: string }
      >;
      merge?: boolean;
      mergedFileName?: string;
      zipName?: string;
      saveDocumentFieldKey?: string;
      redirect?: boolean;
      hubAssociation?: HubAssociation;
    }) => {
      const openDocumentEditorFlow = formState.openDocumentEditorFlow;
      if (!openDocumentEditorFlow) {
        return Promise.reject(
          new Error('openDocumentEditor: requires a mounted <Form />.')
        );
      }

      const sourceCount = [
        envelopes !== undefined,
        envelopeIds !== undefined,
        documentIds !== undefined
      ].filter(Boolean).length;
      if (sourceCount === 0) {
        return Promise.reject(
          new Error(
            'openDocumentEditor: provide envelopes, envelopeIds, or documentIds'
          )
        );
      }
      if (sourceCount > 1) {
        return Promise.reject(
          new Error(
            'openDocumentEditor: pass only one of envelopes, envelopeIds, or documentIds'
          )
        );
      }

      const normalizedEnvelopes =
        envelopes !== undefined
          ? (Array.isArray(envelopes) ? envelopes : [envelopes]).filter(Boolean)
          : undefined;
      if (
        normalizedEnvelopes !== undefined &&
        (!normalizedEnvelopes.length ||
          normalizedEnvelopes.some(
            (env) => typeof env?.id !== 'string' || !env.id.trim()
          ))
      ) {
        return Promise.reject(
          new Error(
            'openDocumentEditor: envelopes must contain envelope objects with a non-empty id'
          )
        );
      }

      const normalizedEnvelopeIds =
        envelopeIds !== undefined
          ? (Array.isArray(envelopeIds) ? envelopeIds : [envelopeIds]).map(
              (id) => (typeof id === 'string' ? id.trim() : '')
            )
          : undefined;
      if (
        normalizedEnvelopeIds !== undefined &&
        (!normalizedEnvelopeIds.length ||
          normalizedEnvelopeIds.some((id) => !id))
      ) {
        return Promise.reject(
          new Error(
            'openDocumentEditor: envelopeIds must be non-empty envelope id strings'
          )
        );
      }

      const normalizedDocumentIds =
        documentIds !== undefined
          ? (Array.isArray(documentIds) ? documentIds : [documentIds]).map(
              (id) => (typeof id === 'string' ? id.trim() : '')
            )
          : undefined;
      if (
        normalizedDocumentIds !== undefined &&
        (!normalizedDocumentIds.length ||
          normalizedDocumentIds.some((id) => !id))
      ) {
        return Promise.reject(
          new Error(
            'openDocumentEditor: documentIds must be non-empty template document id strings'
          )
        );
      }

      let resolvedEditorMode = 'overlay';
      if (editorContainer !== undefined) {
        const trimmed =
          typeof editorContainer === 'string' ? editorContainer.trim() : '';
        if (!trimmed) {
          return Promise.reject(
            new Error(
              'openDocumentEditor: editorContainer must be a non-empty container id'
            )
          );
        }
        if (trimmed !== 'overlay') {
          const container = resolveEditorContainer(formState.steps, trimmed);
          if (!container) {
            return Promise.reject(
              new Error(
                `openDocumentEditor: no container found with id '${trimmed}'`
              )
            );
          }
          if (!container.enabled) {
            return Promise.reject(
              new Error(
                `openDocumentEditor: container '${trimmed}' does not have Document Editor enabled`
              )
            );
          }
          resolvedEditorMode = container.id;
        }
      }

      if (ccRecipients !== undefined && signMethod !== 'docusign') {
        return Promise.reject(
          new Error(
            "openDocumentEditor: ccRecipients require signMethod 'docusign'"
          )
        );
      }
      if (smsAuthentication !== undefined && signMethod !== 'docusign') {
        return Promise.reject(
          new Error(
            "openDocumentEditor: smsAuthentication requires signMethod 'docusign'"
          )
        );
      }
      if (customFields !== undefined && signMethod !== 'docusign') {
        return Promise.reject(
          new Error(
            "openDocumentEditor: customFields require signMethod 'docusign'"
          )
        );
      }
      const ccCopies = ccRecipients?.map((entry) =>
        typeof entry === 'string'
          ? entry
          : {
              email: entry.email,
              ...(entry.name ? { name: entry.name } : {}),
              ...(entry.excludedDocuments !== undefined
                ? { excluded_documents: entry.excludedDocuments }
                : {})
            }
      );

      return openDocumentEditorFlow({
        envelopes: normalizedEnvelopes,
        envelopeIds: normalizedEnvelopeIds,
        documentIds: normalizedDocumentIds,
        action: {
          type: 'open_fuser_envelopes',
          documents: normalizedDocumentIds ?? [],
          envelope_action: 'open_in_editor',
          editor_mode: resolvedEditorMode,
          sign_method: signMethod,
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
          email_subject: emailSubject,
          email_blurb: emailBlurb,
          notification,
          ...(smsAuthentication !== undefined
            ? { sms_authentication: smsAuthentication }
            : {}),
          cc_recipients: ccCopies,
          custom_fields: customFields,
          merge_docs: merge,
          merged_file_name: mergedFileName,
          envelope_zip_name: zipName,
          save_document_field_key: saveDocumentFieldKey,
          redirect,
          hub_association: hubAssociation,
          run_async: true
        }
      });
    },
    getQuikForms: (props: { dealerNames: string[] }) =>
      formState.client.getQuikForms(props),
    getQuikFormRoles: (props: { formIds: number[] }) =>
      formState.client.getQuikFormRoles(props),
    getQuikAccountForms: (props: {
      custodian: string;
      accountType: string;
      isTransition?: boolean;
    }) => formState.client.getQuikAccountForms(props),
    getConfig: (params: GetConfigParams) => formState.client.getConfig(params),
    // deprecated
    setFieldValues: (userVals: FieldValues): void => {
      console.warn(
        'setFieldValues is deprecated.  Please use the fields object and set the value directly in individual fields instead.'
      );
      return setFieldValues(userVals);
    },
    // deprecated
    getFieldValues: () => {
      console.warn(
        'getFieldValues is deprecated.  Please use the fields object instead.'
      );
      return getFieldValues();
    },
    // @deprecated
    // TODO: remove when support for setFieldOptions is dropped
    setFieldOptions: (newOptions: FieldOptions) => {
      console.warn(
        'setFieldOptions is deprecated.  Please use the fields object instead and set the options directly on individual fields.'
      );
      return formState.updateFieldOptions(newOptions);
    },
    // @deprecated
    // TODO: remove when support for getFormFields is dropped
    getFormFields: () => {
      console.warn(
        'getFormFields is deprecated.  Please use the fields object instead.'
      );
      return formatAllFormFields(formState.steps, true);
    },
    // @deprecated
    // TODO: remove when support for setFieldErrors is dropped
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
