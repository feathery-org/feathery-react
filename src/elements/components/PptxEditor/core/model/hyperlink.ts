// ECMA-376 DrawingML/PresentationML hyperlink helpers for both text runs
// (`a:rPr > a:hlinkClick`) and shape/image clicks (`p:cNvPr > a:hlinkClick`).
// Supports external URLs (with mandatory TargetMode="External") and internal
// slide jumps (`ppaction://hlinksldjump` with relative slide target).

import {
  child,
  childrenOf,
  descendant,
  el,
  getAttr,
  tagOf,
  text as textNode,
  type ONode
} from '../opc/xml';
import { deepClone } from '../opc/deepClone';
import { refreshShapeText } from './read';
import type { Deck, Shape, Slide } from './types';

export const HYPERLINK_REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';
export const SLIDE_REL =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide';
export const SLIDE_JUMP_ACTION = 'ppaction://hlinksldjump';

export type HyperlinkTarget =
  | { kind: 'url'; url: string; tooltip?: string }
  | { kind: 'slide'; slidePath: string; tooltip?: string };

export type ResolvedHyperlink =
  | { kind: 'url'; url: string; tooltip?: string; relId: string }
  | {
      kind: 'slide';
      slidePath: string;
      slideIndex: number;
      slideTitle: string;
      tooltip?: string;
      relId: string;
    };

export interface UrlNormalizationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

const UNSAFE_SCHEME_RE = /^\s*(javascript|data|vbscript|file):/i;

/** Validate and normalize a user-entered web or mailto hyperlink URL. */
export function normalizeHyperlinkUrl(raw: string): UrlNormalizationResult {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'Enter a web address.' };
  }
  if (UNSAFE_SCHEME_RE.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error: 'Unsupported URL scheme. Use https://, http://, or mailto:.'
    };
  }
  if (/^mailto:/i.test(trimmed)) {
    const addr = trimmed.slice('mailto:'.length).trim();
    if (!addr || !addr.includes('@') || /\s/.test(addr)) {
      return {
        valid: false,
        normalized: trimmed,
        error: 'Enter a valid email address (e.g. mailto:team@example.com).'
      };
    }
    return { valid: true, normalized: `mailto:${addr}` };
  }
  if (/\s/.test(trimmed)) {
    return {
      valid: false,
      normalized: trimmed,
      error: 'URL cannot contain spaces.'
    };
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error: 'Only http://, https://, and mailto: links are supported.'
    };
  }
  const withProtocol = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        normalized: '',
        error: 'Only http://, https://, and mailto: links are supported.'
      };
    }
    if (
      !parsed.hostname ||
      (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')
    ) {
      return {
        valid: false,
        normalized: withProtocol,
        error: 'Enter a valid domain (e.g. example.com/report).'
      };
    }
    return { valid: true, normalized: parsed.href };
  } catch {
    return {
      valid: false,
      normalized: withProtocol,
      error: 'Enter a valid web address.'
    };
  }
}

/** Extract a concise human-readable title for a slide (title placeholder or first text line). */
export function slideDisplayTitle(slide: Slide, index: number): string {
  const firstLine = (shape: Shape): string => {
    const raw = (shape.text?.paragraphs ?? [])
      .map((p) => p.runs.map((r) => r.text).join(''))
      .join('\n')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    if (!raw) return '';
    return raw.length > 44 ? `${raw.slice(0, 43)}…` : raw;
  };
  for (const shape of slide.shapes) {
    const ph = descendant(shape.node, 'p:ph');
    const phType = ph ? getAttr(ph, 'type') : undefined;
    if (phType === 'title' || phType === 'ctrTitle') {
      const title = firstLine(shape);
      if (title) return title;
    }
  }
  for (const shape of slide.shapes) {
    if (!shape.text) continue;
    const title = firstLine(shape);
    if (title) return title;
  }
  return `Slide ${index + 1}`;
}

/** Format a resolved hyperlink for compact chip display. */
export function formatHyperlinkLabel(link: ResolvedHyperlink): string {
  if (link.kind === 'slide') {
    const fallback = `Slide ${link.slideIndex + 1}`;
    return link.slideTitle && link.slideTitle !== fallback
      ? `${fallback} · ${link.slideTitle}`
      : fallback;
  }
  if (/^mailto:/i.test(link.url)) return link.url.slice('mailto:'.length);
  return link.url
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '');
}

/** Direct non-visual `p:cNvPr` of a shape (never descending into text or groups). */
export function shapeCNvPr(shape: Shape): ONode | undefined {
  const nv =
    child(shape.node, 'p:nvSpPr') ||
    child(shape.node, 'p:nvPicPr') ||
    child(shape.node, 'p:nvCxnSpPr') ||
    child(shape.node, 'p:nvGraphicFramePr');
  return nv ? child(nv, 'p:cNvPr') : undefined;
}

