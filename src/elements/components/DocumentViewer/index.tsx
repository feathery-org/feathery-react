import type { ReviewSignerExclusion } from '../../../utils/featheryClient/integrationClient';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { createPortal } from 'react-dom';
import DocumentCanvas from './DocumentCanvas';
import {
  focusNextSignerTag,
  SignerLegend,
  SigningRecipient
} from './SigningTags';
import Toolbar, { ToolbarAction } from './Toolbar';
import { useActivePage, pageKey } from './useActivePage';
import { useIsNarrowViewport } from './useIsNarrowViewport';
import ViewerSidebar from './sidebar';
import AlertBanner from './AlertBanner';
import {
  featheryDoc,
  featheryWindow,
  runningInClient
} from '../../../utils/browser';
import {
  stepPageKey,
  trapTabKey,
  isEditableTarget,
  isTextEntryTarget
} from './keyboard';
import {
  allowsReviewAttachments,
  signsViaDocusign
} from '../../../utils/document';
import { isDocumentPersistenceError } from '../../../utils/documentPersistence';
import { isFetchNetworkError } from '../../../utils/error';
import {
  ViewerDocument,
  documentPageCount,
  documentUrl,
  moveItem
} from './documents';

export type { ViewerDocument } from './documents';

export type ReviewEnvelopeAction = 'sign' | 'fill' | 'download' | 'save';
export type EditorToolbarAction = ReviewEnvelopeAction | 'draft' | 'print';

// Toolbar buttons render in this order, so the rightmost (primary) action is
// the most conclusive one the filler configured. Print is least conclusive: it
// only hands the filler paper copies.
const TOOLBAR_ACTION_ORDER: EditorToolbarAction[] = [
  'print',
  'download',
  'save',
  'draft',
  'sign'
];
const TOOLBAR_ACTION_LABELS: Record<EditorToolbarAction, string> = {
  sign: 'Sign',
  fill: 'Continue',
  download: 'Download',
  save: 'Save',
  draft: 'Create Draft',
  print: 'Print'
};

// Actions that close the editor when pressed. Everything else runs its outcome
// and leaves the filler in the editor, so a configured signing action is still
// reachable afterwards — pressing Download shouldn't strand it.
//
// `sign` and `draft` both hand the documents off to DocuSign, so nothing is left
// to do here and either one closes even when both are offered. `fill` is the
// lone "Continue" shown for an unconfigured toolbar — by definition the only way
// forward.
const CLOSING_TOOLBAR_ACTIONS: EditorToolbarAction[] = [
  'sign',
  'draft',
  'fill'
];

/** Whether pressing `action` should close the editor, given what the toolbar
 * offers. Anything not inherently conclusive closes only when it is the
 * highest-priority action available — so Print and Download close only when
 * they stand alone, and Save only when no signing action is offered. */
export const closesEditor = (
  action: EditorToolbarAction,
  available: EditorToolbarAction[]
) => {
  if (CLOSING_TOOLBAR_ACTIONS.includes(action)) return true;
  const offered = TOOLBAR_ACTION_ORDER.filter((a) => available.includes(a));
  return action === offered[offered.length - 1];
};
// A draft button finalizes as a sign with draft=true — DocuSign is the only
// backend with a draft state, so there is no separate envelope action for it.
// Print finalizes as a download with print=true: the same files, sent to the
// browser's print dialog instead of saved.
const TOOLBAR_ACTION_ENVELOPE_ACTION: Record<
  EditorToolbarAction,
  ReviewEnvelopeAction
> = {
  sign: 'sign',
  fill: 'fill',
  download: 'download',
  save: 'save',
  draft: 'sign',
  print: 'download'
};

// Mirrors the backend's caps, so an oversized file fails before it uploads.
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;
const PARALLEL_UPLOADS = 3;

// The viewer covers the page, so a file dropped anywhere outside the documents
// list lands here instead of making the browser open it in place of the form.
const keepFileDropInViewer = (e: React.DragEvent) => {
  // Text dropped on a PDF text field still lands there.
  const files = e.dataTransfer?.types?.includes('Files');
  if (files || !isTextEntryTarget(e.target)) e.preventDefault();
};

