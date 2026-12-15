import React from 'react';
import { ViewerDocument } from '../index';
import { SigningRecipient, signerIdentity } from '../SigningTags';
import { color, fontSize, radius } from '../tokens';

interface DocumentsPanelProps {
  documents: ViewerDocument[];
  signers: SigningRecipient[];
  // Positions in `signers` that visibility applies to
  visibilitySigners: number[];
  // Edits can drop tabs at send, so the access worked out at generation may not hold
  visibilityStale: boolean;
  viewAs: number | null;
  onViewAs: (signer: number | null) => void;
  onNavigate: (pdfUrl: string, pageIndex: number) => void;
}

const ALL_RECIPIENTS = '';

export default function DocumentsPanel({
  documents,
  signers,
  visibilitySigners,
  visibilityStale,
  viewAs,
  onViewAs,
  onNavigate
}: DocumentsPanelProps) {
  const forms = documents.filter((doc) => doc.type === 'form');
  if (forms.length === 0) return null;
  // An older backend, or one that couldn't work visibility out, sends none
  const knowsVisibility =
    visibilitySigners.length > 0 &&
    forms.some((doc) => Array.isArray(doc.visible_to));
  const showsVisibility = knowsVisibility && !visibilityStale;
  const label = (signer: number) => distinctSignerName(signers, signer);
  const viewer =
    viewAs !== null && visibilitySigners.includes(viewAs) ? viewAs : null;

  return (
    <div css={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 2 }}>
      {knowsVisibility && visibilityStale && (
        <p role='status' css={staleCss}>
          Your edits may change who can open these documents. DocuSign applies
          the final access when you send.
        </p>
      )}
      {showsVisibility && (
        <label css={labelCss}>
          View access as
          <select
            value={viewer === null ? ALL_RECIPIENTS : String(viewer)}
            onChange={(event) =>
              onViewAs(
                event.target.value === ALL_RECIPIENTS
                  ? null
                  : Number(event.target.value)
              )
            }
            css={selectCss}
          >
            <option value={ALL_RECIPIENTS}>All recipients</option>
            {visibilitySigners.map((signer) => (
              <option key={signer} value={String(signer)}>
                {label(signer)}
              </option>
            ))}
          </select>
        </label>
      )}
      {forms.map((doc) => {
        const visibleTo = showsVisibility ? doc.visible_to : null;
        const hiddenFromViewer =
          viewer !== null && visibleTo && !visibleTo.includes(viewer);
        return (
          <button
            key={doc.pdf_url}
            type='button'
            onClick={() => onNavigate(doc.pdf_url, 0)}
            css={rowButtonCss}
          >
            {/* Dim only the title so the Hidden badge stays readable */}
            <span css={{ ...nameCss, opacity: hiddenFromViewer ? 0.55 : 1 }}>
              {doc.name}
            </span>
            {visibleTo && (
              <Visibility
                visibleTo={visibleTo}
                signers={signers}
                viewer={viewer}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

// Signers whose labels still match get their number too, so access can't be confused
function distinctSignerName(signers: SigningRecipient[], signer: number) {
  const label = signerIdentity(signers, signer).label;
  const key = label.toLowerCase();
  const repeated = signers.some(
    (_, other) =>
      other !== signer &&
      signerIdentity(signers, other).label.toLowerCase() === key
  );
  return repeated ? `${label} (Signer ${signer + 1})` : label;
}

function Visibility({
  visibleTo,
  signers,
  viewer
}: {
  visibleTo: number[];
  signers: SigningRecipient[];
  viewer: number | null;
}) {
  if (viewer !== null) {
    const visible = visibleTo.includes(viewer);
    return (
      <span
        css={{
          ...badgeCss,
          color: visible ? color.successText : color.textMuted,
          backgroundColor: visible ? color.successBg : color.surfaceHover
        }}
      >
        {visible ? 'Visible' : 'Hidden'}
      </span>
    );
  }
  if (visibleTo.length === 0) {
    return (
      <span
        css={{
          ...badgeCss,
          color: color.errorText,
          backgroundColor: color.errorBg
        }}
      >
        Hidden from all signers
      </span>
    );
  }
  return (
    <span css={visibleToCss}>
      Visible to{' '}
      {visibleTo
        .map((signer) => distinctSignerName(signers, signer))
        .join(', ')}
    </span>
  );
}

const rowButtonCss = {
  border: 'none',
  background: 'transparent',
  textAlign: 'left' as const,
  cursor: 'pointer',
  fontSize: fontSize.md,
  padding: '8px 10px',
  borderRadius: radius.sm,
  color: color.text,
  display: 'flex',
  flexDirection: 'column' as const,
  alignItems: 'flex-start',
  gap: 4,
  '&:hover': { backgroundColor: color.surfaceHover, color: color.accent }
};

const nameCss = {
  maxWidth: '100%',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap' as const
};

const visibleToCss = {
  fontSize: fontSize.sm,
  color: color.textMuted,
  overflowWrap: 'anywhere' as const
};

const badgeCss = {
  fontSize: fontSize.xs,
  fontWeight: 600,
  padding: '1px 6px',
  borderRadius: radius.pill
};

const staleCss = {
  margin: 0,
  padding: '4px 10px 8px',
  fontSize: fontSize.sm,
  color: color.textMuted
};

const labelCss = {
  display: 'flex',
  flexDirection: 'column' as const,
  gap: 4,
  padding: '4px 10px 8px',
  fontSize: fontSize.sm,
  color: color.textMuted
};

const selectCss = {
  fontSize: fontSize.md,
  padding: '4px 6px',
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  backgroundColor: color.surface,
  color: color.text
};
