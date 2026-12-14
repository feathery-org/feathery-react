import React from 'react';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor
} from '@testing-library/react';
import DocumentViewer from './index';
import { featheryDoc } from '../../../utils/browser';

// Fillable-field persistence: the filler's edits to the PDF's own AcroForm
// widgets are saved to the envelope before finalize runs.

jest.mock('./pdfjsLoader', () => ({
  loadPdfjs: jest.fn(),
  PDFJS_STANDARD_FONT_DATA_URL: 'http://x/fonts/'
}));
const { loadPdfjs } = jest.requireMock('./pdfjsLoader');

const page = {
  getViewport: () => ({
    width: 600,
    height: 800,
    scale: 1,
    clone: () => ({ width: 600, height: 800, scale: 1 })
  }),
  getAnnotations: async () => [],
  render: () => ({ promise: Promise.resolve(), cancel: () => undefined })
};

// One mock pdfProxy per pdf_url, exposing the same annotationStorage contract
// the viewer relies on: onSetModified fires on the first widget edit and
// saveDocument() resets the modified flag in a finally — on failure too, as
// pdf.js's real save does. `failNextSave` makes the next saveDocument() reject.
const makePdfProxy = () => {
  const storage: any = {
    onSetModified: null,
    onResetModified: null
  };
  let nextSaveError: Error | null = null;
  const proxy: any = {
    numPages: 1,
    annotationStorage: storage,
    getPage: async () => page,
    saveDocument: jest.fn(async () => {
      try {
        if (nextSaveError) {
          const error = nextSaveError;
          nextSaveError = null;
          throw error;
        }
        return new Uint8Array([37, 80, 68, 70]); // %PDF
      } finally {
        storage.onResetModified?.();
      }
    }),
    failNextSave: (error: Error) => {
      nextSaveError = error;
    },
    cleanup: () => undefined,
    destroy: () => undefined
  };
  return proxy;
};

// Constructed once per rendered page by the editable viewer; a read-only
// viewer never mounts it. Renders one text widget that writes the filler's
// input into annotationStorage, as pdf.js's own widget listener does.
const AnnotationLayer = jest.fn(({ div, annotationStorage }: any) => ({
  render: () => {
    const widget = featheryDoc().createElement('input');
    widget.addEventListener('input', () => annotationStorage.onSetModified());
    div.append(widget);
    return Promise.resolve();
  }
}));

const setupPdfjs = (proxies: Record<string, any>) => {
  loadPdfjs.mockResolvedValue({
    getDocument: ({ url }: { url: string }) => ({
      promise: Promise.resolve(proxies[url])
    }),
    AnnotationMode: { ENABLE: 1, ENABLE_FORMS: 2, ENABLE_STORAGE: 3 },
    AnnotationLayer
  });
};

const payload = {
  documents: [
    { type: 'form' as const, pdf_url: 'http://x/a.pdf', envelope_id: 'env-1' },
    { type: 'form' as const, pdf_url: 'http://x/b.pdf', envelope_id: 'env-2' }
  ],
  expires_at: '2999-01-01T00:00:00Z'
};
const action = {
  envelope_action: 'open_in_editor',
  editor_toolbar_actions: ['download']
};

afterEach(() => {
  jest.clearAllMocks();
});

const renderViewer = (proxies: Record<string, any>, overrides: any = {}) => {
  setupPdfjs(proxies);
  const onFinalize = jest.fn().mockResolvedValue({ files: ['out.pdf'] });
  const onSaveEnvelopeFile = jest.fn().mockResolvedValue({ id: 'env-1' });
  const { unmount } = render(
    <DocumentViewer
      payload={payload}
      action={action}
      setShow={jest.fn()}
      onComplete={jest.fn()}
      onFinalize={onFinalize}
      onSaveEnvelopeFile={onSaveEnvelopeFile}
      {...overrides}
    />
  );
  return { onFinalize, onSaveEnvelopeFile, unmount };
};

// The storage hooks are assigned in onDocLoad, so waiting for them is how we
// know the documents finished loading.
const waitForLoad = async (...proxies: any[]) => {
  await waitFor(() =>
    proxies.forEach((p) =>
      expect(p.annotationStorage.onSetModified).toBeInstanceOf(Function)
    )
  );
};

// A click while the toolbar is still busy from the prior action is
// swallowed by the disabled button, so wait for it to go idle first.
const waitForIdleToolbar = async () => {
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled()
  );
};

