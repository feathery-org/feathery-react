import { readFileSync } from 'fs';
import { resolve } from 'path';
import { importDeck } from '../core/model/import';
import { exportDeckBytes } from '../core/model/export';
import { setShapeGeometry } from '../core/model/edit';
import { renderSlideSvg } from '../core/render/svg';
import { readChartData } from '../core/model/chart';
import { deckToJSON } from '../core/model/json';
import {
  child,
  childrenOf,
  descendant,
  el,
  getAttr,
  root,
  setAttr
} from '../core/opc/xml';

it('imports chart graphic frames as charts and resolves their chart parts', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  expect(deck.slides[0].shapes.map((shape) => shape.type)).toEqual([
    'chart',
    'chart',
    'chart'
  ]);
  expect(deck.slides[0].shapes.map((shape) => shape.chartPart)).toEqual([
    'ppt/charts/chart1.xml',
    'ppt/charts/chart2.xml',
    'ppt/charts/chart3.xml'
  ]);
});

it('renders column, line, and pie chart cache data as native SVG marks', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const svg = renderSlideSvg(deck, deck.slides[0]);
  expect(svg.querySelectorAll('[data-chart]')).toHaveLength(3);
  expect(svg.querySelectorAll('[data-chart-mark="bar"]')).toHaveLength(6);
  expect(svg.querySelectorAll('[data-chart-mark="line"]')).toHaveLength(2);
  expect(svg.querySelectorAll('[data-chart-mark="point"]')).toHaveLength(8);
  expect(svg.querySelectorAll('[data-chart-mark="slice"]')).toHaveLength(3);
  expect(svg.textContent).toContain('Revenue');
  expect(svg.textContent).toContain('Growth');
  expect(svg.textContent).toContain('Mix');
  expect(svg.textContent).toContain('Q1');
});

it('resolves package-root-relative chart relationships used by PowerPoint-authored decks', () => {
  const deck = importDeck(
    new Uint8Array(
      readFileSync(resolve(__dirname, 'fixtures/charts-absolute-rels.pptx'))
    )
  );
  expect(deck.slides[0].shapes.map((shape) => shape.chartPart)).toEqual([
    'ppt/charts/chart1.xml',
    'ppt/charts/chart2.xml',
    'ppt/charts/chart3.xml'
  ]);
  expect(
    renderSlideSvg(deck, deck.slides[0]).querySelectorAll('[data-chart-mark]')
  ).toHaveLength(19);
});

it('renders radar charts used by the downloaded showcase deck', () => {
  const deck = importDeck(
    new Uint8Array(
      readFileSync(resolve(__dirname, 'fixtures/radar-chart.pptx'))
    )
  );
  const svg = renderSlideSvg(deck, deck.slides[0]);
  expect(svg.querySelector('[data-chart-type="radar"]')).toBeTruthy();
  expect(svg.querySelectorAll('[data-chart-mark="radar"]')).toHaveLength(2);
  expect(svg.querySelectorAll('[data-chart-mark="point"]')).toHaveLength(12);
  expect(svg.textContent).toContain('Fidelity');
});

it('renders every plot in a column-and-line combo chart', () => {
  const deck = importDeck(
    new Uint8Array(
      readFileSync(resolve(__dirname, 'fixtures/combo-chart.pptx'))
    )
  );
  const combo = renderSlideSvg(deck, deck.slides[0]).querySelector(
    '[data-chart-type="combo"]'
  )!;
  expect(combo.querySelectorAll('[data-chart-mark="bar"]')).toHaveLength(3);
  expect(combo.querySelectorAll('[data-chart-mark="line"]')).toHaveLength(1);
  expect(combo.querySelectorAll('[data-chart-mark="point"]')).toHaveLength(3);
});

