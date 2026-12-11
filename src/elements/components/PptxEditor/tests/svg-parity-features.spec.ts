import { strToU8 } from 'fflate';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  addAutoShape,
  addTextBox,
  insertImage,
  insertTable,
  readPictureCrop,
  setParagraphBullet,
  setPictureCrop,
  setTableCellRangeAlign,
  setTableCellText,
  setTextStyle
} from '../core/model/edit';
import { exportDeckBytes } from '../core/model/export';
import { importDeck } from '../core/model/import';
import { deckToJSON } from '../core/model/json';
import {
  renderSlideSvg,
  autoNumberGlyph,
  bulletGlyph
} from '../core/render/svg';
import { setPresentationSize } from '../core/model/slideSize';
import {
  child,
  childrenOf,
  descendant,
  el,
  getAttr,
  root as xmlRoot,
  setAttr
} from '../core/opc/xml';
import { tableCell } from '../core/model/table';
import { readShapeNode } from '../core/model/read';
import { applySlideJSON } from '../core/model/applyJson';

const fixture = () =>
  importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/sample.pptx')))
  );
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  ),
  (value) => value.charCodeAt(0)
);

it('renders and serializes highlight, superscript, and subscript run formatting', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const shape = addTextBox(
    deck,
    slide,
    100000,
    100000,
    2000000,
    500000,
    'Marked'
  );
  setTextStyle(deck, slide, shape, { highlight: 'F7B801', baselinePct: 30 });
  const span = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${shape.id}"] [data-source-run]`
  ) as HTMLElement;
  // Highlight paints as a gradient band clamped to the line box (so wrapped
  // lines don't overlap at our tight line spacing), carrying the same color.
  // (jsdom's CSSOM can't parse linear-gradient, so read the raw style string.)
  const runCss = (span.getAttribute('style') || '').toLowerCase();
  expect(runCss).toContain('linear-gradient(#f7b801,#f7b801)');
  expect(runCss).toContain('background-size:100% calc(1lh - 0.06em)');
  expect(span.style.verticalAlign).toBe('30%');
  const run = deckToJSON(deck).slides[0].shapes.find(
    (candidate) => candidate.id === shape.id
  )!.text!.paragraphs[0].runs[0];
  expect(run).toMatchObject({ highlight: '#F7B801', baselinePct: 30 });
  setTextStyle(deck, slide, shape, { baselinePct: -40 });
  expect(
    (
      renderSlideSvg(deck, slide).querySelector(
        `[data-shape-id="${shape.id}"] [data-source-run]`
      ) as HTMLElement
    ).style.verticalAlign
  ).toBe('-40%');
});

it('renders theme-based run highlights after import and preserves them on export', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const shape = addTextBox(
    deck,
    slide,
    100000,
    100000,
    2000000,
    500000,
    'Accountable'
  );
  const run = shape.text!.paragraphs[0].runs[0];
  childrenOf(run.rPr!).push(
    el('a:highlight', undefined, [el('a:schemeClr', { val: 'accent1' })])
  );
  // Re-import through the real package reader, matching Google Slides exports.
  const imported = importDeck(exportDeckBytes(deck));
  const rendered = renderSlideSvg(imported, imported.slides[0]);
  const span = Array.from(rendered.querySelectorAll('[data-source-run]')).find(
    (node) => node.textContent === 'Accountable'
  ) as HTMLElement;
  expect((span.getAttribute('style') || '').toLowerCase()).toContain(
    'linear-gradient(#00a2ff,#00a2ff)'
  );
  const reopened = importDeck(exportDeckBytes(imported));
  const restored = reopened.slides[0].shapes.find(
    (node) => node.id === shape.id
  )!;
  expect(
    child(
      child(restored.text!.paragraphs[0].runs[0].rPr!, 'a:highlight')!,
      'a:schemeClr'
    )
  ).toBeDefined();
});

it("sizes unsized text from the text box's own list style before the master's", () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const shape = addTextBox(
    deck,
    slide,
    100000,
    100000,
    2000000,
    500000,
    'Small'
  );
  const lstStyle = descendant(shape.node, 'a:lstStyle')!;
  lstStyle['a:lstStyle'] = [
    el('a:lvl1pPr', undefined, [el('a:defRPr', { sz: '1000' })])
  ];
  delete descendant(shape.node, 'a:rPr')![':@']!['@_sz'];
  shape.text = readShapeNode(shape.node)!.text;
  const span = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${shape.id}"] [data-source-run]`
  ) as HTMLElement;
  expect(parseFloat(span.style.fontSize)).toBeCloseTo((10 * 96) / 72, 1);
});