const widgetOf = (pdfUrl: string) =>
  featheryDoc().querySelector(`[data-pdf-url="${pdfUrl}"] input`);

// The filler types into a document's widget, which writes its storage.
const editDocument = async (pdfUrl: string) => {
  await waitFor(() => expect(widgetOf(pdfUrl)).not.toBeNull());
  fireEvent.input(widgetOf(pdfUrl) as Element);
};

it('does not save a document that only pdf.js wrote while rendering', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const onDirtyChange = jest.fn();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    { onDirtyChange }
  );
  await waitForLoad(proxyA, proxyB);

  // A prefilled radio group's render writes storage with no edit.
  proxyA.annotationStorage.onSetModified();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));

  expect(proxyA.saveDocument).not.toHaveBeenCalled();
  expect(onSaveEnvelopeFile).not.toHaveBeenCalled();
  expect(onDirtyChange).not.toHaveBeenCalledWith(true);
});

it('clears the dirty state for an edit event that left storage unchanged', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const onDirtyChange = jest.fn();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    { onDirtyChange }
  );
  await waitForLoad(proxyA, proxyB);

  // A change event the widget's storage listener never saw.
  await waitFor(() => expect(widgetOf('http://x/a.pdf')).not.toBeNull());
  fireEvent.change(widgetOf('http://x/a.pdf') as Element);
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);

  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));

  expect(onSaveEnvelopeFile).not.toHaveBeenCalled();
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});

it('saves only the edited documents to their envelopes before finalizing', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer({
    'http://x/a.pdf': proxyA,
    'http://x/b.pdf': proxyB
  });
  await waitForLoad(proxyA, proxyB);

  // The filler edits a widget in document A only.
  await editDocument('http://x/a.pdf');

  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));

  expect(proxyA.saveDocument).toHaveBeenCalledTimes(1);
  expect(proxyB.saveDocument).not.toHaveBeenCalled();
  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1);
  const [envelopeId, blob] = onSaveEnvelopeFile.mock.calls[0];
  expect(envelopeId).toBe('env-1');
  expect(blob.type).toBe('application/pdf');
  // The edited file must be persisted before finalize acts on the envelope.
  expect(onSaveEnvelopeFile.mock.invocationCallOrder[0]).toBeLessThan(
    onFinalize.mock.invocationCallOrder[0]
  );
});

it('does not save anything when no fields were edited', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer({
    'http://x/a.pdf': proxyA,
    'http://x/b.pdf': proxyB
  });
  await waitForLoad(proxyA, proxyB);

  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));

  expect(onSaveEnvelopeFile).not.toHaveBeenCalled();
  expect(proxyA.saveDocument).not.toHaveBeenCalled();
});

it('does not re-save an already-saved document on a second toolbar action', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer({
    'http://x/a.pdf': proxyA,
    'http://x/b.pdf': proxyB
  });
  await waitForLoad(proxyA, proxyB);

  await editDocument('http://x/a.pdf');
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));
  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1);

  // Nothing changed since the save, so the next action skips the upload.
  await waitForIdleToolbar();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(2));
  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1);
});

it('surfaces a save failure, skips finalize, and retries the save on the next attempt', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer({
    'http://x/a.pdf': proxyA,
    'http://x/b.pdf': proxyB
  });
  await waitForLoad(proxyA, proxyB);

  await editDocument('http://x/a.pdf');
  onSaveEnvelopeFile.mockRejectedValueOnce(new Error('Document save failed'));

  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Document save failed'
  );
  expect(onFinalize).not.toHaveBeenCalled();

  // saveDocument() reset the modified flag, but the failed upload must leave
  // the document dirty so retrying the action saves it again.
  await waitForIdleToolbar();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));
  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(2);
  expect(
    onSaveEnvelopeFile.mock.calls.every(
      ([envelopeId]) => envelopeId === 'env-1'
    )
  ).toBe(true);
});

it('hands the host a save that rejects and stays dirty when it fails', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  let beforeReplace: () => Promise<unknown> = async () => undefined;
  const onDirtyChange = jest.fn();
  const { onSaveEnvelopeFile } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    {
      onDirtyChange,
      onBeforeReplaceReady: (save: any) => {
        if (save) beforeReplace = save;
      }
    }
  );
  await waitForLoad(proxyA, proxyB);

  await editDocument('http://x/a.pdf');
  onSaveEnvelopeFile.mockRejectedValueOnce(new Error('Document save failed'));

  await expect(beforeReplace()).rejects.toThrow('Document save failed');
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);

  await beforeReplace();
  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(2);
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});

