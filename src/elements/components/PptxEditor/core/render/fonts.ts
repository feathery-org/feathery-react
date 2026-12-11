import { clearThumbnailCache } from '../../loading/thumbnailCache';
import { featheryDoc } from '../../../../../utils/browser';
import { child, descendants, getAttr, type ONode } from '../opc/xml';
import { themeFonts } from '../model/theme';
import { resolveListProps } from '../model/resolve';
import type { Deck } from '../model/types';
import { embeddedFontFamily, loadEmbeddedFonts } from './embeddedFonts';
import { applyCspNonce } from '../../../../../utils/csp';

// A trailing weight word is a style, not part of the family name: Google serves
// one family with a weight axis (e.g. "DM Sans Medium" = DM Sans @ 500).
const WEIGHT_WORDS: Record<string, number> = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900
};

// System/fallback faces we never ask Google Fonts for.
const SYSTEM_FONTS = new Set(
  [
    'helvetica',
    'arial',
    'times new roman',
    'times',
    'courier',
    'courier new',
    'georgia',
    'verdana',
    'tahoma',
    'calibri',
    'cambria',
    'segoe ui',
    'sans-serif',
    'serif',
    'monospace'
  ].map((f) => f.toLowerCase())
);

// Google-hosted metric clones for Microsoft fonts browsers usually lack,
// stacked after the real name so an installed original still wins.
const FONT_SUBSTITUTES: Record<string, string> = {
  calibri: 'Carlito',
  cambria: 'Caladea'
};

export const substituteFamily = (family: string): string | undefined =>
  FONT_SUBSTITUTES[family.trim().toLowerCase()];

/** CSS family list for a resolved PowerPoint face: the face itself, its metric
 * clone when one exists, then the generic fallbacks. */
export function cssFamilyList(family: string, deck?: Deck): string {
  const sub = substituteFamily(family);
  const embedded = embeddedFontFamily(deck, family);
  return `${embedded ? `'${embedded}',` : ''}'${family}',${
    sub ? `'${sub}',` : ''
  }Helvetica,Arial,sans-serif`;
}

// Em ratio of the web font's ascent above cap height beyond PowerPoint's
// typographic gap; trimmed off the first line's top margin (0 in jsdom).
const topLeadingCache = new Map<string, number>();
const naturalLineCache = new Map<string, number>();

// First-render measurements run before injected webfonts finish loading, so
// they capture fallback metrics; flush them (and re-render) once fonts settle.
const fontSettleListeners = new Set<() => void>();
function notifyFontsSettled(): void {
  clearThumbnailCache();
  topLeadingCache.clear();
  naturalLineCache.clear();
  fontSettleListeners.forEach((listener) => listener());
}
let fontSettleArmed = false;
function armFontSettle(): void {
  if (fontSettleArmed) return;
  const fonts = featheryDoc().fonts as FontFaceSet | undefined;
  if (!fonts?.addEventListener) return;
  fontSettleArmed = true;
  fonts.addEventListener('loadingdone', () => {
    notifyFontsSettled();
  });
}

/** Notify when webfonts finish loading (stale metric caches are already flushed). */
export function onFontMetricsSettled(listener: () => void): () => void {
  armFontSettle();
  fontSettleListeners.add(listener);
  return () => fontSettleListeners.delete(listener);
}

export function excessTopLeadingRatio(
  family: string,
  weight: number,
  deck?: Deck
): number {
  const stack = cssFamilyList(family, deck);
  const key = `${stack}|${weight}`;
  const cached = topLeadingCache.get(key);
  if (cached !== undefined) return cached;
  let ratio = 0;
  try {
    const ctx = featheryDoc().createElement('canvas').getContext('2d');
    if (ctx) {
      const EM = 100;
      // Measure through the same stack the text renders with, so a metric
      // clone (Carlito for Calibri) is what gets measured once it loads.
      ctx.font = `${weight} ${EM}px ${stack}`;
      const metrics = ctx.measureText('Hg');
      const ascent = metrics.fontBoundingBoxAscent;
      const descent = metrics.fontBoundingBoxDescent;
      const cap = ctx.measureText('H').actualBoundingBoxAscent;
      // GAP is PowerPoint's small space above the caps (~0.1em); keep it so text
      // doesn't hug the very top. Trim only what the web font adds beyond that.
      const GAP = 0.1 * EM;
      // Fold in line-height 1's half-leading, or tall-metric fonts (whose
      // baseline already sits higher) get over-lifted past the box top.
      const halfLeading = (EM - (ascent + descent)) / 2;
      if (ascent && cap)
        ratio = Math.max(0, (ascent - cap - GAP + halfLeading) / EM);
    }
  } catch {
    /* no canvas (jsdom) -> no trim */
  }
  topLeadingCache.set(key, ratio);
  return ratio;
}

/**
 * Font-specific single-line height ratio ((fontBoundingBoxAscent +
 * fontBoundingBoxDescent) / em), clamped to [1.15, 1.22] to match PowerPoint's
 * tight single-line pitch without over-expanding tall-metric web fonts. Falls
 * back to 1.2 in jsdom or when canvas metrics are unavailable.
 */
