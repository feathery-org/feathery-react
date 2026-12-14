import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { fieldValues, initState } from '../../../utils/init';
import { ACTION_GENERATE_ENVELOPES } from '../../../utils/elementActions';
import * as browser from '../../../utils/browser';
import { featheryWindow } from '../../../utils/browser';
import { setFormInternalState } from '../../../utils/internalState';
import { rebindRevisionGroups } from '../../../utils/documentEditorPrimitives';
import DocumentEditorContainer from './DocumentEditorContainer';
import {
  setRobinHost,
  cardResolverFor,
  historyRouteFor,
  liveDocumentAccessor
} from '../../../robin/document/mounts';
import {
  _clearDocxDirtyRegistry,
  hasDirtyDocxEditors
} from '../DocxEditor/docxDirtyRegistry';

jest.mock('../../../utils/documentEditorPrimitives', () => ({
  rebindRevisionGroups: jest.fn()
}));

// Mirrors the real lifecycle in useDocxEditor: `onEditorReady` fires from
// SyncFusion's `created` callback against a BLANK default document, and `onReady`
// only after openAsync resolves — and again on every openNonce reload. The mock
// reflects that by exposing the document's revisions only once it has opened, so
// a rebind at create time observes an empty document and is detectably wrong.
const OPEN_STATE: { opened: boolean; native?: string } = { opened: false };
const mockBeforeReplace = jest.fn().mockResolvedValue(undefined);
const mockPdfBeforeReplace = jest.fn().mockResolvedValue(undefined);
let mockHistory: any;
let mockLiveEditor: any;

// Exposes the terminal handlers as buttons so the container's outcome routing
// can be driven the way the real toolbar drives it.
jest.mock('../DocxEditor', () => {
  const React = jest.requireActual('react');

  return function MockDocxEditor({
    source,
    openNonce,
    onEditorReady,
    onChange,
    onReady,
    preview,
    onSave,
    onError,
    onBeforeReplaceReady,
    history,
    reviewChanges,
    terminalAction,
    onTerminalAction,
    onTerminalActionDraft,
    onSaved,
    onDownloaded
  }: any) {
    mockHistory = history;
    React.useEffect(() => {
      onBeforeReplaceReady?.(mockBeforeReplace);
      return () => onBeforeReplaceReady?.(null);
    }, [onBeforeReplaceReady]);
    const editor = React.useMemo(
      () => ({
        sourceUrl: source?.url,
        // The opened document's bytes, when a test gives it some; Robin's session reads them.
        serialize: () => {
          if (!OPEN_STATE.native) throw new Error('no document bytes');
          return OPEN_STATE.native;
        },
        // Stands in for the persisted revisions a saved file carries: absent
        // until the source document has actually been opened.
        get revisions() {
          return OPEN_STATE.opened ? [{ id: 'rev-1' }] : [];
        }
      }),
      [source?.url]
    );
    React.useEffect(() => {
      mockLiveEditor = editor;
      onEditorReady?.(editor);
    }, [editor, onEditorReady]);
    React.useEffect(() => {
      if (!source?.url) return;
      OPEN_STATE.opened = true;
      onReady?.();
    }, [editor, onReady, openNonce, source?.url]);
    return React.createElement(
      'div',
      {
        'data-testid': `editor:${source?.url ?? 'none'}`,
        'data-preview': String(!!preview),
        'data-review-changes': String(!!reviewChanges)
      },
      onTerminalAction &&
        React.createElement('button', {
          key: 'terminal',
          'data-testid': `terminal:${terminalAction}`,
          // DocxEditor routes a failed terminal action to onError.
          onClick: () =>
            Promise.resolve(onTerminalAction()).catch((e: Error) =>
              onError?.(e.message)
            )
        }),
      onTerminalActionDraft &&
        React.createElement('button', {
          key: 'draft',
          'data-testid': 'terminal:draft-menu',
          onClick: () =>
            Promise.resolve(onTerminalActionDraft()).catch((e: Error) =>
              onError?.(e.message)
            )
        }),
      onChange &&
        React.createElement('button', {
          key: 'dirty',
          'data-testid': `dirty:${source?.url}`,
          onClick: () => onChange(true)
        }),
      onChange &&
        React.createElement('button', {
          key: 'clean',
          'data-testid': `clean:${source?.url}`,
          onClick: () => onChange(false)
        }),
      onSaved &&
        React.createElement('button', {
          key: 'saved',
          'data-testid': 'saved',
          onClick: () => onSaved({ file: 'saved-file-url' })
        }),
      onDownloaded &&
        React.createElement('button', {
          key: 'downloaded',
          'data-testid': 'downloaded',
          onClick: () => onDownloaded()
        }),
      onSave &&
        React.createElement('button', {
          key: 'save',
          'data-testid': `save:${source?.url}`,
          onClick: () =>
            onSave(new Blob(['docx']), {
              sessionId: 'sess-1',
              sessionStartedAt: '2026-09-02T00:00:00.000Z',
              authors: [{ kind: 'user', label: 'You' }],
              closeSession: true
            })
        }),
      onSave &&
        React.createElement('button', {
          key: 'save-blank-number',
          'data-testid': 'save-blank-number',
          onClick: () =>
            onSave(new Blob(['docx']), { bindingValues: { amount: null } })
        }),
      React.createElement('button', {
        'data-testid': 'report-error',
        onClick: () => onError?.('Save failed; retry')
      }),
      history &&
        React.createElement('button', {
          key: 'restore',
          'data-testid': `restore:${source?.url}`,
          onClick: () => history.restoreVersion('version-1')
        })
    );
  };
});

// Stands in for the pdf.js-backed signed-PDF view so these tests don't load
// pdf.js; exposes its props for assertion.
jest.mock('../DocxEditor/SignedEnvelopeView', () => {
  const React = jest.requireActual('react');
  return function MockSignedEnvelopeView({
    pdfUrl,
    downloadUrl,
    signUrl,
    onOpenSigningPage,
    openingSigningPage,
    status
  }: any) {
    return React.createElement(
      'div',
      {
        'data-testid': `signed-view:${pdfUrl}`,
        'data-download': downloadUrl,
        'data-sign-url': signUrl ?? '',
        'data-status': String(status)
      },
      onOpenSigningPage &&
        React.createElement('button', {
          'data-testid': 'open-signing-page',
          disabled: openingSigningPage,
          onClick: onOpenSigningPage
        })
    );
  };
});

// Stands in for the pdf.js review viewer; exposes the hooks the container
// wires into it as buttons.
jest.mock('../DocumentViewer', () => {
  const React = jest.requireActual('react');
  return function MockDocumentViewer({
    payload,
    action,
    embedded,
    onFinalize,
    onSaveEnvelopeFile,
    onDirtyChange,
    onBeforeReplaceReady,
    locked
  }: any) {
    const doc = payload.documents[0];
    React.useEffect(() => {
      onBeforeReplaceReady?.(mockPdfBeforeReplace);
      return () => onBeforeReplaceReady?.(null);
    }, [onBeforeReplaceReady]);
    return React.createElement(
      'div',
      {
        'data-testid': `pdf-viewer:${doc.pdf_url}`,
        'data-embedded': String(!!embedded),
        'data-read-only': String(!!action.editor_read_only),
        'data-toolbar': (action.editor_toolbar_actions ?? []).join(','),
        'data-locked': String(!!locked)
      },
      ['sign', 'download', 'save'].map((envelopeAction) =>
        React.createElement('button', {
          key: envelopeAction,
          'data-testid': `pdf-${envelopeAction}`,
          // The real viewer shows a failed press as its error.
          onClick: () =>
            onFinalize({ envelopeAction, draft: false }).catch(() => undefined)
        })
      ),
      onSaveEnvelopeFile &&
        React.createElement('button', {
          key: 'save-file',
          'data-testid': 'pdf-save-file',
          onClick: () => onSaveEnvelopeFile(doc.envelope_id, new Blob(['%PDF']))
        }),
      onDirtyChange &&
        React.createElement('button', {
          key: 'dirty',
          'data-testid': 'pdf-dirty',
          onClick: () => onDirtyChange(true)
        })
    );
  };
});