it('supports arrow, dash, lower-alpha, and lower-roman bullets', () => {
  expect(bulletGlyph('➤', undefined)).toBe('➤');
  expect(bulletGlyph('–', undefined)).toBe('–');
  expect(autoNumberGlyph(2, 'alphaLcParenR')).toBe('b)');
  expect(autoNumberGlyph(4, 'romanLcPeriod')).toBe('iv.');
  const deck = fixture();
  const slide = deck.slides[0];
  const shape = addTextBox(
    deck,
    slide,
    100000,
    100000,
    2000000,
    500000,
    'Alpha'
  );
  setParagraphBullet(deck, slide, shape, {
    kind: 'autoNum',
    scheme: 'alphaLcParenR',
    startAt: 1
  });
  expect(
    renderSlideSvg(deck, slide).querySelector('[data-bullet]')?.textContent
  ).toContain('a)');
  expect(
    deckToJSON(deck).slides[0].shapes.find(
      (candidate) => candidate.id === shape.id
    )!.text!.paragraphs[0].bullet
  ).toMatchObject({ scheme: 'alphaLcParenR', startAt: 1 });
});

it('aligns selected table cells horizontally and vertically and exposes it in JSON', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const table = insertTable(deck, slide, 1, 1, 100000, 100000, 1500000, 600000);
  setTableCellRangeAlign(
    deck,
    slide,
    table,
    { startRow: 0, endRow: 0, startCol: 0, endCol: 0 },
    'ctr',
    'b'
  );
  const cell = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${table.id}"] [data-table-cell]`
  ) as HTMLElement;
  expect(cell.style.textAlign).toBe('center');
  expect(cell.style.justifyContent).toBe('flex-end');
  expect(
    deckToJSON(deck).slides[0].shapes.find((shape) => shape.id === table.id)!
      .table!.rows[0].cells[0]
  ).toMatchObject({ align: 'ctr', verticalAlign: 'b' });
});

it("keeps a table cell's vertical alignment on the cell, where PowerPoint reads it", () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const table = insertTable(deck, slide, 1, 2, 100000, 100000, 1500000, 600000);
  setAttr(child(tableCell(table, 0, 0)!, 'a:tcPr')!, 'anchor', 'ctr');
  setTableCellRangeAlign(
    deck,
    slide,
    table,
    { startRow: 0, endRow: 0, startCol: 1, endCol: 1 },
    undefined,
    'b'
  );
  const cells = renderSlideSvg(deck, slide).querySelectorAll(
    `[data-shape-id="${table.id}"] [data-table-cell]`
  ) as NodeListOf<HTMLElement>;
  expect(cells[0].style.justifyContent).toBe('center');
  expect(getAttr(child(tableCell(table, 0, 1)!, 'a:tcPr')!, 'anchor')).toBe(
    'b'
  );
});

it('spaces paragraphs by the space their list style inherits', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const shape = addTextBox(deck, slide, 0, 0, 2000000, 900000, 'One');
  const body = child(shape.node, 'p:txBody')!;
  childrenOf(body).push(JSON.parse(JSON.stringify(child(body, 'a:p'))));
  shape.text = readShapeNode(shape.node)!.text;
  descendant(shape.node, 'a:lstStyle')!['a:lstStyle'] = [
    el('a:lvl1pPr', undefined, [
      el('a:spcAft', undefined, [el('a:spcPts', { val: '1200' })])
    ])
  ];
  const paragraph = renderSlideSvg(deck, slide).querySelector(
    `[data-shape-id="${shape.id}"] [data-source-paragraph="0"]`
  ) as HTMLElement;
  expect(parseFloat(paragraph.style.marginBottom)).toBeGreaterThan(10);
});

it('draws a table cell border in its theme colour', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const table = insertTable(deck, slide, 1, 1, 0, 0, 1500000, 600000);
  const tcPr = child(tableCell(table, 0, 0)!, 'a:tcPr')!;
  childrenOf(tcPr).unshift(
    el('a:lnL', { w: '12700' }, [
      el('a:solidFill', undefined, [el('a:schemeClr', { val: 'bg1' })])
    ])
  );
  const strokes = [
    ...renderSlideSvg(deck, slide).querySelectorAll(
      `[data-shape-id="${table.id}"] line`
    )
  ].map((line) => line.getAttribute('stroke')?.toUpperCase());
  expect(strokes).toContain('#FFFFFF');
});

