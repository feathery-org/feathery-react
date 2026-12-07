import { useState, useRef, useEffect } from 'react';
import { featheryDoc } from '../../../utils/browser';
import { stringifyWithNull } from '../../../utils/primitives';
import {
  clickToEditStyle,
  dropdownCellStyle,
  cellInputStyle,
  editableCellContentStyle,
  editableCellTextStyle,
  editingCellContentStyle,
  editingCellInputStyle,
  editingCellSizerStyle
} from './styles';
import { cellChipChevronStyle } from './spreadsheet/styles';
import { TABLE_CLASS } from './classNames';

type EditableCellProps = {
  value: any;
  fieldKey: string;
  rowIndex: number;
  isEditing: boolean;
  onEdit: (fieldKey: string, rowIndex: number, newValue: any) => void;
  onStartEdit: () => void;
  onStopEdit: () => void;
  onNavigate: (backward: boolean) => void;
  /** When set, the cell is edited by picking one of these instead of typing. */
  options?: string[];
};

export function EditableCell({
  value,
  fieldKey,
  rowIndex,
  isEditing,
  onEdit,
  onStartEdit,
  onStopEdit,
  onNavigate,
  options
}: EditableCellProps) {
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const shouldSaveRef = useRef(true);
  // Suppresses the blur that fires when focus moves to the next cell during Tab
  // navigation, so it does not re-save or clear the freshly-set editing cell.
  const skipBlurRef = useRef(false);

  const displayValue = stringifyWithNull(value) ?? '';
  const isEmpty = displayValue === '';

  // Seed the draft value the moment this cell becomes the active editor, before
  // paint, so the textarea shows the right content on first render (no flash).
  const prevEditingRef = useRef(false);
  if (isEditing && !prevEditingRef.current) setEditValue(displayValue);
  prevEditingRef.current = isEditing;

  useEffect(() => {
    if (!isEditing) return;
    if (selectRef.current) {
      selectRef.current.focus();
      // Open the list on the same click that started the edit. Older browsers
      // lack showPicker, and it throws without a user gesture (keyboard entry);
      // either way the focused select still opens on the next key or click.
      try {
        selectRef.current.showPicker?.();
      } catch {
        // focused and closed is a fine fallback
      }
    }
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const startEditing = () => {
    // Force any other cell that is mid-edit to commit and close via its own
    // blur handler before opening this one. Clicking a cell's (non-focusable)
    const active = featheryDoc().activeElement as HTMLElement | null;
    if (active && active !== inputRef.current && active !== selectRef.current)
      active.blur();
    onStartEdit();
  };

  const saveValue = () => {
    if (editValue !== displayValue) {
      onEdit(fieldKey, rowIndex, editValue);
    }
  };

  const handleBlur = () => {
    if (skipBlurRef.current) {
      skipBlurRef.current = false;
      return;
    }
    if (shouldSaveRef.current) saveValue();
    shouldSaveRef.current = true;
    onStopEdit();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      inputRef.current?.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      shouldSaveRef.current = false;
      inputRef.current?.blur();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      skipBlurRef.current = true;
      saveValue();
      onNavigate(e.shiftKey);
    }
  };

  if (isEditing && options?.length) {
    // A stored value that has since left the list still has to show.
    const choices = options.includes(displayValue)
      ? options
      : [displayValue, ...options];
    return (
      <div className={TABLE_CLASS.editableCell} css={editingCellContentStyle}>
        <select
          ref={selectRef}
          value={displayValue}
          // A pick is the whole edit, so it commits at once.
          onChange={(e) => {
            if (e.target.value !== displayValue)
              onEdit(fieldKey, rowIndex, e.target.value);
            onStopEdit();
          }}
          onBlur={() => {
            if (skipBlurRef.current) skipBlurRef.current = false;
            else onStopEdit();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onStopEdit();
            } else if (e.key === 'Tab') {
              e.preventDefault();
              skipBlurRef.current = true;
              onNavigate(e.shiftKey);
            }
          }}
          className={TABLE_CLASS.cellInput}
          css={cellInputStyle}
          onClick={(e) => e.stopPropagation()}
        >
          {!isEmpty && <option value='' />}
          {choices.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (isEditing) {
    return (
      <div className={TABLE_CLASS.editableCell} css={editingCellContentStyle}>
        <div css={editingCellSizerStyle}>{`${editValue}\u200b`}</div>
        <textarea
          ref={inputRef}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className={TABLE_CLASS.cellInput}
          css={{ ...cellInputStyle, ...editingCellInputStyle }}
          onClick={(e) => e.stopPropagation()}
        />
      </div>
    );
  }

  if (options?.length) {
    // The same chevron a spreadsheet-mode dropdown cell carries, so a pick-list
    // column reads as one before it is clicked.
    return (
      <div
        role='button'
        aria-haspopup='listbox'
        className={`${TABLE_CLASS.editableCell} ${TABLE_CLASS.cellDropdown}`}
        css={dropdownCellStyle}
        onClick={startEditing}
      >
        <span
          css={{
            ...editableCellTextStyle,
            ...(isEmpty ? clickToEditStyle : {})
          }}
        >
          {isEmpty ? 'Select' : displayValue}
        </span>
        <span aria-hidden css={cellChipChevronStyle} />
      </div>
    );
  }

  if (isEmpty) {
    return (
      <span
        className={TABLE_CLASS.editableCell}
        css={clickToEditStyle}
        onClick={startEditing}
      >
        Click to edit
      </span>
    );
  }

  return (
    <div className={TABLE_CLASS.editableCell} css={editableCellContentStyle}>
      <span
        css={{ ...editableCellTextStyle, cursor: 'pointer' }}
        onClick={startEditing}
      >
        {displayValue}
      </span>
    </div>
  );
}