it('uses a PowerPoint-like 10-unit secondary scale and keeps dual-axis labels on their tick positions', () => {
  const deck = importDeck(
    new Uint8Array(
      readFileSync(resolve(__dirname, 'fixtures/combo-chart.pptx'))
    )
  );
  const chartRoot = root(deck.pkg.tree('ppt/charts/chart1.xml'));
  const plotArea = descendant(chartRoot, 'c:plotArea')!;
  const linePlot = descendant(chartRoot, 'c:lineChart')!;
  const secondaryCategoryId = 31001;
  const secondaryValueId = 31002;
  childrenOf(linePlot).push(
    el('c:axId', { val: String(secondaryCategoryId) }),
    el('c:axId', { val: String(secondaryValueId) })
  );
  childrenOf(plotArea).push(
    el('c:valAx', undefined, [
      el('c:axId', { val: String(secondaryValueId) }),
      el('c:scaling', undefined, [
        el('c:min', { val: '0' }),
        el('c:max', { val: '100' })
      ]),
      el('c:delete', { val: '0' }),
      el('c:axPos', { val: 'r' }),
      el('c:majorTickMark', { val: 'out' }),
      el('c:tickLblPos', { val: 'nextTo' }),
      el('c:crossAx', { val: String(secondaryCategoryId) })
    ]),
    el('c:catAx', undefined, [
      el('c:axId', { val: String(secondaryCategoryId) }),
      el('c:scaling'),
      el('c:delete', { val: '1' }),
      el('c:axPos', { val: 'b' }),
      el('c:crossAx', { val: String(secondaryValueId) })
    ])
  );

  const chart = readChartData(deck.pkg, 'ppt/charts/chart1.xml')!;
  const secondary = chart.axes.find((axis) => axis.id === secondaryValueId)!;
  expect(chart.plots.find((plot) => plot.kind === 'line')).toMatchObject({
    yAxisId: secondaryValueId
  });
  expect(secondary).toMatchObject({
    dimension: 'y',
    role: 'secondary',
    seriesIndexes: [1]
  });
  expect(secondary.resolvedScale).toMatchObject({
    min: 0,
    max: 100,
    majorUnit: 10,
    tickValues: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
  });

  const combo = renderSlideSvg(deck, deck.slides[0]).querySelector(
    '[data-chart-type="combo"]'
  )!;
  const labels = [
    ...combo.querySelectorAll('[data-chart-axis-label="secondary"]')
  ];
  expect(labels.map((label) => label.textContent)).toEqual([
    '0',
    '10',
    '20',
    '30',
    '40',
    '50',
    '60',
    '70',
    '80',
    '90',
    '100'
  ]);
  for (const label of labels) {
    const value = label.getAttribute('data-chart-axis-value');
    const tick = combo.querySelector(
      `[data-chart-axis-tick="secondary"][data-chart-axis-value="${value}"]`
    );
    expect(tick?.parentElement).toBe(label.parentElement);
  }
});

it('renders a single-series legend and horizontal and vertical axis titles', () => {
  const deck = importDeck(
    new Uint8Array(
      readFileSync(resolve(__dirname, 'fixtures/chart-labels.pptx'))
    )
  );
  const chart = renderSlideSvg(deck, deck.slides[0]).querySelector(
    '[data-chart]'
  )!;
  const legend = chart.querySelector('[data-chart-legend]')!;
  expect(legend).toBeTruthy();
  expect(legend.getAttribute('data-legend-position')).toBe('b');
  const legendText = legend.querySelector('text')!;
  // No legend-local txPr: PowerPoint inherits the chartSpace 18pt default.
  expect(Number(legendText.getAttribute('font-size'))).toBeCloseTo(
    (18 * 96) / 72
  );
  expect(legendText.parentElement?.getAttribute('transform')).toContain(
    'scale(9525)'
  );
  expect(
    chart.querySelector('[data-chart-axis-title="horizontal"]')?.textContent
  ).toBe('Quarter');
  expect(
    chart.querySelector('[data-chart-axis-title="vertical"]')?.textContent
  ).toBe('Revenue ($M)');
  expect(chart.textContent).toContain('Legend series');
  const jsonChart = deckToJSON(deck).slides[0].shapes.find(
    (shape) => shape.chart
  )!.chart!;
  expect(jsonChart.defaultTextStyle).toMatchObject({ sizePt: 18 });
  expect(jsonChart.axes.find((axis) => axis.type === 'category')).toMatchObject(
    { majorTickMark: 'out', labelOffsetPct: 100 }
  );
});

