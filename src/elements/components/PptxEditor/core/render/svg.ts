// Faithful SVG renderer. The SVG viewBox IS the slide's EMU box, so shapes are
// placed in EMU directly — positions translate as-is, rotation is about-center,
// and real preset geometry / fills / text render as SVG primitives.
//
// The SVG tree is also the live editing surface (SvgSlide.tsx).

import {
  child,
  children,
  childrenOf,
  getAttr,
  descendant,
  tagOf,
  root as xmlRoot,
  type ONode
} from '../opc/xml';
import { OPCPackage } from '../opc/package';
import { trackObjectUrl } from '../opc/objectUrls';
import { featheryDoc } from '../../../../../utils/browser';
import { themeFonts, resolveFont, type ThemeFonts } from '../model/theme';
import {
  DEFAULT_THEME_PART,
  resolveColorAt,
  pkgCache,
  schemeColorHexAt,
  themeColors,
  themePartForSlide
} from './color';
import {
  cssFamilyList,
  ensureDeckFontsLoaded,
  excessTopLeadingRatio,
  naturalLineHeightRatio,
  splitFontWeight
} from './fonts';
import { pictureRelationship, readSlide } from '../model/import';
import {
  PH_NO_IDX,
  resolveBodyProps,
  resolveListProps,
  type ResolvedListProps,
  resolveShapeFillWithPart,
  type ResolvedRunDefaults
} from '../model/resolve';
import {
  tableCellAlign,
  tableCellBorderEdge,
  tableCellFontSize,
  tableCellGridSpan,
  tableCellIsMergeContinuation,
  tableCellRowSpan,
  tableCellVerticalAlign,
  tableCells,
  tableColumns,
  tableNode,
  tableRows
} from '../model/table';
import type { Deck, Slide, Shape, Run, Paragraph } from '../model/types';
import {
  readBodyProps,
  readParagraphProps,
  type Spacing
} from '../model/textLayout';
import {
  readChartData,
  type ChartData,
  type ChartSeries,
  type ChartTextStyle
} from '../model/chart';
import { readShapeNode, readTextBody } from '../model/read';
import { tableCellLook } from './tableStyle';

let svgThemeFonts: ThemeFonts = { major: 'Helvetica', minor: 'Helvetica' };
// deck/slide context for inheritance resolution during a render pass. Rendering
// is fully synchronous, so setting this at every public entry point keeps
// concurrent editor instances from reading each other's context.
let curDeck: Deck | null = null;
let curSlide: Slide | null = null;

function setRenderContext(deck: Deck, slide: Slide): void {
  svgThemeFonts = themeFonts(deck, slide.path);
  curDeck = deck;
  curSlide = slide;
}

function clearRenderContext(): void {
  curDeck = null;
  curSlide = null;
}

const SVGNS = 'http://www.w3.org/2000/svg';
const XHTML = 'http://www.w3.org/1999/xhtml';

// ---- theme + color resolution (core/render/color.ts) ----
// Thin wrappers bind the extracted resolvers to this render context (curSlide).
function currentThemePart(pkg: OPCPackage): string {
  return themePartForSlide(pkg, curSlide?.path);
}
function schemeColorHex(name: string, pkg: OPCPackage): string | undefined {
  return schemeColorHexAt(name, pkg, curSlide?.path);
}
function resolveColor(
  colorParent: ONode | undefined,
  pkg: OPCPackage,
  phClr?: string
): string | undefined {
  return resolveColorAt(colorParent, pkg, curSlide?.path, phClr);
}

// SVG path from a DrawingML <a:custGeom>: points live in the path's own w×h
// guide space, scaled to the shape's cx×cy box.
function customGeomPath(custGeom: ONode, w: number, h: number): string {
  const pathLst = child(custGeom, 'a:pathLst');
  if (!pathLst) return '';
  const DEG = Math.PI / 180;
  let d = '';
  for (const path of children(pathLst, 'a:path')) {
    const pw = Number(getAttr(path, 'w')) || w;
    const ph = Number(getAttr(path, 'h')) || h;
    const sx = pw ? w / pw : 1;
    const sy = ph ? h / ph : 1;
    const pts = (node: ONode) =>
      [...children(node, 'a:pt')].map(
        (p) =>
          [Number(getAttr(p, 'x')) * sx, Number(getAttr(p, 'y')) * sy] as const
      );
    let cx = 0;
    let cy = 0;
    for (const cmd of childrenOf(path)) {
      const tag = tagOf(cmd);
      if (tag === 'a:moveTo' || tag === 'a:lnTo') {
        const [[x, y]] = pts(cmd);
        d += `${tag === 'a:moveTo' ? 'M' : 'L'} ${x} ${y} `;
        [cx, cy] = [x, y];
      } else if (tag === 'a:cubicBezTo') {
        const p = pts(cmd);
        d += `C ${p[0][0]} ${p[0][1]} ${p[1][0]} ${p[1][1]} ${p[2][0]} ${p[2][1]} `;
        [cx, cy] = p[2];
      } else if (tag === 'a:quadBezTo') {
        const p = pts(cmd);
        d += `Q ${p[0][0]} ${p[0][1]} ${p[1][0]} ${p[1][1]} `;
        [cx, cy] = p[1];
      } else if (tag === 'a:arcTo') {
        const wR = Number(getAttr(cmd, 'wR')) * sx;
        const hR = Number(getAttr(cmd, 'hR')) * sy;
        const st = (Number(getAttr(cmd, 'stAng')) / 60000) * DEG;
        const swDeg = Number(getAttr(cmd, 'swAng')) / 60000;
        const end = st + swDeg * DEG;
        const ccx = cx - wR * Math.cos(st);
        const ccy = cy - hR * Math.sin(st);
        const ex = ccx + wR * Math.cos(end);
        const ey = ccy + hR * Math.sin(end);
        const large = Math.abs(swDeg) > 180 ? 1 : 0;
        const sweep = swDeg > 0 ? 1 : 0;
        d += `A ${wR} ${hR} 0 ${large} ${sweep} ${ex} ${ey} `;
        [cx, cy] = [ex, ey];
      } else if (tag === 'a:close') {
        d += 'Z ';
      }
    }
  }
  return d.trim();
}

// ---- geometry ----
function geometryEl(
  shape: Shape,
  w: number,
  h: number,
  fill: string,
  stroke: string | undefined,
  strokeW: number
): SVGElement {
  const prst = shape.geom || 'rect';
  const mk = (tag: string) => featheryDoc().createElementNS(SVGNS, tag);
  const setStroke = (e: SVGElement) => {
    e.setAttribute('fill', fill);
    if (stroke) {
      e.setAttribute('stroke', stroke);
      e.setAttribute('stroke-width', String(strokeW));
    }
  };
  let e: SVGElement;
  switch (prst) {
    case 'ellipse':
    case 'circle': {
      e = mk('ellipse');
      e.setAttribute('cx', String(w / 2));
      e.setAttribute('cy', String(h / 2));
      e.setAttribute('rx', String(w / 2));
      e.setAttribute('ry', String(h / 2));
      break;
    }
    case 'roundRect': {
      e = mk('rect');
      e.setAttribute('width', String(w));
      e.setAttribute('height', String(h));
      // Corner radius is the adj (1/100000 of the smaller side); 16.667% is the
      // preset default, but a deck can set 0 for square corners.
      const adj = shape.geomAdj?.adj ?? 16667;
      e.setAttribute('rx', String((Math.min(w, h) * adj) / 100000));
      break;
    }
    case 'round2SameRect': {
      const side = Math.min(w, h);
      const top = Math.min(
        side / 2,
        Math.max(0, ((shape.geomAdj?.adj1 ?? 16667) * side) / 100000)
      );
      const bottom = Math.min(
        side / 2,
        Math.max(0, ((shape.geomAdj?.adj2 ?? 0) * side) / 100000)
      );
      e = mk('path');
      e.setAttribute(
        'd',
        `M ${top} 0 L ${w - top} 0 A ${top} ${top} 0 0 1 ${w} ${top} L ${w} ${
          h - bottom
        } A ${bottom} ${bottom} 0 0 1 ${
          w - bottom
        } ${h} L ${bottom} ${h} A ${bottom} ${bottom} 0 0 1 0 ${
          h - bottom
        } L 0 ${top} A ${top} ${top} 0 0 1 ${top} 0 Z`
      );
      break;
    }
    case 'round1Rect': {
      const radius =
        (Math.min(w, h) *
          Math.max(0, Math.min(50000, shape.geomAdj?.adj ?? 16667))) /
        100000;
      e = mk('path');
      e.setAttribute(
        'd',
        `M 0 0 L ${
          w - radius
        } 0 A ${radius} ${radius} 0 0 1 ${w} ${radius} L ${w} ${h} L 0 ${h} Z`
      );
      break;
    }
    case 'teardrop': {
      const adj = Math.max(0, Math.min(200000, shape.geomAdj?.adj ?? 100000));
      const rx = w / 2;
      const ry = h / 2;
      const tipX = rx + (rx * adj) / 100000;
      const tipY = ry - (ry * adj) / 100000;
      e = mk('path');
      e.setAttribute(
        'd',
        `M 0 ${ry} A ${rx} ${ry} 0 0 1 ${rx} 0 Q ${
          (rx + tipX) / 2
        } 0 ${tipX} ${tipY} Q ${w} ${
          (ry + tipY) / 2
        } ${w} ${ry} A ${rx} ${ry} 0 0 1 ${rx} ${h} A ${rx} ${ry} 0 0 1 0 ${ry} Z`
      );
      break;
    }
    case 'leftBracket':
    case 'rightBracket': {
      const radius = Math.min(
        h / 2,
        (Math.min(w, h) * Math.max(0, shape.geomAdj?.adj ?? 8333)) / 100000
      );
      e = mk('path');
      e.setAttribute(
        'd',
        `M ${w} ${h} A ${w} ${radius} 0 0 1 0 ${
          h - radius
        } L 0 ${radius} A ${w} ${radius} 0 0 1 ${w} 0`
      );
      if (prst === 'rightBracket')
        e.setAttribute('transform', `translate(${w} 0) scale(-1 1)`);
      break;
    }
    case 'plaque': {
      const radius =
        (Math.min(w, h) *
          Math.max(0, Math.min(50000, shape.geomAdj?.adj ?? 16667))) /
        100000;
      e = mk('path');
      e.setAttribute(
        'd',
        `M 0 ${radius} A ${radius} ${radius} 0 0 0 ${radius} 0 L ${
          w - radius
        } 0 A ${radius} ${radius} 0 0 0 ${w} ${radius} L ${w} ${
          h - radius
        } A ${radius} ${radius} 0 0 0 ${
          w - radius
        } ${h} L ${radius} ${h} A ${radius} ${radius} 0 0 0 0 ${h - radius} Z`
      );
      break;
    }
    case 'bentConnector3': {
      e = mk('path');
      // Adjustment is intentionally unbounded: near-vertical Google Slides
      // connectors use a large adj1 to put the elbow outside their narrow box.
      const elbow = (w * (shape.geomAdj?.adj1 ?? 50000)) / 100000;
      e.setAttribute('d', `M 0 0 L ${elbow} 0 L ${elbow} ${h} L ${w} ${h}`);
      break;
    }
    case 'curvedConnector3': {
      e = mk('path');
      const elbow = (w * (shape.geomAdj?.adj1 ?? 50000)) / 100000;
      e.setAttribute('d', `M 0 0 C ${elbow} 0 ${elbow} ${h} ${w} ${h}`);
      break;
    }
    case 'pie':
    case 'arc': {
      // A pie slice / arc of the bounding ellipse between two angles (adj1/adj2
      // in 1/60000 degree, clockwise from 3 o'clock). Rendered as an SVG arc.
      e = mk('path');
      const rx = w / 2;
      const ry = h / 2;
      const deg = Math.PI / 180;
      const a1v = shape.geomAdj?.adj1 ?? 0;
      const a2v = shape.geomAdj?.adj2 ?? 270 * 60000;
      const a1 = (a1v / 60000) * deg;
      const a2 = (a2v / 60000) * deg;
      const sweepDeg = ((((a2v - a1v) / 60000) % 360) + 360) % 360;
      const large = sweepDeg > 180 ? 1 : 0;
      const sx = rx + rx * Math.cos(a1);
      const sy = ry + ry * Math.sin(a1);
      const ex = rx + rx * Math.cos(a2);
      const ey = ry + ry * Math.sin(a2);
      // pie closes through the center; arc is just the open curve.
      const d =
        prst === 'pie'
          ? `M ${rx} ${ry} L ${sx} ${sy} A ${rx} ${ry} 0 ${large} 1 ${ex} ${ey} Z`
          : `M ${sx} ${sy} A ${rx} ${ry} 0 ${large} 1 ${ex} ${ey}`;
      e.setAttribute('d', d);
      break;
    }
    case 'triangle': {
      e = mk('polygon');
      e.setAttribute('points', `${w / 2},0 ${w},${h} 0,${h}`);
      break;
    }
    case 'diamond':
    case 'flowChartDecision': {
      e = mk('polygon');
      e.setAttribute(
        'points',
        `${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`
      );
      break;
    }
    case 'plus': {
      const inset =
        (Math.min(w, h) *
          Math.max(0, Math.min(50000, shape.geomAdj?.adj ?? 25000))) /
        100000;
      e = mk('path');
      e.setAttribute(
        'd',
        `M ${inset} 0 H ${w - inset} V ${inset} H ${w} V ${h - inset} H ${
          w - inset
        } V ${h} H ${inset} V ${h - inset} H 0 V ${inset} H ${inset} Z`
      );
      break;
    }
    case 'rightArrow': {
      e = mk('polygon');
      e.setAttribute(
        'points',
        `0,${h * 0.25} ${w * 0.62},${h * 0.25} ${w * 0.62},0 ${w},${h / 2} ${
          w * 0.62
        },${h} ${w * 0.62},${h * 0.75} 0,${h * 0.75}`
      );
      break;
    }
    case 'leftArrow': {
      e = mk('polygon');
      e.setAttribute(
        'points',
        `${w},${h * 0.25} ${w * 0.38},${h * 0.25} ${w * 0.38},0 0,${h / 2} ${
          w * 0.38
        },${h} ${w * 0.38},${h * 0.75} ${w},${h * 0.75}`
      );
      break;
    }
    case 'upArrow': {
      e = mk('polygon');
      e.setAttribute(
        'points',
        `${w / 2},0 ${w},${h * 0.38} ${w * 0.75},${h * 0.38} ${w * 0.75},${h} ${
          w * 0.25
        },${h} ${w * 0.25},${h * 0.38} 0,${h * 0.38}`
      );
      break;
    }
    case 'downArrow': {
      e = mk('polygon');
      e.setAttribute(
        'points',
        `${w / 2},${h} ${w},${h * 0.62} ${w * 0.75},${h * 0.62} ${w * 0.75},0 ${
          w * 0.25
        },0 ${w * 0.25},${h * 0.62} 0,${h * 0.62}`
      );
      break;
    }
    case 'chevron': {
      e = mk('polygon');
      e.setAttribute(
        'points',
        `0,0 ${w * 0.62},0 ${w},${h / 2} ${w * 0.62},${h} 0,${h} ${w * 0.38},${
          h / 2
        }`
      );
      break;
    }
    case 'homePlate': {
      const tip = Math.min(w * 0.35, h * 0.5);
      e = mk('polygon');
      e.setAttribute(
        'points',
        `0,0 ${w - tip},0 ${w},${h / 2} ${w - tip},${h} 0,${h}`
      );
      break;
    }
    case 'wedgeRectCallout': {
      const bodyH = h * 0.78;
      e = mk('path');
      e.setAttribute(
        'd',
        `M 0 0 H ${w} V ${bodyH} H ${w * 0.36} L ${
          w * 0.18
        } ${h} V ${bodyH} H 0 Z`
      );
      break;
    }
    case 'wedgeRoundRectCallout': {
      const bodyH = h * 0.78;
      const r = Math.min(w, bodyH) * 0.14;
      e = mk('path');
      e.setAttribute(
        'd',
        `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${
          bodyH - r
        } A ${r} ${r} 0 0 1 ${w - r} ${bodyH} H ${w * 0.36} L ${
          w * 0.18
        } ${h} V ${bodyH} H ${r} A ${r} ${r} 0 0 1 0 ${
          bodyH - r
        } V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`
      );
      break;
    }
    case 'cloudCallout': {
      const r1 = Math.min(w, h) * 0.055;
      const r2 = Math.min(w, h) * 0.032;
      const cx1 = w * 0.25;
      const cy1 = h * 0.86;
      const cx2 = w * 0.16;
      const cy2 = h * 0.95;
      e = mk('path');
      e.setAttribute(
        'd',
        `M ${w * 0.2} ${h * 0.72} C ${w * 0.04} ${h * 0.72},${w * 0.02} ${
          h * 0.44
        },${w * 0.17} ${h * 0.38} C ${w * 0.17} ${h * 0.14},${w * 0.45} ${
          h * 0.06
        },${w * 0.59} ${h * 0.2} C ${w * 0.77} ${h * 0.11},${w * 0.96} ${
          h * 0.28
        },${w * 0.9} ${h * 0.5} C ${w * 0.99} ${h * 0.65},${w * 0.85} ${
          h * 0.77
        },${w * 0.72} ${h * 0.74} Z ` +
          `M ${cx1 - r1} ${cy1} A ${r1} ${r1} 0 1 0 ${
            cx1 + r1
          } ${cy1} A ${r1} ${r1} 0 1 0 ${cx1 - r1} ${cy1} Z ` +
          `M ${cx2 - r2} ${cy2} A ${r2} ${r2} 0 1 0 ${
            cx2 + r2
          } ${cy2} A ${r2} ${r2} 0 1 0 ${cx2 - r2} ${cy2} Z`
      );
      break;
    }
    case 'ribbon2': {
      const notch = Math.min(w * 0.14, h * 0.5);
      e = mk('polygon');
      e.setAttribute(
        'points',
        `0,0 ${w},0 ${w - notch},${h / 2} ${w},${h} 0,${h} ${notch},${h / 2}`
      );
      break;
    }
    case 'flowChartTerminator': {
      e = mk('rect');
      e.setAttribute('width', String(w));
      e.setAttribute('height', String(h));
      e.setAttribute('rx', String(Math.min(w, h) / 2));
      break;
    }
    case 'flowChartProcess': {
      e = mk('rect');
      e.setAttribute('width', String(w));
      e.setAttribute('height', String(h));
      break;
    }
    case 'pentagon':
    case 'hexagon':
    case 'star5': {
      const count = prst === 'pentagon' ? 5 : prst === 'hexagon' ? 6 : 10;
      const points = Array.from({ length: count }, (_, i) => {
        const angle = -Math.PI / 2 + (Math.PI * 2 * i) / count;
        const radius = prst === 'star5' && i % 2 ? 0.22 : 0.48;
        return `${w / 2 + Math.cos(angle) * w * radius},${
          h / 2 + Math.sin(angle) * h * radius
        }`;
      });
      e = mk('polygon');
      e.setAttribute('points', points.join(' '));
      break;
    }
    case 'donut': {
      e = mk('path');
      const rx = w / 2;
      const ry = h / 2;
      const irx = rx * 0.5;
      const iry = ry * 0.5;
      e.setAttribute(
        'd',
        `M ${rx} 0 A ${rx} ${ry} 0 1 1 ${rx} ${h} A ${rx} ${ry} 0 1 1 ${rx} 0 Z M ${rx} ${
          ry - iry
        } A ${irx} ${iry} 0 1 0 ${rx} ${ry + iry} A ${irx} ${iry} 0 1 0 ${rx} ${
          ry - iry
        } Z`
      );
      e.setAttribute('fill-rule', 'evenodd');
      e.setAttribute('clip-rule', 'evenodd');
      break;
    }
    case 'cube': {
      e = mk('path');
      e.setAttribute(
        'd',
        `M 0 ${h * 0.25} L ${w * 0.25} 0 L ${w} 0 L ${w} ${h * 0.75} L ${
          w * 0.75
        } ${h} L 0 ${h} Z M 0 ${h * 0.25} L ${w * 0.75} ${
          h * 0.25
        } L ${w} 0 M ${w * 0.75} ${h * 0.25} L ${w * 0.75} ${h}`
      );
      break;
    }
    case 'cloud': {
      e = mk('path');
      e.setAttribute(
        'd',
        `M ${w * 0.18} ${h * 0.78} C ${w * 0.02} ${h * 0.78},0 ${h * 0.48},${
          w * 0.17
        } ${h * 0.42} C ${w * 0.16} ${h * 0.18},${w * 0.42} ${h * 0.08},${
          w * 0.56
        } ${h * 0.27} C ${w * 0.72} ${h * 0.08},${w * 0.96} ${h * 0.22},${
          w * 0.9
        } ${h * 0.48} C ${w * 1.06} ${h * 0.56},${w * 0.96} ${h * 0.82},${
          w * 0.78
        } ${h * 0.79} Z`
      );
      break;
    }
    case 'line':
    case 'straightConnector1': {
      e = mk('line');
      e.setAttribute('x1', '0');
      e.setAttribute('y1', '0');
      e.setAttribute('x2', String(w));
      e.setAttribute('y2', String(h));
      e.setAttribute('stroke', stroke || fill);
      e.setAttribute('stroke-width', String(strokeW || 12700));
      return e;
    }
    default: {
      // A custom shape (Google Slides rounded tabs, blobs, …) carries its path
      // in a custGeom rather than a preset; render that instead of a plain box.
      const custom = shape.spPr && descendant(shape.spPr, 'a:custGeom');
      const d = custom ? customGeomPath(custom, w, h) : '';
      if (d) {
        e = mk('path');
        e.setAttribute('d', d);
      } else {
        e = mk('rect');
        e.setAttribute('width', String(w));
        e.setAttribute('height', String(h));
      }
    }
  }
  setStroke(e);
  return e;
}

