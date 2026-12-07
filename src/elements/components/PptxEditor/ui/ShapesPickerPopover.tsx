import React, { useMemo, useRef, useState } from 'react';
import { featheryWindow } from '../../../../utils/browser';
import { ZINC } from '../../DocxEditor/DocxToolbar/styles';
import {
  DEFAULT_RECENT_SHAPE_IDS,
  SHAPE_CATEGORIES,
  SHAPE_CATALOG,
  filterShapeCatalog,
  type IconPrimitive,
  type ShapeCatalogItem,
  type ShapeCategoryId
} from '../core/model/shapeCatalog';
import { styles } from './toolbarStyles';
import { useOutsideClose } from './useOutsideClose';

const RECENT_SHAPES_STORAGE_KEY = 'feathery:pptx:recent-shapes';
const MAX_RECENT_SHAPES = 6;
const POPOVER_WIDTH = 326;
const POPOVER_ESTIMATED_HEIGHT = 408;

const ACCENT = '#2563eb';
const ACCENT_SOFT = '#eff6ff';
const ACCENT_BORDER = '#bfdbfe';

function loadRecentShapeIds(): string[] {
  try {
    const raw = featheryWindow().localStorage?.getItem(
      RECENT_SHAPES_STORAGE_KEY
    );
    if (!raw) return [...DEFAULT_RECENT_SHAPE_IDS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_RECENT_SHAPE_IDS];
    const valid = parsed.filter(
      (id): id is string =>
        typeof id === 'string' && SHAPE_CATALOG.some((s) => s.id === id)
    );
    return valid.length
      ? valid.slice(0, MAX_RECENT_SHAPES)
      : [...DEFAULT_RECENT_SHAPE_IDS];
  } catch {
    return [...DEFAULT_RECENT_SHAPE_IDS];
  }
}

function saveRecentShapeIds(ids: string[]): void {
  try {
    featheryWindow().localStorage?.setItem(
      RECENT_SHAPES_STORAGE_KEY,
      JSON.stringify(ids.slice(0, MAX_RECENT_SHAPES))
    );
  } catch {
    // Ignore storage errors in sandboxed/private iframes
  }
}

function renderIconPrimitive(prim: IconPrimitive, index: number) {
  switch (prim.tag) {
    case 'rect':
      return (
        <rect
          key={index}
          x={prim.x}
          y={prim.y}
          width={prim.width}
          height={prim.height}
          rx={prim.rx}
        />
      );
    case 'ellipse':
      return (
        <ellipse
          key={index}
          cx={prim.cx}
          cy={prim.cy}
          rx={prim.rx}
          ry={prim.ry}
        />
      );
    case 'circle':
      return <circle key={index} cx={prim.cx} cy={prim.cy} r={prim.r} />;
    case 'polygon':
      return <polygon key={index} points={prim.points} />;
    case 'polyline':
      return <polyline key={index} points={prim.points} />;
    case 'line':
      return (
        <line key={index} x1={prim.x1} y1={prim.y1} x2={prim.x2} y2={prim.y2} />
      );
    case 'path':
      return <path key={index} d={prim.d} />;
  }
}

function ShapeTile({
  shape,
  onSelect,
  onHover
}: {
  shape: ShapeCatalogItem;
  onSelect: (shape: ShapeCatalogItem) => void;
  onHover: (name: string | null) => void;
}) {
  return (
    <button
      type='button'
      aria-label={shape.name}
      title={shape.name}
      data-shape-picker-item={shape.id}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => onHover(shape.name)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(shape.name)}
      onBlur={() => onHover(null)}
      onClick={() => onSelect(shape)}
      css={pickerStyles.tile}
    >
      <svg
        viewBox='0 0 24 24'
        width={21}
        height={21}
        css={{
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.75,
          strokeLinecap: 'round',
          strokeLinejoin: 'round'
        }}
      >
        {shape.icon.map((prim, idx) => renderIconPrimitive(prim, idx))}
      </svg>
    </button>
  );
}