it('keeps series fill separate from its outline and projects per-point chart colors', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const part = 'ppt/charts/chart1.xml';
  const series = descendant(root(deck.pkg.tree(part)), 'c:ser')!;
  const existing = child(series, 'c:spPr');
  if (existing)
    childrenOf(series).splice(childrenOf(series).indexOf(existing), 1);
  childrenOf(series).push(
    el('c:spPr', undefined, [
      el('a:solidFill', undefined, [el('a:schemeClr', { val: 'accent1' })]),
      el('a:ln', undefined, [
        el('a:solidFill', undefined, [el('a:srgbClr', { val: 'F9F9F9' })])
      ])
    ]),
    el('c:dPt', undefined, [
      el('c:idx', { val: '0' }),
      el('c:spPr', undefined, [
        el('a:solidFill', undefined, [el('a:srgbClr', { val: 'FF6B4A' })])
      ])
    ])
  );
  const chart = readChartData(deck.pkg, part)!;
  expect(chart.series[0]).toMatchObject({
    color: 'scheme:accent1',
    lineColor: '#F9F9F9',
    pointColors: { 0: '#FF6B4A' }
  });
});

it('uses scatterStyle to decide whether scatter points are connected', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const shape = deck.slides[0].shapes.find(
    (candidate) => candidate.chartPart === 'ppt/charts/chart2.xml'
  )!;
  const chartRoot = root(deck.pkg.tree(shape.chartPart!));
  const plot = descendant(chartRoot, 'c:lineChart')!;
  plot['c:scatterChart'] = plot['c:lineChart'];
  delete plot['c:lineChart'];
  const style = el('c:scatterStyle', { val: 'marker' });
  childrenOf(plot).unshift(style);
  expect(readChartData(deck.pkg, shape.chartPart!)!.plots[0].scatterStyle).toBe(
    'marker'
  );
  let group = renderSlideSvg(deck, deck.slides[0]).querySelector(
    `[data-shape-id="${shape.id}"]`
  )!;
  expect(group.querySelectorAll('[data-chart-mark="line"]')).toHaveLength(0);
  expect(group.querySelectorAll('[data-chart-mark="point"]')).toHaveLength(8);
  setAttr(style, 'val', 'lineMarker');
  group = renderSlideSvg(deck, deck.slides[0]).querySelector(
    `[data-shape-id="${shape.id}"]`
  )!;
  expect(group.querySelectorAll('[data-chart-mark="line"]')).toHaveLength(2);
  expect(group.querySelectorAll('[data-chart-mark="point"]')).toHaveLength(8);

  for (const series of childrenOf(plot).filter((node) => !!node['c:ser'])) {
    childrenOf(series).push(
      el('c:spPr', undefined, [el('a:ln', undefined, [el('a:noFill')])])
    );
  }
  const chart = readChartData(deck.pkg, shape.chartPart!)!;
  expect(chart.series.map((series) => series.lineVisible)).toEqual([
    false,
    false
  ]);
  expect(
    deckToJSON(deck)
      .slides[0].shapes.find((candidate) => candidate.id === shape.id)
      ?.chart?.series.map((series) => series.lineVisible)
  ).toEqual([false, false]);
  group = renderSlideSvg(deck, deck.slides[0]).querySelector(
    `[data-shape-id="${shape.id}"]`
  )!;
  expect(group.querySelectorAll('[data-chart-mark="line"]')).toHaveLength(0);
  expect(group.querySelectorAll('[data-chart-mark="point"]')).toHaveLength(8);
});