it('queues a second save behind the first and keeps an edit made mid-save', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  let beforeReplace: () => Promise<unknown> = async () => undefined;
  const onDirtyChange = jest.fn();
  const { onSaveEnvelopeFile } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    {
      onDirtyChange,
      onBeforeReplaceReady: (save: any) => {
        if (save) beforeReplace = save;
      }
    }
  );
  await waitForLoad(proxyA, proxyB);
  await editDocument('http://x/a.pdf');
  let finishUpload: () => void = () => undefined;
  onSaveEnvelopeFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishUpload = () => resolve({ id: 'env-1' });
      })
  );

  const first = beforeReplace();
  await waitFor(() => expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1));
  // pdf.js already flagged the doc modified, so this edit fires no storage hook.
  fireEvent.change(widgetOf('http://x/a.pdf') as Element);
  const second = beforeReplace();
  finishUpload();
  await Promise.all([first, second]);

  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(2);
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});

it('keeps saving before a replace until no edit landed mid-save', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  let beforeReplace: () => Promise<unknown> = async () => undefined;
  const onDirtyChange = jest.fn();
  const { onSaveEnvelopeFile } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    {
      onDirtyChange,
      onBeforeReplaceReady: (save: any) => {
        if (save) beforeReplace = save;
      }
    }
  );
  await waitForLoad(proxyA, proxyB);
  await editDocument('http://x/a.pdf');
  let finishUpload: () => void = () => undefined;
  onSaveEnvelopeFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishUpload = () => resolve({ id: 'env-1' });
      })
  );

  // One call, as the host makes before swapping the documents out.
  const replace = beforeReplace();
  await waitFor(() => expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1));
  fireEvent.change(widgetOf('http://x/a.pdf') as Element);
  finishUpload();
  await replace;

  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(2);
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});

it('leaves the host clean when a save settles after unmount', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  let beforeReplace: () => Promise<unknown> = async () => undefined;
  const onDirtyChange = jest.fn();
  const { onSaveEnvelopeFile, unmount } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    {
      onDirtyChange,
      onBeforeReplaceReady: (save: any) => {
        if (save) beforeReplace = save;
      }
    }
  );
  await waitForLoad(proxyA, proxyB);
  await editDocument('http://x/a.pdf');
  let failUpload: () => void = () => undefined;
  onSaveEnvelopeFile.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        failUpload = () => reject(new Error('Document save failed'));
      })
  );

  const save = beforeReplace();
  await waitFor(() => expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1));
  unmount();
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  failUpload();
  await expect(save).rejects.toThrow('Document save failed');

  // The failed save would otherwise re-mark the gone container dirty.
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
});

it('re-saves on the next attempt when saveDocument() itself fails', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer({
    'http://x/a.pdf': proxyA,
    'http://x/b.pdf': proxyB
  });
  await waitForLoad(proxyA, proxyB);

  await editDocument('http://x/a.pdf');
  proxyA.failNextSave(new Error('Worker crashed'));

  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Worker crashed');
  expect(onSaveEnvelopeFile).not.toHaveBeenCalled();
  expect(onFinalize).not.toHaveBeenCalled();

  // pdf.js reset the modified flag even though the save rejected. The doc
  // must still count as dirty, or the retry would finalize the unedited file.
  await waitForIdleToolbar();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));
  expect(proxyA.saveDocument).toHaveBeenCalledTimes(2);
  expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1);
  expect(onSaveEnvelopeFile.mock.calls[0][0]).toBe('env-1');
});

it('freezes the form widgets while a save/finalize is in flight', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  let releaseSave: (value: any) => void = () => undefined;
  const onSaveEnvelopeFile = jest.fn(
    () => new Promise((resolve) => (releaseSave = resolve))
  );
  const { onFinalize } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    { onSaveEnvelopeFile }
  );
  await waitForLoad(proxyA, proxyB);
  const widgetLayers = () =>
    Array.from(featheryDoc().querySelectorAll('.annotationLayer'));
  await waitFor(() => expect(widgetLayers()).toHaveLength(2));
  await waitFor(() => expect(AnnotationLayer).toHaveBeenCalledTimes(2));
  widgetLayers().forEach((layer) => expect(layer).not.toHaveAttribute('inert'));

  await editDocument('http://x/a.pdf');
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1));

  // An edit made now would never re-mark the doc dirty (pdf.js only fires
  // onSetModified on a false→true flip), so every page's widgets go inert.
  widgetLayers().forEach((layer) => expect(layer).toHaveAttribute('inert'));

  releaseSave({ id: 'env-1' });
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));
  await waitForIdleToolbar();
  // inert is cleared by a useEffect on inputLocked (DocumentCanvas), which
  // flushes a tick after finalize resolves - poll for it rather than asserting
  // synchronously, or the check flakes under parallel-worker CPU load.
  await waitFor(() =>
    widgetLayers().forEach((layer) =>
      expect(layer).not.toHaveAttribute('inert')
    )
  );
});

