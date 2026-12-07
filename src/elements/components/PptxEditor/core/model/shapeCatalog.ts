// Categorized ECMA-376 DrawingML shape library for the PptxEditor Shapes picker.
// Every item maps to a valid OOXML ST_ShapeType preset geometry (`a:prstGeom @prst`)
// plus optional `a:avLst` adjustments and connector/arrowhead styling.

export type ShapeCategoryId =
  | 'basic'
  | 'lines'
  | 'arrows'
  | 'callouts'
  | 'flowchart';

export type LineArrowEndType =
  | 'triangle'
  | 'stealth'
  | 'arrow'
  | 'oval'
  | 'diamond';

export type IconPrimitive =
  | {
      tag: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
    }
  | { tag: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { tag: 'circle'; cx: number; cy: number; r: number }
  | { tag: 'polygon'; points: string }
  | { tag: 'polyline'; points: string }
  | { tag: 'line'; x1: number; y1: number; x2: number; y2: number }
  | { tag: 'path'; d: string };

export interface ShapeCategory {
  id: ShapeCategoryId;
  label: string;
  shortLabel: string;
}

export interface ShapeCatalogItem {
  id: string;
  name: string;
  category: ShapeCategoryId;
  keywords: string[];
  /** ECMA-376 preset geometry name (`a:prstGeom @prst`). */
  geometry: string;
  /** Optional `a:avLst` adjustment guide values (`val N`). */
  geomAdj?: Record<string, number>;
  /** True for lines and connectors (inserted as `<p:cxnSp>` with `a:ln`). */
  isLine?: boolean;
  headEnd?: LineArrowEndType;
  tailEnd?: LineArrowEndType;
  /** Solid fill hex (no `#`), omitted for lines/connectors. */
  fillColor?: string;
  /** Optional stroke color hex (no `#`). Required for lines/connectors. */
  strokeColor?: string;
  /** Optional stroke width in EMU (12700 = 1pt, 25400 = 2pt). */
  strokeWidthEmu?: number;
  defaultCx: number;
  defaultCy: number;
  /** Clean 24x24 viewBox line-art primitives for the picker grid tile. */
  icon: IconPrimitive[];
}

export const SHAPE_CATEGORIES: readonly ShapeCategory[] = [
  { id: 'basic', label: 'Basic Shapes', shortLabel: 'Basic' },
  { id: 'lines', label: 'Lines & Connectors', shortLabel: 'Lines' },
  { id: 'arrows', label: 'Block Arrows', shortLabel: 'Arrows' },
  { id: 'callouts', label: 'Callouts', shortLabel: 'Callouts' },
  { id: 'flowchart', label: 'Flow & Framing', shortLabel: 'Flow' }
] as const;

export const DEFAULT_RECENT_SHAPE_IDS: readonly string[] = [
  'roundRect',
  'rightArrow',
  'wedgeRoundRectCallout',
  'chevron',
  'arrowLine',
  'flowChartTerminator'
];

export const SHAPE_CATALOG: readonly ShapeCatalogItem[] = [
  // --- Basic Shapes (10) ---
  {
    id: 'rect',
    name: 'Rectangle',
    category: 'basic',
    keywords: ['box', 'square', 'card', 'frame', 'basic'],
    geometry: 'rect',
    fillColor: '1E3A5F',
    defaultCx: 1828800,
    defaultCy: 1097280,
    icon: [{ tag: 'rect', x: 3.5, y: 5.5, width: 17, height: 13, rx: 0.5 }]
  },
  {
    id: 'roundRect',
    name: 'Rounded Rectangle',
    category: 'basic',
    keywords: ['rounded', 'box', 'card', 'button', 'basic'],
    geometry: 'roundRect',
    fillColor: '2563EB',
    defaultCx: 1920240,
    defaultCy: 1097280,
    icon: [{ tag: 'rect', x: 3.5, y: 5.5, width: 17, height: 13, rx: 3.5 }]
  },
  {
    id: 'pill',
    name: 'Pill / Stadium',
    category: 'basic',
    keywords: ['pill', 'stadium', 'badge', 'tag', 'capsule', 'button'],
    geometry: 'roundRect',
    geomAdj: { adj: 50000 },
    fillColor: '1E3A5F',
    defaultCx: 1920240,
    defaultCy: 594360,
    icon: [{ tag: 'rect', x: 3, y: 7, width: 18, height: 10, rx: 5 }]
  },
  {
    id: 'ellipse',
    name: 'Oval / Circle',
    category: 'basic',
    keywords: ['circle', 'oval', 'ellipse', 'dot', 'round'],
    geometry: 'ellipse',
    fillColor: '0D9488',
    defaultCx: 1280160,
    defaultCy: 1280160,
    icon: [{ tag: 'ellipse', cx: 12, cy: 12, rx: 8.5, ry: 7 }]
  },
  {
    id: 'triangle',
    name: 'Triangle',
    category: 'basic',
    keywords: ['triangle', 'pyramid', 'delta', 'polygon'],
    geometry: 'triangle',
    fillColor: '2563EB',
    defaultCx: 1371600,
    defaultCy: 1188720,
    icon: [{ tag: 'polygon', points: '12,4 20.5,19 3.5,19' }]
  },
  {
    id: 'diamond',
    name: 'Diamond',
    category: 'basic',
    keywords: ['diamond', 'rhombus', 'lozenge', 'decision'],
    geometry: 'diamond',
    fillColor: 'D97706',
    defaultCx: 1280160,
    defaultCy: 1280160,
    icon: [{ tag: 'polygon', points: '12,3.5 20.5,12 12,20.5 3.5,12' }]
  },
  {
    id: 'pentagon',
    name: 'Pentagon',
    category: 'basic',
    keywords: ['pentagon', 'polygon', 'five', '5'],
    geometry: 'pentagon',
    fillColor: '4F46E5',
    defaultCx: 1280160,
    defaultCy: 1234440,
    icon: [{ tag: 'polygon', points: '12,3.5 20,9.5 17,19.5 7,19.5 4,9.5' }]
  },
  {
    id: 'hexagon',
    name: 'Hexagon',
    category: 'basic',
    keywords: ['hexagon', 'polygon', 'six', '6'],
    geometry: 'hexagon',
    fillColor: '1E3A5F',
    defaultCx: 1371600,
    defaultCy: 1188720,
    icon: [{ tag: 'polygon', points: '7.5,4 16.5,4 21,12 16.5,20 7.5,20 3,12' }]
  },
  {
    id: 'star5',
    name: '5-Point Star',
    category: 'basic',
    keywords: ['star', 'rating', 'favorite', 'highlight', 'award'],
    geometry: 'star5',
    fillColor: 'D4A042',
    defaultCx: 1280160,
    defaultCy: 1234440,
    icon: [
      {
        tag: 'polygon',
        points:
          '12,3.5 14.5,9 20.5,9.6 16,13.6 17.3,19.6 12,16.5 6.7,19.6 8,13.6 3.5,9.6 9.5,9'
      }
    ]
  },
  {
    id: 'plus',
    name: 'Plus / Cross',
    category: 'basic',
    keywords: ['plus', 'cross', 'add', 'medical', 'math'],
    geometry: 'plus',
    fillColor: '059669',
    defaultCx: 1097280,
    defaultCy: 1097280,
    icon: [{ tag: 'path', d: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z' }]
  },

  // --- Lines & Connectors (5) ---
  {
    id: 'line',
    name: 'Line',
    category: 'lines',
    keywords: ['line', 'straight', 'rule', 'divider', 'stroke'],
    geometry: 'line',
    isLine: true,
    strokeColor: '1E3A5F',
    strokeWidthEmu: 25400,
    defaultCx: 2286000,
    defaultCy: 0,
    icon: [{ tag: 'line', x1: 4, y1: 19, x2: 20, y2: 5 }]
  },
  {
    id: 'arrowLine',
    name: 'Arrow',
    category: 'lines',
    keywords: ['arrow', 'line', 'pointer', 'connector', 'vector'],
    geometry: 'line',
    isLine: true,
    tailEnd: 'triangle',
    strokeColor: '1E3A5F',
    strokeWidthEmu: 25400,
    defaultCx: 2286000,
    defaultCy: 0,
    icon: [
      { tag: 'line', x1: 4, y1: 19, x2: 19, y2: 5 },
      { tag: 'polyline', points: '12.5,5 19,5 19,11.5' }
    ]
  },
  {
    id: 'doubleArrowLine',
    name: 'Double Arrow',
    category: 'lines',
    keywords: ['double', 'bidirectional', 'arrow', 'line', 'both'],
    geometry: 'line',
    isLine: true,
    headEnd: 'triangle',
    tailEnd: 'triangle',
    strokeColor: '2563EB',
    strokeWidthEmu: 25400,
    defaultCx: 2286000,
    defaultCy: 0,
    icon: [
      { tag: 'line', x1: 5, y1: 19, x2: 19, y2: 5 },
      { tag: 'polyline', points: '13,5 19,5 19,11' },
      { tag: 'polyline', points: '11,19 5,19 5,13' }
    ]
  },
  {
    id: 'elbowConnector',
    name: 'Elbow Connector',
    category: 'lines',
    keywords: ['elbow', 'bent', 'step', 'orthogonal', 'connector', 'flow'],
    geometry: 'bentConnector3',
    isLine: true,
    tailEnd: 'triangle',
    strokeColor: '334155',
    strokeWidthEmu: 25400,
    defaultCx: 1828800,
    defaultCy: 914400,
    icon: [
      { tag: 'polyline', points: '4,6 12,6 12,18 20,18' },
      { tag: 'polyline', points: '16.5,14.5 20,18 16.5,21.5' }
    ]
  },
  {
    id: 'curvedConnector',
    name: 'Curved Connector',
    category: 'lines',
    keywords: ['curved', 'bezier', 'smooth', 'connector', 'flow'],
    geometry: 'curvedConnector3',
    isLine: true,
    tailEnd: 'triangle',
    strokeColor: '2563EB',
    strokeWidthEmu: 25400,
    defaultCx: 1828800,
    defaultCy: 914400,
    icon: [
      { tag: 'path', d: 'M4 6 C14 6, 10 18, 20 18' },
      { tag: 'polyline', points: '16.5,14.5 20,18 16.5,21.5' }
    ]
  },

  // --- Block Arrows (6) ---
  {
    id: 'rightArrow',
    name: 'Right Arrow',
    category: 'arrows',
    keywords: ['right', 'arrow', 'block', 'next', 'forward'],
    geometry: 'rightArrow',
    fillColor: '1E3A5F',
    defaultCx: 1828800,
    defaultCy: 822960,
    icon: [
      {
        tag: 'polygon',
        points: '3.5,8.5 13,8.5 13,5 20.5,12 13,19 13,15.5 3.5,15.5'
      }
    ]
  },
  {
    id: 'leftArrow',
    name: 'Left Arrow',
    category: 'arrows',
    keywords: ['left', 'arrow', 'block', 'back', 'previous'],
    geometry: 'leftArrow',
    fillColor: '1E3A5F',
    defaultCx: 1828800,
    defaultCy: 822960,
    icon: [
      {
        tag: 'polygon',
        points: '20.5,8.5 11,8.5 11,5 3.5,12 11,19 11,15.5 20.5,15.5'
      }
    ]
  },
  {
    id: 'upArrow',
    name: 'Up Arrow',
    category: 'arrows',
    keywords: ['up', 'arrow', 'block', 'growth', 'increase'],
    geometry: 'upArrow',
    fillColor: '059669',
    defaultCx: 914400,
    defaultCy: 1463040,
    icon: [
      {
        tag: 'polygon',
        points: '12,3.5 19,11 15.5,11 15.5,20.5 8.5,20.5 8.5,11 5,11'
      }
    ]
  },
  {
    id: 'downArrow',
    name: 'Down Arrow',
    category: 'arrows',
    keywords: ['down', 'arrow', 'block', 'decrease', 'drop'],
    geometry: 'downArrow',
    fillColor: 'DC2626',
    defaultCx: 914400,
    defaultCy: 1463040,
    icon: [
      {
        tag: 'polygon',
        points: '12,20.5 19,13 15.5,13 15.5,3.5 8.5,3.5 8.5,13 5,13'
      }
    ]
  },
  {
    id: 'chevron',
    name: 'Chevron',
    category: 'arrows',
    keywords: ['chevron', 'process', 'step', 'timeline', 'arrow'],
    geometry: 'chevron',
    fillColor: '2563EB',
    defaultCx: 1920240,
    defaultCy: 731520,
    icon: [{ tag: 'polygon', points: '4,6 15,6 20.5,12 15,18 4,18 9.5,12' }]
  },
  {
    id: 'homePlate',
    name: 'Pentagon Process',
    category: 'arrows',
    keywords: ['pentagon', 'process', 'home', 'plate', 'step', 'banner'],
    geometry: 'homePlate',
    fillColor: '0F766E',
    defaultCx: 1920240,
    defaultCy: 731520,
    icon: [{ tag: 'polygon', points: '3.5,6 15.5,6 20.5,12 15.5,18 3.5,18' }]
  },

  // --- Callouts (4) ---
  {
    id: 'wedgeRectCallout',
    name: 'Speech Bubble',
    category: 'callouts',
    keywords: ['speech', 'bubble', 'callout', 'comment', 'quote', 'note'],
    geometry: 'wedgeRectCallout',
    fillColor: '1E3A5F',
    defaultCx: 2103120,
    defaultCy: 1188720,
    icon: [{ tag: 'path', d: 'M3.5 5h17v10.5H11l-4.5 4V15.5h-3z' }]
  },
  {
    id: 'wedgeRoundRectCallout',
    name: 'Rounded Callout',
    category: 'callouts',
    keywords: ['rounded', 'callout', 'speech', 'tooltip', 'annotation'],
    geometry: 'wedgeRoundRectCallout',
    fillColor: 'EFF6FF',
    strokeColor: '2563EB',
    strokeWidthEmu: 12700,
    defaultCx: 2103120,
    defaultCy: 1188720,
    icon: [
      {
        tag: 'path',
        d: 'M6.5 5h11a3 3 0 0 1 3 3v4.5a3 3 0 0 1-3 3H11l-4 3.8V15.5h-.5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z'
      }
    ]
  },
  {
    id: 'cloudCallout',
    name: 'Thought Bubble',
    category: 'callouts',
    keywords: ['thought', 'cloud', 'callout', 'idea', 'bubble'],
    geometry: 'cloudCallout',
    fillColor: 'F4F4F5',
    strokeColor: '71717A',
    strokeWidthEmu: 12700,
    defaultCx: 2011680,
    defaultCy: 1280160,
    icon: [
      {
        tag: 'path',
        d: 'M7 15.5a3.5 3.5 0 0 1-.4-7A4.5 4.5 0 0 1 15.3 7a3.5 3.5 0 0 1 2.2 6.4 2.5 2.5 0 0 1-1.5 2.1z'
      },
      { tag: 'circle', cx: 7, cy: 18.8, r: 1.2 },
      { tag: 'circle', cx: 4.6, cy: 20.6, r: 0.8 }
    ]
  },
  {
    id: 'ribbon2',
    name: 'Ribbon Banner',
    category: 'callouts',
    keywords: ['ribbon', 'banner', 'badge', 'header', 'award', 'label'],
    geometry: 'ribbon2',
    fillColor: 'D4A042',
    defaultCx: 2103120,
    defaultCy: 640080,
    icon: [
      {
        tag: 'polygon',
        points: '3,6.5 21,6.5 18.5,12 21,17.5 3,17.5 5.5,12'
      }
    ]
  },

  // --- Flow & Framing (3) ---
  {
    id: 'flowChartProcess',
    name: 'Process Card',
    category: 'flowchart',
    keywords: ['process', 'flowchart', 'card', 'container', 'step', 'frame'],
    geometry: 'flowChartProcess',
    fillColor: 'FFFFFF',
    strokeColor: 'CBD5E1',
    strokeWidthEmu: 12700,
    defaultCx: 2286000,
    defaultCy: 1371600,
    icon: [
      { tag: 'rect', x: 3.5, y: 4.5, width: 17, height: 15, rx: 1.5 },
      { tag: 'line', x1: 3.5, y1: 9.5, x2: 20.5, y2: 9.5 }
    ]
  },
  {
    id: 'flowChartDecision',
    name: 'Decision',
    category: 'flowchart',
    keywords: ['decision', 'flowchart', 'branch', 'condition', 'diamond'],
    geometry: 'flowChartDecision',
    fillColor: 'FEF3C7',
    strokeColor: 'D97706',
    strokeWidthEmu: 12700,
    defaultCx: 1463040,
    defaultCy: 1188720,
    icon: [
      { tag: 'polygon', points: '12,3.5 20.5,12 12,20.5 3.5,12' },
      { tag: 'line', x1: 9, y1: 12, x2: 15, y2: 12 }
    ]
  },
  {
    id: 'flowChartTerminator',
    name: 'Status Pill',
    category: 'flowchart',
    keywords: ['terminator', 'status', 'badge', 'start', 'end', 'flowchart'],
    geometry: 'flowChartTerminator',
    fillColor: '059669',
    defaultCx: 1645920,
    defaultCy: 640080,
    icon: [
      { tag: 'rect', x: 3, y: 6.5, width: 18, height: 11, rx: 5.5 },
      { tag: 'polyline', points: '8.5,12.2 10.8,14.4 15.5,9.6' }
    ]
  }
];

export function findCatalogShape(id: string): ShapeCatalogItem | undefined {
  return SHAPE_CATALOG.find((item) => item.id === id);
}

export function filterShapeCatalog(
  query: string,
  category: ShapeCategoryId | 'all' = 'all'
): ShapeCatalogItem[] {
  const q = query.trim().toLowerCase();
  const matches = SHAPE_CATALOG.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!q) return true;
    const cat = SHAPE_CATEGORIES.find((c) => c.id === item.category);
    return (
      item.name.toLowerCase().includes(q) ||
      item.geometry.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      (cat ? cat.label.toLowerCase().includes(q) : false) ||
      item.keywords.some((kw) => kw.includes(q))
    );
  });
  if (!q) return matches;
  return matches.sort((a, b) => {
    const aName = a.name.toLowerCase().includes(q) ? 0 : 1;
    const bName = b.name.toLowerCase().includes(q) ? 0 : 1;
    return aName - bName;
  });
}