it('binds scatter X and Y value axes separately and preserves the PowerPoint tick interval in JSON', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const shape = deck.slides[0].shapes.find(
    (candidate) => candidate.chartPart === 'ppt/charts/chart2.xml'
  )!;
  const chartRoot = root(deck.pkg.tree(shape.chartPart!));
  const plot = descendant(chartRoot, 'c:lineChart')!;
  plot['c:scatterChart'] = plot['c:lineChart'];
  delete plot['c:lineChart'];
  childrenOf(plot).unshift(el('c:scatterStyle', { val: 'marker' }));

  const categoryAxis = descendant(chartRoot, 'c:catAx')!;
  categoryAxis['c:valAx'] = categoryAxis['c:catAx'];
  delete categoryAxis['c:catAx'];
  const valueAxes = childrenOf(descendant(chartRoot, 'c:plotArea')!).filter(
    (node) => !!node['c:valAx']
  );
  const xAxis = valueAxes.find((axis) => getAxisPosition(axis) === 'b')!;
  const yAxis = valueAxes.find((axis) => getAxisPosition(axis) === 'l')!;
  childrenOf(xAxis).push(el('c:majorUnit', { val: '20' }));
  childrenOf(yAxis).push(el('c:majorUnit', { val: '10' }));

  const chart = readChartData(deck.pkg, shape.chartPart!)!;
  const chartPlot = chart.plots[0];
  expect(
    chart.axes.find((axis) => axis.id === chartPlot.xAxisId)
  ).toMatchObject({ dimension: 'x', position: 'b', majorUnit: 20 });
  expect(
    chart.axes.find((axis) => axis.id === chartPlot.yAxisId)
  ).toMatchObject({
    dimension: 'y',
    position: 'l',
    majorUnit: 10,
    resolvedScale: { majorUnit: 10, majorUnitAutomatic: false }
  });
  const jsonChart = deckToJSON(deck).slides[0].shapes.find(
    (candidate) => candidate.id === shape.id
  )!.chart!;
  expect(jsonChart.plots[0]).toMatchObject({
    xAxisId: chartPlot.xAxisId,
    yAxisId: chartPlot.yAxisId
  });
  expect(
    jsonChart.axes.find((axis) => axis.dimension === 'y')?.resolvedScale
  ).toMatchObject({ majorUnit: 10, majorUnitAutomatic: false });

  const group = renderSlideSvg(deck, deck.slides[0]).querySelector(
    `[data-shape-id="${shape.id}"]`
  )!;
  const yLabels = [
    ...group.querySelectorAll('[data-chart-axis-label="primary"]')
  ].map((label) => label.textContent);
  expect(yLabels).toEqual(['0', '10']);
});

function getAxisPosition(axis: ReturnType<typeof descendant>) {
  return getAttr(child(axis!, 'c:axPos') || {}, 'val');
}

it('uses radarStyle to distinguish outline and filled radar plots', () => {
  const deck = importDeck(
    new Uint8Array(
      readFileSync(resolve(__dirname, 'fixtures/radar-chart.pptx'))
    )
  );
  const plot = descendant(
    root(deck.pkg.tree('ppt/charts/chart1.xml')),
    'c:radarChart'
  )!;
  const style = child(plot, 'c:radarStyle')!;
  setAttr(style, 'val', 'standard');
  let radar = renderSlideSvg(deck, deck.slides[0]).querySelector(
    '[data-chart-mark="radar"]'
  )!;
  expect(radar.getAttribute('fill')).toBe('none');
  setAttr(style, 'val', 'filled');
  const chart = readChartData(deck.pkg, 'ppt/charts/chart1.xml')!;
  expect(chart.plots[0].radarStyle).toBe('filled');
  radar = renderSlideSvg(deck, deck.slides[0]).querySelector(
    '[data-chart-mark="radar"]'
  )!;
  expect(radar.getAttribute('fill')).not.toBe('none');
  expect(radar.getAttribute('fill-opacity')).toBeTruthy();
});

it('preserves a chart relationship and its chart XML after moving and exporting it', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const slide = deck.slides[0];
  setShapeGeometry(deck, slide, slide.shapes[0], { x: 500000, y: 600000 });
  const saved = importDeck(exportDeckBytes(deck));
  const chart = saved.slides[0].shapes[0];
  expect(chart.type).toBe('chart');
  expect(chart.chartPart).toBe('ppt/charts/chart1.xml');
  expect(chart.xfrm).toMatchObject({ x: 500000, y: 600000 });
  expect(
    renderSlideSvg(saved, saved.slides[0]).querySelectorAll(
      '[data-chart-mark="bar"]'
    )
  ).toHaveLength(6);
});

