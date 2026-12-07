/* eslint-disable no-restricted-globals -- jsdom test */
import React from 'react';
import { writeFileSync } from 'fs';
import { deflateSync } from 'zlib';
import {
  insertImage,
  readPictureAltText,
  readPictureCornerRadius,
  readPictureCrop,
  readPictureFitMode
} from '../core/model/edit';
import { SHAPE_CATALOG } from '../core/model/shapeCatalog';
import { importDeck, pictureRelationship } from '../core/model/import';
import { exportDeckBytes } from '../core/model/export';
import { renderSlideSvg } from '../core/render/svg';
import { PptxEditorEngine } from '../engine';
import { Toolbar } from '../ui/PptxToolbar';
import { SvgSlide } from '../ui/SlideStage';
import { parseImageDimensions, sniffImageExtension } from '../ui/imageUtils';
import { act, mountEditor, sampleBytes, type Mounted } from './harness';

/** Generate a valid minimal RGB PNG with exact dimensions (valid CRC + zlib). */
function makePng(width: number, height: number, rgb: [number, number, number]): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = new Uint8Array(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0;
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

const SQUARE_PNG = makePng(100, 100, [30, 58, 95]);
const WIDE_PNG = makePng(200, 100, [37, 99, 235]);
const TALL_PNG = makePng(100, 200, [13, 148, 136]);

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
const origFetch = global.fetch;

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  global.fetch = origFetch;
  jest.restoreAllMocks();
});

