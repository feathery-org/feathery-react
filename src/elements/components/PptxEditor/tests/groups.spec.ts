import { readFileSync } from 'fs';
import { resolve } from 'path';
import { importDeck } from '../core/model/import';
import { exportDeckBytes } from '../core/model/export';
import { PptxEditorEngine } from '../engine';
import { child, childrenOf, el, getAttr } from '../core/opc/xml';
import { readShapeNode } from '../core/model/read';
import { tableColumns, tableRows } from '../core/model/table';
import { canUngroup } from '../core/model/groups';

const load = () =>
  importDeck(
    new Uint8Array(
      readFileSync(resolve(__dirname, 'fixtures/template1-text-group.pptx'))
    )
  );

it('preserves translated group members, text, and paint order through export and history', () => {
  const deck = load();
  const slide = deck.slides[1];
  const group = slide.shapes.find((shape) => shape.type === 'group')!;
  const members = childrenOf(group.node)
    .map((node) => readShapeNode(node))
    .filter(Boolean);
  const before = members.map((member) => ({
    id: member!.id,
    xfrm: { ...member!.xfrm! }
  }));
  const engine = new PptxEditorEngine(deck);
  engine.execute({
    type: 'set-shape-geometries',
    slideId: slide.path,
    updates: [
      {
        shapeId: group.id,
        geometry: { x: group.xfrm!.x + 95250, y: group.xfrm!.y + 190500 }
      }
    ]
  });
  engine.execute({
    type: 'ungroup-shape',
    slideId: slide.path,
    shapeId: group.id
  });
  const reopened = importDeck(exportDeckBytes(deck)).slides[1];
  expect(
    reopened.shapes.slice(-before.length).map((shape) => shape.id)
  ).toEqual(before.map((shape) => shape.id));
  for (const member of before) {
    expect(
      reopened.shapes.find((shape) => shape.id === member.id)!.xfrm
    ).toEqual({
      ...member.xfrm,
      x: member.xfrm.x + 95250,
      y: member.xfrm.y + 190500
    });
  }
  expect(
    reopened.shapes.some(
      (shape) => shape.text?.paragraphs[0].runs[0]?.text === 'Responsible'
    )
  ).toBe(true);
  engine.undo();
  expect(
    slide.shapes.some(
      (shape) => shape.id === group.id && shape.type === 'group'
    )
  ).toBe(true);
  engine.redo();
  expect(slide.shapes.some((shape) => shape.id === group.id)).toBe(false);
});

it('keeps transformed groups intact rather than silently changing their appearance', () => {
  const deck = load();
  const slide = deck.slides[1];
  const group = slide.shapes.find((shape) => shape.type === 'group')!;
  expect(child(group.spPr!, 'a:xfrm')).toBeTruthy();
  group.xfrm!.rot = 15;
  expect(canUngroup(group)).toBe(false);
  const engine = new PptxEditorEngine(deck);
  expect(() =>
    engine.execute({
      type: 'ungroup-shape',
      slideId: slide.path,
      shapeId: group.id
    })
  ).toThrow('cannot be ungrouped');
  expect(slide.shapes).toContain(group);
});

it('edits text inside a group in place and records it against the group', () => {
  const engine = new PptxEditorEngine(load());
  const slide = engine.readDeck()!.slides[1];
  const group = slide.shapes.find((shape) => shape.type === 'group')!;
  const member = childrenOf(group.node)
    .map((node) => readShapeNode(node))
    .find((shape) => shape?.text?.paragraphs.some((p) => p.runs.length))!;
  const groupBefore = JSON.stringify(
    engine
      .snapshot()
      .document!.slides[1].shapes.find((shape) => shape.id === group.id)
  );
  engine.execute(
    {
      type: 'replace-rich-text',
      slideId: slide.path,
      shapeId: member.id,
      paragraphs: [{ runs: [{ text: 'Owner' }] }]
    },
    { origin: 'assistant' }
  );
  const edited = engine
    .snapshot()
    .document!.slides[1].shapes.find((shape) => shape.id === group.id)!;
  const editedMember = edited.children!.find((shape) => shape.id === member.id)!;
  expect(editedMember.text!.paragraphs[0].runs[0].text).toBe('Owner');
  const record = engine.changes()[0];
  expect(record.targets).toEqual([{ slideId: slide.path, shapeId: group.id }]);

  expect(engine.rejectChange(record.id).ok).toBe(true);
  expect(
    JSON.stringify(
      engine
        .snapshot()
        .document!.slides[1].shapes.find((shape) => shape.id === group.id)
    )
  ).toBe(groupBefore);
});

