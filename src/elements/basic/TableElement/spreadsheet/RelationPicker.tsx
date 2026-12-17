import React from 'react';
import { useMenuPlacement } from './ChoiceMenu';
import {
  editedCell,
  emptyEdit,
  linkRecord,
  unlinkRecord,
  RelationColumnMeta,
  RelationEdit,
  RelationOption,
  RelationState
} from './relationEdits';
import { relationOptionStyle, relationPickerStyle } from './styles';

export type RelationPickerProps = {
  meta: RelationColumnMeta;
  state: RelationState;
  term: string;
  setTerm: (term: string) => void;
  op?: RelationEdit;
  setOp: (op: RelationEdit) => void;
  label: string;
  search: (
    term: string,
    signal: AbortSignal
  ) => Promise<{ results: RelationOption[] }>;
  commitRef: React.Ref<() => void>;
  onCommit: (op: RelationEdit) => void;
  onCancel: () => void;
};

export function RelationPicker({
  meta,
  state,
  term,
  setTerm,
  op = emptyEdit,
  setOp,
  label,
  search,
  commitRef,
  onCommit,
  onCancel
}: RelationPickerProps) {
  const { many, required } = meta;
  const { cell, pending, verified } = state;
  const listboxId = React.useId();
  const [results, setResults] = React.useState<RelationOption[]>([]);
  const [error, setError] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [highlightId, setHighlightId] = React.useState<string | null>(null);
  const searchRef = React.useRef(search);
  searchRef.current = search;
  const closed = React.useRef(false);
  const { ref, above } = useMenuPlacement(results.length + cell.items.length);
  // A save can change unlisted links while the picker is open. Remove stale
  // options before paint and search the new entry or saved snapshot again.
  React.useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError('');
    setResults([]);
    const timer = setTimeout(async () => {
      try {
        const response = await searchRef.current(term, signal);
        if (!signal.aborted) setResults(response.results);
      } catch (err) {
        if (!signal.aborted)
          setError(
            err instanceof Error
              ? err.message
              : 'Could not load relationship options'
          );
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, state.entryId, state.saved]);

  // Keep the menu order stable as boxes are toggled.
  const options = new Map<string, RelationOption>();
  for (const item of [...cell.items, ...results, ...op.added]) {
    if (!options.has(item.id)) options.set(item.id, item);
  }
  const rows = [...options.values()];
  if (!many && !(verified && required))
    rows.unshift({ id: '', label: '(empty)' });
  const activeId =
    highlightId ?? (term ? results[0]?.id : cell.items[0]?.id ?? rows[0]?.id);
  const active = rows.findIndex((row) => row.id === activeId);
  const optionId = (item: RelationOption) => `${listboxId}-option-${item.id}`;
  const known = new Set(
    rows
      .filter(
        (item) =>
          (state.membership.get(item.id) ?? item.linked) &&
          !pending.removed.includes(item.id)
      )
      .map((item) => item.id)
  );
  const current = editedCell(cell, op);
  const more = current.count - current.items.length;
  const selected = (id: string) =>
    id
      ? current.items.some((item) => item.id === id) ||
        (known.has(id) && !op.removed.includes(id))
      : current.count === 0;
  const finish = (edit?: RelationEdit) => {
    if (closed.current) return;
    closed.current = true;
    if (edit) onCommit(edit);
    else onCancel();
  };
  const commit = () => finish(many ? op : undefined);
  React.useImperativeHandle(commitRef, () => commit);

  const pick = (item: RelationOption) => {
    const { id, label } = item;
    if (!many) {
      finish(
        id
          ? linkRecord(op, { id, label }, cell, false, known)
          : { ...emptyEdit, removed: cell.items.map((i) => i.id) }
      );
    } else {
      setOp(
        selected(id)
          ? unlinkRecord(op, id, cell, known)
          : linkRecord(op, { id, label }, cell, true, known)
      );
    }
  };

  React.useEffect(() => {
    ref.current
      ?.querySelectorAll<HTMLElement>('[role=option]')
      [active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active, ref]);

  return (
    <div
      ref={ref}
      css={relationPickerStyle(above)}
      onMouseDown={(event) => {
        event.stopPropagation();
        if (event.target !== ref.current?.querySelector('input'))
          event.preventDefault();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          commit();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          finish();
        }
      }}
      onPaste={(event) => event.stopPropagation()}
      onCopy={(event) => event.stopPropagation()}
      onCut={(event) => event.stopPropagation()}
    >
      <input
        autoFocus
        role='combobox'
        aria-label={label}
        aria-autocomplete='list'
        aria-controls={listboxId}
        aria-expanded='true'
        aria-activedescendant={
          rows[active] ? optionId(rows[active]) : undefined
        }
        placeholder='Search records'
        value={term}
        onChange={(event) => {
          setTerm(event.target.value);
          setHighlightId(null);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!rows.length) return;
            const down = event.key === 'ArrowDown';
            const start = active < 0 && !down ? 0 : active;
            const next = (start + rows.length + (down ? 1 : -1)) % rows.length;
            setHighlightId(rows[next].id);
          } else if (
            event.key === 'Enter' ||
            (many &&
              highlightId !== null &&
              active >= 0 &&
              event.key === ' ' &&
              !event.shiftKey)
          ) {
            event.preventDefault();
            if (rows[active]) pick(rows[active]);
          }
        }}
      />
      {error && <div role='alert'>{error}</div>}
      {loading && <div role='status'>Searching…</div>}
      {!loading && !error && !results.length && <div>No matching records</div>}
      {more > 0 && <div>+{more} more not shown</div>}
      <div
        id={listboxId}
        role='listbox'
        aria-label={label}
        aria-multiselectable={many}
      >
        {rows.map((item, index) => {
          const checked = selected(item.id);
          return (
            <div
              key={item.id}
              id={optionId(item)}
              role='option'
              aria-selected={checked}
              css={relationOptionStyle(index === active, !item.id)}
              onClick={() => pick(item)}
            >
              {many ? (
                <input
                  type='checkbox'
                  readOnly
                  tabIndex={-1}
                  checked={checked}
                  aria-hidden='true'
                />
              ) : (
                <span aria-hidden='true'>{checked ? '✓' : ''}</span>
              )}
              {item.label ?? item.id}
            </div>
          );
        })}
      </div>
      {many && (
        <footer>
          {more === 0 && current.count > 0 && (
            <button
              type='button'
              onClick={() => {
                setOp(
                  current.items.reduce(
                    (edit, item) => unlinkRecord(edit, item.id, cell, known),
                    op
                  )
                );
              }}
            >
              Clear all
            </button>
          )}
          <button type='button' onClick={commit}>
            Done
          </button>
        </footer>
      )}
    </div>
  );
}
