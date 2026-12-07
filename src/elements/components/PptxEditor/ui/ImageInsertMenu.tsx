import React, { useRef, useState } from 'react';
import { featheryWindow } from '../../../../utils/browser';
import { ZINC } from '../../DocxEditor/DocxToolbar/styles';
import type { PictureFitMode } from '../core/model/edit';
import {
  fetchImageFromUrl,
  readImageFromClipboard,
  readImageFromFile,
  type LoadedImageAsset
} from './imageUtils';
import { styles } from './toolbarStyles';
import { useOutsideClose } from './useOutsideClose';

const ACCENT = '#2563eb';
const ACCENT_SOFT = '#eff6ff';
const POPOVER_WIDTH = 300;

export function ImageSourcePanel({
  mode,
  fitMode,
  onFitModeChange,
  onAssetReady,
  onClose
}: {
  mode: 'insert' | 'replace';
  fitMode?: PictureFitMode;
  onFitModeChange?: (mode: PictureFitMode) => void;
  onAssetReady: (asset: LoadedImageAsset) => void;
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlValue, setUrlValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const asset = await readImageFromFile(file);
      onAssetReady(asset);
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not read image file.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleApplyUrl = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const asset = await fetchImageFromUrl(urlValue);
      onAssetReady(asset);
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Could not load image from URL.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePaste = async () => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const asset = await readImageFromClipboard();
      if (!asset) {
        setInfo(
          'No image found on clipboard. Copy an image or press ⌘V / Ctrl+V directly on the slide.'
        );
        return;
      }
      onAssetReady(asset);
      onClose();
    } catch (err: unknown) {
      setInfo(
        err instanceof Error
          ? err.message
          : 'Press ⌘V / Ctrl+V directly on the slide to paste an image.'
      );
    } finally {
      setBusy(false);
    }
  };

  const isReplace = mode === 'replace';

  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div css={{ padding: '2px 4px 6px' }}>
        <div css={{ fontSize: 12.5, fontWeight: 700, color: ZINC[900] }}>
          {isReplace ? 'Replace image' : 'Insert image'}
        </div>
        <div css={{ fontSize: 11, color: ZINC[500], marginTop: 1 }}>
          {isReplace
            ? 'Keeps frame position, size & corner mask'
            : 'Upload, paste, URL, or drop onto slide'}
        </div>
      </div>

      <button
        type='button'
        disabled={busy}
        data-image-action='upload'
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => fileRef.current?.click()}
        css={panelStyles.rowBtn}
      >
        <svg
          width={15}
          height={15}
          viewBox='0 0 24 24'
          css={panelStyles.rowIcon}
        >
          <path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' />
          <polyline points='17 8 12 3 7 8' />
          <line x1='12' y1='3' x2='12' y2='15' />
        </svg>
        <span>Upload from device</span>
      </button>

      <button
        type='button'
        disabled={busy}
        data-image-action='url-toggle'
        aria-expanded={urlOpen}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setUrlOpen((v) => !v);
          setError(null);
          setInfo(null);
        }}
        css={{
          ...panelStyles.rowBtn,
          ...(urlOpen ? { background: ACCENT_SOFT, color: ACCENT } : {})
        }}
      >
        <svg
          width={15}
          height={15}
          viewBox='0 0 24 24'
          css={panelStyles.rowIcon}
        >
          <circle cx='12' cy='12' r='9' />
          <line x1='3' y1='12' x2='21' y2='12' />
          <path d='M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18' />
        </svg>
        <span>{isReplace ? 'Replace from URL' : 'Insert from URL'}</span>
      </button>

      {urlOpen && (
        <div
          css={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: '6px 4px 4px'
          }}
        >
          <input
            type='text'
            value={urlValue}
            disabled={busy}
            onChange={(e) => {
              setUrlValue(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                handleApplyUrl();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder='https://example.com/photo.jpg'
            aria-label='Image URL'
            css={panelStyles.urlInput}
          />
          <div css={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button
              type='button'
              disabled={busy || !urlValue.trim()}
              data-image-action='url-submit'
              onClick={() => handleApplyUrl()}
              css={panelStyles.primaryBtn(busy || !urlValue.trim())}
            >
              {busy ? 'Loading…' : isReplace ? 'Replace' : 'Insert'}
            </button>
          </div>
        </div>
      )}

      <button
        type='button'
        disabled={busy}
        data-image-action='paste'
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => handlePaste()}
        css={panelStyles.rowBtn}
      >
        <svg
          width={15}
          height={15}
          viewBox='0 0 24 24'
          css={panelStyles.rowIcon}
        >
          <rect x='9' y='9' width='12' height='12' rx='2' />
          <path d='M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' />
        </svg>
        <span>Paste from clipboard</span>
        <span css={{ marginLeft: 'auto', fontSize: 10.5, color: ZINC[400] }}>
          ⌘V
        </span>
      </button>

      {error && (
        <div role='alert' css={panelStyles.errorBox}>
          {error}
        </div>
      )}
      {info && <div css={panelStyles.infoBox}>{info}</div>}

      {isReplace && fitMode && onFitModeChange && (
        <div css={panelStyles.fitRow}>
          <span>Scaling</span>
          <div
            css={panelStyles.segmented}
            role='group'
            aria-label='Scaling mode'
          >
            <button
              type='button'
              aria-pressed={fitMode === 'fill'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onFitModeChange('fill')}
              css={panelStyles.segBtn(fitMode === 'fill')}
            >
              Fill (Crop)
            </button>
            <button
              type='button'
              aria-pressed={fitMode === 'fit'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onFitModeChange('fit')}
              css={panelStyles.segBtn(fitMode === 'fit')}
            >
              Fit (Whole)
            </button>
          </div>
        </div>
      )}

      <input
        ref={fileRef}
        type='file'
        accept='image/*'
        onChange={(e) => handleFileChange(e)}
        css={{ display: 'none' }}
      />
    </div>
  );
}

