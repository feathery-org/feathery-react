import { readFileSync } from 'fs';
import { resolve } from 'path';
import { importDeck } from '../core/model/import';
import { deckToJSON } from '../core/model/json';
import { readShapeNode, refreshShapeText } from '../core/model/read';
import { renderSlideSvg } from '../core/render/svg';
import { onFontMetricsSettled } from '../core/render/fonts';
import { schemeColorHexAt } from '../core/render/color';
import {
  child,
  childrenOf,
  descendant,
  el,
  root,
  setAttr,
  tagOf
} from '../core/opc/xml';

it('carries DrawingML autofit, paragraph spacing, tabs, and field identity into JSON and SVG text', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/sample.pptx')))
  );
  const slideIndex = deck.slides.findIndex((slide) =>
    slide.shapes.some((shape) => shape.text)
  );
  const slide = deck.slides[slideIndex];
  const shape = slide.shapes.find((s) => s.text)!;
  const bodyPr = child(shape.text!.node, 'a:bodyPr')!;
  setAttr(bodyPr, 'anchor', 'b');
  const normal = child(bodyPr, 'a:normAutofit') || el('a:normAutofit');
  if (!child(bodyPr, 'a:normAutofit')) childrenOf(bodyPr).push(normal);
  setAttr(normal, 'fontScale', '80000');
  setAttr(normal, 'lnSpcReduction', '10000');
  const para = shape.text!.paragraphs[0].node;
  const pPr = child(para, 'a:pPr') || el('a:pPr');
  if (!child(para, 'a:pPr')) childrenOf(para).unshift(pPr);
  const line = child(pPr, 'a:lnSpc') || el('a:lnSpc');
  if (!child(pPr, 'a:lnSpc')) childrenOf(pPr).push(line);
  childrenOf(line).splice(
    0,
    childrenOf(line).length,
    el('a:spcPct', { val: '120000' })
  );
  const before = child(pPr, 'a:spcBef') || el('a:spcBef');
  if (!child(pPr, 'a:spcBef')) childrenOf(pPr).push(before);
  childrenOf(before).splice(
    0,
    childrenOf(before).length,
    el('a:spcPts', { val: '1200' })
  );
  const tabs = child(pPr, 'a:tabLst') || el('a:tabLst');
  if (!child(pPr, 'a:tabLst')) childrenOf(pPr).push(tabs);
  childrenOf(tabs).splice(
    0,
    childrenOf(tabs).length,
    el('a:tab', { pos: '914400', algn: 'ctr' })
  );
  const field = el('a:fld', { id: 'field-1', type: 'slidenum' }, [
    el('a:rPr', { lang: 'en-US' }),
    el('a:t', undefined, [{ '#text': '1' }])
  ]);
  const paraKids = childrenOf(para);
  const endIndex = paraKids.findIndex((node) => tagOf(node) === 'a:endParaRPr');
  paraKids.splice(endIndex < 0 ? paraKids.length : endIndex, 0, field);
  refreshShapeText(shape);

  const text = deckToJSON(deck).slides[slideIndex].shapes.find(
    (s) => s.id === shape.id
  )!.text!;
  expect(text.bodyPr.autofit).toEqual({
    type: 'normal',
    fontScalePct: 80,
    lineSpaceReductionPct: 10
  });
  expect(text.bodyPr.anchor).toBe('b');
  expect(text.paragraphs[0].props?.lineSpacing).toEqual({
    kind: 'percent',
    valPct: 120
  });
  expect(text.paragraphs[0].props?.spaceBefore).toEqual({
    kind: 'points',
    valPt: 12
  });
  expect(text.paragraphs[0].props?.tabs).toEqual([
    { posEMU: 914400, align: 'ctr' }
  ]);
  expect(text.paragraphs[0].runs.at(-1)).toMatchObject({
    node: 'field',
    id: 'field-1',
    fieldType: 'slidenum',
    text: '1'
  });

  const svg = renderSlideSvg(deck, slide);
  const group = svg.querySelector(`[data-shape-id="${shape.id}"]`)!;
  const content = group.querySelector('[data-textbody]') as HTMLElement;
  const firstPara = content.firstElementChild as HTMLElement;
  const firstRun = firstPara.querySelector(
    '[data-source-run="0"]'
  ) as HTMLElement;
  expect(content.style.justifyContent).toBe('flex-end');
  // 18pt * 0.8 font scale = 19.2px; line spacing 120% - 10% reduction = 1.1.
  // Percent spacing multiplies the ~1.2x natural line box, so 1.1 -> 1.2 * 1.1.
  const fontPx = ((18 * 96) / 72) * 0.8;
  const lineHeightPx = fontPx * 1.2 * 1.1;
  // Expanded spacing stays inside the line box, and the first paragraph's space before is dropped
  expect(
    Number.parseFloat(firstPara.style.lineHeight) *
      Number.parseFloat(firstPara.style.fontSize)
  ).toBeCloseTo(lineHeightPx);
  expect(Number.parseFloat(firstPara.style.marginTop)).toBeCloseTo(0);
  expect(Number.parseFloat(firstPara.style.marginBottom)).toBeCloseTo(0);
  expect(Number.parseFloat(firstRun.style.fontSize)).toBeCloseTo(
    (((shape.text!.paragraphs[0].runs[0].sizePt ?? 18) * 96) / 72) * 0.8
  );
  expect(
    group.querySelector('[contenteditable="false"][data-source-run]')
  ).not.toBeNull();
});