it('draws bullets in table cells and keeps them when a cell is retyped', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const table = insertTable(deck, slide, 1, 1, 0, 0, 1500000, 600000);
  setTableCellText(deck, slide, table, 0, 0, 'Eligible?');
  const paragraph = descendant(tableCell(table, 0, 0)!, 'a:p')!;
  childrenOf(paragraph).unshift(
    el('a:pPr', { marL: '117475', indent: '-117475' }, [
      el('a:buChar', { char: '-' })
    ])
  );
  const marker = () =>
    renderSlideSvg(deck, slide).querySelector(
      `[data-shape-id="${table.id}"] [data-table-cell] [data-bullet]`
    );
  expect(marker()?.textContent).toContain('-');
  setTableCellText(deck, slide, table, 0, 0, 'Covered?');
  expect(marker()?.textContent).toContain('-');
});

it('shows a picture PowerPoint saved only as SVG', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const picture = insertImage(
    deck,
    slide,
    strToU8('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    'svg',
    0,
    0,
    100000,
    100000
  );
  const blip = descendant(picture.node, 'a:blip')!;
  const relationship = getAttr(blip, 'r:embed')!;
  delete blip[':@'];
  blip['a:blip'] = [
    el('a:extLst', undefined, [
      el('a:ext', { uri: '{96DAC541-7B7A-43D3-8B79-37D633B846F1}' }, [
        el('asvg:svgBlip', { 'r:embed': relationship })
      ])
    ])
  ];
  const original = URL.createObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:svg');
  try {
    const reopened = importDeck(exportDeckBytes(deck));
    const shown = reopened.slides[0].shapes.find(
      (shape) => shape.id === picture.id
    );
    expect(shown?.imageSrc).toBe('blob:svg');
  } finally {
    URL.createObjectURL = original;
  }
});

it('shows a picture PowerPoint saved only as SVG inside a group', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const picture = insertImage(
    deck,
    slide,
    strToU8('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    'svg',
    0,
    0,
    100000,
    100000
  );
  const blip = descendant(picture.node, 'a:blip')!;
  const relationship = getAttr(blip, 'r:embed')!;
  delete blip[':@'];
  blip['a:blip'] = [
    el('a:extLst', undefined, [
      el('a:ext', { uri: '{96DAC541-7B7A-43D3-8B79-37D633B846F1}' }, [
        el('asvg:svgBlip', { 'r:embed': relationship })
      ])
    ])
  ];
  const spTree = slide.raw
    .map((node) => descendant(node, 'p:spTree'))
    .find(Boolean)!;
  const tree = childrenOf(spTree);
  const box = el('a:xfrm', undefined, [
    el('a:off', { x: '0', y: '0' }),
    el('a:ext', { cx: '100000', cy: '100000' }),
    el('a:chOff', { x: '0', y: '0' }),
    el('a:chExt', { cx: '100000', cy: '100000' })
  ]);
  tree.splice(
    tree.indexOf(picture.node),
    1,
    el('p:grpSp', undefined, [
      el('p:nvGrpSpPr', undefined, [
        el('p:cNvPr', { id: '900', name: 'Group' }),
        el('p:cNvGrpSpPr'),
        el('p:nvPr')
      ]),
      el('p:grpSpPr', undefined, [box]),
      picture.node
    ])
  );
  const original = URL.createObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:svg');
  try {
    const reopened = importDeck(exportDeckBytes(deck));
    const svg = renderSlideSvg(reopened, reopened.slides[0]);
    expect(svg.outerHTML).toContain('blob:svg');
  } finally {
    URL.createObjectURL = original;
  }
});

it('renders and round-trips an A4 presentation size through JSON and PPTX', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  setPresentationSize(deck, 10689336, 7560072);
  expect(renderSlideSvg(deck, slide).getAttribute('viewBox')).toBe(
    '0 0 10689336 7560072'
  );
  const json = deckToJSON(deck);
  expect(json.sizeEMU).toEqual({ cx: 10689336, cy: 7560072 });
  expect(json.slides[0].sizeEMU).toEqual({ cx: 10689336, cy: 7560072 });
  expect(importDeck(exportDeckBytes(deck)).size).toEqual({
    cx: 10689336,
    cy: 7560072
  });
});