export function ImageInsertMenu({
  disabled,
  onInsertImage
}: {
  disabled?: boolean;
  onInsertImage: (asset: LoadedImageAsset) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 8, top: 44 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = () => setOpen(false);

  useOutsideClose(
    open,
    close,
    (t) => !!btnRef.current?.contains(t) || !!panelRef.current?.contains(t)
  );

  const handleToggle = () => {
    if (disabled) return;
    if (!open) {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) {
        const vw = featheryWindow().innerWidth ?? 1024;
        const left = Math.max(8, Math.min(r.left, vw - POPOVER_WIDTH - 8));
        setPos({ left, top: r.bottom + 5 });
      }
      setOpen(true);
    } else {
      close();
    }
  };

  return (
    <span css={{ display: 'inline-flex' }}>
      <button
        ref={btnRef}
        type='button'
        title='Insert image'
        aria-label='Insert image'
        aria-haspopup='true'
        aria-expanded={open}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleToggle}
        css={{
          ...styles.btn(open, disabled),
          ...(open ? { background: ACCENT_SOFT, color: ACCENT } : {})
        }}
      >
        <svg
          viewBox='0 0 24 24'
          width={15}
          height={15}
          css={{
            flex: '0 0 auto',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.8,
            strokeLinejoin: 'round'
          }}
        >
          <rect x='3.5' y='4.5' width='17' height='15' rx='2' />
          <path d='M3.5 16l5-5 4 4 3-3 5 4.5' />
          <circle cx='9' cy='9.5' r='1.3' />
        </svg>
        <span>Image</span>
        <span css={{ fontSize: 9, color: open ? ACCENT : ZINC[500] }}>▾</span>
      </button>

      {open && (
        <div
          ref={panelRef}
          role='group'
          aria-label='Insert image options'
          data-image-insert-menu
          css={panelStyles.popover(pos.left, pos.top)}
        >
          <ImageSourcePanel
            mode='insert'
            onAssetReady={onInsertImage}
            onClose={close}
          />
        </div>
      )}
    </span>
  );
}

const panelStyles = {
  popover: (left: number, top: number) => ({
    position: 'fixed' as const,
    left,
    top,
    zIndex: 70,
    width: POPOVER_WIDTH,
    padding: 10,
    background: '#fff',
    border: `1px solid ${ZINC[200]}`,
    borderRadius: 10,
    boxShadow: '0 4px 12px rgba(24,24,27,.07), 0 14px 32px rgba(24,24,27,.12)'
  }),
  rowBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    height: 32,
    padding: '0 8px',
    border: 'none',
    borderRadius: 6,
    background: 'transparent',
    color: ZINC[700],
    fontSize: 12.5,
    fontWeight: 500,
    textAlign: 'left' as const,
    cursor: 'pointer',
    '&:hover': { background: ZINC[100], color: ZINC[900] },
    '&:disabled': { opacity: 0.45, cursor: 'default' }
  },
  rowIcon: {
    flex: '0 0 auto',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const
  },
  urlInput: {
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
  primaryBtn: (disabled: boolean) => ({
    height: 28,
    padding: '0 12px',
    border: 'none',
    borderRadius: 6,
    background: ACCENT,
    color: '#fff',
    fontSize: 12,
    fontWeight: 600,
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.45 : 1,
    '&:hover': disabled ? {} : { background: '#1d4ed8' }
  }),
  errorBox: {
    marginTop: 4,
    padding: '6px 8px',
    borderRadius: 6,
    background: '#fef2f2',
    border: '1px solid #fecaca',
    color: '#b91c1c',
    fontSize: 11.5,
    lineHeight: 1.35
  },
  infoBox: {
    marginTop: 4,
    padding: '6px 8px',
    borderRadius: 6,
    background: ZINC[50],
    border: `1px solid ${ZINC[200]}`,
    color: ZINC[700],
    fontSize: 11.5,
    lineHeight: 1.35
  },
  fitRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 6,
    paddingTop: 8,
    borderTop: `1px solid ${ZINC[100]}`,
    fontSize: 11.5,
    color: ZINC[700]
  },
  segmented: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: 2,
    borderRadius: 7,
    background: ZINC[100],
    border: `1px solid ${ZINC[200]}`
  },
  segBtn: (active: boolean) => ({
    height: 22,
    padding: '0 8px',
    border: 'none',
    borderRadius: 5,
    background: active ? '#fff' : 'transparent',
    color: active ? ZINC[900] : ZINC[500],
    fontSize: 11,
    fontWeight: active ? 600 : 500,
    cursor: 'pointer',
    boxShadow: active ? '0 1px 2px rgba(24,24,27,0.08)' : 'none'
  })
};