function resolveHlinkNode(
  deck: Deck,
  slide: Slide,
  hlinkNode: ONode | undefined
): ResolvedHyperlink | null {
  if (!hlinkNode) return null;
  const relId = getAttr(hlinkNode, 'r:id');
  if (!relId) return null;
  const rel = deck.pkg.rels(slide.path).find((entry) => entry.id === relId);
  if (!rel) return null;
  const tooltip = getAttr(hlinkNode, 'tooltip');
  if (!rel.external && rel.type.endsWith('/slide')) {
    const slideIndex = deck.slides.findIndex((s) => s.path === rel.target);
    const targetSlide = slideIndex >= 0 ? deck.slides[slideIndex] : undefined;
    return {
      kind: 'slide',
      slidePath: rel.target,
      slideIndex: slideIndex >= 0 ? slideIndex : 0,
      slideTitle: targetSlide
        ? slideDisplayTitle(targetSlide, slideIndex)
        : rel.target.split('/').pop() || 'Slide',
      ...(tooltip ? { tooltip } : {}),
      relId
    };
  }
  return {
    kind: 'url',
    url: rel.target,
    ...(tooltip ? { tooltip } : {}),
    relId
  };
}

export function readShapeHyperlink(
  deck: Deck,
  slide: Slide,
  shape: Shape
): ResolvedHyperlink | null {
  const cNvPr = shapeCNvPr(shape);
  const hlink = cNvPr ? child(cNvPr, 'a:hlinkClick') : undefined;
  return resolveHlinkNode(deck, slide, hlink);
}

export function readRunHyperlink(
  deck: Deck,
  slide: Slide,
  runNode: ONode | undefined
): ResolvedHyperlink | null {
  if (!runNode) return null;
  const rPr = child(runNode, 'a:rPr');
  const hlink = rPr ? child(rPr, 'a:hlinkClick') : undefined;
  return resolveHlinkNode(deck, slide, hlink);
}

function createHlinkClickNode(
  deck: Deck,
  slide: Slide,
  target: HyperlinkTarget
): ONode {
  if (target.kind === 'url') {
    const check = normalizeHyperlinkUrl(target.url);
    if (!check.valid) {
      throw new Error(check.error || 'Invalid hyperlink URL');
    }
    const rid = deck.pkg.addRelationship(
      slide.path,
      HYPERLINK_REL,
      check.normalized,
      true
    );
    return el('a:hlinkClick', {
      'r:id': rid,
      ...(target.tooltip ? { tooltip: target.tooltip } : {})
    });
  }
  const targetSlide = deck.slides.find((s) => s.path === target.slidePath);
  if (!targetSlide) {
    throw new Error(`Target slide ${target.slidePath} was not found`);
  }
  const relativeTarget = targetSlide.path.split('/').pop() || targetSlide.path;
  const rid = deck.pkg.addRelationship(
    slide.path,
    SLIDE_REL,
    relativeTarget,
    false
  );
  return el('a:hlinkClick', {
    'r:id': rid,
    action: SLIDE_JUMP_ACTION,
    ...(target.tooltip ? { tooltip: target.tooltip } : {})
  });
}

// Strict ECMA-376 CT_TextCharacterProperties child ordering for inserting a:hlinkClick.
const RUN_PROP_ORDER = [
  ['a:ln'],
  [
    'a:noFill',
    'a:solidFill',
    'a:gradFill',
    'a:blipFill',
    'a:pattFill',
    'a:grpFill'
  ],
  ['a:effectLst', 'a:effectDag'],
  ['a:highlight'],
  ['a:uLnTx', 'a:uLn'],
  ['a:uFillTx', 'a:uFill'],
  ['a:latin'],
  ['a:ea'],
  ['a:cs'],
  ['a:sym'],
  ['a:hlinkClick'],
  ['a:hlinkMouseOver'],
  ['a:rtl'],
  ['a:extLst']
];

const runPropRank = (node: ONode) =>
  RUN_PROP_ORDER.findIndex((tags) => tags.includes(tagOf(node) || ''));

function applyHlinkToRunNode(runNode: ONode, hlinkNode: ONode | null): void {
  let rPr = child(runNode, 'a:rPr');
  if (!rPr) {
    if (!hlinkNode) return;
    rPr = el('a:rPr', { lang: 'en-US' });
    childrenOf(runNode).unshift(rPr);
  }
  const kids = childrenOf(rPr);
  const kept = kids.filter((kid) => tagOf(kid) !== 'a:hlinkClick');
  if (hlinkNode) {
    const rank = runPropRank(hlinkNode);
    const at = kept.findIndex((kid) => runPropRank(kid) > rank);
    kept.splice(at < 0 ? kept.length : at, 0, deepClone(hlinkNode));
  }
  kids.splice(0, kids.length, ...kept);
}

function setRunNodeText(runNode: ONode, value: string): void {
  let t = child(runNode, 'a:t');
  if (!t) {
    t = el('a:t');
    childrenOf(runNode).push(t);
  }
  childrenOf(t).splice(0, childrenOf(t).length, textNode(value));
}