it('renders preset geometry, line styles, shadows, and nested groups and exposes their hierarchy in JSON', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const arrow = addAutoShape(
    deck,
    slide,
    'rightArrow',
    100000,
    100000,
    1200000,
    500000,
    'FF6B4A'
  );
  const spPr = arrow.spPr!;
  childrenOf(spPr).push(
    el('a:ln', { w: '25400' }, [
      el('a:solidFill', undefined, [el('a:srgbClr', { val: '1E2761' })]),
      el('a:prstDash', { val: 'lgDash' }),
      el('a:headEnd', { type: 'oval' }),
      el('a:tailEnd', { type: 'triangle' })
    ]),
    el('a:effectLst', undefined, [
      el('a:outerShdw', { blurRad: '50000', dist: '40000', dir: '2700000' }, [
        el('a:srgbClr', { val: '000000' }, [el('a:alpha', { val: '35000' })])
      ])
    ])
  );

  const childShape = addAutoShape(
    deck,
    slide,
    'star5',
    0,
    0,
    500000,
    500000,
    '7B8FD4'
  );
  const childIndex = slide.shapes.indexOf(childShape);
  slide.shapes.splice(childIndex, 1);
  const rawIndex = childrenOf(slide.spTree).indexOf(childShape.node);
  childrenOf(slide.spTree).splice(rawIndex, 1);
  const groupNode = el('p:grpSp', undefined, [
    el('p:nvGrpSpPr', undefined, [
      el('p:cNvPr', { id: '900', name: 'Nested shapes' }),
      el('p:cNvGrpSpPr'),
      el('p:nvPr')
    ]),
    el('p:grpSpPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '1500000', y: '100000' }),
        el('a:ext', { cx: '1000000', cy: '1000000' }),
        el('a:chOff', { x: '0', y: '0' }),
        el('a:chExt', { cx: '500000', cy: '500000' })
      ])
    ]),
    childShape.node
  ]);
  const group = readShapeNode(groupNode)!;
  childrenOf(slide.spTree).push(groupNode);
  slide.shapes.push(group);

  const svg = renderSlideSvg(deck, slide);
  const arrowGeometry = svg.querySelector(
    `[data-shape-id="${arrow.id}"] polygon`
  )!;
  expect(arrowGeometry.getAttribute('stroke-dasharray')).toBeTruthy();
  expect(arrowGeometry.getAttribute('marker-start')).toContain('line-');
  expect(arrowGeometry.getAttribute('marker-end')).toContain('line-');
  expect(arrowGeometry.getAttribute('filter')).toContain('shadow-');
  expect(
    svg.querySelector(
      `[data-shape-id="${group.id}"] [data-shape-id="${childShape.id}"] polygon`
    )
  ).toBeTruthy();

  const json = deckToJSON(deck).slides[0].shapes;
  expect(json.find((shape) => shape.id === arrow.id)?.style).toMatchObject({
    line: { dash: 'lgDash', head: 'oval', tail: 'triangle' },
    outerShadow: { color: '#000000', opacityPct: 35 }
  });
  expect(
    json.find((shape) => shape.id === group.id)?.children?.[0]
  ).toMatchObject({ geom: 'star5' });
});

