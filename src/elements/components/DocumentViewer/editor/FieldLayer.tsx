import React, { useRef, useState } from 'react';
import { featheryWindow } from '../../../../utils/browser';
import { color, fontSize, radius } from '../tokens';
import {
  AddableFieldType,
  ADDABLE_FIELD_TYPES,
  EditorField,
  MIN_FIELD_SIZE,
  FIELD_PAGE_WIDTH
} from './state';

export const FIELD_DRAG_TYPE = 'application/x-feathery-field';

export interface FieldColor {
  fill: string;
  border: string;
}

// A reviewer's own field, or one nobody holds: no signer's color.
const NEUTRAL: FieldColor = { fill: '#e5e7eb', border: '#6b7280' };
const FILL_ALPHA = '99';

const TYPE_LABEL: Record<string, string> = {
  signature: 'Sign',
  date: 'Date',
  text: 'Text',
  checkbox: ''
};

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface FieldLayerProps {
  fields: EditorField[];
  // CSS px per field px.
  scale: number;
  colorOf: (field: EditorField) => FieldColor | null;
  labelOf: (field: EditorField) => string;
  selectedId: string | null;
  // Fields can be added, moved, resized and refilled.
  editable: boolean;
  // Frozen while an action runs or once the packet is sent.
  locked: boolean;
  onSelect: (fieldId: string) => void;
  onChange: (fieldId: string, patch: Partial<EditorField>) => void;
  onDropNew: (type: AddableFieldType, x: number, y: number) => void;
  onDelete: (fieldId: string) => void;
}

type Gesture = { id: string; mode: 'move' | 'resize'; box: Box };

/** The packet's fields over one page: each in its signer's color, the same
 * whether the reviewer can edit them or only look. */
