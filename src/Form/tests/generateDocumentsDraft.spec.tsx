import { BrowserMod, GridMod } from './testMocks';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { JSForm } from '..';
import { setFormInternalState } from '../../utils/internalState';
import { ACTION_GENERATE_ENVELOPES } from '../../utils/elementActions';

jest.mock('../components/ActionToast/useEnvelopeGenerationToast', () => {
  const state = {
    currentEnvelopeGeneration: [],
    initializeEnvelopeGeneration: jest.fn(),
    updateEnvelopeGeneration: jest.fn(),
    showEnvelopeOutcome: jest.fn(),
    clearEnvelopeGeneration: jest.fn()
  };
  return { useEnvelopeGenerationToast: () => state, _spies: state };
});

// Keep pdf.js pending: these tests drive the review toolbar, not the PDFs.
jest.mock('../../elements/components/DocumentViewer/pdfjsLoader', () => ({
  loadPdfjs: jest.fn(() => new Promise(() => {}))
}));

beforeAll(() => {
  Object.assign(
    jest.requireMock('../../utils/document'),
    jest.requireActual('../../utils/document')
  );
});

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
  jest.restoreAllMocks();
  GridMod._spies.actions = [];
});

it('clears only the former container when generation falls back to PDF overlay', async () => {
  const win = BrowserMod.featheryWindow();
  win.__featheryDocxEditorDrafts = {
    'old-container': { envelopes: [{ id: 'old-deck' }] },
    'other-container': { envelopes: [{ id: 'other-deck' }] }
  };
  jest.spyOn(BrowserMod, 'featheryWindow').mockReturnValue(win);
  const id = 'overlay-fallback';
  render(<JSForm formId='f1' _internalId={id} />);
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.generateEnvelopeFlow
  )[1];
  // The real review viewer renders this payload, so it needs the documents
  // list even when the overlay has nothing to show.
  state.client.generateEnvelopes = jest.fn().mockResolvedValue({
    editor_mode: 'overlay',
    documents: [],
    envelopes: [],
    expires_at: '2999-01-01T00:00:00Z'
  });
  GridMod._spies.actions = [
    {
      type: ACTION_GENERATE_ENVELOPES,
      envelope_action: 'open_in_editor',
      editor_mode: 'old-container',
      documents: ['a', 'b']
    }
  ];
  fireEvent.click(screen.getByTestId('btn'));
  await waitFor(() =>
    expect(win.__featheryDocxEditorDrafts['old-container']).toEqual({
      containerId: 'old-container',
      documents: [],
      envelopes: []
    })
  );
  expect(win.__featheryDocxEditorDrafts['other-container']).toEqual({
    envelopes: [{ id: 'other-deck' }]
  });
    expect(win.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'feathery-docx-editor-refresh',
        detail: { containerId: 'old-container', documents: [], envelopes: [] }
      })
    );
  });