it('renders donut/cube geometry, shape transparency, and circular picture crops', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const donut = addAutoShape(
    deck,
    slide,
    'donut',
    100000,
    100000,
    800000,
    800000,
    'CADCFC'
  );
  const cube = addAutoShape(
    deck,
    slide,
    'cube',
    1000000,
    100000,
    800000,
    800000,
    'EEF3FD'
  );
  const translucent = addAutoShape(
    deck,
    slide,
    'roundRect',
    1900000,
    100000,
    800000,
    800000,
    '1E2761'
  );
  const translucentFill = child(translucent.spPr!, 'a:solidFill')!;
  childrenOf(child(translucentFill, 'a:srgbClr')!).push(
    el('a:alpha', { val: '25000' })
  );

  const picture = insertImage(
    deck,
    slide,
    PNG,
    'png',
    2800000,
    100000,
    800000,
    800000
  );
  picture.imageSrc =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  setPictureCrop(deck, slide, picture, {
    clipGeometry: 'ellipse',
    cropPct: { left: 10, top: 5, right: 20, bottom: 15 }
  });
  expect(readPictureCrop(picture)).toEqual({
    clipGeometry: 'ellipse',
    cropPct: { left: 10, top: 5, right: 20, bottom: 15 }
  });

  const svg = renderSlideSvg(deck, slide);
  const donutPath = svg.querySelector(`[data-shape-id="${donut.id}"] path`)!;
  expect(donutPath.getAttribute('d')!.match(/ A /g) || []).toHaveLength(4);
  expect(donutPath.getAttribute('fill-rule')).toBe('evenodd');
  expect(
    svg.querySelector(`[data-shape-id="${cube.id}"] path`)?.getAttribute('d')
  ).toContain('200000 0');
  expect(
    svg
      .querySelector(`[data-shape-id="${translucent.id}"] rect`)
      ?.getAttribute('fill-opacity')
  ).toBe('0.25');
  const image = svg.querySelector(`[data-shape-id="${picture.id}"] image`)!;
  expect(image.parentElement?.getAttribute('clip-path')).toContain(
    'picture-clip-'
  );
  expect(
    svg.querySelector(
      `clipPath[id$="picture-clip-${picture.id}-${slide.shapes.indexOf(
        picture
      )}"] ellipse`
    )
  ).toBeTruthy();
  expect(Number(image.getAttribute('x'))).toBeLessThan(0);

  const json = deckToJSON(deck).slides[0].shapes;
  expect(
    json.find((shape) => shape.id === translucent.id)?.style?.fill.opacityPct
  ).toBe(25);
  expect(json.find((shape) => shape.id === picture.id)?.picture).toMatchObject({
    clipGeometry: 'ellipse',
    cropPct: { left: 10, top: 5, right: 20, bottom: 15 }
  });
  const draft = JSON.parse(JSON.stringify(deckToJSON(deck).slides[0]));
  const editedPicture = draft.shapes.find(
    (shape: { id: string }) => shape.id === picture.id
  ).picture;
  editedPicture.cropPct = { left: 15, top: 10, right: 25, bottom: 20 };
  editedPicture.clipGeometry = 'rect';
  expect(applySlideJSON(deck, slide, draft).shapeIds).toContain(picture.id);
  expect(readPictureCrop(picture)).toEqual({
    clipGeometry: 'rect',
    cropPct: { left: 15, top: 10, right: 25, bottom: 20 }
  });
  const savedPicture = importDeck(exportDeckBytes(deck)).slides[0].shapes.find(
    (shape) => shape.id === picture.id
  )!;
  expect(readPictureCrop(savedPicture)).toEqual({
    clipGeometry: 'rect',
    cropPct: { left: 15, top: 10, right: 25, bottom: 20 }
  });
});

it('renders negative a:srcRect out-cropping and a:fillRect without stretching the image', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const cx = 6858235;
  const cy = 1868059;
  const picture = insertImage(deck, slide, PNG, 'png', 0, 0, cx, cy);
  picture.imageSrc =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  // Exact Baldwin Slide 11 Picture 6 out-cropping values (l = -124.482%, r = 14.027%)
  setPictureCrop(deck, slide, picture, {
    clipGeometry: 'rect',
    cropPct: { left: -124.482, top: -5.625, right: 14.027, bottom: 6.238 }
  });
  expect(readPictureCrop(picture).cropPct).toEqual({
    left: -124.482,
    top: -5.625,
    right: 14.027,
    bottom: 6.238
  });

  const svg = renderSlideSvg(deck, slide);
  const image = svg.querySelector(`[data-shape-id="${picture.id}"] image`)!;
  const visibleW = 1 - -1.24482 - 0.14027;
  const visibleH = 1 - -0.05625 - 0.06238;
  const expectedW = cx / visibleW;
  const expectedH = cy / visibleH;
  const expectedX = (-cx * -1.24482) / visibleW;
  const expectedY = (-cy * -0.05625) / visibleH;

  expect(Number(image.getAttribute('width'))).toBeCloseTo(expectedW, 1);
  expect(Number(image.getAttribute('height'))).toBeCloseTo(expectedH, 1);
  expect(Number(image.getAttribute('x'))).toBeCloseTo(expectedX, 1);
  expect(Number(image.getAttribute('y'))).toBeCloseTo(expectedY, 1);
  // Natural 784x452 ratio is ~1.7345; rendered width/height must match (not 3.67x)
  expect(
    Number(image.getAttribute('width')) / Number(image.getAttribute('height'))
  ).toBeCloseTo(1.734, 2);

  // Also verify a:stretch/a:fillRect offsets map the source into the destination sub-box
  const fillPic = insertImage(deck, slide, PNG, 'png', 0, 0, 1000, 500);
  fillPic.imageSrc = picture.imageSrc;
  const blipFill = child(fillPic.node, 'p:blipFill')!;
  const fillRect = child(child(blipFill, 'a:stretch')!, 'a:fillRect')!;
  setAttr(fillRect, 'l', '-25000');
  setAttr(fillRect, 'r', '-25000');
  setAttr(fillRect, 't', '10000');
  setAttr(fillRect, 'b', '10000');
  const svg2 = renderSlideSvg(deck, slide);
  const img2 = svg2.querySelector(`[data-shape-id="${fillPic.id}"] image`)!;
  expect(Number(img2.getAttribute('x'))).toBeCloseTo(-250, 1);
  expect(Number(img2.getAttribute('width'))).toBeCloseTo(1500, 1);
  expect(Number(img2.getAttribute('y'))).toBeCloseTo(50, 1);
  expect(Number(img2.getAttribute('height'))).toBeCloseTo(400, 1);
});