it('lets centered no-autofit text extend above and below its box unless vertical clipping is explicit', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/sample.pptx')))
  );
  const slide = deck.slides.find((s) => s.shapes.some((shape) => shape.text))!;
  const shape = slide.shapes.find((s) => s.text)!;
  const bodyPr = child(shape.text!.node, 'a:bodyPr')!;
  setAttr(bodyPr, 'anchor', 'ctr');
  setAttr(bodyPr, 'wrap', 'square');
  childrenOf(bodyPr).splice(0, childrenOf(bodyPr).length, el('a:noAutofit'));
  shape.xfrm!.cy = 100000; // shorter than the rendered line of text
  shape.text!.paragraphs[0].runs[0].text =
    'First line\nSecond line\nThird line';

  const renderedText = () => {
    const group = renderSlideSvg(deck, slide).querySelector(
      `[data-shape-id="${shape.id}"]`
    )!;
    return {
      fo: group.querySelector('foreignObject') as SVGForeignObjectElement,
      body: group.querySelector('[data-textbody]') as HTMLElement,
      para: group.querySelector('[data-textbody] > div') as HTMLElement
    };
  };
  const overflowing = renderedText();
  expect(overflowing.body.style.justifyContent).toBe('center');
  expect(overflowing.fo.style.overflow).toBe('visible');
  expect(overflowing.body.style.overflow).toBe('visible');
  expect(overflowing.para.style.flexShrink).toBe('0');
  expect(
    deckToJSON(deck)
      .slides.find((s) => s.path === slide.path)!
      .shapes.find((s) => s.id === shape.id)!.text!.bodyPr.autofit
  ).toEqual({ type: 'none' });

  setAttr(bodyPr, 'vertOverflow', 'clip');
  const clipped = renderedText();
  expect(clipped.fo.style.overflow).toBe('hidden');
  expect(clipped.body.style.overflow).toBe('hidden');
  expect(
    deckToJSON(deck)
      .slides.find((s) => s.path === slide.path)!
      .shapes.find((s) => s.id === shape.id)!.text!.bodyPr.verticalOverflow
  ).toBe('clip');
});