// ---- fills ----
// Gradient/definition ids must be unique document-wide: url(#id) resolves against
// the whole HTML document, so two mounted editors need disjoint id namespaces.
let svgSeq = 0;
let gradSeq = 0;

function defsIdPrefix(defs: SVGDefsElement): string {
  return (defs.ownerSVGElement as SVGSVGElement | null)?.dataset.svgUid ?? '';
}
function upsertDefinition(defs: SVGDefsElement, next: SVGElement): SVGElement {
  const id = next.id;
  const current = id
    ? Array.from(defs.children).find((candidate) => candidate.id === id)
    : undefined;
  if (current) return patchDomNode(current, next) as SVGElement;
  defs.appendChild(next);
  return next;
}

function gradientPaint(
  grad: ONode,
  pkg: OPCPackage,
  defs: SVGDefsElement,
  phClr?: string,
  stableId?: string
): string {
  const gsLst = child(grad, 'a:gsLst');
  const lin = child(grad, 'a:lin');
  const ang = lin ? Number(getAttr(lin, 'ang')) / 60000 : 90;
  const path = child(grad, 'a:path');
  const grEl = featheryDoc().createElementNS(
    SVGNS,
    path ? 'radialGradient' : 'linearGradient'
  );
  const id = defsIdPrefix(defs) + (stableId || `grad-${gradSeq++}`);
  grEl.setAttribute('id', id);
  grEl.setAttribute('gradientUnits', 'objectBoundingBox');
  const rad = (ang * Math.PI) / 180;
  grEl.setAttribute('x1', String(0.5 - Math.cos(rad) / 2));
  grEl.setAttribute('y1', String(0.5 - Math.sin(rad) / 2));
  grEl.setAttribute('x2', String(0.5 + Math.cos(rad) / 2));
  grEl.setAttribute('y2', String(0.5 + Math.sin(rad) / 2));
  if (path) {
    const rect = child(path, 'a:fillToRect');
    const fraction = (node: ONode | undefined, name: string) => {
      const value = node && getAttr(node, name);
      return value?.endsWith('%')
        ? parseFloat(value) / 100
        : Number(value || 0) / 100000;
    };
    const cx = (fraction(rect, 'l') + 1 - fraction(rect, 'r')) / 2;
    const cy = (fraction(rect, 't') + 1 - fraction(rect, 'b')) / 2;
    const tile = child(grad, 'a:tileRect');
    const radius =
      Math.max(
        1 - fraction(tile, 'l') - fraction(tile, 'r'),
        1 - fraction(tile, 't') - fraction(tile, 'b')
      ) / 2;
    grEl.setAttribute('cx', String(cx));
    grEl.setAttribute('cy', String(cy));
    grEl.setAttribute('r', String(radius));
    grEl.setAttribute('fx', String(cx));
    grEl.setAttribute('fy', String(cy));
  }
  for (const gs of children(gsLst || grad, 'a:gs')) {
    const stop = featheryDoc().createElementNS(SVGNS, 'stop');
    stop.setAttribute(
      'offset',
      String(Number(getAttr(gs, 'pos')) / 100000 || 0)
    );
    stop.setAttribute('stop-color', resolveColor(gs, pkg, phClr) || '#000');
    const opacity = colorOpacity(gs);
    if (opacity !== undefined)
      stop.setAttribute('stop-opacity', String(opacity));
    grEl.appendChild(stop);
  }
  upsertDefinition(defs, grEl);
  return `url(#${id})`;
}

/** Paint string for a fill element (a:solidFill / a:gradFill / a:noFill). */
function paintFromFillElement(
  fillEl: ONode | undefined,
  pkg: OPCPackage,
  defs: SVGDefsElement,
  phClr?: string,
  stableId?: string
): string {
  if (!fillEl) return 'none';
  switch (tagOf(fillEl)) {
    case 'a:solidFill':
      return resolveColor(fillEl, pkg, phClr) || 'none';
    case 'a:gradFill':
      return gradientPaint(fillEl, pkg, defs, phClr, stableId);
    default:
      return 'none';
  }
}

/** Paint string for any fill container (a node whose child is a:solidFill / a:gradFill / a:noFill). */
function fillPaint(
  container: ONode | undefined,
  pkg: OPCPackage,
  defs: SVGDefsElement,
  phClr?: string,
  stableId?: string
): string {
  if (!container) return 'none';
  if (child(container, 'a:noFill')) return 'none';
  const solid = child(container, 'a:solidFill');
  if (solid) return resolveColor(solid, pkg, phClr) || 'none';
  const grad = child(container, 'a:gradFill');
  if (grad) return gradientPaint(grad, pkg, defs, phClr, stableId);
  return 'none';
}

function shapeFill(
  shape: Shape,
  pkg: OPCPackage,
  defs: SVGDefsElement,
  key: string,
  groupFillSpPr?: ONode
): string {
  return fillPaint(
    shapeFillProperties(shape, groupFillSpPr),
    pkg,
    defs,
    undefined,
    `shape-gradient-${key}`
  );
}

function shapeFillWithPart(
  shape: Shape,
  groupFillSpPr?: ONode,
  groupFillOwnerPart?: string
): { spPr: ONode; part: string } | undefined {
  if (shape.spPr && child(shape.spPr, 'a:grpFill') && groupFillSpPr) {
    return {
      spPr: groupFillSpPr,
      part: groupFillOwnerPart || shape.ownerPart || curSlide?.path || ''
    };
  }
  if (curDeck && curSlide) {
    return resolveShapeFillWithPart(curDeck, curSlide, shape);
  }
  return shape.spPr
    ? { spPr: shape.spPr, part: shape.ownerPart || curSlide?.path || '' }
    : undefined;
}

function shapeFillProperties(
  shape: Shape,
  groupFillSpPr?: ONode
): ONode | undefined {
  return shapeFillWithPart(shape, groupFillSpPr)?.spPr;
}
interface LineEnd {
  type?: string;
  width?: string;
  length?: string;
}
interface ShapeStroke {
  color?: string;
  width: number;
  opacity?: number;
  dash?: string;
  cap?: string;
  compound?: string;
  alignment?: string;
  head?: LineEnd;
  tail?: LineEnd;
}
function colorOpacity(container: ONode | undefined): number | undefined {
  if (!container) return undefined;
  const color =
    child(container, 'a:srgbClr') ||
    child(container, 'a:schemeClr') ||
    child(container, 'a:sysClr') ||
    child(container, 'a:prstClr');
  if (!color) return undefined;
  const alpha = child(color, 'a:alpha');
  const mod = child(color, 'a:alphaMod');
  const off = child(color, 'a:alphaOff');
  let value = alpha ? Number(getAttr(alpha, 'val')) / 100000 : 1;
  if (mod) value *= Number(getAttr(mod, 'val')) / 100000;
  if (off) value += Number(getAttr(off, 'val')) / 100000;
  return Math.max(0, Math.min(1, value));
}

function shapeFillOpacity(
  shape: Shape,
  groupFillSpPr?: ONode
): number | undefined {
  const spPr = shapeFillProperties(shape, groupFillSpPr);
  return colorOpacity(spPr && child(spPr, 'a:solidFill'));
}

function shapeStroke(shape: Shape, pkg: OPCPackage): ShapeStroke {
  const ln = shape.spPr && child(shape.spPr, 'a:ln');
  if (ln && child(ln, 'a:noFill')) return { width: 0 };
  const style = child(shape.node, 'p:style');
  const lnRef = style && child(style, 'a:lnRef');
  const lnRefIdx = Number(lnRef && getAttr(lnRef, 'idx')) || 0;
  if (!ln && !(shape.type === 'connector' && lnRefIdx > 0)) return { width: 0 };
  const w = Number(ln && getAttr(ln, 'w')) || 9525;
  const solid = ln && child(ln, 'a:solidFill');
  const color =
    resolveColor(solid, pkg) ||
    (lnRef && lnRefIdx > 0 ? resolveColor(lnRef, pkg) : undefined);
  const dash = getAttr((ln && child(ln, 'a:prstDash')) || {}, 'val');
  const end = (tag: string): LineEnd | undefined => {
    const node = ln && child(ln, tag);
    return node
      ? {
          type: getAttr(node, 'type'),
          width: getAttr(node, 'w'),
          length: getAttr(node, 'len')
        }
      : undefined;
  };
  return {
    color,
    width: w,
    opacity: colorOpacity(solid),
    dash,
    cap: ln && getAttr(ln, 'cap'),
    compound: ln && getAttr(ln, 'cmpd'),
    alignment: ln && getAttr(ln, 'algn'),
    head: end('a:headEnd'),
    tail: end('a:tailEnd')
  };
}

function applyLineStyle(
  el: SVGElement,
  style: ShapeStroke,
  defs: SVGDefsElement,
  key: string
): void {
  const dash: Record<string, number[]> = {
    dash: [4, 3],
    lgDash: [8, 3],
    sysDash: [3, 1],
    sysDot: [1, 1],
    sysDashDot: [3, 1, 1, 1],
    dot: [1, 3],
    dashDot: [4, 3, 1, 3],
    lgDashDot: [8, 3, 1, 3],
    lgDashDotDot: [8, 3, 1, 3, 1, 3]
  };
  if (style.dash && style.dash !== 'solid')
    el.setAttribute(
      'stroke-dasharray',
      (dash[style.dash] || dash.dash)
        .map((part) => part * style.width)
        .join(' ')
    );
  if (style.cap)
    el.setAttribute(
      'stroke-linecap',
      style.cap === 'rnd' ? 'round' : style.cap === 'sq' ? 'square' : 'butt'
    );
  if (style.opacity !== undefined)
    el.setAttribute('stroke-opacity', String(style.opacity));
  const marker = (where: 'head' | 'tail', end?: LineEnd) => {
    const type = end?.type;
    if (!type || type === 'none') return;
    const id = `${defsIdPrefix(defs)}line-${key}-${where}`;
    const m = featheryDoc().createElementNS(SVGNS, 'marker');
    const scale = end?.width === 'sm' ? 5 : end?.width === 'lg' ? 9 : 7;
    const length =
      end?.length === 'sm' ? 0.72 : end?.length === 'lg' ? 1.35 : 1;
    m.setAttribute('id', id);
    m.setAttribute('viewBox', '0 0 10 10');
    m.setAttribute('markerWidth', String(scale * length));
    m.setAttribute('markerHeight', String(scale));
    m.setAttribute('refX', '9');
    m.setAttribute('refY', '5');
    m.setAttribute('orient', 'auto-start-reverse');
    m.setAttribute('markerUnits', 'strokeWidth');
    const mark = featheryDoc().createElementNS(
      SVGNS,
      type === 'oval' ? 'ellipse' : 'path'
    );
    if (type === 'oval') {
      mark.setAttribute('cx', '6');
      mark.setAttribute('cy', '5');
      mark.setAttribute('rx', '3.5');
      mark.setAttribute('ry', '3.5');
    } else if (type === 'diamond')
      mark.setAttribute('d', 'M 1 5 L 5 1 L 9 5 L 5 9 Z');
    else if (type === 'stealth')
      mark.setAttribute('d', 'M 0 0 L 10 5 L 0 10 L 3.2 5 Z');
    else if (type === 'arrow') mark.setAttribute('d', 'M 1 1 L 9 5 L 1 9');
    else mark.setAttribute('d', 'M 0 0 L 10 5 L 0 10 Z');
    const open = type === 'arrow';
    mark.setAttribute('fill', open ? 'none' : style.color || '#000');
    if (open) {
      mark.setAttribute('stroke', style.color || '#000');
      mark.setAttribute('stroke-width', '1.4');
    }
    if (style.opacity !== undefined)
      mark.setAttribute('opacity', String(style.opacity));
    m.appendChild(mark);
    upsertDefinition(defs, m);
    el.setAttribute(
      where === 'head' ? 'marker-start' : 'marker-end',
      `url(#${id})`
    );
  };
  marker('head', style.head);
  marker('tail', style.tail);
}

/** Chromium distorts thin ellipse outlines at EMU-sized radii. Keep the
 * primitive in CSS pixels, with its parent restoring document coordinates.
 * Stroke lengths must use the same units; gradients use objectBoundingBox. */
function normalizeEllipseGeometry(geometry: SVGElement): SVGElement {
  if (geometry.localName !== 'ellipse') return geometry;
  const unit = 9525;
  for (const name of ['cx', 'cy', 'rx', 'ry', 'stroke-width']) {
    const value = geometry.getAttribute(name);
    if (value !== null)
      geometry.setAttribute(name, String(Number(value) / unit));
  }
  const dash = geometry.getAttribute('stroke-dasharray');
  if (dash)
    geometry.setAttribute(
      'stroke-dasharray',
      dash
        .split(/[ ,]+/)
        .map((value) => Number(value) / unit)
        .join(' ')
    );
  geometry.setAttribute('transform', `scale(${unit})`);
  const wrapper = featheryDoc().createElementNS(SVGNS, 'g');
  wrapper.appendChild(geometry);
  return wrapper;
}

function applyOuterShadow(
  el: SVGElement,
  shape: Shape,
  pkg: OPCPackage,
  defs: SVGDefsElement,
  key: string
): void {
  const effect = shape.spPr && child(shape.spPr, 'a:effectLst');
  const shadow = effect && child(effect, 'a:outerShdw');
  if (!shadow) return;
  const filter = featheryDoc().createElementNS(SVGNS, 'filter');
  const id = `${defsIdPrefix(defs)}shadow-${key}`;
  filter.setAttribute('id', id);
  filter.setAttribute('x', '-50%');
  filter.setAttribute('y', '-50%');
  filter.setAttribute('width', '200%');
  filter.setAttribute('height', '200%');
  const drop = featheryDoc().createElementNS(SVGNS, 'feDropShadow');
  const dist = Number(getAttr(shadow, 'dist')) || 0;
  const dir = (((Number(getAttr(shadow, 'dir')) || 0) / 60000) * Math.PI) / 180;
  drop.setAttribute('dx', String(Math.cos(dir) * dist));
  drop.setAttribute('dy', String(Math.sin(dir) * dist));
  drop.setAttribute(
    'stdDeviation',
    String((Number(getAttr(shadow, 'blurRad')) || 0) / 2)
  );
  drop.setAttribute('flood-color', resolveColor(shadow, pkg) || '#000000');
  const shadowOpacity = colorOpacity(shadow);
  if (shadowOpacity !== undefined)
    drop.setAttribute('flood-opacity', String(shadowOpacity));
  filter.appendChild(drop);
  upsertDefinition(defs, filter);
  el.setAttribute('filter', `url(#${id})`);
}

// ---- text (foreignObject for real HTML layout) ----
// Text is laid out at real px sizes inside a <g transform="scale(EMU_PER_PX)">, so
// the HTML box stays in normal px (18pt -> 24px) — below the browser's ~10000px
// font-size clamp — then the scale blows it up into the slide's EMU space.
const EMU_PER_PX = 9525;
const ptToCssPx = (pt: number) => (pt * 96) / 72;

type ParaDefault = ResolvedRunDefaults;

