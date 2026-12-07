import React, { useEffect, useState } from 'react';
import { featheryWindow } from '../../../../utils/browser';
import { ZINC } from '../../DocxEditor/DocxToolbar/styles';
import {
  formatHyperlinkLabel,
  type ResolvedHyperlink
} from '../core/model/hyperlink';
import { withShortcut } from './shortcuts';

const ACCENT = '#2563eb';

export interface LinkPreviewChipProps {
  link: ResolvedHyperlink;
  anchor: { left: number; top: number; width: number; height: number };
  stageWidth: number;
  stageHeight: number;
  onOpen: () => void;
  onEdit: () => void;
  onUnlink: () => void;
}

export function LinkPreviewChip({
  link,
  anchor,
  stageWidth,
  stageHeight,
  onOpen,
  onEdit,
  onUnlink
}: LinkPreviewChipProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [link.relId]);

  const label = formatHyperlinkLabel(link);
  const isSlide = link.kind === 'slide';
  const chipWidth = 330;
  const chipHeight = 38;

  const belowTop = anchor.top + anchor.height + 8;
  const placeAbove =
    stageHeight > 0 &&
    belowTop + chipHeight + 8 > stageHeight &&
    anchor.top > chipHeight + 14;
  const top = Math.max(
    8,
    Math.round(placeAbove ? anchor.top - chipHeight - 8 : belowTop)
  );
  const maxLeft = Math.max(8, (stageWidth || 960) - chipWidth - 8);
  const left = Math.round(Math.max(8, Math.min(anchor.left, maxLeft)));

  const handleCopy = () => {
    const text =
      link.kind === 'slide' ? `Slide ${link.slideIndex + 1}` : link.url;
    try {
      const clip = featheryWindow().navigator?.clipboard;
      if (clip && typeof clip.writeText === 'function') {
        clip.writeText(text).catch(() => undefined);
      }
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div
      data-overlay
      data-link-preview-chip
      role='toolbar'
      aria-label='Hyperlink preview'
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      css={{
        position: 'absolute',
        left,
        top,
        zIndex: 38,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        padding: '4px 6px 4px 10px',
        borderRadius: 9,
        background: '#ffffff',
        border: `1px solid ${ZINC[200]}`,
        boxShadow:
          '0 4px 16px rgba(24,24,27,0.12), 0 0 0 1px rgba(24,24,27,0.04)',
        maxWidth: 360,
        pointerEvents: 'auto'
      }}
    >
      <button
        type='button'
        data-link-chip-action='open-label'
        title={isSlide ? `Go to ${label}` : link.url}
        aria-label={isSlide ? `Go to ${label}` : `Open ${link.url}`}
        onClick={onOpen}
        css={chipStyles.targetBtn}
      >
        {isSlide ? (
          <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
            <rect x='3' y='4.5' width='18' height='15' rx='2' />
            <line x1='7' y1='10' x2='17' y2='10' />
            <line x1='7' y1='14' x2='13' y2='14' />
          </svg>
        ) : (
          <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
            <circle cx='12' cy='12' r='9' />
            <line x1='3' y1='12' x2='21' y2='12' />
            <path d='M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18' />
          </svg>
        )}
        <span css={chipStyles.labelText}>{label}</span>
      </button>

      <span css={chipStyles.sep} />

      <button
        type='button'
        data-link-chip-action='open'
        title={isSlide ? 'Go to slide' : 'Open in new tab'}
        aria-label={isSlide ? 'Go to slide' : 'Open in new tab'}
        onClick={onOpen}
        css={chipStyles.iconBtn}
      >
        {isSlide ? (
          <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
            <line x1='5' y1='12' x2='19' y2='12' />
            <polyline points='13 6 19 12 13 18' />
          </svg>
        ) : (
          <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
            <path d='M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' />
            <polyline points='15 3 21 3 21 9' />
            <line x1='10' y1='14' x2='21' y2='3' />
          </svg>
        )}
      </button>

      <button
        type='button'
        data-link-chip-action='copy'
        title={copied ? 'Copied!' : 'Copy link'}
        aria-label={copied ? 'Copied link' : 'Copy link'}
        onClick={handleCopy}
        css={{
          ...chipStyles.iconBtn,
          ...(copied ? { color: '#059669' } : {})
        }}
      >
        {copied ? (
          <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
            <polyline points='20 6 9 17 4 12' />
          </svg>
        ) : (
          <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
            <rect x='9' y='9' width='12' height='12' rx='2' />
            <path d='M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' />
          </svg>
        )}
      </button>

      <button
        type='button'
        data-link-chip-action='edit'
        title={withShortcut('Edit link', 'K')}
        aria-label='Edit link'
        onClick={onEdit}
        css={chipStyles.iconBtn}
      >
        <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
          <path d='M12 20h9' />
          <path d='M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z' />
        </svg>
      </button>

      <button
        type='button'
        data-link-chip-action='unlink'
        title='Remove link'
        aria-label='Remove link'
        onClick={onUnlink}
        css={chipStyles.dangerBtn}
      >
        <svg width={14} height={14} viewBox='0 0 24 24' css={chipStyles.icon}>
          <path d='m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71' />
          <path d='m5.17 11.75-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71' />
          <line x1='2' y1='2' x2='22' y2='22' />
        </svg>
      </button>
    </div>
  );
}

const chipStyles = {
  targetBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    fontWeight: 600,
    color: ACCENT,
    maxWidth: 205,
    padding: '2px 4px 2px 0',
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    '&:hover': { textDecoration: 'underline' }
  },
  labelText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const
  },
  sep: {
    width: 1,
    height: 18,
    background: ZINC[200],
    margin: '0 2px',
    flex: '0 0 auto'
  },
  icon: {
    flex: '0 0 auto',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const
  },
  iconBtn: {
    width: 26,
    height: 26,
    padding: 0,
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: ZINC[500],
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    '&:hover': { background: ZINC[100], color: ZINC[900] }
  },
  dangerBtn: {
    width: 26,
    height: 26,
    padding: 0,
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: ZINC[500],
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    '&:hover': { background: '#fef2f2', color: '#dc2626' }
  }
};