function cloneRunWithText(runNode: ONode, value: string): ONode {
  const copy = deepClone(runNode);
  setRunNodeText(copy, value);
  return copy;
}

/** Add, update, or remove a click hyperlink on a shape or image (`p:cNvPr > a:hlinkClick`). */
export function setShapeHyperlink(
  deck: Deck,
  slide: Slide,
  shape: Shape,
  target: HyperlinkTarget | null
): void {
  const cNvPr = shapeCNvPr(shape);
  if (!cNvPr) return;
  const kids = childrenOf(cNvPr);
  const kept = kids.filter((kid) => tagOf(kid) !== 'a:hlinkClick');
  if (target) {
    const hlink = createHlinkClickNode(deck, slide, target);
    // ECMA-376 CT_NonVisualDrawingProps order: a:hlinkClick, a:hlinkHover, a:extLst
    const at = kept.findIndex((kid) =>
      ['a:hlinkHover', 'a:extLst'].includes(tagOf(kid) || '')
    );
    kept.splice(at < 0 ? kept.length : at, 0, hlink);
  }
  kids.splice(0, kids.length, ...kept);
  deck.pkg.markDirty(slide.path);
}

/** Add, update (including optional display text), or remove a hyperlink on one specific run. */
export function setRunHyperlinkAt(
  deck: Deck,
  slide: Slide,
  shape: Shape,
  paragraphIndex: number,
  runIndex: number,
  target: HyperlinkTarget | null,
  displayText?: string
): boolean {
  const run = shape.text?.paragraphs[paragraphIndex]?.runs[runIndex];
  if (!run || tagOf(run.node) !== 'a:r') return false;
  const hlink = target ? createHlinkClickNode(deck, slide, target) : null;
  applyHlinkToRunNode(run.node, hlink);
  if (displayText !== undefined && displayText.length > 0) {
    setRunNodeText(run.node, displayText);
  }
  refreshShapeText(shape);
  deck.pkg.markDirty(slide.path);
  return true;
}

export interface HyperlinkTextRange {
  paragraph: number;
  start: number;
  end: number;
}

/**
 * Add, update, or remove a hyperlink on text ranges (splitting DrawingML runs
 * cleanly at character boundaries) or on a specific run / whole text body.
 */
export function setTextHyperlink(
  deck: Deck,
  slide: Slide,
  shape: Shape,
  target: HyperlinkTarget | null,
  options?: {
    ranges?: HyperlinkTextRange[];
    run?: { paragraph: number; run: number };
    displayText?: string;
  }
): boolean {
  if (!shape.text) return false;
  if (options?.run) {
    return setRunHyperlinkAt(
      deck,
      slide,
      shape,
      options.run.paragraph,
      options.run.run,
      target,
      options.displayText
    );
  }

  const hlink = target ? createHlinkClickNode(deck, slide, target) : null;
  const ranges = options?.ranges;

  if (!ranges || !ranges.length) {
    let changed = false;
    for (const p of shape.text.paragraphs) {
      for (const r of p.runs) {
        if (tagOf(r.node) !== 'a:r') continue;
        applyHlinkToRunNode(r.node, hlink);
        changed = true;
      }
    }
    if (changed) {
      refreshShapeText(shape);
      deck.pkg.markDirty(slide.path);
    }
    return changed;
  }

  let changed = false;
  const replacementDisplayText =
    options?.displayText !== undefined &&
    options.displayText.length > 0 &&
    ranges.length === 1
      ? options.displayText
      : null;

  for (const range of ranges) {
    const paragraph = shape.text.paragraphs[range.paragraph];
    if (!paragraph || range.start >= range.end) continue;
    const kids = childrenOf(paragraph.node);
    let offset = 0;
    let replacedDisplay = false;
    for (const run of paragraph.runs) {
      const start = offset;
      const end = start + run.text.length;
      offset = end;
      if (tagOf(run.node) !== 'a:r' || range.end <= start || range.start >= end)
        continue;
      const from = Math.max(0, range.start - start);
      const to = Math.min(run.text.length, range.end - start);
      const index = kids.indexOf(run.node);
      if (index < 0 || from >= to) continue;

      const pieces: ONode[] = [];
      if (from > 0)
        pieces.push(cloneRunWithText(run.node, run.text.slice(0, from)));
      if (replacementDisplayText !== null) {
        if (!replacedDisplay) {
          const selected = cloneRunWithText(run.node, replacementDisplayText);
          applyHlinkToRunNode(selected, hlink);
          pieces.push(selected);
          replacedDisplay = true;
        }
      } else {
        const selected = cloneRunWithText(run.node, run.text.slice(from, to));
        applyHlinkToRunNode(selected, hlink);
        pieces.push(selected);
      }
      if (to < run.text.length)
        pieces.push(cloneRunWithText(run.node, run.text.slice(to)));
      kids.splice(index, 1, ...pieces);
      changed = true;
    }
  }

  if (changed) {
    refreshShapeText(shape);
    deck.pkg.markDirty(slide.path);
  }
  return changed;
}
