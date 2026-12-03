import React, { ReactNode, useEffect, useState } from 'react';
import {
  ACCENT_LINE,
  ACCENT_WASH,
  DEL,
  INK,
  INK_2,
  INK_3,
  LINE,
  LINE_STRONG,
  MONO,
  PANEL_2,
  PAPER,
  btn
} from '../TrackedChangeGroups/styles';
import { FieldType } from '../bindings/core/tagDsl';
import { renderDisplay } from '../bindings/core/valueTypes';
import { FormulaCellState } from '../useFormulaCell';

type FormatKind = 'currency' | 'percent' | 'decimal' | 'integer';

const FORMAT_OPTIONS: { kind: FormatKind; label: string }[] = [
  { kind: 'currency', label: '$' },
  { kind: 'percent', label: '%' },
  { kind: 'decimal', label: '1.00' },
  { kind: 'integer', label: '1' }
];

const CURRENCIES = ['USD', 'EUR', 'GBP'];
const SAMPLE = '1234.5';

function scaleOf(fieldType: FieldType) {
  return fieldType.kind === 'currency' || fieldType.kind === 'decimal'
    ? fieldType.scale
    : 2;
}

function withKind(current: FieldType, kind: FormatKind): FieldType {
  const scale = scaleOf(current);
  if (kind === 'currency')
    return {
      kind,
      currency: current.kind === 'currency' ? current.currency : 'USD',
      scale
    };
  if (kind === 'decimal') return { kind, scale };
  return { kind };
}