const MAX_PAGE_WIDTH = 900;
const CONTAINER_PADDING = 48;
const VIEWER_TITLE = 'Review Your Forms';

// With `editor_close_on_action: false` a closing action leaves the screen open,
// so the viewer tracks whether a later close completes the flow, whether the
// envelopes were sent, and whether the DocuSign draft predates the latest edit.
export interface ReviewSession {
  pendingCompletion: boolean;
  sent: boolean;
  // Counts the filler's own widget edits, not pdf.js storage writes: pdf.js
  // also writes storage while rendering (unchecking a checked radio's
  // siblings), which would read as an edit nobody made.
  editRevision: number;
  draftedRevision: number | null;
  // A Draft or Sign was pressed, so a DocuSign draft may exist even though no
  // response confirmed it (a lost response, or a failure after finalize).
  draftAttempted: boolean;
}

const INITIAL_REVIEW_SESSION: ReviewSession = {
  pendingCompletion: false,
  sent: false,
  editRevision: 0,
  draftedRevision: null,
  draftAttempted: false
};

export interface FinalizeResult {
  status?: string;
  message?: string;
  // What DocuSign reported for the envelope. `status` cannot carry it: the
  // async poll overwrites it with "complete". Absent from older backends.
  // "created" is a draft; anything else means DocuSign no longer holds one.
  docusign_status?: string;
  // The backend refused before anything went out, so no draft exists.
  rejected?: boolean;
}

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong';

const removeErrorMessage = (e: unknown) => {
  const offline =
    isFetchNetworkError(e) ||
    (isDocumentPersistenceError(e) && e.kind === 'timeout');
  if (offline)
    return "Couldn't remove the attachment. Check your connection and try again.";
  return `Couldn't remove the attachment: ${errorMessage(e)}`;
};

type FinalizeOutcome = 'stay' | 'complete' | 'defer';

interface UploadBatch {
  cancel: () => void;
}

/** What a successful press of `action` does: leave the filler here, complete
 * the flow now, or record a completion that the next close carries out. */
export const finalizeOutcome = (
  action: EditorToolbarAction,
  available: EditorToolbarAction[],
  keepOpen: boolean
): FinalizeOutcome => {
  if (!closesEditor(action, available)) return 'stay';
  // Continue is the only way forward, so it never stays open.
  return keepOpen && action !== 'fill' ? 'defer' : 'complete';
};

const isDocusignPress = (action: EditorToolbarAction) =>
  action === 'draft' || action === 'sign';

export const recordAttempt = (
  session: ReviewSession,
  action: EditorToolbarAction
): ReviewSession =>
  isDocusignPress(action) ? { ...session, draftAttempted: true } : session;

export const deferCompletion = (
  session: ReviewSession,
  action: EditorToolbarAction,
  docusignStatus?: FinalizeResult['docusign_status']
): ReviewSession => {
  // DocuSign's own status wins over the button pressed: a Joint Agreements
  // hold keeps a Sign as a draft, and a Draft retried after a Sign whose
  // response was lost finds the envelope already sent. Older backends send
  // no status, so the press decides.
  const drafted = docusignStatus
    ? docusignStatus === 'created'
    : action === 'draft';
  const sent = docusignStatus
    ? docusignStatus !== 'created'
    : action === 'sign';
  return {
    ...session,
    pendingCompletion: true,
    sent: session.sent || sent,
    draftedRevision: drafted ? session.editRevision : session.draftedRevision
  };
};

const draftIsCurrent = (session: ReviewSession) =>
  session.draftedRevision === session.editRevision;

export const needsDraftRefresh = (
  session: ReviewSession,
  action: EditorToolbarAction
) =>
  isDocusignPress(action) && session.draftAttempted && !draftIsCurrent(session);

export const isToolbarActionDisabled = (
  session: ReviewSession,
  action: EditorToolbarAction
) => {
  if (action === 'draft') return session.sent || draftIsCurrent(session);
  return action === 'sign' && session.sent;
};

