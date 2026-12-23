/**
 * The read side of one version of the normal form: lookups by id, the pack's annotations
 * (computed once per version and only when asked for), nodes as the engine emits them, and the
 * `find` query matcher shared by the `find` verb and bulk `set` targets.
 */
import type { EmittedNode, FindHit, FindInput } from './envelope';
import { FIND_SNIPPET_MAX, FIND_WITHIN_MAX, ROOT_ID } from './envelope';
import { formatRefsIn } from './ids';
import type { Annotation, DocumentView, Pack } from './pack';
import {
  NfNode,
  NormalForm,
  Placement,
  ancestorsOf,
  baseOf,
  clone,
  hasPendingInside,
  indexTree,
  isPlainObject,
  listAt,
  withoutLists
} from './tree';

export function makeView(nf: NormalForm, pack: Pack): DocumentView {
  const index = indexTree(nf.root, pack.tree);
  let annotations: Map<string, Annotation> | null = null;
  let order: NfNode[] | null = null;
  const view: DocumentView = {
    nf,
    get: (id: string) => index.get(id)?.node,
    placement: (id: string): Placement | undefined => index.get(id),
    annotation: (id: string) => {
      if (!annotations) annotations = pack.annotate(view);
      return annotations.get(id);
    },
    nodes: () => {
      if (!order) order = [...index.values()].map((p) => p.node);
      return order;
    }
  };
  return view;
}

/**
 * A node as `read` returns it (contract 2.3): `id`, `base` and `kind` first on it and every nested
 * node, `usedBy` and `derived` where the pack derives them, `properties` when asked for. With
 * `stubChildren`, child lists hold only `{id, base, kind}` (how the root is read, and every node
 * under `children: "stubs"`).
 */
export function emitNode(
  view: DocumentView,
  pack: Pack,
  node: NfNode,
  {
    properties = false,
    stubChildren = false
  }: { properties?: boolean; stubChildren?: boolean } = {}
): EmittedNode {
  const emit = (n: NfNode, stub: boolean): EmittedNode => {
    const out: Record<string, unknown> = {
      id: n.id,
      base: baseOf(n),
      kind: n.kind
    };
    if (stub) return out as EmittedNode;
    // the node's own fields, then each child list replaced by its emitted children
    const own = clone(
      withoutLists(n, pack.tree, (list) => list.map(() => null))
    ) as Record<string, unknown>;
    // A node's own formats come before its children so they read as the node's
    for (const key of pack.formatRefKeys) if (key in own) out[key] = own[key];
    for (const [key, value] of Object.entries(own))
      if (key !== 'id' && key !== 'kind' && !(key in out)) out[key] = value;
    for (const key of pack.tree.childLists(n)) {
      const list = listAt(n, key);
      const target = listAt(out, key);
      if (!list || !target) continue;
      list.forEach((child, i) => {
        target[i] = isPlainObject(child)
          ? emit(child as NfNode, stubChildren)
          : clone(child);
      });
    }
    const a = view.annotation(n.id);
    if (a?.usedBy?.length) out.usedBy = [...a.usedBy];
    if (a?.derived) out.derived = clone(a.derived);
    if (properties && pack.properties.schema(n.kind))
      out.properties = pack.properties.effective(n, view);
    return out as EmittedNode;
  };
  return emit(node, false);
}

/** Format ids referenced by a node's own content and every node below it. */
export function referencedFormats(pack: Pack, node: unknown): Set<string> {
  return formatRefsIn(node, pack.formatRefKeys);
}

/** The document's entries for these format ids, each with its fresh base */
export function emitFormats(
  view: DocumentView,
  ids: Iterable<string>
): Record<string, { base: string } & Record<string, unknown>> {
  const out: Record<string, { base: string } & Record<string, unknown>> = {};
  for (const id of ids) {
    const entry = view.nf.formats[id];
    if (entry) out[id] = { base: baseOf(entry), ...clone(entry) };
  }
  return out;
}

const clip = (text: string, start: number, end: number): string => {
  if (text.length <= FIND_SNIPPET_MAX) return text;
  const room = FIND_SNIPPET_MAX - (end - start);
  const from = Math.max(
    0,
    Math.min(start - Math.floor(room / 2), text.length - FIND_SNIPPET_MAX)
  );
  return text.slice(from, from + FIND_SNIPPET_MAX);
};

/** Where the words first read in the node's own text, null when only a pending deletion holds them */
export function spanInText(
  pack: Pack,
  node: NfNode,
  words: string
): { start: number; end: number } | null {
  const text = pack.searchText ? pack.searchText(node) : pack.text(node);
  // Deleted text is blanked with NUL, which no real document text holds
  if (text === null || words.includes('\0')) return null;
  const lowered = text.toLowerCase();
  const needle = words.toLowerCase();
  let at = lowered.indexOf(needle);
  if (at < 0) return null;
  // Lowercasing lengthens some letters (İ), so a match counts only between whole letters as written
  const written = new Map<number, number>();
  let length = 0;
  for (let i = 0; i <= text.length; i++) {
    written.set(length, i);
    length += text.charAt(i).toLowerCase().length;
  }
  while (at >= 0) {
    const start = written.get(at);
    const end = written.get(at + needle.length);
    if (start !== undefined && end !== undefined) return { start, end };
    at = lowered.indexOf(needle, at + 1);
  }
  return null;
}

/** Whether accepting the pending changes removes the node, on its own or with a node around it */
export function isGoneOnAccept(
  view: DocumentView,
  pack: Pack,
  id: string
): boolean {
  return [id, ...ancestorsOf(id, { get: view.placement })].some((at) => {
    const node = view.get(at);
    return !!node && !!pack.tree.goneOnAccept?.(node);
  });
}

/** Every node matching a `find` query, in document order, with its hit as `find` reports it. */
export function matchQuery(
  view: DocumentView,
  pack: Pack,
  query: Pick<FindInput, 'text' | 'kind' | 'feature' | 'format' | 'within'>
): FindHit[] {
  const hits: FindHit[] = [];
  for (const node of view.nodes()) {
    if (node.id === ROOT_ID) continue;
    if (query.kind !== undefined && node.kind !== query.kind) continue;
    const ancestors = ancestorsOf(node.id, { get: view.placement }).filter(
      (a) => a !== ROOT_ID
    );
    if (query.within !== undefined && !ancestors.includes(query.within))
      continue;
    // What accepting the pending changes removes is no longer there to point at
    if (isGoneOnAccept(view, pack, node.id)) continue;
    if (
      query.feature !== undefined &&
      !pack
        .features(node, view)
        .some(
          (f) =>
            f.name === query.feature?.name &&
            (query.feature.value === undefined ||
              f.value === query.feature.value)
        )
    )
      continue;
    if (
      query.format !== undefined &&
      !referencedFormats(pack, withoutLists(node, pack.tree)).has(query.format)
    )
      continue;
    const text = pack.text(node);
    const span =
      query.text === undefined ? undefined : spanInText(pack, node, query.text);
    if (span === null) continue;
    const own = text ?? '';
    hits.push({
      id: node.id,
      kind: node.kind,
      within: ancestors.slice(0, FIND_WITHIN_MAX),
      snippet: clip(own, span?.start ?? 0, span?.end ?? 0),
      ...(span ? { span } : {}),
      ...(text !== null && hasPendingInside(node, pack.tree)
        ? { trackedChangesInside: true as const }
        : {})
    });
  }
  return hits;
}
