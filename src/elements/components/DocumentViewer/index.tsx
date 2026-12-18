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
  signerColor,
  SignerLegend,
  SigningRecipient,
  SigningTag
} from './SigningTags';
import EditorPanel from './editor/EditorPanel';
import FieldLayer from './editor/FieldLayer';
import {
  addField,
  AddableFieldType,
  addSigner,
  assignField,
  EditorField,
  FIELD_PAGE_WIDTH,
  fieldSignerIndex,
  fromServer,
  PacketSigner,
  prefilledValues,
  removeField,
  removeSigner,
  ReviewState,
  sendProblems,
  signerFields,
  signerLabel,
  toServer,
  updateField,
  updateSigner,
  withStamped
} from './editor/state';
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
  // The packet's fields and signers, for the editor to draw and change.
  // Absent, or failing on an older backend, the viewer keeps its signing tags.
  onLoadEdits?: (envelopeIds: string[]) => Promise<any>;
  onSaveEdits?: (edits: ReturnType<typeof toServer>) => Promise<any>;
}

// How long the reviewer pauses before their field and signer edits save.
const EDIT_SAVE_DELAY_MS = 800;
const NO_PROBLEMS = { blocking: [], warnings: [] };

export default function DocumentViewer({
  payload,
  action,
  setShow,
  onComplete,
  onFinalize,
  onSaveEnvelopeFile,
  onLoadEdits,
  onSaveEdits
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
  // Read by the once-bound Escape handler, which must see the live value.
  const busyKeyRef = useRef(busyKey);
  busyKeyRef.current = busyKey;
  const [error, setError] = useState('');
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const [pageWidth, setPageWidth] = useState(MAX_PAGE_WIDTH);

  const isExpired = useMemo(
    () => new Date(payload.expires_at).getTime() < Date.now(),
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

  // Documents with field edits not yet saved to their envelope. Tracked via
  // pdf.js's annotationStorage modified flag: set on the first widget change,
  // cleared by saveDocument()/resetModified() — so a doc saved once and then
  // edited again goes dirty again.
  const dirtyDocs = useRef<Set<string>>(new Set());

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

  // Write each dirty document's edited field values into its PDF
  // (pdf.js saveDocument serializes annotationStorage into the AcroForm) and
  // persist it to the envelope, so every finalize outcome — download, sign,
  // save — acts on what the filler sees. saveDocument resets the storage's
  // modified flag, which clears the doc from dirtyDocs via onResetModified.
  const saveEditedDocuments = async () => {
    if (!onSaveEnvelopeFile || readOnly) return;
    for (const doc of payload.documents) {
      if (!doc.envelope_id || !dirtyDocs.current.has(doc.pdf_url)) continue;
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

  // Placing fields and correcting signers needs room: phones keep the viewer.
  const canEditFields =
    !readOnly && !isNarrow && !!action.editor_allow_field_editing;
  const canEditSigners =
    !readOnly && !isNarrow && !!action.editor_allow_signer_editing;
  const [review, setReview] = useState<ReviewState | null>(null);
  const reviewRef = useRef(review);
  reviewRef.current = review;
  const [selected, setSelected] = useState<{
    envelopeId: string;
    fieldId: string;
  } | null>(null);
  const [placing, setPlacing] = useState(false);
  const editsDirty = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Loaded once per packet: the opener re-renders with fresh callbacks, and a
  // reload then would replace edits the reviewer hasn't saved yet.
  const onLoadEditsRef = useRef(onLoadEdits);
  onLoadEditsRef.current = onLoadEdits;
  const envelopeIdsKey = payload.documents
    .map((doc) => doc.envelope_id)
    .filter(Boolean)
    .join(',');
  const loadReview = useCallback(async () => {
    const load = onLoadEditsRef.current;
    if (!load || !envelopeIdsKey) return;
    try {
      const stamped = reviewRef.current
        ? prefilledValues(reviewRef.current)
        : [];
      setReview(
        withStamped(fromServer(await load(envelopeIdsKey.split(','))), stamped)
      );
    } catch (e) {
      // An older backend has no such endpoint: the signing tags stay.
    }
  }, [envelopeIdsKey]);
  useEffect(() => {
    loadReview();
  }, [loadReview]);

  // Saves until nothing is left unsaved, so an edit made mid-save isn't lost.
  const flushEdits = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (!onSaveEdits) return;
    while (editsDirty.current && reviewRef.current) {
      editsDirty.current = false;
      try {
        await onSaveEdits(toServer(reviewRef.current));
      } catch (e) {
        editsDirty.current = true;
        throw e;
      }
    }
  }, [onSaveEdits]);
  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    []
  );

  const edit = (update: (state: ReviewState) => ReviewState) => {
    if (!reviewRef.current) return;
    const next = update(reviewRef.current);
    reviewRef.current = next;
    setReview(next);
    editsDirty.current = true;
    onUserEdit();
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(
      () => flushEdits().catch((e) => setError(errorMessage(e))),
      EDIT_SAVE_DELAY_MS
    );
  };

  const selectedDoc = review?.documents.find(
    (doc) => doc.envelope_id === selected?.envelopeId
  );
  const selectedField = selectedDoc?.annotated_fields.find(
    (field) => field.id === selected?.fieldId && !field.stamped
  );
  const editing = canEditFields || canEditSigners;
  const problems = useMemo(
    () => (review && editing ? sendProblems(review) : NO_PROBLEMS),
    [review, editing]
  );

  const placeField = (
    envelopeId: string,
    type: AddableFieldType,
    page: number,
    x: number,
    y: number
  ) =>
    edit((state) => {
      const added = addField(state, envelopeId, type, page, x, y);
      setSelected({ envelopeId, fieldId: added.field.id });
      // A signature is always somebody's: start with the first signer.
      const first = type === 'signature' ? state.signers[0] : undefined;
      return first
        ? assignField(added.state, envelopeId, added.field.id, first.key)
        : added.state;
    });

  // The palette's click-to-add lands in the middle of what's on screen.
  const addToActivePage = (type: AddableFieldType) => {
    const entry =
      pageEntries.find((page) => page.key === activeKey) ?? pageEntries[0];
    const doc = payload.documents.find((d) => d.pdf_url === entry?.pdfUrl);
    if (!entry || !doc?.envelope_id) return;
    const pageEl = pageRefs.current[entry.key];
    const view = scrollContainerRef.current?.getBoundingClientRect();
    const page = pageEl?.getBoundingClientRect();
    const scale = pageWidth / FIELD_PAGE_WIDTH;
    const visibleMiddle =
      view && page
        ? (Math.max(view.top, page.top) + Math.min(view.bottom, page.bottom)) /
            2 -
          page.top
        : 240 * scale;
    placeField(
      doc.envelope_id,
      type,
      entry.pageIndex,
      FIELD_PAGE_WIDTH / 2,
      visibleMiddle / scale
    );
  };

  const signerJumpIndex = useRef<Record<string, number>>({});
  const jumpToSignerField = (signer: PacketSigner) => {
    if (!review) return;
    const owned = signerFields(review, signer);
    if (!owned.length) return;
    const index = (signerJumpIndex.current[signer.key] ?? -1) + 1;
    const target = owned[index % owned.length];
    signerJumpIndex.current[signer.key] = index;
    setSelected({ envelopeId: target.envelopeId, fieldId: target.field.id });
    const doc = payload.documents.find(
      (d) => d.envelope_id === target.envelopeId
    );
    if (doc) onNavigate(doc.pdf_url, target.field.page);
  };

  const renderPageOverlay = (doc: ViewerDocument, pageIndex: number) => {
    const entry = review?.documents.find(
      (d) => d.envelope_id === doc.envelope_id
    );
    if (!review || !entry) return null;
    const envelopeId = entry.envelope_id;
    // A pdf's own text boxes and checkboxes are the filler's to type into;
    // only where somebody signs or dates is worth an outline.
    const fields = entry.annotated_fields.filter(
      (field) =>
        field.page === pageIndex &&
        (!field.fixed || field.type === 'signature' || field.type === 'date')
    );
    const signerOf = (field: EditorField) =>
      fieldSignerIndex(review, envelopeId, field);
    return (
      <FieldLayer
        fields={fields}
        scale={pageWidth / FIELD_PAGE_WIDTH}
        colorOf={(field) => {
          const index = signerOf(field);
          return index < 0 ? null : signerColor(index);
        }}
        labelOf={(field) => {
          const index = signerOf(field);
          const who = field.prefilled
            ? 'filled in now'
            : index < 0
            ? 'unassigned'
            : signerLabel(review.signers[index], index);
          return `${field.type} field, ${who}`;
        }}
        selectedId={
          selected?.envelopeId === envelopeId ? selected.fieldId : null
        }
        editable={canEditFields}
        locked={isInputLocked}
        onSelect={(fieldId) => setSelected({ envelopeId, fieldId })}
        onChange={(fieldId, patch) =>
          edit((state) => updateField(state, envelopeId, fieldId, patch))
        }
        onDropNew={(type, x, y) => {
          setPlacing(false);
          placeField(envelopeId, type, pageIndex, x, y);
        }}
        onDelete={(fieldId) =>
          edit((state) => removeField(state, envelopeId, fieldId))
        }
      />
    );
  };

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
    if (isDocusignPress(toolbarAction) && problems.blocking.length) {
      setError(`Before you send: ${problems.blocking.join(' ')}`);
      return;
    }
    const refreshDraft = needsDraftRefresh(session, toolbarAction);
    if (keepOpen) setSession((s) => recordAttempt(s, toolbarAction));
    setBusyKey(busyActionKey);
    setError('');
    try {
      // Persist any edited field values first, so the outcome acts on them.
      // Once sent, the widgets are locked, so a dirty doc can only be pdf.js's
      // own render-time write, and re-saving would rewrite a sent envelope.
      if (!session.sent) {
        await flushEdits();
        await saveEditedDocuments();
      }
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
        if (/expired/i.test(result.message ?? '')) setExpiredBanner(true);
        else setError(result.message ?? 'Something went wrong');
      } else if (outcome === 'complete') onComplete();
      else if (outcome === 'defer')
        setSession((s) =>
          deferCompletion(s, toolbarAction, result?.docusign_status)
        );
      // Finalize stamps the reviewer's own values and spends those fields.
      if (result?.status !== 'error' && outcome !== 'complete')
        await loadReview();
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
        label:
          toolbarAction === 'sign'
            ? signLabel
            : TOOLBAR_ACTION_LABELS[toolbarAction],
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
          {!review && (
            <SignerLegend
              signers={payload.signers ?? []}
              tags={signingTags}
              onJump={onSignerJump}
            />
          )}
          <div
            ref={scrollContainerRef}
            data-placing={placing ? '' : undefined}
            onClick={() => setSelected(null)}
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
              renderPageOverlay={review ? renderPageOverlay : undefined}
              keepsSigningTags={(doc) =>
                !!review?.documents.find(
                  (d) => d.envelope_id === doc.envelope_id
                )?.quik
              }
            />
          </div>
        </div>
        {review && !isNarrow && (editing || review.signers.length > 0) && (
          <EditorPanel
            state={review}
            selected={
              selected && selectedField
                ? { envelopeId: selected.envelopeId, field: selectedField }
                : null
            }
            problems={problems}
            colorOfSigner={signerColor}
            canEditFields={canEditFields}
            canEditSigners={canEditSigners}
            signerCheckboxes={action.sign_method !== 'docusign'}
            locked={isInputLocked}
            onAddField={addToActivePage}
            onPlacing={setPlacing}
            onFieldChange={(patch) =>
              selected &&
              edit((state) =>
                updateField(state, selected.envelopeId, selected.fieldId, patch)
              )
            }
            onAssign={(signerKey) =>
              selected &&
              edit((state) =>
                assignField(
                  state,
                  selected.envelopeId,
                  selected.fieldId,
                  signerKey
                )
              )
            }
            onDeleteField={() => {
              if (!selected) return;
              edit((state) =>
                removeField(state, selected.envelopeId, selected.fieldId)
              );
              setSelected(null);
            }}
            onAddSigner={() => edit((state) => addSigner(state).state)}
            onSignerChange={(key, patch) =>
              edit((state) => updateSigner(state, key, patch))
            }
            onRemoveSigner={(key) => edit((state) => removeSigner(state, key))}
            onSignerJump={jumpToSignerField}
          />
        )}
      </div>
    </div>,
    portalElRef.current
  );
}