it('blocks Escape and Back while a save/finalize is in flight', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  // Keep the action in flight until we release it, so the viewer stays busy.
  let releaseSave: (value: any) => void = () => undefined;
  const onSaveEnvelopeFile = jest.fn(
    () => new Promise((resolve) => (releaseSave = resolve))
  );
  const setShow = jest.fn();
  const { onFinalize } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    { onSaveEnvelopeFile, setShow }
  );
  await waitForLoad(proxyA, proxyB);

  await editDocument('http://x/a.pdf');
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1));

  // Closing now would hide the viewer while the action's side effect still
  // completes invisibly in the background — both close paths must be inert.
  expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
  fireEvent.keyDown(featheryDoc(), { key: 'Escape' });
  expect(setShow).not.toHaveBeenCalled();

  releaseSave({ id: 'env-1' });
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));

  // Idle again: Escape closes as usual.
  await waitForIdleToolbar();
  fireEvent.keyDown(featheryDoc(), { key: 'Escape' });
  expect(setShow).toHaveBeenCalledWith(false);
});

it('finalizes without saving when onSaveEnvelopeFile is not provided', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const { onFinalize } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    { onSaveEnvelopeFile: undefined }
  );
  await waitForLoad(proxyA, proxyB);

  await editDocument('http://x/a.pdf');
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));
  expect(proxyA.saveDocument).not.toHaveBeenCalled();
});

it('shows the documents read-only when the action sets editor_read_only', async () => {
  const proxyA = makePdfProxy();
  const proxyB = makePdfProxy();
  const { onFinalize, onSaveEnvelopeFile } = renderViewer(
    { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
    { action: { ...action, editor_read_only: true } }
  );
  await waitForLoad(proxyA, proxyB);

  // Nothing can dirty a read-only viewer; even a flagged doc is never saved.
  proxyA.annotationStorage.onSetModified();
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(onFinalize).toHaveBeenCalledTimes(1));
  expect(proxyA.saveDocument).not.toHaveBeenCalled();
  expect(onSaveEnvelopeFile).not.toHaveBeenCalled();
  // The live form layer was never mounted (the freeze test above shows the
  // editable viewer constructs one per page), so there is nothing to edit.
  expect(AnnotationLayer).not.toHaveBeenCalled();
});

