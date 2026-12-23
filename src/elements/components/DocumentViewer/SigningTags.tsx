import React from 'react';
import { color, fontSize, radius } from './tokens';

export type SigningTagType =
  | 'sign_here'
  | 'initial_here'
  | 'date_signed'
  | 'date'
  | 'text'
  | 'checkbox'
  | 'radio';

/** Where a DocuSign recipient signs, initials, is dated or fills in a field on
 * a page: a box in pdf points from the page's top left, as the backend's
 * signing preview emits it. A date has no width of its own — it is as wide as
 * its label. */
export interface SigningTag {
  type: SigningTagType;
  // Position of the recipient in the payload's `signers`.
  signer: number;
  // 0-based page within the document.
  page: number;
  x: number;
  y: number;
  width: number | null;
  height: number;
}

export interface SigningRecipient {
  name: string | null;
  email?: string | null;
}

interface SignerColor {
  fill: string;
  border: string;
}

// One per recipient, in recipient order, cycling past the last. Light fills
// with a darker edge of the same hue, the way DocuSign tints its own tags.
// On the page the fill is see-through, so a tag never hides what it covers.
// shortcut: a 7th recipient reuses the 1st's color; the hover title tells them apart.
const SIGNER_COLORS: SignerColor[] = [
  { fill: '#bfe6f7', border: '#1a9ed9' },
  { fill: '#b9edd3', border: '#17a567' },
  { fill: '#ffe9a6', border: '#d19a00' },
  { fill: '#f9c9d8', border: '#d4477b' },
  { fill: '#dccff8', border: '#7a5ad6' },
  { fill: '#ffd6b3', border: '#dc7a1e' }
];

export const signerColor = (signer: number): SignerColor =>
  SIGNER_COLORS[signer % SIGNER_COLORS.length];

const TAG_FILL_ALPHA = '99';
const SIGNER_ATTR = 'data-signing-signer';

/** Moves to a recipient's next tag under `container` after `after` (the tag
 * returned last time), in reading order and wrapping at the end, and returns
 * it; null when they have none. Pages that render later join the order. */
export function focusNextSignerTag(
  container: HTMLElement,
  signer: number,
  after: HTMLElement | null,
  smooth: boolean
): HTMLElement | null {
  const tags = Array.from(
    container.querySelectorAll<HTMLElement>(`[${SIGNER_ATTR}="${signer}"]`)
  )
    .map((el) => ({ el, rect: el.getBoundingClientRect() }))
    .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)
    .map(({ el }) => el);
  if (!tags.length) return null;
  // A tag that has since unmounted isn't found, which starts over at the top.
  const el = tags[(tags.indexOf(after as HTMLElement) + 1) % tags.length];
  el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
  el.focus({ preventScroll: true });
  return el;
}

const TAG_LABEL: Record<SigningTagType, string> = {
  sign_here: 'Sign',
  initial_here: 'Initial',
  date_signed: 'Date Signed',
  date: 'Date',
  text: 'Text',
  checkbox: 'Checkbox',
  radio: 'Radio'
};

// Tags on a line of text sit label-first in a row; a tick box or radio is too
// small for a label, so it is a bare colored mark.
const INLINE_TYPES: SigningTagType[] = ['date_signed', 'date', 'text'];
const MARK_TYPES: SigningTagType[] = ['checkbox', 'radio'];
// A field under these is a live widget the filler can still prefill, so its
// tag lets clicks through rather than covering it.
const FILLABLE_TYPES: SigningTagType[] = ['text', 'checkbox', 'radio'];

const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap'
} as const;

// A nameless recipient goes by their email, so it isn't repeated beside it.
export const signerIdentity = (signers: SigningRecipient[], signer: number) => {
  const { name, email } = signers[signer] ?? {};
  const primary = name || email || `Signer ${signer + 1}`;
  const secondary = name && email ? email : null;
  return {
    primary,
    secondary,
    label: secondary ? `${primary} (${secondary})` : primary
  };
};

const PenIcon = ({ size }: { size: number }) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 24 24'
    fill='none'
    stroke='currentColor'
    strokeWidth={2}
    strokeLinecap='round'
    strokeLinejoin='round'
    aria-hidden='true'
  >
    <path d='M4 20h16' />
    <path d='M14.5 4.5l3 3L9 16l-4 1 1-4 8.5-8.5z' />
  </svg>
);

interface SigningTagLayerProps {
  tags: SigningTag[];
  signers: SigningRecipient[];
  // CSS pixels per pdf point for the page the layer covers.
  scale: number;
}

/** The DocuSign tags of one page, drawn over it the way DocuSign's own sender
 * view shows them. Sits above the form widgets: a field a tag covers is one
 * DocuSign fills in, so it isn't the filler's to edit here. */