it('renders a:blipFill (including asvg:svgBlip and a:fillRect) on p:sp shapes and p:style a:lnRef strokes', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  // Add an image part + rel on slide
  const imgPart = 'ppt/media/shape-fill-test.png';
  deck.pkg.setBinaryPart(imgPart, PNG);
  const rId = deck.pkg.addRelationship(
    slide.path,
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
    '../media/shape-fill-test.png'
  );
  // Create a Freeform p:sp with a:blipFill + negative a:fillRect
  const shape = addAutoShape(
    deck,
    slide,
    'rect',
    100000,
    100000,
    1000000,
    500000
  );
  const spPr = shape.spPr!;
  const fillIdx = childrenOf(spPr).findIndex((c) =>
    ['a:solidFill', 'a:noFill', 'a:gradFill'].includes(Object.keys(c)[0])
  );
  if (fillIdx >= 0) childrenOf(spPr).splice(fillIdx, 1);
  childrenOf(spPr).push(
    el('a:blipFill', undefined, [
      el('a:blip', { 'r:embed': rId }),
      el('a:stretch', undefined, [
        el('a:fillRect', { l: '-25000', r: '-25000' })
      ])
    ])
  );

  // Also add a connector with a:ln (no child solidFill) inheriting color from p:style/a:lnRef
  const cxnNode = el('p:cxnSp', undefined, [
    el('p:nvCxnSpPr', undefined, [
      el('p:cNvPr', { id: '999', name: 'Connector 999' }),
      el('p:cNvCxnSpPr'),
      el('p:nvPr')
    ]),
    el('p:spPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '100000', y: '700000' }),
        el('a:ext', { cx: '1000000', cy: '0' })
      ]),
      el('a:prstGeom', { prst: 'line' }, [el('a:avLst')]),
      el('a:ln', { w: '22225' })
    ]),
    el('p:style', undefined, [
      el('a:lnRef', { idx: '1' }, [el('a:srgbClr', { val: '156082' })])
    ])
  ]);
  slide.shapes.push(readShapeNode(cxnNode)!);

  const origCreateUrl = URL.createObjectURL;
  URL.createObjectURL = () => 'blob:shape-fill-test';
  try {
    const svg = renderSlideSvg(deck, slide);
    const spImage = svg.querySelector(
      `[data-shape-id="${shape.id}"] image`
    );
    expect(spImage).toBeTruthy();
    expect(spImage!.getAttribute('href')).toBe('blob:shape-fill-test');
    expect(Number(spImage!.getAttribute('x'))).toBeCloseTo(-250000, 1);
    expect(Number(spImage!.getAttribute('width'))).toBeCloseTo(1500000, 1);

    const cxnLine = svg.querySelector('[data-shape-id="999"] line');
    expect(cxnLine).toBeTruthy();
    expect(cxnLine!.getAttribute('stroke')).toBe('#156082');
  } finally {
    URL.createObjectURL = origCreateUrl;
  }
});