it('renders DrawingML hyperlinks as clickable anchors in SVG text', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/sample.pptx')))
  );
  const slide = deck.slides.find((candidate) =>
    candidate.shapes.some((shape) =>
      shape.text?.paragraphs.some((paragraph) => paragraph.runs.length)
    )
  )!;
  const shape = slide.shapes.find((candidate) =>
    candidate.text?.paragraphs.some((paragraph) => paragraph.runs.length)
  )!;
  const run = shape.text!.paragraphs.find((paragraph) => paragraph.runs.length)!
    .runs[0];
  const rPr = run.rPr || el('a:rPr');
  if (!run.rPr) childrenOf(run.node).unshift(rPr);
  childrenOf(rPr).unshift(
    el('a:solidFill', undefined, [el('a:srgbClr', { val: '000000' })])
  );
  const relationshipId = deck.pkg.addRelationship(
    slide.path,
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',
    'https://example.com/docs',
    true
  );
  childrenOf(rPr).push(
    el('a:hlinkClick', {
      'r:id': relationshipId,
      tooltip: 'Open documentation'
    })
  );
  refreshShapeText(shape);

  const link = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${shape.id}"] a[data-hyperlink]`
  ) as HTMLAnchorElement;
  expect(link).toBeTruthy();
  expect(link.getAttribute('href')).toBe('https://example.com/docs');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('title')).toBe('Open documentation');
  expect(link.textContent).toContain(run.text);
  const linkColor = () =>
    (
      renderSlideSvg(deck, slide).querySelector(
        `[data-shape-id="${shape.id}"] a[data-hyperlink] span`
      ) as HTMLElement
    ).style.color;
  const hex = schemeColorHexAt('hlink', deck.pkg, slide.path)!.replace('#', '');
  const themeLink = `rgb(${[0, 2, 4]
    .map((at) => parseInt(hex.slice(at, at + 2), 16))
    .join(', ')})`;
  expect(linkColor()).toBe(themeLink);
  const hyperlink = child(rPr, 'a:hlinkClick')!;
  childrenOf(hyperlink).push(
    el('a:extLst', undefined, [
      el('a:ext', { uri: '{A12FA001-AC4F-418D-AE19-62706E023703}' }, [
        el('ahyp:hlinkClr', { val: 'tx' })
      ])
    ])
  );
  refreshShapeText(shape);
  expect(linkColor()).not.toBe(themeLink);
});

it('stacks and loads metric clones for Microsoft fonts', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/sample.pptx')))
  );
  const slide = deck.slides.find((candidate) =>
    candidate.shapes.some((shape) =>
      shape.text?.paragraphs.some((paragraph) => paragraph.runs.length)
    )
  )!;
  const shape = slide.shapes.find((candidate) =>
    candidate.text?.paragraphs.some((paragraph) => paragraph.runs.length)
  )!;
  const run = shape.text!.paragraphs.find((paragraph) => paragraph.runs.length)!
    .runs[0];
  const rPr = run.rPr || el('a:rPr');
  if (!run.rPr) childrenOf(run.node).unshift(rPr);
  childrenOf(rPr).push(el('a:latin', { typeface: 'Calibri' }));
  refreshShapeText(shape);

  const span = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${shape.id}"] [data-textbody] [data-source-run="0"]`
  ) as HTMLElement;
  // The real face stays first so an installed Calibri still wins.
  expect(span.style.fontFamily).toContain('Calibri');
  expect(span.style.fontFamily).toContain('Carlito');
  // The clone is what gets requested from Google Fonts, never "Calibri".
  const links = Array.from(
    document.querySelectorAll('link[data-pptx-font]')
  ).map((l) => l.getAttribute('data-pptx-font'));
  expect(links).toContain('Carlito');
  expect(links).not.toContain('Calibri');

  // A font without a clone keeps the plain fallback stack.
  const latin = child(rPr, 'a:latin')!;
  setAttr(latin, 'typeface', 'Futura');
  refreshShapeText(shape);
  const plain = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${shape.id}"] [data-textbody] [data-source-run="0"]`
  ) as HTMLElement;
  expect(plain.style.fontFamily).toContain('Futura');
  expect(plain.style.fontFamily).not.toContain('Carlito');
});

it("sizes the paragraph strut from the paragraph's own lead run", () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/sample.pptx')))
  );
  const slide = deck.slides.find((candidate) =>
    candidate.shapes.some((shape) =>
      shape.text?.paragraphs.some((paragraph) => paragraph.runs.length)
    )
  )!;
  const shape = slide.shapes.find((candidate) =>
    candidate.text?.paragraphs.some((paragraph) => paragraph.runs.length)
  )!;
  const run = shape.text!.paragraphs.find((paragraph) => paragraph.runs.length)!
    .runs[0];
  const rPr = run.rPr || el('a:rPr');
  if (!run.rPr) childrenOf(run.node).unshift(rPr);
  setAttr(rPr, 'sz', '800'); // 8pt chip text, well under the 16px app default
  childrenOf(rPr).push(el('a:latin', { typeface: 'Urbanist' }));
  refreshShapeText(shape);

  const para = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${shape.id}"] [data-textbody] div[data-source-paragraph]`
  ) as HTMLElement;
  // Without an explicit font, line-height:1 would size the line box's strut
  // from the inherited host font (16px), sinking sub-16px text below where
  // PowerPoint draws it.
  expect(Number.parseFloat(para.style.fontSize)).toBeCloseTo((8 * 96) / 72);
  expect(para.style.fontFamily).toContain('Urbanist');
});

