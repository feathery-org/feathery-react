import React from 'react';
import { featheryWindow } from '../../../../utils/browser';
import { TABLE_CLASS } from '../classNames';
import {
  discardButtonStyle,
  issueCountStyle,
  issueGroupStyle,
  issueSeparatorStyle,
  issueStepperStyle,
  pendingActionsStyle,
  pendingBarStyle,
  pendingCountStyle,
  saveButtonStyle
} from './styles';

type PendingChangesBarProps = {
  /** Buffered cell edits plus row deletions. */
  pendingCount: number;
  /** Hub rule errors on validated rows: fixed before the table can save. */
  blockingCount: number;
  /** Hub rule errors on unvalidated rows: shown in red, but the save still goes through. */
  errorCount: number;
  rollbackCount: number;
  /** Assistant findings: advisory, never block. */
  warningCount: number;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** Steps the grid's focus through the failing cells. */
  onStepIssue: (delta: 1 | -1) => void;
};

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? '' : 's'}`;

const BLOCKING_TITLE = 'Errors on validated rows must be fixed before saving';
const UNVERIFIED_ERROR_TITLE =
  'Unvalidated rows save with errors so they can be corrected; fix them before the rows are validated';
const WARNING_TITLE = 'Flagged by the assistant. Saving is not blocked';

/**
 * The status strip above a spreadsheet: what is waiting to be saved, what is
 * wrong with it, and the two actions that resolve it.
 *
 * Issues are counted per category rather than as one number, because the
 * categories mean different things for the Save button: only the first holds
 * it back.
 *
 * It renders only when there is something to say, so a spreadsheet with no
 * outstanding work is exactly as tall as it was before.
 */
export function PendingChangesBar({
  pendingCount,
  blockingCount,
  errorCount,
  rollbackCount,
  warningCount,
  saving,
  onSave,
  onDiscard,
  onStepIssue
}: PendingChangesBarProps) {
  const issueCount = blockingCount + errorCount + rollbackCount + warningCount;
  if (!pendingCount && !issueCount && !saving) return null;

  const blocked = blockingCount > 0;
  // The stepper is tinted to the most serious category it will visit first.
  const stepperSeverity: 'error' | 'warning' =
    blocked || errorCount > 0 || rollbackCount > 0 ? 'error' : 'warning';

  const segments = [
    blockingCount > 0 && {
      key: 'blocking',
      text: plural(blockingCount, 'error'),
      title: BLOCKING_TITLE,
      severity: 'error' as const
    },
    errorCount > 0 && {
      key: 'unverified',
      text: `${plural(errorCount, 'error')} on unvalidated rows`,
      title: UNVERIFIED_ERROR_TITLE,
      severity: 'error' as const
    },
    rollbackCount > 0 && {
      key: 'rollback',
      text: plural(rollbackCount, 'rejected relationship change'),
      title: 'The original links were restored. You can save other changes.',
      severity: 'error' as const
    },
    warningCount > 0 && {
      key: 'warning',
      text: plural(warningCount, 'warning'),
      title: WARNING_TITLE,
      severity: 'warning' as const
    }
  ].filter(Boolean) as {
    key: string;
    text: string;
    title: string;
    severity: 'error' | 'warning';
  }[];

  // Discarding cannot be undone — the buffer is the only copy of these edits.
  const confirmDiscard = () => {
    const message =
      pendingCount === 1
        ? 'Discard your unsaved change?'
        : `Discard your ${pendingCount} unsaved changes?`;
    if (featheryWindow().confirm(message)) onDiscard();
  };

  return (
    <div
      role='status'
      aria-live='polite'
      className={TABLE_CLASS.gridPendingBar}
      css={pendingBarStyle}
    >
      {issueCount > 0 && (
        <span css={issueGroupStyle}>
          {segments.map((segment, index) => (
            <React.Fragment key={segment.key}>
              {index > 0 && <span css={issueSeparatorStyle}>{' · '}</span>}
              <span
                className={TABLE_CLASS.gridIssueCount}
                data-issue-category={segment.key}
                title={segment.title}
                css={issueCountStyle(segment.severity === 'error')}
              >
                {segment.text}
              </span>
            </React.Fragment>
          ))}
          <button
            type='button'
            aria-label='Go to previous issue'
            className={TABLE_CLASS.gridIssueStep}
            css={issueStepperStyle(stepperSeverity === 'error')}
            onClick={() => onStepIssue(-1)}
          >
            ↑
          </button>
          <button
            type='button'
            aria-label='Go to next issue'
            className={TABLE_CLASS.gridIssueStep}
            css={issueStepperStyle(stepperSeverity === 'error')}
            onClick={() => onStepIssue(1)}
          >
            ↓
          </button>
        </span>
      )}

      <span css={pendingActionsStyle}>
        <span css={pendingCountStyle}>
          {pendingCount
            ? plural(pendingCount, 'unsaved change')
            : saving
            ? 'Saving…'
            : 'No unsaved changes'}
        </span>
        <button
          type='button'
          className={TABLE_CLASS.gridDiscardButton}
          css={discardButtonStyle}
          disabled={saving || !pendingCount}
          onClick={confirmDiscard}
        >
          Discard
        </button>
        <button
          type='button'
          className={TABLE_CLASS.gridSaveButton}
          css={saveButtonStyle}
          disabled={saving || !pendingCount || blocked}
          // A disabled button has no tooltip of its own, so the reason it is
          // disabled has to come from the accessible name.
          title={blocked ? BLOCKING_TITLE : undefined}
          onClick={onSave}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </span>
    </div>
  );
}