it('refuses to delete a group member on its own', () => {
  const engine = new PptxEditorEngine(load());
  const slide = engine.readDeck()!.slides[1];
  const group = slide.shapes.find((shape) => shape.type === 'group')!;
  const memberId = readShapeNode(childrenOf(group.node).find((node) => readShapeNode(node))!)!.id;
  expect(() =>
    engine.execute({
      type: 'delete-shapes',
      slideId: slide.path,
      shapeIds: [memberId]
    })
  ).toThrow(/was not found/);
});

it('ungroups scaled groups accurately and materializes inherited grpFill', () => {
  const deck = load();
  const slide = deck.slides[0];
  const groupNode = el('p:grpSp', undefined, [
    el('p:nvGrpSpPr', undefined, [
      el('p:cNvPr', { id: '960', name: 'Scaled Card' }),
      el('p:cNvGrpSpPr'),
      el('p:nvPr')
    ]),
    el('p:grpSpPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '1000000', y: '500000' }),
        el('a:ext', { cx: '3000000', cy: '2000000' }),
        el('a:chOff', { x: '200000', y: '100000' }),
        el('a:chExt', { cx: '1500000', cy: '1000000' })
      ]),
      el('a:solidFill', undefined, [el('a:srgbClr', { val: 'FFFFFF' })])
    ]),
    el('p:sp', undefined, [
      el('p:nvSpPr', undefined, [
        el('p:cNvPr', { id: '961', name: 'Card Rect' }),
        el('p:cNvSpPr'),
        el('p:nvPr')
      ]),
      el('p:spPr', undefined, [
        el('a:xfrm', undefined, [
          el('a:off', { x: '200000', y: '100000' }),
          el('a:ext', { cx: '1500000', cy: '1000000' })
        ]),
        el('a:prstGeom', { prst: 'roundRect' }, [el('a:avLst')]),
        el('a:grpFill')
      ])
    ])
  ]);
  childrenOf(slide.spTree).push(groupNode);
  const group = readShapeNode(groupNode)!;
  slide.shapes.push(group);

  expect(canUngroup(group)).toBe(true);
  const engine = new PptxEditorEngine(deck);
  const res = engine.execute({
    type: 'ungroup-shape',
    slideId: slide.path,
    shapeId: '960'
  });
  expect(res.createdShapeIds).toEqual(['961']);
  const ungrouped = slide.shapes.find((s) => s.id === '961')!;
  expect(ungrouped.xfrm).toMatchObject({
    x: 1000000,
    y: 500000,
    cx: 3000000,
    cy: 2000000
  });
  expect(child(ungrouped.spPr!, 'a:grpFill')).toBeUndefined();
  expect(child(ungrouped.spPr!, 'a:solidFill')).toBeTruthy();
});

it('scales table grid columns and row heights when ungrouping a scaled group', () => {
  const deck = load();
  const slide = deck.slides[0];
  const groupNode = el('p:grpSp', undefined, [
    el('p:nvGrpSpPr', undefined, [
      el('p:cNvPr', { id: '970', name: 'Scaled Table Group' }),
      el('p:cNvGrpSpPr'),
      el('p:nvPr')
    ]),
    el('p:grpSpPr', undefined, [
      el('a:xfrm', undefined, [
        el('a:off', { x: '500000', y: '500000' }),
        el('a:ext', { cx: '3657600', cy: '1828800' }),
        el('a:chOff', { x: '0', y: '0' }),
        el('a:chExt', { cx: '1828800', cy: '914400' })
      ])
    ]),
    el('p:graphicFrame', undefined, [
      el('p:nvGraphicFramePr', undefined, [
        el('p:cNvPr', { id: '971', name: 'Grouped Table' }),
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
  childrenOf(slide.spTree).push(groupNode);
  const group = readShapeNode(groupNode)!;
  slide.shapes.push(group);

  const engine = new PptxEditorEngine(deck);
  engine.execute({
    type: 'ungroup-shape',
    slideId: slide.path,
    shapeId: '970'
  });

  const reopened = importDeck(exportDeckBytes(deck));
  const table = reopened.slides[0].shapes.find((s) => s.id === '971')!;
  expect(table.type).toBe('table');
  expect(table.xfrm).toMatchObject({
    x: 500000,
    y: 500000,
    cx: 3657600,
    cy: 1828800
  });
  expect(tableColumns(table).map((col) => Number(getAttr(col, 'w')))).toEqual([
    1828800, 1828800
  ]);
  expect(tableRows(table).map((row) => Number(getAttr(row, 'h')))).toEqual([
    914400, 914400
  ]);
});