it('keeps chart background and doughnut hole transparent by default and places negative bar labels at zero axis', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const slide = deck.slides[0];
  const shape = slide.shapes[0];
  const chartPart = shape.chartPart!;

  // 1. Doughnut chart with no c:spPr must render transparent background + annular slices (no white hole circle)
  deck.pkg.setXmlPart(chartPart, [
    el('c:chartSpace', undefined, [
      el('c:chart', undefined, [
        el('c:plotArea', undefined, [
          el('c:doughnutChart', undefined, [
            el('c:holeSize', { val: '72' }),
            el('c:ser', undefined, [
              el('c:idx', { val: '0' }),
              el('c:order', { val: '0' }),
              el('c:dLbls', undefined, [
                el('c:numFmt', { formatCode: '0%', sourceLinked: '0' }),
                el('c:showVal', { val: '1' })
              ]),
              el('c:cat', undefined, [
                el('c:strRef', undefined, [
                  el('c:strCache', undefined, [
                    el('c:pt', { idx: '0' }, [el('c:v', undefined, [{ '#text': 'Equity' }])]),
                    el('c:pt', { idx: '1' }, [el('c:v', undefined, [{ '#text': 'Bonds' }])])
                  ])
                ])
              ]),
              el('c:val', undefined, [
                el('c:numRef', undefined, [
                  el('c:numCache', undefined, [
                    el('c:pt', { idx: '0' }, [el('c:v', undefined, [{ '#text': '0.6' }])]),
                    el('c:pt', { idx: '1' }, [el('c:v', undefined, [{ '#text': '0.4' }])])
                  ])
                ])
              ])
            ])
          ])
        ])
      ])
    ])
  ]);
  const svgDoughnut = renderSlideSvg(deck, slide);
  const chartG = svgDoughnut.querySelector(`[data-shape-id="${shape.id}"] [data-chart]`)!;
  const bgRect = chartG.querySelector(':scope > rect')!;
  expect(bgRect.getAttribute('fill')).toBe('none');
  // Doughnut center hole must NOT be painted as an opaque white circle
  expect(chartG.querySelector('circle[fill="#ffffff"]')).toBeNull();
  expect(chartG.textContent).toContain('60%');
  expect(chartG.textContent).toContain('40%');

  // 2. Negative horizontal bar chart with tickLblPos="nextTo" must place category label near zero axis (right edge), not plot.left
  deck.pkg.setXmlPart(chartPart, [
    el('c:chartSpace', undefined, [
      el('c:chart', undefined, [
        el('c:plotArea', undefined, [
          el('c:barChart', undefined, [
            el('c:barDir', { val: 'bar' }),
            el('c:grouping', { val: 'clustered' }),
            el('c:ser', undefined, [
              el('c:idx', { val: '0' }),
              el('c:order', { val: '0' }),
              el('c:cat', undefined, [
                el('c:strRef', undefined, [
                  el('c:strCache', undefined, [
                    el('c:pt', { idx: '0' }, [
                      el('c:v', undefined, [{ '#text': '2008 global financial crisis' }])
                    ])
                  ])
                ])
              ]),
              el('c:val', undefined, [
                el('c:numRef', undefined, [
                  el('c:numCache', undefined, [
                    el('c:pt', { idx: '0' }, [el('c:v', undefined, [{ '#text': '-36.6' }])])
                  ])
                ])
              ])
            ]),
            el('c:axId', { val: '1' }),
            el('c:axId', { val: '2' })
          ]),
          el('c:catAx', undefined, [
            el('c:axId', { val: '1' }),
            el('c:delete', { val: '0' }),
            el('c:axPos', { val: 'l' }),
            el('c:tickLblPos', { val: 'nextTo' }),
            el('c:crossAx', { val: '2' })
          ]),
          el('c:valAx', undefined, [
            el('c:axId', { val: '2' }),
            el('c:delete', { val: '0' }),
            el('c:axPos', { val: 'b' }),
            el('c:majorGridlines'),
            el('c:crossAx', { val: '1' })
          ])
        ])
      ])
    ])
  ]);
  const svgBar = renderSlideSvg(deck, slide);
  const catLabel = [...svgBar.querySelectorAll(`[data-shape-id="${shape.id}"] g[transform]`)].find(
    (elNode) => elNode.textContent === '2008 global financial crisis'
  )!;
  const xPos = Number(catLabel.getAttribute('transform')!.match(/translate\(([-\d.]+)/)![1]);
  // Zero axis is at right side of plot (~95% of chart width), well past 50% of chart width
  expect(xPos).toBeGreaterThan(shape.xfrm!.cx * 0.5);
});

