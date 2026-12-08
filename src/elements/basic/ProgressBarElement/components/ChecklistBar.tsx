import React from 'react';
import type {
  ChecklistEntry,
  ChecklistStatus
} from '../../../../utils/checklist';
import { hex } from './color';

const ICON_SIZE = 16;
const DEFAULT_COMPLETE_COLOR = '#16a34a';
const DEFAULT_PARTIAL_COLOR = '#2563eb';
const DEFAULT_EMPTY_COLOR = '#d1d5db';

// Builder style overrides for the checklist; colors are hex without '#'
export type ChecklistStyle = {
  completeColor?: string;
  partialColor?: string;
  emptyColor?: string;
  gap?: number;
};

const STATUS_TEXT: Record<ChecklistStatus, string> = {
  complete: 'complete',
  partial: 'in progress',
  empty: 'not started'
};

function StatusIcon({
  status,
  colors
}: {
  status: ChecklistStatus;
  colors: Record<ChecklistStatus, string>;
}) {
  const color = colors[status];
  const base: React.CSSProperties = {
    flexShrink: 0,
    boxSizing: 'border-box',
    width: ICON_SIZE,
    height: ICON_SIZE,
    borderRadius: '50%',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center'
  };
  if (status === 'complete')
    return (
      <span
        aria-hidden='true'
        data-feathery-checklist-icon='complete'
        style={{ ...base, backgroundColor: color, color: '#fff' }}
      >
        <svg
          width='10'
          height='10'
          viewBox='0 0 24 24'
          fill='none'
          stroke='currentColor'
          strokeWidth='3.5'
          strokeLinecap='round'
          strokeLinejoin='round'
        >
          <polyline points='20 6 9 17 4 12' />
        </svg>
      </span>
    );
  if (status === 'partial')
    return (
      <span
        aria-hidden='true'
        data-feathery-checklist-icon='partial'
        style={{
          ...base,
          border: `2px solid ${color}`,
          // Half filled reads as "started"
          background: `linear-gradient(90deg, ${color} 50%, transparent 50%)`,
          backgroundClip: 'content-box',
          padding: 2
        }}
      />
    );
  return (
    <span
      aria-hidden='true'
      data-feathery-checklist-icon='empty'
      style={{ ...base, border: `1.5px dashed ${color}` }}
    />
  );
}

/**
 * A list of sections that marks each one complete, in progress or not
 * started as its fields are filled in. Clicking a section goes to its
 * first field.
 */
export default function ChecklistBar({
  entries,
  statuses,
  checklistStyle = {},
  onEntryClick,
  clickable = [],
  details = []
}: {
  entries: ChecklistEntry[];
  statuses: ChecklistStatus[];
  // Resolved detail text per entry (variables already replaced)
  details?: string[];
  checklistStyle?: ChecklistStyle;
  onEntryClick?: (entry: ChecklistEntry, index: number) => void;
  // Per entry; false when its fields can't be reached, so the row is inert
  clickable?: boolean[];
}) {
  const colors: Record<ChecklistStatus, string> = {
    complete: hex(checklistStyle.completeColor) ?? DEFAULT_COMPLETE_COLOR,
    partial: hex(checklistStyle.partialColor) ?? DEFAULT_PARTIAL_COLOR,
    empty: hex(checklistStyle.emptyColor) ?? DEFAULT_EMPTY_COLOR
  };
  return (
    <ul
      data-feathery-checklist=''
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: `${checklistStyle.gap ?? 14}px`,
        width: '100%'
      }}
    >
      {entries.map((entry, index) => {
        const status = statuses[index] ?? 'empty';
        const detail = details[index];
        const ariaLabel = [entry.label, detail, STATUS_TEXT[status]]
          .filter(Boolean)
          .join(', ');
        const content = (
          <>
            <StatusIcon status={status} colors={colors} />
            <span style={{ flex: 1, minWidth: 0 }}>{entry.label}</span>
            {detail ? (
              <span
                data-feathery-checklist-detail=''
                title={detail}
                style={{
                  flexShrink: 1,
                  maxWidth: '50%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  opacity: 0.65,
                  fontSize: '0.92em'
                }}
              >
                {detail}
              </span>
            ) : null}
          </>
        );
        const rowStyle: React.CSSProperties = {
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          width: '100%'
        };
        const isClickable = !!onEntryClick && clickable[index] !== false;
        return (
          <li
            key={`${entry.label}-${index}`}
            data-feathery-checklist-status={status}
            aria-label={isClickable ? undefined : ariaLabel}
          >
            {isClickable ? (
              <button
                type='button'
                aria-label={ariaLabel}
                onClick={() => onEntryClick(entry, index)}
                css={{
                  ...rowStyle,
                  padding: 0,
                  margin: 0,
                  border: 'none',
                  background: 'none',
                  font: 'inherit',
                  color: 'inherit',
                  textAlign: 'left',
                  cursor: 'pointer',
                  borderRadius: '4px'
                }}
              >
                {content}
              </button>
            ) : (
              <div style={rowStyle}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
