import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ZINC } from '../../DocxEditor/DocxToolbar/styles';
import {
  normalizeHyperlinkUrl,
  slideDisplayTitle,
  type HyperlinkTarget,
  type ResolvedHyperlink
} from '../core/model/hyperlink';
import { renderSlideSvg } from '../core/render/svg';
import type { Deck, Slide } from '../core/model/types';
import { cacheThumbnail, cachedThumbnail } from '../loading/thumbnailCache';
import { useOutsideClose } from './useOutsideClose';

const ACCENT = '#2563eb';
const ACCENT_SOFT = '#eff6ff';
const POPOVER_WIDTH = 356;

function SlideThumbnailPreview({ deck, slide }: { deck: Deck; slide: Slide }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const rev = deck.pkg.mutationSeq(slide.path);
    let svg = cachedThumbnail(deck.pkg, slide.path, rev);
    if (!svg) {
      svg = renderSlideSvg(deck, slide);
      cacheThumbnail(deck.pkg, slide.path, rev, svg);
    }
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.style.width = '100%';
    clone.style.height = '100%';
    clone.style.display = 'block';
    clone.style.pointerEvents = 'none';
    host.replaceChildren(clone);
  }, [deck, slide]);

  return (
    <div
      ref={hostRef}
      css={{
        width: '100%',
        aspectRatio: `${deck.size.cx || 16} / ${deck.size.cy || 9}`,
        background: '#fff',
        borderRadius: 4,
        border: `1px solid ${ZINC[200]}`,
        overflow: 'hidden',
        pointerEvents: 'none'
      }}
    />
  );
}

export interface HyperlinkPopoverProps {
  deck: Deck;
  activeSlideIndex: number;
  ownerKind: 'text' | 'shape';
  existingLink: ResolvedHyperlink | null;
  initialDisplayText?: string;
  anchor: { left: number; top: number; width: number; height: number };
  stageWidth: number;
  stageHeight: number;
  onApply: (target: HyperlinkTarget, displayText?: string) => void;
  onUnlink: () => void;
  onClose: () => void;
}

