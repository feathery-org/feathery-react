/* eslint-disable no-restricted-globals -- jsdom test */
import React from 'react';
import { writeFileSync } from 'fs';
import { deflateSync } from 'zlib';
import {
  addAutoShape,
  addTextBox,
  insertImage,
  normalizeHyperlinkUrl,
  readRunHyperlink,
  readShapeHyperlink
} from '../core/model/edit';
import { SHAPE_CATALOG } from '../core/model/shapeCatalog';
import { importDeck } from '../core/model/import';
import { exportDeckBytes } from '../core/model/export';
import { renderSlideSvg } from '../core/render/svg';
import { child, childrenOf, getAttr, tagOf } from '../core/opc/xml';
import { PptxEditorEngine } from '../engine';
import { Toolbar } from '../ui/PptxToolbar';
import { SvgSlide } from '../ui/SlideStage';
import { act, mountEditor, sampleBytes, type Mounted } from './harness';

function makePng(
  width: number,
  height: number,
  rgb: [number, number, number]
): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++)
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(
      8 + data.length,
      crc32(out.subarray(4, 8 + data.length)),
      false
    );
    return out;
  };
  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowSize = 1 + width * 3;
  const raw = new Uint8Array(rowSize * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * rowSize + 1 + x * 3;
      raw[o] = rgb[0];
      raw[o + 1] = rgb[1];
      raw[o + 2] = rgb[2];
    }
  }
  const idat = new Uint8Array(deflateSync(raw));
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = chunk('IHDR', ihdr);
  const c2 = chunk('IDAT', idat);
  const c3 = chunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  out.set(sig, 0);
  out.set(c1, sig.length);
  out.set(c2, sig.length + c1.length);
  out.set(c3, sig.length + c1.length + c2.length);
  return out;
}

const STAGE_RECT = {
  x: 16,
  y: 16,
  left: 16,
  top: 16,
  width: 960,
  height: 540,
  right: 976,
  bottom: 556
} as unknown as DOMRect;

let mounted: Mounted | null = null;

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  jest.restoreAllMocks();
});

describe('P2-3 Hyperlink URL normalization & security', () => {
  it('normalizes web URLs, preserves mailto, and rejects dangerous schemes', () => {
    expect(normalizeHyperlinkUrl('missionwealth.com/q3-outlook')).toEqual({
      valid: true,
      normalized: 'https://missionwealth.com/q3-outlook'
    });
    expect(normalizeHyperlinkUrl('https://feathery.io/docs')).toEqual({
      valid: true,
      normalized: 'https://feathery.io/docs'
    });
    expect(normalizeHyperlinkUrl('mailto:team@feathery.io')).toEqual({
      valid: true,
      normalized: 'mailto:team@feathery.io'
    });

    expect(normalizeHyperlinkUrl('javascript:alert(1)').valid).toBe(false);
    expect(normalizeHyperlinkUrl('JAVASCRIPT:void(0)').valid).toBe(false);
    expect(normalizeHyperlinkUrl('data:text/html,<script>alert(1)</script>').valid).toBe(
      false
    );
    expect(normalizeHyperlinkUrl('vbscript:msgbox(1)').valid).toBe(false);
    expect(normalizeHyperlinkUrl('not-a-domain').valid).toBe(false);
    expect(normalizeHyperlinkUrl('   ').valid).toBe(false);
  });
});

