/* eslint-disable no-restricted-globals -- jsdom test */
import React from 'react';
import { addTextBox } from '../core/model/edit';
import { exportDeckBytes } from '../core/model/export';
import { importDeck } from '../core/model/import';
import { readShapeNode, refreshShapeText } from '../core/model/read';
import type { Shape } from '../core/model/types';
import { childrenOf, descendant, el, root as xmlRoot } from '../core/opc/xml';
import { SvgSlide } from '../ui/SlideStage';
import { act, mountEditor, sampleBytes, type Mounted } from './harness';

let mounted: Mounted | null = null;

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  window.getSelection()?.removeAllRanges();
});

const textbody = (host: HTMLElement, id: string) =>
  host.querySelector(`[data-shape-id="${id}"] [data-textbody]`) as HTMLElement;

it('double-clicking an unselected text shape selects it and enters editing', async () => {
  mounted = await mountEditor(<SvgSlide />);
  const store = mounted.store;
  let shape!: Shape;
  await act(async () => {
    store.loadFile(sampleBytes(), 'sample.pptx');
    const deck = store.getState().deck!;
    shape = addTextBox(
      deck,
      deck.slides[0],
      914400,
      914400,
      3000000,
      900000,
      'Edit me'
    );
    refreshShapeText(shape);
    store.resetHistory();
  });
  const host = mounted.host;

  // Nothing selected, not yet editing.
  expect(store.getState().selectedIds).not.toContain(shape.id);
  expect(textbody(host, shape.id).getAttribute('contenteditable')).not.toBe(
    'true'
  );

  await act(async () =>
    textbody(host, shape.id).dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true })
    )
  );

  expect(store.getState().selectedIds).toContain(shape.id);
  expect(textbody(host, shape.id).getAttribute('contenteditable')).toBe('true');
});

it('preserves original point size on inline edit commit when autofit fontScale is inherited from layout', async () => {
  mounted = await mountEditor(<SvgSlide />);
  const store = mounted.store;
  let shape!: Shape;
  await act(async () => {
    store.loadFile(sampleBytes(), 'sample.pptx');
    const deck = store.getState().deck!;
    const slide = deck.slides[0];
    const layoutPart = deck.pkg.layoutFor(slide.path)!;
    const layoutTree = deck.pkg.tree(layoutPart);
    const layoutSpTree = descendant(xmlRoot(layoutTree), 'p:spTree')!;
    childrenOf(layoutSpTree).push(
      el('p:sp', undefined, [
        el('p:nvSpPr', undefined, [
          el('p:cNvPr', { id: '777', name: 'Scaled Body Placeholder' }),
          el('p:cNvSpPr'),
          el('p:nvPr', undefined, [el('p:ph', { type: 'body', idx: '77' })])
        ]),
        el('p:spPr', undefined, [
          el('a:xfrm', undefined, [
            el('a:off', { x: '914400', y: '914400' }),
            el('a:ext', { cx: '3000000', cy: '900000' })
          ]),
          el('a:prstGeom', { prst: 'rect' }, [el('a:avLst')])
        ]),
        el('p:txBody', undefined, [
          el('a:bodyPr', undefined, [
            el('a:normAutofit', { fontScale: '80000' })
          ]),
          el('a:lstStyle'),
          el('a:p')
        ])
      ])
    );

    const slidePhNode = el('p:sp', undefined, [
      el('p:nvSpPr', undefined, [
        el('p:cNvPr', { id: '778', name: 'Slide Body Placeholder' }),
        el('p:cNvSpPr'),
        el('p:nvPr', undefined, [el('p:ph', { type: 'body', idx: '77' })])
      ]),
      el('p:spPr', undefined, [
        el('a:xfrm', undefined, [
          el('a:off', { x: '914400', y: '914400' }),
          el('a:ext', { cx: '3000000', cy: '900000' })
        ]),
        el('a:prstGeom', { prst: 'rect' }, [el('a:avLst')])
      ]),
      el('p:txBody', undefined, [
        el('a:bodyPr'),
        el('a:lstStyle'),
        el('a:p', undefined, [
          el('a:r', undefined, [
            el('a:rPr', { sz: '2000' }),
            el('a:t', undefined, [{ '#text': 'Inherited scale' }])
          ])
        ])
      ])
    ]);
    childrenOf(slide.spTree).push(slidePhNode);
    shape = readShapeNode(slidePhNode)!;
    slide.shapes.push(shape);
    deck.pkg.markDirty(layoutPart);
    deck.pkg.markDirty(slide.path);
    store.resetHistory();
  });

  const host = mounted.host;
  const editor = textbody(host, shape.id);
  await act(async () =>
    editor.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  );

  // Simulate toggling bold on the rendered span, then blur to commit.
  const runSpan = editor.querySelector('[data-source-run="0"]') as HTMLElement;
  expect(runSpan).toBeTruthy();
  runSpan.style.fontWeight = '700';

  await act(async () => editor.dispatchEvent(new Event('blur')));

  const reopened = importDeck(exportDeckBytes(store.getState().deck!));
  const savedShape = reopened.slides[0].shapes.find((s) => s.id === '778')!;
  const savedRun = savedShape.text!.paragraphs[0].runs[0];
  expect(savedRun.bold).toBe(true);
  expect(savedRun.sizePt).toBeCloseTo(20, 1);
});
