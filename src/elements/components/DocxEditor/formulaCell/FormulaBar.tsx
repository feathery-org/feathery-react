import React, { useEffect, useRef, useState } from 'react';
import {
  DEL,
  INK,
  INK_2,
  INK_3,
  LINE,
  LINE_STRONG,
  CARD_SHADOW,
  MONO,
  PANEL,
  PAPER,
  btn
} from '../TrackedChangeGroups/styles';
import { FormulaCellState, FormulaPick } from '../useFormulaCell';
import { insertReference } from '../bindings/rangeReference';
import { FormulaReference } from '../bindings/formulaHighlights';

const TEXT = {
  boxSizing: 'border-box' as const,
  height: 28,
  padding: '0 8px',
  fontFamily: MONO,
  fontSize: 12.5,
  lineHeight: '28px',
  letterSpacing: 'normal'
};

// The draft with each reference in its highlight color, Excel style.
function segments(draft: string, references: FormulaReference[]) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const reference of references) {
    if (reference.start < at || reference.end > draft.length) continue;
    out.push(draft.slice(at, reference.start));
    out.push(
      <span
        key={reference.start}
        style={{ color: reference.color, fontWeight: 600 }}
      >
        {draft.slice(reference.start, reference.end)}
      </span>
    );
    at = reference.end;
  }
  out.push(draft.slice(at));
  return out;
}

interface Props {
  cell: FormulaCellState | null;
  onApply: (expression: string) => string | null;
  onOpenSettings: () => void;
  /** Lets the editor focus the formula when a calculated cell is double-clicked. */
  inputRef: React.RefObject<HTMLInputElement | null>;
  pick: FormulaPick | null;
  /** On while the formula is being edited, so dragging across cells picks a range. */
  onPickingChange: (on: boolean) => void;
  /** References in the draft, colored to match their outlines on the page. */
  references: FormulaReference[];
  onDraftChange: (draft: string) => void;
}

// Excel's formula bar for the selected calculated cell: the cell itself stays
// locked in the document, and its formula is edited here instead.
export default function FormulaBar({
  cell,
  onApply,
  onOpenSettings,
  inputRef,
  pick,
  onPickingChange,
  references,
  onDraftChange
}: Props) {
  const expression = cell?.occurrence.def.expression ?? '';
  const [draft, setDraft] = useState(expression);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // The input's caret survives the click into the document that picks a range.
  const caretRef = useRef(0);
  // The span the current drag inserted, replaced as the drag grows.
  const pendingRef = useRef<{
    dragId: number;
    start: number;
    end: number;
  } | null>(null);

  const stopEditing = () => {
    setEditing(false);
    pendingRef.current = null;
    onPickingChange(false);
  };

  // A different cell, or the same cell after a recalculation, resets the draft.
  useEffect(() => {
    setDraft(expression);
    setError(null);
    stopEditing();
  }, [cell?.occurrence.tag, expression]);

  useEffect(() => {
    if (!pick || !editing) return;
    const pending = pendingRef.current;
    const replace = pending && pending.dragId === pick.dragId ? pending : null;
    setDraft((current) => {
      const next = insertReference(
        current,
        Math.min(caretRef.current, current.length),
        pick.reference,
        replace
      );
      pendingRef.current = {
        dragId: pick.dragId,
        start: next.start,
        end: next.end
      };
      caretRef.current = next.end;
      return next.draft;
    });
    setError(null);
    if (pick.done) {
      // Back to the formula with the caret after the new reference, ready for
      // a comma, a closing bracket or another drag.
      const input = inputRef.current;
      const at = caretRef.current;
      requestAnimationFrame(() => {
        input?.focus();
        input?.setSelectionRange(at, at);
      });
    }
  }, [pick]);

  useEffect(() => onDraftChange(draft), [draft]);

  const mirrorRef = useRef<HTMLDivElement>(null);
  // A long formula scrolls inside the input; the colored copy has to follow.
  const syncScroll = () => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (input && mirror) mirror.scrollLeft = input.scrollLeft;
  };
  useEffect(syncScroll);

  const rememberCaret = (event: React.SyntheticEvent<HTMLInputElement>) => {
    caretRef.current = event.currentTarget.selectionStart ?? 0;
    syncScroll();
  };

  // Stays on screen with nothing selected, like Excel's, so selecting a cell
  // never shifts the page under the second click of a double-click.
  const label = cell
    ? cell.occurrence.def.options.label ?? cell.occurrence.name
    : '';
  const dirty = !!cell && draft.trim() !== expression;
  const apply = () => {
    const problem = onApply(draft);
    setError(problem);
    if (!problem) stopEditing();
  };
  const reset = () => {
    setDraft(expression);
    setError(null);
    stopEditing();
  };

  return (
    <div
      css={{
        position: 'relative',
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
      <div
        css={{
          position: 'relative',
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
          border: `1px solid ${
            error ? DEL : editing ? INK_2 : dirty ? INK_3 : LINE_STRONG
          }`,
          borderRadius: 6,
          background: PAPER
        }}
      >
        <div
          ref={mirrorRef}
          aria-hidden
          css={{
            ...TEXT,
            position: 'absolute',
            inset: 0,
            whiteSpace: 'pre',
            overflow: 'hidden',
            pointerEvents: 'none',
            color: INK
          }}
        >
          {segments(draft, references)}
        </div>
        <input
          ref={inputRef}
          aria-label='Formula'
          value={draft}
          disabled={!cell}
          placeholder='Select a calculated cell to see its formula'
          spellCheck={false}
          onFocus={() => {
            if (!cell || editing) return;
            setEditing(true);
            onPickingChange(true);
          }}
          onSelect={rememberCaret}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
            // Typing settles the picked reference; the next drag adds a new one.
            pendingRef.current = null;
            rememberCaret(event);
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
          onScroll={syncScroll}
          onKeyUp={syncScroll}
          css={{
            ...TEXT,
            position: 'relative',
            width: '100%',
            border: 0,
            background: 'transparent',
            // The colored copy underneath shows the text; the input keeps the
            // caret, the selection and the typing.
            color: references.length ? 'transparent' : INK,
            caretColor: INK,
            outline: 'none',
            '&::placeholder': { color: INK_3 }
          }}
        />
      </div>
      {dirty || editing ? (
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
      {editing && !error && (
        // Floats over the page: shifting the document mid-drag would move the
        // cells out from under the pointer.
        <span
          css={{
            position: 'absolute',
            top: '100%',
            left: 12,
            zIndex: 5,
            marginTop: 4,
            padding: '4px 8px',
            border: `1px solid ${LINE}`,
            borderRadius: 6,
            background: PAPER,
            boxShadow: CARD_SHADOW,
            pointerEvents: 'none',
            color: INK_2,
            fontSize: 12
          }}
        >
          {pick
            ? `Picked ${pick.reference} (${pick.cellCount} ${
                pick.cellCount === 1 ? 'cell' : 'cells'
              }). Drag again to add another range, or press Enter to apply.`
            : 'Drag across cells in a table to add a range, e.g. E2:E7. Drag again to add another.'}
        </span>
      )}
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
