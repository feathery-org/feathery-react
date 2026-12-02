import React, { useEffect, useState } from 'react';
import {
  DEL,
  INK,
  INK_2,
  INK_3,
  LINE,
  LINE_STRONG,
  MONO,
  PANEL,
  PAPER,
  btn
} from '../TrackedChangeGroups/styles';
import { FormulaCellState } from '../useFormulaCell';

interface Props {
  cell: FormulaCellState | null;
  onApply: (expression: string) => string | null;
  onOpenSettings: () => void;
  /** Lets the editor focus the formula when a calculated cell is double-clicked. */
  inputRef?: React.Ref<HTMLInputElement>;
}

// Excel's formula bar for the selected calculated cell: the cell itself stays
// locked in the document, and its formula is edited here instead.
export default function FormulaBar({
  cell,
  onApply,
  onOpenSettings,
  inputRef
}: Props) {
  const expression = cell?.occurrence.def.expression ?? '';
  const [draft, setDraft] = useState(expression);
  const [error, setError] = useState<string | null>(null);

  // A different cell, or the same cell after a recalculation, resets the draft.
  useEffect(() => {
    setDraft(expression);
    setError(null);
  }, [cell?.occurrence.tag, expression]);

  // Stays on screen with nothing selected, like Excel's, so selecting a cell
  // never shifts the page under the second click of a double-click.
  const label = cell
    ? cell.occurrence.def.options.label ?? cell.occurrence.name
    : '';
  const dirty = !!cell && draft.trim() !== expression;
  const apply = () => setError(onApply(draft));
  const reset = () => {
    setDraft(expression);
    setError(null);
  };

  return (
    <div
      css={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 8,
        padding: '6px 12px',
        borderBottom: `1px solid ${LINE}`,
        background: PANEL,
        fontSize: 13,
        color: INK
      }}
    >
      <span
        title={cell?.occurrence.name}
        css={{
          maxWidth: 160,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          padding: '3px 8px',
          border: `1px solid ${LINE_STRONG}`,
          borderRadius: 6,
          background: PAPER,
          fontFamily: MONO,
          fontSize: 12,
          color: INK_2
        }}
      >
        {label || '—'}
      </span>
      <span
        aria-hidden
        css={{
          fontStyle: 'italic',
          fontFamily: 'Georgia, serif',
          color: INK_3
        }}
      >
        fx
      </span>
      <span css={{ color: INK_3, fontFamily: MONO }}>=</span>
      <input
        ref={inputRef}
        aria-label='Formula'
        value={draft}
        disabled={!cell}
        placeholder='Select a calculated cell to see its formula'
        spellCheck={false}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            apply();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            reset();
          }
        }}
        css={{
          flex: 1,
          minWidth: 0,
          height: 28,
          padding: '0 8px',
          border: `1px solid ${error ? DEL : dirty ? INK_3 : LINE_STRONG}`,
          borderRadius: 6,
          background: PAPER,
          fontFamily: MONO,
          fontSize: 12.5,
          color: INK,
          outline: 'none'
        }}
      />
      {dirty ? (
        <>
          <button
            type='button'
            css={{ ...btn, flex: '0 0 auto', padding: '0 12px' }}
            onClick={apply}
          >
            Apply
          </button>
          <button
            type='button'
            css={{ ...btn, flex: '0 0 auto', padding: '0 12px' }}
            onClick={reset}
          >
            Cancel
          </button>
        </>
      ) : (
        <span css={{ fontFamily: MONO, fontSize: 12.5, color: INK_2 }}>
          {cell?.display}
        </span>
      )}
      <button
        type='button'
        css={{ ...btn, flex: '0 0 auto', padding: '0 12px' }}
        onClick={onOpenSettings}
      >
        Cell settings
      </button>
      {error && (
        <span
          role='alert'
          css={{
            flexBasis: '100%',
            color: DEL,
            fontSize: 12
          }}
        >
          {error}
        </span>
      )}
    </div>
  );
}
