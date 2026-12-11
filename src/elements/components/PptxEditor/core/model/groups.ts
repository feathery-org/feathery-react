import {
  child,
  childrenOf,
  getAttr,
  setAttr,
  el,
  type ONode
} from '../opc/xml';
import { deepClone } from '../opc/deepClone';
import { readShapeNode } from './read';
import { refreshSlideModel } from './import';
import { tableColumns, tableRows } from './table';
import type { Deck, Shape, Slide } from './types';

// Unrotated, unflipped groups (including scaled groups whose direct children
// are unrotated) can be dissolved by mapping each child's bounding box into
// slide EMU space and materializing any inherited <a:grpFill/>.
export function canUngroup(shape: Shape | undefined): boolean {
  if (!shape || shape.type !== 'group' || !shape.xfrm || !shape.spPr)
    return false;
  const { cx, cy, rot, flipH, flipV } = shape.xfrm;
  if (rot || flipH || flipV) return false;
  const xfrm = child(shape.spPr, 'a:xfrm');
  const ext = xfrm && child(xfrm, 'a:chExt');
  if (!ext) return false;
  const chW = Number(getAttr(ext, 'cx')) || 0;
  const chH = Number(getAttr(ext, 'cy')) || 0;
  if (chW <= 0 || chH <= 0) return false;
  if (chW !== cx || chH !== cy) {
    // Non-uniformly scaling a rotated child would require skew; keep grouped.
    const members = childrenOf(shape.node)
      .map((node) => readShapeNode(node))
      .filter((member): member is Shape => !!member);
    if (members.some((member) => member.xfrm?.rot)) return false;
  }
  return true;
}

function groupFillNode(spPr: ONode | undefined): ONode | undefined {
  if (!spPr) return undefined;
  return (
    child(spPr, 'a:solidFill') ||
    child(spPr, 'a:gradFill') ||
    child(spPr, 'a:blipFill')
  );
}

/** A shape inside one of these groups, at any depth, read live from its group */
export function findGroupMember(
  shapes: Shape[],
  shapeId: string
): Shape | undefined {
  for (const group of shapes) {
    if (group.type !== 'group') continue;
    const members = childrenOf(group.node)
      .map((node) => readShapeNode(node))
      .filter((shape): shape is Shape => !!shape);
    const member =
      members.find((candidate) => candidate.id === shapeId) ??
      findGroupMember(members, shapeId);
    if (member) return member;
  }
  return undefined;
}

export function ungroupShape(deck: Deck, slide: Slide, group: Shape): string[] {
  const geometry = group.xfrm;
  const xfrm = group.spPr && child(group.spPr, 'a:xfrm');
  if (!canUngroup(group) || !geometry || !xfrm)
    throw new Error(
      'This group transform cannot be ungrouped without changing its appearance.'
    );
  const offset = child(xfrm, 'a:chOff');
  const chExt = child(xfrm, 'a:chExt');
  const chX = Number((offset && getAttr(offset, 'x')) || 0);
  const chY = Number((offset && getAttr(offset, 'y')) || 0);
  const chW = Number((chExt && getAttr(chExt, 'cx')) || geometry.cx);
  const chH = Number((chExt && getAttr(chExt, 'cy')) || geometry.cy);
  const sx = chW ? geometry.cx / chW : 1;
  const sy = chH ? geometry.cy / chH : 1;
  const inheritedFill = groupFillNode(group.spPr);

  const members = childrenOf(group.node)
    .map((node) => readShapeNode(node))
    .filter((shape): shape is Shape => !!shape);
  for (const member of members) {
    if (!member.xfrm) continue;
    const transform =
      (member.spPr && child(member.spPr, 'a:xfrm')) ||
      child(member.node, 'p:xfrm');
    if (!transform) continue;
    let off = child(transform, 'a:off');
    if (!off) {
      off = el('a:off');
      childrenOf(transform).unshift(off);
    }
    setAttr(
      off,
      'x',
      String(Math.round(geometry.x + (member.xfrm.x - chX) * sx))
    );
    setAttr(
      off,
      'y',
      String(Math.round(geometry.y + (member.xfrm.y - chY) * sy))
    );
    if (sx !== 1 || sy !== 1) {
      let ext = child(transform, 'a:ext');
      if (!ext) {
        ext = el('a:ext');
        childrenOf(transform).push(ext);
      }
      setAttr(ext, 'cx', String(Math.round(member.xfrm.cx * sx)));
      setAttr(ext, 'cy', String(Math.round(member.xfrm.cy * sy)));
      if (member.type === 'table') {
        for (const col of tableColumns(member)) {
          const w = Number(getAttr(col, 'w'));
          if (w > 0) setAttr(col, 'w', String(Math.round(w * sx)));
        }
        for (const row of tableRows(member)) {
          const raw = getAttr(row, 'h');
          if (raw !== undefined) {
            const h = Number(raw);
            if (Number.isFinite(h) && h > 0) {
              setAttr(row, 'h', String(Math.round(h * sy)));
            }
          }
        }
      }
    }
    // Materialize <a:grpFill/> onto the ungrouped child so its background fill
    // doesn't vanish once detached from <p:grpSpPr>.
    if (inheritedFill && member.spPr) {
      const spChildren = childrenOf(member.spPr);
      const grpFillIdx = spChildren.findIndex((node) => 'a:grpFill' in node);
      if (grpFillIdx >= 0) {
        spChildren.splice(grpFillIdx, 1, deepClone(inheritedFill));
      }
    }
  }
  const nodes = childrenOf(slide.spTree);
  const index = nodes.indexOf(group.node);
  if (index < 0) throw new Error('Group is not on this slide.');
  nodes.splice(index, 1, ...members.map((member) => member.node));
  deck.pkg.markDirty(slide.path);
  refreshSlideModel(deck, slide);
  return members.map((member) => member.id);
}
