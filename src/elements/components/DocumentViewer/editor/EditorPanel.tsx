import React from 'react';
import { color, fontSize, radius } from '../tokens';
import { secondaryButtonCss } from '../buttonStyles';
import { FIELD_DRAG_TYPE, FieldColor } from './FieldLayer';
import {
  ADDABLE_FIELD_TYPES,
  AddableFieldType,
  canPrefill,
  EditorField,
  PacketSigner,
  removalBlocker,
  ReviewState,
  SendProblems,
  signerFields,
  signerLabel
} from './state';

export const EDITOR_PANEL_WIDTH = 288;

const PALETTE_LABEL: Record<AddableFieldType, string> = {
  signature: 'Signature',
  date: 'Date',
  text: 'Text',
  checkbox: 'Checkbox'
};

const sectionCss = {
  padding: '14px 16px',
  borderBottom: `1px solid ${color.border}`
} as const;

const headingCss = {
  margin: '0 0 10px',
  color: color.textMuted,
  fontSize: fontSize.xs,
  fontWeight: 600,
  letterSpacing: '0.06em',
  textTransform: 'uppercase'
} as const;

const inputCss = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '6px 8px',
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  backgroundColor: color.surface,
  color: color.text,
  font: 'inherit',
  fontSize: fontSize.md,
  '&:focus-visible': { outline: `2px solid ${color.accent}`, outlineOffset: 0 },
  '&:disabled': { backgroundColor: color.surfaceHover, color: color.textMuted }
} as const;

const smallButtonCss = {
  ...secondaryButtonCss,
  padding: '5px 10px',
  fontSize: fontSize.md
} as const;

export interface SelectedField {
  envelopeId: string;
  field: EditorField;
}

interface EditorPanelProps {
  state: ReviewState;
  selected: SelectedField | null;
  problems: SendProblems;
  colorOfSigner: (index: number) => FieldColor;
  canEditFields: boolean;
  canEditSigners: boolean;
  // A signer can't be given a checkbox to tick through DocuSign.
  signerCheckboxes: boolean;
  locked: boolean;
  onAddField: (type: AddableFieldType) => void;
  onPlacing: (placing: boolean) => void;
  onFieldChange: (patch: Partial<EditorField>) => void;
  onAssign: (signerKey: string | null) => void;
  onDeleteField: () => void;
  onAddSigner: () => void;
  onSignerChange: (
    key: string,
    patch: Partial<Pick<PacketSigner, 'email' | 'name'>>
  ) => void;
  onRemoveSigner: (key: string) => void;
  onSignerJump: (signer: PacketSigner) => void;
}

/** Everything a reviewer does beside the pages: add a field, adjust the
 * selected one, and see or correct who signs. The signer list is also the
 * legend for the page colors, so it shows even when nothing is editable. */