export function SigningTagLayer({
  tags,
  signers,
  scale
}: SigningTagLayerProps) {
  return (
    <div css={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {tags.map((tag) => {
        const { fill, border } = signerColor(tag.signer);
        const height = tag.height * scale;
        const isInline = INLINE_TYPES.includes(tag.type);
        const isMark = MARK_TYPES.includes(tag.type);
        const label = `${TAG_LABEL[tag.type]}: ${
          signerIdentity(signers, tag.signer).label
        }`;
        return (
          <div
            key={`${tag.signer}-${tag.type}-${tag.x}-${tag.y}`}
            role='img'
            // The title names the tag for screen readers and on hover.
            title={label}
            tabIndex={-1}
            data-signing-tag={tag.type}
            data-signing-signer={tag.signer}
            css={{
              position: 'absolute',
              left: tag.x * scale,
              top: tag.y * scale,
              width: tag.width === null ? undefined : tag.width * scale,
              height,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: isInline ? 'row' : 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: isInline ? `0 ${height * 0.35}px` : 0,
              backgroundColor: `${fill}${TAG_FILL_ALPHA}`,
              border: `1px solid ${border}`,
              borderRadius: tag.type === 'radio' ? '50%' : 3,
              outline: 'none',
              '&:focus': { boxShadow: `0 0 0 3px ${border}` },
              color: color.text,
              fontFamily: 'Arial, Helvetica, sans-serif',
              fontSize: isInline ? Math.min(height * 0.68, 13) : height * 0.22,
              lineHeight: 1,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              pointerEvents: FILLABLE_TYPES.includes(tag.type)
                ? 'none'
                : 'auto',
              cursor: 'default',
              userSelect: 'none'
            }}
          >
            {!isMark && TAG_LABEL[tag.type]}
            {(tag.type === 'sign_here' || tag.type === 'initial_here') && (
              <PenIcon size={height * 0.45} />
            )}
          </div>
        );
      })}
    </div>
  );
}

interface SignerLegendProps {
  signers: SigningRecipient[];
  tags: SigningTag[];
  // Pressing a recipient steps to their next tag.
  onJump: (signer: number) => void;
}

/** Which color is which recipient, and a way through each one's tags. Lists
 * only recipients with a tag somewhere in the packet, keeping each one's own
 * color. */
export function SignerLegend({ signers, tags, onJump }: SignerLegendProps) {
  const counts: Record<number, number> = {};
  tags.forEach((tag) => {
    counts[tag.signer] = (counts[tag.signer] ?? 0) + 1;
  });
  const tagged = Object.keys(counts)
    .map(Number)
    .sort((a, b) => a - b);
  if (!tagged.length) return null;
  return (
    <ul
      aria-label='Signers'
      // Capped so many wrapped signers scroll here instead of hiding the PDF.
      css={{
        flex: 'none',
        maxHeight: '25vh',
        overflowY: 'auto',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '4px 8px',
        margin: 0,
        padding: '6px 24px',
        listStyle: 'none',
        backgroundColor: color.surface,
        borderBottom: `1px solid ${color.border}`,
        color: color.text,
        fontSize: fontSize.md
      }}
    >
      <li css={{ color: color.textMuted, fontSize: fontSize.sm }}>Signers</li>
      {tagged.map((signer) => {
        const { fill, border } = signerColor(signer);
        const { primary, secondary, label } = signerIdentity(signers, signer);
        return (
          // Shrinkable, so on a phone a long email wraps instead of pushing
          // the count out of view.
          <li key={signer} css={{ minWidth: 0, maxWidth: '100%' }}>
            <button
              type='button'
              title={`Go to the next field for ${label}`}
              onClick={() => onJump(signer)}
              css={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                maxWidth: '100%',
                padding: '4px 8px',
                border: '1px solid transparent',
                borderRadius: radius.sm,
                background: 'none',
                color: 'inherit',
                font: 'inherit',
                cursor: 'pointer',
                '&:hover': { backgroundColor: color.surfaceHover },
                '&:focus-visible': { borderColor: border, outline: 'none' }
              }}
            >
              <span
                aria-hidden='true'
                css={{
                  flex: 'none',
                  width: 12,
                  height: 12,
                  boxSizing: 'border-box',
                  borderRadius: radius.sm / 2,
                  backgroundColor: fill,
                  border: `1px solid ${border}`
                }}
              />
              <span
                css={{
                  minWidth: 0,
                  overflowWrap: 'anywhere',
                  textAlign: 'left'
                }}
              >
                {primary}
                {secondary && (
                  <span
                    css={{
                      marginLeft: 6,
                      color: color.textMuted,
                      fontSize: fontSize.sm
                    }}
                  >
                    {secondary}
                  </span>
                )}
              </span>
              <span
                css={{
                  flex: 'none',
                  color: color.textMuted,
                  fontSize: fontSize.sm
                }}
              >
                {counts[signer]}
                <span css={VISUALLY_HIDDEN}>
                  {counts[signer] === 1 ? ' field' : ' fields'}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