it('resolves prstClr outerShdw alpha, inherits grpFill from parent group, and maps non-uniform group children without stretching', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const groupNode = el('p:grpSp', undefined, [
    el('p:nvGrpSpPr', undefined, [
      el('p:cNvPr', { id: '950', name: 'Card Group' }),
      el('p:cNvGrpSpPr'),
      el('p:nvPr')
    ]),
    el('p:grpSpPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '1000000', y: '1000000' }),
        el('a:ext', { cx: '3600000', cy: '2400000' }),
        el('a:chOff', { x: '500000', y: '500000' }),
        el('a:chExt', { cx: '2600000', cy: '2700000' })
      ]),
      el('a:solidFill', undefined, [el('a:srgbClr', { val: 'FFFFFF' })])
    ]),
    el('p:sp', undefined, [
      el('p:nvSpPr', undefined, [
        el('p:cNvPr', { id: '951', name: 'Card Background' }),
        el('p:cNvSpPr'),
        el('p:nvPr')
      ]),
      el('p:spPr', undefined, [
        el('a:xfrm', undefined, [
          el('a:off', { x: '500000', y: '500000' }),
          el('a:ext', { cx: '2600000', cy: '2700000' })
        ]),
        el('a:prstGeom', { prst: 'roundRect' }, [el('a:avLst')]),
        el('a:grpFill'),
        el('a:effectLst', undefined, [
          el(
            'a:outerShdw',
            { blurRad: '88900', sx: '102000', sy: '102000', algn: 'ctr' },
            [
              el('a:prstClr', { val: 'black' }, [
                el('a:alpha', { val: '15000' })
              ])
            ]
          )
        ])
      ])
    ])
  ]);
  const group = readShapeNode(groupNode)!;
  slide.shapes.push(group);

  const svg = renderSlideSvg(deck, slide);
  const groupEl = svg.querySelector('[data-shape-id="950"]')!;
  const contentG = groupEl.firstElementChild!;
  expect(contentG.getAttribute('transform')).toBeNull();

  const cardRect = svg.querySelector('[data-shape-id="951"] rect')!;
  expect(cardRect.getAttribute('fill')).toBe('#ffffff');
  expect(Number(cardRect.getAttribute('width'))).toBeCloseTo(3600000, 0);
  expect(Number(cardRect.getAttribute('height'))).toBeCloseTo(2400000, 0);

  const filterAttr = cardRect.getAttribute('filter') || '';
  const filterId = filterAttr.match(/url\(#([^)]+)\)/)?.[1];
  expect(filterId).toBeTruthy();
  const drop = svg.querySelector(`[id="${filterId}"] feDropShadow`)!;
  expect(drop.getAttribute('flood-color')).toBe('#000000');
  expect(Number(drop.getAttribute('flood-opacity'))).toBeCloseTo(0.15, 4);
});

it('scales table grid columns and row heights when rendered inside a scaled group', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const groupNode = el('p:grpSp', undefined, [
    el('p:nvGrpSpPr', undefined, [
      el('p:cNvPr', { id: '980', name: 'Scaled Table Group' }),
      el('p:cNvGrpSpPr'),
      el('p:nvPr')
    ]),
    el('p:grpSpPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '0', y: '0' }),
        el('a:ext', { cx: '3657600', cy: '1828800' }),
        el('a:chOff', { x: '0', y: '0' }),
        el('a:chExt', { cx: '1828800', cy: '914400' })
      ])
    ]),
    el('p:graphicFrame', undefined, [
      el('p:nvGraphicFramePr', undefined, [
        el('p:cNvPr', { id: '981', name: 'Grouped Table' }),
        el('p:cNvGraphicFramePr'),
        el('p:nvPr')
      ]),
      el('p:xfrm', undefined, [
        el('a:off', { x: '0', y: '0' }),
        el('a:ext', { cx: '1828800', cy: '914400' })
      ]),
      el('a:graphic', undefined, [
        el(
          'a:graphicData',
          { uri: 'http://schemas.openxmlformats.org/drawingml/2006/table' },
          [
            el('a:tbl', undefined, [
              el('a:tblPr'),
              el('a:tblGrid', undefined, [
                el('a:gridCol', { w: '914400' }),
                el('a:gridCol', { w: '914400' })
              ]),
              el('a:tr', { h: '457200' }, [
                el('a:tc', undefined, [
                  el('a:txBody', undefined, [el('a:bodyPr'), el('a:p')]),
                  el('a:tcPr')
                ]),
                el('a:tc', undefined, [
                  el('a:txBody', undefined, [el('a:bodyPr'), el('a:p')]),
                  el('a:tcPr')
                ])
              ])
            ])
          ]
        )
      ])
    ])
  ]);
  slide.shapes.push(readShapeNode(groupNode)!);

  const svg = renderSlideSvg(deck, slide);
  const cellRects = [
    ...svg.querySelectorAll('[data-shape-id="981"] [data-table-cell-bg]')
  ];
  expect(cellRects).toHaveLength(2);
  expect(Number(cellRects[0].getAttribute('width'))).toBeCloseTo(1828800, 0);
  expect(Number(cellRects[0].getAttribute('height'))).toBeCloseTo(914400, 0);
  expect(Number(cellRects[1].getAttribute('x'))).toBeCloseTo(1828800, 0);
});