// Text color (hex, no '#'): run's own fill - srgb or a theme color on its rPr -
// then the inherited placeholder default (srgb or theme color), then black.
// schemeClr/sysClr are resolved through the current slide's theme + clrMap.
function resolveTextColor(r: Run, def?: ParaDefault): string {
  const bare = (v: string) => v.replace('#', '');
  if (r.color) return bare(r.color);
  const pkg = curDeck?.pkg;
  if (pkg && r.rPr) {
    const solid = child(r.rPr, 'a:solidFill');
    const resolved = solid && resolveColor(solid, pkg);
    if (resolved) return bare(resolved);
  }
  if (def?.color) return bare(def.color);
  if (def?.colorScheme && pkg) {
    const hex = schemeColorHex(def.colorScheme, pkg);
    if (hex) return bare(hex);
  }
  return '000000';
}

// A run's own props win; otherwise fall back to the paragraph's inherited default
// (from the placeholder list style), then the built-in default.
function runStyle(r: Run, def?: ParaDefault, fontScale = 1): string {
  const { family, weight } = splitFontWeight(
    resolveFont(r.font ?? def?.font, svgThemeFonts)
  );
  const parts = [
    `font-size:${ptToCssPx(r.sizePt ?? def?.sizePt ?? 18) * fontScale}px`,
    `color:#${resolveTextColor(r, def)}`,
    `font-family:${cssFamilyList(family, curDeck ?? undefined)}`
  ];
  // Bold wins; otherwise the typeface name's own weight (e.g. "… Medium").
  if (r.bold ?? def?.bold) parts.push('font-weight:700');
  else if (weight !== 400) parts.push(`font-weight:${weight}`);
  if (r.italic ?? def?.italic) parts.push('font-style:italic');
  const decorations = [
    r.underline ? 'underline' : '',
    r.strike ? 'line-through' : ''
  ].filter(Boolean);
  if (decorations.length)
    parts.push(`text-decoration:${decorations.join(' ')}`);
  // Google Slides exports highlights as theme colors. Keep the source node
  // sparse and resolve through this slide's theme/color map just like text fill.
  const highlight = r.highlight
    ? `#${r.highlight.replace('#', '')}`
    : curDeck && r.rPr
    ? resolveColor(child(r.rPr, 'a:highlight'), curDeck.pkg)
    : undefined;
  if (highlight)
    // Paint the highlight as a band just shy of one line box (1lh - 0.06em), not
    // the font's full ~1.2em content box, which overflows our tight (PowerPoint)
    // line spacing and bleeds into the next wrapped line. Sizing off 1lh keeps a
    // constant 0.06em gap at any line spacing: tight like Google Slides on packed
    // lines, never overlapping, and the gap scales with the font.
    parts.push(
      `background-image:linear-gradient(${highlight},${highlight})`,
      'background-repeat:no-repeat',
      'background-position:0 50%',
      'background-size:100% calc(1lh - 0.06em)'
    );
  if (r.baselinePct) parts.push(`vertical-align:${r.baselinePct}%`);
  const rawSpc = r.rPr && getAttr(r.rPr, 'spc');
  const spcPt =
    rawSpc !== undefined ? Number(rawSpc) / 100 : def?.charSpacingPt;
  if (spcPt !== undefined && Number.isFinite(spcPt) && spcPt !== 0)
    parts.push(`letter-spacing:${ptToCssPx(spcPt) * fontScale}px`);
  return parts.join(';');
}

function spacingCss(
  value: Spacing | undefined,
  baseFontPx: number
): string | undefined {
  if (!value) return undefined;
  return `${
    value.kind === 'points'
      ? ptToCssPx(value.valPt)
      : (baseFontPx * value.valPct) / 100
  }px`;
}

/** Draw a DrawingML table as real SVG cells plus small HTML text boxes. The
 * foreignObjects use the same EMU-to-px scale as ordinary text, which keeps
 * wrapping and double-click editing stable at any zoom. */
function tableGroup(
  shape: Shape,
  pkg: OPCPackage,
  fittedHeights?: number[],
  scaleX = 1,
  scaleY = 1
): SVGGElement {
  const g = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
  const cols = tableColumns(shape);
  const rows = tableRows(shape);
  const columnWidths = cols.map((column) => {
    const stored = Number(getAttr(column, 'w'));
    return stored
      ? stored * scaleX
      : (shape.xfrm?.cx || 0) / Math.max(cols.length, 1);
  });
  const rowHeights =
    fittedHeights ??
    rows.map((row) => {
      // A row stored as 0 high is as tall as its text, as PowerPoint draws it
      const stored = getAttr(row, 'h');
      return stored !== undefined
        ? Number(stored) * scaleY
        : (shape.xfrm?.cy || 0) / Math.max(rows.length, 1);
    });
  const columnOffsets = columnWidths.map((_, index) =>
    columnWidths.slice(0, index).reduce((sum, width) => sum + width, 0)
  );
  let y = 0;
  const borderLines: SVGLineElement[] = [];
  rows.forEach((row, rowIndex) => {
    const rowHeight = rowHeights[rowIndex];
    let x = 0;
    tableCells(row).forEach((cell, colIndex) => {
      if (tableCellIsMergeContinuation(cell)) return;
      x = columnOffsets[colIndex] ?? x;
      const gridSpan = tableCellGridSpan(cell);
      const rowSpan = tableCellRowSpan(cell);
      const w =
        columnWidths
          .slice(colIndex, colIndex + gridSpan)
          .reduce((sum, width) => sum + width, 0) ||
        columnWidths[colIndex] ||
        0;
      const h =
        rowHeights
          .slice(rowIndex, rowIndex + rowSpan)
          .reduce((sum, height) => sum + height, 0) || rowHeight;
      const rect = featheryDoc().createElementNS(SVGNS, 'rect');
      rect.dataset.tableCellBg = '';
      rect.dataset.row = String(rowIndex);
      rect.dataset.col = String(colIndex);
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(w));
      rect.setAttribute('height', String(h));
      const look = tableCellLook(
        tableNode(shape) as ONode,
        pkg,
        rowIndex,
        colIndex,
        rows.length,
        cols.length
      );
      const tcPr = child(cell, 'a:tcPr');
      const ownFill = tcPr && child(tcPr, 'a:solidFill');
      rect.setAttribute(
        'fill',
        (tcPr && child(tcPr, 'a:noFill')) || (!ownFill && look.fill === 'none')
          ? 'none'
          : resolveColor(
              ownFill ?? (look.fill === 'none' ? undefined : look.fill),
              pkg
            ) || '#FFFFFF'
      );
      g.appendChild(rect);
      const lines: Array<{
        edge: 'L' | 'T' | 'R' | 'B';
        x1: number;
        y1: number;
        x2: number;
        y2: number;
      }> = [
        { edge: 'L', x1: x, y1: y, x2: x, y2: y + h },
        { edge: 'T', x1: x, y1: y, x2: x + w, y2: y },
        { edge: 'R', x1: x + w, y1: y, x2: x + w, y2: y + h },
        { edge: 'B', x1: x, y1: y + h, x2: x + w, y2: y + h }
      ];
      for (const spec of lines) {
        const border = tableCellBorderEdge(cell, spec.edge);
        if (border.none) continue;
        const line = featheryDoc().createElementNS(SVGNS, 'line');
        line.setAttribute('x1', String(spec.x1));
        line.setAttribute('y1', String(spec.y1));
        line.setAttribute('x2', String(spec.x2));
        line.setAttribute('y2', String(spec.y2));
        line.setAttribute(
          'stroke',
          resolveColor(border.fill, pkg) || '#8896A8'
        );
        line.setAttribute('stroke-width', String(border.widthEMU));
        if (border.dash !== 'solid')
          line.setAttribute(
            'stroke-dasharray',
            border.dash === 'sysDot'
              ? `${border.widthEMU} ${border.widthEMU * 2}`
              : `${border.widthEMU * 4} ${border.widthEMU * 3}`
          );
        // Deferred: a border along a shared edge must paint ABOVE the next
        // cell's opaque background rect, or half its stroke disappears.
        borderLines.push(line);
      }

      const textG = featheryDoc().createElementNS(SVGNS, 'g');
      textG.setAttribute('transform', `scale(${EMU_PER_PX})`);
      const fo = featheryDoc().createElementNS(SVGNS, 'foreignObject');
      fo.setAttribute('x', String(x / EMU_PER_PX));
      fo.setAttribute('y', String(y / EMU_PER_PX));
      fo.setAttribute('width', String(w / EMU_PER_PX));
      fo.setAttribute('height', String(h / EMU_PER_PX));
      const div = featheryDoc().createElementNS(XHTML, 'div') as HTMLDivElement;
      const fontPt = tableCellFontSize(cell) || 12;
      const cellDefaults: ParaDefault = {
        color: look.textColor && resolveColor(look.textColor, pkg),
        bold: look.bold
      };
      const cellAlign = tableCellAlign(cell);
      const cellVertical = tableCellVerticalAlign(cell);
      const textAlign =
        cellAlign === 'ctr'
          ? 'center'
          : cellAlign === 'r'
          ? 'right'
          : cellAlign === 'just'
          ? 'justify'
          : 'left';
      const justifyContent =
        cellVertical === 'ctr'
          ? 'center'
          : cellVertical === 'b'
          ? 'flex-end'
          : 'flex-start';
      div.dataset.tableCell = '';
      div.dataset.row = String(rowIndex);
      div.dataset.col = String(colIndex);
      if (rowSpan > 1) div.dataset.rowSpan = String(rowSpan);
      const margin = (side: string, fallback: number) =>
        Number((tcPr && getAttr(tcPr, side)) ?? fallback) / EMU_PER_PX;
      div.style.cssText = `box-sizing:border-box;width:${
        w / EMU_PER_PX
      }px;height:${h / EMU_PER_PX}px;padding:${margin(
        'marT',
        CELL_MARGIN_TB
      )}px ${margin('marR', CELL_MARGIN_LR)}px ${margin(
        'marB',
        CELL_MARGIN_TB
      )}px ${margin(
        'marL',
        CELL_MARGIN_LR
      )}px;overflow:hidden;white-space:pre-wrap;word-break:break-word;line-height:1.2;font-size:${ptToCssPx(
        fontPt
      )}px;text-align:${textAlign};display:flex;flex-direction:column;justify-content:${justifyContent};`;
      const body = readTextBody(child(cell, 'a:txBody'));
      const cellLook = Object.fromEntries(
        Object.entries(cellDefaults).filter(([, value]) => value !== undefined)
      );
      for (const pDiv of paragraphDivs(body?.paragraphs ?? [], {
        fontScale: 1,
        lineSpaceReduction: 0,
        topAnchored: cellVertical === 't',
        inheritedAt: (level) => {
          const inherited =
            curDeck && curSlide
              ? resolveListProps(curDeck, curSlide, { node: cell }, level)
              : {};
          // A run without its own size takes the cell's inherited one, not its neighbour's
          return {
            ...inherited,
            defRPr: {
              ...inherited.defRPr,
              sizePt: inherited.defRPr?.sizePt ?? 12,
              ...cellLook,
              ...(cellLook.color ? { colorScheme: undefined } : {})
            }
          };
        }
      }))
        div.appendChild(pDiv);
      fo.appendChild(div);
      textG.appendChild(fo);
      g.appendChild(textG);
      x += w;
    });
    y += rowHeight;
  });
  for (const line of borderLines) g.appendChild(line);
  if (fittedHeights) return g;
  const fitted = rowsFittedToText(g, rowHeights);
  const table = tableNode(shape);
  if (table) {
    if (fitted) fittedRowHeights.set(table, fitted);
    else fittedRowHeights.delete(table);
  }
  return fitted ? tableGroup(shape, pkg, fitted, scaleX, scaleY) : g;
}

const CELL_MARGIN_LR = 91440;
const CELL_MARGIN_TB = 45720;
const fittedRowHeights = new WeakMap<ONode, number[]>();

/** The row heights a table is drawn with once its rows grow to fit their text */
export function drawnTableRowHeights(shape: Shape): number[] | undefined {
  const table = tableNode(shape);
  return table && fittedRowHeights.get(table);
}

/** Each row grown to fit its tallest cell's text the way PowerPoint draws it, or null when every row already fits */
function rowsFittedToText(
  g: SVGGElement,
  rowHeights: number[]
): number[] | null {
  const doc = featheryDoc();
  if (!doc.body) return null;
  const host = doc.createElement('div');
  host.style.cssText =
    'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none';
  const svg = doc.createElementNS(SVGNS, 'svg');
  svg.appendChild(g);
  host.appendChild(svg);
  doc.body.appendChild(host);
  const fitted = [...rowHeights];
  for (const div of g.querySelectorAll<HTMLDivElement>('[data-table-cell]')) {
    if (div.dataset.rowSpan) continue;
    const drawn = div.style.height;
    div.style.height = 'auto';
    const needed = div.offsetHeight * EMU_PER_PX;
    div.style.height = drawn;
    const row = Number(div.dataset.row);
    if (needed > fitted[row]) fitted[row] = needed;
  }
  g.remove();
  host.remove();
  return fitted.some((height, row) => height > rowHeights[row] + EMU_PER_PX)
    ? fitted
    : null;
}

// Symbol-font bullet chars (Wingdings etc.) render as wrong glyphs in normal
// fonts; map those to a clean Unicode bullet.
const SAFE_BULLETS = new Set([
  '•',
  '◦',
  '▪',
  '‣',
  '·',
  '–',
  '-',
  '*',
  'o',
  '●',
  '■',
  '◆',
  '➤',
  '➢',
  '→',
  '⇒',
  '›',
  '»',
  '✓'
]);
// A few common Wingdings/Symbol bullet codepoints → Unicode.
const SYMBOL_BULLET: Record<string, string> = {
  '§': '▪', // Wingdings § → small filled square
  l: '●', // Wingdings l → filled circle
  n: '■', // Wingdings n → filled square
  u: '◆', // Wingdings u → filled diamond
  v: '•',
  ü: '✓' // Wingdings ü → check
};
export function bulletGlyph(
  char: string | undefined,
  font: string | undefined
): string {
  const ch = (char || '•')
    .replace(/&#x([0-9a-f]+);/gi, (_, value) =>
      String.fromCodePoint(parseInt(value, 16))
    )
    .replace(/&#([0-9]+);/g, (_, value) =>
      String.fromCodePoint(parseInt(value, 10))
    );
  // Modern producers often store the intended Unicode glyph while retaining a
  // legacy Wingdings font declaration. Preserve an already-safe glyph first.
  if (SAFE_BULLETS.has(ch)) return ch;
  // symbol-font bullets: map the few common ones, default everything else to a bullet
  if (/wingding|webding|symbol/i.test(font || ''))
    return SYMBOL_BULLET[ch] || '•';
  // Unicode bullets are document content, not a restricted menu of symbols.
  return ch;
}

function alphaNumber(value: number, upper: boolean): string {
  let n = Math.max(1, Math.floor(value));
  let result = '';
  while (n) {
    n -= 1;
    result = String.fromCharCode((upper ? 65 : 97) + (n % 26)) + result;
    n = Math.floor(n / 26);
  }
  return result;
}

function romanNumber(value: number, upper: boolean): string {
  let n = Math.max(1, Math.floor(value));
  const pairs: Array<[number, string]> = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i']
  ];
  let result = '';
  for (const [amount, glyph] of pairs)
    while (n >= amount) {
      result += glyph;
      n -= amount;
    }
  return upper ? result.toUpperCase() : result;
}

export function autoNumberGlyph(
  value: number,
  scheme = 'arabicPeriod'
): string {
  const upper = /Uc/.test(scheme);
  const token = /^alpha/.test(scheme)
    ? alphaNumber(value, upper)
    : /^roman/.test(scheme)
    ? romanNumber(value, upper)
    : String(value);
  if (/ParenBoth$/.test(scheme)) return `(${token})`;
  if (/ParenR$/.test(scheme)) return `${token})`;
  if (/Period$/.test(scheme)) return `${token}.`;
  return token;
}

function textForeign(shape: Shape, w: number, h: number): SVGGElement | null {
  if (!shape.text || !shape.text.paragraphs.length) return null;
  const body =
    curDeck && curSlide
      ? resolveBodyProps(curDeck, curSlide, shape)
      : readBodyProps(shape.text.node);
  const anchor = body.anchor || 't';
  const justify =
    anchor === 'ctr'
      ? 'center'
      : anchor === 'b'
      ? 'flex-end'
      : anchor === 'just'
      ? 'space-between'
      : anchor === 'dist'
      ? 'space-around'
      : 'flex-start';
  const fontScale =
    body.autofit?.type === 'normal'
      ? Math.max(0.01, (body.autofit.fontScalePct ?? 100) / 100)
      : 1;
  const px = (emu: number) => emu / EMU_PER_PX;
  const insetL = px(body.insetsEMU?.l ?? 91440);
  const insetT = px(body.insetsEMU?.t ?? 45720);
  const insetR = px(body.insetsEMU?.r ?? 91440);
  const insetB = px(body.insetsEMU?.b ?? 45720);
  // PowerPoint never lets an inset pair push past the box, so clamp each pair
  // to the box size (else short pill boxes sink their centered text).
  const clampInsets = (a: number, b: number, max: number): [number, number] => {
    if (max <= 0) return [0, 0];
    const sum = a + b;
    return sum > max ? [(a * max) / sum, (b * max) / sum] : [a, b];
  };
  const [insT, insB] = clampInsets(insetT, insetB, px(h));
  const [insL, insR] = clampInsets(insetL, insetR, px(w));
  // Top-anchored text trims the web font's excess ascent leading above the
  // first line to sit at PowerPoint's typographic-ascent position.
  const topAnchored = justify === 'flex-start';

  const g = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
  g.setAttribute('transform', `scale(${EMU_PER_PX})`);
  g.dataset.text = ''; // marker so the editor can hide the rendered text while editing
  const fo = featheryDoc().createElementNS(SVGNS, 'foreignObject');
  fo.setAttribute('x', '0');
  fo.setAttribute('y', '0');
  fo.setAttribute('width', String(px(w)));
  fo.setAttribute('height', String(px(h)));
  // DrawingML defaults vertical overflow to visible when vertOverflow is absent.
  // Wrapping controls line breaks, not whether those lines can extend past the box.
  const allowOverflow =
    body.verticalOverflow !== 'clip' && body.verticalOverflow !== 'ellipsis';
  fo.style.overflow = allowOverflow ? 'visible' : 'hidden';

  const div = featheryDoc().createElementNS(XHTML, 'div') as HTMLDivElement;
  div.dataset.textbody = ''; // the in-place editing surface (contentEditable is toggled on this)
  div.style.cssText =
    `width:${px(w)}px;height:${px(
      h
    )}px;display:flex;flex-direction:column;justify-content:${justify};` +
    `box-sizing:border-box;padding:${insT}px ${insR}px ${insB}px ${insL}px;overflow:${
      allowOverflow ? 'visible' : 'hidden'
    };line-height:1.2;outline:none;`;

  for (const pDiv of paragraphDivs(shape.text.paragraphs, {
    wrap: body.wrap,
    fontScale,
    lineSpaceReduction:
      body.autofit?.type === 'normal'
        ? body.autofit.lineSpaceReductionPct ?? 0
        : 0,
    topAnchored,
    inheritedAt: (level) =>
      curDeck && curSlide
        ? resolveListProps(curDeck, curSlide, shape, level)
        : {}
  }))
    div.appendChild(pDiv);
  fo.appendChild(div);
  g.appendChild(fo);
  return g;
}

