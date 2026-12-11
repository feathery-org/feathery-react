/* eslint-disable no-restricted-globals -- jsdom test */
import React from 'react';
import { addTextBox } from '../core/model/edit';
import { renderSlideSvg } from '../core/render/svg';
import type { Shape } from '../core/model/types';
import { SvgSlide } from '../ui/SlideStage';
import { act, mountEditor, sampleBytes, type Mounted } from './harness';

const STAGE_RECT = {
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  width: 1000,
  height: 750,
  right: 1000,
  bottom: 750
} as unknown as DOMRect;

let mounted: Mounted | null = null;

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  jest.restoreAllMocks();
});

it('renders off-slide scratchpad shapes visibly on the editor pasteboard, makes them selectable, and keeps renderSlideSvg clipped', async () => {
  jest
    .spyOn(SVGSVGElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(STAGE_RECT);

  mounted = await mountEditor(<SvgSlide />);
  const store = mounted.store;
  const host = mounted.host;
  let rightNote!: Shape;
  let leftNote!: Shape;

  await act(async () => {
    store.loadFile(sampleBytes(), 'sample.pptx');
    const deck = store.getState().deck!;
    const slide = deck.slides[0];
    const { cx } = deck.size;
    // Right-side scratchpad note (completely outside right slide edge)
    rightNote = addTextBox(
      deck,
      slide,
      cx + Math.round(cx * 0.1),
      200000,
      Math.round(cx * 0.4),
      500000,
      'Scratchpad note right'
    );
    // Left-side scratchpad note (completely outside left slide edge)
    leftNote = addTextBox(
      deck,
      slide,
      -Math.round(cx * 0.45),
      400000,
      Math.round(cx * 0.35),
      500000,
      'Scratchpad note left'
    );
    store.resetHistory();
  });

  const stageSvg = host.querySelector('svg[data-svg-uid]') as SVGSVGElement;
  expect(stageSvg).toBeTruthy();
  // Stage SVG must allow off-slide pasteboard shapes to overflow visibly
  expect(stageSvg.style.overflow).toBe('visible');

  // Slide canvas frame must expand pasteboard margins to expose both left & right off-slide shapes
  const canvasFrame = stageSvg.parentElement as HTMLDivElement;
  expect(canvasFrame.dataset.hasOffslide).toBe('true');
  expect(parseFloat(canvasFrame.style.marginRight)).toBeGreaterThan(0);
  expect(parseFloat(canvasFrame.style.marginLeft)).toBeGreaterThan(0);

  // Clicking an off-slide shape selects it cleanly
  const rightG = stageSvg.querySelector(
    `[data-shape-id="${rightNote.id}"]`
  ) as SVGGElement;
  expect(rightG).toBeTruthy();
  await act(async () => {
    rightG.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0 })
    );
  });
  expect(store.getState().selectedIds).toEqual([rightNote.id]);

  // Clicking the left off-slide shape also selects it cleanly
  const leftG = stageSvg.querySelector(
    `[data-shape-id="${leftNote.id}"]`
  ) as SVGGElement;
  expect(leftG).toBeTruthy();
  await act(async () => {
    leftG.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0 })
    );
  });
  expect(store.getState().selectedIds).toEqual([leftNote.id]);

  // Default renderSlideSvg (used by thumbnails/exports) stays clipped to slide bounds
  const deck = store.getState().deck!;
  const exportedSvg = renderSlideSvg(deck, deck.slides[0]);
  expect(exportedSvg.style.overflow).not.toBe('visible');
});
