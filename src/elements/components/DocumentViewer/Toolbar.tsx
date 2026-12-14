import React, { useLayoutEffect, useRef } from 'react';
import { color, fontSize } from './tokens';
import {
  primaryButtonCss,
  secondaryButtonCss,
  iconButtonCss
} from './buttonStyles';
import { ChevronLeftIcon, SpinnerIcon } from './icons';

export interface ToolbarAction {
  // Stable id used to show the spinner on the in-flight action.
  key: string;
  label: string;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  onClick: () => void;
}

interface ToolbarProps {
  // Both absent for an embedded viewer, which has nothing to name or close.
  title?: string;
  onBack?: () => void;
  // Right-aligned actions, rendered in order (primary last / rightmost). The
  // Generate Documents review flow supplies Send for signature / Create Draft /
  // Download / Continue / Save depending on the action config.
  actions: ToolbarAction[];
  // Key of the action currently running: that button shows a spinner and all
  // actions are disabled. null when idle.
  busyKey: string | null;
}

export default function Toolbar({
  title,
  onBack,
  actions,
  busyKey
}: ToolbarProps) {
  const busy = busyKey !== null;
  const actionsRef = useRef<HTMLDivElement>(null);
  const actionKeys = actions.map((a) => a.key).join();
  // The primary action is last, so start the row scrolled to it. The viewer is
  // portaled in after mount, so also scroll once the row has a size.
  useLayoutEffect(() => {
    const el = actionsRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    if (el.clientWidth || typeof ResizeObserver === 'undefined') return;
    // Once only, so a spinner widening the row later doesn't snap it
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth) return;
      el.scrollLeft = el.scrollWidth;
      observer.disconnect();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [actionKeys]);
  // Keep the pressed button's spinner in view without jumping the row
  useLayoutEffect(() => {
    const el = actionsRef.current;
    const index = actions.findIndex((a) => a.key === busyKey);
    const button = el?.children[index] as HTMLElement | undefined;
    if (!el || !button) return;
    const row = el.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    if (box.right > row.right) el.scrollLeft += box.right - row.right;
    else if (box.left < row.left) el.scrollLeft -= row.left - box.left;
  }, [busyKey]);
  return (
    <header
      css={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        height: 56,
        padding: '0 16px',
        backgroundColor: color.surface,
        borderBottom: `1px solid ${color.border}`,
        flexShrink: 0
      }}
    >
      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flex: 1,
          // Keep Back tappable when the actions overflow
          minWidth: 34
        }}
      >
        {onBack && (
          <button
            type='button'
            aria-label='Back'
            // Closing mid-action would hide the viewer while the action's side
            // effect (save/sign/send) still completes in the background —
            // invisibly, and after the surrounding flow was told the review was
            // cancelled. Block every close path until the action settles (the
            // Escape handler in index.tsx applies the same gate).
            disabled={busy}
            onClick={onBack}
            css={iconButtonCss}
          >
            <ChevronLeftIcon size={20} />
          </button>
        )}
        {title && (
          <span
            css={{
              fontWeight: 600,
              fontSize: fontSize.lg,
              color: color.text,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}
          >
            {title}
          </span>
        )}
      </div>
      <div
        ref={actionsRef}
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          // Scroll rather than clip the actions on phones
          minWidth: 0,
          overflowX: 'auto',
          scrollbarWidth: 'none',
          '&::-webkit-scrollbar': { display: 'none' },
          // Room for the 4px focus ring inside the scroll box
          padding: 4,
          margin: -4
        }}
      >
        {actions.map((action) => (
          <button
            key={action.key}
            type='button'
            disabled={busy || action.disabled}
            onClick={action.onClick}
            css={{
              ...(action.variant === 'primary'
                ? primaryButtonCss
                : secondaryButtonCss),
              flexShrink: 0
            }}
          >
            {busyKey === action.key && <SpinnerIcon size={16} />}
            {action.label}
          </button>
        ))}
      </div>
    </header>
  );
}
