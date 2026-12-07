import type {
  AutoShapeOptions,
  HyperlinkTarget,
  ImageDimensions,
  PictureCornerRadiusPreset,
  PictureCrop,
  PictureFitMode,
  RichPara,
  TableBorderTarget,
  TableCellRange,
  TextRange,
  TextStyle
} from '../core/model/edit';
import type { Bullet, Xfrm } from '../core/model/types';

export interface TableCellAddress {
  row: number;
  col: number;
}

export interface ShapeGeometryUpdate {
  shapeId: string;
  geometry: Partial<Xfrm>;
}

export type ShapeInsertion =
  | {
      kind: 'text-box';
      x: number;
      y: number;
      cx: number;
      cy: number;
      text?: string;
    }
  | ({
      kind: 'auto-shape';
      geometry: string;
      x: number;
      y: number;
      cx: number;
      cy: number;
      fill?: string;
    } & AutoShapeOptions)
  | {
      kind: 'table';
      rows: number;
      columns: number;
      x: number;
      y: number;
      cx: number;
      cy: number;
    }
  | {
      kind: 'image';
      bytes: Uint8Array;
      extension: string;
      x: number;
      y: number;
      cx: number;
      cy: number;
    }
  | { kind: 'slide-number'; displayNumber: number };

export type SlideBackground =
  | { type: 'solid'; color: string }
  | { type: 'gradient'; color1: string; color2: string; angleDeg: number }
  | { type: 'image'; bytes: Uint8Array; extension: string };

export type TableEditOperation =
  | { kind: 'set-cell-text'; row: number; col: number; value: string }
  | { kind: 'add-row'; index?: number; like?: number }
  | { kind: 'remove-row'; index?: number }
  | { kind: 'add-column'; index?: number; like?: number }
  | { kind: 'remove-column'; index?: number }
  | { kind: 'set-column-width'; index: number; width: number }
  | { kind: 'fit-columns'; width: number }
  | { kind: 'set-row-height'; index: number; height: number }
  | { kind: 'fit-rows' }
  | { kind: 'fit-column'; index: number }
  | { kind: 'fit-row'; index: number }
  | { kind: 'merge-cells'; range: TableCellRange }
  | { kind: 'unmerge-cells'; range: TableCellRange }
  | {
      kind: 'style-cells';
      range?: TableCellRange;
      style: TextStyle & { fill?: string };
    }
  | {
      kind: 'align-cells';
      range?: TableCellRange;
      align?: 'l' | 'ctr' | 'r' | 'just';
      vertical?: 't' | 'ctr' | 'b';
    }
  | {
      kind: 'set-borders';
      range?: TableCellRange;
      target: TableBorderTarget;
      color: string;
      widthPt: number;
      dash: 'solid' | 'dash' | 'dot';
    }
  | { kind: 'set-table-style'; fill?: string; border?: string }
  | { kind: 'set-geometry'; geometry: Partial<Xfrm> };

export type EditorCommand =
  | { type: 'set-presentation-size'; cx: number; cy: number }
  | {
      type: 'set-slide-background';
      slideId: string;
      background: SlideBackground;
    }
  | {
      type: 'format-text';
      slideId: string;
      shapeId: string;
      cell?: TableCellAddress;
      style: TextStyle;
      ranges?: TextRange[];
    }
  | {
      type: 'set-paragraph-align';
      slideId: string;
      shapeId: string;
      align: 'l' | 'ctr' | 'r' | 'just';
      paragraphIndexes?: number[];
    }
  | {
      type: 'set-paragraph-bullet';
      slideId: string;
      shapeId: string;
      bullet: Bullet;
      paragraphIndexes?: number[];
    }
  | {
      type: 'replace-rich-text';
      slideId: string;
      shapeId: string;
      cell?: TableCellAddress;
      paragraphs: RichPara[];
    }
  | {
      type: 'set-shape-geometries';
      slideId: string;
      updates: ShapeGeometryUpdate[];
    }
  | {
      type: 'set-picture-crop';
      slideId: string;
      shapeId: string;
      crop: PictureCrop;
      geometry?: Partial<Xfrm>;
    }
  | {
      type: 'replace-image';
      slideId: string;
      shapeId: string;
      bytes: Uint8Array;
      extension: string;
      fitMode?: PictureFitMode;
      naturalSize?: ImageDimensions;
      altText?: string;
    }
  | {
      type: 'set-picture-fit-mode';
      slideId: string;
      shapeId: string;
      mode: PictureFitMode;
      naturalSize?: ImageDimensions;
    }
  | {
      type: 'set-picture-corner-radius';
      slideId: string;
      shapeId: string;
      radius: PictureCornerRadiusPreset;
    }
  | {
      type: 'set-picture-alt-text';
      slideId: string;
      shapeId: string;
      altText: string;
    }
  | {
      type: 'set-text-hyperlink';
      slideId: string;
      shapeId: string;
      target: HyperlinkTarget | null;
      ranges?: TextRange[];
      run?: { paragraph: number; run: number };
      displayText?: string;
    }
  | {
      type: 'set-shape-hyperlink';
      slideId: string;
      shapeId: string;
      target: HyperlinkTarget | null;
    }
  | {
      type: 'edit-table';
      slideId: string;
      shapeId: string;
      operations: TableEditOperation[];
    }
  | { type: 'insert-shape'; slideId: string; shape: ShapeInsertion }
  | { type: 'toggle-deck-slide-numbers'; enabled: boolean }
  | { type: 'set-shape-fill'; slideId: string; shapeId: string; color: string }
  | { type: 'set-line-color'; slideId: string; shapeId: string; color: string }
  | { type: 'delete-shapes'; slideId: string; shapeIds: string[] }
  | { type: 'ungroup-shape'; slideId: string; shapeId: string }
  | {
      type: 'reorder-shape';
      slideId: string;
      shapeId: string;
      operation: 'front' | 'back' | 'forward' | 'backward';
    }
  | {
      // Insert a slide at `atIndex`; when `duplicateOf` is set the slide's
      // body and relationships are cloned from that slide.
      type: 'add-slide';
      atIndex: number;
      duplicateOf?: string;
    }
  | { type: 'delete-slide'; slideId: string }
  | { type: 'move-slide'; fromIndex: number; toIndex: number };

export type Invalidation =
  | { kind: 'shapes'; slideId: string; shapeIds: string[] }
  | { kind: 'structure'; slideId: string; shapeIds: string[] }
  | { kind: 'background'; slideId: string }
  | { kind: 'slide'; slideId: string }
  | { kind: 'deck' };

export interface CommandMeta {
  label?: string;
  origin?: 'editor' | 'json' | 'binding' | 'assistant';
  /** Display name for the tracked-edits log (defaults to the author kind). */
  authorLabel?: string;
  authorId?: string;
}