export default function FieldLayer({
  fields,
  scale,
  colorOf,
  labelOf,
  selectedId,
  editable,
  locked,
  onSelect,
  onChange,
  onDropNew,
  onDelete
}: FieldLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const canEdit = editable && !locked;

  const pageHeight = () =>
    (layerRef.current?.getBoundingClientRect().height ?? 0) / scale;

  const startGesture = (
    e: React.PointerEvent,
    field: EditorField,
    mode: Gesture['mode']
  ) => {
    if (!canEdit || field.fixed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(field.id);
    const start = { x: e.clientX, y: e.clientY };
    const origin: Box = {
      x: field.x,
      y: field.y,
      width: field.width,
      height: field.height
    };
    const maxY = pageHeight();
    const boxAt = (event: PointerEvent): Box => {
      const dx = (event.clientX - start.x) / scale;
      const dy = (event.clientY - start.y) / scale;
      if (mode === 'resize')
        return {
          ...origin,
          width: Math.max(
            MIN_FIELD_SIZE,
            Math.min(FIELD_PAGE_WIDTH - origin.x, origin.width + dx)
          ),
          height: Math.max(
            MIN_FIELD_SIZE,
            Math.min(maxY - origin.y, origin.height + dy)
          )
        };
      return {
        ...origin,
        x: Math.max(
          0,
          Math.min(FIELD_PAGE_WIDTH - origin.width, origin.x + dx)
        ),
        y: Math.max(0, Math.min(maxY - origin.height, origin.y + dy))
      };
    };
    const onMove = (event: PointerEvent) =>
      setGesture({ id: field.id, mode, box: boxAt(event) });
    const onUp = (event: PointerEvent) => {
      featheryWindow().removeEventListener('pointermove', onMove);
      featheryWindow().removeEventListener('pointerup', onUp);
      setGesture(null);
      onChange(field.id, boxAt(event));
    };
    featheryWindow().addEventListener('pointermove', onMove);
    featheryWindow().addEventListener('pointerup', onUp);
  };

  const onDrop = (e: React.DragEvent) => {
    const type = e.dataTransfer.getData(FIELD_DRAG_TYPE) as AddableFieldType;
    if (!canEdit || !ADDABLE_FIELD_TYPES.includes(type)) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    onDropNew(
      type,
      (e.clientX - rect.left) / scale,
      (e.clientY - rect.top) / scale
    );
  };

  return (
    <div
      ref={layerRef}
      data-field-layer
      onDragOver={(e) => {
        if (canEdit && e.dataTransfer.types.includes(FIELD_DRAG_TYPE))
          e.preventDefault();
      }}
      onDrop={onDrop}
      css={{
        position: 'absolute',
        inset: 0,
        zIndex: 3,
        // Lets clicks through to the pdf's own form fields, except while a
        // palette drag needs somewhere to land.
        pointerEvents: 'none',
        '[data-placing] &': { pointerEvents: 'auto' }
      }}
    >
      {fields.map((field) => {
        const box =
          gesture?.id === field.id
            ? gesture.box
            : {
                x: field.x,
                y: field.y,
                width: field.width,
                height: field.height
              };
        if (field.stamped)
          return (
            <div
              key={field.id}
              css={{
                position: 'absolute',
                display: 'flex',
                alignItems: 'center',
                overflow: 'hidden',
                color: color.text,
                whiteSpace: 'nowrap',
                pointerEvents: 'none'
              }}
              style={{
                left: box.x * scale,
                top: box.y * scale,
                width: box.width * scale,
                height: box.height * scale,
                fontSize: Math.max(9, Math.min(14, box.height * scale * 0.6))
              }}
            >
              {field.type === 'checkbox' ? '✓' : field.value}
            </div>
          );
        const tint = colorOf(field) ?? NEUTRAL;
        const selected = selectedId === field.id;
        const movable = canEdit && !field.fixed;
        const typing = canEdit && field.prefilled && field.type !== 'checkbox';
        const label = labelOf(field);
        return (
          <div
            key={field.id}
            data-field-id={field.id}
            role='button'
            tabIndex={0}
            aria-label={label}
            aria-pressed={selected}
            title={label}
            onPointerDown={(e) => {
              if (movable && !typing) startGesture(e, field, 'move');
            }}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(field.id);
              if (canEdit && field.prefilled && field.type === 'checkbox')
                onChange(field.id, { value: field.value ? '' : 'true' });
            }}
            onKeyDown={(e) => {
              // Keys typed into the field's own value aren't commands.
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') onSelect(field.id);
              else if (movable && (e.key === 'Delete' || e.key === 'Backspace'))
                onDelete(field.id);
            }}
            css={{
              position: 'absolute',
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: field.type === 'checkbox' ? 0 : '0 4px',
              overflow: 'hidden',
              borderRadius: radius.sm / 2,
              border: `${selected ? 2 : 1}px ${
                field.fixed ? 'dashed' : 'solid'
              } ${tint.border}`,
              backgroundColor: field.fixed
                ? 'transparent'
                : `${tint.fill}${FILL_ALPHA}`,
              color: color.text,
              fontSize: fontSize.xs,
              lineHeight: 1.2,
              whiteSpace: 'nowrap',
              // A widget the filler types into stays reachable under its outline.
              pointerEvents:
                field.fixed && field.type !== 'signature' ? 'none' : 'auto',
              cursor: movable && !typing ? 'move' : 'pointer',
              touchAction: 'none',
              '&:focus-visible': {
                outline: `2px solid ${color.accent}`,
                outlineOffset: 1
              }
            }}
            style={{
              left: box.x * scale,
              top: box.y * scale,
              width: box.width * scale,
              height: box.height * scale
            }}
          >
            {field.prefilled && field.type === 'checkbox' && field.value && (
              <span
                aria-hidden='true'
                css={{ margin: 'auto', fontWeight: 700 }}
              >
                ✓
              </span>
            )}
            {typing && (
              <input
                aria-label={`${label} value`}
                value={field.value}
                placeholder={TYPE_LABEL[field.type]}
                onFocus={() => onSelect(field.id)}
                onChange={(e) => onChange(field.id, { value: e.target.value })}
                css={{
                  flex: 1,
                  minWidth: 0,
                  height: '100%',
                  padding: 0,
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  color: 'inherit',
                  font: 'inherit',
                  fontSize: Math.max(9, Math.min(14, box.height * scale * 0.6))
                }}
              />
            )}
            {!field.prefilled && field.type !== 'checkbox' && (
              <span css={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {field.sign_type === 'initials'
                  ? 'Initial'
                  : TYPE_LABEL[field.type] ?? field.type}
              </span>
            )}
            {movable && typing && (
              <span
                aria-hidden='true'
                title='Move'
                onPointerDown={(e) => startGesture(e, field, 'move')}
                css={{
                  flex: 'none',
                  alignSelf: 'stretch',
                  width: 10,
                  cursor: 'move',
                  background: `repeating-linear-gradient(${tint.border} 0 1px, transparent 1px 3px)`,
                  opacity: 0.6
                }}
              />
            )}
            {movable && selected && (
              <span
                aria-hidden='true'
                onPointerDown={(e) => startGesture(e, field, 'resize')}
                css={{
                  position: 'absolute',
                  right: 0,
                  bottom: 0,
                  width: 9,
                  height: 9,
                  backgroundColor: tint.border,
                  cursor: 'nwse-resize'
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