const mockFinalizeEnvelope = jest.fn();
const mockGetCurrentEnvelope = jest.fn().mockResolvedValue({});
const mockFinalizeEnvelopeReview = jest.fn();
const mockSaveEnvelopeFile = jest.fn().mockResolvedValue({});
const mockRestoreEnvelopeVersion = jest
  .fn()
  .mockResolvedValue({ id: 'e', file: 'restored.docx', editor_file: null });
const mockSubmitCustom = jest.fn().mockResolvedValue({});
jest.mock('../../../utils/featheryClient', () => ({
  __esModule: true,
  API_URL: 'https://api.test/',
  default: jest.fn().mockImplementation(function (this: any, formKey: string) {
    this.formKey = formKey;
    this.finalizeEnvelope = (...args: any[]) => mockFinalizeEnvelope(...args);
    this.finalizeEnvelopeReview = (...args: any[]) =>
      mockFinalizeEnvelopeReview(...args);
    this.getCurrentEnvelope = (...args: any[]) =>
      mockGetCurrentEnvelope(...args);
    this.saveEnvelopeFile = (...args: any[]) => mockSaveEnvelopeFile(...args);
    this.submitCustom = (...args: any[]) => mockSubmitCustom(...args);
    this.restoreEnvelopeVersion = (...args: any[]) =>
      mockRestoreEnvelopeVersion(...args);
    this.downloadEnvelopePdf = jest.fn().mockResolvedValue(new Blob());
  })
}));

const PENDING_DRAFTS_KEY = '__featheryDocxEditorDrafts';

const schemaFor = (containerIds: string[]) => ({
  steps: containerIds.map((containerId, index) => ({
    id: `step-${index}`,
    buttons: [
      {
        properties: {
          actions: [
            {
              type: ACTION_GENERATE_ENVELOPES,
              editor_mode: containerId,
              documents: [`document-${containerId}`]
            }
          ]
        }
      }
    ]
  }))
});

const draftFor = (containerId: string) => ({
  documents: [`document-${containerId}`],
  envelopes: [
    {
      id: `envelope-${containerId}`,
      document: `document-${containerId}`,
      file: `https://example.com/${containerId}.docx`,
      type: 'docx',
      signed: false
    }
  ]
});

describe('DocumentEditorContainer lifecycle', () => {
  beforeEach(() => {
    initState.formSchemas = {
      'form-key': schemaFor(['document-container-a', 'document-container-b'])
    };
    (featheryWindow() as any)[PENDING_DRAFTS_KEY] = {
      'document-container-a': draftFor('document-container-a'),
      'document-container-b': draftFor('document-container-b')
    };
  });

  afterEach(() => {
    initState.formSchemas = {};
    delete (featheryWindow() as any)[PENDING_DRAFTS_KEY];
    jest.restoreAllMocks();
  });

  it('shows a blank editor preview without connecting it to a generated envelope', () => {
    const { getByTestId } = render(
      <DocumentEditorContainer
        containerId='document-container-a'
        formId='form-1'
        editMode
      />
    );

    const preview = getByTestId('editor:none');
    expect(preview).toHaveAttribute('data-preview', 'true');
    expect(hasDirtyDocxEditors('form-1')).toBe(false);
  });

  describe('dirty state tracking', () => {
    beforeEach(() => _clearDocxDirtyRegistry());
    afterEach(() => _clearDocxDirtyRegistry());

    const url = 'https://example.com/document-container-a.docx';

    it('mirrors editor onChange into the dirty registry', async () => {
      const { getByTestId } = render(
        <DocumentEditorContainer
          containerId='document-container-a'
          formId='form-1'
        />
      );
      await waitFor(() => getByTestId(`editor:${url}`));
      expect(hasDirtyDocxEditors('form-1')).toBe(false);

      fireEvent.click(getByTestId(`dirty:${url}`));
      expect(hasDirtyDocxEditors('form-1')).toBe(true);

      fireEvent.click(getByTestId(`clean:${url}`));
      expect(hasDirtyDocxEditors('form-1')).toBe(false);
    });

    it('clears dirty state when the editor unmounts', async () => {
      const view = render(
        <DocumentEditorContainer
          containerId='document-container-a'
          formId='form-1'
        />
      );
      await waitFor(() => view.getByTestId(`editor:${url}`));

      fireEvent.click(view.getByTestId(`dirty:${url}`));
      expect(hasDirtyDocxEditors('form-1')).toBe(true);

      view.unmount();
      expect(hasDirtyDocxEditors('form-1')).toBe(false);
    });

    it('never registers dirty state for readOnly (signed) envelopes', async () => {
      (featheryWindow() as any)[PENDING_DRAFTS_KEY][
        'document-container-a'
      ].envelopes[0].signed = true;

      const { getByTestId, queryByTestId } = render(
        <DocumentEditorContainer
          containerId='document-container-a'
          formId='form-1'
        />
      );
      await waitFor(() => getByTestId(`editor:${url}`));
      expect(queryByTestId(`dirty:${url}`)).toBeNull();
    });
  });
});

describe('DocumentEditorContainer revision group binding', () => {
  // How many revisions the document had at each rebind call. This is the
  // load-bearing signal: a rebind at `created` sees 0 and silently binds
  // nothing, which is exactly the bug being guarded against.
  let seenRevisionCounts: number[];

  beforeEach(() => {
    jest.clearAllMocks();
    OPEN_STATE.opened = false;
    seenRevisionCounts = [];
    (rebindRevisionGroups as jest.Mock).mockImplementation((editor: any) => {
      seenRevisionCounts.push(editor?.revisions?.length ?? 0);
      return editor?.revisions?.length ?? 0;
    });
    initState.formSchemas = {
      'form-key': schemaFor(['document-container-a'])
    };
    (featheryWindow() as any)[PENDING_DRAFTS_KEY] = {
      'document-container-a': draftFor('document-container-a')
    };
  });

  it('rebinds against an opened document, never the blank one at create', async () => {
    const view = render(
      <DocumentEditorContainer
        containerId='document-container-a'
        formId='form-1'
        assistantEnabled
      />
    );

    await waitFor(() => {
      expect(seenRevisionCounts.length).toBeGreaterThan(0);
    });
    // Every rebind must have observed the opened document's revisions. Rebinding
    // from onEditorReady instead records a 0 here and fails.
    expect(seenRevisionCounts).not.toContain(0);
    expect(rebindRevisionGroups).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceUrl: 'https://example.com/document-container-a.docx'
      })
    );
    view.unmount();
  });

  it('rebinds again when a regenerate reloads the document', async () => {
    const view = render(
      <DocumentEditorContainer
        containerId='document-container-a'
        formId='form-1'
        assistantEnabled
      />
    );
    await waitFor(() => {
      expect(seenRevisionCounts.length).toBeGreaterThan(0);
    });
    const afterFirstOpen = seenRevisionCounts.length;

    // The regenerate path: this event swaps the envelope and bumps reloadKey →
    // openNonce, so the source reopens. The in-memory group wrappers died with
    // the old document; the persisted customData tags did not, so this reopen
    // must rebind — otherwise a regenerated draft has no atomic accept groups.
    await act(async () => {
      featheryWindow().dispatchEvent(
        new CustomEvent('feathery-docx-editor-refresh', {
          detail: {
            containerId: 'document-container-a',
            documents: ['document-document-container-a'],
            envelopes: [
              {
                id: 'envelope-regenerated',
                document: 'document-document-container-a',
                file: 'https://example.com/regenerated.docx',
                type: 'docx',
                signed: false
              }
            ]
          }
        })
      );
    });

    await waitFor(() => {
      expect(seenRevisionCounts.length).toBeGreaterThan(afterFirstOpen);
    });
    expect(seenRevisionCounts).not.toContain(0);
    expect(rebindRevisionGroups).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceUrl: 'https://example.com/regenerated.docx'
      })
    );
    view.unmount();
  });

  it('survives a rebind failure without breaking the editor', async () => {
    (rebindRevisionGroups as jest.Mock).mockImplementation(() => {
      throw new Error('grouping exploded');
    });

    const view = render(
      <DocumentEditorContainer
        containerId='document-container-a'
        formId='form-1'
        assistantEnabled
      />
    );

    await waitFor(() =>
      view.getByTestId('editor:https://example.com/document-container-a.docx')
    );
    view.unmount();
  });

  it('leaves assistant-off and read-only hosts outside review behavior', async () => {
    const assistantOff = render(
      <DocumentEditorContainer
        containerId='document-container-a'
        formId='form-1'
      />
    );
    const assistantOffEditor = await assistantOff.findByTestId(
      'editor:https://example.com/document-container-a.docx'
    );
    expect(assistantOffEditor).toHaveAttribute('data-review-changes', 'false');
    expect(rebindRevisionGroups).not.toHaveBeenCalled();
    assistantOff.unmount();

    jest.clearAllMocks();
    OPEN_STATE.opened = false;
    const action = (initState.formSchemas as any)['form-key'].steps[0]
      .buttons[0].properties.actions[0];
    action.editor_read_only = true;
    const readOnly = render(
      <DocumentEditorContainer
        containerId='document-container-a'
        formId='form-1'
        assistantEnabled
      />
    );
    const readOnlyEditor = await readOnly.findByTestId(
      'editor:https://example.com/document-container-a.docx'
    );
    expect(readOnlyEditor).toHaveAttribute('data-review-changes', 'false');
    expect(rebindRevisionGroups).not.toHaveBeenCalled();
    readOnly.unmount();
  });
});

