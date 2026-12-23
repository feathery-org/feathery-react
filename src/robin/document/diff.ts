/** What a write changed, read from the documents before and after it rather than from the changes */
import type { DocumentView, Pack } from './pack';
import {
  canonicalJson,
  childIdLists,
  NfNode,
  ownContentText,
  withoutLists
} from './tree';

export interface TreeDiff {
  /** Existing nodes whose own content changed, that moved, or whose children changed */
  changed: Set<string>;
  removed: Set<string>;
  created: Set<string>;
  moved: Set<string>;
  /** Changed nodes whose only change is which children they hold or their order */
  membershipOnly: Set<string>;
}

function ownFieldsText(node: NfNode, pack: Pack): string {
  return canonicalJson(withoutLists(node, pack.tree));
}

/** Longest common subsequence membership of `a` within `b` (ids common to both, in order) */
function lcsKeep(a: string[], b: string[]): Set<string> {
  const n = a.length;
  const m = b.length;
  const table: number[][] = Array.from({ length: n + 1 }, () =>
    new Array(m + 1).fill(0)
  );
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1)
      table[i][j] =
        a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const keep = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      keep.add(a[i]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  return keep;
}

export function diffTrees(
  before: DocumentView,
  after: DocumentView,
  pack: Pack
): TreeDiff {
  const diff: TreeDiff = {
    changed: new Set(),
    removed: new Set(),
    created: new Set(),
    moved: new Set(),
    membershipOnly: new Set()
  };
  for (const node of before.nodes())
    if (!after.get(node.id)) diff.removed.add(node.id);
  for (const node of after.nodes()) {
    const old = before.get(node.id);
    if (!old) {
      diff.created.add(node.id);
      continue;
    }
    const pa = before.placement(node.id);
    const pb = after.placement(node.id);
    if (pa?.parent?.id !== pb?.parent?.id || pa?.key !== pb?.key) {
      diff.moved.add(node.id);
      diff.changed.add(node.id);
    }
    // compared as canonical text, not hashed: only equality matters here
    if (ownContentText(old, pack.tree) !== ownContentText(node, pack.tree)) {
      diff.changed.add(node.id);
      if (ownFieldsText(old, pack) === ownFieldsText(node, pack))
        diff.membershipOnly.add(node.id);
    }
    // children that stayed under this node but changed order
    const a = childIdLists(old, pack.tree);
    const b = childIdLists(node, pack.tree);
    for (const key of Object.keys(b)) {
      const common = new Set(
        (a[key] ?? []).filter((id) => b[key].includes(id))
      );
      const seqA = (a[key] ?? []).filter((id) => common.has(id));
      const seqB = b[key].filter((id) => common.has(id));
      const keep = lcsKeep(seqA, seqB);
      for (const id of seqB)
        if (!keep.has(id)) {
          diff.moved.add(id);
          diff.changed.add(id);
        }
    }
  }
  return diff;
}