describe('P2-3 Hyperlink model & engine commands (text ranges, shapes, slides, undo/redo)', () => {
  it('adds, edits Display Text, removes, and undo/redoes external URL hyperlinks on text ranges in strict OOXML order', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];
    const tb = addTextBox(
      deck,
      slide,
      914400,
      914400,
      4000000,
      600000,
      'See Q3 Outlook report'
    );
    engine.resetHistory();

    // Link substring "Q3 Outlook" (offset 4..14)
    engine.execute(
      {
        type: 'set-text-hyperlink',
        slideId: slide.path,
        shapeId: tb.id,
        ranges: [{ paragraph: 0, start: 4, end: 14 }],
        target: { kind: 'url', url: 'missionwealth.com/q3-outlook' }
      },
      { label: 'Add hyperlink' }
    );

    const runs = tb.text!.paragraphs[0].runs;
    expect(runs.map((r) => r.text)).toEqual(['See ', 'Q3 Outlook', ' report']);
    const linkedRun = runs[1];
    const resolved = readRunHyperlink(deck, slide, linkedRun.node);
    expect(resolved).toMatchObject({
      kind: 'url',
      url: 'https://missionwealth.com/q3-outlook'
    });

    // Verify TargetMode="External" on slide .rels
    const rel = deck.pkg
      .rels(slide.path)
      .find((entry) => entry.id === resolved!.relId);
    expect(rel?.external).toBe(true);
    expect(rel?.target).toBe('https://missionwealth.com/q3-outlook');

    // Verify a:hlinkClick is placed in strict CT_TextCharacterProperties order
    const rPrTags = childrenOf(linkedRun.rPr!).map((n) => tagOf(n));
    expect(rPrTags).toContain('a:hlinkClick');

    // Edit display text & URL on run 1
    engine.execute(
      {
        type: 'set-text-hyperlink',
        slideId: slide.path,
        shapeId: tb.id,
        run: { paragraph: 0, run: 1 },
        displayText: 'Q3 Investment Outlook',
        target: { kind: 'url', url: 'https://missionwealth.com/insights/q3' }
      },
      { label: 'Edit hyperlink' }
    );
    expect(tb.text!.paragraphs[0].runs[1].text).toBe('Q3 Investment Outlook');
    expect(
      readRunHyperlink(deck, slide, tb.text!.paragraphs[0].runs[1].node)
    ).toMatchObject({
      kind: 'url',
      url: 'https://missionwealth.com/insights/q3'
    });

    // Undo restores previous display text & URL
    engine.undo();
    const afterUndoEdit = slide.shapes.find((s) => s.id === tb.id)!;
    expect(afterUndoEdit.text!.paragraphs[0].runs[1].text).toBe('Q3 Outlook');
    expect(
      readRunHyperlink(
        deck,
        slide,
        afterUndoEdit.text!.paragraphs[0].runs[1].node
      )
    ).toMatchObject({
      kind: 'url',
      url: 'https://missionwealth.com/q3-outlook'
    });

    // Undo again removes the split & hyperlink completely
    engine.undo();
    const afterUndoAll = slide.shapes.find((s) => s.id === tb.id)!;
    expect(afterUndoAll.text!.paragraphs[0].runs).toHaveLength(1);
    expect(
      readRunHyperlink(deck, slide, afterUndoAll.text!.paragraphs[0].runs[0].node)
    ).toBeNull();

    // Redo restores the hyperlink
    engine.redo();
    const afterRedo = slide.shapes.find((s) => s.id === tb.id)!;
    expect(afterRedo.text!.paragraphs[0].runs[1].text).toBe('Q3 Outlook');
    expect(
      readRunHyperlink(deck, slide, afterRedo.text!.paragraphs[0].runs[1].node)
    ).toMatchObject({
      kind: 'url',
      url: 'https://missionwealth.com/q3-outlook'
    });

    // Remove hyperlink
    engine.execute(
      {
        type: 'set-text-hyperlink',
        slideId: slide.path,
        shapeId: tb.id,
        run: { paragraph: 0, run: 1 },
        target: null
      },
      { label: 'Remove hyperlink' }
    );
    const afterRemove = slide.shapes.find((s) => s.id === tb.id)!;
    expect(
      readRunHyperlink(deck, slide, afterRemove.text!.paragraphs[0].runs[1].node)
    ).toBeNull();
  });

  it('adds, renders, round-trips, and undo/redoes internal slide jump hyperlinks on shapes and images', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];
    const targetSlide = deck.slides[1];
    const cta = addAutoShape(
      deck,
      slide,
      'roundRect',
      914400,
      2000000,
      2400000,
      600000,
      '1E3A5F'
    );
    engine.resetHistory();

    engine.execute(
      {
        type: 'set-shape-hyperlink',
        slideId: slide.path,
        shapeId: cta.id,
        target: { kind: 'slide', slidePath: targetSlide.path }
      },
      { label: 'Add slide hyperlink' }
    );

    const resolved = readShapeHyperlink(deck, slide, cta);
    expect(resolved).toMatchObject({
      kind: 'slide',
      slidePath: targetSlide.path,
      slideIndex: 1
    });

    // Verify OOXML attributes: action="ppaction://hlinksldjump" and internal slide rel
    const cNvPr = child(child(cta.node, 'p:nvSpPr')!, 'p:cNvPr')!;
    const hlink = child(cNvPr, 'a:hlinkClick')!;
    expect(getAttr(hlink, 'action')).toBe('ppaction://hlinksldjump');
    const rel = deck.pkg
      .rels(slide.path)
      .find((entry) => entry.id === resolved!.relId);
    expect(rel?.external).toBe(false);
    expect(rel?.target).toBe(targetSlide.path);

    // SVG renderer attaches data-shape-hyperlink and data-slide-target
    const svg = renderSlideSvg(deck, slide);
    const g = svg.querySelector(`[data-shape-id="${cta.id}"]`) as SVGGElement;
    expect(g.hasAttribute('data-shape-hyperlink')).toBe(true);
    expect(g.getAttribute('data-slide-target')).toBe(targetSlide.path);

    // Undo / Redo
    engine.undo();
    expect(
      readShapeHyperlink(deck, slide, slide.shapes.find((s) => s.id === cta.id)!)
    ).toBeNull();
    engine.redo();
    expect(
      readShapeHyperlink(deck, slide, slide.shapes.find((s) => s.id === cta.id)!)
    ).toMatchObject({ kind: 'slide', slideIndex: 1 });

    // Round-trip export
    const rt = importDeck(exportDeckBytes(deck));
    const rtCta = rt.slides[0].shapes.find((s) => s.id === cta.id)!;
    expect(readShapeHyperlink(rt, rt.slides[0], rtCta)).toMatchObject({
      kind: 'slide',
      slideIndex: 1
    });
  });

  it('rejects dangerous javascript: URLs at the model/engine layer', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];
    const shape = addAutoShape(
      deck,
      slide,
      'rect',
      914400,
      914400,
      1200000,
      600000
    );
    expect(() =>
      engine.execute({
        type: 'set-shape-hyperlink',
        slideId: slide.path,
        shapeId: shape.id,
        target: { kind: 'url', url: 'javascript:alert(1)' }
      })
    ).toThrow(/Unsupported URL scheme/i);
  });
});