it('populates a Document Editor container and resolves immediately from generateEnvelopeFlow', async () => {
  const win = BrowserMod.featheryWindow();
  win.__featheryDocxEditorDrafts = {};
  jest.spyOn(BrowserMod, 'featheryWindow').mockReturnValue(win);
  const id = 'rule-editor-container';
  render(<JSForm formId='f1' _internalId={id} />);
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.generateEnvelopeFlow
  )[1];
  const response = {
    editor_mode: 'sg-doc-1',
    envelopes: [
      {
        id: 'env-docx-1',
        document: 'tpl-docx',
        file: 'https://example.com/proposal.docx',
        type: 'docx',
        signed: false
      }
    ]
  };
  state.client.generateEnvelopes = jest.fn().mockResolvedValue(response);
  const action = {
    type: ACTION_GENERATE_ENVELOPES,
    documents: ['tpl-docx'],
    envelope_action: 'open_in_editor',
    editor_mode: 'sg-doc-1',
    editor_toolbar_actions: ['sign', 'download'],
    sign_method: 'docusign'
  };

  await act(async () => {
    await expect(state.generateEnvelopeFlow!(action)).resolves.toEqual(
      response
    );
  });

  const expectedDetail = {
    containerId: 'sg-doc-1',
    documents: ['tpl-docx'],
    envelopes: response.envelopes,
    action,
    formKey: 'f1'
  };
  expect(win.__featheryDocxEditorDrafts['sg-doc-1']).toEqual(expectedDetail);
  expect(win.dispatchEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'feathery-docx-editor-refresh',
      detail: expectedDetail
    })
  );
  // Must not open the PDF review modal when the server honored the container.
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('falls back to the overlay review modal when the server overrides a rule container target', async () => {
  const win = BrowserMod.featheryWindow();
  win.__featheryDocxEditorDrafts = {
    'sg-doc-1': { envelopes: [{ id: 'stale-env' }] }
  };
  jest.spyOn(BrowserMod, 'featheryWindow').mockReturnValue(win);
  const id = 'rule-overlay-fallback';
  render(<JSForm formId='f1' _internalId={id} />);
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.generateEnvelopeFlow
  )[1];
  state.client.generateEnvelopes = jest.fn().mockResolvedValue({
    editor_mode: 'overlay',
    documents: [
      { type: 'form', pdf_url: 'http://x/a.pdf', envelope_id: 'env-pdf' }
    ],
    expires_at: '2999-01-01T00:00:00Z'
  });
  state.client.finalizeEnvelopeReview = jest
    .fn()
    .mockResolvedValue({ files: ['http://x/final.pdf'] });
  const action = {
    type: ACTION_GENERATE_ENVELOPES,
    documents: ['tpl-pdf'],
    envelope_action: 'open_in_editor',
    editor_mode: 'sg-doc-1',
    editor_toolbar_actions: ['download']
  };

  let flowPromise!: Promise<any>;
  await act(async () => {
    flowPromise = state.generateEnvelopeFlow!(action);
  });

  await waitFor(() =>
    expect(win.__featheryDocxEditorDrafts['sg-doc-1']).toEqual({
      containerId: 'sg-doc-1',
      documents: [],
      envelopes: []
    })
  );
  expect(win.dispatchEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'feathery-docx-editor-refresh',
      detail: { containerId: 'sg-doc-1', documents: [], envelopes: [] }
    })
  );
  // The review modal opens and settles the promise when completed.
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  await expect(flowPromise).resolves.toEqual({
    files: ['http://x/final.pdf'],
    reviewAction: 'download'
  });
});