export interface DocumentViewerPayload {
  documents: ViewerDocument[];
  signer_exclusions?: ReviewSignerExclusion[];
  // The packet's DocuSign recipients, named by position in `signing_tags`.
  signers?: SigningRecipient[];
  expires_at: string;
}

interface DocumentViewerProps {
  payload: DocumentViewerPayload;
  // The Generate Documents action: `editor_toolbar_actions` configures the
  // toolbar, `editor_read_only` locks the PDFs' form fields.
  action: Record<string, any>;
  setShow: (show: boolean) => void;
  // May return the flow it continues, so a kept-open close can recover when
  // that flow fails.
  onComplete: () => void | Promise<unknown>;
  // The toolbar exposes a single Continue action (label varies by
  // `envelope_action`) that calls this to finalize the reviewed envelopes.
  onFinalize?: (params: {
    envelopes: { envelopeId: string; signerId?: string }[];
    envelopeAction: ReviewEnvelopeAction;
    // DocuSign sign only: save the envelope as a draft instead of sending it.
    draft: boolean;
    // Download only: print the finalized files instead of saving them.
    print: boolean;
    // Files print leaves out: attachments the viewer shows as file cards.
    unprintableFiles: string[];
    // Replace the documents on the DocuSign draft this session already
    // created, because the filler edited them since.
    refreshDraft: boolean;
    signerExclusions?: ReviewSignerExclusion[];
    // Whether this press is the one a completion would report, now or on a
    // later close, so the caller can tell its outcome from a Download's.
    completes: boolean;
  }) => Promise<FinalizeResult | void>;
  // Upload a file the filler attaches (`editor_allow_attachments`), resolving
  // to its viewer entry. Absent = attaching is off whatever the action says.
  onUploadAttachment?: (file: File) => Promise<ViewerDocument>;
  // Remove an attachment's envelope, so a later review doesn't bring it back.
  onRemoveAttachment?: (envelopeId: string) => Promise<void>;
  // Persist a PDF the filler edited in the viewer back to its envelope.
  // Called before finalize for every document with unsaved field edits, so
  // whatever outcome finalize runs (download, sign, ...) acts on the edited
  // file. Absent = fields still render but edits are never persisted.
  onSaveEnvelopeFile?: (envelopeId: string, file: Blob) => Promise<any>;
}