describe('DocumentEditorContainer signing outcomes', () => {
  const CONTAINER = 'document-container-a';
  const showEnvelopeOutcome = jest.fn();

  const seed = (action: Record<string, any>) => {
    initState.formSchemas = {
      'form-key': {
        steps: [
          {
            id: 'step-0',
            buttons: [
              {
                id: 'generate-button',
                properties: {
                  actions: [
                    {
                      type: ACTION_GENERATE_ENVELOPES,
                      editor_mode: CONTAINER,
                      documents: [`document-${CONTAINER}`],
                      ...action
                    }
                  ]
                }
              }
            ]
          }
        ]
      }
    };
    (featheryWindow() as any)[PENDING_DRAFTS_KEY] = {
      [CONTAINER]: draftFor(CONTAINER)
    };
  };

  const mount = () =>
    render(<DocumentEditorContainer containerId={CONTAINER} formId='form-1' />);

  beforeEach(() => {
    mockFinalizeEnvelope.mockReset().mockResolvedValue({});
    mockGetCurrentEnvelope.mockReset().mockResolvedValue({});
    mockFinalizeEnvelopeReview
      .mockReset()
      .mockResolvedValue({ docusign_envelope_id: 'ds-1', status: 'sent' });
    showEnvelopeOutcome.mockReset();
    setFormInternalState('form-1', { showEnvelopeOutcome });
  });

  afterEach(() => {
    initState.formSchemas = {};
    delete (featheryWindow() as any)[PENDING_DRAFTS_KEY];
    jest.restoreAllMocks();
  });

  it('forwards version-history save metadata to the client', async () => {
    mockSaveEnvelopeFile.mockClear();
    seed({});
    const { getByTestId } = mount();
    const saveId = `save:https://example.com/${CONTAINER}.docx`;
    await waitFor(() => expect(getByTestId(saveId)).toBeTruthy());

    await act(async () => {
      getByTestId(saveId).click();
    });

    await waitFor(() => expect(mockSaveEnvelopeFile).toHaveBeenCalled());
    const [envelopeId, , fileName, meta] = mockSaveEnvelopeFile.mock.calls[0];
    expect(envelopeId).toBe(`envelope-${CONTAINER}`);
    expect(fileName).toBe('document.docx');
    expect(meta).toMatchObject({
      sessionId: 'sess-1',
      closeSession: true,
      authors: [{ kind: 'user', label: 'You' }]
    });
  });

  it('does not write a blank number back over a field that is already blank', async () => {
    mockSubmitCustom.mockClear();
    const sdkKey = initState.sdkKey;
    initState.sdkKey = 'test-key';
    fieldValues.amount = '';
    seed({});
    const { getByTestId } = mount();
    await waitFor(() => expect(getByTestId('save-blank-number')).toBeTruthy());

    await act(async () => {
      getByTestId('save-blank-number').click();
    });

    await waitFor(() => expect(mockSaveEnvelopeFile).toHaveBeenCalled());
    expect(mockSubmitCustom).not.toHaveBeenCalled();
    delete fieldValues.amount;
    initState.sdkKey = sdkKey;
  });

  it('keeps the editable document mounted when an operation fails', async () => {
    seed({});
    const { getByTestId, getByText } = mount();
    fireEvent.click(getByTestId('report-error'));
    expect(getByText('Save failed; retry')).toBeTruthy();
    expect(
      getByTestId(`editor:https://example.com/${CONTAINER}.docx`)
    ).toBeTruthy();
  });

  it('restores a version through the client', async () => {
    mockRestoreEnvelopeVersion.mockClear();
    seed({});
    const { getByTestId } = mount();
    const restoreId = `restore:https://example.com/${CONTAINER}.docx`;
    await waitFor(() => expect(getByTestId(restoreId)).toBeTruthy());

    await act(async () => {
      getByTestId(restoreId).click();
    });

    await waitFor(() => expect(mockRestoreEnvelopeVersion).toHaveBeenCalled());
    const [envelopeId, versionId, sessionId] =
      mockRestoreEnvelopeVersion.mock.calls[0];
    expect(envelopeId).toBe(`envelope-${CONTAINER}`);
    expect(versionId).toBe('version-1');
    expect(typeof sessionId).toBe('string'); // a fresh uuid
  });

  it('reopens the restored live DOCX, not the source version SFDT', async () => {
    seed({});
    const fetchSpy = jest.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    mockRestoreEnvelopeVersion.mockClear().mockResolvedValueOnce({
      id: `envelope-${CONTAINER}`,
      file: 'restored.docx',
      editor_file: 'restored-editor.docx',
      version: { id: 'v-new', is_current: true, final_sfdt: 'old.sfdt.gz' }
    });
    const { getByTestId } = mount();
    await act(async () => {
      await mockHistory.restoreVersion('version-1');
    });
    expect(getByTestId('editor:restored-editor.docx')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    globalThis.fetch = originalFetch;
  });

  it('reuses the operation ID when a restore response is lost', async () => {
    seed({});
    const view = mount();
    mockRestoreEnvelopeVersion
      .mockClear()
      .mockRejectedValueOnce(new Error('lost response'));
    await act(async () => {
      await expect(mockHistory.restoreVersion('version-1')).rejects.toThrow(
        'lost response'
      );
    });
    await act(async () => {
      await mockHistory.restoreVersion('version-1');
    });
    expect(mockRestoreEnvelopeVersion.mock.calls[0][2]).toBe(
      mockRestoreEnvelopeVersion.mock.calls[1][2]
    );
    view.unmount();
  });

  it('keeps the old document when saving before regenerate fails', async () => {
    seed({});
    const view = mount();
    mockBeforeReplace.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      featheryWindow().dispatchEvent(
        new CustomEvent('feathery-docx-editor-refresh', {
          detail: {
            containerId: CONTAINER,
            documents: [`document-${CONTAINER}`],
            envelopes: [
              {
                id: 'replacement',
                document: `document-${CONTAINER}`,
                file: 'replacement.docx',
                type: 'docx'
              }
            ]
          }
        })
      );
    });
    expect(
      view.getByTestId(`editor:https://example.com/${CONTAINER}.docx`)
    ).toBeTruthy();
    expect(view.getByRole('alert').textContent).toContain(
      'current edits could not be saved'
    );
    view.unmount();
  });

  it('sends the reviewed docx to DocuSign instead of the Feathery sign page', async () => {
    Object.assign(fieldValues, {
      signer_field: 'filler@test.com',
      buyer_field: 'buyer@test.com'
    });
    seed({
      sign_method: 'docusign',
      editor_toolbar_actions: ['sign'],
      envelope_signer_field_key: 'signer_field',
      envelope_signers: [
        {
          document_id: `document-${CONTAINER}`,
          email: 'buyer@test.com',
          signer_id: 'buyer',
          name: 'Buyer',
          phone: '+15551234567'
        }
      ]
    });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    // The docx must be converted to a signable PDF before it is sent, and the
    // sign method goes with it so that conversion doesn't also mail a Feathery
    // invite on top of the DocuSign one.
    await waitFor(() => expect(mockFinalizeEnvelope).toHaveBeenCalled());
    expect(mockFinalizeEnvelope.mock.calls[0]).toEqual([
      `envelope-${CONTAINER}`,
      // Only the mapped role. Nobody signs inline on DocuSign, so the form
      // signer field routes to no one.
      [
        {
          document_id: `document-${CONTAINER}`,
          signer_id: 'buyer',
          name: 'Buyer',
          phone: '+15551234567',
          email: 'buyer@test.com',
          filler: false
        }
      ],
      'docusign'
    ]);
    await waitFor(() => expect(mockFinalizeEnvelopeReview).toHaveBeenCalled());
    const [action, params] = mockFinalizeEnvelopeReview.mock.calls[0];
    expect(action.sign_method).toBe('docusign');
    // The backend reads this button's signer phone mapping for SMS.
    expect(action.source_element_id).toBe('generate-button');
    expect(params).toEqual({
      envelopes: [{ envelopeId: `envelope-${CONTAINER}` }],
      envelopeAction: 'sign',
      draft: false
    });
    // Nothing here navigates away, so the toast is the only confirmation.
    expect(showEnvelopeOutcome).toHaveBeenCalledWith('Sent for Signature', [
      `document-${CONTAINER}`
    ]);

    delete fieldValues.signer_field;
    delete fieldValues.buyer_field;
  });

  it('sends draft=true from the Save as Draft menu entry', async () => {
    seed({
      sign_method: 'docusign',
      editor_toolbar_actions: ['sign', 'draft']
    });
    const { getByTestId } = mount();

    await waitFor(() =>
      expect(getByTestId('terminal:draft-menu')).toBeTruthy()
    );
    await act(async () => {
      getByTestId('terminal:draft-menu').click();
    });

    await waitFor(() => expect(mockFinalizeEnvelopeReview).toHaveBeenCalled());
    expect(mockFinalizeEnvelopeReview.mock.calls[0][1].draft).toBe(true);
    expect(showEnvelopeOutcome).toHaveBeenCalledWith('Saved as Draft', [
      `document-${CONTAINER}`
    ]);
  });

  it('sends draft=true when Create Draft is the only signing outcome', async () => {
    const recipients = [
      { email: 'custodian@example.com', excluded_documents: [0] }
    ];
    seed({
      sign_method: 'docusign',
      editor_toolbar_actions: ['draft'],
      cc_recipients: recipients
    });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:draft')).toBeTruthy());
    getByTestId('terminal:draft').click();

    await waitFor(() => expect(mockFinalizeEnvelopeReview).toHaveBeenCalled());
    expect(mockFinalizeEnvelopeReview.mock.calls[0][1].draft).toBe(true);
    expect(mockFinalizeEnvelopeReview.mock.calls[0][0].cc_recipients).toEqual(
      recipients
    );
  });

  it('fires document_review with action "download" after a container download', async () => {
    const runDocumentReviewLogic = jest.fn();
    setFormInternalState('form-1', {
      showEnvelopeOutcome,
      runDocumentReviewLogic
    });
    seed({ editor_toolbar_actions: ['download'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('downloaded')).toBeTruthy());
    getByTestId('downloaded').click();

    await waitFor(() => expect(runDocumentReviewLogic).toHaveBeenCalled());
    const trigger = runDocumentReviewLogic.mock.calls[0][0];
    expect(trigger.type).toBe('document_review');
    expect(trigger.action).toBe('download');
    expect(trigger.envelopeIds).toEqual([`envelope-${CONTAINER}`]);
  });

  it('fires document_review with action "save" after a container save-to-field', async () => {
    const runDocumentReviewLogic = jest.fn();
    setFormInternalState('form-1', {
      showEnvelopeOutcome,
      runDocumentReviewLogic
    });
    seed({
      editor_toolbar_actions: ['save'],
      save_document_field_key: 'doc_url_field'
    });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('saved')).toBeTruthy());
    getByTestId('saved').click();

    await waitFor(() => expect(runDocumentReviewLogic).toHaveBeenCalled());
    expect(runDocumentReviewLogic.mock.calls[0][0].action).toBe('save');
  });

  it('does not offer save/download review firing when the toolbar omits them', async () => {
    const runDocumentReviewLogic = jest.fn();
    setFormInternalState('form-1', {
      showEnvelopeOutcome,
      runDocumentReviewLogic
    });
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { queryByTestId } = mount();

    await waitFor(() => expect(queryByTestId('terminal:sign')).toBeTruthy());
    // Sign-only toolbar exposes no save/download review hooks.
    expect(queryByTestId('saved')).toBeNull();
    expect(queryByTestId('downloaded')).toBeNull();
  });

  it('keeps the Feathery eSign path when sign_method is not docusign', async () => {
    // Invited someone else, so the filler has no document to open and the
    // toast is all they get.
    mockFinalizeEnvelope.mockResolvedValue({ invited: true });
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    await waitFor(() => expect(mockFinalizeEnvelope).toHaveBeenCalled());
    expect(mockFinalizeEnvelopeReview).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(showEnvelopeOutcome).toHaveBeenCalledWith('Sent for Signature', [
        `document-${CONTAINER}`
      ])
    );
  });

  it('swaps the docx editor for the signed PDF view after a Feathery sign', async () => {
    const url = `https://example.com/${CONTAINER}.docx`;
    // Finalize converts the docx to a PDF envelope and discards the editable
    // copy; the container must render that PDF, not reopen the gone docx.
    mockFinalizeEnvelope.mockResolvedValue({
      id: `envelope-${CONTAINER}`,
      file: 'https://x/signed.pdf',
      editor_file: null,
      type: 'pdf',
      signed: false,
      signer_id: null,
      invited: true
    });
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId, queryByTestId } = mount();

    await waitFor(() => expect(getByTestId(`editor:${url}`)).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    await waitFor(() =>
      expect(getByTestId('signed-view:https://x/signed.pdf')).toBeTruthy()
    );
    // The editor is gone, so it can't re-fetch the deleted docx and fail.
    expect(queryByTestId(`editor:${url}`)).toBeNull();
    expect(getByTestId('signed-view:https://x/signed.pdf')).toHaveAttribute(
      'data-status',
      'awaiting'
    );
  });

  it('re-fetches on focus and flips the signed PDF view to Signed', async () => {
    const url = `https://example.com/${CONTAINER}.docx`;
    mockFinalizeEnvelope.mockResolvedValue({
      id: `envelope-${CONTAINER}`,
      file: 'https://x/signable.pdf',
      editor_file: null,
      type: 'pdf',
      signed: false,
      signer_id: null,
      invited: true
    });
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId(`editor:${url}`)).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    // Finalized but not yet signed → awaiting-signature PDF view.
    await waitFor(() =>
      expect(getByTestId('signed-view:https://x/signable.pdf')).toHaveAttribute(
        'data-status',
        'awaiting'
      )
    );

    // The filler signs on the hosted page and returns; the next load reports a
    // fully-signed envelope with the signed PDF.
    mockGetCurrentEnvelope.mockResolvedValue({
      id: `envelope-${CONTAINER}`,
      file: 'https://x/signed.pdf',
      editor_file: null,
      type: 'pdf',
      signed: true
    });
    await act(async () => {
      featheryWindow().dispatchEvent(new Event('focus'));
    });

    await waitFor(() =>
      expect(getByTestId('signed-view:https://x/signed.pdf')).toHaveAttribute(
        'data-status',
        'signed'
      )
    );
  });

  const finalizedPdf = (file = 'https://x/signable.pdf') => ({
    id: `envelope-${CONTAINER}`,
    file,
    editor_file: null,
    type: 'pdf',
    signed: false,
    signer_id: null,
    invited: true
  });
  const focus = () =>
    act(async () => {
      featheryWindow().dispatchEvent(new Event('focus'));
    });

  it('keeps the editor and shows the error when the DocuSign send fails', async () => {
    const url = `https://example.com/${CONTAINER}.docx`;
    mockFinalizeEnvelope.mockResolvedValue(finalizedPdf());
    mockFinalizeEnvelopeReview.mockResolvedValue({
      status: 'error',
      message: 'DocuSign rejected the send'
    });
    seed({ sign_method: 'docusign', editor_toolbar_actions: ['sign'] });
    const { getByTestId, getByRole, queryByTestId } = mount();

    await waitFor(() => expect(getByTestId(`editor:${url}`)).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    await waitFor(() =>
      expect(getByRole('alert')).toHaveTextContent('DocuSign rejected the send')
    );
    expect(getByTestId(`editor:${url}`)).toBeTruthy();
    expect(queryByTestId('signed-view:https://x/signable.pdf')).toBeNull();
  });

  it('keeps the editor and its Sign button after Save as Draft', async () => {
    const url = `https://example.com/${CONTAINER}.docx`;
    mockFinalizeEnvelope.mockResolvedValue(finalizedPdf());
    mockFinalizeEnvelopeReview.mockResolvedValue({ status: 'created' });
    seed({
      sign_method: 'docusign',
      editor_toolbar_actions: ['sign', 'draft']
    });
    const { getByTestId } = mount();

    await waitFor(() =>
      expect(getByTestId('terminal:draft-menu')).toBeTruthy()
    );
    await act(async () => {
      getByTestId('terminal:draft-menu').click();
    });

    await waitFor(() =>
      expect(showEnvelopeOutcome).toHaveBeenCalledWith('Saved as Draft', [
        `document-${CONTAINER}`
      ])
    );
    expect(getByTestId(`editor:${url}`)).toBeTruthy();
    expect(getByTestId('terminal:sign')).toBeTruthy();
  });

  it('labels a DocuSign send and does not poll it on focus', async () => {
    mockFinalizeEnvelope.mockResolvedValue(finalizedPdf());
    seed({ sign_method: 'docusign', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    await waitFor(() =>
      expect(getByTestId('signed-view:https://x/signable.pdf')).toHaveAttribute(
        'data-status',
        'docusign'
      )
    );
    mockGetCurrentEnvelope.mockClear();
    await focus();
    expect(mockGetCurrentEnvelope).not.toHaveBeenCalled();
  });

  it('keeps the awaiting-signature view when a focus refresh fails or comes back empty', async () => {
    mockFinalizeEnvelope.mockResolvedValue(finalizedPdf());
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId, queryByRole } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });
    await waitFor(() =>
      expect(getByTestId('signed-view:https://x/signable.pdf')).toBeTruthy()
    );
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockGetCurrentEnvelope.mockClear();

    mockGetCurrentEnvelope.mockRejectedValueOnce(new Error('Failed to fetch'));
    await focus();
    mockGetCurrentEnvelope.mockResolvedValueOnce(undefined);
    await focus();
    // Both refreshes ran, and failing them left the view in place.
    expect(mockGetCurrentEnvelope).toHaveBeenCalledTimes(2);

    expect(getByTestId('signed-view:https://x/signable.pdf')).toHaveAttribute(
      'data-status',
      'awaiting'
    );
    expect(queryByRole('alert')).toBeNull();
  });

  it('keeps the loaded PDF when only the presigned query changes', async () => {
    const presigned = (sig: string) =>
      `https://x/envelopes/e1/signable.pdf?X-Amz-Signature=${sig}`;
    mockFinalizeEnvelope.mockResolvedValue(finalizedPdf(presigned('first')));
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });
    await waitFor(() =>
      expect(getByTestId(`signed-view:${presigned('first')}`)).toBeTruthy()
    );

    mockGetCurrentEnvelope.mockResolvedValue({
      ...finalizedPdf(presigned('second'))
    });
    await focus();

    const view = getByTestId(`signed-view:${presigned('first')}`);
    await waitFor(() =>
      expect(view).toHaveAttribute('data-download', presigned('second'))
    );
  });

  it('reloads the PDF when signing overwrites the same stored file', async () => {
    const presigned = (sig: string) =>
      `https://x/envelopes/e1/signable.pdf?X-Amz-Signature=${sig}`;
    mockFinalizeEnvelope.mockResolvedValue(finalizedPdf(presigned('first')));
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });
    await waitFor(() =>
      expect(getByTestId(`signed-view:${presigned('first')}`)).toBeTruthy()
    );

    mockGetCurrentEnvelope.mockResolvedValue({
      ...finalizedPdf(presigned('signed')),
      signed: true
    });
    await focus();

    await waitFor(() =>
      expect(getByTestId(`signed-view:${presigned('signed')}`)).toHaveAttribute(
        'data-status',
        'signed'
      )
    );
  });

  it('reloads a plain URL with a version query when signing overwrites it', async () => {
    const plain = 'https://x/envelopes/e1/signable.pdf';
    mockFinalizeEnvelope.mockResolvedValue(finalizedPdf(plain));
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });
    await waitFor(() =>
      expect(getByTestId(`signed-view:${plain}`)).toBeTruthy()
    );

    mockGetCurrentEnvelope.mockResolvedValue({
      ...finalizedPdf(plain),
      signed: true
    });
    await focus();

    const versioned =
      /^signed-view:https:\/\/x\/envelopes\/e1\/signable\.pdf\?v=\d+$/;
    const view = await waitFor(() => getByTestId(versioned));
    expect(view).toHaveAttribute('data-status', 'signed');
    expect(view.getAttribute('data-download')).toMatch(/signable\.pdf\?v=\d+$/);
  });

  it('offers the signing page again while the filler’s signature is awaited', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    // The tab opened after finalize may be blocked, so the link stays on hand.
    mockFinalizeEnvelope.mockResolvedValue({
      ...finalizedPdf(),
      signer_id: 'signer-7',
      invited: false
    });
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    await waitFor(() =>
      expect(
        getByTestId('signed-view:https://x/signable.pdf').getAttribute(
          'data-sign-url'
        )
      ).toContain('signer-7')
    );
    expect(getByTestId('signed-view:https://x/signable.pdf')).toHaveAttribute(
      'data-status',
      'awaiting'
    );
  });

  describe('an unsent PDF envelope', () => {
    const PDF = 'https://x/reopened.pdf';
    const seedPdf = (action: Record<string, any> = {}) => {
      seed({
        sign_method: 'feathery',
        editor_toolbar_actions: ['sign'],
        ...action
      });
      delete (featheryWindow() as any)[PENDING_DRAFTS_KEY];
      mockGetCurrentEnvelope.mockResolvedValue({
        id: `envelope-${CONTAINER}`,
        document: `document-${CONTAINER}`,
        file: PDF,
        editor_file: null,
        type: 'pdf',
        signed: false
      });
    };

    afterEach(() => {
      _clearDocxDirtyRegistry();
      delete (initState as any).sdkKey;
      delete fieldValues.saved_doc;
    });

    const regenerate = () =>
      act(async () => {
        featheryWindow().dispatchEvent(
          new CustomEvent('feathery-docx-editor-refresh', {
            detail: {
              containerId: CONTAINER,
              documents: [`document-${CONTAINER}`],
              envelopes: [
                {
                  id: 'replacement',
                  document: `document-${CONTAINER}`,
                  file: 'https://x/replacement.pdf',
                  type: 'pdf'
                }
              ]
            }
          })
        );
      });

    it('opens in the embedded PDF viewer without polling', async () => {
      seedPdf();
      const { getByTestId, queryByTestId } = mount();

      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toHaveAttribute(
          'data-embedded',
          'true'
        )
      );
      expect(queryByTestId(`signed-view:${PDF}`)).toBeNull();
      mockGetCurrentEnvelope.mockClear();
      await focus();
      expect(mockGetCurrentEnvelope).not.toHaveBeenCalled();
    });

    it('signs by finalizing the PDF, then shows it awaiting signature', async () => {
      mockFinalizeEnvelope.mockResolvedValue({
        id: `envelope-${CONTAINER}`,
        file: PDF,
        type: 'pdf',
        signed: false,
        signer_id: null,
        invited: true
      });
      seedPdf();
      const { getByTestId } = mount();
      await waitFor(() => expect(getByTestId('pdf-sign')).toBeTruthy());

      await act(async () => {
        getByTestId('pdf-sign').click();
      });

      expect(mockFinalizeEnvelope.mock.calls[0][0]).toBe(
        `envelope-${CONTAINER}`
      );
      await waitFor(() =>
        expect(getByTestId(`signed-view:${PDF}`)).toHaveAttribute(
          'data-status',
          'awaiting'
        )
      );
    });

    it('saves edits to the envelope and the saved file to the field', async () => {
      mockSaveEnvelopeFile.mockClear().mockResolvedValueOnce({
        file: 'https://x/edited.pdf'
      });
      // Writing the field rerenders every form, which needs an SDK key.
      initState.sdkKey = 'sdk-key';
      seedPdf({
        editor_toolbar_actions: ['save'],
        save_document_field_key: 'saved_doc'
      });
      const { getByTestId } = mount();
      await waitFor(() => expect(getByTestId('pdf-save-file')).toBeTruthy());

      await act(async () => {
        getByTestId('pdf-save-file').click();
      });
      await act(async () => {
        getByTestId('pdf-save').click();
      });

      expect(mockSaveEnvelopeFile.mock.calls[0][0]).toBe(
        `envelope-${CONTAINER}`
      );
      expect(mockSaveEnvelopeFile.mock.calls[0][2]).toBe('document.pdf');
      expect(fieldValues.saved_doc).toBe('https://x/edited.pdf');
      expect(mockSubmitCustom).toHaveBeenCalledWith({
        saved_doc: 'https://x/edited.pdf'
      });
      // The save refreshes the URL but must not reload the document.
      expect(getByTestId(`pdf-viewer:${PDF}`)).toBeTruthy();
    });

    it('registers unsaved field edits for the leave prompt', async () => {
      seedPdf();
      const { getByTestId } = mount();
      await waitFor(() => expect(getByTestId('pdf-dirty')).toBeTruthy());

      act(() => getByTestId('pdf-dirty').click());

      expect(hasDirtyDocxEditors('form-1')).toBe(true);
    });

    it('locks the viewer and refuses Sign while a regenerate saves its edits', async () => {
      seedPdf();
      const { getByTestId } = mount();
      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toBeTruthy()
      );
      let finishSave: () => void = () => undefined;
      mockPdfBeforeReplace.mockImplementationOnce(
        () => new Promise<void>((resolve) => (finishSave = resolve))
      );

      await regenerate();
      expect(getByTestId(`pdf-viewer:${PDF}`)).toHaveAttribute(
        'data-locked',
        'true'
      );
      // A press already under way when the switch began must not finalize
      // the envelope about to be replaced.
      await act(async () => {
        getByTestId('pdf-sign').click();
      });
      expect(mockFinalizeEnvelope).not.toHaveBeenCalled();

      await act(async () => finishSave());
      await waitFor(() =>
        expect(
          getByTestId('pdf-viewer:https://x/replacement.pdf')
        ).toHaveAttribute('data-locked', 'false')
      );
    });

    it('reopens read-only with only Sign once a send fails after finalizing', async () => {
      mockFinalizeEnvelope.mockResolvedValue({
        id: `envelope-${CONTAINER}`,
        file: PDF,
        type: 'pdf',
        signed: false
      });
      mockFinalizeEnvelopeReview.mockResolvedValue(null);
      seedPdf({
        sign_method: 'docusign',
        editor_toolbar_actions: ['sign', 'draft']
      });
      const { getByTestId } = mount();
      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toHaveAttribute(
          'data-toolbar',
          'sign,draft'
        )
      );

      await act(async () => {
        getByTestId('pdf-sign').click();
      });

      const viewer = getByTestId(`pdf-viewer:${PDF}`);
      expect(viewer).toHaveAttribute('data-read-only', 'true');
      // Another Create Draft would make a second DocuSign draft.
      expect(viewer).toHaveAttribute('data-toolbar', 'sign');
    });

    it('saves its edits before a regenerate replaces it', async () => {
      seedPdf();
      const { getByTestId } = mount();
      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toBeTruthy()
      );
      mockPdfBeforeReplace.mockClear();

      await regenerate();

      await waitFor(() =>
        expect(getByTestId('pdf-viewer:https://x/replacement.pdf')).toBeTruthy()
      );
      expect(mockPdfBeforeReplace).toHaveBeenCalledTimes(1);
    });

    it('keeps the edited document when its save fails before a regenerate', async () => {
      seedPdf();
      const { getByTestId, queryByTestId } = mount();
      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toBeTruthy()
      );
      mockPdfBeforeReplace.mockClear();
      let failSave: (error: Error) => void = () => undefined;
      mockPdfBeforeReplace.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          failSave = reject;
        })
      );

      await regenerate();
      expect(mockPdfBeforeReplace).toHaveBeenCalledTimes(1);
      // The swap waits on the save, so its failure is what keeps the document.
      await act(async () => failSave(new Error('save failed')));

      expect(getByTestId(`pdf-viewer:${PDF}`)).toBeTruthy();
      expect(queryByTestId('pdf-viewer:https://x/replacement.pdf')).toBeNull();
    });

    it.each([
      ['feathery', 'sign'],
      ['docusign', 'sign,draft']
    ])(
      'offers Create Draft only for DocuSign (%s)',
      async (method, toolbar) => {
        seedPdf({
          sign_method: method,
          editor_toolbar_actions: ['sign', 'draft']
        });
        const { getByTestId } = mount();

        await waitFor(() =>
          expect(getByTestId(`pdf-viewer:${PDF}`)).toHaveAttribute(
            'data-toolbar',
            toolbar
          )
        );
      }
    );

    it('drops a saved Print, which only the overlay renders', async () => {
      seedPdf({ editor_toolbar_actions: ['print', 'download'] });
      const { getByTestId } = mount();

      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toHaveAttribute(
          'data-toolbar',
          'download'
        )
      );
    });

    it('saves the current file to the field and fires the review logic', async () => {
      const runDocumentReviewLogic = jest.fn();
      setFormInternalState('form-1', {
        showEnvelopeOutcome,
        runDocumentReviewLogic
      });
      initState.sdkKey = 'sdk-key';
      seedPdf({
        editor_toolbar_actions: ['save'],
        save_document_field_key: 'saved_doc'
      });
      const { getByTestId } = mount();
      await waitFor(() => expect(getByTestId('pdf-save')).toBeTruthy());

      await act(async () => {
        getByTestId('pdf-save').click();
      });

      expect(mockSubmitCustom).toHaveBeenCalledWith({ saved_doc: PDF });
      await waitFor(() => expect(runDocumentReviewLogic).toHaveBeenCalled());
      expect(runDocumentReviewLogic.mock.calls[0][0].action).toBe('save');
    });

    it('downloads the current file and fires the review logic', async () => {
      const download = jest
        .spyOn(browser, 'downloadAllFileUrls')
        .mockResolvedValue(undefined as any);
      const runDocumentReviewLogic = jest.fn();
      setFormInternalState('form-1', {
        showEnvelopeOutcome,
        runDocumentReviewLogic
      });
      seedPdf({ editor_toolbar_actions: ['download'] });
      const { getByTestId } = mount();
      await waitFor(() => expect(getByTestId('pdf-download')).toBeTruthy());

      await act(async () => {
        getByTestId('pdf-download').click();
      });

      await waitFor(() => expect(runDocumentReviewLogic).toHaveBeenCalled());
      expect(download).toHaveBeenCalledWith([PDF]);
      expect(runDocumentReviewLogic.mock.calls[0][0].action).toBe('download');
      download.mockRestore();
    });

    it('turns read-only once finalized, keeping Sign to retry the send', async () => {
      mockFinalizeEnvelope.mockResolvedValue({
        id: `envelope-${CONTAINER}`,
        file: PDF,
        type: 'pdf',
        signed: false,
        signer_id: null,
        invited: false
      });
      seedPdf();
      const { getByTestId } = mount();
      await waitFor(() => expect(getByTestId('pdf-sign')).toBeTruthy());

      await act(async () => {
        getByTestId('pdf-sign').click();
      });

      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toHaveAttribute(
          'data-read-only',
          'true'
        )
      );
      const viewer = getByTestId(`pdf-viewer:${PDF}`);
      expect(viewer).toHaveAttribute('data-toolbar', 'sign');
    });

    it('shows read-only when finalized in an earlier session', async () => {
      seedPdf();
      mockGetCurrentEnvelope.mockResolvedValue({
        id: `envelope-${CONTAINER}`,
        document: `document-${CONTAINER}`,
        file: PDF,
        editor_file: null,
        type: 'pdf',
        signed: false,
        // e.g. a DocuSign draft: out, but not sent.
        finalized: true
      });
      const { getByTestId, queryByTestId } = mount();

      await waitFor(() =>
        expect(getByTestId(`signed-view:${PDF}`)).toBeTruthy()
      );
      expect(queryByTestId(`pdf-viewer:${PDF}`)).toBeNull();
    });

    it('is read-only, with nothing saved, when the action says so', async () => {
      seedPdf({ editor_read_only: true });
      const { getByTestId, queryByTestId } = mount();

      await waitFor(() =>
        expect(getByTestId(`pdf-viewer:${PDF}`)).toHaveAttribute(
          'data-read-only',
          'true'
        )
      );
      expect(queryByTestId('pdf-save-file')).toBeNull();
      expect(queryByTestId('pdf-dirty')).toBeNull();
    });
  });

  describe('after a reload', () => {
    const reopened = (
      sent: Record<string, any>,
      toolbar: string[] = ['sign'],
      action: Record<string, any> = {}
    ) => {
      seed({
        sign_method: 'feathery',
        editor_toolbar_actions: toolbar,
        ...action
      });
      delete (featheryWindow() as any)[PENDING_DRAFTS_KEY];
      mockGetCurrentEnvelope.mockResolvedValue({
        id: `envelope-${CONTAINER}`,
        file: 'https://x/sent.pdf',
        editor_file: null,
        type: 'pdf',
        signed: false,
        ...sent
      });
      return mount();
    };

    it('still shows a Feathery send as awaiting and keeps polling it', async () => {
      const { getByTestId } = reopened({ sent: true, sent_via: 'feathery' });

      await waitFor(() =>
        expect(getByTestId('signed-view:https://x/sent.pdf')).toHaveAttribute(
          'data-status',
          'awaiting'
        )
      );
      // Let the focus listener bind before firing focus.
      await act(async () => {});
      mockGetCurrentEnvelope.mockClear();
      await focus();
      expect(mockGetCurrentEnvelope).toHaveBeenCalledTimes(1);
    });

    it('fetches the signing page again and opens it', async () => {
      const open = jest
        .spyOn(featheryWindow(), 'open')
        .mockImplementation(() => null);
      Object.assign(fieldValues, {
        signer_field: 'alice@test.com',
        client_field: 'bob@test.com'
      });
      mockFinalizeEnvelope.mockResolvedValue({
        ...finalizedPdf('https://x/sent.pdf'),
        signer_id: 'signer-9',
        invited: false
      });
      const { getByTestId } = reopened(
        { sent: true, sent_via: 'feathery' },
        ['sign'],
        {
          envelope_signer_field_key: 'signer_field',
          envelope_signers: [
            {
              document_id: `document-${CONTAINER}`,
              role_id: 'role-client',
              field_key: 'client_field'
            },
            {
              document_id: `document-${CONTAINER}`,
              role_id: 'role-advisor',
              field_key: 'signer_field'
            }
          ]
        }
      );

      await waitFor(() =>
        expect(getByTestId('open-signing-page')).toBeTruthy()
      );
      await act(async () => {
        getByTestId('open-signing-page').click();
      });

      expect(mockFinalizeEnvelope).toHaveBeenCalledWith(
        `envelope-${CONTAINER}`,
        [
          {
            document_id: `document-${CONTAINER}`,
            role_id: 'role-client',
            email: 'bob@test.com',
            filler: false
          },
          {
            document_id: `document-${CONTAINER}`,
            role_id: 'role-advisor',
            email: 'alice@test.com',
            filler: true
          }
        ],
        'feathery'
      );
      expect(open).toHaveBeenCalledWith(
        expect.stringContaining('signer-9'),
        '_blank',
        'noopener'
      );
      // Kept as a link in case that tab was blocked too.
      expect(
        getByTestId('signed-view:https://x/sent.pdf').getAttribute(
          'data-sign-url'
        )
      ).toContain('signer-9');
      delete fieldValues.signer_field;
      delete fieldValues.client_field;
    });

    it('fetches the page once however often the button is clicked', async () => {
      jest.spyOn(featheryWindow(), 'open').mockImplementation(() => null);
      let finish: (value: any) => void = () => undefined;
      mockFinalizeEnvelope.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      const { getByTestId } = reopened({ sent: true, sent_via: 'feathery' });

      await waitFor(() =>
        expect(getByTestId('open-signing-page')).toBeTruthy()
      );
      // Two clicks before any re-render, then one more once it's disabled.
      await act(async () => {
        getByTestId('open-signing-page').click();
        getByTestId('open-signing-page').click();
      });
      expect(getByTestId('open-signing-page')).toBeDisabled();
      await act(async () => {
        getByTestId('open-signing-page').click();
      });
      await act(async () => {
        finish({
          ...finalizedPdf('https://x/sent.pdf'),
          signer_id: 'signer-9'
        });
      });

      expect(mockFinalizeEnvelope).toHaveBeenCalledTimes(1);
    });

    it('shows the signed PDF when it was signed elsewhere in the meantime', async () => {
      mockFinalizeEnvelope.mockRejectedValue(
        new Error('Signed envelopes cannot be modified')
      );
      const { getByTestId, queryByRole } = reopened({
        sent: true,
        sent_via: 'feathery'
      });
      await waitFor(() =>
        expect(getByTestId('open-signing-page')).toBeTruthy()
      );
      mockGetCurrentEnvelope.mockResolvedValue({
        id: `envelope-${CONTAINER}`,
        file: 'https://x/sent.pdf',
        editor_file: null,
        type: 'pdf',
        signed: true,
        sent: true,
        sent_via: 'feathery'
      });

      await act(async () => {
        getByTestId('open-signing-page').click();
      });

      // The signed file reloads with a version query.
      await waitFor(() =>
        expect(
          getByTestId(/^signed-view:https:\/\/x\/sent\.pdf/)
        ).toHaveAttribute('data-status', 'signed')
      );
      expect(queryByRole('alert')).toBeNull();
    });

    it('says so when it is someone else’s turn to sign', async () => {
      mockFinalizeEnvelope.mockResolvedValue({
        ...finalizedPdf('https://x/sent.pdf'),
        signer_id: null
      });
      const { getByTestId, findByRole } = reopened({
        sent: true,
        sent_via: 'feathery'
      });

      await waitFor(() =>
        expect(getByTestId('open-signing-page')).toBeTruthy()
      );
      await act(async () => {
        getByTestId('open-signing-page').click();
      });

      expect((await findByRole('alert')).textContent).toContain(
        'waiting on another signer'
      );
    });

    it('labels a DocuSign send, offers no Feathery page and does not poll', async () => {
      const { getByTestId, queryByTestId } = reopened({
        sent: true,
        sent_via: 'docusign'
      });

      await waitFor(() =>
        expect(getByTestId('signed-view:https://x/sent.pdf')).toHaveAttribute(
          'data-status',
          'docusign'
        )
      );
      expect(queryByTestId('open-signing-page')).toBeNull();
      // Let the focus listener bind, so a wrongful poll would show.
      await act(async () => {});
      mockGetCurrentEnvelope.mockClear();
      await focus();
      expect(mockGetCurrentEnvelope).not.toHaveBeenCalled();
    });

    it('offers no signing page on a toolbar without Sign', async () => {
      const { getByTestId, queryByTestId } = reopened(
        { sent: true, sent_via: 'feathery' },
        ['download']
      );

      await waitFor(() =>
        expect(getByTestId('signed-view:https://x/sent.pdf')).toHaveAttribute(
          'data-status',
          'awaiting'
        )
      );
      expect(queryByTestId('open-signing-page')).toBeNull();
    });
  });

  it('offers no signing page after a send that only invited others', async () => {
    mockFinalizeEnvelope.mockResolvedValue({
      ...finalizedPdf(),
      signer_id: null,
      invited: true
    });
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId, queryByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    await waitFor(() =>
      expect(getByTestId('signed-view:https://x/signable.pdf')).toHaveAttribute(
        'data-status',
        'awaiting'
      )
    );
    expect(queryByTestId('open-signing-page')).toBeNull();
    expect(mockFinalizeEnvelope).toHaveBeenCalledTimes(1);
  });

  it('carries the signable file on the sign trigger (single file → files list)', async () => {
    const runDocumentReviewLogic = jest.fn();
    setFormInternalState('form-1', {
      showEnvelopeOutcome,
      runDocumentReviewLogic
    });
    // envelope_data returns a single `file`, not a `files` array like the
    // overlay's finalize — the trigger must still carry it.
    mockFinalizeEnvelope.mockResolvedValue({
      signer_id: null,
      invited: true,
      file: 'https://x/signable.pdf'
    });
    seed({ sign_method: 'feathery', editor_toolbar_actions: ['sign'] });
    const { getByTestId } = mount();

    await waitFor(() => expect(getByTestId('terminal:sign')).toBeTruthy());
    await act(async () => {
      getByTestId('terminal:sign').click();
    });

    await waitFor(() => expect(runDocumentReviewLogic).toHaveBeenCalled());
    const trigger = runDocumentReviewLogic.mock.calls[0][0];
    expect(trigger.action).toBe('sign');
    expect(trigger.files).toEqual(['https://x/signable.pdf']);
  });
});

