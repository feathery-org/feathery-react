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
  SigningRecipient,
  SigningTag
} from './SigningTags';
import Toolbar, { ToolbarAction } from './Toolbar';
import { useActivePage, pageKey } from './useActivePage';
import {
  COLLAPSE_BREAKPOINT,
  useIsNarrowViewport
} from './useIsNarrowViewport';
import useElementSize from '../../../hooks/useElementSize';
import ViewerSidebar from './sidebar';
import AlertBanner from './AlertBanner';
import {
  featheryDoc,
  featheryWindow,
  runningInClient
} from '../../../utils/browser';
import { stepPageKey, trapTabKey, isEditableTarget } from './keyboard';
import { signButtonLabel } from '../../../utils/document';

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

const MAX_PAGE_WIDTH = 900;
const CONTAINER_PADDING = 48;
const VIEWER_TITLE = 'Review Your Forms';

/** One entry of the review payload's `documents` array, exactly as the
 * backend's build_envelope_viewer_payload emits it. */
export interface ViewerDocument {
  type: 'form';
  pdf_url: string;
  // The id finalize acts on.
  envelope_id?: string;
  // The filler's own signing token, present only when they sign this one.
  signer_id?: string | null;
  name?: string;
  // Where DocuSign's recipients sign this document, when the toolbar signs
  // through DocuSign.
  signing_tags?: SigningTag[];
}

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
}

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong';

type FinalizeOutcome = 'stay' | 'complete' | 'defer';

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
  // Absent embedded: its envelope has no review session to expire.
  expires_at?: string;
}

interface DocumentViewerBaseProps {
  payload: DocumentViewerPayload;
  // The Generate Documents action: `editor_toolbar_actions` configures the
  // toolbar, `editor_read_only` locks the PDFs' form fields.
  action: Record<string, any>;
  // The toolbar exposes a single Continue action (label varies by
  // `envelope_action`) that calls this to finalize the reviewed envelopes.
  onFinalize?: (params: {
    envelopes: { envelopeId: string; signerId?: string }[];
    envelopeAction: ReviewEnvelopeAction;
    // DocuSign sign only: save the envelope as a draft instead of sending it.
    draft: boolean;
    // Download only: print the finalized files instead of saving them.
    print: boolean;
    // Replace the documents on the DocuSign draft this session already
    // created, because the filler edited them since.
    refreshDraft: boolean;
    signerExclusions?: ReviewSignerExclusion[];
    // Whether this press is the one a completion would report, now or on a
    // later close, so the caller can tell its outcome from a Download's.
    completes: boolean;
  }) => Promise<FinalizeResult | void>;
  // Persist a PDF the filler edited in the viewer back to its envelope.
  // Called before finalize for every document with unsaved field edits, so
  // whatever outcome finalize runs (download, sign, ...) acts on the edited
  // file. Absent = fields still render but edits are never persisted.
  onSaveEnvelopeFile?: (envelopeId: string, file: Blob) => Promise<any>;
  // Whether any document has field edits not yet saved to its envelope.
  onDirtyChange?: (dirty: boolean) => void;
  // Hands the host a save for unsaved edits, run before it replaces the
  // documents (regenerate, tab switch); null once unmounted.
  onBeforeReplaceReady?: (save: (() => Promise<unknown>) | null) => void;
  // The host is replacing the documents: freeze the toolbar and the fields.
  locked?: boolean;
}

type DocumentViewerProps = DocumentViewerBaseProps &
  (
    | {
        // Renders inline in a Document Editor container instead of as a
        // modal: no portal, Back, focus or key trapping, and nothing closes.
        embedded: true;
        setShow?: never;
        onComplete?: never;
      }
    | {
        embedded?: false;
        setShow: (show: boolean) => void;
        // May return the flow it continues, so a kept-open close can recover
        // when that flow fails.
        onComplete: () => void | Promise<unknown>;
      }
  );