interface ParagraphLayout {
  wrap?: string;
  fontScale: number;
  lineSpaceReduction: number;
  topAnchored: boolean;
  inheritedAt: (level: number) => ResolvedListProps;
}

/** A text body's paragraphs drawn the way PowerPoint lays them out, in text boxes and table cells alike */
function paragraphDivs(
  paragraphs: Paragraph[],
  layout: ParagraphLayout
): HTMLDivElement[] {
  const { wrap, fontScale, lineSpaceReduction, topAnchored } = layout;
  const divs: HTMLDivElement[] = [];
  const autoNumbers = new Map<string, number>();
  for (const [paragraphIndex, p] of paragraphs.entries()) {
    const inherited = layout.inheritedAt(p.level ?? 0);
    const paraProps = readParagraphProps(p.node);
    const lineSpacing = paraProps.lineSpacing ?? inherited.lineSpacing;
    const bullet = p.bullet ?? inherited.bullet;
    const paraDef = inherited.defRPr;

    const pDiv = featheryDoc().createElementNS(XHTML, 'div') as HTMLDivElement;
    pDiv.dataset.sourceParagraph = String(paragraphIndex);
    pDiv.dataset.level = String(p.level ?? 0);
    pDiv.dataset.baseMarLEmu = String(p.marLEmu ?? inherited.marLEmu ?? 0);
    pDiv.dataset.baseIndentEmu = String(
      p.indentEmu ?? inherited.indentEmu ?? 0
    );
    if (bullet && bullet.kind !== 'none') pDiv.dataset.bulletItem = '';
    const align =
      p.align === 'ctr'
        ? 'center'
        : p.align === 'r'
        ? 'right'
        : p.align === 'just'
        ? 'justify'
        : 'left';
    const marL = (p.marLEmu ?? inherited.marLEmu ?? 0) / EMU_PER_PX;
    const indent = (p.indentEmu ?? inherited.indentEmu ?? 0) / EMU_PER_PX;
    // Prevent flexbox from compressing paragraphs to the box height. With a
    // centered anchor, their natural height then extends above and below it.
    let css = `flex-shrink:0;text-align:${align};white-space:${
      wrap === 'none' ? 'pre' : 'pre-wrap'
    };`;
    if (wrap !== 'none') css += 'overflow-wrap:break-word;';
    if (bullet && bullet.kind !== 'none') {
      // The marker hangs beside the text. Both the first text line and any
      // Shift+Enter/wrapped lines start at the same padding edge.
      css += `position:relative;padding-left:${marL}px;text-indent:0px;`;
    } else if (marL || indent)
      css += `padding-left:${marL}px;text-indent:${indent}px;`;
    // An empty paragraph still occupies a line sized by endParaRPr, not a run;
    // match PowerPoint so spacer lines keep their height instead of collapsing.
    const paraHasText = p.runs.some((r) => (r.text ?? '').trim().length > 0);
    const endParaRPr = child(p.node, 'a:endParaRPr');
    const endParaSzPt =
      !paraHasText && endParaRPr && getAttr(endParaRPr, 'sz')
        ? Number(getAttr(endParaRPr, 'sz')) / 100
        : undefined;
    const baseFontPx =
      ptToCssPx(p.runs[0]?.sizePt ?? endParaSzPt ?? paraDef?.sizePt ?? 18) *
      fontScale;
    const leadFont = splitFontWeight(
      resolveFont(p.runs[0]?.font ?? paraDef?.font, svgThemeFonts)
    );
    const leadWeight = p.runs[0]?.bold ?? paraDef?.bold ? 700 : leadFont.weight;
    // PowerPoint percent/single spacing multiplies the font's typographic line
    // height (e.g. ~1.36x for Open Sans, ~1.22x for Calibri; 1.2 fallback in jsdom).
    const NATURAL_LINE = naturalLineHeightRatio(
      leadFont.family,
      leadWeight,
      curDeck ?? undefined
    );
    const lineFactor =
      lineSpacing?.kind === 'percent'
        ? NATURAL_LINE *
          Math.max(0.1, (lineSpacing.valPct - lineSpaceReduction) / 100)
        : NATURAL_LINE;
    const lineHeightPx =
      lineSpacing?.kind === 'points'
        ? ptToCssPx(lineSpacing.valPt)
        : baseFontPx * lineFactor;
    // Expanded spacing belongs to the line box. Moving its top half into a
    // negative margin lifts every line above PowerPoint's baseline. Keep the
    // existing compressed-line treatment, without redistributing extra leading.
    const compressed =
      !!lineSpacing && lineHeightPx < baseFontPx * NATURAL_LINE;
    const halfLeading = Math.max(
      0,
      (baseFontPx * NATURAL_LINE - lineHeightPx) / 2
    );
    const numPx = (v: string | undefined) => (v ? parseFloat(v) : 0);
    // PowerPoint ignores space before the first paragraph and after the last
    let marginTopPx =
      (paragraphIndex === 0
        ? 0
        : numPx(
            spacingCss(
              paraProps.spaceBefore ?? inherited.spaceBefore,
              baseFontPx
            )
          )) - halfLeading;
    const marginBottomPx =
      (paragraphIndex === paragraphs.length - 1
        ? 0
        : numPx(
            spacingCss(paraProps.spaceAfter ?? inherited.spaceAfter, baseFontPx)
          )) + halfLeading;
    // Lift the first line of a top-anchored box by the web font's excess ascent
    // leading so it sits where PowerPoint (typographic ascent) does.
    if (paragraphIndex === 0 && topAnchored && !compressed) {
      marginTopPx -=
        excessTopLeadingRatio(
          leadFont.family,
          leadWeight,
          curDeck ?? undefined
        ) * baseFontPx;
    }
    // Each line sizes from its own largest font, as PowerPoint does, unless spacing is in points
    const cssLineHeight =
      lineSpacing?.kind === 'points' ? `${lineHeightPx}px` : `${lineFactor}`;
    // Size the line-box strut from the lead run; otherwise it inherits the
    // host's 16px font and sinks/loosens any text smaller than that.
    css += `font-size:${baseFontPx}px;font-family:${cssFamilyList(
      leadFont.family,
      curDeck ?? undefined
    )};`;
    css += `margin-top:${marginTopPx}px;margin-bottom:${marginBottomPx}px;line-height:${cssLineHeight};`;
    pDiv.setAttribute('style', css);

    // bullet marker (explicit char / auto-number), styled from the first run
    const first = p.runs[0];
    const baseSize = first?.sizePt ?? paraDef?.sizePt ?? 18;
    // buSzPts is an absolute size; buSzPct scales the text size; else match text.
    const markerSize =
      (bullet?.sizePts ??
        (bullet?.sizePct ? baseSize * bullet.sizePct : baseSize)) * fontScale;
    // Prefer the bullet's own color (a:buClr, own or inherited); fall back to
    // the text color only when none is defined.
    const buColorHex = bullet?.color ?? inherited.bullet?.color;
    const buColorScheme = bullet?.colorScheme ?? inherited.bullet?.colorScheme;
    let markerColor = resolveTextColor(first ?? ({} as Run), paraDef);
    if (buColorHex) markerColor = buColorHex.replace('#', '');
    else if (buColorScheme && curDeck) {
      const hex = schemeColorHex(buColorScheme, curDeck.pkg);
      if (hex) markerColor = hex.replace('#', '');
    }
    // Render the marker in the bullet's own font (fallback "●" is chunkier);
    // symbol fonts were already mapped to safe Unicode chars.
    const symbolBulletFont = /wingding|webding|symbol/i.test(
      bullet?.font || ''
    );
    const markerFamily = splitFontWeight(
      (bullet?.font && !symbolBulletFont ? bullet.font : undefined) ??
        resolveFont(first?.font ?? paraDef?.font, svgThemeFonts)
    ).family;
    const markerStyle = `font-size:${ptToCssPx(
      markerSize
    )}px;line-height:${cssLineHeight};font-family:${cssFamilyList(
      markerFamily,
      curDeck ?? undefined
    )};color:#${markerColor};position:absolute;left:${marL + indent}px;${
      indent ? '' : 'transform:translateX(-100%);'
    }`;
    // PowerPoint shows no bullet on an empty line (no text runs), so neither do
    // we - otherwise prompt/spacer paragraphs sprout stray markers.
    if (paraHasText && bullet?.kind === 'char') {
      const m = featheryDoc().createElementNS(XHTML, 'span') as HTMLSpanElement;
      m.setAttribute('style', markerStyle);
      m.dataset.bullet = '';
      m.setAttribute('contenteditable', 'false');
      m.textContent = `${bulletGlyph(bullet.char, bullet.font)} `;
      pDiv.appendChild(m);
    } else if (paraHasText && bullet?.kind === 'autoNum') {
      const scheme = bullet.scheme || 'arabicPeriod';
      const key = `${p.level ?? 0}:${scheme}`;
      const autoNum = autoNumbers.has(key)
        ? autoNumbers.get(key)! + 1
        : bullet.startAt || 1;
      autoNumbers.set(key, autoNum);
      const m = featheryDoc().createElementNS(XHTML, 'span') as HTMLSpanElement;
      m.setAttribute('style', markerStyle);
      m.dataset.bullet = '';
      m.setAttribute('contenteditable', 'false');
      m.textContent = `${autoNumberGlyph(autoNum, scheme)} `;
      pDiv.appendChild(m);
    }

    // An empty paragraph (no runs, or runs with no text) still needs a
    // line box; an empty <span> collapses to zero height, so force a line break.
    const hasSoftBreak = p.runs.some((r) => tagOf(r.node) === 'a:br');
    const isEmpty = p.runs.every((r) => !r.text);
    if (isEmpty && !hasSoftBreak)
      pDiv.appendChild(featheryDoc().createElementNS(XHTML, 'br'));
    for (const [runIndex, r] of p.runs.entries()) {
      if (tagOf(r.node) === 'a:br') {
        const br = featheryDoc().createElementNS(XHTML, 'br') as HTMLBRElement;
        br.dataset.softBreak = '';
        br.dataset.sourceParagraph = String(paragraphIndex);
        br.dataset.sourceRun = String(runIndex);
        pDiv.appendChild(br);
        continue;
      }
      const span = featheryDoc().createElementNS(
        XHTML,
        'span'
      ) as HTMLSpanElement;
      span.setAttribute('style', runStyle(r, paraDef, fontScale));
      span.dataset.sourceParagraph = String(paragraphIndex);
      span.dataset.sourceRun = String(runIndex);
      if (tagOf(r.node) === 'a:fld') {
        span.setAttribute('contenteditable', 'false');
        // Fields are computed, not literal: show the real slide number rather
        // than the stored placeholder glyph (e.g. "‹#›").
        const slideNum =
          getAttr(r.node, 'type') === 'slidenum' && curDeck && curSlide
            ? curDeck.slides.indexOf(curSlide) + 1
            : 0;
        span.textContent = slideNum > 0 ? String(slideNum) : r.text;
      } else {
        span.textContent = r.text;
      }
      const hyperlink = r.rPr && child(r.rPr, 'a:hlinkClick');
      const relationshipId = hyperlink && getAttr(hyperlink, 'r:id');
      const relationship =
        relationshipId && curDeck && curSlide
          ? curDeck.pkg
              .rels(curSlide.path)
              .find((entry) => entry.id === relationshipId)
          : undefined;
      if (relationship) {
        const link = featheryDoc().createElementNS(
          XHTML,
          'a'
        ) as HTMLAnchorElement;
        link.dataset.hyperlink = '';
        const internalSlide =
          !relationship.external && relationship.type.endsWith('/slide');
        link.setAttribute('href', internalSlide ? '#' : relationship.target);
        if (internalSlide) link.dataset.slideTarget = relationship.target;
        else {
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
        }
        const tooltip = hyperlink ? getAttr(hyperlink, 'tooltip') : undefined;
        if (tooltip) link.setAttribute('title', tooltip);
        link.style.color = 'inherit';
        link.style.textDecoration = 'inherit';
        link.style.cursor = 'pointer';
        // PowerPoint draws links in the theme's link colour unless the link asks for its text colour
        const keepsTextColor = !!(
          hyperlink && descendant(hyperlink, 'ahyp:hlinkClr')
        );
        const hlink =
          !keepsTextColor && curDeck
            ? schemeColorHex('hlink', curDeck.pkg)
            : undefined;
        if (hlink) span.style.color = `#${hlink.replace('#', '')}`;
        span.style.textDecoration = 'underline';
        link.appendChild(span);
        pDiv.appendChild(link);
      } else pDiv.appendChild(span);
    }
    divs.push(pDiv);
  }
  return divs;
}