export function naturalLineHeightRatio(
  family: string,
  weight: number,
  deck?: Deck
): number {
  const stack = cssFamilyList(family, deck);
  const key = `${stack}|${weight}`;
  const cached = naturalLineCache.get(key);
  if (cached !== undefined) return cached;
  let ratio = 1.2;
  try {
    const ctx = featheryDoc().createElement('canvas').getContext('2d');
    if (ctx) {
      const EM = 100;
      ctx.font = `${weight} ${EM}px ${stack}`;
      const metrics = ctx.measureText('Hg');
      const total =
        (metrics.fontBoundingBoxAscent || 0) +
        (metrics.fontBoundingBoxDescent || 0);
      if (total > 0) ratio = Math.max(1.15, Math.min(1.22, total / EM));
    }
  } catch {
    /* no canvas (jsdom) -> default 1.2 */
  }
  naturalLineCache.set(key, ratio);
  return ratio;
}

export function splitFontWeight(name: string): {
  family: string;
  weight: number;
} {
  const trimmed = (name || '').trim();
  const parts = trimmed.split(/\s+/);
  if (parts.length > 1) {
    const weight = WEIGHT_WORDS[parts[parts.length - 1].toLowerCase()];
    const family = parts.slice(0, -1).join(' ');
    if (weight && family) return { family, weight };
  }
  return { family: trimmed, weight: 400 };
}

// family (lowercased) -> set of weights the deck uses.
function collectFamilyWeights(deck: Deck): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  // bold runs ask CSS for weight 700, so load that real face too (otherwise the
  // browser fakes bold from the 400 weight, which looks lighter than PowerPoint).
  const add = (name: string | undefined, bold = false) => {
    if (!name || name.startsWith('+')) return;
    const split = splitFontWeight(name);
    let family = split.family;
    let weight = bold ? Math.max(split.weight, 700) : split.weight;
    if (!family) return;
    const sub = substituteFamily(family);
    if (sub) {
      // Load the metric clone in the Microsoft face's place. The clones only
      // ship 400/700, so snap to the nearest real face.
      family = sub;
      weight = weight >= 600 ? 700 : 400;
    } else if (SYSTEM_FONTS.has(family.toLowerCase())) return;
    let set = out.get(family);
    if (!set) {
      set = new Set();
      out.set(family, set);
    }
    set.add(weight);
  };
  for (const slide of deck.slides) {
    const tf = themeFonts(deck, slide.path);
    add(tf.major);
    add(tf.minor);
    const collectFromNode = (node: ONode) => {
      for (const rPr of descendants(node, 'a:rPr')) {
        const latin = child(rPr, 'a:latin');
        const face = latin && getAttr(latin, 'typeface');
        if (face) add(face, getAttr(rPr, 'b') === '1');
      }
      for (const defRPr of descendants(node, 'a:defRPr')) {
        const latin = child(defRPr, 'a:latin');
        const face = latin && getAttr(latin, 'typeface');
        if (face) add(face, getAttr(defRPr, 'b') === '1');
      }
    };
    for (const shape of slide.shapes) {
      // A placeholder's font often lives only in the layout/master style, not on
      // the runs, so collect the inherited default too (cheap no-op otherwise).
      if (shape.text?.paragraphs?.length) {
        const def = resolveListProps(deck, slide, shape, 0).defRPr;
        add(def?.font, def?.bold);
      }
      for (const p of shape.text?.paragraphs ?? []) {
        for (const r of p.runs ?? []) add(r.font, r.bold);
      }
      if (shape.type === 'group' || shape.type === 'table') {
        collectFromNode(shape.node);
      }
    }
  }
  return out;
}

function googleFontHref(
  family: string,
  weights: number[],
  italic: boolean
): string {
  const sorted = [...new Set(weights)].sort((a, b) => a - b);
  const fam = family.trim().replace(/\s+/g, '+');
  // Italic gets its own link: a font without an italic axis fails only that
  // request, keeping its normal weights (italic then synthesizes).
  const axis = italic
    ? `ital,wght@${sorted.map((w) => `1,${w}`).join(';')}`
    : `wght@${sorted.join(';')}`;
  return `https://fonts.googleapis.com/css2?family=${fam}:${axis}&display=swap`;
}

// family -> weights already requested. Weights come from the current deck, so
// a later deck (or a bold applied later) can need faces not yet requested.
const injected = new Map<string, Set<number>>();

// Inject Google Fonts <link>s per family the deck uses; an unknown family
// just fails its stylesheet load, so this never blocks rendering.
export async function ensureDeckFontsLoaded(deck: Deck): Promise<void> {
  let doc: Document;
  try {
    doc = featheryDoc();
  } catch {
    return;
  }
  armFontSettle();
  if (!doc?.head) return;
  const embeddedReady = loadEmbeddedFonts(
    deck,
    splitFontWeight,
    notifyFontsSettled
  );
  const injectWebFonts = () => {
    for (const [family, weights] of collectFamilyWeights(deck)) {
      if (embeddedFontFamily(deck, family)) continue;
      let requested = injected.get(family);
      if (!requested) {
        requested = new Set();
        injected.set(family, requested);
      }
      const missing = [...weights].filter((w) => !requested!.has(w));
      if (!missing.length) continue;
      missing.forEach((w) => requested!.add(w));
      const weightKey = [...missing].sort((a, b) => a - b).join(',');
      if (
        doc.querySelector(
          `link[data-pptx-font="${family}"][data-pptx-weights="${weightKey}"]`
        )
      )
        continue;
      for (const italic of [false, true]) {
        const link = applyCspNonce(doc.createElement('link'));
        link.rel = 'stylesheet';
        link.href = googleFontHref(family, missing, italic);
        link.dataset.pptxFont = family;
        link.dataset.pptxWeights = weightKey;
        doc.head.appendChild(link);
      }
    }
  };
  injectWebFonts();
  await embeddedReady;
  injectWebFonts();
}