function previewOf(fieldType: FieldType) {
  try {
    return renderDisplay(
      fieldType,
      fieldType.kind === 'percent' ? '0.085' : SAMPLE
    );
  } catch {
    return '';
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section css={{ padding: '14px 16px', borderBottom: `1px solid ${LINE}` }}>
      <h3
        css={{
          margin: '0 0 10px',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: INK_3
        }}
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

const segment = (active: boolean) => ({
  flex: 1,
  height: 30,
  border: 'none',
  borderRight: `1px solid ${LINE_STRONG}`,
  '&:last-of-type': { borderRight: 'none' },
  background: active ? INK : PAPER,
  color: active ? PAPER : INK_2,
  fontFamily: MONO,
  fontSize: 12,
  cursor: 'pointer',
  '&:hover': active ? {} : { background: PANEL_2 }
});

const row = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  fontSize: 13,
  color: INK_2
};

interface Props {
  cell: FormulaCellState | null;
  onApplyExpression: (expression: string) => string | null;
  onApplyFormat: (fieldType: FieldType, wholeColumn: boolean) => string | null;
}

export default function CellPanel({
  cell,
  onApplyExpression,
  onApplyFormat
}: Props) {
  const expression = cell?.occurrence.def.expression ?? '';
  const [draft, setDraft] = useState(expression);
  const [wholeColumn, setWholeColumn] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(expression);
    setError(null);
  }, [cell?.occurrence.tag, expression]);

  if (!cell) {
    return (
      <div css={{ padding: 20, fontSize: 13, color: INK_3, lineHeight: 1.5 }}>
        Click a calculated cell in a table to edit its formula and number
        format.
      </div>
    );
  }

  const { def } = cell.occurrence;
  const { fieldType } = def;
  const formatKind = fieldType.kind as FormatKind;
  const hasScale =
    fieldType.kind === 'currency' || fieldType.kind === 'decimal';
  const edited = expression !== cell.originalExpression;
  const applyFormat = (next: FieldType) =>
    setError(onApplyFormat(next, wholeColumn && cell.columnSize > 1));
  const applyExpression = (next: string) => setError(onApplyExpression(next));

  return (
    <div css={{ height: '100%', overflowY: 'auto', background: PAPER }}>
      <div css={{ padding: '14px 16px', borderBottom: `1px solid ${LINE}` }}>
        <div
          css={{
            fontFamily: MONO,
            fontSize: 13,
            fontWeight: 600,
            color: INK,
            wordBreak: 'break-all'
          }}
        >
          {def.options.label ?? cell.occurrence.name}
        </div>
        <div css={{ marginTop: 4, fontSize: 20, fontWeight: 600, color: INK }}>
          {cell.display}
        </div>
        <div css={{ marginTop: 6, display: 'flex', gap: 6 }}>
          <span
            css={{
              fontSize: 11,
              padding: '2px 8px',
              borderRadius: 999,
              background: ACCENT_WASH,
              boxShadow: `inset 0 0 0 1px ${ACCENT_LINE}`,
              color: INK_2
            }}
          >
            Calculated
          </span>
          {edited && (
            <span
              css={{
                fontSize: 11,
                padding: '2px 8px',
                borderRadius: 999,
                background: 'rgba(138, 90, 14, 0.13)',
                color: '#8a5a0e'
              }}
            >
              Formula edited
            </span>
          )}
        </div>
      </div>

      {error && (
        <div
          role='alert'
          css={{ padding: '10px 16px', fontSize: 12, color: DEL }}
        >
          {error}
        </div>
      )}

      <Section title='Formula'>
        <textarea
          aria-label='Formula'
          value={draft}
          rows={3}
          spellCheck={false}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              applyExpression(draft);
            }
          }}
          css={{
            width: '100%',
            boxSizing: 'border-box',
            padding: 8,
            border: `1px solid ${LINE_STRONG}`,
            borderRadius: 6,
            fontFamily: MONO,
            fontSize: 12.5,
            color: INK,
            resize: 'vertical',
            outline: 'none'
          }}
        />
        <div css={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button
            type='button'
            css={btn}
            disabled={draft.trim() === expression}
            onClick={() => applyExpression(draft)}
          >
            Apply formula
          </button>
          {edited && (
            <button
              type='button'
              css={btn}
              onClick={() => applyExpression(cell.originalExpression)}
            >
              Reset to original
            </button>
          )}
        </div>
        {edited && (
          <div css={{ marginTop: 8, fontSize: 12, color: INK_3 }}>
            Original:{' '}
            <code css={{ fontFamily: MONO }}>{cell.originalExpression}</code>
          </div>
        )}
      </Section>

      <Section title='Format'>
        <div
          css={{
            display: 'flex',
            overflow: 'hidden',
            border: `1px solid ${LINE_STRONG}`,
            borderRadius: 6
          }}
        >
          {FORMAT_OPTIONS.map(({ kind, label }) => (
            <button
              key={kind}
              type='button'
              aria-pressed={formatKind === kind}
              css={segment(formatKind === kind)}
              onClick={() => applyFormat(withKind(fieldType, kind))}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          css={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            marginTop: 14
          }}
        >
          {hasScale && (
            <div css={row}>
              Decimal places
              <span css={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type='button'
                  aria-label='Fewer decimal places'
                  css={{ ...btn, flex: '0 0 auto', width: 27 }}
                  disabled={fieldType.scale === 0}
                  onClick={() =>
                    applyFormat({ ...fieldType, scale: fieldType.scale - 1 })
                  }
                >
                  −
                </button>
                <span
                  css={{ width: 16, textAlign: 'center', fontFamily: MONO }}
                >
                  {fieldType.scale}
                </span>
                <button
                  type='button'
                  aria-label='More decimal places'
                  css={{ ...btn, flex: '0 0 auto', width: 27 }}
                  disabled={fieldType.scale === 4}
                  onClick={() =>
                    applyFormat({ ...fieldType, scale: fieldType.scale + 1 })
                  }
                >
                  +
                </button>
              </span>
            </div>
          )}

          {fieldType.kind === 'currency' && (
            <label css={row}>
              Currency
              <select
                value={fieldType.currency}
                onChange={(event) =>
                  applyFormat({ ...fieldType, currency: event.target.value })
                }
                css={{
                  height: 28,
                  padding: '0 6px',
                  border: `1px solid ${LINE_STRONG}`,
                  borderRadius: 6,
                  background: PAPER,
                  fontSize: 13
                }}
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div
            css={{
              ...row,
              padding: '8px 10px',
              borderRadius: 6,
              background: PANEL_2
            }}
          >
            <span css={{ color: INK_3 }}>Preview</span>
            <span css={{ fontFamily: MONO, color: INK }}>
              {previewOf(fieldType)}
            </span>
          </div>

          {cell.columnSize > 1 && (
            <label css={{ ...row, justifyContent: 'flex-start', gap: 8 }}>
              <input
                type='checkbox'
                checked={wholeColumn}
                onChange={(event) => setWholeColumn(event.target.checked)}
              />
              Apply to all {cell.columnSize} rows in this column
            </label>
          )}
        </div>
      </Section>

      <Section title='Syntax'>
        <ul
          css={{
            margin: 0,
            paddingLeft: 16,
            fontSize: 12,
            lineHeight: 1.7,
            color: INK_2,
            '& code': { fontFamily: MONO }
          }}
        >
          <li>
            <code>mul(quantity, unit_cost)</code> multiplies
          </li>
          <li>
            <code>sum(costs.line_total)</code> totals a column
          </li>
          <li>
            <code>sub(subtotal, discount)</code> subtracts
          </li>
          <li>
            <code>sum(E2:E7)</code> or <code>sum(E2:end)</code> uses cell
            positions; drag across cells while editing to pick one
          </li>
          <li>
            <code>sum(A2:A9, D2:D9, G2:G9)</code> adds several columns
          </li>
          <li>
            <code>summary!B3</code> reads another table
          </li>
          <li>
            Cell positions follow rows and columns you add or remove, as in
            Excel; a new line item copies its row&apos;s formula, and{' '}
            <code>$C$2</code> keeps a reference fixed when it is copied
          </li>
        </ul>
      </Section>
    </div>
  );
}