describe('P2-2 Image model & engine commands (replace, fit/fill, radius, alt text + undo/redo)', () => {
  it('sniffs PNG format & dimensions cleanly from binary headers', () => {
    expect(sniffImageExtension(WIDE_PNG, 'bin')).toBe('png');
    expect(parseImageDimensions(WIDE_PNG)).toEqual({ width: 200, height: 100 });
    expect(parseImageDimensions(TALL_PNG)).toEqual({ width: 100, height: 200 });
  });

  it('replaces image preserving frame with Fill cover crop and supports full Undo/Redo', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];
    const pic = insertImage(
      deck,
      slide,
      SQUARE_PNG,
      'png',
      500000,
      400000,
      1000000,
      1000000
    );
    const originalRid = pictureRelationship(pic.node);
    engine.resetHistory();

    // Replace 1:1 image with 2:1 wide image in Fill mode
    const res = engine.execute(
      {
        type: 'replace-image',
        slideId: slide.path,
        shapeId: pic.id,
        bytes: WIDE_PNG,
        extension: 'png',
        fitMode: 'fill',
        naturalSize: { width: 200, height: 100 }
      },
      { label: 'Replace image' }
    );
    expect(res.changed).toBe(true);
    const updatedPic = slide.shapes.find((s) => s.id === pic.id)!;
    const replacedRid = pictureRelationship(updatedPic.node);
    expect(replacedRid).toBeTruthy();
    expect(replacedRid).not.toBe(originalRid);
    // Exact frame preserved
    expect(updatedPic.xfrm).toMatchObject({
      x: 500000,
      y: 400000,
      cx: 1000000,
      cy: 1000000
    });
    // Cover crop computed: 2:1 image inside 1:1 box -> 25% cropped from left & right
    expect(readPictureCrop(updatedPic).cropPct).toEqual({
      left: 25,
      top: 0,
      right: 25,
      bottom: 0
    });
    expect(readPictureFitMode(updatedPic)).toBe('fill');

    // Undo restores original relationship and zero crop
    engine.undo();
    const afterUndo = slide.shapes.find((s) => s.id === pic.id)!;
    expect(pictureRelationship(afterUndo.node)).toBe(originalRid);
    expect(readPictureCrop(afterUndo).cropPct).toEqual({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    });

    // Redo re-applies replacement relationship and cover crop
    engine.redo();
    const afterRedo = slide.shapes.find((s) => s.id === pic.id)!;
    expect(pictureRelationship(afterRedo.node)).toBe(replacedRid);
    expect(readPictureCrop(afterRedo).cropPct.left).toBe(25);
  });

  it('toggles Fit/Fill, sets corner radius presets, sets alt text, and round-trips OOXML', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];
    const pic = insertImage(
      deck,
      slide,
      WIDE_PNG,
      'png',
      500000,
      400000,
      1000000,
      1000000
    );
    pic.imageSrc = 'data:image/png;base64,test';
    engine.resetHistory();

    // Fill mode computes cover crop
    engine.execute({
      type: 'set-picture-fit-mode',
      slideId: slide.path,
      shapeId: pic.id,
      mode: 'fill',
      naturalSize: { width: 200, height: 100 }
    });
    expect(readPictureCrop(pic).cropPct).toEqual({
      left: 25,
      top: 0,
      right: 25,
      bottom: 0
    });

    // Fit mode clears crop & adjusts box centered to match 2:1 AR
    engine.execute({
      type: 'set-picture-fit-mode',
      slideId: slide.path,
      shapeId: pic.id,
      mode: 'fit',
      naturalSize: { width: 200, height: 100 }
    });
    expect(readPictureCrop(pic).cropPct).toEqual({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0
    });
    expect(pic.xfrm).toMatchObject({
      x: 500000,
      y: 650000,
      cx: 1000000,
      cy: 500000
    });

    // Corner radius presets: md -> circle -> pill
    engine.execute({
      type: 'set-picture-corner-radius',
      slideId: slide.path,
      shapeId: pic.id,
      radius: 'md'
    });
    expect(pic.geom).toBe('roundRect');
    expect(pic.geomAdj?.adj).toBe(12000);
    expect(readPictureCornerRadius(pic)).toBe('md');

    const svgRounded = renderSlideSvg(deck, slide);
    const clipRect = svgRounded.querySelector('clipPath rect');
    expect(clipRect).toBeTruthy();
    expect(Number(clipRect?.getAttribute('rx'))).toBeGreaterThan(0);

    engine.execute({
      type: 'set-picture-corner-radius',
      slideId: slide.path,
      shapeId: pic.id,
      radius: 'circle'
    });
    expect(pic.geom).toBe('ellipse');
    expect(readPictureCornerRadius(pic)).toBe('circle');

    // Alt text
    engine.execute({
      type: 'set-picture-alt-text',
      slideId: slide.path,
      shapeId: pic.id,
      altText: 'Coastal headquarters at golden hour'
    });
    expect(readPictureAltText(pic)).toBe('Coastal headquarters at golden hour');

    // Undo alt text
    engine.undo();
    const afterUndoAlt = slide.shapes.find((s) => s.id === pic.id)!;
    expect(readPictureAltText(afterUndoAlt)).toBe('');
    engine.redo();
    const afterRedoAlt = slide.shapes.find((s) => s.id === pic.id)!;
    expect(readPictureAltText(afterRedoAlt)).toBe(
      'Coastal headquarters at golden hour'
    );

    // Export and re-import verifies round-trip
    const rt = importDeck(exportDeckBytes(deck));
    const rtPic = rt.slides[0].shapes.find((s) => s.id === pic.id)!;
    expect(rtPic.geom).toBe('ellipse');
    expect(readPictureAltText(rtPic)).toBe(
      'Coastal headquarters at golden hour'
    );
  });

  it('exports a combined deck with all 28 shapes + replaced/rounded/fit/alt-text images cleanly', () => {
    const engine = new PptxEditorEngine();
    engine.load(sampleBytes());
    const deck = engine.readDeck()!;
    const slide = deck.slides[0];

    SHAPE_CATALOG.forEach((item, i) => {
      const col = i % 7;
      const row = Math.floor(i / 7);
      engine.execute({
        type: 'insert-shape',
        slideId: slide.path,
        shape: {
          kind: 'auto-shape',
          geometry: item.geometry,
          x: 200000 + col * 1100000,
          y: 200000 + row * 900000,
          cx: Math.min(item.defaultCx, 900000),
          cy:
            item.isLine && item.defaultCy === 0
              ? 0
              : Math.min(item.defaultCy, 700000),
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
    });

    const ins1 = engine.execute({
      type: 'insert-shape',
      slideId: slide.path,
      shape: {
        kind: 'image',
        bytes: SQUARE_PNG,
        extension: 'png',
        x: 400000,
        y: 4000000,
        cx: 1500000,
        cy: 1500000
      }
    });
    const pic1 = ins1.createdShapeIds[0];
    engine.execute({
      type: 'replace-image',
      slideId: slide.path,
      shapeId: pic1,
      bytes: WIDE_PNG,
      extension: 'png',
      fitMode: 'fill',
      naturalSize: { width: 200, height: 100 },
      altText: 'Santa Barbara HQ coastal view'
    });
    engine.execute({
      type: 'set-picture-corner-radius',
      slideId: slide.path,
      shapeId: pic1,
      radius: 'md'
    });

    const ins2 = engine.execute({
      type: 'insert-shape',
      slideId: slide.path,
      shape: {
        kind: 'image',
        bytes: TALL_PNG,
        extension: 'png',
        x: 2500000,
        y: 4000000,
        cx: 1500000,
        cy: 1500000
      }
    });
    const pic2 = ins2.createdShapeIds[0];
    engine.execute({
      type: 'set-picture-fit-mode',
      slideId: slide.path,
      shapeId: pic2,
      mode: 'fit',
      naturalSize: { width: 100, height: 200 }
    });
    engine.execute({
      type: 'set-picture-corner-radius',
      slideId: slide.path,
      shapeId: pic2,
      radius: 'circle'
    });
    engine.execute({
      type: 'set-picture-alt-text',
      slideId: slide.path,
      shapeId: pic2,
      altText: 'Advisor studio portrait'
    });

    const bytes = exportDeckBytes(deck);
    expect(bytes.byteLength).toBeGreaterThan(1000);
    if (process.env.PPTX_AUDIT_OUT) {
      writeFileSync(process.env.PPTX_AUDIT_OUT, bytes);
    }
    const reopened = importDeck(bytes);
    expect(reopened.slides[0].shapes.length).toBe(slide.shapes.length);
  });
});

describe('P2-2 FloatingImageBar (Option A), ImageInsertMenu, and Drag-and-Drop', () => {
  it('renders FloatingImageBar for selected picture, edits radius/alt/crop/replace, and never submits host form', async () => {
    jest
      .spyOn(SVGSVGElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(STAGE_RECT);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'image/png' },
      arrayBuffer: async () => WIDE_PNG.buffer.slice(WIDE_PNG.byteOffset, WIDE_PNG.byteOffset + WIDE_PNG.byteLength)
    }) as unknown as typeof fetch;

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

    let picId = '';
    await act(async () => {
      store.loadFile(sampleBytes(), 'sample.pptx');
      const deck = store.getState().deck!;
      const pic = insertImage(
        deck,
        deck.slides[0],
        SQUARE_PNG,
        'png',
        2000000,
        1500000,
        2000000,
        2000000
      );
      picId = pic.id;
      store.resetHistory();
    });
    await act(async () => store.select(picId));

    const bar = host.querySelector('[data-floating-image-bar]') as HTMLDivElement;
    expect(bar).toBeTruthy();

    // All buttons in floating bar have type="button"
    const untyped = Array.from(bar.querySelectorAll('button')).filter(
      (b) => b.type !== 'button'
    );
    expect(untyped).toEqual([]);

    // Radius popover -> Rounded (16)
    await act(async () =>
      (bar.querySelector('[data-floating-action="radius"]') as HTMLButtonElement).click()
    );
    await act(async () =>
      (host.querySelector('[data-radius-preset="md"]') as HTMLButtonElement).click()
    );
    let pic = store.getState().deck!.slides[0].shapes.find((s) => s.id === picId)!;
    expect(pic.geom).toBe('roundRect');
    expect(pic.geomAdj?.adj).toBe(12000);

    // Alt text popover -> type & press Enter (must not submit host form)
    await act(async () =>
      (bar.querySelector('[data-floating-action="alt"]') as HTMLButtonElement).click()
    );
    const altInput = host.querySelector(
      'input[aria-label="Image alt text"]'
    ) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(altInput, 'Executive team headshot');
      altInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      altInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    expect(submits).toHaveLength(0);
    pic = store.getState().deck!.slides[0].shapes.find((s) => s.id === picId)!;
    expect(readPictureAltText(pic)).toBe('Executive team headshot');

    // Crop mode switches floating bar into compact crop pill (Drag crop edges | Reset | Done)
    await act(async () =>
      (bar.querySelector('[data-floating-action="crop"]') as HTMLButtonElement).click()
    );
    expect(store.getState().pictureCropModeId).toBe(picId);
    expect(host.querySelector('[data-floating-image-bar]')?.textContent).toContain(
      'Drag crop edges'
    );
    await act(async () =>
      (host.querySelector('[data-floating-crop-done]') as HTMLButtonElement).click()
    );
    expect(store.getState().pictureCropModeId).toBeNull();

    // Replace via URL inside floating bar Replace popover
    const ridBefore = pictureRelationship(pic.node);
    await act(async () =>
      (
        host.querySelector(
          '[data-floating-action="replace"]'
        ) as HTMLButtonElement
      ).click()
    );
    await act(async () =>
      (
        host.querySelector(
          '[data-floating-popover="replace"] [data-image-action="url-toggle"]'
        ) as HTMLButtonElement
      ).click()
    );
    const urlInput = host.querySelector(
      '[data-floating-popover="replace"] input[aria-label="Image URL"]'
    ) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(urlInput, 'https://cdn.example.com/wide.png');
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (
        host.querySelector(
          '[data-floating-popover="replace"] [data-image-action="url-submit"]'
        ) as HTMLButtonElement
      ).click();
    });
    pic = store.getState().deck!.slides[0].shapes.find((s) => s.id === picId)!;
    expect(pictureRelationship(pic.node)).not.toBe(ridBefore);
    expect(readPictureCrop(pic).cropPct.left).toBe(25);

    // Delete via floating bar removes image
    await act(async () =>
      (
        host.querySelector(
          '[data-floating-action="delete"]'
        ) as HTMLButtonElement
      ).click()
    );
    expect(
      store.getState().deck!.slides[0].shapes.find((s) => s.id === picId)
    ).toBeUndefined();
    expect(host.querySelector('[data-floating-image-bar]')).toBeNull();
  });

  it('inserts an image from URL via toolbar ImageInsertMenu and surfaces URL errors cleanly', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValueOnce(new Error('CORS blocked'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => 'image/png' },
        arrayBuffer: async () =>
          WIDE_PNG.buffer.slice(
            WIDE_PNG.byteOffset,
            WIDE_PNG.byteOffset + WIDE_PNG.byteLength
          )
      }) as unknown as typeof fetch;

    mounted = await mountEditor(
      <>
        <Toolbar />
        <SvgSlide />
      </>
    );
    const { host, store } = mounted;
    await act(async () => store.loadFile(sampleBytes(), 'sample.pptx'));
    const beforeCount = store.getState().deck!.slides[0].shapes.length;

    const trigger = host.querySelector(
      'button[title="Insert image"]'
    ) as HTMLButtonElement;
    await act(async () => trigger.click());
    expect(host.querySelector('[data-image-insert-menu]')).toBeTruthy();

    await act(async () =>
      (
        host.querySelector(
          '[data-image-insert-menu] [data-image-action="url-toggle"]'
        ) as HTMLButtonElement
      ).click()
    );
    const urlInput = host.querySelector(
      '[data-image-insert-menu] input[aria-label="Image URL"]'
    ) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(urlInput, 'https://blocked.example.com/photo.png');
      urlInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // First attempt fails with friendly CORS error message
    await act(async () => {
      (
        host.querySelector(
          '[data-image-insert-menu] [data-image-action="url-submit"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('CORS');

    // Second attempt succeeds and inserts a new picture with 2:1 aspect ratio
    await act(async () => {
      (
        host.querySelector(
          '[data-image-insert-menu] [data-image-action="url-submit"]'
        ) as HTMLButtonElement
      ).click();
    });
    const shapes = store.getState().deck!.slides[0].shapes;
    expect(shapes).toHaveLength(beforeCount + 1);
    const created = shapes[shapes.length - 1];
    expect(created.type).toBe('pic');
    expect(created.xfrm!.cx / created.xfrm!.cy).toBeCloseTo(2, 2);
  });

  it('replaces an existing image when dropping a file directly onto it, and inserts when dropping on empty slide', async () => {
    jest
      .spyOn(SVGSVGElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(STAGE_RECT);

    mounted = await mountEditor(<SvgSlide />);
    const { host, store } = mounted;
    let picId = '';
    await act(async () => {
      store.loadFile(sampleBytes(), 'sample.pptx');
      const deck = store.getState().deck!;
      const pic = insertImage(
        deck,
        deck.slides[0],
        SQUARE_PNG,
        'png',
        0,
        0,
        3000000,
        3000000
      );
      picId = pic.id;
      store.resetHistory();
    });

    const stage = host.querySelector('[data-pptx-stage]') as HTMLDivElement;
    const wideFile = new File([WIDE_PNG as BlobPart], 'replacement.png', {
      type: 'image/png'
    });
    Object.defineProperty(wideFile, 'arrayBuffer', {
      value: async () =>
        WIDE_PNG.buffer.slice(
          WIDE_PNG.byteOffset,
          WIDE_PNG.byteOffset + WIDE_PNG.byteLength
        )
    });

    const makeDragEvent = (type: string, clientX: number, clientY: number) => {
      const ev = new Event(type, { bubbles: true, cancelable: true }) as Event & {
        clientX: number;
        clientY: number;
        dataTransfer: unknown;
      };
      ev.clientX = clientX;
      ev.clientY = clientY;
      ev.dataTransfer = {
        types: ['Files'],
        files: [wideFile],
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => wideFile }],
        dropEffect: 'none'
      };
      return ev;
    };

    // Drag over the picture at top-left (clientX=60, clientY=60 -> inside [0, 3000000] box)
    await act(async () => {
      stage.dispatchEvent(makeDragEvent('dragenter', 60, 60));
      stage.dispatchEvent(makeDragEvent('dragover', 60, 60));
    });
    expect(
      host.querySelector(`[data-image-drop-replace-halo="${picId}"]`)
    ).toBeTruthy();

    const ridBefore = pictureRelationship(
      store.getState().deck!.slides[0].shapes.find((s) => s.id === picId)!.node
    );
    const countBefore = store.getState().deck!.slides[0].shapes.length;

    await act(async () => {
      stage.dispatchEvent(makeDragEvent('drop', 60, 60));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-image-drop-replace-halo]')).toBeNull();
    const afterReplace = store.getState().deck!.slides[0].shapes;
    expect(afterReplace).toHaveLength(countBefore);
    const replaced = afterReplace.find((s) => s.id === picId)!;
    expect(pictureRelationship(replaced.node)).not.toBe(ridBefore);
    expect(replaced.xfrm).toMatchObject({ cx: 3000000, cy: 3000000 });
    expect(readPictureCrop(replaced).cropPct.left).toBe(25);

    // Drag over empty area at bottom-right (clientX=800, clientY=450) -> stage drop overlay -> drop inserts new picture
    await act(async () => {
      stage.dispatchEvent(makeDragEvent('dragenter', 800, 450));
      stage.dispatchEvent(makeDragEvent('dragover', 800, 450));
    });
    expect(host.querySelector('[data-stage-drop-overlay]')).toBeTruthy();

    await act(async () => {
      stage.dispatchEvent(makeDragEvent('drop', 800, 450));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(store.getState().deck!.slides[0].shapes).toHaveLength(
      countBefore + 1
    );

    // Clipboard paste event with an image inserts a new picture on the slide
    const pasteEv = new Event('paste', {
      bubbles: true,
      cancelable: true
    }) as Event & { clipboardData: unknown };
    pasteEv.clipboardData = {
      files: [wideFile],
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => wideFile }]
    };
    await act(async () => {
      stage.dispatchEvent(pasteEv);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(store.getState().deck!.slides[0].shapes).toHaveLength(
      countBefore + 2
    );
  });
});