export function HyperlinkPopover({
  deck,
  activeSlideIndex,
  ownerKind,
  existingLink,
  initialDisplayText = '',
  anchor,
  stageWidth,
  stageHeight,
  onApply,
  onUnlink,
  onClose
}: HyperlinkPopoverProps) {
  const defaultSlideTarget = useMemo(() => {
    if (existingLink?.kind === 'slide') return existingLink.slidePath;
    const nextIdx =
      deck.slides.length > 1 ? (activeSlideIndex + 1) % deck.slides.length : 0;
    return deck.slides[nextIdx]?.path || deck.slides[0]?.path || '';
  }, [deck.slides, activeSlideIndex, existingLink]);

  const [tab, setTab] = useState<'url' | 'slide'>(
    existingLink?.kind === 'slide' ? 'slide' : 'url'
  );
  const [urlValue, setUrlValue] = useState(
    existingLink?.kind === 'url' ? existingLink.url : ''
  );
  const [displayText, setDisplayText] = useState(initialDisplayText);
  const [selectedSlidePath, setSelectedSlidePath] =
    useState(defaultSlideTarget);
  const [error, setError] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);

  useOutsideClose(
    true,
    onClose,
    (target) => !!panelRef.current?.contains(target)
  );

  // Auto-focus URL input when opening in Web URL tab (1-second Cmd+K -> paste -> Enter flow).
  useEffect(() => {
    if (tab === 'url') {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
    }
  }, [tab]);

  const urlCheck = useMemo(() => normalizeHyperlinkUrl(urlValue), [urlValue]);

  const estimatedHeight = ownerKind === 'text' ? 350 : 300;
  const maxLeft = Math.max(8, (stageWidth || 960) - POPOVER_WIDTH - 8);
  const left = Math.round(Math.max(8, Math.min(anchor.left, maxLeft)));
  const preferredTop = anchor.top + anchor.height + 8;
  const maxTop = Math.max(8, (stageHeight || 600) - estimatedHeight - 8);
  const top = Math.round(Math.max(8, Math.min(preferredTop, maxTop)));

  const handleSubmit = (overrideSlidePath?: string) => {
    const nextDisplay =
      ownerKind === 'text' && displayText !== initialDisplayText
        ? displayText
        : undefined;
    if (tab === 'slide' || overrideSlidePath) {
      const slidePath = overrideSlidePath || selectedSlidePath;
      if (!slidePath) {
        setError('Choose a destination slide.');
        return;
      }
      onApply({ kind: 'slide', slidePath }, nextDisplay);
      return;
    }
    const check = normalizeHyperlinkUrl(urlValue);
    if (!check.valid) {
      setError(check.error || 'Enter a valid web address.');
      return;
    }
    onApply({ kind: 'url', url: check.normalized }, nextDisplay);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      handleSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      ref={panelRef}
      data-overlay
      data-hyperlink-popover
      role='dialog'
      aria-label={existingLink ? 'Edit Hyperlink' : 'Insert Hyperlink'}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      css={{
        position: 'absolute',
        left,
        top,
        zIndex: 45,
        width: POPOVER_WIDTH,
        padding: 12,
        borderRadius: 10,
        background: '#ffffff',
        border: `1px solid ${ZINC[200]}`,
        boxShadow:
          '0 4px 12px rgba(24,24,27,0.08), 0 14px 32px rgba(24,24,27,0.14)',
        boxSizing: 'border-box',
        pointerEvents: 'auto'
      }}
    >
      <div css={popStyles.header}>
        <div css={popStyles.title}>
          {existingLink ? 'Edit Hyperlink' : 'Insert Hyperlink'}
        </div>
        <span css={popStyles.ownerBadge}>
          {ownerKind === 'text' ? 'Text Selection' : 'Shape / Image'}
        </span>
      </div>

      {ownerKind === 'text' && (
        <div css={{ marginBottom: 9 }}>
          <div css={popStyles.fieldLabel}>
            <span>Display text</span>
          </div>
          <input
            type='text'
            value={displayText}
            onChange={(e) => setDisplayText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder='Link text shown on slide'
            aria-label='Display text'
            css={popStyles.input}
          />
        </div>
      )}

      <div css={popStyles.tabs} role='tablist' aria-label='Link target type'>
        <button
          type='button'
          role='tab'
          aria-selected={tab === 'url'}
          data-link-tab='url'
          onClick={() => {
            setTab('url');
            setError(null);
          }}
          css={popStyles.tab(tab === 'url')}
        >
          Web URL
        </button>
        <button
          type='button'
          role='tab'
          aria-selected={tab === 'slide'}
          data-link-tab='slide'
          onClick={() => {
            setTab('slide');
            setError(null);
          }}
          css={popStyles.tab(tab === 'slide')}
        >
          Slide in deck
        </button>
      </div>

      {tab === 'url' ? (
        <div>
          <div css={popStyles.fieldLabel}>
            <span>Web address</span>
            <span css={popStyles.hint}>Auto-adds https://</span>
          </div>
          <input
            ref={urlInputRef}
            type='text'
            value={urlValue}
            onChange={(e) => {
              setUrlValue(e.target.value);
              setError(null);
            }}
            onKeyDown={handleKeyDown}
            placeholder='https://example.com'
            aria-label='Web URL'
            css={popStyles.input}
          />
          {error ? (
            <div role='alert' css={popStyles.errorText}>
              {error}
            </div>
          ) : urlValue.trim() && urlCheck.valid ? (
            <div data-url-normalized-preview css={popStyles.previewText}>
              ✓ Normalized: {urlCheck.normalized}
            </div>
          ) : urlValue.trim() && !urlCheck.valid && urlCheck.error ? (
            <div role='alert' css={popStyles.errorText}>
              {urlCheck.error}
            </div>
          ) : null}
        </div>
      ) : (
        <div>
          <div css={popStyles.fieldLabel}>
            <span>Choose destination slide</span>
            <span css={popStyles.hint}>
              {deck.slides.length}{' '}
              {deck.slides.length === 1 ? 'slide' : 'slides'}
            </span>
          </div>
          <div css={popStyles.thumbGrid} data-slide-thumb-grid>
            {deck.slides.map((slide, idx) => {
              const selected = selectedSlidePath === slide.path;
              const title = slideDisplayTitle(slide, idx);
              return (
                <button
                  key={slide.path}
                  type='button'
                  data-slide-link-option={slide.path}
                  aria-pressed={selected}
                  aria-label={`Slide ${idx + 1}: ${title}`}
                  onClick={() => setSelectedSlidePath(slide.path)}
                  onDoubleClick={() => handleSubmit(slide.path)}
                  css={popStyles.thumbCard(selected)}
                >
                  <SlideThumbnailPreview deck={deck} slide={slide} />
                  <div css={popStyles.thumbMeta}>
                    <span css={popStyles.slideNumBadge(selected)}>
                      {idx + 1}
                    </span>
                    <span css={popStyles.thumbTitle}>{title}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div css={popStyles.footer}>
        {existingLink && (
          <button
            type='button'
            data-link-action='unlink'
            onClick={onUnlink}
            css={popStyles.unlinkBtn}
          >
            Unlink
          </button>
        )}
        <button
          type='button'
          data-link-action='cancel'
          onClick={onClose}
          css={popStyles.cancelBtn}
        >
          Cancel
        </button>
        <button
          type='button'
          data-link-action='apply'
          disabled={tab === 'url' ? !urlValue.trim() : !selectedSlidePath}
          onClick={() => handleSubmit()}
          css={popStyles.applyBtn(
            tab === 'url' ? !urlValue.trim() : !selectedSlidePath
          )}
        >
          Apply Link
        </button>
      </div>
    </div>
  );
}

const popStyles = {
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8
  },
  title: {
    fontSize: 13,
    fontWeight: 700,
    color: ZINC[900]
  },
  ownerBadge: {
    fontSize: 11,
    fontWeight: 500,
    color: ZINC[500]
  },
  fieldLabel: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    fontSize: 11,
    fontWeight: 600,
    color: ZINC[700],
    marginBottom: 4
  },
  hint: {
    fontSize: 10.5,
    fontWeight: 500,
    color: ZINC[400]
  },
  tabs: {
    display: 'flex',
    gap: 2,
    padding: 3,
    borderRadius: 8,
    background: ZINC[100],
    marginBottom: 10
  },
  tab: (active: boolean) => ({
    flex: 1,
    height: 26,
    border: 'none',
    borderRadius: 6,
    background: active ? '#ffffff' : 'transparent',
    color: active ? ZINC[900] : ZINC[500],
    fontSize: 12,
    fontWeight: active ? 600 : 500,
    cursor: 'pointer',
    boxShadow: active ? '0 1px 2px rgba(24,24,27,0.06)' : 'none'
  }),
  input: {
    width: '100%',
    height: 32,
    padding: '0 10px',
    borderRadius: 7,
    border: `1px solid ${ZINC[200]}`,
    background: ZINC[50],
    color: ZINC[900],
    fontSize: 12.5,
    boxSizing: 'border-box' as const,
    '&:focus': {
      background: '#fff',
      borderColor: ACCENT,
      outline: 'none',
      boxShadow: '0 0 0 3px rgba(37,99,235,0.12)'
    }
  },
  previewText: {
    marginTop: 5,
    fontSize: 11,
    fontWeight: 500,
    color: '#059669',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const
  },
  errorText: {
    marginTop: 5,
    fontSize: 11,
    fontWeight: 500,
    color: '#dc2626',
    lineHeight: 1.35
  },
  thumbGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, 1fr)',
    gap: 7,
    maxHeight: 204,
    overflowY: 'auto' as const,
    paddingRight: 2
  },
  thumbCard: (selected: boolean) => ({
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 5,
    padding: 5,
    borderRadius: 8,
    border: `1.5px solid ${selected ? ACCENT : ZINC[200]}`,
    background: selected ? ACCENT_SOFT : '#ffffff',
    textAlign: 'left' as const,
    cursor: 'pointer',
    '&:hover': selected ? {} : { borderColor: ZINC[400] }
  }),
  thumbMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    minWidth: 0
  },
  slideNumBadge: (selected: boolean) => ({
    flex: '0 0 auto',
    minWidth: 17,
    height: 16,
    padding: '0 4px',
    borderRadius: 4,
    background: selected ? ACCENT : ZINC[100],
    color: selected ? '#fff' : ZINC[500],
    fontSize: 10,
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center'
  }),
  thumbTitle: {
    fontSize: 11,
    fontWeight: 500,
    color: ZINC[700],
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    marginTop: 12,
    paddingTop: 10,
    borderTop: `1px solid ${ZINC[100]}`
  },
  unlinkBtn: {
    marginRight: 'auto',
    height: 30,
    padding: '0 10px',
    borderRadius: 7,
    border: '1px solid #fecaca',
    background: '#fff',
    color: '#dc2626',
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    '&:hover': { background: '#fef2f2' }
  },
  cancelBtn: {
    height: 30,
    padding: '0 11px',
    borderRadius: 7,
    border: `1px solid ${ZINC[200]}`,
    background: '#fff',
    color: ZINC[700],
    fontSize: 12,
    fontWeight: 500,
    cursor: 'pointer',
    '&:hover': { background: ZINC[100] }
  },
  applyBtn: (disabled: boolean) => ({
    height: 30,
    padding: '0 13px',
    borderRadius: 7,
    border: 'none',
    background: ACCENT,
    color: '#fff',
    fontSize: 12,
    fontWeight: 600,
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.45 : 1,
    '&:hover': disabled ? {} : { background: '#1d4ed8' }
  })
};
