import React, { useEffect, useRef, useState } from 'react';
import { ZINC } from '../../DocxEditor/DocxToolbar/styles';
import {
  readPictureAltText,
  readPictureCornerRadius,
  readPictureFitMode,
  type PictureCornerRadiusPreset,
  type PictureFitMode
} from '../core/model/edit';
import type { Shape } from '../core/model/types';
import { ImageSourcePanel } from './ImageInsertMenu';
import type { LoadedImageAsset } from './imageUtils';
import { useOutsideClose } from './useOutsideClose';

const ACCENT = '#2563eb';
const ACCENT_SOFT = '#eff6ff';

type ActiveSubPopover = 'replace' | 'radius' | 'alt' | null;

const RADIUS_PRESETS: ReadonlyArray<{
  value: PictureCornerRadiusPreset;
  label: string;
}> = [
  { value: 'none', label: 'Square (0)' },
  { value: 'sm', label: 'Subtle (8)' },
  { value: 'md', label: 'Rounded (16)' },
  { value: 'lg', label: 'Soft (24)' },
  { value: 'pill', label: 'Pill' },
  { value: 'circle', label: 'Circle' }
];

export interface FloatingImageBarProps {
  shape: Shape;
  box: { left: number; top: number; width: number; height: number };
  stageWidth: number;
  isCropping: boolean;
  hasLink?: boolean;
  onReplaceImage: (asset: LoadedImageAsset, fitMode: PictureFitMode) => void;
  onToggleCrop: () => void;
  onResetCrop: () => void;
  onToggleFitMode: (nextMode: PictureFitMode) => void;
  onSelectCornerRadius: (preset: PictureCornerRadiusPreset) => void;
  onSaveAltText: (altText: string) => void;
  onOpenLink?: () => void;
  onDelete: () => void;
}