it('formats escaped percent number codes without multiplying by 100 while scaling unescaped percent codes', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const slide = deck.slides[0];
  const shape = slide.shapes[0];
  const chartPart = shape.chartPart!;

  const renderPieLabel = (value: number, formatCode: string) => {
    deck.pkg.setXmlPart(chartPart, [
      el('c:chartSpace', undefined, [
        el('c:chart', undefined, [
          el('c:plotArea', undefined, [
            el('c:pieChart', undefined, [
              el('c:ser', undefined, [
                el('c:idx', { val: '0' }),
                el('c:order', { val: '0' }),
                el('c:dLbls', undefined, [
                  el('c:numFmt', { formatCode, sourceLinked: '0' }),
                  el('c:showVal', { val: '1' })
                ]),
                el('c:cat', undefined, [
                  el('c:strRef', undefined, [
                    el('c:strCache', undefined, [
                      el('c:pt', { idx: '0' }, [el('c:v', undefined, [{ '#text': 'A' }])])
                    ])
                  ])
                ]),
                el('c:val', undefined, [
                  el('c:numRef', undefined, [
                    el('c:numCache', undefined, [
                      el('c:pt', { idx: '0' }, [
                        el('c:v', undefined, [{ '#text': String(value) }])
                      ])
                    ])
                  ])
                ])
              ])
            ])
          ])
        ])
      ])
    ]);
    const svg = renderSlideSvg(deck, slide);
    const texts = [
      ...svg.querySelectorAll(`[data-shape-id="${shape.id}"] [data-chart] text`)
    ].map((node) => node.textContent);
    return texts;
  };

  expect(renderPieLabel(25, '0\\%')).toContain('25%');
  expect(renderPieLabel(25, '0\\%')).not.toContain('2500%');
  expect(renderPieLabel(25, '0.0"%"')).toContain('25.0%');
  expect(renderPieLabel(0.25, '0%')).toContain('25%');

  // Conditional multi-section format: select matching section before percent scaling
  expect(renderPieLabel(25, '[>=1]0\\%;0%')).toContain('25%');
  expect(renderPieLabel(25, '[>=1]0\\%;0%')).not.toContain('2500%');
  expect(renderPieLabel(0.25, '[>=1]0\\%;0%')).toContain('25%');
  expect(renderPieLabel(25, '[>=1.0]0\\%;0.0%')).toContain('25%');
  expect(renderPieLabel(0.255, '[>=1.0]0\\%;0.0%')).toContain('25.5%');

  const renderBarLabels = (formatCode: string, values: number[]) => {
    deck.pkg.setXmlPart(chartPart, [
      el('c:chartSpace', undefined, [
        el('c:chart', undefined, [
          el('c:plotArea', undefined, [
            el('c:barChart', undefined, [
              el('c:barDir', { val: 'col' }),
              el('c:grouping', { val: 'clustered' }),
              el('c:ser', undefined, [
                el('c:idx', { val: '0' }),
                el('c:order', { val: '0' }),
                el('c:dLbls', undefined, [
                  el('c:numFmt', { formatCode, sourceLinked: '0' }),
                  el('c:showVal', { val: '1' })
                ]),
                el('c:cat', undefined, [
                  el('c:strRef', undefined, [
                    el('c:strCache', undefined, values.map((_, idx) =>
                      el('c:pt', { idx: String(idx) }, [
                        el('c:v', undefined, [{ '#text': `Item ${idx}` }])
                      ])
                    ))
                  ])
                ]),
                el('c:val', undefined, [
                  el('c:numRef', undefined, [
                    el('c:numCache', undefined, values.map((val, idx) =>
                      el('c:pt', { idx: String(idx) }, [
                        el('c:v', undefined, [{ '#text': String(val) }])
                      ])
                    ))
                  ])
                ])
              ]),
              el('c:axId', { val: '1' }),
              el('c:axId', { val: '2' })
            ]),
            el('c:catAx', undefined, [
              el('c:axId', { val: '1' }),
              el('c:delete', { val: '0' }),
              el('c:axPos', { val: 'b' }),
              el('c:crossAx', { val: '2' })
            ]),
            el('c:valAx', undefined, [
              el('c:axId', { val: '2' }),
              el('c:delete', { val: '0' }),
              el('c:axPos', { val: 'l' }),
              el('c:crossAx', { val: '1' })
            ])
          ])
        ])
      ])
    ]);
    return [
      ...renderSlideSvg(deck, slide).querySelectorAll(
        `[data-shape-id="${shape.id}"] [data-chart] text`
      )
    ].map((node) => node.textContent);
  };

  // Positional multi-section format (positive;negative;zero) on a bar chart
  const barLabels = renderBarLabels('0%;0\\%;0', [0.25, -25, 0]);
  expect(barLabels).toContain('25%');
  expect(barLabels).toContain('-25%');
  expect(barLabels).not.toContain('-2500%');
  expect(barLabels).toContain('0');
  expect(barLabels).not.toContain('0%');

  // Trailing text section (`@`) must be excluded when counting numeric sections
  const textSectionLabels = renderBarLabels('0.0%;@', [0.25, -0.25]);
  expect(textSectionLabels).toContain('25.0%');
  expect(textSectionLabels).toContain('-25.0%');
  expect(textSectionLabels).not.toContain('-0.25');
});