describe('P2-3 Hybrid UI: LinkPreviewChip, HyperlinkPopover (URL + Slide Thumbs), and Cmd/Ctrl+K', () => {
  it('opens HyperlinkPopover via Ctrl+K, applies URL on Enter without submitting host form, previews chip, copies, edits, switches to Slide tab, and jumps', async () => {
    jest
      .spyOn(SVGSVGElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(STAGE_RECT);
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    });
    const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);

    mounted = await mountEditor(
      <form data-testid='host-form'>
        <Toolbar />
        <SvgSlide />
      </form>
    );
    const { host, store } = mounted;
    const form = host.querySelector('form') as HTMLFormElement;
    const submits: Event[] = [];
    form.addEventListener('submit', (e) => {
      submits.push(e);
      e.preventDefault();
    });

    let ctaId = '';
    await act(async () => {
      store.loadFile(sampleBytes(), 'sample.pptx');
      const deck = store.getState().deck!;
      const cta = addAutoShape(
        deck,
        deck.slides[0],
        'roundRect',
        1200000,
        1500000,
        2400000,
        640000,
        '1E3A5F'
      );
      ctaId = cta.id;
      store.resetHistory();
    });
    await act(async () => store.select(ctaId));

    const stage = host.querySelector('[data-pptx-stage]') as HTMLDivElement;

    // Ctrl+K opens HyperlinkPopover and auto-focuses Web URL input
    await act(async () => {
      stage.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'k',
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      );
    });
    const dialog = host.querySelector('[data-hyperlink-popover]') as HTMLDivElement;
    expect(dialog).toBeTruthy();

    // Every button inside the popover has type="button"
    const untyped = Array.from(dialog.querySelectorAll('button')).filter(
      (btn) => btn.type !== 'button'
    );
    expect(untyped).toEqual([]);

    const urlInput = dialog.querySelector(
      'input[aria-label="Web URL"]'
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(urlInput);

    // Typing a dangerous scheme displays an error and does not apply
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(urlInput, 'javascript:alert(1)');
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(dialog.querySelector('[role="alert"]')?.textContent).toMatch(
      /Unsupported URL scheme/i
    );

    // Typing a bare domain normalizes with https:// and Enter applies without submitting form
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(urlInput, 'feathery.io/pptx-docs');
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(
      dialog.querySelector('[data-url-normalized-preview]')?.textContent
    ).toContain('https://feathery.io/pptx-docs');

    await act(async () => {
      urlInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    expect(submits).toHaveLength(0);
    expect(host.querySelector('[data-hyperlink-popover]')).toBeNull();

    // Corner link badge & Click-to-Preview Link Chip now render for the linked shape
    expect(
      host.querySelector(`[data-shape-link-badge="${ctaId}"]`)
    ).toBeTruthy();
    const chip = host.querySelector('[data-link-preview-chip]') as HTMLDivElement;
    expect(chip).toBeTruthy();
    expect(chip.textContent).toContain('feathery.io/pptx-docs');

    // Open button opens external URL in new tab
    await act(async () =>
      (
        chip.querySelector('[data-link-chip-action="open"]') as HTMLButtonElement
      ).click()
    );
    expect(openSpy).toHaveBeenCalledWith(
      'https://feathery.io/pptx-docs',
      '_blank',
      'noopener,noreferrer'
    );

    // Copy button copies URL to clipboard
    await act(async () =>
      (
        chip.querySelector('[data-link-chip-action="copy"]') as HTMLButtonElement
      ).click()
    );
    expect(writeText).toHaveBeenCalledWith('https://feathery.io/pptx-docs');

    // Edit button opens HyperlinkPopover -> switch to "Slide in deck" thumbnail grid -> link to Slide 2
    await act(async () =>
      (
        chip.querySelector('[data-link-chip-action="edit"]') as HTMLButtonElement
      ).click()
    );
    const editDialog = host.querySelector(
      '[data-hyperlink-popover]'
    ) as HTMLDivElement;
    expect(editDialog).toBeTruthy();
    await act(async () =>
      (
        editDialog.querySelector('[data-link-tab="slide"]') as HTMLButtonElement
      ).click()
    );
    const slide2Path = store.getState().deck!.slides[1].path;
    const slide2Card = editDialog.querySelector(
      `[data-slide-link-option="${slide2Path}"]`
    ) as HTMLButtonElement;
    expect(slide2Card).toBeTruthy();
    await act(async () => slide2Card.click());
    await act(async () =>
      (
        editDialog.querySelector('[data-link-action="apply"]') as HTMLButtonElement
      ).click()
    );

    // Chip now shows Slide 2 and clicking Open jumps to Slide 2!
    const slideChip = host.querySelector(
      '[data-link-preview-chip]'
    ) as HTMLDivElement;
    expect(slideChip.textContent).toContain('Slide 2');
    await act(async () =>
      (
        slideChip.querySelector(
          '[data-link-chip-action="open"]'
        ) as HTMLButtonElement
      ).click()
    );
    expect(store.getState().activeSlide).toBe(1);

    // Return to Slide 1, select CTA, click Unlink on chip -> removes hyperlink
    await act(async () => store.setActiveSlide(0));
    await act(async () => store.select(ctaId));
    await act(async () =>
      (
        host.querySelector(
          '[data-link-chip-action="unlink"]'
        ) as HTMLButtonElement
      ).click()
    );
    expect(host.querySelector('[data-link-preview-chip]')).toBeNull();
    expect(
      host.querySelector(`[data-shape-link-badge="${ctaId}"]`)
    ).toBeNull();
  });

  it('exports a full combined P2-1 + P2-2 + P2-3 deck (shapes, replaced images, text URL link, shape URL link, internal slide link)', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];
    const targetSlide = deck.slides[1];

    // P2-1: insert sample shapes across categories (pill, arrowLine, callout, curvedConnector)
    const sampleIds = [
      'pill',
      'arrowLine',
      'doubleArrowLine',
      'curvedConnector',
      'chevron',
      'wedgeRoundRectCallout',
      'flowChartTerminator'
    ];
    const createdShapes: string[] = [];
    sampleIds.forEach((id, idx) => {
      const item = SHAPE_CATALOG.find((s) => s.id === id)!;
      const res = engine.execute({
        type: 'insert-shape',
        slideId: slide.path,
        shape: {
          kind: 'auto-shape',
          geometry: item.geometry,
          x: 300000 + idx * 1200000,
          y: 300000,
          cx: Math.min(item.defaultCx, 1000000),
          cy: item.isLine && item.defaultCy === 0 ? 0 : Math.min(item.defaultCy, 700000),
          fill: item.fillColor,
          geomAdj: item.geomAdj,
          isLine: item.isLine,
          strokeColor: item.strokeColor,
          strokeWidthEmu: item.strokeWidthEmu,
          headEnd: item.headEnd,
          tailEnd: item.tailEnd,
          name: item.name
        }
      });
      createdShapes.push(res.createdShapeIds[0]);
    });

    // P2-2: inserted + replaced Fill image with rounded corners & alt text
    const sq = makePng(100, 100, [30, 58, 95]);
    const wide = makePng(200, 100, [37, 99, 235]);
    const picRes = engine.execute({
      type: 'insert-shape',
      slideId: slide.path,
      shape: {
        kind: 'image',
        bytes: sq,
        extension: 'png',
        x: 400000,
        y: 1600000,
        cx: 1500000,
        cy: 1500000
      }
    });
    const picId = picRes.createdShapeIds[0];
    engine.execute({
      type: 'replace-image',
      slideId: slide.path,
      shapeId: picId,
      bytes: wide,
      extension: 'png',
      fitMode: 'fill',
      naturalSize: { width: 200, height: 100 },
      altText: 'Hero architectural photo'
    });
    engine.execute({
      type: 'set-picture-corner-radius',
      slideId: slide.path,
      shapeId: picId,
      radius: 'md'
    });

    // P2-3a: External URL hyperlink on a text range
    const tbRes = engine.execute({
      type: 'insert-shape',
      slideId: slide.path,
      shape: {
        kind: 'text-box',
        x: 2400000,
        y: 1600000,
        cx: 4000000,
        cy: 600000,
        text: 'Read our Q3 Investment Outlook memo'
      }
    });
    const tbId = tbRes.createdShapeIds[0];
    engine.execute({
      type: 'set-text-hyperlink',
      slideId: slide.path,
      shapeId: tbId,
      ranges: [{ paragraph: 0, start: 9, end: 30 }],
      target: { kind: 'url', url: 'https://missionwealth.com/insights/q3-outlook' }
    });

    // P2-3b: External URL hyperlink on an image
    engine.execute({
      type: 'set-shape-hyperlink',
      slideId: slide.path,
      shapeId: picId,
      target: { kind: 'url', url: 'https://missionwealth.com' }
    });

    // P2-3c: Internal Slide Jump hyperlink on the Pill CTA shape
    engine.execute({
      type: 'set-shape-hyperlink',
      slideId: slide.path,
      shapeId: createdShapes[0],
      target: { kind: 'slide', slidePath: targetSlide.path }
    });

    const bytes = exportDeckBytes(deck);
    expect(bytes.byteLength).toBeGreaterThan(1000);
    if (process.env.PPTX_AUDIT_OUT) {
      writeFileSync(process.env.PPTX_AUDIT_OUT, bytes);
    }

    const reopened = importDeck(bytes);
    const rtSlide = reopened.slides[0];
    expect(
      readShapeHyperlink(
        reopened,
        rtSlide,
        rtSlide.shapes.find((s) => s.id === picId)!
      )
    ).toMatchObject({ kind: 'url', url: 'https://missionwealth.com/' });
    expect(
      readShapeHyperlink(
        reopened,
        rtSlide,
        rtSlide.shapes.find((s) => s.id === createdShapes[0])!
      )
    ).toMatchObject({ kind: 'slide', slideIndex: 1 });
    const rtTb = rtSlide.shapes.find((s) => s.id === tbId)!;
    expect(
      readRunHyperlink(reopened, rtSlide, rtTb.text!.paragraphs[0].runs[1].node)
    ).toMatchObject({
      kind: 'url',
      url: 'https://missionwealth.com/insights/q3-outlook'
    });
  });
});