export function ShapesPickerPopover({
  disabled,
  onInsertShape
}: {
  disabled?: boolean;
  onInsertShape: (shape: ShapeCatalogItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 8, top: 44 });
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<ShapeCategoryId | 'all'>('all');
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [recentIds, setRecentIds] = useState<string[]>(loadRecentShapeIds);

  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const close = () => {
    setOpen(false);
    setHoveredName(null);
  };

  useOutsideClose(
    open,
    close,
    (t) => !!btnRef.current?.contains(t) || !!panelRef.current?.contains(t)
  );

  const filtered = useMemo(
    () => filterShapeCatalog(search, category),
    [search, category]
  );

  const recentShapes = useMemo(
    () =>
      recentIds
        .map((id) => SHAPE_CATALOG.find((s) => s.id === id))
        .filter((s): s is ShapeCatalogItem => !!s),
    [recentIds]
  );

  const categoriesToShow =
    category === 'all'
      ? SHAPE_CATEGORIES
      : SHAPE_CATEGORIES.filter((c) => c.id === category);

  const handleToggle = () => {
    if (disabled) return;
    if (!open) {
      const r = btnRef.current?.getBoundingClientRect();
      if (r) {
        const vw = featheryWindow().innerWidth ?? 1024;
        const vh = featheryWindow().innerHeight ?? 768;
        const left = Math.max(8, Math.min(r.left, vw - POPOVER_WIDTH - 8));
        const top = Math.max(
          8,
          Math.min(r.bottom + 5, vh - POPOVER_ESTIMATED_HEIGHT - 8)
        );
        setPos({ left, top });
      }
      setSearch('');
      setHoveredName(null);
      setOpen(true);
      requestAnimationFrame(() => searchRef.current?.focus());
    } else {
      close();
    }
  };

  const handlePickShape = (shape: ShapeCatalogItem) => {
    onInsertShape(shape);
    setRecentIds((prev) => {
      const next = [shape.id, ...prev.filter((id) => id !== shape.id)].slice(
        0,
        MAX_RECENT_SHAPES
      );
      saveRecentShapeIds(next);
      return next;
    });
    close();
  };

  const showRecent =
    !search.trim() && category === 'all' && recentShapes.length > 0;

  return (
    <span css={{ display: 'inline-flex' }}>
      <button
        ref={btnRef}
        type='button'
        title='Shapes'
        aria-label='Shapes'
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
          <rect x='3.5' y='4.5' width='8.5' height='8.5' rx='1.5' />
          <circle cx='16' cy='15.5' r='4.5' />
        </svg>
        <span>Shapes</span>
        <span css={{ fontSize: 9, color: open ? ACCENT : ZINC[500] }}>▾</span>
      </button>

      {open && (
        <div
          ref={panelRef}
          role='group'
          aria-label='Shapes library'
          data-shapes-picker
          css={pickerStyles.panel(pos.left, pos.top)}
        >
          <div css={pickerStyles.searchWrap}>
            <svg
              width={14}
              height={14}
              viewBox='0 0 24 24'
              css={pickerStyles.searchIcon}
            >
              <circle cx='11' cy='11' r='8' />
              <line x1='21' y1='21' x2='16.65' y2='16.65' />
            </svg>
            <input
              ref={searchRef}
              type='text'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (filtered.length > 0) handlePickShape(filtered[0]);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  close();
                }
              }}
              placeholder={`Search ${SHAPE_CATALOG.length} shapes (e.g. arrow, callout, star)…`}
              aria-label='Search shapes'
              css={pickerStyles.searchInput}
            />
          </div>

          <div
            css={pickerStyles.pills}
            role='tablist'
            aria-label='Shape categories'
          >
            <button
              type='button'
              role='tab'
              aria-selected={category === 'all'}
              aria-label='All shapes'
              data-shape-category='all'
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setCategory('all')}
              css={pickerStyles.pill(category === 'all')}
            >
              All
            </button>
            {SHAPE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type='button'
                role='tab'
                aria-selected={category === cat.id}
                aria-label={cat.label}
                data-shape-category={cat.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCategory(cat.id)}
                css={pickerStyles.pill(category === cat.id)}
              >
                {cat.shortLabel}
              </button>
            ))}
          </div>

          <div css={pickerStyles.scrollArea}>
            {showRecent && (
              <div data-shapes-recent>
                <div css={pickerStyles.sectionLabel}>Recently Used</div>
                <div css={{ ...pickerStyles.grid, marginBottom: 6 }}>
                  {recentShapes.map((shape) => (
                    <ShapeTile
                      key={`recent-${shape.id}`}
                      shape={shape}
                      onSelect={handlePickShape}
                      onHover={setHoveredName}
                    />
                  ))}
                </div>
              </div>
            )}

            {categoriesToShow.map((cat) => {
              const list = filtered.filter((s) => s.category === cat.id);
              if (!list.length) return null;
              return (
                <div key={cat.id} data-shapes-section={cat.id}>
                  <div css={pickerStyles.sectionLabel}>
                    {cat.label} ({list.length})
                  </div>
                  <div css={pickerStyles.grid}>
                    {list.map((shape) => (
                      <ShapeTile
                        key={shape.id}
                        shape={shape}
                        onSelect={handlePickShape}
                        onHover={setHoveredName}
                      />
                    ))}
                  </div>
                </div>
              );
            })}

            {!filtered.length && (
              <div css={pickerStyles.empty}>
                No shapes matching &ldquo;{search}&rdquo;
              </div>
            )}
          </div>

          <div css={pickerStyles.footer} data-shapes-footer>
            <strong css={{ color: ZINC[900], fontWeight: 600 }}>
              {hoveredName || 'Hover a shape to preview'}
            </strong>
            <span>
              {hoveredName
                ? 'Click to insert'
                : `${filtered.length} ${
                    filtered.length === 1 ? 'shape' : 'shapes'
                  }`}
            </span>
          </div>
        </div>
      )}
    </span>
  );
}