it('pushes existing DOCX envelopes into a Document Editor container via openDocumentEditorFlow', async () => {
  const win = BrowserMod.featheryWindow();
  win.__featheryDocxEditorDrafts = {};
  jest.spyOn(BrowserMod, 'featheryWindow').mockReturnValue(win);
  const id = 'open-editor-existing-docx';
  render(<JSForm formId='f1' _internalId={id} />);
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.openDocumentEditorFlow
  )[1];
  state.client.generateEnvelopes = jest.fn();
  state.client.getEnvelope = jest.fn();

  const existingEnvelope = {
    id: 'env-existing-1',
    document: 'tpl-docx-1',
    key: 'Proposal',
    file: 'https://example.com/proposal.docx',
    type: 'docx',
    signed: false
  };
  const action = {
    type: ACTION_GENERATE_ENVELOPES,
    documents: [],
    envelope_action: 'open_in_editor',
    editor_mode: 'sg-doc-1',
    editor_toolbar_actions: ['download']
  };

  let result: any;
  await act(async () => {
    result = await state.openDocumentEditorFlow!({
      envelopes: [existingEnvelope],
      action
    });
  });

  expect(state.client.generateEnvelopes).not.toHaveBeenCalled();
  expect(state.client.getEnvelope).not.toHaveBeenCalled();
  expect(result).toEqual({
    envelopes: [existingEnvelope],
    files: ['https://example.com/proposal.docx'],
    editor_mode: 'sg-doc-1'
  });
  expect(win.__featheryDocxEditorDrafts['sg-doc-1']).toEqual({
    containerId: 'sg-doc-1',
    documents: ['tpl-docx-1'],
    envelopes: [existingEnvelope],
    action: { ...action, documents: ['tpl-docx-1'] },
    formKey: 'f1'
  });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('hydrates envelopeIds and documentIds in openDocumentEditorFlow', async () => {
  const win = BrowserMod.featheryWindow();
  win.__featheryDocxEditorDrafts = {};
  jest.spyOn(BrowserMod, 'featheryWindow').mockReturnValue(win);
  const id = 'open-editor-hydrate';
  render(<JSForm formId='f1' _internalId={id} />);
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.openDocumentEditorFlow
  )[1];
  const hydrated = {
    id: 'env-2',
    document: 'tpl-2',
    key: 'Deck',
    file: 'https://example.com/deck.pptx',
    type: 'pptx',
    signed: false
  };
  state.client.getEnvelope = jest.fn().mockResolvedValue(hydrated);
  state.client.getCurrentEnvelope = jest.fn().mockResolvedValue(hydrated);

  const action = {
    type: ACTION_GENERATE_ENVELOPES,
    documents: [],
    envelope_action: 'open_in_editor',
    editor_mode: 'sg-doc-1'
  };

  await act(async () => {
    await state.openDocumentEditorFlow!({
      envelopeIds: ['env-2'],
      action
    });
  });
  expect(state.client.getEnvelope).toHaveBeenCalledWith('env-2');
  expect(win.__featheryDocxEditorDrafts['sg-doc-1'].envelopes).toEqual([
    hydrated
  ]);

  await act(async () => {
    await state.openDocumentEditorFlow!({
      documentIds: ['tpl-2'],
      action: { ...action, documents: ['tpl-2'] }
    });
  });
  expect(state.client.getCurrentEnvelope).toHaveBeenCalledWith('tpl-2');
});

it('opens existing PDF envelopes in the overlay via openDocumentEditorFlow and rejects DOCX in overlay', async () => {
  const win = BrowserMod.featheryWindow();
  win.__featheryDocxEditorDrafts = {
    'sg-doc-1': { envelopes: [{ id: 'stale-docx' }] }
  };
  jest.spyOn(BrowserMod, 'featheryWindow').mockReturnValue(win);
  const id = 'open-editor-overlay-pdf';
  render(<JSForm formId='f1' _internalId={id} />);
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.openDocumentEditorFlow
  )[1];
  state.client.finalizeEnvelopeReview = jest
    .fn()
    .mockResolvedValue({ files: ['http://x/reviewed.pdf'] });

  await expect(
    state.openDocumentEditorFlow!({
      envelopes: [
        {
          id: 'env-docx',
          file: 'https://example.com/a.docx',
          type: 'docx',
          signed: false
        }
      ],
      action: {
        type: ACTION_GENERATE_ENVELOPES,
        documents: [],
        envelope_action: 'open_in_editor',
        editor_mode: 'overlay'
      }
    })
  ).rejects.toThrow(/only supports PDF envelopes/);

  let flowPromise!: Promise<any>;
  await act(async () => {
    flowPromise = state.openDocumentEditorFlow!({
      envelopes: [
        {
          id: 'env-pdf-1',
          file: 'http://x/existing.pdf',
          type: 'pdf',
          key: 'Existing PDF',
          signed: false
        }
      ],
      action: {
        type: ACTION_GENERATE_ENVELOPES,
        documents: [],
        envelope_action: 'open_in_editor',
        editor_mode: 'sg-doc-1',
        editor_toolbar_actions: ['download']
      }
    });
  });

  await waitFor(() =>
    expect(win.__featheryDocxEditorDrafts['sg-doc-1']).toEqual({
      containerId: 'sg-doc-1',
      documents: [],
      envelopes: []
    })
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  await expect(flowPromise).resolves.toEqual({
    files: ['http://x/reviewed.pdf'],
    reviewAction: 'download'
  });
});

