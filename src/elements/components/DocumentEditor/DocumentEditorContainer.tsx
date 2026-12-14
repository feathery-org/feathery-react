import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { v4 as uuidv4 } from 'uuid';
import DocxEditor from '../DocxEditor';
import EditorPreview from './EditorPreview';
import DocumentTabs from './DocumentTabs';
import PptxDocumentPacket from './PptxDocumentPacket';
import { useDocumentPacket } from './useDocumentPacket';
import {
  EDITOR_PLACEHOLDER_ERROR_COLOR,
  EDITOR_PLACEHOLDER_STYLE
} from './placeholderStyle';
import SignedEnvelopeView from '../DocxEditor/SignedEnvelopeView';
import DocumentViewer, {
  DocumentViewerPayload,
  ReviewEnvelopeAction
} from '../DocumentViewer';
import FeatheryClient, { API_URL } from '../../../utils/featheryClient';
import {
  envelopeSourceUrl,
  type EditorEnvelope as Envelope
} from './documentPacket';
import {
  downloadAllFileUrls,
  featheryWindow,
  openTab
} from '../../../utils/browser';
import useRefreshOnFocus from '../../../utils/useRefreshOnFocus';
import { fieldValues, initState, setFieldValues } from '../../../utils/init';
import internalState from '../../../utils/internalState';
import { ACTION_GENERATE_ENVELOPES } from '../../../utils/elementActions';
import {
  buildDocumentReviewTrigger,
  containerToolbarOutcomes,
  editorContainerId,
  getSignUrl,
  isDocusignSignAction,
  fillerSigns,
  signButtonLabel,
  signsViaDocusign
} from '../../../utils/document';
import { rebindRevisionGroups } from '../../../utils/documentEditorPrimitives';
import {
  clearDocxEditorDirty,
  setDocxEditorDirty
} from '../DocxEditor/docxDirtyRegistry';
import { mountRobinDocument } from '../DocxEditor/robinDocument';
import {
  EditorFacts,
  onRobinHostChange,
  robinHostMounted
} from '../../../robin/document/mounts';
import type { EditorToolbarOutcome } from '../../../robin/document/envelope';
import { DocxHistoryHost, DocxSaveMeta } from '../DocxEditor/history/types';
import { fetchDocumentBytes } from '../../../utils/documentPersistence';
import { envelopeDownloadName } from './downloadFileName';

// The container carries no document. Its document is owned by the Generate
// Documents button that targets it: find the action whose editor_mode matches
// this container and use its first document. The schema key it was found under
// is the form key, which the DocuSign finalize needs — the `formId` prop is a
// form *instance* id and can't stand in for it.
function resolveTargetAction(containerId?: string): {
  action?: Record<string, any>;
  formKey?: string;
  buttonId?: string;
} {
  if (!containerId) return {};
  const schemas = (initState as any).formSchemas ?? {};
  for (const key of Object.keys(schemas)) {
    const rawSteps = schemas[key]?.steps;
    // panel/v20 caches steps as an array; some callers store a key→step map.
    const steps = Array.isArray(rawSteps)
      ? rawSteps
      : Object.values(rawSteps ?? {});
    for (const step of steps as any[]) {
      for (const button of step?.buttons ?? []) {
        for (const action of button?.properties?.actions ?? []) {
          if (
            action?.type === ACTION_GENERATE_ENVELOPES &&
            editorContainerId(action ?? {}) === containerId
          ) {
            return { action, formKey: key, buttonId: button.id };
          }
        }
      }
    }
  }
  return {};
}

// How it was sent: this session's record, else the backend's.
function sentMethod(
  envelope: Envelope,
  sentVia: Record<string, 'feathery' | 'docusign'>
): 'feathery' | 'docusign' | undefined {
  return (
    sentVia[envelope.id] ??
    (envelope.sent ? envelope.sent_via ?? 'feathery' : undefined)
  );
}

const storedFile = (url?: string | null) => url?.split('?')[0] ?? null;

/**
 * FLIP THIS TO TEST DOCUMENT BINDINGS. Ships false.
 *
 * Turns on the [[...]] binding engine for every DocxEditor in the bundle:
 * template tokens become content controls, formulas compute, and edits
 * reconcile on Enter or blur. The per-host switch is
 * window.featherySyncfusion.bindings; this is the blunt version, for when
 * rebuilding the package is easier than arranging for that global to be set
 * before the editor mounts.
 *
 * Two things follow from it being a compile-time constant:
 *   - flipping it needs a `yarn build` and a re-link into the consuming app;
 *   - it applies globally, so leave it false on anything shared.
 */
const FORCE_DOCUMENT_BINDINGS = true;

const placeholder = EDITOR_PLACEHOLDER_STYLE;

type WrapStyle = {
  width: string;
  height: string;
  minWidth: number;
  minHeight: number | string;
  overflow: string;
  position: 'relative';
  aspectRatio?: string;
};