it('resolves inherited placeholder a:blipFill r:embed against the declaring layout part rather than the slide part', () => {
  const deck = fixture();
  const slide = deck.slides[0];
  const layoutPart = deck.pkg.layoutFor(slide.path)!;

  // Two distinct images bound to the SAME relationship ID in layout vs slide.
  const layoutRedBytes = new Uint8Array([1, 2, 3, 4]);
  const slideBlueBytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
  deck.pkg.setBinaryPart('ppt/media/layout-red.png', layoutRedBytes);
  deck.pkg.setBinaryPart('ppt/media/slide-blue.png', slideBlueBytes);

  const setRel = (part: string, id: string, target: string) => {
    const relsPart = part.replace(/([^/]+)$/, '_rels/$1.rels');
    const relsRoot = xmlRoot(deck.pkg.tree(relsPart));
    childrenOf(relsRoot).push(
      el('Relationship', {
        Id: id,
        Type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
        Target: target
      })
    );
    deck.pkg.markDirty(relsPart);
  };
  setRel(layoutPart, 'rId99', '../media/layout-red.png');
  setRel(slide.path, 'rId99', '../media/slide-blue.png');

  const layoutSpTree = descendant(xmlRoot(deck.pkg.tree(layoutPart)), 'p:spTree')!;
  childrenOf(layoutSpTree).push(
    el('p:sp', undefined, [
      el('p:nvSpPr', undefined, [
        el('p:cNvPr', { id: '880', name: 'Layout Image Placeholder' }),
        el('p:cNvSpPr'),
        el('p:nvPr', undefined, [el('p:ph', { type: 'body', idx: '88' })])
      ]),
      el('p:spPr', undefined, [
        el('a:xfrm', undefined, [
          el('a:off', { x: '100000', y: '100000' }),
          el('a:ext', { cx: '1000000', cy: '500000' })
        ]),
        el('a:prstGeom', { prst: 'rect' }, [el('a:avLst')]),
        el('a:blipFill', undefined, [
          el('a:blip', { 'r:embed': 'rId99' }),
          el('a:stretch', undefined, [el('a:fillRect')])
        ])
      ])
    ])
  );

  const slidePhNode = el('p:sp', undefined, [
    el('p:nvSpPr', undefined, [
      el('p:cNvPr', { id: '881', name: 'Slide Placeholder Inheriting Layout Blip' }),
      el('p:cNvSpPr'),
      el('p:nvPr', undefined, [el('p:ph', { type: 'body', idx: '88' })])
    ]),
    el('p:spPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '100000', y: '100000' }),
        el('a:ext', { cx: '1000000', cy: '500000' })
      ]),
      el('a:prstGeom', { prst: 'rect' }, [el('a:avLst')])
    ])
  ]);
  slide.shapes.push(readShapeNode(slidePhNode)!);

  const origCreateUrl = URL.createObjectURL;
  URL.createObjectURL = (blob: Blob) =>
    blob.size === layoutRedBytes.length
      ? 'blob:layout-red'
      : 'blob:slide-blue';
  try {
    const svg = renderSlideSvg(deck, slide);
    const img = svg.querySelector('[data-shape-id="881"] image');
    expect(img).toBeTruthy();
    expect(img!.getAttribute('href')).toBe('blob:layout-red');
  } finally {
    URL.createObjectURL = origCreateUrl;
  }
});
