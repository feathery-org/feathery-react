import React, { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import DocumentsPanel from './DocumentsPanel';
import { ViewerDocument } from '../index';
import { SigningRecipient } from '../SigningTags';

function Panel({
  documents,
  signers = [],
  visibilitySigners = [],
  visibilityStale = false,
  onNavigate = jest.fn()
}: {
  documents: ViewerDocument[];
  signers?: SigningRecipient[];
  visibilitySigners?: number[];
  visibilityStale?: boolean;
  onNavigate?: (pdfUrl: string, pageIndex: number) => void;
}) {
  const [viewAs, setViewAs] = useState<number | null>(null);
  return (
    <DocumentsPanel
      documents={documents}
      signers={signers}
      visibilitySigners={visibilitySigners}
      visibilityStale={visibilityStale}
      viewAs={viewAs}
      onViewAs={setViewAs}
      onNavigate={onNavigate}
    />
  );
}

it('lists forms and navigates on click', () => {
  const onNavigate = jest.fn();
  render(
    <Panel
      documents={[{ type: 'form', pdf_url: 'u1', name: 'Form A' }]}
      onNavigate={onNavigate}
    />
  );
  fireEvent.click(screen.getByText('Form A'));
  expect(onNavigate).toHaveBeenCalledWith('u1', 0);
});

it('renders nothing when there are no forms', () => {
  const { container } = render(<Panel documents={[]} />);
  expect(container).toBeEmptyDOMElement();
});

describe('recipient visibility', () => {
  // The Witness signs on paper, so DocuSign never delivers to them
  const signers = [
    { name: 'Client' },
    { name: 'Witness' },
    { name: 'Advisor' }
  ];
  const documents: ViewerDocument[] = [
    { type: 'form', pdf_url: 'u1', name: 'Agreement', visible_to: [0, 2] },
    { type: 'form', pdf_url: 'u2', name: 'Internal', visible_to: [] },
    { type: 'form', pdf_url: 'u3', name: 'Advisor only', visible_to: [2] }
  ];

  it('lists who can open each document and flags one nobody can', () => {
    render(
      <Panel
        documents={documents}
        signers={signers}
        visibilitySigners={[0, 2]}
      />
    );
    expect(screen.getByText('Visible to Client, Advisor')).toBeInTheDocument();
    expect(screen.getByText('Hidden from all signers')).toBeInTheDocument();
  });

  it('shows one recipient’s access when viewing as them', () => {
    render(
      <Panel
        documents={documents}
        signers={signers}
        visibilitySigners={[0, 2]}
      />
    );
    const picker = screen.getByLabelText('View access as');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['All recipients', 'Client', 'Advisor']);
    fireEvent.change(picker, { target: { value: '0' } });
    expect(screen.getAllByText('Visible')).toHaveLength(1);
    expect(screen.getAllByText('Hidden')).toHaveLength(2);
    expect(screen.queryByText(/Visible to/)).toBeNull();
  });

  it('shows nothing extra without visibility or DocuSign recipients', () => {
    render(
      <>
        <Panel
          documents={[{ type: 'form', pdf_url: 'u1', name: 'Form A' }]}
          signers={signers}
          visibilitySigners={[0, 2]}
        />
        <Panel documents={documents} signers={signers} />
      </>
    );
    expect(screen.queryByLabelText('View access as')).toBeNull();
    expect(screen.queryByText(/Visible|Hidden/)).toBeNull();
  });

  it('numbers same-named signers', () => {
    render(
      <Panel
        documents={documents}
        signers={[{ name: 'Sam' }, { name: 'Witness' }, { name: 'Sam' }]}
        visibilitySigners={[0, 2]}
      />
    );
    expect(
      screen.getByText('Visible to Sam (Signer 1), Sam (Signer 3)')
    ).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('View access as')).getByText(
        'Sam (Signer 3)'
      )
    ).toBeInTheDocument();
  });

  it('withdraws access once the reviewer has edited', () => {
    render(
      <Panel
        documents={documents}
        signers={signers}
        visibilitySigners={[0, 2]}
        visibilityStale
      />
    );
    expect(screen.getByText(/Your edits may change/)).toBeInTheDocument();
    expect(screen.queryByLabelText('View access as')).toBeNull();
    expect(screen.queryByText(/Visible|Hidden/)).toBeNull();
  });
});
