/* eslint-disable no-restricted-globals -- jsdom test */
import React from 'react';
import {
  SHAPE_CATALOG,
  SHAPE_CATEGORIES,
  filterShapeCatalog
} from '../core/model/shapeCatalog';
import { importDeck } from '../core/model/import';
import { exportDeckBytes } from '../core/model/export';
import { renderSlideSvg } from '../core/render/svg';
import { child, descendant, getAttr } from '../core/opc/xml';
import { PptxEditorEngine } from '../engine';
import { Toolbar } from '../ui/PptxToolbar';
import { SvgSlide } from '../ui/SlideStage';
import { act, mountEditor, sampleBytes, type Mounted } from './harness';

let mounted: Mounted | null = null;

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  try {
    window.localStorage.removeItem('feathery:pptx:recent-shapes');
  } catch {
    // ignore
  }
});

describe('P2-1 Shapes Library catalog & OOXML/SVG parity', () => {
  it('defines 28 categorized ECMA-376 shapes and supports search/filter', () => {
    expect(SHAPE_CATEGORIES).toHaveLength(5);
    expect(SHAPE_CATALOG).toHaveLength(28);
    expect(filterShapeCatalog('', 'basic')).toHaveLength(10);
    expect(filterShapeCatalog('', 'lines')).toHaveLength(5);
    expect(filterShapeCatalog('', 'arrows')).toHaveLength(6);
    expect(filterShapeCatalog('', 'callouts')).toHaveLength(4);
    expect(filterShapeCatalog('', 'flowchart')).toHaveLength(3);

    const calloutHits = filterShapeCatalog('callout');
    expect(calloutHits.map((s) => s.id)).toEqual(
      expect.arrayContaining([
        'wedgeRectCallout',
        'wedgeRoundRectCallout',
        'cloudCallout'
      ])
    );
    expect(filterShapeCatalog('star')[0]?.id).toBe('star5');
    expect(filterShapeCatalog('5-point').map((s) => s.id)).toEqual(['star5']);
    expect(filterShapeCatalog('connector').length).toBeGreaterThanOrEqual(2);
    expect(filterShapeCatalog('nonexistent-xyz')).toHaveLength(0);
  });

  it('inserts, renders in SVG, and round-trips all 28 catalog shapes cleanly', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];
    const initialCount = slide.shapes.length;

    const insertedIds: string[] = [];
    SHAPE_CATALOG.forEach((item, idx) => {
      const res = engine.execute(
        {
          type: 'insert-shape',
          slideId: slide.path,
          shape: {
            kind: 'auto-shape',
            geometry: item.geometry,
            x: 200000 + (idx % 6) * 1400000,
            y: 200000 + Math.floor(idx / 6) * 1000000,
            cx: item.defaultCx,
            cy: item.defaultCy,
            fill: item.fillColor,
            geomAdj: item.geomAdj,
            isLine: item.isLine,
            strokeColor: item.strokeColor,
            strokeWidthEmu: item.strokeWidthEmu,
            headEnd: item.headEnd,
            tailEnd: item.tailEnd,
            name: item.name
          }
        },
        { label: `Insert ${item.name}` }
      );
      expect(res.changed).toBe(true);
      expect(res.createdShapeIds).toHaveLength(1);
      insertedIds.push(res.createdShapeIds[0]);
    });

    expect(slide.shapes).toHaveLength(initialCount + 28);

    // Check pill avLst adjustment and connector arrowheads in raw OOXML
    const pillShape = slide.shapes[initialCount + 2];
    expect(pillShape.geom).toBe('roundRect');
    expect(pillShape.geomAdj?.adj).toBe(50000);

    const doubleArrow = slide.shapes[initialCount + 12];
    expect(doubleArrow.type).toBe('connector');
    const doubleLn = child(doubleArrow.spPr!, 'a:ln')!;
    expect(getAttr(child(doubleLn, 'a:headEnd')!, 'type')).toBe('triangle');
    expect(getAttr(child(doubleLn, 'a:tailEnd')!, 'type')).toBe('triangle');

    // Render all 28 shapes in SVG and verify each produces visible geometry
    const svg = renderSlideSvg(deck, slide);
    SHAPE_CATALOG.forEach((item, idx) => {
      const shapeId = insertedIds[idx];
      const group = svg.querySelector(`[data-shape-id="${shapeId}"]`);
      expect(group).toBeTruthy();
      const prim = group!.querySelector('rect, ellipse, polygon, path, line');
      expect(prim).toBeTruthy();
      if (item.tailEnd) {
        expect(prim!.getAttribute('marker-end')).toMatch(/^url\(#.+tail\)$/);
      }
      if (item.headEnd) {
        expect(prim!.getAttribute('marker-start')).toMatch(/^url\(#.+head\)$/);
      }
    });

    // Verify all 28 survive export -> re-import round-trip
    const roundTripped = importDeck(exportDeckBytes(deck));
    expect(roundTripped.slides[0].shapes).toHaveLength(initialCount + 28);
    const rtPill = roundTripped.slides[0].shapes[initialCount + 2];
    expect(rtPill.geomAdj?.adj).toBe(50000);
    const rtCurved = roundTripped.slides[0].shapes[initialCount + 14];
    expect(rtCurved.type).toBe('connector');
    expect(rtCurved.geom).toBe('curvedConnector3');
    expect(descendant(rtCurved.node, 'a:tailEnd')).toBeTruthy();
  });
});

describe('P2-1 ShapesPickerPopover (Option B) UI interaction', () => {
  it('searches, filters by category, updates Recently Used, inserts shapes, and never submits host form', async () => {
    mounted = await mountEditor(
      <form data-testid='host-form'>
        <Toolbar />
        <SvgSlide />
      </form>
    );
    const { host, store } = mounted;
    await act(async () => store.loadFile(sampleBytes(), 'sample.pptx'));

    const form = host.querySelector('form') as HTMLFormElement;
    const submits: Event[] = [];
    form.addEventListener('submit', (e) => {
      submits.push(e);
      e.preventDefault();
    });

    const trigger = host.querySelector(
      'button[title="Shapes"]'
    ) as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(trigger.type).toBe('button');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const picker = host.querySelector('[data-shapes-picker]') as HTMLDivElement;
    expect(picker).toBeTruthy();

    // Every button inside the picker must be type="button"
    const nonButtons = Array.from(picker.querySelectorAll('button')).filter(
      (btn) => btn.type !== 'button'
    );
    expect(nonButtons).toEqual([]);

    // Recently Used row is visible by default with 6 seeded tiles
    expect(
      picker.querySelectorAll('[data-shapes-recent] [data-shape-picker-item]')
    ).toHaveLength(6);

    // Filter by Block Arrows pill
    const arrowsPill = picker.querySelector(
      '[data-shape-category="arrows"]'
    ) as HTMLButtonElement;
    await act(async () => arrowsPill.click());
    expect(picker.querySelector('[data-shapes-recent]')).toBeNull();
    expect(picker.querySelectorAll('[data-shape-picker-item]')).toHaveLength(6);

    // Back to All
    const allPill = picker.querySelector(
      '[data-shape-category="all"]'
    ) as HTMLButtonElement;
    await act(async () => allPill.click());
    expect(picker.querySelector('[data-shapes-recent]')).toBeTruthy();

    // Search for "5-point"
    const searchInput = picker.querySelector(
      'input[aria-label="Search shapes"]'
    ) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(searchInput, '5-point');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(picker.querySelectorAll('[data-shape-picker-item]')).toHaveLength(1);
    expect(
      picker.querySelector('[data-shape-picker-item="star5"]')
    ).toBeTruthy();

    // Hovering updates footer preview text
    const starBtn = picker.querySelector(
      '[data-shape-picker-item="star5"]'
    ) as HTMLButtonElement;
    await act(async () => {
      starBtn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(
      picker.querySelector('[data-shapes-footer]')?.textContent
    ).toContain('5-Point Star');

    // Pressing Enter in search inserts the first match without submitting the host form
    const beforeCount = store.getState().deck!.slides[0].shapes.length;
    await act(async () => {
      searchInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    expect(submits).toHaveLength(0);
    expect(host.querySelector('[data-shapes-picker]')).toBeNull();
    const shapes = store.getState().deck!.slides[0].shapes;
    expect(shapes).toHaveLength(beforeCount + 1);
    const created = shapes[shapes.length - 1];
    expect(created.geom).toBe('star5');
    expect(store.getState().selectedId).toBe(created.id);

    // Reopen picker: star5 should now be first in Recently Used
    await act(async () => trigger.click());
    const recentItems = host.querySelectorAll(
      '[data-shapes-recent] [data-shape-picker-item]'
    );
    expect(recentItems[0]?.getAttribute('data-shape-picker-item')).toBe(
      'star5'
    );

    // Escape closes popover
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(host.querySelector('[data-shapes-picker]')).toBeNull();

    // Undo removes inserted star cleanly
    await act(async () => store.undo());
    expect(store.getState().deck!.slides[0].shapes).toHaveLength(beforeCount);
    await act(async () => store.redo());
    expect(store.getState().deck!.slides[0].shapes).toHaveLength(
      beforeCount + 1
    );
  });
});