const wrap: WrapStyle = {
  width: '100%',
  height: '100%',
  minWidth: 0,
  minHeight: 0,
  overflow: 'hidden',
  position: 'relative'
};

// The pptx editor fills its container absolutely (no intrinsic height); the
// aspect-ratio keeps a content-sized host from collapsing it to 0.
const editorWrap: WrapStyle = { ...wrap, aspectRatio: '16 / 10' };

// Under a fixed-height host the ratio also turns that height into a
// min-content width (height × 1.6) that widens every ancestor past the screen.
// Containment on the ratio box itself doesn't stop that, so a parent shell
// holds it to the width it is given.
const editorWrapShell = {
  width: '100%',
  height: '100%',
  minWidth: 0,
  minHeight: 0,
  contain: 'inline-size'
} as const;

// A container whose content is a document editor bound to a Document template.
// At runtime it loads the submission's current envelope for that document and
// renders the reusable DocxEditor (docx), the pptx packet, or the fillable PDF
// viewer (pdf); saving overwrites the envelope in place. The renderer is chosen
// by envelope type.
export default function DocumentEditorContainer({
  containerId,
  formId,
  editMode,
  previewType,
  assistantEnabled
}: {
  containerId?: string;
  formId?: string;
  editMode?: boolean;
  previewType?: 'docx' | 'pptx' | 'pdf' | 'generic';
  assistantEnabled?: boolean;
}) {
  const {
    action: targetAction,
    formKey,
    buttonId
  } = useMemo(() => resolveTargetAction(containerId), [containerId]);
  // Carries the form key because the DocuSign sign path posts form_key; the
  // other envelope calls only need initInfo().
  const client = useMemo(() => new FeatheryClient(formKey ?? ''), [formKey]);
  const beforeReplaceRef = useRef<(() => Promise<unknown>) | null>(null);
  const registerBeforeReplace = useCallback(
    (save: (() => Promise<unknown>) | null) => {
      beforeReplaceRef.current = save;
    },
    []
  );
  const beforeReplace = useCallback(
    () => beforeReplaceRef.current?.() ?? Promise.resolve(),
    []
  );
  const loadCurrentEnvelope = useCallback(
    (id: string) => client.getCurrentEnvelope(id),
    [client]
  );
  const {
    tabs,
    activeId,
    documentId,
    envelope,
    setEnvelope,
    sourceUrl,
    setSourceUrl,
    loading,
    switching,
    error,
    operationError,
    setOperationError,
    reloadKey,
    setReloadKey,
    selectTab,
    updateTabEnvelope,
    resolveEnvelopes,
    resolveTabEnvelope
  } = useDocumentPacket({
    containerId,
    documents: targetAction?.documents,
    editMode,
    load: loadCurrentEnvelope,
    beforeReplace,
    saveOnSwitch: (current, next) =>
      current?.type !== 'pptx' || next?.type !== 'pptx'
  });
  const [packetBusy, setPacketBusy] = useState(false);
  const [finalizedId, setFinalizedId] = useState<string | null>(null);
  // Envelopes this session actually sent for signature, and how. Only these
  // read as sent; a PDF reopened later carries no such record.
  const [sentVia, setSentVia] = useState<
    Record<string, 'feathery' | 'docusign'>
  >({});
  // The filler's signing page, offered again in case the browser blocked the
  // tab opened after the finalize round trip.
  const [signUrls, setSignUrls] = useState<Record<string, string>>({});
  // A reopen in flight; a second click would finalize and open a tab twice.
  // The ref blocks clicks landing before the disabled state renders.
  const [openingSigningPage, setOpeningSigningPage] = useState(false);
  const openingSigningPageRef = useRef(false);

  // Read from window each render. Do NOT useMemo([]) — on Next.js SSR
  // featheryWindow() is {} so a mount-once memo freezes serviceUrl as
  // undefined and the editor never opens the generated docx.
  // Default serviceUrl is the Feathery backend proxy (hides the self-hosted
  // Word Processor). window.featherySyncfusion may override for local smoke
  // tests; licenseKey is optional (server license lives on the Word Processor).
  const syncfusion = (featheryWindow() as any).featherySyncfusion ?? {};
  const serviceUrl = syncfusion.serviceUrl || `${API_URL}document/editor/`;
  // Read initState directly instead of initInfo() — initInfo() throws when the
  // SDK isn't initialized, but in editMode (designer preview, tests) this
  // component renders a placeholder and never needs the key.
  const { sdkKey } = initState;
  const serviceHeaders = useMemo(() => {
    if (syncfusion.headers) return syncfusion.headers;
    if (sdkKey) return [{ Authorization: `Token ${sdkKey}` }];
    return [];
  }, [sdkKey, syncfusion.headers]);

  const refreshEnvelope = useCallback(async () => {
    if (!documentId || !envelope) return;
    try {
      const value = await client.getCurrentEnvelope(documentId);
      if (value?.id !== envelope.id) return;
      setEnvelope((current) => (current?.id === value.id ? value : current));
    } catch (error) {
      console.error('Feathery: failed to refresh current envelope', error);
    }
  }, [client, documentId, envelope, setEnvelope]);

  // Re-pull the envelope when the filler returns from the hosted sign tab, so
  // its status + signed PDF update. Scoped to the awaiting-signature window.
  // Only Feathery signing flips `signed` here; nothing on our side ever
  // records a DocuSign signature, so those are not polled.
  useRefreshOnFocus(
    refreshEnvelope,
    !editMode &&
      !!documentId &&
      envelope?.type === 'pdf' &&
      !envelope.signed &&
      sentMethod(envelope, sentVia) === 'feathery'
  );
  // Reload only when the file or its signed state changes (signing overwrites
  // the same path); an unchanged plain URL gets ?v= to bypass caches.
  const pdfView = useRef<{
    key: string;
    raw: string | null;
    url: string | null;
    version: number;
  }>({ key: '', raw: null, url: null, version: 0 });
  const pdfViewKey = `${storedFile(envelope?.file)}|${!!envelope?.signed}`;
  if (pdfView.current.key !== pdfViewKey) {
    const raw = envelope?.file ?? null;
    const version = pdfView.current.version + 1;
    const reused = !!raw && raw === pdfView.current.raw && !raw.includes('?');
    pdfView.current = {
      key: pdfViewKey,
      raw,
      version,
      url: reused ? `${raw}?v=${version}` : raw
    };
  }

  // Stable source unless a different envelope loads or a regenerate is
  // signalled (reloadKey) — a plain save leaves both unchanged, so it doesn't
  // reload the document.
  const source = useMemo(
    () => (sourceUrl ? { url: sourceUrl } : undefined),
    [sourceUrl]
  );
  // The loaded editor is authoritative. If a generate action contains several
  // documents, the envelope actually displayed here wins over the action's
  // first-document loading default.
  const activeDocumentId = envelope?.document ?? documentId;
  // Signed envelopes are always read-only. Otherwise the Generate Documents
  // action that targets this container owns editability via
  // `editor_read_only` (default: editable).
  const actionReadOnly =
    typeof targetAction?.editor_read_only === 'boolean'
      ? targetAction.editor_read_only
      : false;
  const finalized = !!envelope && envelope.id === finalizedId;
  const readOnly = !!envelope?.signed || !!actionReadOnly || finalized;
  // The outcomes this container offers, read from `editor_toolbar_actions` —
  // the same key the overlay editor uses. See containerToolbarOutcomes.
  const { terminalAction, offersDraft, offersDownload, savesToField } =
    containerToolbarOutcomes(targetAction ?? {});
  const reviewChanges = !!assistantEnabled && !readOnly;

  // Opt-in, and off unless a host asks for it: window.featherySyncfusion.bindings
  // rides the same config object that already carries serviceUrl and licenseKey,
  // or FORCE_DOCUMENT_BINDINGS is flipped for local testing.
  const bindingsEnabled =
    FORCE_DOCUMENT_BINDINGS || syncfusion.bindings === true;
  // The most recent committed document-field values, read at save time.
  const bindingValuesRef = useRef<Record<string, string | null>>({});
  const pendingWritebackRef = useRef<Record<string, any>>({});

  // Writes a save's field values to the form, skipping ones it already holds.
  const writeBackFields = useCallback(
    async (values: Record<string, any>) => {
      const newValues = { ...values };
      for (const name of Object.keys(newValues)) {
        // A blank field holds '' and a blank number binding null, the same value
        if (
          (fieldValues[name] ?? '') === (newValues[name] ?? '') &&
          !(name in pendingWritebackRef.current)
        )
          delete newValues[name];
      }
      if (!Object.keys(newValues).length) return;
      Object.assign(pendingWritebackRef.current, newValues);
      setFieldValues(newValues, true, true);
      await client.submitCustom(newValues);
      for (const [name, value] of Object.entries(newValues)) {
        if (pendingWritebackRef.current[name] === value)
          delete pendingWritebackRef.current[name];
      }
    },
    [client]
  );

  const saveEnvelope = useCallback(
    async (blob: Blob, meta?: DocxSaveMeta) => {
      if (!envelope) return;
      const savedBindings = {
        ...(meta?.bindingValues ?? bindingValuesRef.current)
      };
      const updated = await client.saveEnvelopeFile(
        envelope.id,
        blob,
        `document.${envelope.type || 'docx'}`,
        meta
      );
      const savedFileUrl = updated?.file ?? envelope.file;
      if (updated?.file) {
        setEnvelope((current) =>
          current?.id === envelope.id
            ? {
                ...current,
                file: updated.file,
                editor_file: updated.editor_file ?? null
              }
            : current
        );
      }
      const newValues: Record<string, any> = {};
      if (
        savesToField &&
        targetAction?.save_document_field_key &&
        savedFileUrl
      ) {
        newValues[targetAction.save_document_field_key] = savedFileUrl;
      }
      // Document-level bindings write back to form fields of the same name, and
      // ONLY to fields the form already has - a binding in a template is not
      // permission to invent a field. Pushed here with the save rather than on
      // every reconcile: pressing Enter should not cost a network round trip.
      for (const [name, value] of Object.entries(savedBindings)) {
        if (name in fieldValues) newValues[name] = value;
      }
      await writeBackFields(newValues);
      setOperationError(null);
      return updated;
    },
    [client, envelope, targetAction, savesToField, writeBackFields]
  );

  // The version-history I/O adapter DocxEditor injects into its session hook.
  // Keeps index.tsx free of the Feathery API. Disabled in the designer preview.
  const envelopeId = envelope?.id;
  const restoreOperationRef = useRef<{
    envelopeId: string;
    versionId: string;
    sessionId: string;
  } | null>(null);
  const historyHost = useMemo<DocxHistoryHost | undefined>(() => {
    if (editMode || !envelopeId) return undefined;
    return {
      listVersions: () => client.listEnvelopeVersions(envelopeId),
      getVersion: (versionId) =>
        client.getEnvelopeVersion(envelopeId, versionId),
      closeVersion: (sessionId, payload) =>
        client.closeEnvelopeVersion(envelopeId, sessionId, payload),
      fetchVersionFile: fetchDocumentBytes,
      restoreVersion: async (versionId) => {
        let operation = restoreOperationRef.current;
        if (
          !operation ||
          operation.envelopeId !== envelopeId ||
          operation.versionId !== versionId
        ) {
          operation = { envelopeId, versionId, sessionId: uuidv4() };
          restoreOperationRef.current = operation;
        }
        const updated = await client.restoreEnvelopeVersion(
          envelopeId,
          versionId,
          operation.sessionId
        );
        // Reopen the DOCX the restore made live; the source row's final SFDT
        // can be an older checkpoint than that DOCX.
        setEnvelope((current) =>
          current?.id === envelopeId
            ? {
                ...current,
                file: updated.file,
                editor_file: updated.editor_file ?? null
              }
            : current
        );
        setSourceUrl(envelopeSourceUrl({ ...updated } as Envelope));
        setReloadKey((k) => k + 1);
        restoreOperationRef.current = null;
        return updated.version;
      },
      renameVersion: (versionId, name) =>
        client.renameEnvelopeVersion(envelopeId, versionId, name)
    };
  }, [client, envelopeId, editMode]);

  // Only the signing actions run here; 'download' is handled inside DocxEditor,
  // which saves first and then serves the envelope's public (stripped) copy.
  // The signers sent up with a finalize, the filler flagged on their own rows.
  const signerEntries = useCallback(() => {
    // The field names whoever signs inline. Nobody does on DocuSign - it
    // mails every recipient itself, from the role mappings - so routing to
    // that field would reach someone never listed as a signer.
    const signerKey = signsViaDocusign(targetAction ?? {})
      ? ''
      : targetAction?.envelope_signer_field_key;
    const fillerEmail = signerKey
      ? fieldValues[signerKey]?.toString() ?? ''
      : '';
    // Per-role signers were held back at generation for the same reason, so
    // they go up now, scoped to the document actually on screen. Without
    // any, the shared signer field covers every role instead.
    const roleSigners = (targetAction?.envelope_signers ?? [])
      .filter((entry: any) => entry.document_id === activeDocumentId)
      .map((entry: any) => {
        const email =
          (entry.email ?? fieldValues[entry.field_key])?.toString() ?? '';
        return {
          document_id: entry.document_id,
          ...(entry.role_id ? { role_id: entry.role_id } : {}),
          ...(entry.repeat_index !== undefined
            ? { repeat_index: entry.repeat_index }
            : {}),
          email,
          ...(entry.signer_id?.trim()
            ? { signer_id: entry.signer_id.trim() }
            : {}),
          ...(entry.name ? { name: entry.name } : {}),
          ...(entry.phone ? { phone: entry.phone.toString() } : {}),
          // Flagged entries are the ones this filler opens and signs
          // inline.
          filler:
            entry.filler ??
            (!!fillerEmail && email.toLowerCase() === fillerEmail.toLowerCase())
        };
      });
    return (
      roleSigners.length || !activeDocumentId
        ? roleSigners
        : // role_id left off rather than nulled - the backend rejects an
          // explicit null, and omitting it covers every role.
          [
            {
              document_id: activeDocumentId,
              email: fillerEmail,
              filler: true
            }
          ]
    ).filter((entry: any) => entry.email);
  }, [targetAction, activeDocumentId]);

  const runSigningAction = useCallback(
    async (draft: boolean) => {
      if (!envelope) return;
      let finalized: Record<string, any> | undefined;
      // Builds the signer rows generation held back (and converts a docx to
      // PDF). One-way, and throws so nothing is sent unfinalized.
      if (
        (envelope.type === 'docx' || envelope.type === 'pdf') &&
        !envelope.signed
      ) {
        const signers = signerEntries();
        finalized = await client.finalizeEnvelope(
          envelope.id,
          signers,
          targetAction?.sign_method
        );
        setFinalizedId(envelope.id);
      }
      // Finalize turned the docx into a signable PDF, but the editor stays
      // until something is actually sent: a failed send or a draft keeps the
      // editor, its error and its Sign button. Then adopt the returned PDF.
      const showSent = (via: 'feathery' | 'docusign') => {
        setSentVia((current) => ({ ...current, [envelope.id]: via }));
        setEnvelope((current) =>
          current && finalized && current.id === envelope.id
            ? {
                ...current,
                file: finalized.file ?? current.file,
                editor_file: finalized.editor_file ?? null,
                type: finalized.type ?? current.type,
                signed: finalized.signed ?? current.signed
              }
            : current
        );
      };

      // Nothing here navigates away, so the outcome is only visible if it's
      // announced.
      const announce = internalState[formId ?? '']?.showEnvelopeOutcome;
      // The overlay viewer fires these from its finalize; a container runs
      // its signing action here, so it reports the same trigger itself.
      // finalizeEnvelope returns a single `file` (envelope_data); the overlay's
      // finalize returns a `files` array. Normalize so the sign trigger carries
      // a file list either way, matching the overlay and DocuSign paths.
      const fireReviewLogic = (result?: Record<string, any> | null) => {
        const normalized =
          result && !result.files && result.file
            ? { ...result, files: [result.file] }
            : result;
        internalState[formId ?? '']?.runDocumentReviewLogic?.(
          buildDocumentReviewTrigger({
            action: targetAction ?? {},
            elementId: containerId ?? '',
            envelopes: [{ envelopeId: envelope.id }],
            envelopeAction: 'sign',
            draft,
            result: normalized
          })
        );
      };

      if (isDocusignSignAction(targetAction ?? {}, 'sign')) {
        // DocuSign has no Feathery sign page: the backend send (or draft) is
        // itself the completion signal.
        // The button that generated into this container owns the signer phones.
        const result = await client.finalizeEnvelopeReview(
          { ...targetAction, source_element_id: buttonId },
          {
            envelopes: [{ envelopeId: envelope.id }],
            envelopeAction: 'sign',
            draft
          }
        );
        if (!result) throw Error('Failed to send the document to DocuSign');
        if (result.status === 'error') throw Error(result.message);
        if (!draft) showSent('docusign');
        announce?.(
          draft ? 'Saved as Draft' : 'Sent for Signature',
          targetAction?.documents
        );
        await fireReviewLogic(result);
        return;
      }
      // Before the sign page opens: with `redirect` set it navigates away.
      await fireReviewLogic(finalized);

      // A signer id comes back only when the filler signs first. Without one
      // the envelope is someone else's to sign, so there's nothing to open.
      if (!finalized?.signer_id) {
        if (finalized?.invited) {
          showSent('feathery');
          announce?.('Sent for Signature', targetAction?.documents);
        }
        return;
      }
      showSent('feathery');
      const url = getSignUrl(finalized.signer_id, targetAction?.redirect);
      setSignUrls((current) => ({ ...current, [envelope.id]: url }));
      if (targetAction?.redirect) featheryWindow().location.href = url;
      else openTab(url);
    },
    [
      client,
      envelope,
      targetAction,
      buttonId,
      signerEntries,
      formId,
      containerId
    ]
  );

  // After a reload the session's signing link is gone. Finalizing a sent PDF
  // again converts and emails nothing; it just hands the filler's link back.
  const reopenSigningPage = useCallback(async () => {
    if (!envelope || openingSigningPageRef.current) return;
    openingSigningPageRef.current = true;
    setOpeningSigningPage(true);
    try {
      setOperationError(null);
      // The button only shows for a Feathery send, whatever the action says now.
      const finalized = await client.finalizeEnvelope(
        envelope.id,
        signerEntries(),
        'feathery'
      );
      if (!finalized?.signer_id) {
        setOperationError('This document is waiting on another signer.');
        return;
      }
      const url = getSignUrl(finalized.signer_id, targetAction?.redirect);
      setSignUrls((current) => ({ ...current, [envelope.id]: url }));
      if (targetAction?.redirect) featheryWindow().location.href = url;
      else openTab(url);
    } catch (e: any) {
      // Signed elsewhere since this loaded: show that instead of the refusal.
      const fresh = documentId
        ? await client.getCurrentEnvelope(documentId).catch(() => null)
        : null;
      if (fresh?.id === envelope.id && fresh.signed) {
        setEnvelope(fresh as Envelope);
        setSourceUrl(envelopeSourceUrl(fresh as Envelope));
        return;
      }
      setOperationError(
        `The signing page could not be opened. ${e?.message ?? ''}`.trim()
      );
    } finally {
      openingSigningPageRef.current = false;
      setOpeningSigningPage(false);
    }
  }, [client, envelope, targetAction, signerEntries, documentId]);

  // 'draft' as the terminal action means Create Draft is the only signing
  // outcome configured; offersDraft puts it in a menu beside Sign instead.
  const runTerminalAction = useCallback(
    () => runSigningAction(terminalAction === 'draft'),
    [runSigningAction, terminalAction]
  );
  const runTerminalActionDraft = useCallback(
    () => runSigningAction(true),
    [runSigningAction]
  );

  // Download and Save-to-field are review actions too. The overlay fires
  // document_review for them from its finalize; the container has no finalize
  // for these, so it reports the same trigger from its own toolbar. (Sign/Draft
  // fire it inside runSigningAction.)
  const fireReviewAction = useCallback(
    (envelopeAction: string, result?: Record<string, any> | null) => {
      if (!envelope) return;
      internalState[formId ?? '']?.runDocumentReviewLogic?.(
        buildDocumentReviewTrigger({
          action: targetAction ?? {},
          elementId: containerId ?? '',
          envelopes: [{ envelopeId: envelope.id }],
          envelopeAction,
          draft: false,
          result
        })
      );
    },
    [envelope, formId, targetAction, containerId]
  );

  // The PDF viewer's toolbar outcomes run straight after its save, before a
  // re-render could hand them the saved file URL.
  const pdfFileRef = useRef<string | null>(null);
  useEffect(() => {
    pdfFileRef.current = envelope?.file ?? null;
  }, [envelope?.file]);
  const savePdfEnvelopeFile = useCallback(
    async (_id: string, file: Blob) => {
      const updated = await saveEnvelope(file);
      if (updated?.file) pdfFileRef.current = updated.file;
      return updated;
    },
    [saveEnvelope]
  );
  // A press that slipped in as a regenerate or tab switch began would act on
  // the envelope about to be replaced.
  const switchingRef = useRef(switching);
  switchingRef.current = switching;
  // The PDF viewer's toolbar, run against this container's one envelope: the
  // same outcomes the docx toolbar offers. Its edits are already saved.
  const finalizePdfReview = useCallback(
    async ({
      envelopeAction,
      draft
    }: {
      envelopeAction: ReviewEnvelopeAction;
      draft: boolean;
    }) => {
      if (switchingRef.current)
        throw Error('The documents are being replaced. Try again.');
      const file = pdfFileRef.current;
      if (envelopeAction === 'sign') {
        await runSigningAction(draft);
      } else if (envelopeAction === 'download' && file) {
        await downloadAllFileUrls([file]);
        fireReviewAction('download', { files: [file] });
      } else if (envelopeAction === 'save' && file) {
        const fieldKey = targetAction?.save_document_field_key;
        if (!fieldKey) return;
        await writeBackFields({ [fieldKey]: file });
        fireReviewAction('save', { files: [file] });
      }
    },
    [runSigningAction, fireReviewAction, targetAction, writeBackFields]
  );
  // Create Draft needs DocuSign, as in containerToolbarOutcomes, and Print is
  // overlay-only. Once finalized the document is read-only, with only Sign
  // kept, to retry a send; another Create Draft would make a second draft.
  const pdfAction = useMemo(() => {
    const base = targetAction ?? {};
    const toolbar: string[] = base.editor_toolbar_actions ?? [];
    return {
      ...base,
      editor_toolbar_actions: toolbar.filter(
        (a) =>
          a !== 'print' &&
          (a !== 'draft' || (base.sign_method === 'docusign' && !readOnly))
      ),
      editor_read_only: readOnly
    };
  }, [targetAction, readOnly]);
  const pdfPayload = useMemo<DocumentViewerPayload | null>(
    () =>
      envelopeId && sourceUrl
        ? {
            documents: [
              { type: 'form', pdf_url: sourceUrl, envelope_id: envelopeId }
            ]
          }
        : null,
    [envelopeId, sourceUrl]
  );
  const onPdfDirtyChange = useCallback(
    (dirty: boolean) => {
      if (containerId) setDocxEditorDirty(formId, containerId, dirty);
    },
    [formId, containerId]
  );

  // DocxEditor exposes its live SyncFusion instance at this exact lifecycle point
  const registeredEditor = useRef<any>(undefined);
  // The live editor and a count of documents it has opened, as state, so Robin's document session
  // is created for each opened document (not the blank one at create) and follows a regenerate.
  const [liveEditor, setLiveEditor] = useState<any>(undefined);
  const [openedDocuments, setOpenedDocuments] = useState(0);
  const onEditorReady = useCallback(
    (editor: any) => {
      if (!containerId) return;
      registeredEditor.current = editor;
      setLiveEditor(editor);
    },
    [containerId]
  );
  // Runs after openAsync resolves — and again on every reload (openNonce), which
  // is the case that matters: the in-memory group wrappers die with the old
  // document, while the customData tags survive in the saved file. Rebinding
  // here is what lets a reloaded document regain its atomic accept groups.
  // Idempotent (already-bound revisions are skipped), so the blank-document
  // firing of this same callback is a harmless no-op.
  const onDocumentReady = useCallback(() => {
    setOpenedDocuments((n) => n + 1);
    const editor = registeredEditor.current;
    if (!editor || !reviewChanges) return;
    try {
      rebindRevisionGroups(editor);
    } catch {
      // A grouping failure must not break the opened document.
    }
  }, [reviewChanges]);
  // What Robin can tell the person about saving and the toolbar's buttons
  const robinEditorFacts = useMemo<EditorFacts>(() => {
    const toolbar: EditorToolbarOutcome[] = [];
    if (!readOnly) toolbar.push(savesToField ? 'save_to_field' : 'save');
    if (offersDownload && !savesToField) toolbar.push('download');
    if (terminalAction === 'sign') toolbar.push('sign');
    if (terminalAction === 'draft' || offersDraft)
      toolbar.push('docusign_draft');
    return { autosaves: !!historyHost && !readOnly, toolbar };
  }, [
    readOnly,
    savesToField,
    offersDownload,
    terminalAction,
    offersDraft,
    historyHost
  ]);
  // Robin's document engine: where the form's Robin root is mounted, each opened document is
  // mounted under this form instance so the form context's `liveDocument` accessor reaches it, its
  // session created at open. A regenerate or a new envelope is a new mount (a new editor id), and
  // unmount ends any turn. Without the Robin root (embeds, previews, custom domains) nothing is.
  const [robinHost, setRobinHostMounted] = useState(() =>
    formId ? robinHostMounted(formId) : false
  );
  useEffect(() => {
    if (!formId) return undefined;
    setRobinHostMounted(robinHostMounted(formId));
    return onRobinHostChange(formId, setRobinHostMounted);
  }, [formId]);
  useEffect(() => {
    if (
      !assistantEnabled ||
      !robinHost ||
      !liveEditor ||
      !openedDocuments ||
      !formId ||
      !containerId ||
      !envelopeId
    )
      return undefined;
    return mountRobinDocument({
      formKey: formId,
      slot: containerId,
      editor: liveEditor,
      envelopeId,
      facts: robinEditorFacts
    });
  }, [
    assistantEnabled,
    robinHost,
    liveEditor,
    openedDocuments,
    formId,
    containerId,
    envelopeId,
    robinEditorFacts
  ]);
  useEffect(
    () => () => {
      if (containerId) clearDocxEditorDirty(formId, containerId);
    },
    [containerId, formId]
  );

  const tabListId = `documents-${containerId ?? 'editor'}`;
  const showTabs =
    tabs.length > 1 && tabs.some((tab) => tab.envelope?.type === 'pptx');
  const box = (child: React.ReactNode, style: WrapStyle = wrap) => (
    <div css={{ ...style, display: 'flex', flexDirection: 'column' }}>
      {showTabs && (
        <DocumentTabs
          tabs={tabs}
          activeId={activeId}
          disabled={loading || switching || packetBusy}
          onSelect={selectTab}
          id={tabListId}
        />
      )}
      {operationError && (
        <div role='alert' css={{ color: '#b42318', padding: 8 }}>
          {operationError}
        </div>
      )}
      <div
        role={showTabs ? 'tabpanel' : undefined}
        id={`${tabListId}-panel`}
        aria-labelledby={
          showTabs
            ? `${tabListId}-tab-${tabs.findIndex((tab) => tab.id === activeId)}`
            : undefined
        }
        css={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          overflow: 'hidden'
        }}
      >
        {child}
      </div>
    </div>
  );
  const pptxBox = (child: React.ReactNode) => (
    <div css={editorWrapShell}>{box(child, editorWrap)}</div>
  );

  if (editMode) {
    if (!previewType || previewType === 'docx')
      return box(<DocxEditor preview hideDownload />);
    const preview = <EditorPreview type={previewType} />;
    return previewType === 'pptx' ? pptxBox(preview) : box(preview);
  }
  if (!activeDocumentId && !envelope) {
    return box(
      <div css={placeholder}>
        No document yet — generate it to start editing.
      </div>
    );
  }
  if (loading) return box(<div css={placeholder}>Loading document…</div>);
  if (error) {
    return box(
      <div css={{ ...placeholder, color: EDITOR_PLACEHOLDER_ERROR_COLOR }}>
        {error}
      </div>
    );
  }
  if (!envelope || !envelope.file) {
    return box(
      <div css={placeholder}>
        No document yet — generate it to start editing.
      </div>
    );
  }
  if (envelope.type === 'pptx') {
    return pptxBox(
      <PptxDocumentPacket
        tabs={tabs}
        activeId={activeId}
        reloadKey={reloadKey}
        client={client}
        action={targetAction}
        containerId={containerId}
        formId={formId}
        updateEnvelope={updateTabEnvelope}
        resolveTabEnvelope={resolveTabEnvelope}
        resolveEnvelopes={resolveEnvelopes}
        registerBeforeReplace={registerBeforeReplace}
        onBusy={setPacketBusy}
        onError={setOperationError}
        onReviewAction={fireReviewAction}
        robinEnabled={!!assistantEnabled && robinHost}
      />
    );
  }
  // An unsent, unsigned, unfinalized PDF opens in the fillable viewer. Its URL
  // is the loaded one, so a save doesn't reload the document.
  if (
    envelope.type === 'pdf' &&
    !envelope.signed &&
    !envelope.finalized &&
    !sentMethod(envelope, sentVia) &&
    pdfPayload
  ) {
    return box(
      <DocumentViewer
        embedded
        // A regenerate reloads it, and so does finalizing, which drops the
        // live fields; a save leaves it be.
        key={`${envelope.id}:${reloadKey}:${readOnly}`}
        payload={pdfPayload}
        action={pdfAction}
        onFinalize={finalizePdfReview}
        onSaveEnvelopeFile={readOnly ? undefined : savePdfEnvelopeFile}
        onDirtyChange={readOnly ? undefined : onPdfDirtyChange}
        onBeforeReplaceReady={registerBeforeReplace}
        locked={switching}
      />
    );
  }
  // Otherwise it was sent (this session or per the backend), signed, or
  // finalized: show it read-only with that status.
  if (envelope.type === 'pdf') {
    const via = sentMethod(envelope, sentVia);
    const awaitingFiller = !envelope.signed && via === 'feathery';
    return box(
      <>
        <SignedEnvelopeView
          pdfUrl={pdfView.current.url ?? envelope.file}
          // A presigned URL is freshest as fetched; a plain one may need the
          // version query to skip a cached copy.
          downloadUrl={
            envelope.file.includes('?')
              ? envelope.file
              : pdfView.current.url ?? envelope.file
          }
          signUrl={awaitingFiller ? signUrls[envelope.id] : undefined}
          // Only after a reload: this session's own send already knows
          // whether there's a page for the filler to open.
          openingSigningPage={openingSigningPage}
          onOpenSigningPage={
            awaitingFiller && !sentVia[envelope.id] && terminalAction === 'sign'
              ? reopenSigningPage
              : undefined
          }
          status={
            envelope.signed
              ? 'signed'
              : via === 'docusign'
              ? 'docusign'
              : via
              ? 'awaiting'
              : null
          }
        />
      </>
    );
  }
  if (envelope.type !== 'docx') {
    return box(
      <div css={placeholder}>
        {`Editing ${envelope.type} documents isn't supported yet.`}
      </div>
    );
  }

  if (!serviceUrl) {
    console.warn(
      'Feathery: document editor serviceUrl is not set — cannot convert/open the .docx'
    );
  }

  return box(
    <>
      <DocxEditor
        source={source}
        envelopeId={envelope.id}
        serviceUrl={serviceUrl}
        headers={serviceHeaders}
        licenseKey={syncfusion.licenseKey}
        readOnly={readOnly}
        reviewChanges={reviewChanges}
        openNonce={reloadKey}
        fileName={envelopeDownloadName(envelope.file)}
        terminalAction={terminalAction}
        signLabel={signButtonLabel(
          targetAction ?? {},
          fillerSigns(signerEntries())
        )}
        onTerminalAction={terminalAction ? runTerminalAction : undefined}
        onTerminalActionDraft={offersDraft ? runTerminalActionDraft : undefined}
        // Signing needs a signer to open as, which only finalizing an unsigned
        // envelope hands back - so there's nothing behind the button once signed.
        terminalActionDisabled={!envelope.file || envelope.signed}
        // Without this a failed send is swallowed: DocxEditor routes terminal
        // errors here and there is nothing else listening.
        onError={setOperationError}
        onBeforeReplaceReady={registerBeforeReplace}
        // Download shows only when the toolbar config offers it, and never in
        // the save-to-field flow: there the document's destination is a form
        // field (set on every save), not the user's machine.
        hideDownload={savesToField || !offersDownload}
        // Downloads serve the stripped public copy, never the editor bytes —
        // content controls must not leave the platform.
        downloadUrl={envelope.file}
        bindings={{
          enabled: bindingsEnabled,
          onFieldValues: (values) => {
            bindingValuesRef.current = values;
          }
        }}
        onSave={saveEnvelope}
        history={historyHost}
        // A completed Save is the container's Save-to-field review action; a
        // completed Download is the download action. Only fire when the toolbar
        // config actually offers that outcome.
        onSaved={
          savesToField
            ? (result) =>
                fireReviewAction(
                  'save',
                  result?.file ? { files: [result.file] } : null
                )
            : undefined
        }
        onDownloaded={
          offersDownload
            ? () =>
                fireReviewAction(
                  'download',
                  envelope.file ? { files: [envelope.file] } : null
                )
            : undefined
        }
        // readOnly editors never dirty, so skip registering them entirely
        onChange={
          !readOnly && containerId
            ? (dirty: boolean) => setDocxEditorDirty(formId, containerId, dirty)
            : undefined
        }
        onEditorReady={onEditorReady}
        onReady={onDocumentReady}
        // Server-side docx→pdf conversion (doc-conversion Lambda); does not
        // persist anything — the envelope stays an editable docx.
        onExportPdf={() => client.downloadEnvelopePdf(envelope.id)}
      />
    </>
  );
}