export default function EditorPanel({
  state,
  selected,
  problems,
  colorOfSigner,
  canEditFields,
  canEditSigners,
  signerCheckboxes,
  locked,
  onAddField,
  onPlacing,
  onFieldChange,
  onAssign,
  onDeleteField,
  onAddSigner,
  onSignerChange,
  onRemoveSigner,
  onSignerJump
}: EditorPanelProps) {
  const field = selected?.field ?? null;
  const assignedKey =
    field && selected && !field.prefilled
      ? state.signers.find((signer) =>
          signer.roles.some(
            (role) =>
              role.envelope_id === selected.envelopeId &&
              role.role_id === field.signer_role
          )
        )?.key ?? ''
      : '';
  const reviewerOption =
    field && canPrefill(field.type) && !field.fixed && canEditFields;
  const signerOption =
    field && (field.type !== 'checkbox' || signerCheckboxes || field.fixed);

  return (
    <aside
      aria-label='Fields and signers'
      css={{
        flex: 'none',
        width: EDITOR_PANEL_WIDTH,
        overflowY: 'auto',
        backgroundColor: color.surface,
        borderLeft: `1px solid ${color.border}`,
        color: color.text,
        fontSize: fontSize.md
      }}
    >
      {canEditFields && (
        <section css={sectionCss}>
          <h2 css={headingCss}>Add a field</h2>
          <div
            css={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}
          >
            {ADDABLE_FIELD_TYPES.map((type) => (
              <button
                key={type}
                type='button'
                draggable={!locked}
                disabled={locked}
                title='Click to add to the current page, or drag onto a page'
                onClick={() => onAddField(type)}
                onDragStart={(e) => {
                  e.dataTransfer.setData(FIELD_DRAG_TYPE, type);
                  e.dataTransfer.effectAllowed = 'copy';
                  onPlacing(true);
                }}
                onDragEnd={() => onPlacing(false)}
                css={{ ...smallButtonCss, cursor: locked ? 'default' : 'grab' }}
              >
                {PALETTE_LABEL[type]}
              </button>
            ))}
          </div>
        </section>
      )}

      {field && (canEditFields || canEditSigners) && (
        <section css={sectionCss}>
          <h2 css={headingCss}>Selected field</h2>
          <label css={{ display: 'block', marginBottom: 10 }}>
            <span css={{ display: 'block', marginBottom: 4 }}>
              Filled in by
            </span>
            <select
              value={field.prefilled ? '__reviewer' : assignedKey}
              disabled={locked}
              onChange={(e) =>
                onAssign(
                  e.target.value === '__reviewer' ? null : e.target.value
                )
              }
              css={inputCss}
            >
              {reviewerOption && <option value='__reviewer'>Me, now</option>}
              {!field.prefilled && !assignedKey && (
                <option value=''>Unassigned</option>
              )}
              {signerOption &&
                state.signers.map((signer, index) => (
                  <option key={signer.key} value={signer.key}>
                    {signerLabel(signer, index)}
                  </option>
                ))}
            </select>
          </label>
          {!field.prefilled && (
            <label css={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type='checkbox'
                checked={field.required}
                disabled={locked}
                onChange={(e) => onFieldChange({ required: e.target.checked })}
              />
              Required
            </label>
          )}
          {field.fixed ? (
            <p css={{ margin: '10px 0 0', color: color.textMuted }}>
              This field is part of the PDF, so it can't be moved or deleted.
            </p>
          ) : (
            canEditFields && (
              <button
                type='button'
                disabled={locked}
                onClick={onDeleteField}
                css={{
                  ...smallButtonCss,
                  marginTop: 12,
                  color: color.errorText
                }}
              >
                Delete field
              </button>
            )
          )}
        </section>
      )}

      <section css={sectionCss}>
        <h2 css={headingCss}>Signers</h2>
        {!state.signers.length && (
          <p css={{ margin: 0, color: color.textMuted }}>No signers yet.</p>
        )}
        <ul css={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {state.signers.map((signer, index) => {
            const tint = colorOfSigner(index);
            const count = signerFields(state, signer).length;
            const blocker = removalBlocker(state, signer);
            const label = signerLabel(signer, index);
            return (
              <li key={signer.key} css={{ marginBottom: 12 }}>
                <div
                  css={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 6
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
                      backgroundColor: tint.fill,
                      border: `1px solid ${tint.border}`
                    }}
                  />
                  <button
                    type='button'
                    disabled={!count}
                    title={`Go to the next field for ${label}`}
                    onClick={() => onSignerJump(signer)}
                    css={{
                      flex: 1,
                      minWidth: 0,
                      padding: 0,
                      border: 'none',
                      background: 'none',
                      color: 'inherit',
                      font: 'inherit',
                      fontWeight: 500,
                      textAlign: 'left',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      cursor: count ? 'pointer' : 'default'
                    }}
                  >
                    {label}
                    <span css={{ marginLeft: 6, color: color.textMuted }}>
                      {count} {count === 1 ? 'field' : 'fields'}
                    </span>
                  </button>
                  {canEditSigners && (
                    <button
                      type='button'
                      aria-label={`Remove ${label}`}
                      title={blocker || `Remove ${label}`}
                      disabled={locked || !!blocker}
                      onClick={() => onRemoveSigner(signer.key)}
                      css={{ ...smallButtonCss, padding: '2px 8px' }}
                    >
                      ×
                    </button>
                  )}
                </div>
                {canEditSigners && (
                  <div css={{ display: 'grid', gap: 6 }}>
                    <input
                      aria-label={`Name of ${label}`}
                      placeholder='Name'
                      value={signer.name}
                      maxLength={100}
                      disabled={locked}
                      onChange={(e) =>
                        onSignerChange(signer.key, { name: e.target.value })
                      }
                      css={inputCss}
                    />
                    <input
                      aria-label={`Email of ${label}`}
                      type='email'
                      placeholder={signer.self ? 'Signs here' : 'Email'}
                      value={signer.email}
                      disabled={locked}
                      onChange={(e) =>
                        onSignerChange(signer.key, { email: e.target.value })
                      }
                      css={inputCss}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {canEditSigners && (
          <button
            type='button'
            disabled={locked}
            onClick={onAddSigner}
            css={smallButtonCss}
          >
            Add signer
          </button>
        )}
      </section>

      {!!(problems.blocking.length + problems.warnings.length) && (
        <section css={sectionCss} aria-live='polite'>
          <h2 css={headingCss}>Before you send</h2>
          <ul css={{ margin: 0, paddingLeft: 18 }}>
            {problems.blocking.map((message) => (
              <li key={message} css={{ color: color.errorText }}>
                {message}
              </li>
            ))}
            {problems.warnings.map((message) => (
              <li key={message} css={{ color: color.textMuted }}>
                {message}
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