describe('with editor_close_on_action false', () => {
  const keepOpenAction = {
    envelope_action: 'open_in_editor',
    editor_toolbar_actions: ['sign', 'draft', 'download'],
    sign_method: 'docusign',
    editor_close_on_action: false
  };
  const button = (name: string) => screen.getByRole('button', { name });
  const press = async (name: string) => {
    fireEvent.click(button(name));
    await waitFor(() => expect(button('Back')).toBeEnabled());
  };
  // Widgets render in document order: a.pdf's first.
  const widgetA = () =>
    featheryDoc().querySelector('.annotationLayer input') as HTMLInputElement;
  const edit = () => fireEvent.input(widgetA(), { target: { value: 'x' } });

  const renderKeepOpen = async () => {
    const proxyA = makePdfProxy();
    const proxyB = makePdfProxy();
    const viewer = renderViewer(
      { 'http://x/a.pdf': proxyA, 'http://x/b.pdf': proxyB },
      { action: keepOpenAction }
    );
    viewer.onFinalize.mockResolvedValue({ status: 'created' });
    await waitForLoad(proxyA, proxyB);
    await waitFor(() => expect(widgetA()).toBeInstanceOf(HTMLInputElement));
    return { ...viewer, proxyA };
  };

  it('re-enables Create Draft only after an edit and then refreshes the draft', async () => {
    const { onFinalize, onSaveEnvelopeFile } = await renderKeepOpen();

    edit();
    await press('Create Draft');
    expect(onFinalize).toHaveBeenLastCalledWith(
      expect.objectContaining({ draft: true, refreshDraft: false })
    );
    expect(button('Create Draft')).toBeDisabled();

    // Download saves nothing to the DocuSign draft, so it stays current.
    await press('Download');
    expect(button('Create Draft')).toBeDisabled();

    edit();
    expect(button('Create Draft')).toBeEnabled();
    await press('Create Draft');

    expect(onFinalize).toHaveBeenLastCalledWith(
      expect.objectContaining({ draft: true, refreshDraft: true })
    );
    expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(2);
    expect(button('Create Draft')).toBeDisabled();
  });

  it('refreshes the draft when Sign follows edits made after it', async () => {
    const { onFinalize } = await renderKeepOpen();

    await press('Create Draft');
    edit();
    await press('Send for signature');

    expect(onFinalize).toHaveBeenLastCalledWith(
      expect.objectContaining({
        envelopeAction: 'sign',
        draft: false,
        refreshDraft: true
      })
    );
  });

  it('ignores storage writes that pdf.js makes while rendering', async () => {
    const { onFinalize, proxyA } = await renderKeepOpen();

    await press('Create Draft');
    // A prefilled radio group's render unchecks the siblings in storage,
    // which flips the modified flag with no edit from the filler.
    act(() => proxyA.annotationStorage.onSetModified());
    expect(button('Create Draft')).toBeDisabled();
    await press('Send for signature');
    expect(onFinalize).toHaveBeenLastCalledWith(
      expect.objectContaining({ envelopeAction: 'sign', refreshDraft: false })
    );
  });

  it('counts a checkbox or radio change as an edit', async () => {
    await renderKeepOpen();

    await press('Create Draft');
    fireEvent.change(widgetA());

    expect(button('Create Draft')).toBeEnabled();
  });

  it('refreshes the next draft when the first one failed to report back', async () => {
    const { onFinalize } = await renderKeepOpen();
    onFinalize.mockRejectedValueOnce(new Error('Network error'));

    await press('Create Draft');
    expect(screen.getByRole('alert')).toHaveTextContent('Network error');
    expect(button('Create Draft')).toBeEnabled();
    edit();
    await press('Create Draft');

    expect(onFinalize).toHaveBeenLastCalledWith(
      expect.objectContaining({ draft: true, refreshDraft: true })
    );
  });

  it('keeps the documents editable after a Sign held as a draft', async () => {
    const { onFinalize, onSaveEnvelopeFile } = await renderKeepOpen();
    onFinalize.mockResolvedValue({
      status: 'complete',
      docusign_status: 'created'
    });

    await press('Send for signature');
    expect(button('Send for signature')).toBeEnabled();
    expect(button('Create Draft')).toBeDisabled();
    Array.from(featheryDoc().querySelectorAll('.annotationLayer')).forEach(
      (layer) => expect(layer).not.toHaveAttribute('inert')
    );
    edit();
    expect(button('Create Draft')).toBeEnabled();
    await press('Send for signature');

    expect(onFinalize).toHaveBeenLastCalledWith(
      expect.objectContaining({ envelopeAction: 'sign', refreshDraft: true })
    );
    expect(onSaveEnvelopeFile).toHaveBeenCalledTimes(1);
  });

  it('does not refresh on Sign when nothing changed since the draft', async () => {
    const { onFinalize } = await renderKeepOpen();

    await press('Create Draft');
    await press('Send for signature');

    expect(onFinalize).toHaveBeenLastCalledWith(
      expect.objectContaining({ draft: false, refreshDraft: false })
    );
  });

  it('locks the form widgets once the documents are sent', async () => {
    await renderKeepOpen();
    const widgetLayers = () =>
      Array.from(featheryDoc().querySelectorAll('.annotationLayer'));
    await waitFor(() => expect(AnnotationLayer).toHaveBeenCalledTimes(2));

    await press('Send for signature');

    widgetLayers().forEach((layer) => expect(layer).toHaveAttribute('inert'));
    expect(button('Download')).toBeEnabled();
  });

  it('does not re-save documents after they are sent', async () => {
    const { onSaveEnvelopeFile, proxyA } = await renderKeepOpen();

    await press('Send for signature');
    act(() => proxyA.annotationStorage.onSetModified());
    await press('Download');

    expect(onSaveEnvelopeFile).not.toHaveBeenCalled();
  });
});