it('sends the clicked button as the source element', async () => {
  const id = 'source-element';
  render(<JSForm formId='f1' _internalId={id} />);
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.generateEnvelopeFlow
  )[1];
  state.client.generateEnvelopes = jest
    .fn()
    .mockResolvedValue({ docusign_envelope_id: 'ds-1', status: 'sent' });
  GridMod._spies.actions = [
    {
      type: ACTION_GENERATE_ENVELOPES,
      documents: ['tpl-1'],
      envelope_action: 'sign',
      sign_method: 'docusign'
    }
  ];
  fireEvent.click(screen.getByTestId('btn'));
  await waitFor(() =>
    expect(state.client.generateEnvelopes).toHaveBeenCalledWith(
      expect.objectContaining({ source_element_id: 'b1' })
    )
  );
});

const toastSpies = () =>
  jest.requireMock('../components/ActionToast/useEnvelopeGenerationToast')
    ._spies;

it.each([
  [true, 'created', 'Saved as Draft'],
  [false, 'sent', 'Sent for Signature']
])(
  'reports the correct direct DocuSign outcome for draft=%s',
  async (draft, status, label) => {
    const id = `docusign-draft-${draft}`;
    render(<JSForm formId='f1' _internalId={id} />);
    await screen.findByTestId('btn');
    const state = (setFormInternalState as jest.Mock).mock.calls.find(
      ([formId, values]) => formId === id && values.generateEnvelopeFlow
    )[1];
    const result = { docusign_envelope_id: 'ds-1', status };
    state.client.generateEnvelopes = jest.fn().mockResolvedValue(result);
    const action = {
      documents: ['tpl-1'],
      envelope_action: 'sign',
      sign_method: 'docusign',
      draft
    };
    await act(async () => {
      await expect(state.generateEnvelopeFlow!(action)).resolves.toEqual(
        result
      );
    });
    expect(state.client.generateEnvelopes).toHaveBeenCalledWith(action);
    expect(
      jest.requireMock('../components/ActionToast/useEnvelopeGenerationToast')
        ._spies.showEnvelopeOutcome
    ).toHaveBeenCalledWith(expect.any(String), label, ['tpl-1']);
  }
);

it('runs document_review on Create Draft while the review screen stays open', async () => {
  const id = 'review-keep-open';
  const onDocumentReview = jest.fn();
  render(
    <JSForm formId='f1' _internalId={id} onDocumentReview={onDocumentReview} />
  );
  await screen.findByTestId('btn');
  const state = (setFormInternalState as jest.Mock).mock.calls.find(
    ([formId, values]) => formId === id && values.generateEnvelopeFlow
  )[1];
  state.client.generateEnvelopes = jest.fn().mockResolvedValue({
    documents: [
      { type: 'form', pdf_url: 'http://x/a.pdf', envelope_id: 'env-1' }
    ],
    signer_exclusions: [
      { email: 'client@example.com', excluded_envelope_ids: ['env-1'] }
    ],
    expires_at: '2999-01-01T00:00:00Z'
  });
  const draftResult = { docusign_envelope_id: 'ds-1', status: 'complete' };
  state.client.finalizeEnvelopeReview = jest
    .fn()
    .mockResolvedValue(draftResult);

  let flow: Promise<any> = Promise.resolve();
  await act(async () => {
    flow = state.generateEnvelopeFlow!({
      documents: ['tpl-1'],
      envelope_action: 'open_in_editor',
      editor_toolbar_actions: ['sign', 'draft'],
      editor_close_on_action: false,
      sign_method: 'docusign'
    });
  });
  const settled = jest.fn();
  flow.then(settled, settled);

  fireEvent.click(await screen.findByRole('button', { name: 'Create Draft' }));

  await waitFor(() =>
    expect(onDocumentReview).toHaveBeenCalledWith(
      expect.objectContaining({
        trigger: expect.objectContaining({
          action: 'draft',
          docusignEnvelopeId: 'ds-1'
        })
      })
    )
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()
  );
  expect(screen.getByRole('button', { name: 'Create Draft' })).toBeDisabled();
  expect(state.client.finalizeEnvelopeReview).toHaveBeenCalledWith(
    expect.any(Object),
    expect.objectContaining({
      draft: true,
      refreshDraft: false,
      signerExclusions: [
        { email: 'client@example.com', excluded_envelope_ids: ['env-1'] }
      ]
    })
  );
  expect(settled).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Back' }));

  await expect(flow).resolves.toEqual({
    ...draftResult,
    reviewAction: 'draft'
  });
});