export function FloatingImageBar({
  shape,
  box,
  stageWidth,
  isCropping,
  hasLink = false,
  onReplaceImage,
  onToggleCrop,
  onResetCrop,
  onToggleFitMode,
  onSelectCornerRadius,
  onSaveAltText,
  onOpenLink,
  onDelete
}: FloatingImageBarProps) {
  const [subPopover, setSubPopover] = useState<ActiveSubPopover>(null);
  const [replaceFitMode, setReplaceFitMode] = useState<PictureFitMode>('fill');
  const [altDraft, setAltDraft] = useState(() => readPictureAltText(shape));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSubPopover(null);
    setAltDraft(readPictureAltText(shape));
  }, [shape.id, isCropping]);

  useOutsideClose(
    subPopover !== null,
    () => setSubPopover(null),
    (target) => !!rootRef.current?.contains(target)
  );

  const fitMode = readPictureFitMode(shape);
  const currentRadius = readPictureCornerRadius(shape);
  const currentAlt = readPictureAltText(shape);

  const barWidth = isCropping ? 236 : onOpenLink ? 410 : 368;
  const barHeight = 38;
  const placeBelow = box.top < barHeight + 16;
  const top = placeBelow ? box.top + box.height + 12 : box.top - barHeight - 10;
  const preferredLeft = box.left + box.width / 2 - barWidth / 2;
  const maxLeft = Math.max(8, (stageWidth || 960) - barWidth - 8);
  const left = Math.round(Math.max(8, Math.min(preferredLeft, maxLeft)));

  const handleSaveAlt = () => {
    onSaveAltText(altDraft);
    setSubPopover(null);
  };

  return (
    <div
      ref={rootRef}
      data-overlay
      data-floating-image-bar
      role='toolbar'
      aria-label='Image actions'
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      css={{
        position: 'absolute',
        left,
        top,
        zIndex: 35,
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        pointerEvents: 'auto'
      }}
    >
      <div css={barStyles.pill}>
        {isCropping ? (
          <>
            <span css={barStyles.cropHint}>Drag crop edges</span>
            <span css={barStyles.sep} />
            <button
              type='button'
              title='Reset crop'
              aria-label='Reset crop'
              data-floating-crop-reset
              onClick={onResetCrop}
              css={barStyles.btn()}
            >
              Reset
            </button>
            <button
              type='button'
              title='Done cropping'
              aria-label='Done cropping'
              data-floating-crop-done
              onClick={onToggleCrop}
              css={barStyles.doneBtn}
            >
              Done
            </button>
          </>
        ) : (
          <>
            <button
              type='button'
              title='Replace image'
              aria-label='Replace image'
              aria-haspopup='true'
              aria-expanded={subPopover === 'replace'}
              data-floating-action='replace'
              onClick={() =>
                setSubPopover((cur) => (cur === 'replace' ? null : 'replace'))
              }
              css={barStyles.primaryBtn(subPopover === 'replace')}
            >
              <svg
                width={13}
                height={13}
                viewBox='0 0 24 24'
                css={barStyles.icon}
              >
                <polyline points='23 4 23 10 17 10' />
                <polyline points='1 20 1 14 7 14' />
                <path d='M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' />
              </svg>
              <span>Replace</span>
              <span css={{ fontSize: 9 }}>▾</span>
            </button>

            <span css={barStyles.sep} />

            <button
              type='button'
              title='Crop image'
              aria-label='Crop image'
              data-floating-action='crop'
              onClick={() => {
                setSubPopover(null);
                onToggleCrop();
              }}
              css={barStyles.btn()}
            >
              <svg
                width={13}
                height={13}
                viewBox='0 0 24 24'
                css={barStyles.icon}
              >
                <path d='M6.13 1L6 16a2 2 0 0 0 2 2h15' />
                <path d='M1 6.13L16 6a2 2 0 0 1 2 2v15' />
              </svg>
              <span>Crop</span>
            </button>

            <button
              type='button'
              title={
                fitMode === 'fill'
                  ? 'Currently Fill (cover). Switch to Fit (show whole image)'
                  : 'Currently Fit (whole). Switch to Fill (cover frame)'
              }
              aria-label={`Image scaling: ${
                fitMode === 'fill' ? 'Fill' : 'Fit'
              }`}
              data-floating-action='fit-toggle'
              onClick={() => {
                setSubPopover(null);
                onToggleFitMode(fitMode === 'fill' ? 'fit' : 'fill');
              }}
              css={barStyles.btn()}
            >
              <span>{fitMode === 'fill' ? 'Fill' : 'Fit'} ⇄</span>
            </button>

            <button
              type='button'
              title='Corner radius & mask'
              aria-label='Corner radius'
              aria-haspopup='true'
              aria-expanded={subPopover === 'radius'}
              data-floating-action='radius'
              onClick={() =>
                setSubPopover((cur) => (cur === 'radius' ? null : 'radius'))
              }
              css={barStyles.btn(subPopover === 'radius')}
            >
              <span>Radius</span>
              <span css={{ fontSize: 9 }}>▾</span>
            </button>

            <button
              type='button'
              title={currentAlt ? `Alt text: ${currentAlt}` : 'Edit alt text'}
              aria-label='Alt text'
              aria-haspopup='true'
              aria-expanded={subPopover === 'alt'}
              data-floating-action='alt'
              onClick={() => {
                setAltDraft(readPictureAltText(shape));
                setSubPopover((cur) => (cur === 'alt' ? null : 'alt'));
              }}
              css={barStyles.btn(subPopover === 'alt')}
            >
              <span>Alt</span>
            </button>

            {onOpenLink && (
              <button
                type='button'
                title={hasLink ? 'Edit image hyperlink' : 'Add image hyperlink'}
                aria-label={
                  hasLink ? 'Edit image hyperlink' : 'Add image hyperlink'
                }
                data-floating-action='link'
                onClick={() => {
                  setSubPopover(null);
                  onOpenLink();
                }}
                css={
                  hasLink
                    ? {
                        ...barStyles.btn(false),
                        background: ACCENT_SOFT,
                        color: ACCENT
                      }
                    : barStyles.btn(false)
                }
              >
                <svg
                  width={13}
                  height={13}
                  viewBox='0 0 24 24'
                  css={barStyles.icon}
                >
                  <path d='M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' />
                  <path d='M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' />
                </svg>
              </button>
            )}

            <span css={barStyles.sep} />

            <button
              type='button'
              title='Delete image'
              aria-label='Delete image'
              data-floating-action='delete'
              onClick={onDelete}
              css={barStyles.dangerBtn}
            >
              <svg
                width={13}
                height={13}
                viewBox='0 0 24 24'
                css={barStyles.icon}
              >
                <polyline points='3 6 5 6 21 6' />
                <path d='M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' />
                <path d='M10 11v6M14 11v6' />
                <path d='M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' />
              </svg>
            </button>
          </>
        )}
      </div>

      {!isCropping && subPopover === 'replace' && (
        <div
          role='group'
          aria-label='Replace image options'
          data-floating-popover='replace'
          css={{
            ...barStyles.subPopover(300),
            alignSelf: 'flex-start'
          }}
        >
          <ImageSourcePanel
            mode='replace'
            fitMode={replaceFitMode}
            onFitModeChange={setReplaceFitMode}
            onAssetReady={(asset) => onReplaceImage(asset, replaceFitMode)}
            onClose={() => setSubPopover(null)}
          />
        </div>
      )}

      {!isCropping && subPopover === 'radius' && (
        <div
          role='group'
          aria-label='Corner radius presets'
          data-floating-popover='radius'
          css={barStyles.subPopover(168)}
        >
          {RADIUS_PRESETS.map((preset) => {
            const active = currentRadius === preset.value;
            return (
              <button
                key={preset.value}
                type='button'
                data-radius-preset={preset.value}
                aria-pressed={active}
                onClick={() => {
                  onSelectCornerRadius(preset.value);
                  setSubPopover(null);
                }}
                css={barStyles.menuItem(active)}
              >
                <span>{preset.label}</span>
                {active && <span>✓</span>}
              </button>
            );
          })}
        </div>
      )}

      {!isCropping && subPopover === 'alt' && (
        <div
          role='group'
          aria-label='Image alt text'
          data-floating-popover='alt'
          css={barStyles.subPopover(268)}
        >
          <div
            css={{
              fontSize: 11.5,
              fontWeight: 600,
              color: ZINC[700],
              marginBottom: 6
            }}
          >
            Alt text (accessibility)
          </div>
          <input
            type='text'
            value={altDraft}
            onChange={(e) => setAltDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                handleSaveAlt();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setSubPopover(null);
              }
            }}
            placeholder='Describe this image for screen readers…'
            aria-label='Image alt text'
            css={barStyles.altInput}
          />
          <div
            css={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 6,
              marginTop: 8
            }}
          >
            <button
              type='button'
              onClick={() => setSubPopover(null)}
              css={barStyles.btn()}
            >
              Cancel
            </button>
            <button
              type='button'
              data-alt-save
              onClick={handleSaveAlt}
              css={barStyles.saveBtn}
            >
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const barStyles = {
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
    padding: 4,
    borderRadius: 10,
    background: '#ffffff',
    border: `1px solid ${ZINC[200]}`,
    boxShadow: '0 4px 16px rgba(24,24,27,0.12), 0 0 0 1px rgba(24,24,27,0.04)'
  },
  cropHint: {
    fontSize: 11.5,
    fontWeight: 600,
    color: ZINC[500],
    padding: '0 6px',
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
  btn: (active = false) => ({
    height: 28,
    padding: '0 8px',
    border: 'none',
    borderRadius: 7,
    background: active ? ZINC[900] : 'transparent',
    color: active ? '#fff' : ZINC[700],
    fontSize: 12,
    fontWeight: 500,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    cursor: 'pointer',
    whiteSpace: 'nowrap' as const,
    '&:hover': active ? {} : { background: ZINC[100], color: ZINC[900] }
  }),
  primaryBtn: (active: boolean) => ({
    height: 28,
    padding: '0 9px',
    border: 'none',
    borderRadius: 7,
    background: active ? ACCENT : ACCENT_SOFT,
    color: active ? '#fff' : ACCENT,
    fontSize: 12,
    fontWeight: 600,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    cursor: 'pointer',
    whiteSpace: 'nowrap' as const,
    '&:hover': active ? {} : { background: '#dbeafe' }
  }),
  doneBtn: {
    height: 28,
    padding: '0 11px',
    border: 'none',
    borderRadius: 7,
    background: ZINC[900],
    color: '#fff',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap' as const,
    '&:hover': { background: ZINC[700] }
  },
  dangerBtn: {
    height: 28,
    width: 28,
    padding: 0,
    border: 'none',
    borderRadius: 7,
    background: 'transparent',
    color: ZINC[500],
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    '&:hover': { background: '#fef2f2', color: '#dc2626' }
  },
  subPopover: (width: number) => ({
    marginTop: 6,
    width,
    padding: 8,
    borderRadius: 10,
    background: '#fff',
    border: `1px solid ${ZINC[200]}`,
    boxShadow: '0 4px 12px rgba(24,24,27,0.08), 0 14px 30px rgba(24,24,27,0.14)'
  }),
  menuItem: (active: boolean) => ({
    width: '100%',
    height: 30,
    padding: '0 8px',
    border: 'none',
    borderRadius: 6,
    background: active ? ACCENT_SOFT : 'transparent',
    color: active ? ACCENT : ZINC[700],
    fontSize: 12,
    fontWeight: active ? 600 : 500,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    cursor: 'pointer',
    '&:hover': active ? {} : { background: ZINC[100], color: ZINC[900] }
  }),
  altInput: {
    width: '100%',
    height: 30,
    padding: '0 9px',
    borderRadius: 6,
    border: `1px solid ${ZINC[200]}`,
    background: ZINC[50],
    color: ZINC[900],
    fontSize: 12,
    boxSizing: 'border-box' as const,
    '&:focus': {
      background: '#fff',
      borderColor: ACCENT,
      outline: 'none',
      boxShadow: '0 0 0 3px rgba(37,99,235,0.12)'
    }
  },
  saveBtn: {
    height: 28,
    padding: '0 12px',
    border: 'none',
    borderRadius: 6,
    background: ACCENT,
    color: '#fff',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    '&:hover': { background: '#1d4ed8' }
  }
};
