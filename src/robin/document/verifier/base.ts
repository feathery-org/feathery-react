/**
 * Read before write, compare-and-swap on content (contract 2.2 and 6.3, architecture 5.2).
 *
 * Every hash a change carries is compared with the live document the write is applied to: a
 * node's `base`, a format entry's `base`, and the acknowledged counts of a bulk `set` (`total`) and
 * a format-entry `set` (`referrers`). A mismatch means the user changed what the plan was based on:
 * a conflict carrying the live state, never a refusal. A node named without a hash (a `set` or
 * `move` target, an anchor) is stale only when its id was a guess.
 */
import type {
  Change,
  ConflictResult,
  FindInput,
  WriteInput
} from '../envelope';
import { isNodeId } from '../envelope';
import type { DocumentView, Pack } from '../pack';
import { baseOf, NfNode, withoutLists } from '../tree';
import { emitFormats, emitNode, matchQuery, referencedFormats } from '../view';

export type Conflict = ConflictResult['conflict'];

/** Nodes whose own fields reference a format entry. */
export function referrersOf(
  view: DocumentView,
  pack: Pack,
  formatId: string
): string[] {
  return view
    .nodes()
    .filter((node) => {
      return referencedFormats(pack, withoutLists(node, pack.tree)).has(
        formatId
      );
    })
    .map((n) => n.id);
}

/** The query of a bulk target as `find` evaluates it (`limit` does not apply). */
export function bulkQuery(find: FindInput): FindInput {
  const query = { ...find };
  delete query.limit;
  return query;
}

export function checkBases(
  view: DocumentView,
  pack: Pack,
  write: WriteInput,
  /**
   * Ids whose re-anchoring after the user's edit was a guess: a write naming one is stale
   * whatever hash it carries, until the node is read again.
   */
  uncertain: (id: string) => boolean = () => false
): Conflict | null {
  const stale = new Map<string, Conflict['stale'][number]>();
  const bulk: Conflict['bulk'] = [];
  const formats: Conflict['formats'] = [];
  // the node as it is now: its own fields, its children as stubs (a section's subtree is the whole
  // section; the model reads further only what it needs)
  const live = (node: NfNode) =>
    emitNode(view, pack, node, { stubChildren: true });
  /** Compare a carried `base`, the hash of the node's whole subtree */
  const compareBase = (id: string, carried: string | undefined) => {
    if (!isNodeId(id) || carried === undefined || stale.has(id)) return;
    const node = view.get(id);
    if (!node) return; // an unknown id is a refusal, decided before this check
    if (uncertain(id) || baseOf(node) !== carried)
      stale.set(id, { id, base: carried, live: live(node) });
  };
  /** A node named without a hash is stale only when its id was a guess */
  const staleIfGuessed = (id: string) => {
    const node = isNodeId(id) ? view.get(id) : undefined;
    if (node && uncertain(id) && !stale.has(id))
      stale.set(id, { id, live: live(node) } as Conflict['stale'][number]);
  };
  const check = (change: Change) => {
    switch (change.kind) {
      case 'replace':
      case 'delete':
        if (change.base === undefined) staleIfGuessed(change.id);
        else compareBase(change.id, change.base);
        return;
      case 'insert_before':
      case 'insert_after':
        // an anchor that may name the other of two equal siblings places the node in the wrong spot
        staleIfGuessed(change.anchor);
        return;
      case 'move':
        staleIfGuessed(change.id);
        staleIfGuessed(change.anchor);
        return;
      case 'set': {
        const t = change.target;
        if ('ids' in t) t.ids.forEach(staleIfGuessed);
        else if ('match' in t) staleIfGuessed(t.id);
        else if ('find' in t) {
          if (t.find.within) staleIfGuessed(t.find.within);
          const count = matchQuery(view, pack, bulkQuery(t.find)).length;
          if (count !== t.total)
            bulk.push({ find: t.find, total: t.total, live: count });
        } else {
          const entry = view.nf.formats[t.formatId];
          if (!entry) return; // unknown format: a refusal, decided before this check
          const count = referrersOf(view, pack, t.formatId).length;
          const liveBase = baseOf(entry);
          if (count !== t.referrers || liveBase !== t.base)
            formats.push({
              id: t.formatId,
              base: t.base,
              referrers: t.referrers,
              live: count,
              liveBase,
              liveEntry: { base: liveBase, ...entry }
            });
        }
      }
    }
  };
  write.changes.forEach(check);
  if (!stale.size && !bulk.length && !formats.length) return null;
  // the formats the changed nodes now name, so a change made since the read shows without a re-read
  const referenced = emitFormats(
    view,
    referencedFormats(
      pack,
      [...stale.values()].map((s) => s.live)
    )
  );
  return {
    stale: [...stale.values()],
    bulk,
    formats,
    ...(Object.keys(referenced).length ? { referencedFormats: referenced } : {})
  };
}

/** A one-line message for a conflict result. */
export function conflictMessage(conflict: Conflict): string {
  const parts: string[] = [];
  if (conflict.stale.length)
    parts.push(`${conflict.stale.length} node(s) changed since they were read`);
  if (conflict.bulk.length)
    parts.push(
      conflict.bulk
        .map(
          (b) => `a bulk target now matches ${b.live} node(s), not ${b.total}`
        )
        .join('; ')
    );
  for (const f of conflict.formats)
    parts.push(
      f.liveBase !== f.base
        ? `format ${f.id} changed since it was read`
        : `format ${f.id} now has ${f.live} referrer(s), not ${f.referrers}`
    );
  return `${parts.join('; ')}.`;
}
