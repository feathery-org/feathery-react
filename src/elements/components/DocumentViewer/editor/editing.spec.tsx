import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import DocumentViewer from '../index';

// Pages never load here: these tests cover the panel, saving and the send gate.
jest.mock('../pdfjsLoader', () => ({
  loadPdfjs: jest.fn(() => new Promise(() => {}))
}));

const payload = {
  documents: [
    { type: 'form' as const, pdf_url: 'http://x/a.pdf', envelope_id: 'env-1' }
  ],
  expires_at: '2999-01-01T00:00:00Z'
};

const serverState = {
  documents: [
    {
      envelope_id: 'env-1',
      roles: [{ id: 'role-1', label: 'Client' }],
      annotated_fields: [
        {
          id: 'sig',
          type: 'signature',
          page: 0,
          x: 10,
          y: 10,
          width: 100,
          height: 30,
          required: true,
          signer_role: 'role-1',
          fixed: false,
          prefilled: false,
          value: ''
        }
      ]
    }
  ],
  signers: [
    {
      email: 'client@example.com',
      name: 'Client',
      roles: [{ envelope_id: 'env-1', role_id: 'role-1', builtin: false }]
    }
  ]
};

const renderViewer = (action: Record<string, any>, props = {}) => {
  const onSaveEdits = jest.fn().mockResolvedValue({});
  const onFinalize = jest.fn().mockResolvedValue({});
  render(
    <DocumentViewer
      payload={payload}
      action={{ editor_toolbar_actions: ['sign'], ...action }}
      setShow={jest.fn()}
      onComplete={jest.fn()}
      onFinalize={onFinalize}
      onLoadEdits={jest.fn().mockResolvedValue(serverState)}
      onSaveEdits={onSaveEdits}
      {...props}
    />
  );
  return { onSaveEdits, onFinalize };
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('DocumentViewer PDF editing', () => {
  it('saves signer corrections and holds Sign until the packet is sendable', async () => {
    const { onSaveEdits, onFinalize } = renderViewer({
      editor_allow_signer_editing: true
    });

    const email = await screen.findByLabelText('Email of Client');
    fireEvent.change(email, { target: { value: 'fixed@example.com' } });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(onSaveEdits).toHaveBeenCalledTimes(1);
    expect(onSaveEdits.mock.calls[0][0].signers[0].email).toBe(
      'fixed@example.com'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add signer' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign' }));
    });
    expect(onFinalize).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Before you send: Signer 2 needs an email/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Signer 2' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign' }));
    });
    expect(onFinalize).toHaveBeenCalledTimes(1);
  });

  it('loads the packet once, however often the opener re-renders', async () => {
    const onLoadEdits = jest.fn().mockResolvedValue(serverState);
    const props = {
      payload,
      action: { editor_allow_signer_editing: true },
      setShow: jest.fn(),
      onComplete: jest.fn()
    };
    const { rerender } = render(
      <DocumentViewer {...props} onLoadEdits={(ids) => onLoadEdits(ids)} />
    );
    const email = await screen.findByLabelText('Email of Client');
    fireEvent.change(email, { target: { value: 'unsaved@example.com' } });

    rerender(
      <DocumentViewer {...props} onLoadEdits={(ids) => onLoadEdits(ids)} />
    );
    await act(async () => {});

    expect(onLoadEdits).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Email of Client')).toHaveValue(
      'unsaved@example.com'
    );
  });

  it('shows signers as a legend only when the builder allows no editing', async () => {
    renderViewer({});

    expect(await screen.findByText('Client')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email of Client')).not.toBeInTheDocument();
    expect(screen.queryByText('Add a field')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add signer' })).toBeNull();
  });

  it('offers the palette with field editing on', async () => {
    renderViewer({ editor_allow_field_editing: true });
    expect(await screen.findByText('Add a field')).toBeInTheDocument();
  });

  it('lets read only override both switches', async () => {
    renderViewer({
      editor_read_only: true,
      editor_allow_field_editing: true,
      editor_allow_signer_editing: true
    });
    expect(await screen.findByText('Client')).toBeInTheDocument();
    expect(screen.queryByText('Add a field')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Email of Client')).not.toBeInTheDocument();
  });
});