export default function DocumentViewer({
  payload,
  action,
  setShow,
  onComplete,
  onFinalize,
  onUploadAttachment,
  onRemoveAttachment,
  onSaveEnvelopeFile
}: DocumentViewerProps) {
  const loadedDocs = useRef<Record<string, any>>({});
  const pageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Dedicated body-level node so the viewer renders in its own subtree and the
  // rest of the page can be made `inert` while it is open (see the portal
  // effect below).
  const portalElRef = useRef<HTMLElement | null>(null);
  if (portalElRef.current === null && runningInClient()) {
    portalElRef.current = featheryDoc().createElement('div');
  }
  // Key of the toolbar action currently running (spinner + disable-all), or
  // null when idle. Keys: 'primary', each toolbar action, and 'closing'.
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [session, setSession] = useState(INITIAL_REVIEW_SESSION);
  const keepOpen = action.editor_close_on_action === false;
  // A close after a deferred completion finishes the flow; otherwise it
  // cancels the review, as it always has.
  const close = () => {
    if (!session.pendingCompletion) return setShow(false);
    // The opener keeps the viewer mounted while the flow runs on, and a
    // second close or press in that window would complete twice.
    setBusyKey('closing');
    // Left frozen, a flow that failed after the close would strand the filler.
    Promise.resolve(onComplete()).catch((e) => {
      setError(errorMessage(e));
      setBusyKey(null);
    });
  };
  // Read by the once-bound Escape handler, which must call the latest close.
  const closeRef = useRef(close);
  closeRef.current = close;
  // Freeze the PDF widgets while an action runs. pdf.js only fires
  // onSetModified when the modified flag flips false→true, and during a save
  // it is already true — so an edit made mid-save never re-marks the doc
  // dirty, then saveDocument()'s finally resets the flag and the doc looks
  // clean. The edit would stay on screen but never be persisted.
  // Also frozen once the envelopes are sent: edits could no longer reach them.
  // Not via readOnly, which would repaint the canvas under the live widgets.
  const isInputLocked = busyKey !== null || session.sent;
  // A read-only editor shows the documents without the live form layer:
  // nothing is editable, so nothing dirties and nothing is saved back.
  const readOnly = !!action.editor_read_only;
  // The filler may add attachments and reorder the packet; finalize acts on
  // `documents` in the order shown.
  const canEditPacket =
    allowsReviewAttachments(action) &&
    !!onUploadAttachment &&
    !!onRemoveAttachment;
  // Fixed once sent, or once DocuSign may hold a draft: a draft refresh must
  // name exactly the documents already in that draft.
  const isPacketLocked =
    session.sent || (session.draftAttempted && signsViaDocusign(action));
  const [documents, setDocuments] = useState(payload.documents);
  // Read by the once-bound Escape handler, which must see the live value.
  const busyKeyRef = useRef(busyKey);
  busyKeyRef.current = busyKey;
  const [error, setError] = useState('');
  // Read out to screen readers: upload results land outside the focused control.
  const [announcement, setAnnouncement] = useState('');
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const [pageWidth, setPageWidth] = useState(MAX_PAGE_WIDTH);

  const isExpired = useMemo(
    () => new Date(payload.expires_at).getTime() < Date.now(),
    [payload.expires_at]
  );
  const [expiredBanner, setExpiredBanner] = useState(isExpired);

  const pageEntries = useMemo(
    () =>
      documents.flatMap((doc) =>
        Array.from({ length: documentPageCount(doc, pageCounts) }, (_, i) => ({
          pdfUrl: documentUrl(doc),
          pageIndex: i,
          key: pageKey(documentUrl(doc), i)
        }))
      ),
    [documents, pageCounts]
  );
  const pageOrder = useMemo(() => pageEntries.map((p) => p.key), [pageEntries]);
  const { activeKey, observePage } = useActivePage(
    scrollContainerRef,
    pageOrder
  );
  const isNarrow = useIsNarrowViewport();
  const pageEntriesRef = useRef(pageEntries);
  pageEntriesRef.current = pageEntries;
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width) {
        setPageWidth(Math.min(MAX_PAGE_WIDTH, width - CONTAINER_PADDING));
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Mount the portal node on the document body and make every sibling `inert`
  // so assistive tech (and Tab) can't reach the form behind this modal. The
  // Tab trap alone doesn't constrain a screen reader's virtual cursor.
  useEffect(() => {
    const node = portalElRef.current;
    if (!node) return undefined;
    const body = featheryDoc().body;
    body.appendChild(node);
    const siblings = Array.from(body.children).filter(
      (c) => c !== node
    ) as HTMLElement[];
    const hadInert = siblings.map((el) => el.hasAttribute('inert'));
    siblings.forEach((el) => el.setAttribute('inert', ''));
    return () => {
      siblings.forEach((el, i) => {
        if (!hadInert[i]) el.removeAttribute('inert');
      });
      if (node.parentNode) node.parentNode.removeChild(node);
    };
  }, []);

  useEffect(() => {
    // Restore focus to whatever was focused before the viewer opened when it
    // closes, so keyboard/SR users don't get dropped onto <body>.
    const previouslyFocused = featheryDoc().activeElement as HTMLElement | null;
    containerRef.current?.focus();
    const doc = featheryDoc();
    const onKeyDown = (e: KeyboardEvent) => {
      const container = containerRef.current;
      if (!container) return;
      if (e.key === 'Escape') {
        if (isEditableTarget(e.target)) {
          // First Esc leaves the field; the next Esc closes the viewer.
          (e.target as HTMLElement).blur();
          return;
        }
        // Closing mid-action would hide the viewer while the action's side
        // effect (save/sign/send) still completes in the background —
        // invisibly, and after the surrounding flow was told the review was
        // cancelled. It would also unmount the canvas, racing
        // pdfProxy.destroy() against a saveDocument() still in flight. The
        // toolbar's Back button applies the same gate.
        if (busyKeyRef.current !== null) return;
        closeRef.current();
      } else if (e.key === 'PageDown' || e.key === 'PageUp') {
        // Let focused inputs/textareas handle paging keys natively.
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        const entries = pageEntriesRef.current;
        const nextKey = stepPageKey(
          entries.map((p) => p.key),
          activeKeyRef.current,
          e.key === 'PageDown' ? 1 : -1
        );
        const target = entries.find((p) => p.key === nextKey);
        if (target) onNavigate(target.pdfUrl, target.pageIndex);
      } else if (e.key === 'Tab') {
        trapTabKey(container, e);
      }
    };
    doc.addEventListener('keydown', onKeyDown);
    return () => {
      doc.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.();
    };
    // onNavigate is stable; close is read via ref, so the listener binds
    // once and always calls the latest close.
  }, []);

  // Every reviewed document and attachment, in the order shown; edited field
  // values are saved separately (saveEditedDocuments) before finalize runs.
  const reviewedEnvelopes = useMemo(
    () =>
      documents
        // A locked attachment went out with another envelope; it isn't resent.
        .filter((doc) => doc.envelope_id && !doc.locked)
        // The signer id comes back only for a document the filler signs
        // themselves. Finalize needs it to open that one inline instead of
        // emailing them an invite to it.
        .map((doc) => ({
          envelopeId: doc.envelope_id as string,
          signerId: doc.signer_id ?? undefined
        })),
    [documents]
  );

  // Documents with field edits not yet saved to their envelope. Tracked via
  // pdf.js's annotationStorage modified flag: set on the first widget change,
  // cleared by saveDocument()/resetModified() — so a doc saved once and then
  // edited again goes dirty again.
  const dirtyDocs = useRef<Set<string>>(new Set());

  const signingTags = useMemo(
    () => documents.flatMap((doc) => doc.signing_tags ?? []),
    [documents]
  );

  // Where each recipient's last jump landed, so the next press moves on.
  const signerJumps = useRef<Record<number, HTMLElement | null>>({});
  const onSignerJump = useCallback((signer: number) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const reduceMotion = featheryWindow().matchMedia?.(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    signerJumps.current[signer] = focusNextSignerTag(
      container,
      signer,
      signerJumps.current[signer] ?? null,
      !reduceMotion
    );
  }, []);

  const onDocLoad = useCallback((pdfUrl: string, pdfProxy: any) => {
    loadedDocs.current[pdfUrl] = pdfProxy;
    const storage = pdfProxy.annotationStorage;
    if (storage) {
      storage.onSetModified = () => dirtyDocs.current.add(pdfUrl);
      storage.onResetModified = () => dirtyDocs.current.delete(pdfUrl);
    }
    setPageCounts((prev) => ({ ...prev, [pdfUrl]: pdfProxy.numPages }));
  }, []);

  // Write each dirty document's edited field values into its PDF
  // (pdf.js saveDocument serializes annotationStorage into the AcroForm) and
  // persist it to the envelope, so every finalize outcome — download, sign,
  // save — acts on what the filler sees. saveDocument resets the storage's
  // modified flag, which clears the doc from dirtyDocs via onResetModified.
  const saveEditedDocuments = async () => {
    if (!onSaveEnvelopeFile || readOnly) return;
    for (const doc of documents) {
      if (
        !doc.envelope_id ||
        !doc.pdf_url ||
        !dirtyDocs.current.has(doc.pdf_url)
      )
        continue;
      const pdfProxy = loadedDocs.current[doc.pdf_url];
      if (!pdfProxy) continue;
      try {
        const bytes = await pdfProxy.saveDocument();
        await onSaveEnvelopeFile(
          doc.envelope_id,
          new Blob([bytes], { type: 'application/pdf' })
        );
      } catch (e) {
        // pdf.js resets the modified flag in saveDocument()'s finally — even
        // when the save itself rejects — so by now onResetModified has already
        // dropped the doc from dirtyDocs. Put it back, whichever step failed,
        // so retrying the toolbar action re-saves it instead of skipping it
        // and finalizing the unedited file.
        dirtyDocs.current.add(doc.pdf_url);
        throw e;
      }
    }
  };

  const onUserEdit = useCallback(
    () => setSession((s) => ({ ...s, editRevision: s.editRevision + 1 })),
    []
  );

  const registerPageRef = useCallback(
    (pdfUrl: string, pageIndex: number, el: HTMLDivElement | null) => {
      pageRefs.current[pageKey(pdfUrl, pageIndex)] = el;
      observePage(pageKey(pdfUrl, pageIndex), el);
    },
    [observePage]
  );

  const onNavigate = useCallback((pdfUrl: string, pageIndex: number) => {
    const el = pageRefs.current[pageKey(pdfUrl, pageIndex)];
    if (!el) return;
    const reduceMotion = featheryWindow().matchMedia?.(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
  }, []);

  // Set while a batch uploads; Cancel releases the viewer without waiting.
  const [uploadBatch, setUploadBatch] = useState<UploadBatch | null>(null);
  const uploadBatchRef = useRef(uploadBatch);
  uploadBatchRef.current = uploadBatch;
  useEffect(() => () => uploadBatchRef.current?.cancel(), []);

  // Uploads hold the toolbar (via busyKey) so finalize can't run without them.
  const addAttachments = async (files: File[]) => {
    if (!onUploadAttachment || !files.length) return;
    if (busyKeyRef.current !== null || isPacketLocked) {
      setError(
        isPacketLocked
          ? session.sent
            ? "These documents were already sent, so attachments can't be added."
            : "These documents are held in a DocuSign draft, so attachments can't be added."
          : 'Wait for the current action to finish, then add the files again.'
      );
      return;
    }
    // Each file stands alone: one failing doesn't drop the rest.
    const fitting = files.filter((f) => f.size <= MAX_ATTACHMENT_BYTES);
    const failures = files
      .filter((f) => f.size > MAX_ATTACHMENT_BYTES)
      .map((f) => `${f.name}: Attachments can be at most 20MB.`);
    const attached = documents.filter((d) => d.type === 'attachment').length;
    const room = Math.max(0, MAX_ATTACHMENTS - attached);
    fitting
      .slice(room)
      .forEach((f) =>
        failures.push(
          `${f.name}: A packet can have at most ${MAX_ATTACHMENTS} attachments.`
        )
      );
    const queue = fitting.slice(0, room);
    const results: (ViewerDocument | null)[] = queue.map(() => null);
    let next = 0;
    const state = { cancelled: false };
    const finish = (message: string) => {
      // Appended in the order picked, whichever finished first.
      const added = results.filter((doc): doc is ViewerDocument => !!doc);
      if (added.length) setDocuments((prev) => [...prev, ...added]);
      setError(message);
      setAnnouncement(
        added.length
          ? `${added.length} attachment${added.length === 1 ? '' : 's'} added.`
          : ''
      );
      setUploadBatch(null);
      setBusyKey(null);
    };
    const batch: UploadBatch = {
      cancel: () => {
        if (state.cancelled) return;
        state.cancelled = true;
        const skipped = queue.filter((_, i) => !results[i]).map((f) => f.name);
        finish(
          skipped.length
            ? `Upload cancelled. Not attached: ${skipped.join(', ')}`
            : ''
        );
      }
    };
    setUploadBatch(batch);
    setBusyKey('attachment');
    setError('');
    if (queue.length)
      setAnnouncement(
        `Uploading ${queue.length} file${queue.length === 1 ? '' : 's'}.`
      );
    const worker = async () => {
      while (next < queue.length && !state.cancelled) {
        const index = next++;
        const file = queue[index];
        try {
          const doc = await onUploadAttachment(file);
          // Landed after Cancel: take it back off the server too.
          if (state.cancelled) discardAttachment(doc);
          else results[index] = doc;
        } catch (e) {
          if (!state.cancelled)
            failures.push(`${file.name}: ${errorMessage(e)}`);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL_UPLOADS, queue.length) }, worker)
    );
    if (!state.cancelled)
      finish(failures.length ? `Couldn't attach ${failures.join('; ')}` : '');
  };

  // Best effort: one left behind only comes back on a reopen within a day.
  const discardAttachment = (doc: ViewerDocument) => {
    if (!doc.envelope_id || !onRemoveAttachment) return;
    onRemoveAttachment(doc.envelope_id).catch((e) =>
      console.warn('Could not remove a cancelled attachment', e)
    );
  };

  // A move changes the packet, so a DocuSign draft built before it is stale.
  const moveDocument = (from: number, to: number) => {
    setDocuments((prev) => moveItem(prev, from, to));
    onUserEdit();
  };

  // Held on the toolbar (via busyKey) like an upload, so finalize can't run
  // with an attachment the backend is dropping.
  const removeAttachment = async (index: number) => {
    const removed = documents[index];
    if (!removed?.envelope_id || !onRemoveAttachment) return false;
    setBusyKey('attachment');
    setError('');
    try {
      await onRemoveAttachment(removed.envelope_id);
      setDocuments((prev) => prev.filter((doc) => doc !== removed));
      return true;
    } catch (e) {
      // It went out with a send, so it stays; the rest of the packet doesn't.
      if (isDocumentPersistenceError(e) && e.code === 'attachment_sent')
        setDocuments((prev) =>
          prev.map((doc) => (doc === removed ? { ...doc, locked: true } : doc))
        );
      setError(removeErrorMessage(e));
      return false;
    } finally {
      setBusyKey(null);
    }
  };

  // The toolbar is configured on the action: `editor_toolbar_actions` lists
  // which outcomes the filler may choose. Each button finalizes with its own
  // envelope action, so one editor session can offer e.g. Sign and Download.
  // An unconfigured editor still gets a way forward: Continue finalizes with
  // `fill`, which just returns the generated files and resumes the flow.
  const configuredToolbarActions: EditorToolbarAction[] = (
    action.editor_toolbar_actions ?? []
  ).filter((a: string) =>
    TOOLBAR_ACTION_ORDER.includes(a as EditorToolbarAction)
  );
  const orderedToolbarActions = TOOLBAR_ACTION_ORDER.filter((a) =>
    configuredToolbarActions.includes(a)
  );

  const finalizeWith = async (
    toolbarAction: EditorToolbarAction,
    busyActionKey: string
  ) => {
    const outcome = finalizeOutcome(
      toolbarAction,
      orderedToolbarActions,
      keepOpen
    );
    const refreshDraft = needsDraftRefresh(session, toolbarAction);
    const wasAttempted = session.draftAttempted;
    setBusyKey(busyActionKey);
    setError('');
    try {
      // Persist any edited field values first, so the outcome acts on them.
      // Once sent, the widgets are locked, so a dirty doc can only be pdf.js's
      // own render-time write, and re-saving would rewrite a sent envelope.
      if (!session.sent) await saveEditedDocuments();
      // No required-field gate here: filling fields in the editor is
      // optional — the generated documents were already completable without
      // it, so blocking on empty required fields would leave the user with no
      // way forward. Required values belong to the form step that feeds
      // generation.
      // Recorded only once finalize is sent: a failed save created no draft.
      if (keepOpen) setSession((s) => recordAttempt(s, toolbarAction));
      const result = await onFinalize?.({
        envelopes: reviewedEnvelopes,
        envelopeAction: TOOLBAR_ACTION_ENVELOPE_ACTION[toolbarAction],
        draft: toolbarAction === 'draft',
        print: toolbarAction === 'print',
        unprintableFiles: documents.flatMap((doc) =>
          !doc.pdf_url && doc.file_url ? [doc.file_url] : []
        ),
        refreshDraft,
        ...(payload.signer_exclusions !== undefined
          ? { signerExclusions: payload.signer_exclusions }
          : {}),
        completes: outcome !== 'stay'
      });
      if (result?.status === 'error') {
        // The backend refused before reaching DocuSign, so no draft exists.
        if (result.rejected)
          setSession((s) => ({ ...s, draftAttempted: wasAttempted }));
        if (/expired/i.test(result.message ?? '')) setExpiredBanner(true);
        else setError(result.message ?? 'Something went wrong');
      } else if (outcome === 'complete') onComplete();
      else if (outcome === 'defer')
        setSession((s) =>
          deferCompletion(s, toolbarAction, result?.docusign_status)
        );
      // 'stay': the outcome has run (file downloaded, field saved) and the
      // filler stays here to reach the conclusive action.
    } catch (e) {
      const message = errorMessage(e);
      if (/expired/i.test(message)) setExpiredBanner(true);
      else setError(message);
    } finally {
      setBusyKey(null);
    }
  };

  // Rendered left→right, so the last entry is the primary (rightmost) button.
  const toolbarActions: ToolbarAction[] = orderedToolbarActions.length
    ? orderedToolbarActions.map((toolbarAction, i) => ({
        key: toolbarAction,
        label: TOOLBAR_ACTION_LABELS[toolbarAction],
        variant:
          i === orderedToolbarActions.length - 1 ? 'primary' : 'secondary',
        disabled: isToolbarActionDisabled(session, toolbarAction),
        onClick: () => finalizeWith(toolbarAction, toolbarAction)
      }))
    : [
        {
          key: 'primary',
          label: 'Continue',
          variant: 'primary',
          onClick: () => finalizeWith('fill', 'primary')
        }
      ];

  if (!portalElRef.current) return null;
  return createPortal(
    <div
      ref={containerRef}
      role='dialog'
      aria-modal='true'
      aria-label={VIEWER_TITLE}
      tabIndex={-1}
      onDragOver={keepFileDropInViewer}
      onDrop={(e) => {
        keepFileDropInViewer(e);
        // Files dropped on the pages attach too, as they would on the list.
        if (canEditPacket && e.dataTransfer?.files?.length)
          addAttachments(Array.from(e.dataTransfer.files));
      }}
      css={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: '#f4f5f8',
        outline: 'none'
      }}
    >
      <Toolbar
        title={VIEWER_TITLE}
        onBack={close}
        actions={toolbarActions}
        busyKey={busyKey}
      />
      {expiredBanner && (
        <AlertBanner message='This session has expired. Please close and reopen the viewer.' />
      )}
      {error && <AlertBanner message={error} onDismiss={() => setError('')} />}
      <div aria-live='polite' css={visuallyHiddenCss}>
        {announcement}
      </div>
      <div css={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <ViewerSidebar
          documents={documents}
          pageCounts={pageCounts}
          pdfProxies={loadedDocs.current}
          activeKey={activeKey}
          onNavigate={onNavigate}
          isNarrow={isNarrow}
          packetEditor={
            canEditPacket
              ? {
                  disabled: busyKey !== null || isPacketLocked,
                  onAddFiles: addAttachments,
                  onCancelUpload: uploadBatch
                    ? () => uploadBatch.cancel()
                    : undefined,
                  onMove: moveDocument,
                  onRemove: removeAttachment
                }
              : undefined
          }
        />
        <div
          css={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column'
          }}
        >
          <SignerLegend
            signers={payload.signers ?? []}
            tags={signingTags}
            onJump={onSignerJump}
          />
          <div
            ref={scrollContainerRef}
            css={{ flex: 1, overflow: 'auto', padding: 24 }}
          >
            <DocumentCanvas
              documents={documents}
              signers={payload.signers}
              pageWidth={pageWidth}
              onDocLoad={onDocLoad}
              onUserEdit={onUserEdit}
              registerPageRef={registerPageRef}
              inputLocked={isInputLocked}
              readOnly={readOnly}
            />
          </div>
        </div>
      </div>
    </div>,
    portalElRef.current
  );
}

const visuallyHiddenCss = {
  position: 'absolute' as const,
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap' as const
};
