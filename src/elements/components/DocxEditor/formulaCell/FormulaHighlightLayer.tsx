import React, { useEffect, useRef, useState } from 'react';
import { featheryWindow } from '../../../../utils/browser';
import { FormulaReference, HighlightArea } from '../bindings/formulaHighlights';

interface Box {
  key: string;
  color: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Props {
  editor: any;
  references: FormulaReference[];
  /** Changes whenever the document re-lays out, so the outlines are re-measured. */
  layoutKey: unknown;
}

interface PageRect {
  page: any;
  x: number;
  y: number;
  width: number;
  height: number;
}

// Every on-page fragment of a table: a table split across pages is laid out as
// one widget per page, all sharing the body block index.
function tableFragments(editor: any, area: HighlightArea): any[] {
  const out: any[] = [];
  for (const page of editor.documentHelper?.pages ?? [])
    for (const body of page.bodyWidgets ?? []) {
      if (body.sectionIndex !== area.section) continue;
      for (const widget of body.childWidgets ?? [])
        if (widget?.tableFormat && widget.index === area.block)
          out.push(widget);
    }
  return out;
}

function cellRect(cell: any): PageRect | null {
  const row = cell.containerWidget;
  const page = row?.containerWidget?.containerWidget?.page;
  if (!row || !page) return null;
  const marginLeft = Number(cell.margin?.left) || 0;
  const marginRight = Number(cell.margin?.right) || 0;
  return {
    page,
    x: cell.x - marginLeft,
    y: row.y,
    width: cell.width + marginLeft + marginRight,
    height: row.height
  };
}

function areaCells(editor: any, area: HighlightArea): any[] {
  const cells: any[] = [];
  for (const table of tableFragments(editor, area))
    for (const row of table.childWidgets ?? [])
      for (const cell of row.childWidgets ?? []) {
        if (area.kind === 'cell') {
          if (row.rowIndex === area.row && cell.cellIndex === area.cellIndex)
            cells.push(cell);
          continue;
        }
        const span = Number(cell.cellFormat?.columnSpan) || 1;
        const first = cell.columnIndex;
        const last = first + span - 1;
        if (
          row.rowIndex >= area.top &&
          row.rowIndex <= area.bottom &&
          last >= area.left &&
          first <= area.right
        )
          cells.push(cell);
      }
  return cells;
}

// One outline per page for each area, so a column reads as one box like Excel.
function areaRects(editor: any, area: HighlightArea): PageRect[] {
  const byPage = new Map<any, PageRect>();
  for (const cell of areaCells(editor, area)) {
    const rect = cellRect(cell);
    if (!rect) continue;
    const seen = byPage.get(rect.page);
    if (!seen) {
      byPage.set(rect.page, rect);
      continue;
    }
    const right = Math.max(seen.x + seen.width, rect.x + rect.width);
    const bottom = Math.max(seen.y + seen.height, rect.y + rect.height);
    seen.x = Math.min(seen.x, rect.x);
    seen.y = Math.min(seen.y, rect.y);
    seen.width = right - seen.x;
    seen.height = bottom - seen.y;
  }
  return [...byPage.values()];
}

// Merges a named column's cells (one area per row) into runs of touching cells.
function mergeRuns(rects: PageRect[]): PageRect[] {
  const sorted = [...rects].sort((a, b) => a.x - b.x || a.y - b.y);
  const out: PageRect[] = [];
  for (const rect of sorted) {
    const last = out[out.length - 1];
    if (
      last &&
      last.page === rect.page &&
      Math.abs(last.x - rect.x) < 1 &&
      Math.abs(last.width - rect.width) < 1 &&
      Math.abs(last.y + last.height - rect.y) < 1.5
    ) {
      last.height = rect.y + rect.height - last.y;
      continue;
    }
    out.push({ ...rect });
  }
  return out;
}

function measure(
  editor: any,
  references: FormulaReference[],
  host: HTMLElement
): Box[] {
  const helper = editor?.documentHelper;
  const viewer = helper?.viewerContainer as HTMLElement | undefined;
  if (!viewer) return [];
  const zoom = Number(editor.zoomFactor) || 1;
  const hostBox = host.getBoundingClientRect();
  const viewerBox = viewer.getBoundingClientRect();
  const offsetX = viewerBox.left - hostBox.left - viewer.scrollLeft;
  const offsetY = viewerBox.top - hostBox.top - viewer.scrollTop;
  const boxes: Box[] = [];
  const drawn = new Set<string>();
  references.forEach((reference, r) => {
    // A repeated reference shares its color; one outline is enough.
    const id = reference.text.replace(/\s+/g, '');
    if (drawn.has(id)) return;
    drawn.add(id);
    const rects = mergeRuns(
      reference.areas.flatMap((area) => areaRects(editor, area))
    );
    rects.forEach((rect, i) => {
      const page = rect.page.boundingRectangle;
      if (!page) return;
      boxes.push({
        key: `${r}-${i}`,
        color: reference.color,
        left: offsetX + page.x + rect.x * zoom,
        top: offsetY + page.y + rect.y * zoom,
        width: rect.width * zoom,
        height: rect.height * zoom
      });
    });
  });
  return boxes;
}

// Colored outlines over the cells a formula reads, drawn above the editor's
// canvas. Purely visual: it never takes the pointer.
export default function FormulaHighlightLayer({
  editor,
  references,
  layoutKey
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [clip, setClip] = useState<{ width: number; height: number } | null>(
    null
  );

  useEffect(() => {
    const host = hostRef.current;
    const viewer = editor?.documentHelper?.viewerContainer as
      | HTMLElement
      | undefined;
    if (!host || !viewer || !references.length) {
      setBoxes([]);
      return undefined;
    }
    let frame = 0;
    const run = () => {
      frame = 0;
      try {
        setBoxes(measure(editor, references, host));
        const hostBox = host.getBoundingClientRect();
        const viewerBox = viewer.getBoundingClientRect();
        // The editor's scrollbars are not part of the page.
        setClip({
          width: viewerBox.left - hostBox.left + viewer.clientWidth,
          height: viewerBox.top - hostBox.top + viewer.clientHeight
        });
      } catch {
        setBoxes([]);
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    run();
    viewer.addEventListener('scroll', schedule, { passive: true });
    const win = featheryWindow();
    win.addEventListener('resize', schedule);
    editor.addEventListener?.('zoomFactorChange', schedule);
    editor.addEventListener?.('viewChange', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      viewer.removeEventListener('scroll', schedule);
      win.removeEventListener('resize', schedule);
      editor.removeEventListener?.('zoomFactorChange', schedule);
      editor.removeEventListener?.('viewChange', schedule);
    };
  }, [editor, references, layoutKey]);

  return (
    <div
      ref={hostRef}
      aria-hidden
      css={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 2
      }}
    >
      <div
        css={{
          position: 'absolute',
          left: 0,
          top: 0,
          overflow: 'hidden'
        }}
        style={{ width: clip?.width ?? 0, height: clip?.height ?? 0 }}
      >
        {boxes.map((box) => (
          <div
            key={box.key}
            css={{
              position: 'absolute',
              boxSizing: 'border-box',
              borderRadius: 1
            }}
            style={{
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
              border: `2px solid ${box.color}`,
              background: `${box.color}14`
            }}
          />
        ))}
      </div>
    </div>
  );
}