const pickerStyles = {
  panel: (left: number, top: number) => ({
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
  searchWrap: {
    position: 'relative' as const,
    marginBottom: 8
  },
  searchIcon: {
    position: 'absolute' as const,
    left: 9,
    top: '50%',
    transform: 'translateY(-50%)',
    color: ZINC[400],
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    pointerEvents: 'none' as const
  },
  searchInput: {
    width: '100%',
    height: 32,
    padding: '0 10px 0 30px',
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
  pills: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    marginBottom: 9,
    overflowX: 'auto' as const,
    scrollbarWidth: 'none' as const
  },
  pill: (active: boolean) => ({
    height: 23,
    padding: '0 8px',
    borderRadius: 99,
    border: `1px solid ${active ? ZINC[900] : ZINC[200]}`,
    background: active ? ZINC[900] : '#fff',
    color: active ? '#fff' : ZINC[700],
    fontSize: 11,
    fontWeight: 500,
    cursor: 'pointer',
    whiteSpace: 'nowrap' as const,
    '&:hover': active ? {} : { background: ZINC[100], color: ZINC[900] }
  }),
  scrollArea: {
    maxHeight: 268,
    overflowY: 'auto' as const,
    paddingRight: 2
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: 700,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
    color: ZINC[400],
    margin: '8px 0 5px 2px',
    '&:first-of-type': { marginTop: 2 }
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(6, 1fr)',
    gap: 5
  },
  tile: {
    width: 44,
    height: 36,
    borderRadius: 7,
    border: '1px solid transparent',
    background: ZINC[50],
    color: ZINC[700],
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
    transition: 'background-color .11s, border-color .11s, color .11s',
    '&:hover': {
      background: ACCENT_SOFT,
      borderColor: ACCENT_BORDER,
      color: ACCENT
    },
    '&:focus-visible': {
      outline: `2px solid ${ACCENT}`,
      outlineOffset: 1
    }
  },
  empty: {
    padding: '24px 8px',
    textAlign: 'center' as const,
    color: ZINC[400],
    fontSize: 12
  },
  footer: {
    marginTop: 9,
    paddingTop: 7,
    borderTop: `1px solid ${ZINC[100]}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    fontSize: 11.5,
    color: ZINC[500],
    minHeight: 20
  }
};