describe("DocumentEditorContainer: Robin's document session", () => {
  const native = JSON.stringify({
    sections: [{ blocks: [{ inlines: [{ text: 'Proposal' }] }] }]
  });
  beforeEach(() => {
    mockLiveEditor = undefined;
    setRobinHost('form-robin', true);
    OPEN_STATE.native = native;
    initState.formSchemas = {
      'form-key': schemaFor(['document-container-a', 'document-container-b'])
    };
    (featheryWindow() as any)[PENDING_DRAFTS_KEY] = {
      'document-container-a': draftFor('document-container-a'),
      'document-container-b': draftFor('document-container-b')
    };
  });
  afterEach(() => {
    setRobinHost('form-robin', false);
    delete OPEN_STATE.native;
    initState.formSchemas = {};
    delete (featheryWindow() as any)[PENDING_DRAFTS_KEY];
  });

  const mount = (props: Record<string, unknown> = {}) =>
    render(
      <DocumentEditorContainer
        containerId='document-container-a'
        formId='form-robin'
        assistantEnabled
        {...props}
      />
    );

  it('mounts a session for the opened document under the form instance, and removes it on unmount', async () => {
    const view = mount();
    await waitFor(() =>
      expect(liveDocumentAccessor('form-robin').descriptor()).toEqual(
        expect.objectContaining({
          protocolVersion: 2,
          format: 'docx-sfdt',
          readOnly: false,
          target: { type: 'envelope', id: 'envelope-document-container-a' }
        })
      )
    );
    expect(liveDocumentAccessor('other-form').descriptor()).toBeNull();
    view.unmount();
    expect(liveDocumentAccessor('form-robin').descriptor()).toBeNull();
  });

  it("registers the session as the rail's card resolver and the undo route for that editor, and removes both on unmount", async () => {
    const view = mount();
    await waitFor(() =>
      expect(liveDocumentAccessor('form-robin').descriptor()).not.toBeNull()
    );
    const editor = mockLiveEditor;
    expect(cardResolverFor(editor)).toBeDefined();
    expect(cardResolverFor(editor)?.owns('no-such-card')).toBe(false);
    expect(historyRouteFor(editor)).toBeDefined();
    view.unmount();
    expect(cardResolverFor(editor)).toBeUndefined();
    expect(historyRouteFor(editor)).toBeUndefined();
  });

  it('runs the outline action through the accessor on the mounted editor', async () => {
    const view = mount();
    await waitFor(() =>
      expect(liveDocumentAccessor('form-robin').descriptor()).not.toBeNull()
    );
    const d = liveDocumentAccessor('form-robin').descriptor();
    if (!d) throw new Error('no descriptor');
    const out = liveDocumentAccessor('form-robin').outline({
      turnId: 'turn-1',
      editorId: d.editorId,
      target: d.target,
      input: {}
    });
    expect(out.status).toBe('ok');
    if (out.status === 'ok') {
      expect(out.result.ok).toBe(true);
      expect(out.result.outlineHash).toBe(d.outlineHash);
    }
    view.unmount();
  });

  it('a regenerate opens a new session with a new editor id and the new envelope', async () => {
    const view = mount();
    await waitFor(() =>
      expect(liveDocumentAccessor('form-robin').descriptor()).not.toBeNull()
    );
    const first = liveDocumentAccessor('form-robin').descriptor();
    if (!first) throw new Error('no descriptor');
    await act(async () => {
      featheryWindow().dispatchEvent(
        new CustomEvent('feathery-docx-editor-refresh', {
          detail: {
            containerId: 'document-container-a',
            documents: ['document-document-container-a'],
            envelopes: [
              {
                id: 'envelope-regenerated',
                document: 'document-document-container-a',
                file: 'https://example.com/regenerated.docx',
                type: 'docx',
                signed: false
              }
            ]
          }
        })
      );
    });
    await waitFor(() =>
      expect(liveDocumentAccessor('form-robin').descriptor()?.target).toEqual({
        type: 'envelope',
        id: 'envelope-regenerated'
      })
    );
    expect(liveDocumentAccessor('form-robin').descriptor()?.editorId).not.toBe(
      first.editorId
    );
    view.unmount();
  });

  it('describes the editor in the first container when a step mounts two', async () => {
    const b = mount({ containerId: 'document-container-b' });
    const a = mount();
    await waitFor(() =>
      expect(liveDocumentAccessor('form-robin').descriptor()?.target.id).toBe(
        'envelope-document-container-a'
      )
    );
    a.unmount();
    await waitFor(() =>
      expect(liveDocumentAccessor('form-robin').descriptor()?.target.id).toBe(
        'envelope-document-container-b'
      )
    );
    b.unmount();
  });

  it('with no Robin host on the form, mounts nothing for Robin: no session, no card resolver, no undo route (review)', async () => {
    setRobinHost('form-robin', false);
    const view = mount();
    await waitFor(() => expect(mockLiveEditor).toBeDefined());
    const editor = mockLiveEditor;
    expect(cardResolverFor(editor)).toBeUndefined();
    expect(historyRouteFor(editor)).toBeUndefined();
    expect(liveDocumentAccessor('form-robin').descriptor()).toBeNull();
    // the Robin host mounting later mounts the document then, its session created at once
    act(() => setRobinHost('form-robin', true));
    await waitFor(() => expect(historyRouteFor(editor)).toBeDefined());
    expect(cardResolverFor(editor)).toBeDefined();
    view.unmount();
  });

  it('creates no session where Robin is off, or when the editor cannot be read', async () => {
    const off = mount({ assistantEnabled: false });
    await waitFor(() => expect(mockLiveEditor).toBeDefined());
    expect(liveDocumentAccessor('form-robin').descriptor()).toBeNull();
    off.unmount();
    delete OPEN_STATE.native;
    const debug = jest.spyOn(console, 'debug').mockImplementation(() => {});
    mockLiveEditor = undefined;
    const unreadable = mount();
    await waitFor(() => expect(mockLiveEditor).toBeDefined());
    // the session is created on first use; an unreadable editor leaves no document for Robin
    expect(liveDocumentAccessor('form-robin').descriptor()).toBeNull();
    expect(debug).toHaveBeenCalled();
    unreadable.unmount();
    debug.mockRestore();
  });
});