it('notifies subscribers when webfonts finish loading', () => {
  const listeners: Record<string, () => void> = {};
  (document as any).fonts = {
    addEventListener: (type: string, cb: () => void) => {
      listeners[type] = cb;
    }
  };
  const seen: number[] = [];
  const off = onFontMetricsSettled(() => seen.push(1));
  listeners.loadingdone?.();
  expect(seen).toHaveLength(1);
  off();
  listeners.loadingdone?.();
  expect(seen).toHaveLength(1);
  delete (document as any).fonts;
});

it('inherits a:bodyPr insets and anchor from layout placeholders and applies rPr/@spc letter-spacing', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/sample.pptx')))
  );
  const slide = deck.slides[0];
  const layoutPath = deck.pkg.layoutFor(slide.path)!;
  const layoutTree = deck.pkg.tree(layoutPath);
  const layoutSpTree = descendant(root(layoutTree), 'p:spTree')!;

  // Add a custom placeholder idx="13" on the layout with zero insets and anchor="ctr"
  childrenOf(layoutSpTree).push(
    el('p:sp', undefined, [
      el('p:nvSpPr', undefined, [
        el('p:cNvPr', { id: '501', name: 'Layout Header' }),
        el('p:cNvSpPr'),
        el('p:nvPr', undefined, [el('p:ph', { idx: '13' })])
      ]),
      el('p:spPr', undefined, [
        el('a:xfrm', undefined, [
          el('a:off', { x: '474971', y: '464401' }),
          el('a:ext', { cx: '1849129', cy: '164242' })
        ])
      ]),
      el('p:txBody', undefined, [
        el('a:bodyPr', { lIns: '0', tIns: '0', rIns: '0', bIns: '0', anchor: 'ctr' }),
        el('a:lstStyle')
      ])
    ])
  );

  // Add a slide placeholder idx="13" with an empty <a:bodyPr/> and tracked run (spc="-30")
  const spNode = el('p:sp', undefined, [
    el('p:nvSpPr', undefined, [
      el('p:cNvPr', { id: '502', name: 'Slide Header' }),
      el('p:cNvSpPr'),
      el('p:nvPr', undefined, [el('p:ph', { idx: '13' })])
    ]),
    el('p:spPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '474971', y: '464401' }),
        el('a:ext', { cx: '1849129', cy: '164242' })
      ])
    ]),
    el('p:txBody', undefined, [
      el('a:bodyPr'),
      el('a:lstStyle'),
      el('a:p', undefined, [
        el('a:r', undefined, [
          el('a:rPr', { lang: 'en-US', sz: '900', spc: '-30' }),
          el('a:t', undefined, [{ '#text': 'HEALTH AND WELLNESS BENEFITS' }])
        ])
      ])
    ])
  ]);
  const shape = readShapeNode(spNode)!;
  slide.shapes.push(shape);

  const svg = renderSlideSvg(deck, slide);
  const textBody = svg.querySelector(
    `[data-shape-id="502"] [data-textbody]`
  ) as HTMLElement;
  expect(textBody.style.padding).toBe('0px 0px 0px 0px');
  expect(textBody.style.justifyContent).toBe('center');

  const runSpan = svg.querySelector(
    `[data-shape-id="502"] [data-source-run="0"]`
  ) as HTMLElement;
  // spc="-30" => -0.3pt => -0.4px at 96dpi
  expect(Number.parseFloat(runSpan.style.letterSpacing)).toBeCloseTo(
    (-0.3 * 96) / 72,
    3
  );
});