function wrapChartLines(
  value: string,
  fontSizeEmu: number,
  maxWidthEmu: number
): string[] {
  const words = value.trim().split(/\s+/);
  if (words.length <= 1 || maxWidthEmu <= 0) return [value];
  const avgCharW = fontSizeEmu * 0.56;
  const maxChars = Math.max(4, Math.floor(maxWidthEmu / Math.max(1, avgCharW)));
  if (value.length <= maxChars) return [value];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${current} ${words[i]}`;
    if (next.length <= maxChars) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function chartText(
  parent: SVGElement,
  value: string,
  x: number,
  y: number,
  size: number,
  anchor: 'start' | 'middle' | 'end' = 'start',
  weight?: string,
  style?: ChartTextStyle,
  maxWidthEmu?: number
): SVGGElement {
  // Large EMU font sizes exceed Chromium's SVG font-size clamp before the
  // slide viewBox is scaled. Lay chart text out in ordinary CSS pixels inside
  // a scaled group so labels and their vector marks scale together.
  const wrapper = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
  wrapper.setAttribute(
    'transform',
    `translate(${x} ${y}) scale(${EMU_PER_PX})`
  );
  const text = featheryDoc().createElementNS(SVGNS, 'text');
  text.setAttribute('x', '0');
  text.setAttribute('y', '0');
  const resolvedSize = style?.sizePt ? style.sizePt * 12700 : size;
  const fontPx = resolvedSize / EMU_PER_PX;
  text.setAttribute('font-size', String(fontPx));
  const chartFont = splitFontWeight(resolveFont(style?.font, svgThemeFonts));
  text.setAttribute(
    'font-family',
    cssFamilyList(chartFont.family, curDeck ?? undefined)
  );
  if (chartFont.weight !== 400)
    text.setAttribute('font-weight', String(chartFont.weight));
  text.setAttribute(
    'fill',
    resolveChartColor(style?.color, curDeck?.pkg) || '#44546a'
  );
  text.setAttribute('text-anchor', anchor);
  if (style?.colorOpacityPct !== undefined)
    text.setAttribute('fill-opacity', String(style.colorOpacityPct / 100));
  text.setAttribute('dominant-baseline', 'middle');
  if (weight || style?.bold) text.setAttribute('font-weight', weight || '700');
  if (style?.italic) text.setAttribute('font-style', 'italic');
  if (style?.underline && style.underline !== 'none')
    text.setAttribute('text-decoration', 'underline');
  const lines = maxWidthEmu
    ? wrapChartLines(value, resolvedSize, maxWidthEmu)
    : [value];
  if (lines.length === 1) {
    text.textContent = value;
  } else {
    const lineStepPx = fontPx * 1.15;
    lines.forEach((line, idx) => {
      const tspan = featheryDoc().createElementNS(SVGNS, 'tspan');
      tspan.setAttribute('x', '0');
      tspan.setAttribute('dy', idx === 0 ? '0' : String(lineStepPx));
      tspan.textContent = line;
      text.appendChild(tspan);
    });
  }
  wrapper.appendChild(text);
  parent.appendChild(wrapper);
  return wrapper;
}

function resolveChartColor(
  value: string | undefined,
  pkg: OPCPackage | undefined
): string | undefined {
  if (!value) return undefined;
  if (!value.startsWith('scheme:')) return value;
  if (!pkg) return undefined;
  const name = value.slice('scheme:'.length);
  return `#${
    schemeColorHex(name, pkg) || themeColors(pkg, currentThemePart(pkg)).accent1
  }`;
}

function chartDashArray(
  dash: string | undefined,
  width: number
): string | undefined {
  if (!dash || dash === 'solid') return undefined;
  const patterns: Record<string, number[]> = {
    dash: [4, 3],
    lgDash: [8, 3],
    sysDash: [3, 1],
    sysDot: [1, 1],
    dot: [1, 3],
    dashDot: [4, 3, 1, 3],
    sysDashDot: [3, 1, 1, 1],
    lgDashDot: [8, 3, 1, 3],
    lgDashDotDot: [8, 3, 1, 3, 1, 3]
  };
  return (patterns[dash] || patterns.dash)
    .map((value) => value * width)
    .join(' ');
}

function chartPath(
  parent: SVGElement,
  d: string,
  color: string,
  mark: string,
  fill = 'none'
): SVGPathElement {
  const path = featheryDoc().createElementNS(SVGNS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', fill);
  path.setAttribute('stroke', color);
  path.setAttribute('stroke-width', '18000');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  path.dataset.chartMark = mark;
  parent.appendChild(path);
  return path;
}

function renderChartMarks(
  g: SVGGElement,
  chart: ChartData,
  w: number,
  h: number,
  pkg: OPCPackage
): void {
  const palette = [
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6'
  ].map((name) => `#${themeColors(pkg, currentThemePart(pkg))[name]}`);
  const fontSize = Math.max(65000, Math.min(125000, Math.min(w, h) / 22));
  const titleSpace = chart.title ? fontSize * 2.3 : fontSize * 0.6;
  const legendPosition = chart.legendPosition || 'r';
  const hasLegend = chart.showLegend && chart.series.length > 0;
  const legendFontSize = chart.legendStyle?.sizePt
    ? chart.legendStyle.sizePt * 12700
    : Math.max(90000, fontSize * 0.9);
  const legendWidth =
    hasLegend && ['l', 'r', 'tr'].includes(legendPosition)
      ? Math.min(w * 0.22, 1500000)
      : 0;
  const legendHeight =
    hasLegend && ['t', 'b'].includes(legendPosition) ? legendFontSize * 1.8 : 0;
  const hasAxes = !['pie', 'doughnut', 'radar'].includes(chart.kind);
  const horizontalTitleSpace =
    hasAxes && chart.axisTitles.horizontal ? fontSize * 1.45 : 0;
  const verticalTitleSpace =
    hasAxes && chart.axisTitles.vertical ? fontSize * 1.15 : 0;
  const secondaryTitleSpace =
    hasAxes && chart.axisTitles.secondaryVertical ? fontSize * 1.15 : 0;
  const baseLeft = Math.max(fontSize * 2.4, w * 0.1);
  const baseRight = w * 0.05;
  const plot = {
    left:
      baseLeft +
      verticalTitleSpace +
      (legendPosition === 'l' ? legendWidth : 0),
    top: titleSpace + (legendPosition === 't' ? legendHeight : 0),
    width: Math.max(
      1,
      w -
        baseLeft -
        baseRight -
        verticalTitleSpace -
        secondaryTitleSpace -
        legendWidth
    ),
    height: Math.max(
      1,
      h - titleSpace - fontSize * 2.5 - horizontalTitleSpace - legendHeight
    )
  };
  if (chart.plotAreaStyle?.fillColor && !chart.plotAreaStyle.noFill) {
    const plotBackground = featheryDoc().createElementNS(SVGNS, 'rect');
    plotBackground.setAttribute('x', String(plot.left));
    plotBackground.setAttribute('y', String(plot.top));
    plotBackground.setAttribute('width', String(plot.width));
    plotBackground.setAttribute('height', String(plot.height));
    plotBackground.setAttribute(
      'fill',
      resolveChartColor(chart.plotAreaStyle.fillColor, pkg) || 'none'
    );
    if (chart.plotAreaStyle.fillOpacityPct !== undefined)
      plotBackground.setAttribute(
        'fill-opacity',
        String(chart.plotAreaStyle.fillOpacityPct / 100)
      );
    g.appendChild(plotBackground);
  }
  if (chart.title)
    chartText(
      g,
      chart.title,
      w / 2,
      fontSize * 0.95,
      fontSize * 1.25,
      'middle',
      undefined,
      chart.titleStyle
    );

  const colors = chart.series.map(
    (series, index) =>
      resolveChartColor(series.color, pkg) || palette[index % palette.length]
  );
  const categories =
    chart.series.find((series) => series.categories.length)?.categories ?? [];
  const values = chart.series
    .flatMap((series) => series.values)
    .filter(Number.isFinite);
  const renderLegend = (items: Array<{ label: string; color: string }>) => {
    if (!hasLegend || !items.length) return;
    const group = featheryDoc().createElementNS(SVGNS, 'g');
    group.dataset.chartLegend = '';
    group.dataset.legendPosition = legendPosition;
    const horizontal = legendPosition === 't' || legendPosition === 'b';
    if (horizontal) {
      const swatchSize = legendFontSize * 0.55;
      const itemGap = legendFontSize * 0.9;
      const widths = items.map(
        (item) =>
          swatchSize +
          legendFontSize * 0.42 +
          item.label.length * legendFontSize * 0.53
      );
      const totalWidth =
        widths.reduce((sum, width) => sum + width, 0) +
        Math.max(0, items.length - 1) * itemGap;
      let cursor = Math.max(fontSize * 0.5, (w - totalWidth) / 2);
      const y =
        legendPosition === 't'
          ? titleSpace + legendHeight * 0.5
          : h - legendHeight * 0.5;
      items.forEach((item, index) => {
        const x = cursor;
        const swatch = featheryDoc().createElementNS(SVGNS, 'rect');
        swatch.setAttribute('x', String(x));
        swatch.setAttribute('y', String(y - swatchSize / 2));
        swatch.setAttribute('width', String(swatchSize));
        swatch.setAttribute('height', String(swatchSize));
        swatch.setAttribute('fill', item.color);
        group.appendChild(swatch);
        chartText(
          group,
          item.label,
          x + swatchSize + legendFontSize * 0.42,
          y,
          legendFontSize,
          'start',
          undefined,
          chart.legendStyle
        );
        cursor += widths[index] + itemGap;
      });
    } else {
      const x =
        legendPosition === 'l'
          ? legendFontSize * 0.2
          : w - legendWidth + legendFontSize * 0.2;
      items.forEach((item, index) => {
        const y = plot.top + index * legendFontSize * 1.4;
        const swatch = featheryDoc().createElementNS(SVGNS, 'rect');
        swatch.setAttribute('x', String(x));
        swatch.setAttribute('y', String(y - legendFontSize * 0.35));
        swatch.setAttribute('width', String(legendFontSize * 0.7));
        swatch.setAttribute('height', String(legendFontSize * 0.7));
        swatch.setAttribute('fill', item.color);
        group.appendChild(swatch);
        chartText(
          group,
          item.label,
          x + legendFontSize * 1.15,
          y,
          legendFontSize,
          'start',
          undefined,
          chart.legendStyle
        );
      });
    }
    g.appendChild(group);
  };

  const selectChartNumFormatSection = (
    value: number,
    format: string
  ): string | undefined => {
    const sections: string[] = [];
    let current = '';
    for (let i = 0; i < format.length; i++) {
      const ch = format[i];
      if (ch === '\\' && i + 1 < format.length) {
        current += ch + format[i + 1];
        i += 1;
        continue;
      }
      if (ch === '"') {
        const end = format.indexOf('"', i + 1);
        if (end >= 0) {
          current += format.slice(i, end + 1);
          i = end;
          continue;
        }
      }
      if (ch === ';') {
        sections.push(current);
        current = '';
        continue;
      }
      current += ch;
    }
    sections.push(current);

    const parsed = sections.slice(0, 3).map((section) => {
      const conditions: Array<{ op: string; threshold: number }> = [];
      let isTextSection = false;
      for (let i = 0; i < section.length; i++) {
        const ch = section[i];
        if (ch === '\\' && i + 1 < section.length) {
          i += 1;
          continue;
        }
        if (ch === '"') {
          const end = section.indexOf('"', i + 1);
          if (end >= 0) {
            i = end;
            continue;
          }
        }
        if (ch === '[') {
          const end = section.indexOf(']', i + 1);
          if (end >= 0) {
            const token = section.slice(i, end + 1);
            const match = token.match(
              /^\[(<=|>=|<>|<|>|=)\s*([+-]?\d+(?:\.\d+)?)\]$/
            );
            if (match) {
              conditions.push({ op: match[1], threshold: Number(match[2]) });
            }
            i = end;
            continue;
          }
        }
        if (ch === '@') {
          isTextSection = true;
        }
      }
      return { section, conditions, isTextSection };
    });

    // Exclude a trailing text section (containing unquoted/unescaped `@`)
    // such as `0.0%;@` so it is not counted as a negative or zero numeric section.
    if (
      parsed.length > 0 &&
      parsed[parsed.length - 1].isTextSection &&
      parsed[parsed.length - 1].conditions.length === 0
    ) {
      parsed.pop();
    }
    if (parsed.length === 0) return undefined;

    const matchesCond = (op: string, threshold: number): boolean => {
      switch (op) {
        case '<':
          return value < threshold;
        case '<=':
          return value <= threshold;
        case '>':
          return value > threshold;
        case '>=':
          return value >= threshold;
        case '=':
          return value === threshold;
        case '<>':
          return value !== threshold;
        default:
          return false;
      }
    };

    if (parsed.some((entry) => entry.conditions.length > 0)) {
      const matched = parsed.find(
        (entry) =>
          entry.conditions.length > 0 &&
          entry.conditions.every((cond) => matchesCond(cond.op, cond.threshold))
      );
      if (matched) return matched.section;
      const fallback = parsed.find((entry) => entry.conditions.length === 0);
      return fallback?.section;
    }

    if (parsed.length === 1) return parsed[0].section;
    if (parsed.length === 2) {
      return value < 0 ? parsed[1].section : parsed[0].section;
    }
    if (value > 0) return parsed[0].section;
    if (value < 0) return parsed[1].section;
    return parsed[2].section;
  };

  const formatChartNum = (value: number, format?: string): string => {
    if (!format) return Number(value.toFixed(2)).toString();
    const section = selectChartNumFormatSection(value, format);
    if (section === undefined) return Number(value.toFixed(2)).toString();
    if (section === '') return '';
    // Strip quoted literals ("..."), backslash-escaped chars (\.), and bracket
    // tokens ([>=1], [Red], etc.) so literal percent signs or condition decimals
    // do not trigger the 100x scaling or decimal-precision rules.
    let stripped = '';
    let hasLiteralPercent = false;
    for (let i = 0; i < section.length; i++) {
      const ch = section[i];
      if (ch === '\\' && i + 1 < section.length) {
        if (section[i + 1] === '%') hasLiteralPercent = true;
        i += 1;
        continue;
      }
      if (ch === '"') {
        const end = section.indexOf('"', i + 1);
        if (end >= 0) {
          if (section.slice(i + 1, end).includes('%')) hasLiteralPercent = true;
          i = end;
          continue;
        }
      }
      if (ch === '[') {
        const end = section.indexOf(']', i + 1);
        if (end >= 0) {
          i = end;
          continue;
        }
      }
      stripped += ch;
    }
    if (stripped.includes('%')) {
      const decimals = (stripped.match(/\.([0#]+)/)?.[1] || '').length;
      return `${(value * 100).toFixed(decimals)}%`;
    }
    if (hasLiteralPercent) {
      const decimals = (stripped.match(/\.([0#]+)/)?.[1] || '').length;
      return `${value.toFixed(decimals)}%`;
    }
    if (stripped.includes('0.0')) {
      const decimals = (stripped.match(/\.([0#]+)/)?.[1] || '').length || 1;
      return value.toFixed(decimals);
    }
    return Number(value.toFixed(2)).toString();
  };

  if (chart.kind === 'pie' || chart.kind === 'doughnut') {
    const series = chart.series[0];
    if (!series) return;
    const total =
      series.values.reduce((sum, value) => sum + Math.max(0, value), 0) || 1;
    const radius = Math.max(1, Math.min(plot.width, plot.height) * 0.42);
    const isDoughnut = chart.kind === 'doughnut';
    const innerR = isDoughnut
      ? radius * ((chart.doughnutHolePct ?? 50) / 100)
      : 0;
    const cx = plot.left + plot.width / 2;
    const cy = plot.top + plot.height / 2;
    let angle = (((chart.firstSliceAngle ?? 0) - 90) * Math.PI) / 180;
    const labelSpecs: { x: number; y: number; text: string }[] = [];
    series.values.forEach((raw, index) => {
      const val = Math.max(0, raw);
      const sweep = (val / total) * Math.PI * 2;
      const end = angle + sweep;
      const mid = angle + sweep / 2;
      const x1 = cx + Math.cos(angle) * radius;
      const y1 = cy + Math.sin(angle) * radius;
      const x2 = cx + Math.cos(end) * radius;
      const y2 = cy + Math.sin(end) * radius;
      const large = sweep > Math.PI ? 1 : 0;
      let d: string;
      if (isDoughnut && innerR > 0) {
        if (sweep >= Math.PI * 1.999) {
          d =
            `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx} ${
              cy + radius
            } A ${radius} ${radius} 0 1 1 ${cx} ${cy - radius} Z ` +
            `M ${cx} ${cy - innerR} A ${innerR} ${innerR} 0 1 0 ${cx} ${
              cy + innerR
            } A ${innerR} ${innerR} 0 1 0 ${cx} ${cy - innerR} Z`;
        } else {
          const ix1 = cx + Math.cos(angle) * innerR;
          const iy1 = cy + Math.sin(angle) * innerR;
          const ix2 = cx + Math.cos(end) * innerR;
          const iy2 = cy + Math.sin(end) * innerR;
          d = `M ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${innerR} ${innerR} 0 ${large} 0 ${ix1} ${iy1} Z`;
        }
      } else {
        d =
          sweep >= Math.PI * 1.999
            ? `M ${cx} ${cy} L ${cx} ${
                cy - radius
              } A ${radius} ${radius} 0 1 1 ${cx} ${
                cy + radius
              } A ${radius} ${radius} 0 1 1 ${cx} ${cy - radius} Z`
            : `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
      }
      const pointColor =
        resolveChartColor(series.pointColors?.[index], pkg) ||
        palette[index % palette.length];
      const slice = chartPath(g, d, '#ffffff', 'slice', pointColor);
      if (isDoughnut && innerR > 0) slice.setAttribute('fill-rule', 'evenodd');
      const opacity = series.pointOpacityPct?.[index] ?? series.fillOpacityPct;
      if (opacity !== undefined)
        slice.setAttribute('fill-opacity', String(opacity / 100));
      slice.setAttribute('stroke-width', '12000');

      const dl = series.dataLabels;
      if (dl && val > 0 && sweep > 0.14) {
        const parts: string[] = [];
        if (dl.showCategory && series.categories[index])
          parts.push(series.categories[index]);
        if (dl.showValue) parts.push(formatChartNum(raw, dl.numberFormat));
        if (dl.showPercent) parts.push(`${Math.round((val / total) * 100)}%`);
        const text = parts.join(dl.separator ?? ', ');
        if (text) {
          const labelR = isDoughnut ? (radius + innerR) / 2 : radius * 0.65;
          labelSpecs.push({
            x: cx + Math.cos(mid) * labelR,
            y: cy + Math.sin(mid) * labelR,
            text
          });
        }
      }
      angle = end;
    });
    for (const spec of labelSpecs) {
      chartText(
        g,
        spec.text,
        spec.x,
        spec.y,
        fontSize * 0.68,
        'middle',
        undefined,
        series.dataLabels?.style
      );
    }
    renderLegend(
      series.categories.map((label, index) => ({
        label,
        color:
          resolveChartColor(series.pointColors?.[index], pkg) ||
          palette[index % palette.length]
      }))
    );
    return;
  }

  if (chart.kind === 'radar') {
    const radarPlot = chart.plots.find((item) => item.kind === 'radar');
    const radarStyle = radarPlot?.radarStyle || 'standard';
    const count = Math.max(
      3,
      categories.length,
      ...chart.series.map((series) => series.values.length)
    );
    const maxValue = Math.max(1, ...values.map((value) => Math.abs(value)));
    const radius = Math.max(1, Math.min(plot.width, plot.height) * 0.38);
    const cx = plot.left + plot.width / 2;
    const cy = plot.top + plot.height / 2;
    const polar = (index: number, value: number) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
      const distance = (radius * Math.max(0, value)) / maxValue;
      return {
        x: cx + Math.cos(angle) * distance,
        y: cy + Math.sin(angle) * distance
      };
    };
    for (let ring = 1; ring <= 4; ring++) {
      const points = Array.from({ length: count }, (_, index) =>
        polar(index, (maxValue * ring) / 4)
      );
      chartPath(
        g,
        `M ${points.map((point) => `${point.x} ${point.y}`).join(' L ')} Z`,
        '#d9dee8',
        'grid'
      );
    }
    for (let index = 0; index < count; index++) {
      const edge = polar(index, maxValue);
      const axis = featheryDoc().createElementNS(SVGNS, 'line');
      axis.setAttribute('x1', String(cx));
      axis.setAttribute('y1', String(cy));
      axis.setAttribute('x2', String(edge.x));
      axis.setAttribute('y2', String(edge.y));
      axis.setAttribute('stroke', '#d9dee8');
      axis.setAttribute('stroke-width', '9000');
      g.appendChild(axis);
      const label = polar(index, maxValue * 1.16);
      chartText(
        g,
        categories[index] || String(index + 1),
        label.x,
        label.y,
        fontSize * 0.72,
        label.x < cx - 1000 ? 'end' : label.x > cx + 1000 ? 'start' : 'middle'
      );
    }
    chart.series.forEach((series, seriesIndex) => {
      const points = Array.from({ length: count }, (_, index) =>
        polar(index, series.values[index] || 0)
      );
      const filled = radarStyle === 'filled';
      const polygon = chartPath(
        g,
        `M ${points.map((point) => `${point.x} ${point.y}`).join(' L ')} Z`,
        colors[seriesIndex],
        'radar',
        filled ? colors[seriesIndex] : 'none'
      );
      if (filled)
        polygon.setAttribute(
          'fill-opacity',
          String((series.fillOpacityPct ?? 16) / 100)
        );
      const showMarkers =
        radarStyle === 'marker' ||
        (series.marker && series.marker.symbol !== 'none');
      if (showMarkers)
        points.forEach((point) => {
          const marker = featheryDoc().createElementNS(SVGNS, 'circle');
          marker.setAttribute('cx', String(point.x));
          marker.setAttribute('cy', String(point.y));
          marker.setAttribute(
            'r',
            String(
              series.marker?.size ? series.marker.size * 6350 : fontSize * 0.14
            )
          );
          marker.setAttribute(
            'fill',
            series.marker?.color || colors[seriesIndex]
          );
          marker.dataset.chartMark = 'point';
          g.appendChild(marker);
        });
    });
    renderLegend(
      chart.series.map((series, index) => ({
        label: series.name,
        color: colors[index]
      }))
    );
    return;
  }

  const indexed = chart.series.map((series, index) => ({ series, index }));
  const plotFor = (seriesIndex: number) =>
    chart.plots.find((item) => item.seriesIndexes.includes(seriesIndex));
  const axisFor = (series: ChartSeries) => {
    const index = chart.series.indexOf(series);
    const plotModel = plotFor(index);
    if (plotModel?.yAxisId)
      return chart.axes.find((axis) => axis.id === plotModel.yAxisId);
    return (
      series.axisIds
        .map((id) =>
          chart.axes.find(
            (axis) =>
              axis.id === id &&
              axis.type === 'value' &&
              (axis.position === 'l' || axis.position === 'r')
          )
        )
        .find(Boolean) ||
      chart.axes.find(
        (axis) =>
          axis.type === 'value' &&
          (axis.position === 'l' || axis.position === 'r')
      )
    );
  };
  const xAxisFor = (series: ChartSeries) => {
    const index = chart.series.indexOf(series);
    const plotModel = plotFor(index);
    return plotModel?.xAxisId
      ? chart.axes.find((axis) => axis.id === plotModel.xAxisId)
      : undefined;
  };
  const domainFor = (series: ChartSeries) => {
    const axis = axisFor(series);
    const sameAxis = indexed.filter(
      ({ series: candidate }) => axisFor(candidate)?.id === axis?.id
    );
    const domainValues = sameAxis
      .flatMap(({ series: candidate }) => candidate.values)
      .filter(Number.isFinite);
    let min = Math.min(0, ...domainValues);
    let max = Math.max(0, ...domainValues);
    for (const chartPlot of chart.plots.filter(
      (item) =>
        item.grouping === 'stacked' || item.grouping === 'percentStacked'
    )) {
      if (
        !chartPlot.seriesIndexes.some(
          (index) => axisFor(chart.series[index])?.id === axis?.id
        )
      )
        continue;
      const stackSeries = chartPlot.seriesIndexes.map(
        (index) => chart.series[index]
      );
      const count = Math.max(
        0,
        ...stackSeries.map((item) => item.values.length)
      );
      for (let index = 0; index < count; index++) {
        const positive = stackSeries.reduce(
          (sum, item) => sum + Math.max(0, item.values[index] || 0),
          0
        );
        const negative = stackSeries.reduce(
          (sum, item) => sum + Math.min(0, item.values[index] || 0),
          0
        );
        max = Math.max(max, positive);
        min = Math.min(min, negative);
      }
    }
    if (axis?.resolvedScale) {
      min = axis.resolvedScale.min;
      max = axis.resolvedScale.max;
    } else {
      if (axis?.min !== undefined) min = axis.min;
      if (axis?.max !== undefined) max = axis.max;
    }
    if (min === max) max = min + 1;
    return { min, max, axis };
  };
  const primary = domainFor(chart.series[0]);
  const xDomainFor = (series: ChartSeries) => {
    const axis = xAxisFor(series);
    const values = indexed
      .filter(({ series: candidate }) => xAxisFor(candidate)?.id === axis?.id)
      .flatMap(({ series: candidate }) => candidate.xValues || [])
      .filter(Number.isFinite);
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (axis?.resolvedScale) {
      min = axis.resolvedScale.min;
      max = axis.resolvedScale.max;
    } else {
      if (axis?.min !== undefined) min = axis.min;
      if (axis?.max !== undefined) max = axis.max;
    }
    if (min === max) max = min + 1;
    return { min, max, axis };
  };
  const yFor = (series: ChartSeries, value: number) => {
    const { min, max } = domainFor(series);
    return plot.top + ((max - value) / (max - min)) * plot.height;
  };
  const xFor = (series: ChartSeries, value: number) => {
    const { min, max } = domainFor(series);
    return plot.left + ((value - min) / (max - min)) * plot.width;
  };
  const count = Math.max(
    1,
    ...chart.series.map((series) => series.values.length)
  );
  const columns = indexed.filter(({ series }) => series.kind === 'column');
  const bars = indexed.filter(({ series }) => series.kind === 'bar');
  const lines = indexed.filter(({ series }) =>
    ['line', 'area', 'scatter'].includes(series.kind)
  );
  const pureBar = bars.length > 0 && !columns.length && !lines.length;
  const pureScatter =
    lines.length > 0 &&
    lines.every(({ series }) => series.kind === 'scatter') &&
    !columns.length &&
    !bars.length;
  const formatValue = (value: number, format?: string) =>
    formatChartNum(value, format);
  const labelValue = (series: ChartSeries, value: number, category: string) => {
    const labels = series.dataLabels;
    if (!labels) return '';
    const parts = [
      labels.showSeries ? series.name : '',
      labels.showCategory ? category : '',
      labels.showValue ? formatValue(value, labels.numberFormat) : ''
    ].filter(Boolean);
    return parts.join(' ');
  };
  const niceStep = (range: number, target = 5) => {
    const raw = Math.abs(range) / Math.max(1, target);
    if (!Number.isFinite(raw) || raw <= 0) return 1;
    const power = 10 ** Math.floor(Math.log10(raw));
    const fraction = raw / power;
    const multiplier =
      fraction >= Math.sqrt(50)
        ? 10
        : fraction >= Math.sqrt(10)
        ? 5
        : fraction >= Math.sqrt(2)
        ? 2
        : 1;
    return multiplier * power;
  };
  const tickValues = (
    domain: { min: number; max: number },
    axis?: ChartData['axes'][number]
  ) => {
    if (axis?.resolvedScale?.tickValues?.length)
      return axis.resolvedScale.tickValues;
    const step =
      axis?.majorUnit ||
      axis?.resolvedScale?.majorUnit ||
      niceStep(domain.max - domain.min, axis?.role === 'secondary' ? 10 : 5);
    const first = Math.ceil(domain.min / step - 1e-9) * step;
    const values: number[] = [];
    for (
      let value = first;
      value <= domain.max + step * 1e-8 && values.length < 24;
      value += step
    )
      values.push(+value.toFixed(12));
    if (!values.length || Math.abs(values[0] - domain.min) > step * 1e-8)
      values.unshift(domain.min);
    if (Math.abs(values[values.length - 1] - domain.max) > step * 1e-8)
      values.push(domain.max);
    return values;
  };

  // Axes and major grid lines, using the primary value axis's explicit scale and styling.
  const primaryAxis = primary.axis;
  const primaryTicks = tickValues(primary, primaryAxis);
  const primaryAxisGroup = featheryDoc().createElementNS(SVGNS, 'g');
  primaryAxisGroup.dataset.chartAxisGroup = 'primary';
  if (primaryAxis)
    primaryAxisGroup.dataset.chartAxisId = String(primaryAxis.id);
  if (primaryAxis) {
    primaryAxisGroup.setAttribute(
      'aria-label',
      `${primaryAxis.title || 'Primary value axis'}: ${
        primaryAxis.seriesNames?.join(', ') || chart.series[0].name
      }; ${formatValue(primary.min, primaryAxis.numberFormat)} to ${formatValue(
        primary.max,
        primaryAxis.numberFormat
      )} by ${formatValue(
        primaryAxis.resolvedScale?.majorUnit ||
          primaryAxis.majorUnit ||
          niceStep(primary.max - primary.min),
        primaryAxis.numberFormat
      )}`
    );
    const tooltip = featheryDoc().createElementNS(SVGNS, 'title');
    tooltip.textContent = primaryAxisGroup.getAttribute('aria-label');
    primaryAxisGroup.appendChild(tooltip);
  }
  g.appendChild(primaryAxisGroup);
  const showPrimaryLabels =
    !primaryAxis?.deleted && primaryAxis?.tickLabelPosition !== 'none';
  const showPrimaryGrid = primaryAxis?.hasMajorGridlines !== false;
  for (const value of primaryTicks) {
    const ratio = (value - primary.min) / (primary.max - primary.min);
    const line = featheryDoc().createElementNS(SVGNS, 'line');
    if (pureBar) {
      const x = plot.left + plot.width * ratio;
      line.setAttribute('x1', String(x));
      line.setAttribute('x2', String(x));
      line.setAttribute('y1', String(plot.top));
      line.setAttribute('y2', String(plot.top + plot.height));
      if (showPrimaryLabels) {
        const label = chartText(
          primaryAxisGroup,
          formatValue(value, primaryAxis?.numberFormat),
          x,
          plot.top + plot.height + fontSize,
          fontSize * 0.72,
          'middle',
          undefined,
          primaryAxis?.style
        );
        label.dataset.chartAxisLabel = 'primary';
        label.dataset.chartAxisValue = String(value);
        if (primaryAxis) label.dataset.chartAxisId = String(primaryAxis.id);
      }
    } else {
      const y = plot.top + plot.height - plot.height * ratio;
      line.setAttribute('x1', String(plot.left));
      line.setAttribute('x2', String(plot.left + plot.width));
      line.setAttribute('y1', String(y));
      line.setAttribute('y2', String(y));
      if (showPrimaryLabels) {
        const label = chartText(
          primaryAxisGroup,
          formatValue(value, primaryAxis?.numberFormat),
          plot.left - fontSize * 0.35,
          y,
          fontSize * 0.72,
          'end',
          undefined,
          primaryAxis?.style
        );
        label.dataset.chartAxisLabel = 'primary';
        label.dataset.chartAxisValue = String(value);
        if (primaryAxis) label.dataset.chartAxisId = String(primaryAxis.id);
      }
    }
    if (showPrimaryGrid) {
      const gridWidth = primaryAxis?.gridlineWidthEMU || 9000;
      line.setAttribute(
        'stroke',
        resolveChartColor(primaryAxis?.gridlineColor, pkg) || '#d9e2f5'
      );
      line.setAttribute('stroke-width', String(gridWidth));
      const gridDash = chartDashArray(primaryAxis?.gridlineDash, gridWidth);
      if (gridDash) line.setAttribute('stroke-dasharray', gridDash);
      if (primaryAxis?.gridlineOpacityPct !== undefined)
        line.setAttribute(
          'stroke-opacity',
          String(primaryAxis.gridlineOpacityPct / 100)
        );
      line.dataset.chartGridline = '';
      line.dataset.chartAxisValue = String(value);
      primaryAxisGroup.appendChild(line);
    }
  }

  if (pureScatter) {
    const xDomain = xDomainFor(lines[0].series);
    for (const value of tickValues(xDomain, xDomain.axis)) {
      const ratio = (value - xDomain.min) / (xDomain.max - xDomain.min);
      const x = plot.left + plot.width * ratio;
      const grid = featheryDoc().createElementNS(SVGNS, 'line');
      grid.setAttribute('x1', String(x));
      grid.setAttribute('x2', String(x));
      grid.setAttribute('y1', String(plot.top));
      grid.setAttribute('y2', String(plot.top + plot.height));
      grid.setAttribute(
        'stroke',
        resolveChartColor(xDomain.axis?.gridlineColor, pkg) || '#d9e2f5'
      );
      grid.setAttribute(
        'stroke-width',
        String(xDomain.axis?.gridlineWidthEMU || 9000)
      );
      if (xDomain.axis?.gridlineColor) g.appendChild(grid);
      const label = chartText(
        g,
        formatValue(value, xDomain.axis?.numberFormat),
        x,
        plot.top + plot.height + fontSize,
        fontSize * 0.72,
        'middle',
        undefined,
        xDomain.axis?.style
      );
      label.dataset.chartAxisLabel = 'scatterX';
    }
  }

  if (columns.length) {
    const groupWidth = plot.width / count;
    const columnPlot = chart.plots.find((item) => item.kind === 'column');
    const stacked =
      columnPlot?.grouping === 'stacked' ||
      columnPlot?.grouping === 'percentStacked';
    const ratio = 100 / (100 + (columnPlot?.gapWidth ?? 150));
    const barWidth = (groupWidth * ratio) / (stacked ? 1 : columns.length);
    const positive = Array(count).fill(0);
    const negative = Array(count).fill(0);
    columns.forEach(({ series, index: seriesIndex }, columnIndex) =>
      series.values.forEach((value, index) => {
        const base = stacked
          ? value >= 0
            ? positive[index]
            : negative[index]
          : 0;
        const end = base + value;
        if (stacked) {
          if (value >= 0) positive[index] = end;
          else negative[index] = end;
        }
        const x =
          plot.left +
          index * groupWidth +
          (groupWidth - barWidth * (stacked ? 1 : columns.length)) / 2 +
          (stacked ? 0 : columnIndex * barWidth);
        const y = Math.min(yFor(series, base), yFor(series, end));
        const height = Math.max(
          1,
          Math.abs(yFor(series, base) - yFor(series, end))
        );
        const rect = featheryDoc().createElementNS(SVGNS, 'rect');
        rect.setAttribute('x', String(x));
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', String(Math.max(1, barWidth - 6000)));
        rect.setAttribute('height', String(height));
        rect.setAttribute(
          'fill',
          resolveChartColor(series.pointColors?.[index], pkg) ||
            colors[seriesIndex]
        );
        const opacity =
          series.pointOpacityPct?.[index] ?? series.fillOpacityPct;
        if (opacity !== undefined)
          rect.setAttribute('fill-opacity', String(opacity / 100));
        rect.dataset.chartMark = 'bar';
        g.appendChild(rect);
        const label = labelValue(series, value, categories[index] || '');
        if (label) {
          const pos = series.dataLabels?.position;
          const inside =
            stacked || pos === 'ctr' || pos === 'inEnd' || pos === 'inBase';
          const labelY = inside
            ? y + height / 2
            : value >= 0
            ? y - fontSize * 0.45
            : y + height + fontSize * 0.55;
          chartText(
            g,
            label,
            x + barWidth / 2,
            labelY,
            fontSize * 0.68,
            'middle',
            '600',
            series.dataLabels?.style
          );
        }
      })
    );
  }
  if (bars.length) {
    const groupHeight = plot.height / count;
    const barPlot = chart.plots.find((item) => item.kind === 'bar');
    const ratio = 100 / (100 + (barPlot?.gapWidth ?? 150));
    const barHeight = (groupHeight * ratio) / bars.length;
    bars.forEach(({ series, index: seriesIndex }, naturalBarIndex) =>
      series.values.forEach((value, index) => {
        const barIndex = bars.length - 1 - naturalBarIndex;
        const visualIndex = count - 1 - index;
        const y =
          plot.top +
          visualIndex * groupHeight +
          (groupHeight - barHeight * bars.length) / 2 +
          barIndex * barHeight;
        const x0 = xFor(series, 0);
        const xv = xFor(series, value);
        const rect = featheryDoc().createElementNS(SVGNS, 'rect');
        rect.setAttribute('x', String(Math.min(x0, xv)));
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', String(Math.max(1, Math.abs(xv - x0))));
        rect.setAttribute('height', String(Math.max(1, barHeight - 6000)));
        rect.setAttribute(
          'fill',
          resolveChartColor(series.pointColors?.[index], pkg) ||
            colors[seriesIndex]
        );
        const opacity =
          series.pointOpacityPct?.[index] ?? series.fillOpacityPct;
        if (opacity !== undefined)
          rect.setAttribute('fill-opacity', String(opacity / 100));
        rect.dataset.chartMark = 'bar';
        g.appendChild(rect);
        const label = labelValue(series, value, categories[index] || '');
        if (label)
          chartText(
            g,
            label,
            Math.max(x0, xv) + fontSize * 0.18,
            y + barHeight / 2,
            fontSize * 0.68,
            'start',
            undefined,
            series.dataLabels?.style
          );
      })
    );
  }
  lines.forEach(({ series, index: seriesIndex }) => {
    const points = series.values.map((value, index) => {
      const xValues = series.kind === 'scatter' ? series.xValues : undefined;
      const xDomain =
        series.kind === 'scatter' ? xDomainFor(series) : undefined;
      const x =
        xValues?.length && xDomain
          ? plot.left +
            ((xValues[index] - xDomain.min) / (xDomain.max - xDomain.min)) *
              plot.width
          : plot.left + ((index + 0.5) / count) * plot.width;
      return { x, y: yFor(series, value) };
    });
    if (!points.length) return;
    const lineD = `M ${points
      .map((point) => `${point.x} ${point.y}`)
      .join(' L ')}`;
    const seriesPlot = plotFor(seriesIndex);
    const scatterStyle = seriesPlot?.scatterStyle;
    const connectScatter =
      series.lineVisible !== false &&
      (series.kind !== 'scatter' ||
        !scatterStyle ||
        ['line', 'lineMarker', 'smooth', 'smoothMarker'].includes(
          scatterStyle
        ));
    if (series.kind === 'area') {
      const base = yFor(series, 0);
      chartPath(
        g,
        `${lineD} L ${points[points.length - 1].x} ${base} L ${
          points[0].x
        } ${base} Z`,
        colors[seriesIndex],
        'line',
        colors[seriesIndex]
      ).setAttribute('fill-opacity', '.28');
    } else if (connectScatter) {
      const path = chartPath(
        g,
        lineD,
        resolveChartColor(series.lineColor, pkg) || colors[seriesIndex],
        'line'
      );
      if (series.lineWidthEMU)
        path.setAttribute('stroke-width', String(series.lineWidthEMU));
      const dash = chartDashArray(
        series.lineDash,
        series.lineWidthEMU || 18000
      );
      if (dash) path.setAttribute('stroke-dasharray', dash);
      if (series.lineOpacityPct !== undefined)
        path.setAttribute(
          'stroke-opacity',
          String(series.lineOpacityPct / 100)
        );
    }
    const markerFromStyle =
      series.kind === 'scatter' &&
      !!scatterStyle &&
      ['marker', 'lineMarker', 'smoothMarker'].includes(scatterStyle);
    const showMarkers =
      markerFromStyle ||
      (series.marker
        ? series.marker.symbol !== 'none'
        : series.kind === 'line' && seriesPlot?.showMarker !== false);
    if (showMarkers)
      points.forEach((point) => {
        const circle = featheryDoc().createElementNS(SVGNS, 'circle');
        circle.setAttribute('cx', String(point.x));
        circle.setAttribute('cy', String(point.y));
        circle.setAttribute(
          'r',
          String(
            series.marker?.size ? series.marker.size * 6350 : fontSize * 0.16
          )
        );
        circle.setAttribute(
          'fill',
          series.marker?.color || colors[seriesIndex]
        );
        circle.dataset.chartMark = 'point';
        g.appendChild(circle);
      });
  });
  if (pureBar) {
    const groupHeight = plot.height / count;
    const categoryAxis = chart.axes.find((axis) => axis.type === 'category');
    const tickPos = categoryAxis?.tickLabelPosition || 'nextTo';
    if (!categoryAxis?.deleted && tickPos !== 'none') {
      const axisCrossX = Math.max(
        plot.left,
        Math.min(plot.left + plot.width, xFor(bars[0].series, 0))
      );
      const labelX =
        tickPos === 'high'
          ? plot.left + plot.width + fontSize * 0.35
          : tickPos === 'low'
          ? plot.left - fontSize * 0.35
          : axisCrossX - fontSize * 0.35;
      const anchor = tickPos === 'high' ? 'start' : 'end';
      categories
        .slice(0, count)
        .forEach((category, index) =>
          chartText(
            g,
            category,
            labelX,
            plot.top + (count - index - 0.5) * groupHeight,
            fontSize * 0.72,
            anchor,
            undefined,
            categoryAxis?.style
          )
        );
    }
  } else if (!pureScatter) {
    const categoryAxis = chart.axes.find((axis) => axis.type === 'category');
    const slotWidth = (plot.width / count) * 0.92;
    if (!categoryAxis?.deleted && categoryAxis?.tickLabelPosition !== 'none') {
      categories
        .slice(0, count)
        .forEach((category, index) =>
          chartText(
            g,
            category,
            plot.left + ((index + 0.5) / count) * plot.width,
            plot.top + plot.height + fontSize,
            fontSize * 0.72,
            'middle',
            undefined,
            categoryAxis?.style,
            slotWidth
          )
        );
    }
  }

  // Secondary value axes (used by slide 10's line series).
  const secondaryAxes = chart.axes.filter(
    (axis) =>
      axis.type === 'value' &&
      !axis.deleted &&
      axis.id !== primaryAxis?.id &&
      axis.position === 'r'
  );
  for (const axis of secondaryAxes) {
    const series = chart.series.find(
      (candidate) => axisFor(candidate)?.id === axis.id
    );
    if (!series) continue;
    const domain = domainFor(series);
    const axisGroup = featheryDoc().createElementNS(SVGNS, 'g');
    axisGroup.dataset.chartAxisGroup = 'secondary';
    axisGroup.dataset.chartAxisId = String(axis.id);
    axisGroup.setAttribute(
      'aria-label',
      `${axis.title || 'Secondary Y axis'}: ${
        axis.seriesNames?.join(', ') || series.name
      }; ${formatValue(domain.min, axis.numberFormat)} to ${formatValue(
        domain.max,
        axis.numberFormat
      )} by ${formatValue(
        axis.resolvedScale?.majorUnit ||
          axis.majorUnit ||
          niceStep(domain.max - domain.min, 10),
        axis.numberFormat
      )}`
    );
    const tooltip = featheryDoc().createElementNS(SVGNS, 'title');
    tooltip.textContent = axisGroup.getAttribute('aria-label');
    axisGroup.appendChild(tooltip);
    g.appendChild(axisGroup);
    for (const value of tickValues(domain, axis)) {
      const ratio = (value - domain.min) / (domain.max - domain.min);
      const y = plot.top + plot.height - plot.height * ratio;
      const tickGroup = featheryDoc().createElementNS(SVGNS, 'g');
      tickGroup.setAttribute(
        'transform',
        `translate(${plot.left + plot.width} ${y})`
      );
      tickGroup.dataset.chartAxisValue = String(value);
      axisGroup.appendChild(tickGroup);
      if (axis.majorTickMark && axis.majorTickMark !== 'none') {
        const tick = featheryDoc().createElementNS(SVGNS, 'line');
        tick.setAttribute('x1', '0');
        tick.setAttribute('x2', String(fontSize * 0.14));
        tick.setAttribute('y1', '0');
        tick.setAttribute('y2', '0');
        tick.setAttribute(
          'stroke',
          resolveChartColor(axis.lineColor, pkg) || '#888888'
        );
        tick.setAttribute('stroke-width', String(axis.lineWidthEMU || 12700));
        tick.dataset.chartAxisTick = 'secondary';
        tick.dataset.chartAxisValue = String(value);
        tickGroup.appendChild(tick);
      }
      const label = chartText(
        tickGroup,
        formatValue(value, axis.numberFormat),
        fontSize * 0.35,
        0,
        fontSize * 0.72,
        'start',
        undefined,
        axis.style
      );
      label.dataset.chartAxisLabel = 'secondary';
      label.dataset.chartAxisId = String(axis.id);
      label.dataset.chartAxisValue = String(value);
    }
    const axisLine = featheryDoc().createElementNS(SVGNS, 'line');
    axisLine.setAttribute('x1', String(plot.left + plot.width));
    axisLine.setAttribute('x2', String(plot.left + plot.width));
    axisLine.setAttribute('y1', String(plot.top));
    axisLine.setAttribute('y2', String(plot.top + plot.height));
    const axisWidth = axis.lineWidthEMU || 12700;
    axisLine.setAttribute(
      'stroke',
      resolveChartColor(axis.lineColor, pkg) || '#888888'
    );
    axisLine.setAttribute('stroke-width', String(axisWidth));
    const axisDash = chartDashArray(axis.lineDash, axisWidth);
    if (axisDash) axisLine.setAttribute('stroke-dasharray', axisDash);
    if (axis.lineOpacityPct !== undefined)
      axisLine.setAttribute(
        'stroke-opacity',
        String(axis.lineOpacityPct / 100)
      );
    axisLine.dataset.chartAxis = 'secondary';
    axisLine.dataset.chartAxisId = String(axis.id);
    axisGroup.appendChild(axisLine);
  }
  const categoryAxis = chart.axes.find(
    (axis) => axis.type === 'category' && !axis.deleted
  );
  const horizontalAxis = featheryDoc().createElementNS(SVGNS, 'line');
  horizontalAxis.setAttribute('x1', String(plot.left));
  horizontalAxis.setAttribute('x2', String(plot.left + plot.width));
  horizontalAxis.setAttribute('y1', String(plot.top + plot.height));
  horizontalAxis.setAttribute('y2', String(plot.top + plot.height));
  const horizontalStyle = pureScatter
    ? xAxisFor(lines[0].series)
    : pureBar
    ? primaryAxis
    : categoryAxis;
  horizontalAxis.setAttribute(
    'stroke',
    resolveChartColor(horizontalStyle?.lineColor, pkg) || '#888888'
  );
  horizontalAxis.setAttribute(
    'stroke-width',
    String(horizontalStyle?.lineWidthEMU || 12700)
  );
  horizontalAxis.dataset.chartAxis = 'horizontal';
  g.appendChild(horizontalAxis);
  const verticalAxis = featheryDoc().createElementNS(SVGNS, 'line');
  verticalAxis.setAttribute('x1', String(plot.left));
  verticalAxis.setAttribute('x2', String(plot.left));
  verticalAxis.setAttribute('y1', String(plot.top));
  verticalAxis.setAttribute('y2', String(plot.top + plot.height));
  const verticalStyle = pureBar ? categoryAxis : primaryAxis;
  verticalAxis.setAttribute(
    'stroke',
    resolveChartColor(verticalStyle?.lineColor, pkg) || '#888888'
  );
  verticalAxis.setAttribute(
    'stroke-width',
    String(verticalStyle?.lineWidthEMU || 12700)
  );
  verticalAxis.dataset.chartAxis = 'vertical';
  g.appendChild(verticalAxis);

  if (chart.axisTitles.horizontal) {
    const axis = chart.axes.find(
      (candidate) => candidate.title === chart.axisTitles.horizontal
    );
    const text = chartText(
      g,
      chart.axisTitles.horizontal,
      plot.left + plot.width / 2,
      plot.top + plot.height + fontSize * 2.05,
      fontSize * 0.82,
      'middle',
      undefined,
      axis?.titleStyle
    );
    text.dataset.chartAxisTitle = 'horizontal';
  }
  if (chart.axisTitles.vertical) {
    const x =
      legendPosition === 'l' ? legendWidth + fontSize * 0.65 : fontSize * 0.65;
    const y = plot.top + plot.height / 2;
    const axis = chart.axes.find(
      (candidate) => candidate.title === chart.axisTitles.vertical
    );
    const text = chartText(
      g,
      chart.axisTitles.vertical,
      x,
      y,
      fontSize * 0.82,
      'middle',
      undefined,
      axis?.titleStyle
    );
    text.setAttribute(
      'transform',
      `translate(${x} ${y}) rotate(-90) scale(${EMU_PER_PX})`
    );
    text.dataset.chartAxisTitle = 'vertical';
  }
  if (chart.axisTitles.secondaryVertical) {
    const x = plot.left + plot.width + fontSize * 2.05;
    const y = plot.top + plot.height / 2;
    const axis = chart.axes.find(
      (candidate) => candidate.title === chart.axisTitles.secondaryVertical
    );
    const text = chartText(
      g,
      chart.axisTitles.secondaryVertical,
      x,
      y,
      fontSize * 0.82,
      'middle',
      undefined,
      axis?.titleStyle
    );
    text.setAttribute(
      'transform',
      `translate(${x} ${y}) rotate(90) scale(${EMU_PER_PX})`
    );
    text.dataset.chartAxisTitle = 'secondaryVertical';
    if (axis) text.dataset.chartAxisId = String(axis.id);
  }
  renderLegend(
    chart.series.map((series, index) => ({
      label: series.name,
      color: colors[index]
    }))
  );
}

function chartGroup(
  shape: Shape,
  pkg: OPCPackage,
  w: number,
  h: number
): SVGGElement {
  const g = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
  g.dataset.chart = '';
  const chart = shape.chartPart ? readChartData(pkg, shape.chartPart) : null;
  const background = featheryDoc().createElementNS(SVGNS, 'rect');
  background.setAttribute('width', String(w));
  background.setAttribute('height', String(h));
  const chartFill = chart?.chartAreaStyle;
  background.setAttribute(
    'fill',
    chartFill?.noFill
      ? 'none'
      : resolveChartColor(chartFill?.fillColor, pkg) || 'none'
  );
  if (chartFill?.fillOpacityPct !== undefined)
    background.setAttribute(
      'fill-opacity',
      String(chartFill.fillOpacityPct / 100)
    );
  if (chartFill?.lineColor) {
    background.setAttribute(
      'stroke',
      resolveChartColor(chartFill.lineColor, pkg) || 'none'
    );
    background.setAttribute(
      'stroke-width',
      String(chartFill.lineWidthEMU || 9525)
    );
  }
  g.appendChild(background);
  if (!chart || chart.kind === 'unsupported') {
    const border = featheryDoc().createElementNS(SVGNS, 'rect');
    border.setAttribute('width', String(w));
    border.setAttribute('height', String(h));
    border.setAttribute('fill', 'none');
    border.setAttribute('stroke', '#8c96aa');
    border.setAttribute('stroke-width', '12700');
    g.appendChild(border);
    chartText(
      g,
      chart?.title || 'Unsupported chart',
      w / 2,
      h / 2,
      Math.min(w, h) / 12,
      'middle'
    );
    return g;
  }
  g.dataset.chartType = chart.kind;
  renderChartMarks(g, chart, w, h, pkg);
  return g;
}

// ---- shape -> <g> ----
const packageImageUrls = new WeakMap<OPCPackage, Map<string, string>>();

function packageImageUrl(
  pkg: OPCPackage,
  target: string,
  bytes: Uint8Array
): string | undefined {
  if (typeof URL === 'undefined' || !URL.createObjectURL) return undefined;
  let urls = packageImageUrls.get(pkg);
  if (!urls) {
    urls = new Map();
    packageImageUrls.set(pkg, urls);
  }
  const existing = urls.get(target);
  if (existing) return existing;
  const source = trackObjectUrl(
    pkg,
    URL.createObjectURL(
      new Blob([bytes as BlobPart], { type: mimeFor(target) })
    )
  );
  urls.set(target, source);
  return source;
}

function embeddedImageUrl(
  pkg: OPCPackage,
  ownerPart: string,
  node: ONode
): string | undefined {
  const rid = pictureRelationship(node);
  const target = rid ? pkg.relTarget(ownerPart, rid) : undefined;
  const bytes = target && pkg.binary(target);
  if (!bytes || !target) return undefined;
  return packageImageUrl(pkg, target, bytes);
}

function parseOoxmlFraction(node: ONode | undefined, name: string): number {
  const raw = node && getAttr(node, name);
  if (!raw) return 0;
  const num = raw.endsWith('%')
    ? Number(raw.slice(0, -1)) / 100
    : Number(raw) / 100000;
  return Number.isFinite(num) ? num : 0;
}

/**
 * Map a DrawingML blipFill's a:srcRect (source crop/out-crop) and
 * a:stretch/a:fillRect (destination sub-box) onto SVG <image> coordinates
 * inside [0, cx] x [0, cy] per ECMA-376 §20.1.8.55 & §20.1.8.30.
 * Negative values are valid out-cropping / expansion and must not be clamped to 0.
 */
function computeBlipImageRect(
  blipFill: ONode | undefined,
  cx: number,
  cy: number
): { x: number; y: number; width: number; height: number } | null {
  const crop = blipFill && child(blipFill, 'a:srcRect');
  const left = parseOoxmlFraction(crop, 'l');
  const top = parseOoxmlFraction(crop, 't');
  const right = parseOoxmlFraction(crop, 'r');
  const bottom = parseOoxmlFraction(crop, 'b');
  const visibleW = 1 - left - right;
  const visibleH = 1 - top - bottom;
  if (visibleW <= 0.0001 || visibleH <= 0.0001) return null;

  const stretch = blipFill && child(blipFill, 'a:stretch');
  const fillRect = stretch && child(stretch, 'a:fillRect');
  const fl = parseOoxmlFraction(fillRect, 'l');
  const ft = parseOoxmlFraction(fillRect, 't');
  const fr = parseOoxmlFraction(fillRect, 'r');
  const fb = parseOoxmlFraction(fillRect, 'b');
  const destW = cx * (1 - fl - fr);
  const destH = cy * (1 - ft - fb);
  if (destW <= 0 || destH <= 0) return null;

  const width = destW / visibleW;
  const height = destH / visibleH;
  const x = cx * fl - width * left;
  const y = cy * ft - height * top;
  return { x, y, width, height };
}

function shapeGroup(
  shape: Shape,
  pkg: OPCPackage,
  defs: SVGDefsElement,
  idx: number | string,
  groupScale = 1,
  groupFillSpPr?: ONode,
  groupFillOwnerPart?: string,
  groupScaleX = 1,
  groupScaleY = 1
): SVGGElement | null {
  if (!shape.xfrm) return null;
  const { x, y, cx, cy, rot, flipH, flipV } = shape.xfrm;
  const g = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
  const transforms = [`translate(${x} ${y})`];
  if (rot) transforms.push(`rotate(${rot} ${cx / 2} ${cy / 2})`);
  if (flipH || flipV)
    transforms.push(
      `translate(${flipH ? cx : 0} ${flipV ? cy : 0}) scale(${flipH ? -1 : 1} ${
        flipV ? -1 : 1
      })`
    );
  g.setAttribute('transform', transforms.join(' '));
  g.dataset.shapeId = shape.id;

  if (shape.type === 'pic' && shape.imageSrc) {
    const clip = featheryDoc().createElementNS(SVGNS, 'clipPath');
    const clipId = `${defsIdPrefix(defs)}picture-clip-${shape.id}-${idx}`;
    clip.setAttribute('id', clipId);
    clip.appendChild(
      normalizeEllipseGeometry(
        geometryEl(shape, cx, cy, '#ffffff', undefined, 0)
      )
    );
    // Keep the referenced definition mounted while changing crop geometry. A
    // remove/append cycle can briefly invalidate url(#clipId) in the browser.
    upsertDefinition(defs, clip);
    const picture = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
    picture.setAttribute('clip-path', `url(#${clipId})`);
    const blipFill = child(shape.node, 'p:blipFill');
    const rect = computeBlipImageRect(blipFill, cx, cy);
    if (rect) {
      const img = featheryDoc().createElementNS(SVGNS, 'image');
      img.setAttribute('x', String(rect.x));
      img.setAttribute('y', String(rect.y));
      img.setAttribute('width', String(rect.width));
      img.setAttribute('height', String(rect.height));
      img.setAttribute('href', shape.imageSrc);
      img.setAttribute('preserveAspectRatio', 'none');
      const alpha = blipFill && descendant(blipFill, 'a:alphaModFix');
      if (alpha)
        img.setAttribute(
          'opacity',
          String(Number(getAttr(alpha, 'amt')) / 100000)
        );
      picture.appendChild(img);
    }
    g.appendChild(picture);
  } else if (
    shape.type === 'text' ||
    shape.type === 'shape' ||
    shape.type === 'connector'
  ) {
    const resolvedFill = shapeFillWithPart(
      shape,
      groupFillSpPr,
      groupFillOwnerPart
    );
    const fillProps = resolvedFill?.spPr;
    const shapeBlipFill = fillProps && child(fillProps, 'a:blipFill');
    const blipSrc =
      shapeBlipFill && resolvedFill
        ? embeddedImageUrl(pkg, resolvedFill.part, shapeBlipFill)
        : undefined;
    const fill = blipSrc
      ? 'none'
      : shapeFill(shape, pkg, defs, `${shape.id}-${idx}`, groupFillSpPr);
    const st = shapeStroke(shape, pkg);
    // DrawingML group coordinates scale geometry, while line widths remain
    // slide-space lengths. Cancel that scale for nested strokes.
    st.width /= groupScale;
    if (blipSrc && shapeBlipFill) {
      const rect = computeBlipImageRect(shapeBlipFill, cx, cy);
      if (rect) {
        const clip = featheryDoc().createElementNS(SVGNS, 'clipPath');
        const clipId = `${defsIdPrefix(defs)}shape-blip-clip-${
          shape.id
        }-${idx}`;
        clip.setAttribute('id', clipId);
        clip.appendChild(
          normalizeEllipseGeometry(
            geometryEl(shape, cx, cy, '#ffffff', undefined, 0)
          )
        );
        upsertDefinition(defs, clip);
        const clipped = featheryDoc().createElementNS(
          SVGNS,
          'g'
        ) as SVGGElement;
        clipped.setAttribute('clip-path', `url(#${clipId})`);
        const img = featheryDoc().createElementNS(SVGNS, 'image');
        img.setAttribute('x', String(rect.x));
        img.setAttribute('y', String(rect.y));
        img.setAttribute('width', String(rect.width));
        img.setAttribute('height', String(rect.height));
        img.setAttribute('href', blipSrc);
        img.setAttribute('preserveAspectRatio', 'none');
        const alpha = descendant(shapeBlipFill, 'a:alphaModFix');
        if (alpha)
          img.setAttribute(
            'opacity',
            String(Number(getAttr(alpha, 'amt')) / 100000)
          );
        clipped.appendChild(img);
        applyOuterShadow(clipped, shape, pkg, defs, `${shape.id}-${idx}`);
        g.appendChild(clipped);
      }
    }
    if (fill !== 'none' || st.color) {
      const geometry = geometryEl(shape, cx, cy, fill, st.color, st.width);
      const opacity = shapeFillOpacity(shape, groupFillSpPr);
      if (opacity !== undefined)
        geometry.setAttribute('fill-opacity', String(opacity));
      applyLineStyle(geometry, st, defs, `${shape.id}-${idx}`);
      const paintedGeometry = normalizeEllipseGeometry(geometry);
      if (!blipSrc)
        applyOuterShadow(
          paintedGeometry,
          shape,
          pkg,
          defs,
          `${shape.id}-${idx}`
        );
      g.appendChild(paintedGeometry);
    }
    const fo = textForeign(shape, cx, cy);
    if (fo) {
      // PowerPoint keeps a flipped shape's text upright: re-applying the flip
      // to the text cancels the group's reflection.
      if (flipH || flipV) {
        const flip = `translate(${flipH ? cx : 0} ${flipV ? cy : 0}) scale(${
          flipH ? -1 : 1
        } ${flipV ? -1 : 1})`;
        fo.setAttribute(
          'transform',
          `${flip} ${fo.getAttribute('transform') || ''}`.trim()
        );
      }
      g.appendChild(fo);
    }
  } else if (shape.type === 'group') {
    const groupXfrm = shape.spPr && child(shape.spPr, 'a:xfrm');
    const chOff = groupXfrm && child(groupXfrm, 'a:chOff');
    const chExt = groupXfrm && child(groupXfrm, 'a:chExt');
    const childX = Number(chOff && getAttr(chOff, 'x')) || 0;
    const childY = Number(chOff && getAttr(chOff, 'y')) || 0;
    const childW = Number(chExt && getAttr(chExt, 'cx')) || cx;
    const childH = Number(chExt && getAttr(chExt, 'cy')) || cy;
    const sx = childW ? cx / childW : 1;
    const sy = childH ? cy / childH : 1;
    const childScaleX = chExt ? sx : groupScaleX;
    const childScaleY = chExt ? sy : groupScaleY;
    // Propagate group fill (<p:grpSpPr> solid/grad/blip fill) to children that
    // specify <a:grpFill/>. If this group itself specifies <a:grpFill/>, keep
    // inheriting from its parent group.
    const ownerPart = shape.ownerPart || curSlide?.path || '';
    const hasOwnGroupFill =
      shape.spPr &&
      Boolean(
        child(shape.spPr, 'a:solidFill') ||
          child(shape.spPr, 'a:gradFill') ||
          child(shape.spPr, 'a:blipFill')
      );
    const nextGroupFillSpPr = hasOwnGroupFill
      ? shape.spPr
      : shape.spPr && child(shape.spPr, 'a:grpFill')
      ? groupFillSpPr
      : undefined;
    const nextGroupFillOwnerPart = hasOwnGroupFill
      ? ownerPart
      : shape.spPr && child(shape.spPr, 'a:grpFill')
      ? groupFillOwnerPart
      : undefined;
    const content = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
    let childIndex = 0;
    for (const node of childrenOf(shape.node)) {
      const nested = readShapeNode(node, {
        imageSrc: (picture) => embeddedImageUrl(pkg, ownerPart, picture),
        relatedPart: (relationshipId) =>
          pkg.relTarget(ownerPart, relationshipId)
      });
      if (!nested || !nested.xfrm) continue;
      if (shape.ownerPart) nested.ownerPart = shape.ownerPart;
      // Map each child's bounding box from group child space into unscaled
      // slide EMU space (ECMA-376 §20.1.7.6) so text glyphs, roundRect corner
      // radii, strokes, and outer shadows never stretch under non-uniform
      // group scaling.
      const mappedChild: Shape = {
        ...nested,
        xfrm: {
          ...nested.xfrm,
          x: (nested.xfrm.x - childX) * sx,
          y: (nested.xfrm.y - childY) * sy,
          cx: nested.xfrm.cx * sx,
          cy: nested.xfrm.cy * sy
        }
      };
      const nestedGroup = shapeGroup(
        mappedChild,
        pkg,
        defs,
        `${idx}-${childIndex++}`,
        1,
        nextGroupFillSpPr,
        nextGroupFillOwnerPart,
        childScaleX,
        childScaleY
      );
      if (nestedGroup) content.appendChild(nestedGroup);
    }
    g.appendChild(content);
  } else if (shape.type === 'table') {
    g.appendChild(tableGroup(shape, pkg, undefined, groupScaleX, groupScaleY));
  } else if (shape.type === 'chart') {
    g.appendChild(chartGroup(shape, pkg, cx, cy));
  } else {
    // Group and other unsupported graphic frames remain visible/selectable.
    const r = featheryDoc().createElementNS(SVGNS, 'rect');
    r.setAttribute('width', String(cx));
    r.setAttribute('height', String(cy));
    r.setAttribute('fill', 'rgba(140,150,170,0.08)');
    r.setAttribute('stroke', '#8c96aa');
    r.setAttribute('stroke-width', '12700');
    r.setAttribute('stroke-dasharray', '60000 40000');
    g.appendChild(r);
  }
  return g;
}

// ---- slide background (slide -> layout -> master inheritance) ----
function mimeFor(path: string): string {
  const ext = (path.split('.').pop() || 'png').toLowerCase();
  return ext === 'jpg' || ext === 'jpeg'
    ? 'image/jpeg'
    : ext === 'gif'
    ? 'image/gif'
    : ext === 'svg'
    ? 'image/svg+xml'
    : 'image/png';
}

/** Find the first <p:bg> walking slide -> layout -> master, with its owning part. */
function backgroundNode(
  deck: Deck,
  slide: Slide
): { bg: ONode; part: string } | null {
  const pkg = deck.pkg;
  const chain = [slide.path];
  const layout = pkg.layoutFor(slide.path);
  if (layout) chain.push(layout);
  const master = layout && pkg.masterFor(layout);
  if (master) chain.push(master);
  for (const part of chain) {
    if (!pkg.hasPart(part)) continue;
    const cSld = child(xmlRoot(pkg.tree(part)), 'p:cSld');
    const bg = cSld && child(cSld, 'p:bg');
    if (bg) return { bg, part };
  }
  return null;
}

function renderBackground(
  deck: Deck,
  slide: Slide,
  defs: SVGDefsElement
): SVGElement | null {
  const found = backgroundNode(deck, slide);
  if (!found) return null;
  const { bg, part } = found;
  const pkg = deck.pkg;
  const { cx: w, cy: h } = deck.size;
  const rect = (paint: string) => {
    const r = featheryDoc().createElementNS(SVGNS, 'rect');
    r.setAttribute('x', '0');
    r.setAttribute('y', '0');
    r.setAttribute('width', String(w));
    r.setAttribute('height', String(h));
    r.setAttribute('fill', paint);
    return r;
  };

  const bgPr = child(bg, 'p:bgPr');
  const bgRef = child(bg, 'p:bgRef'); // theme fill-style reference + color
  if (bgPr) {
    if (child(bgPr, 'a:noFill')) return null;
    const blip = child(bgPr, 'a:blipFill');
    if (blip) {
      const b = descendant(blip, 'a:blip');
      const rid = b && getAttr(b, 'r:embed');
      const target = rid ? pkg.relTarget(part, rid) : undefined;
      const bytes = target && pkg.binary(target);
      if (bytes && target) {
        const source = packageImageUrl(pkg, target, bytes);
        if (!source) return null;
        const img = featheryDoc().createElementNS(SVGNS, 'image');
        img.setAttribute('x', '0');
        img.setAttribute('y', '0');
        img.setAttribute('width', String(w));
        img.setAttribute('height', String(h));
        img.setAttribute('href', source);
        img.setAttribute('preserveAspectRatio', 'xMidYMid slice');
        return img;
      }
    }
    const paint = fillPaint(
      bgPr,
      pkg,
      defs,
      undefined,
      'slide-background-gradient'
    );
    return paint === 'none' ? null : rect(paint);
  }
  if (bgRef) {
    // bgRef points at a theme fill style (solid or gradient) and supplies the phClr.
    const phClr = resolveColor(bgRef, pkg);
    const idx = Number(getAttr(bgRef, 'idx')) || 0;
    const fillEl = themeFillStyle(pkg, part, idx);
    const paint = paintFromFillElement(
      fillEl,
      pkg,
      defs,
      phClr,
      'slide-background-gradient'
    );
    if (paint !== 'none') return rect(paint);
    if (phClr) return rect(phClr); // fallback: flat placeholder color
  }
  return null;
}

/** The theme fill-style element referenced by a bgRef idx (fillStyleLst 1-999, bgFillStyleLst 1001+). */
function themeFillStyle(
  pkg: OPCPackage,
  ownerPart: string,
  idx: number
): ONode | undefined {
  if (!idx) return undefined;
  const themePart =
    pkg.relTargetByType(ownerPart, 'theme') || DEFAULT_THEME_PART;
  if (!pkg.hasPart(themePart)) return undefined;
  const fmt = descendant(xmlRoot(pkg.tree(themePart)), 'a:fmtScheme');
  if (!fmt) return undefined;
  if (idx >= 1001)
    return childrenOf(child(fmt, 'a:bgFillStyleLst') || {})[idx - 1001];
  return childrenOf(child(fmt, 'a:fillStyleLst') || {})[idx - 1];
}

// ---- inherited layout/master decoration ----
const chromeCache = new WeakMap<OPCPackage, Map<string, Shape[]>>();

function showsMaster(pkg: OPCPackage, part: string): boolean {
  if (!pkg.hasPart(part)) return true;
  return getAttr(xmlRoot(pkg.tree(part)), 'showMasterSp') !== '0';
}

/** Decorative master/layout shapes drawn beneath the slide's own; placeholders
 *  are skipped (content templates, not decoration). */
function inheritedChromeShapes(deck: Deck, slide: Slide): Shape[] {
  const pkg = deck.pkg;
  const layout = pkg.layoutFor(slide.path);
  if (!layout) return [];
  const master = pkg.masterFor(layout);
  // Master visibility is per slide (showMasterSp), so slides sharing a layout
  // must not share one entry.
  const slideShowsMaster = showsMaster(pkg, slide.path);
  const key = `${master || ''}|${layout}|${slideShowsMaster ? 'm' : '-'}`;
  const inner = pkgCache(chromeCache, pkg);
  const hit = inner.get(key);
  if (hit) return hit;

  const result: Shape[] = [];
  const collect = (part: string | undefined, tag: string) => {
    if (!part || !pkg.hasPart(part)) return;
    let n = 0;
    for (const s of readSlide(pkg, part).shapes) {
      if (!s.xfrm || descendant(s.node, 'p:ph')) continue;
      s.id = `chrome-${tag}-${n++}`; // never collide with a slide shape id
      s.ownerPart = part; // its r:ids belong to the master/layout, not the slide
      result.push(s);
    }
  };
  if (slideShowsMaster && showsMaster(pkg, layout)) collect(master, 'm');
  collect(layout, 'l');
  inner.set(key, result);
  return result;
}

/** Render a whole slide to an <svg> element sized to the slide's EMU box. */
export function renderSlideSvg(deck: Deck, slide: Slide): SVGSVGElement {
  setRenderContext(deck, slide);
  ensureDeckFontsLoaded(deck);
  try {
    const svg = featheryDoc().createElementNS(SVGNS, 'svg') as SVGSVGElement;
    svg.dataset.svgUid = `p${svgSeq++}-`;
    const size = deck.size;
    svg.setAttribute('viewBox', `0 0 ${size.cx} ${size.cy}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.style.background = '#ffffff';
    svg.style.display = 'block';
    // Host UI smoothing can thin the deck's text on macOS even with the right
    // embedded face and weight. Keep document text on the browser's native mode.
    svg.style.setProperty('-webkit-font-smoothing', 'auto');
    svg.style.setProperty('-moz-osx-font-smoothing', 'auto');
    const defs = featheryDoc().createElementNS(SVGNS, 'defs') as SVGDefsElement;
    svg.appendChild(defs);
    const bg = renderBackground(deck, slide, defs);
    if (bg) {
      bg.setAttribute('data-slide-background', '');
      svg.appendChild(bg);
    }
    const chrome = inheritedChromeShapes(deck, slide);
    if (chrome.length) {
      const chromeG = featheryDoc().createElementNS(SVGNS, 'g') as SVGGElement;
      chromeG.setAttribute('data-slide-chrome', '');
      chromeG.style.pointerEvents = 'none';
      chrome.forEach((shape, i) => {
        const g = shapeGroup(shape, deck.pkg, defs, `chrome-${i}`);
        if (g) chromeG.appendChild(g);
      });
      if (chromeG.childNodes.length) svg.appendChild(chromeG);
    }
    // PowerPoint drops a PH_NO_IDX duplicate when a real placeholder sits at
    // the same spot (Google exports emit these); keep unique sentinels.
    const phAt = slide.shapes.map((s) => {
      const ph = descendant(s.node, 'p:ph');
      return ph
        ? { idx: getAttr(ph, 'idx') || '', x: s.xfrm?.x, y: s.xfrm?.y }
        : null;
    });
    const skip = new Set<number>();
    phAt.forEach((p, i) => {
      if (p?.idx !== PH_NO_IDX || p.x === undefined) return;
      if (
        phAt.some(
          (o, j) =>
            j !== i && o && o.idx !== PH_NO_IDX && o.x === p.x && o.y === p.y
        )
      )
        skip.add(i);
    });
    slide.shapes.forEach((shape, i) => {
      if (skip.has(i)) return;
      const g = shapeGroup(shape, deck.pkg, defs, i);
      if (g) svg.appendChild(g);
    });
    return svg;
  } finally {
    clearRenderContext();
  }
}

function sameDomKind(current: Node, next: Node): boolean {
  if (current.nodeType !== next.nodeType) return false;
  if (!(current instanceof Element) || !(next instanceof Element)) return true;
  return (
    current.namespaceURI === next.namespaceURI &&
    current.localName === next.localName
  );
}

/** Morph a freshly rendered subtree into the mounted one. Keeping the outer
 * shape/foreignObject nodes mounted avoids a browser paint gap during history
 * navigation while still allowing runs, rows, and other descendants to change. */
function patchDomNode(current: Node, next: Node): Node {
  if (!sameDomKind(current, next)) {
    current.parentNode?.replaceChild(next, current);
    return next;
  }
  if (!(current instanceof Element) || !(next instanceof Element)) {
    if (current.nodeValue !== next.nodeValue)
      current.nodeValue = next.nodeValue;
    return current;
  }

  const attrKey = (attr: Attr) =>
    `${attr.namespaceURI || ''}\0${attr.localName}`;
  const desiredAttrs = new Map(
    [...next.attributes].map((attr) => [attrKey(attr), attr])
  );
  for (const attr of [...current.attributes]) {
    if (!desiredAttrs.has(attrKey(attr))) {
      if (attr.namespaceURI)
        current.removeAttributeNS(attr.namespaceURI, attr.localName);
      else current.removeAttribute(attr.name);
    }
  }
  for (const attr of desiredAttrs.values()) {
    const value = attr.namespaceURI
      ? current.getAttributeNS(attr.namespaceURI, attr.localName)
      : current.getAttribute(attr.name);
    if (value === attr.value) continue;
    if (attr.namespaceURI)
      current.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    else current.setAttribute(attr.name, attr.value);
  }

  const desiredChildren = [...next.childNodes];
  for (let index = 0; index < desiredChildren.length; index++) {
    const mounted = current.childNodes[index];
    if (mounted) patchDomNode(mounted, desiredChildren[index]);
    else current.appendChild(desiredChildren[index]);
  }
  while (
    current.childNodes.length > desiredChildren.length &&
    current.lastChild
  )
    current.removeChild(current.lastChild);
  return current;
}

// Re-render ONE shape's <g> in place inside an already-rendered <svg>, reusing its
// <defs>. Morphing the mounted group avoids a paint gap and preserves already
// decoded images and laid-out foreignObject text whenever their nodes still match.
export function rerenderShape(
  deck: Deck,
  slide: Slide,
  shapeId: string,
  svg: SVGSVGElement
): void {
  const idx = slide.shapes.findIndex((s) => s.id === shapeId);
  if (idx < 0) return;
  setRenderContext(deck, slide);
  try {
    let defs = svg.querySelector('defs') as SVGDefsElement | null;
    if (!defs) {
      defs = featheryDoc().createElementNS(SVGNS, 'defs') as SVGDefsElement;
      svg.insertBefore(defs, svg.firstChild);
    }
    const newG = shapeGroup(slide.shapes[idx], deck.pkg, defs, idx);
    const oldG = [...svg.children].find(
      (node) => (node as SVGGElement).dataset?.shapeId === shapeId
    );
    if (oldG && newG) patchDomNode(oldG, newG);
    else if (oldG && !newG) oldG.remove();
    else if (newG) svg.appendChild(newG);
  } finally {
    clearRenderContext();
  }
}

/** Update only the background, leaving shape and text DOM mounted. */
export function rerenderBackground(
  deck: Deck,
  slide: Slide,
  svg: SVGSVGElement
): void {
  setRenderContext(deck, slide);
  try {
    const defs = svg.querySelector('defs') as SVGDefsElement;
    const old = svg.querySelector('[data-slide-background]');
    const next = renderBackground(deck, slide, defs);
    if (next) {
      next.setAttribute('data-slide-background', '');
      if (old) patchDomNode(old, next);
      else defs.after(next);
    } else old?.remove();
  } finally {
    clearRenderContext();
  }
}

/** Reconcile shape additions, deletions, and ordering without replacing the slide SVG. */
export function syncShapeOrder(slide: Slide, svg: SVGSVGElement): void {
  const ids = new Set(slide.shapes.map((s) => s.id));
  [...svg.children]
    .filter((el) => (el as SVGGElement).dataset?.shapeId)
    .forEach((g) => {
      if (!ids.has((g as SVGGElement).dataset.shapeId || '')) g.remove();
    });
  let previous: Element =
    svg.querySelector('[data-slide-chrome]') ||
    svg.querySelector('[data-slide-background]') ||
    svg.querySelector('defs')!;
  for (const shape of slide.shapes) {
    const g = [...svg.children].find(
      (el) => (el as SVGGElement).dataset?.shapeId === shape.id
    );
    if (!g) continue;
    if (g.previousElementSibling !== previous)
      svg.insertBefore(g, previous.nextElementSibling);
    previous = g;
  }
}

export interface SvgSlideReconcileOptions {
  shapeIds?: string[];
  background?: boolean;
  structure?: boolean;
  slideSize?: boolean;
  fullContent?: boolean;
}

/** Apply a restored model state to an existing slide SVG without unmounting it. */
export function reconcileSlideSvg(
  deck: Deck,
  slide: Slide,
  svg: SVGSVGElement,
  change: SvgSlideReconcileOptions
): void {
  if (change.slideSize) {
    const size = deck.size;
    svg.setAttribute('viewBox', `0 0 ${size.cx} ${size.cy}`);
  }
  if (change.background || change.fullContent)
    rerenderBackground(deck, slide, svg);
  const ids = change.fullContent
    ? slide.shapes.map((shape) => shape.id)
    : change.shapeIds || [];
  for (const id of new Set(ids)) rerenderShape(deck, slide, id, svg);
  if (change.structure || change.fullContent) syncShapeOrder(slide, svg);
}