it('renders both value and percentage on pie data labels using the configured or default separator', () => {
  const deck = importDeck(
    new Uint8Array(readFileSync(resolve(__dirname, 'fixtures/charts.pptx')))
  );
  const slide = deck.slides[0];
  const shape = slide.shapes[0];
  const chartPart = shape.chartPart!;

  const buildPie = (separator?: string) => {
    const dLblsChildren = [
      el('c:showVal', { val: '1' }),
      el('c:showPercent', { val: '1' })
    ];
    if (separator !== undefined) {
      dLblsChildren.push(el('c:separator', undefined, [{ '#text': separator }]));
    }
    deck.pkg.setXmlPart(chartPart, [
      el('c:chartSpace', undefined, [
        el('c:chart', undefined, [
          el('c:plotArea', undefined, [
            el('c:pieChart', undefined, [
              el('c:ser', undefined, [
                el('c:idx', { val: '0' }),
                el('c:order', { val: '0' }),
                el('c:dLbls', undefined, dLblsChildren),
                el('c:cat', undefined, [
                  el('c:strRef', undefined, [
                    el('c:strCache', undefined, [
                      el('c:pt', { idx: '0' }, [el('c:v', undefined, [{ '#text': 'Small' }])]),
                      el('c:pt', { idx: '1' }, [el('c:v', undefined, [{ '#text': 'Large' }])])
                    ])
                  ])
                ]),
                el('c:val', undefined, [
                  el('c:numRef', undefined, [
                    el('c:numCache', undefined, [
                      el('c:pt', { idx: '0' }, [el('c:v', undefined, [{ '#text': '10' }])]),
                      el('c:pt', { idx: '1' }, [el('c:v', undefined, [{ '#text': '30' }])])
                    ])
                  ])
                ])
              ])
            ])
          ])
        ])
      ])
    ]);
    const svg = renderSlideSvg(deck, slide);
    return [
      ...svg.querySelectorAll(`[data-shape-id="${shape.id}"] [data-chart] text`)
    ].map((node) => node.textContent);
  };

  const defaultLabels = buildPie();
  expect(defaultLabels).toContain('10, 25%');
  expect(defaultLabels).toContain('30, 75%');

  const customLabels = buildPie('; ');
  expect(customLabels).toContain('10; 25%');
  expect(customLabels).toContain('30; 75%');
});
