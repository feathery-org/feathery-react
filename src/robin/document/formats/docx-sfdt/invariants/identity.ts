/**
 * Structural identity: a content control holds what its place requires (inlines inside a
 * paragraph, blocks among blocks), a paragraph holds inlines, and a table, row, cell, or new
 * section holds at least one row, cell, or block, so the editor never opens a container it would
 * drop or fail on
 */
import type { Invariant } from '../../../pack';
import type { NfNode } from '../../../tree';
import { KIND } from '../adapter/keys';
import { refusal } from './common';

const NON_EMPTY_LIST: Partial<Record<string, string>> = {
  [KIND.table]: 'rows',
  [KIND.row]: 'cells',
  [KIND.cell]: 'blocks'
};

function missingContent(node: NfNode, placementKey: string): boolean {
  if (node.kind === KIND.paragraph) return !Array.isArray(node.inlines);
  const listKey = NON_EMPTY_LIST[node.kind];
  if (listKey) {
    const list = node[listKey];
    return !Array.isArray(list) || list.length === 0;
  }
  if (node.kind !== KIND.control) return false;
  const inInlines =
    placementKey === 'inlines' || placementKey.endsWith('/inlines');
  return inInlines ? !Array.isArray(node.inlines) : !Array.isArray(node.blocks);
}

export const controlShape: Invariant = {
  name: 'control',
  cards: ['control'],
  check({ after, created, changed }) {
    const bad = [...created, ...changed]
      .map((id) => after.get(id))
      .filter(
        (n): n is NfNode =>
          !!n &&
          (missingContent(n, after.placement(n.id)?.key ?? '') ||
            // Emptying an existing section lands as a tracked deletion
            (n.kind === KIND.section &&
              created.has(n.id) &&
              !(n.blocks as unknown[] | undefined)?.length))
      );
    if (!bad.length) return [];
    return [
      refusal(
        'control',
        `node(s) ${bad
          .map((n) => n.id)
          .join(
            ', '
          )} hold the wrong content for their place: a control inside a paragraph holds inlines, a control among blocks holds blocks, a paragraph holds inlines (empty when it has none), and a table, row, cell, or new section holds at least one row, cell, or block.`,
        bad.map((n) => ({ id: n.id })),
        ['control']
      )
    ];
  }
};