describe('a kept-open review screen', () => {
  const reviewPayload = {
    documents: [
      { type: 'form', pdf_url: 'http://x/a.pdf', envelope_id: 'env-1' }
    ],
    expires_at: '2999-01-01T00:00:00Z'
  };
  const draftResult = { docusign_envelope_id: 'ds-1', status: 'complete' };
  const signResult = { docusign_envelope_id: 'ds-1', status: 'complete' };
  const downloadResult = { files: ['http://x/a.pdf'] };
  const keepOpenAction = {
    documents: ['tpl-1'],
    envelope_action: 'open_in_editor',
    editor_toolbar_actions: ['sign', 'draft', 'download'],
    editor_close_on_action: false,
    sign_method: 'docusign'
  };
  const button = (name: string) => screen.getByRole('button', { name });
  const press = async (name: string) => {
    fireEvent.click(button(name));
    await waitFor(() => expect(button('Back')).toBeEnabled());
  };

  const renderForm = async (id: string) => {
    render(<JSForm formId='f1' _internalId={id} />);
    await screen.findByTestId('btn');
    const state = (setFormInternalState as jest.Mock).mock.calls.find(
      ([formId, values]) => formId === id && values.generateEnvelopeFlow
    )[1];
    state.client.generateEnvelopes = jest.fn().mockResolvedValue(reviewPayload);
    state.client.finalizeEnvelopeReview = jest.fn(
      async (_: any, { envelopeAction, draft }: any) => {
        if (draft) return draftResult;
        return envelopeAction === 'sign' ? signResult : downloadResult;
      }
    );
    return state;
  };

  const openFromRule = async (state: any) => {
    let flow: Promise<any> = Promise.resolve();
    await act(async () => {
      flow = state.generateEnvelopeFlow!(keepOpenAction);
    });
    await screen.findByRole('button', { name: 'Create Draft' });
    // Boxed: an async function returning the promise would wait on it.
    return { flow };
  };

  it('resolves with the draft, not a later Download', async () => {
    const { flow } = await openFromRule(await renderForm('keep-open-download'));

    await press('Create Draft');
    await press('Download');
    fireEvent.click(button('Back'));

    await expect(flow).resolves.toEqual({
      ...draftResult,
      reviewAction: 'draft'
    });
  });

  it('resolves with a Sign that follows the draft', async () => {
    const { flow } = await openFromRule(await renderForm('keep-open-sign'));

    await press('Create Draft');
    await press('Send for signature');
    fireEvent.click(button('Back'));

    await expect(flow).resolves.toEqual({
      ...signResult,
      reviewAction: 'sign'
    });
  });

  it('reports a Sign held as a draft and keeps it editable', async () => {
    const state = await renderForm('keep-open-held-sign');
    const heldResult = { ...signResult, docusign_status: 'created' };
    state.client.finalizeEnvelopeReview.mockResolvedValue(heldResult);
    const { flow } = await openFromRule(state);

    await press('Send for signature');

    expect(toastSpies().showEnvelopeOutcome).toHaveBeenCalledWith(
      expect.any(String),
      'Saved as Draft',
      ['tpl-1']
    );
    expect(button('Send for signature')).toBeEnabled();
    expect(button('Create Draft')).toBeDisabled();
    fireEvent.click(button('Back'));
    await expect(flow).resolves.toEqual({
      ...heldResult,
      reviewAction: 'sign'
    });
  });

  it('lets the filler retry a close whose button flow failed', async () => {
    const onAction = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Flow failed'));
    const id = 'keep-open-flow-fails';
    render(<JSForm formId='f1' _internalId={id} onAction={onAction} />);
    await screen.findByTestId('btn');
    const state = (setFormInternalState as jest.Mock).mock.calls.find(
      ([formId, values]) => formId === id && values.generateEnvelopeFlow
    )[1];
    state.client.generateEnvelopes = jest.fn().mockResolvedValue(reviewPayload);
    state.client.finalizeEnvelopeReview = jest
      .fn()
      .mockResolvedValue(draftResult);
    GridMod._spies.actions = [
      { type: 'open_fuser_envelopes', ...keepOpenAction },
      { type: 'url', url: 'example.com/next', open_tab: true }
    ];
    GridMod._spies.submit = false;

    fireEvent.click(screen.getByTestId('btn'));
    await screen.findByRole('button', { name: 'Create Draft' });
    await press('Create Draft');
    fireEvent.click(button('Back'));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Flow failed')
    );
    expect(BrowserMod.openTab).not.toHaveBeenCalled();
    fireEvent.click(button('Back'));

    await waitFor(() =>
      expect(BrowserMod.openTab).toHaveBeenCalledWith(
        'https://example.com/next'
      )
    );
  });

  it('continues a button flow once on close', async () => {
    await renderForm('keep-open-button');
    GridMod._spies.actions = [
      { type: 'open_fuser_envelopes', ...keepOpenAction },
      { type: 'url', url: 'example.com/next', open_tab: true }
    ];
    GridMod._spies.submit = false;

    fireEvent.click(screen.getByTestId('btn'));
    await screen.findByRole('button', { name: 'Create Draft' });
    await press('Create Draft');
    fireEvent.click(button('Back'));
    fireEvent.click(button('Back'));
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => expect(BrowserMod.openTab).toHaveBeenCalledTimes(1));
    expect(BrowserMod.openTab).toHaveBeenCalledWith('https://example.com/next');
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    expect(BrowserMod.openTab).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ['Send for signature', 'created', 'Saved as Draft'],
  ['Send for signature', 'sent', 'Sent for Signature'],
  ['Send for signature', undefined, 'Sent for Signature'],
  ['Create Draft', 'sent', 'Sent for Signature'],
  ['Create Draft', undefined, 'Saved as Draft']
])(
  'labels a review-screen %s whose DocuSign status is %s',
  async (button, docusignStatus, label) => {
    const id = `button-${button}-${docusignStatus}`;
    render(<JSForm formId='f1' _internalId={id} />);
    await screen.findByTestId('btn');
    const state = (setFormInternalState as jest.Mock).mock.calls.find(
      ([formId, values]) => formId === id && values.generateEnvelopeFlow
    )[1];
    state.client.generateEnvelopes = jest.fn().mockResolvedValue({
      documents: [
        { type: 'form', pdf_url: 'http://x/a.pdf', envelope_id: 'env-1' }
      ],
      expires_at: '2999-01-01T00:00:00Z'
    });
    state.client.finalizeEnvelopeReview = jest.fn().mockResolvedValue({
      docusign_envelope_id: 'ds-1',
      status: 'complete',
      docusign_status: docusignStatus
    });
    GridMod._spies.actions = [
      {
        type: 'open_fuser_envelopes',
        documents: ['tpl-1'],
        envelope_action: 'open_in_editor',
        editor_toolbar_actions: ['sign', 'draft'],
        sign_method: 'docusign'
      }
    ];
    GridMod._spies.submit = false;

    fireEvent.click(screen.getByTestId('btn'));
    fireEvent.click(await screen.findByRole('button', { name: button }));

    await waitFor(() =>
      expect(toastSpies().showEnvelopeOutcome).toHaveBeenCalledWith(
        expect.any(String),
        label,
        ['tpl-1']
      )
    );
  }
);
