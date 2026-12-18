import React, { useEffect, useRef } from 'react';
import { Action } from './types';
import { HeaderCheckState } from './rowSelection';
import { TABLE_CLASS } from './classNames';
import {
  actionButtonStyle,
  selectionBarStyle,
  selectionCheckboxStyle,
  selectionClearStyle,
  selectionCountStyle
} from './styles';

type SelectionCheckboxProps = {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: () => void;
};

export function SelectionCheckbox({
  checked,
  indeterminate = false,
  label,
  onChange
}: SelectionCheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  // `indeterminate` is a DOM property with no HTML attribute
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type='checkbox'
      className={TABLE_CLASS.selectionCheckbox}
      css={selectionCheckboxStyle}
      checked={checked}
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={label}
      onChange={onChange}
      // The row's own click rule must not fire when its checkbox is toggled
      onClick={(e) => e.stopPropagation()}
    />
  );
}

export function HeaderSelectionCheckbox({
  state,
  onToggle
}: {
  state: HeaderCheckState;
  onToggle: () => void;
}) {
  return (
    <SelectionCheckbox
      checked={state === 'all'}
      indeterminate={state === 'some'}
      label='Select all rows'
      onChange={onToggle}
    />
  );
}

type SelectionBarProps = {
  count: number;
  bulkActions: Action[];
  running: boolean;
  onAction: (label: string) => void;
  onClear: () => void;
};

export function SelectionBar({
  count,
  bulkActions,
  running,
  onAction,
  onClear
}: SelectionBarProps) {
  return (
    <div
      className={TABLE_CLASS.selectionBar}
      css={selectionBarStyle}
      role='region'
      aria-label='Selected rows'
    >
      <span
        className={TABLE_CLASS.selectionCount}
        css={selectionCountStyle}
        aria-live='polite'
      >
        {count} selected
      </span>
      {bulkActions.map((action, index) => (
        <button
          key={`${index}-${action.label}`}
          type='button'
          className={TABLE_CLASS.bulkActionButton}
          css={actionButtonStyle}
          disabled={running}
          onClick={() => onAction(action.label)}
        >
          {action.label}
        </button>
      ))}
      <button
        type='button'
        className={TABLE_CLASS.selectionClear}
        css={selectionClearStyle}
        onClick={onClear}
      >
        Clear
      </button>
    </div>
  );
}