export default function DocumentViewer({
  payload,
  action,
  embedded = false,
  setShow = () => {},
  onComplete = () => {},
  onFinalize,
  onSaveEnvelopeFile,
  onDirtyChange,
  onBeforeReplaceReady,
  locked = false
}: DocumentViewerProps) {
  const loadedDocs = useRef<Record<string, any>>({});
  const pageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Dedicated body-level node so the viewer renders in its own subtree and the
  // rest of the page can be made `inert` while it is open (see the portal
  // effect below).
  const portalElRef = useRef<HTMLElement | null>(null);
  if (portalElRef.current === null && !embedded && runningInClient()) {
    portalElRef.current = featheryDoc().createElement('div');
  }
  // Key of the toolbar action currently running (spinner + disable-all), or
  // null when idle. Keys: 'primary', each toolbar action, and 'closing'.
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [session, setSession] = useState(INITIAL_REVIEW_SESSION);
  // Embedded, the container owns what follows an action (read-only once
  // finalized, Sign kept to retry), so the close-on-action flag doesn't apply.
  const keepOpen = !embedded && action.editor_close_on_action === false;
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
  const isInputLocked = busyKey !== null || session.sent || locked;
  // A read-only editor shows the documents without the live form layer:
  // nothing is editable, so nothing dirties and nothing is saved back.
  const readOnly = !!action.editor_read_only;
  // Read by the once-bound Escape handler, which must see the live value.
  const busyKeyRef = useRef(busyKey);
  busyKeyRef.current = busyKey;
  const [error, setError] = useState('');
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const [pageWidth, setPageWidth] = useState(MAX_PAGE_WIDTH);

  const isExpired = useMemo(
    () =>
      !!payload.expires_at &&
      new Date(payload.expires_at).getTime() < Date.now(),
    [payload.expires_at]
  );
  const [expiredBanner, setExpiredBanner] = useState(isExpired);

  const pageEntries = useMemo(
    () =>
      payload.documents.flatMap((doc) =>
        Array.from({ length: pageCounts[doc.pdf_url] ?? 0 }, (_, i) => ({
          pdfUrl: doc.pdf_url,
          pageIndex: i,
          key: pageKey(doc.pdf_url, i)
        }))
      ),
    [payload.documents, pageCounts]
  );
  const pageOrder = useMemo(() => pageEntries.map((p) => p.key), [pageEntries]);
  const { activeKey, observePage } = useActivePage(
    scrollContainerRef,
    pageOrder
  );
  const viewportIsNarrow = useIsNarrowViewport();
  // Embedded, the viewer's own box decides; unmeasured, it starts collapsed.
  const { width: embeddedWidth } = useElementSize(containerRef);
  const isNarrow = embedded
    ? (embeddedWidth ?? 0) <= COLLAPSE_BREAKPOINT
    : viewportIsNarrow;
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
    if (!node || embedded) return undefined;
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
    // An embedded viewer is part of the page: it takes no focus or keys.
    if (embedded) return undefined;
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

  // The envelopes finalize acts on: every reviewed form document, in order.
  // Read straight off the payload rather than out of the rendered PDFs;
  // edited field values are persisted separately (saveEditedDocuments) before
  // finalize runs.
  const reviewedEnvelopes = useMemo(
    () =>
      payload.documents
        .filter((doc) => doc.envelope_id)
        // The signer id comes back only for a document the filler signs
        // themselves. Finalize needs it to open that one inline instead of
        // emailing them an invite to it.
        .map((doc) => ({
          envelopeId: doc.envelope_id as string,
          signerId: doc.signer_id ?? undefined
        })),
    [payload.documents]
  );

  // Docs whose pdf.js storage changed since the last save (modified flag).
  // pdf.js also writes storage while rendering, so this alone isn't an edit.
  const dirtyDocs = useRef<Set<string>>(new Set());
  // Docs the filler edited since the last save; only these are saved, and
  // they alone drive the host's leave prompt.
  const editedDocs = useRef<Set<string>>(new Set());
  // Per-doc edit count, so a save settles only the edits it captured.
  const editCounts = useRef<Record<string, number>>({});
  // The running save, which a later caller waits on rather than overlapping.
  const pendingSave = useRef<Promise<void> | null>(null);
  // Read by the once-bound storage callbacks below; null once unmounted, so a
  // save settling later can't re-dirty the host.
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const mountedRef = useRef(true);
  const reportDirty = useCallback((dirty: boolean) => {
    if (mountedRef.current) onDirtyChangeRef.current?.(dirty);
  }, []);

  const signingTags = useMemo(
    () => payload.documents.flatMap((doc) => doc.signing_tags ?? []),
    [payload.documents]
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

  // Write each edited document's field values into its PDF (pdf.js
  // saveDocument serializes annotationStorage) and persist it to the envelope.
  const saveDocuments = async (
    persist: NonNullable<typeof onSaveEnvelopeFile>
  ) => {
    for (const doc of payload.documents) {
      const url = doc.pdf_url;
      if (!doc.envelope_id || !editedDocs.current.has(url)) continue;
      const pdfProxy = loadedDocs.current[url];
      if (!pdfProxy) continue;
      const captured = editCounts.current[url] ?? 0;
      // An edit event that left storage unchanged has nothing to save.
      if (dirtyDocs.current.has(url)) {
        try {
          const bytes = await pdfProxy.saveDocument();
          await persist(
            doc.envelope_id,
            new Blob([bytes], { type: 'application/pdf' })
          );
        } catch (e) {
          // saveDocument() resets the modified flag even when it rejects.
          dirtyDocs.current.add(url);
          throw e;
        }
      }
      if ((editCounts.current[url] ?? 0) === captured) {
        editedDocs.current.delete(url);
      } else {
        // Edited mid-save, which the reset flag now hides: save it next time.
        dirtyDocs.current.add(url);
      }
    }
  };

  const saveEditedDocuments = async () => {
    if (!onSaveEnvelopeFile || readOnly) return;
    const previous = pendingSave.current;
    const save = (async () => {
      await previous?.catch(() => undefined);
      await saveDocuments(onSaveEnvelopeFile);
    })();
    pendingSave.current = save;
    try {
      await save;
    } finally {
      if (pendingSave.current === save) pendingSave.current = null;
      reportDirty(editedDocs.current.size > 0);
    }
  };

  // The host saves through this before replacing the documents (regenerate or
  // tab switch), and aborts the replace if the save fails. Repeats until no
  // edit landed mid-save, as the docx editor does, so the swap drops nothing.
  const saveEditedDocumentsRef = useRef(saveEditedDocuments);
  saveEditedDocumentsRef.current = saveEditedDocuments;
  useEffect(() => {
    const saveUntilClean = async () => {
      const editTotal = () =>
        Object.values(editCounts.current).reduce((sum, n) => sum + n, 0);
      let before;
      do {
        before = editTotal();
        await saveEditedDocumentsRef.current();
      } while (editTotal() !== before);
    };
    onBeforeReplaceReady?.(saveUntilClean);
    return () => onBeforeReplaceReady?.(null);
  }, [onBeforeReplaceReady]);
  // Unsaved edits die with this viewer, so release the host's leave prompt.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      onDirtyChangeRef.current?.(false);
      mountedRef.current = false;
    };
  }, []);

  const onUserEdit = useCallback(
    (pdfUrl: string) => {
      editedDocs.current.add(pdfUrl);
      editCounts.current[pdfUrl] = (editCounts.current[pdfUrl] ?? 0) + 1;
      setSession((s) => ({ ...s, editRevision: s.editRevision + 1 }));
      reportDirty(true);
    },
    [reportDirty]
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

  // Each `editor_toolbar_actions` button finalizes with its own action. With
  // none, Continue (Save when embedded, after persisting edits) uses `fill`.
  const configuredToolbarActions: EditorToolbarAction[] = (
    action.editor_toolbar_actions ?? []
  ).filter((a: string) =>
    TOOLBAR_ACTION_ORDER.includes(a as EditorToolbarAction)
  );
  // The backend only hands back the filler's signer id when they sign first
  const signLabel = signButtonLabel(
    action,
    payload.documents.some((doc) => doc.signer_id)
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
    if (keepOpen) setSession((s) => recordAttempt(s, toolbarAction));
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
      const result = await onFinalize?.({
        envelopes: reviewedEnvelopes,
        envelopeAction: TOOLBAR_ACTION_ENVELOPE_ACTION[toolbarAction],
        draft: toolbarAction === 'draft',
        print: toolbarAction === 'print',
        refreshDraft,
        ...(payload.signer_exclusions !== undefined
          ? { signerExclusions: payload.signer_exclusions }
          : {}),
        completes: outcome !== 'stay'
      });
      if (result?.status === 'error') {
        if (!embedded && /expired/i.test(result.message ?? ''))
          setExpiredBanner(true);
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
      // Embedded has no review session to expire, only messages that say so.
      if (!embedded && /expired/i.test(message)) setExpiredBanner(true);
      else setError(message);
    } finally {
      setBusyKey(null);
    }
  };

  // Rendered left→right, so the last entry is the primary (rightmost) button.
  const toolbarActions: ToolbarAction[] = orderedToolbarActions.length
    ? orderedToolbarActions.map((toolbarAction, i) => ({
        key: toolbarAction,
        label:
          toolbarAction === 'sign'
            ? signLabel
            : TOOLBAR_ACTION_LABELS[toolbarAction],
        variant:
          i === orderedToolbarActions.length - 1 ? 'primary' : 'secondary',
        disabled: locked || isToolbarActionDisabled(session, toolbarAction),
        onClick: () => finalizeWith(toolbarAction, toolbarAction)
      }))
    : embedded && readOnly
    ? // Nothing to save and nothing to resume.
      []
    : [
        {
          key: 'primary',
          label: embedded ? 'Save' : 'Continue',
          variant: 'primary',
          disabled: locked,
          onClick: () => finalizeWith('fill', 'primary')
        }
      ];

  const content = (
    <>
      <Toolbar
        title={embedded ? undefined : VIEWER_TITLE}
        onBack={embedded ? undefined : close}
        actions={toolbarActions}
        busyKey={busyKey}
      />
      {expiredBanner && (
        <AlertBanner
          message={`This session has expired. Please ${
            embedded ? 'reload the page' : 'close and reopen the viewer'
          }.`}
        />
      )}
      {error && <AlertBanner message={error} onDismiss={() => setError('')} />}
      <div css={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <ViewerSidebar
          documents={payload.documents}
          pageCounts={pageCounts}
          pdfProxies={loadedDocs.current}
          activeKey={activeKey}
          onNavigate={onNavigate}
          isNarrow={isNarrow}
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
              documents={payload.documents}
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
    </>
  );
  const surfaceCss = {
    display: 'flex',
    flexDirection: 'column' as const,
    backgroundColor: '#f4f5f8',
    outline: 'none'
  };

  if (embedded) {
    return (
      <div
        ref={containerRef}
        css={{
          ...surfaceCss,
          width: '100%',
          height: '100%',
          minHeight: 0,
          // Keeps the sidebar drawer's z-index inside the container.
          position: 'relative',
          isolation: 'isolate'
        }}
      >
        {content}
      </div>
    );
  }
  if (!portalElRef.current) return null;
  return createPortal(
    <div
      ref={containerRef}
      role='dialog'
      aria-modal='true'
      aria-label={VIEWER_TITLE}
      tabIndex={-1}
      css={{ ...surfaceCss, position: 'fixed', inset: 0, zIndex: 100 }}
    >
      {content}
    </div>,
    portalElRef.current
  );
}
