/**
 * The four verbs on the virtual document (contract sections 3 to 6).
 *
 * `outline`, `read` and `find` read one version of the normal form. `write` is prepared here: its
 * changes are applied in order to a copy of the live document, ids are minted, the pack's
 * finalizers run, and every check runs; the result is the intended document and its facts, a
 * conflict, or a refusal. Nothing here touches the editor: committing and proving a prepared write
 * is the reconciler's and the proof's job.
 */
import { cardTitle } from './card';
import {
  Change,
  ConflictResult,
  FIND_DEFAULT_LIMIT,
  Fact,
  FindInput,
  FindResult,
  FinalizerScope,
  OutlineInput,
  OutlineResult,
  ROOT_ID,
  ReadInput,
  ReadResult,
  RefusedResult,
  Refusal,
  RefusalProblem,
  Warning,
  WriteInput,
  addressedIds,
  isFormatId,
  isNodeId,
  makeRefusal,
  refusedResult,
  stripReadOnlyKeys
} from './envelope';
import {
  IdTable,
  liftInlineFormats,
  mintWritten,
  renameFormatRefs
} from './ids';
import { renderOutline } from './outline';
import type {
  DocumentView,
  FormatTable,
  Pack,
  LaidOutPage,
  Residue
} from './pack';
import {
  FormatEntry,
  NfNode,
  NormalForm,
  ancestorsOf,
  baseOf,
  canonicalJson,
  clone,
  indexTree,
  isPlainObject,
  listAt,
  Placement,
  walk
} from './tree';
import { CheckRecord, CheckRunner, problem, runInvariants } from './verifier';
import { bulkQuery, checkBases } from './verifier/base';
import {
  formatKindProblems,
  formatPropertyProblems,
  newFormatProblems,
  propertyProblems,
  unknownFormatProblems
} from './verifier/schema';
import { TreeDiff, diffTrees } from './diff';
import {
  emitNode,
  isGoneOnAccept,
  makeView,
  matchQuery,
  referencedFormats,
  spanInText
} from './view';

export interface DocumentState {
  pack: Pack;
  view: DocumentView;
  residue: Residue;
  ids: IdTable;
}

// ---------------------------------------------------------------------------------------------
// outline, read, find
// ---------------------------------------------------------------------------------------------

export function outlineVerb(
  state: DocumentState,
  input: OutlineInput,
  readPages?: () => LaidOutPage[] | null
): OutlineResult | RefusedResult {
  const { view, pack } = state;
  const { pageNumber, pagePosition } = input;
  if (pageNumber === undefined && pagePosition === undefined)
    return renderOutline(view, pack, input.depth);
  const pages = readPages?.() ?? null;
  const named = pages ? pagesNamed(pages, input) : [];
  const at = named.length === 1 ? named[0] : -1;
  if (!pages || !pages[at]?.paragraphs.length)
    return refusedResult(makeRefusal([pageProblem(input, pages, named)]));

  const { paragraphs, number } = pages[at];
  const within = new Set<string>();
  for (const { id } of paragraphs) {
    for (const ancestor of ancestorsOf(id, { get: view.placement }))
      within.add(ancestor);
    const paragraph = view.get(id);
    if (paragraph)
      walk(paragraph, pack.tree, (p) => {
        within.add(p.node.id);
      });
  }

  const after = pages.findIndex((p, i) => i > at && p.paragraphs.length);
  const shown =
    number === null
      ? 'it shows no page number'
      : `it shows page number ${number}`;
  const ends =
    after < 0
      ? 'It runs to the end of the document.'
      : `Page ${after + 1} starts in ${pageStarts(pages[after])}.`;
  return {
    ...renderOutline(view, pack, input.depth, within),
    page: `Page ${at + 1} of ${
      pages.length
    } by position (${shown}) starts in ${pageStarts(pages[at])}. ${ends}`
  };
}

/** Where a page starts: its first paragraph and any other paragraph continued from the previous page */
function pageStarts({ paragraphs }: LaidOutPage): string {
  const seen = new Set<string>();
  const starts = paragraphs.filter(({ id, offset }, i) => {
    const isStart = i === 0 || (offset > 0 && !seen.has(id));
    seen.add(id);
    return isStart;
  });
  return starts
    .map(({ id, offset }) => `${id} at character ${offset}`)
    .join(' and ');
}

/** The laid-out pages an outline names, several when restarted numbering repeats a page number */
function pagesNamed(pages: LaidOutPage[], input: OutlineInput): number[] {
  const { pageNumber, pagePosition } = input;
  if (pagePosition !== undefined) return [pagePosition - 1];
  // A document that shows no page numbers is numbered by position
  if (!pages.some((p) => p.number !== null)) return [(pageNumber ?? 0) - 1];
  return pages.flatMap((p, i) => (p.number === pageNumber ? [i] : []));
}

function pageProblem(
  input: OutlineInput,
  pages: LaidOutPage[] | null | undefined,
  named: number[]
): RefusalProblem {
  if (!pages)
    return problem(
      'page-layout-unavailable',
      'No outline was rendered: the editor has not laid the document out into pages.',
      { hint: 'Outline the whole document instead.' }
    );
  if (named.length > 1) {
    const candidates = named.map(
      (i) =>
        `page ${i + 1} by position, starting in ${
          pages[i].paragraphs[0]?.id ?? 'nothing addressable'
        }`
    );
    return problem(
      'page-ambiguous',
      `No outline was rendered: ${named.length} pages show page number ${input.pageNumber}.`,
      {
        hint: `They are ${candidates.join(
          '; '
        )}. Ask the person which one they mean, describing each by what it holds, then outline it with pagePosition.`
      }
    );
  }
  const at = named.length === 1 ? named[0] : -1;
  if (at < 0 || at >= pages.length) {
    const shown = pages.flatMap((p) => (p.number === null ? [] : [p.number]));
    const range =
      input.pageNumber !== undefined && shown.length
        ? `${Math.min(...shown)} to ${Math.max(...shown)}`
        : `1 to ${pages.length}`;
    return problem(
      'page-range',
      'No outline was rendered: the document has no such page.',
      { hint: `Its pages run from ${range}.` }
    );
  }
  return problem(
    'page-layout',
    'No outline was rendered: that page holds nothing the outline can address.',
    { retry: 'do_not_retry' }
  );
}

/** Every node id in an emitted subtree. */
function idsUnder(value: unknown): string[] {
  const out: string[] = [];
  walkWritten(value, (n) => {
    if (typeof n.id === 'string') out.push(n.id);
  });
  return out;
}

export function readVerb(state: DocumentState, input: ReadInput): ReadResult {
  const { view, pack } = state;
  const nodes: ReadResult['nodes'] = [];
  const missing: string[] = [];
  const requestedFormats = new Set<string>();
  for (const id of [...new Set(input.ids)]) {
    if (isFormatId(id)) {
      if (view.nf.formats[id]) requestedFormats.add(id);
      else missing.push(id);
      continue;
    }
    const node = id === ROOT_ID ? view.nf.root : view.get(id);
    if (!node) {
      missing.push(id);
      continue;
    }
    nodes.push(
      emitNode(view, pack, node, {
        properties: input.properties === true,
        stubChildren: id === ROOT_ID || input.children === 'stubs'
      })
    );
  }
  // what a read returns, the model has now seen as it is
  state.ids.settle(idsUnder(nodes));
  const mode = input.formats ?? 'referenced';
  const wanted =
    mode === 'all'
      ? new Set(Object.keys(view.nf.formats))
      : mode === 'referenced'
      ? referencedFormats(pack, nodes)
      : new Set<string>();
  for (const id of requestedFormats) wanted.add(id);
  const formats: ReadResult['formats'] = {};
  for (const id of Object.keys(view.nf.formats))
    if (wanted.has(id))
      formats[id] = {
        base: baseOf(view.nf.formats[id]),
        ...clone(view.nf.formats[id])
      };
  return { ok: true, nodes, formats, missing };
}

export function findVerb(
  state: DocumentState,
  input: FindInput
): FindResult | RefusedResult {
  // A feature is checked as a write checks its property
  const { feature } = input;
  const specs = state.pack.featureSpecs;
  const spec = feature && specs?.find((s) => s.name === feature.name);
  const why =
    feature && specs && !spec
      ? `${feature.name} is not a feature here, find by ${specs
          .map((s) => s.name)
          .join(' or ')}`
      : spec && feature?.value !== undefined && spec.validate(feature.value);
  if (why)
    return refusedResult(
      makeRefusal([
        problem('property-invalid', `Nothing was searched: ${why}.`)
      ])
    );
  const hits = matchQuery(state.view, state.pack, input);
  const limit = input.limit ?? FIND_DEFAULT_LIMIT;
  return {
    ok: true,
    hits: hits.slice(0, limit),
    truncated: hits.length > limit,
    total: hits.length
  };
}

// ---------------------------------------------------------------------------------------------
// write: preparation on the virtual document
// ---------------------------------------------------------------------------------------------

export type PreparedWrite =
  | {
      outcome: 'refused';
      refusal: Refusal;
      checks: CheckRecord[];
      warnings: Warning[];
    }
  | {
      outcome: 'conflict';
      conflict: ConflictResult['conflict'];
      checks: CheckRecord[];
      warnings: Warning[];
    }
  | {
      outcome: 'verified';
      intended: NormalForm;
      intendedResidue: Residue;
      copies: Record<string, string>;
      mapping: Record<string, string>;
      touched: string[];
      finalizerScope: FinalizerScope[];
      facts: Fact[];
      warnings: Warning[];
      checks: CheckRecord[];
      diff: TreeDiff;
      /** The review card's title (`card.ts`). */
      title: string;
    };

/** The engine's format table over a working document: lookups, and interning by content. */
export function makeFormatTable(
  formats: Record<string, FormatEntry>,
  ids: IdTable
): FormatTable {
  return {
    get: (id) => formats[id],
    intern: (entry) => {
      const content = canonicalJson(entry);
      for (const [id, existing] of Object.entries(formats))
        if (canonicalJson(existing) === content) return id;
      const id = ids.mintFormat();
      formats[id] = clone(entry);
      return id;
    }
  };
}

const snippet = (pack: Pack, node: NfNode | undefined): string => {
  const text = node ? pack.text(node) : null;
  if (!text) return '';
  const t = text.replace(/\s+/g, ' ').trim();
  return ` ("${t.length > 60 ? `${t.slice(0, 60)}...` : t}")`;
};

/** A node named by the text it keeps, or the text inside it (a row by its cells), else by kind and id */
function labelOf(pack: Pack, node: NfNode): string {
  const texts: string[] = [];
  walk(node, pack.tree, ({ node: n }) => {
    if (pack.tree.goneOnAccept?.(n)) return false;
    const text = pack.searchText ? pack.searchText(n) : pack.text(n);
    if (text) texts.push(text.split('\0').join(''));
  });
  const t = texts.filter(Boolean).join(' | ').replace(/\s+/g, ' ').trim();
  if (!t) return `${node.kind} ${node.id}`;
  return `"${t.length > 40 ? `${t.slice(0, 40)}...` : t}"`;
}

/** Where an inserted node landed, named by the siblings on either side that no pending deletion removes */
function landing(view: DocumentView, pack: Pack, id: string): string {
  const at = view.placement(id);
  if (!at?.parent || at.key === null) return '';
  const siblings = (listAt(at.parent, at.key) ?? [])
    .filter(isPlainObject)
    .filter((n) => n.id === id || !pack.tree.goneOnAccept?.(n as NfNode));
  const i = siblings.findIndex((n) => n.id === id);
  const before = siblings[i - 1] as NfNode | undefined;
  const after = siblings[i + 1] as NfNode | undefined;
  if (before && after)
    return `, now after ${labelOf(pack, before)} and before ${labelOf(
      pack,
      after
    )}`;
  if (before) return `, now last, after ${labelOf(pack, before)}`;
  if (after) return `, now first, before ${labelOf(pack, after)}`;
  return '';
}

const describeProps = (props: Record<string, unknown>) =>
  Object.entries(props)
    .map(([k, v]) =>
      v === null ? `${k} cleared` : `${k}=${JSON.stringify(v)}`
    )
    .join(', ');

/** Every engine id a write names, on changes and inside written nodes. */
function namedIds(changes: Change[]): Array<{ id: string; at: string }> {
  const out: Array<{ id: string; at: string }> = [];
  changes.forEach((change, i) => {
    for (const id of addressedIds(change))
      if (isNodeId(id)) out.push({ id, at: `changes[${i}]` });
    if ('node' in change)
      walkWritten(change.node, (n) => {
        if (isNodeId(n.id))
          out.push({ id: n.id as string, at: `changes[${i}].node` });
      });
  });
  return out;
}

function walkWritten(
  value: unknown,
  visit: (node: Record<string, unknown>) => void
): void {
  if (Array.isArray(value)) {
    value.forEach((v) => walkWritten(v, visit));
    return;
  }
  if (!isPlainObject(value)) return;
  visit(value);
  for (const child of Object.values(value)) walkWritten(child, visit);
}

/**
 * Where a span's claimed text reads: in the target itself, or in the nodes with text inside it,
 * or else in the nearest node with text around it (a run's paragraph), so a retry can aim at once.
 */
function spanHint(
  view: DocumentView,
  pack: Pack,
  node: NfNode,
  claimed: string
): string {
  const at = (n: NfNode): string | null => {
    const text = pack.text(n);
    if (text === null) return null;
    const span = spanInText(pack, n, claimed);
    return (
      span &&
      `${n.id} reads ${JSON.stringify(text.slice(span.start, span.end))} at [${
        span.start
      }, ${span.end})`
    );
  };
  const found: string[] = [];
  const withText: string[] = [];
  const below = (n: NfNode) => {
    if (found.length >= 5) return;
    if (pack.text(n) !== null) {
      const hit = at(n);
      if (hit) found.push(hit);
      else if (withText.length < 5) withText.push(n.id);
    }
    for (const key of pack.tree.childLists(n))
      for (const c of listAt(n, key) ?? [])
        if (isPlainObject(c)) below(c as NfNode);
  };
  below(node);
  if (!found.length && !withText.length) {
    // nothing with text inside: the nearest node around it that has text
    let p = view.placement(node.id);
    while (p?.parent) {
      if (pack.text(p.parent) !== null) {
        const hit = at(p.parent);
        if (hit) found.push(hit);
        else withText.push(p.parent.id);
        break;
      }
      p = view.placement(p.parent.id);
    }
  }
  if (found.length)
    return `Aim the span where the text is: ${found.join('; ')}.`;
  if (withText.length)
    return `The text is not there as claimed; nodes with text to aim at: ${withText.join(
      ', '
    )}. Copy span from a find hit, or count offsets in the node text as read.`;
  return 'Copy span from a find hit, or count offsets in the node text as read.';
}

export function prepareWrite(
  state: DocumentState,
  write: WriteInput
): PreparedWrite {
  const { pack, view, ids } = state;
  const runner = new CheckRunner();
  const warnings: Warning[] = [];

  // Section 6.2: read-only keys on written nodes are stripped with a warning.
  const strippedKeys = new Set<string>();
  const residueKeys = Object.keys(pack.residueKeys ?? {});
  // A stub written back (`{id, kind}` and its `base`, as `read` with stubs returns children) stands
  // for that node as read, its whole subtree: in place it keeps the node, elsewhere it copies it.
  const STUB_KEYS = new Set(['id', 'kind', 'base']);
  const expandStubs = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(expandStubs);
    if (!isPlainObject(value)) return value;
    const keys = Object.keys(value);
    const id = value.id;
    if (
      typeof id === 'string' &&
      isNodeId(id) &&
      keys.every((k) => STUB_KEYS.has(k)) &&
      view.get(id) &&
      (value.kind === undefined || value.kind === view.get(id)?.kind)
    ) {
      const { node } = stripReadOnlyKeys(clone(view.get(id) as NfNode));
      return node;
    }
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, expandStubs(v)])
    );
  };
  const changes: Change[] = write.changes.map((change) => {
    if (change.kind === 'set') {
      // a property the residue holds is not the model's to set either
      const props = { ...change.props };
      for (const k of residueKeys)
        if (k in props) {
          delete props[k];
          strippedKeys.add(k);
        }
      return { ...clone(change), props };
    }
    if (!('node' in change)) return clone(change);
    const { node, stripped } = stripReadOnlyKeys(
      expandStubs(clone(change.node)) as typeof change.node,
      residueKeys
    );
    stripped.forEach((k) => strippedKeys.add(k));
    return { ...clone(change), node };
  });
  if (strippedKeys.size)
    warnings.push({
      code: 'stripped-read-only',
      message: [
        `Ignored read-only key(s) on written nodes: ${[...strippedKeys].join(
          ', '
        )}.`,
        ...[...strippedKeys].flatMap((k) =>
          pack.residueKeys?.[k] ? [pack.residueKeys[k]] : []
        )
      ].join(' ')
    });
  const refused = (): PreparedWrite => ({
    outcome: 'refused',
    refusal: makeRefusal(runner.problems),
    checks: runner.checks,
    warnings
  });

  // Every engine id named must exist; a set on a format entry must name one that exists.
  runner.run('unknown-id', () => {
    const unknown = namedIds(changes).filter(({ id }) => !view.get(id));
    if (!unknown.length) return [];
    return [
      problem(
        'unknown-id',
        `Nothing was applied: ${unknown
          .map((u) => `${u.at} names ${u.id}`)
          .join('; ')}, which is not a node of this document.`,
        {
          detail: unknown,
          hint: 'Copy every id from outline, read or find exactly as given; nodes you create carry no id or a tmp: id.'
        }
      )
    ];
  });
  // Section 6.4: a node is moved one way. An id deleted or moved by one change and reused inside a
  // node another change writes says the same move twice, and the two readings differ (the captain's
  // table split: the rows were deleted where they were and reused in the new table)
  runner.run('ambiguous-move', () => {
    const reused = new Map<string, string>();
    changes.forEach((change, i) => {
      if (!('node' in change)) return;
      walkWritten(change.node, (n) => {
        if (typeof n.id !== 'string' || !isNodeId(n.id)) return;
        // a replaced node keeps its own id: that is the node in place, not a reuse
        if (change.kind === 'replace' && n === change.node) return;
        if (!reused.has(n.id)) reused.set(n.id, `changes[${i}]`);
      });
    });
    const both = changes.flatMap((change, i) =>
      (change.kind === 'delete' || change.kind === 'move') &&
      reused.has(change.id)
        ? [
            {
              id: change.id,
              at: `changes[${i}]`,
              reusedAt: reused.get(change.id) as string,
              kind: change.kind
            }
          ]
        : []
    );
    if (!both.length) return [];
    return [
      problem(
        'ambiguous-move',
        `Nothing was applied: ${both
          .map(
            (b) =>
              `${b.at} ${b.kind === 'delete' ? 'deletes' : 'moves'} ${
                b.id
              }, which ${b.reusedAt} also reuses`
          )
          .join('; ')}.`,
        {
          detail: both,
          hint: `To move ${both[0].id}, use a move change, or reuse its id in its new place and rewrite its old container without it; not a reuse together with a ${both[0].kind} of the same id.`
        }
      )
    ];
  });
  if (runner.failed) return refused();
  runner.run('unknown-format', () => {
    const missing = changes.flatMap((c, i) =>
      c.kind === 'set' &&
      'formatId' in c.target &&
      !view.nf.formats[c.target.formatId]
        ? [`changes[${i}] names ${c.target.formatId}`]
        : []
    );
    return missing.length
      ? [
          problem(
            'unknown-format',
            `Nothing was applied: ${missing.join(
              '; '
            )}, which is not a format of this document.`,
            { detail: missing }
          )
        ]
      : [];
  });
  if (runner.failed) return refused();

  // Read before write: every carried hash against the live document.
  const conflict = checkBases(view, pack, { ...write, changes }, (id) =>
    ids.isUncertain(id)
  );
  runner.record('base-hashes', !conflict);
  if (conflict) {
    // the conflict hands back each stale node as it is now: the model has read them again
    ids.settle(conflict.stale.flatMap((s) => idsUnder(s.live)));
    return { outcome: 'conflict', conflict, checks: runner.checks, warnings };
  }

  // New format entries and the format references of written nodes.
  const newFormats = { ...write.formats };
  for (const c of changes)
    if ('node' in c) liftInlineFormats(c.node, pack.formatRefKeys, newFormats);
  runner.run('format-entry-rejected', () =>
    newFormatProblems(pack, newFormats)
  );
  const knownFormats = new Set([
    ...Object.keys(view.nf.formats),
    ...Object.keys(newFormats)
  ]);
  const writtenNodes = changes.flatMap((c) => ('node' in c ? [c.node] : []));
  runner.run('unknown-format', () =>
    unknownFormatProblems(pack, writtenNodes, knownFormats)
  );
  if (runner.failed) return refused();
  runner.run('format-kind-mismatch', () =>
    formatKindProblems(pack, writtenNodes, {
      ...view.nf.formats,
      ...newFormats
    })
  );
  if (runner.failed) return refused();

  // Apply the changes, in order, to a copy of the live document.
  const working = clone(view.nf);
  const formatTable = makeFormatTable(working.formats, ids);
  const mapping: Record<string, string> = {};
  const tmpFormats = new Map<string, string>();
  for (const [tmp, entry] of Object.entries(newFormats)) {
    const id = formatTable.intern(entry);
    tmpFormats.set(tmp, id);
    mapping[tmp] = id;
  }
  for (const c of changes)
    if ('node' in c) renameFormatRefs(c.node, pack.formatRefKeys, tmpFormats);

  const written = new WeakSet<object>();
  const applyProblems: RefusalProblem[] = [];
  const factsFor: Array<(after: DocumentView) => Fact> = [];
  // An id written twice (a stub copied into a new place, a kept node beside its copy) names the node
  // the document had: a later change on that id acts on the original, never on a written copy.
  const indexWorking = () => {
    // a node is written when it, or a node it sits in, was written by this write (parents are
    // visited before their children)
    const isWritten = new Map<object, boolean>();
    const out = new Map<string, Placement>();
    walk(working.root, pack.tree, (p) => {
      const mine =
        written.has(p.node) || (!!p.parent && !!isWritten.get(p.parent));
      isWritten.set(p.node, mine);
      const prev = out.get(p.node.id);
      if (!prev || (isWritten.get(prev.node) && !mine)) out.set(p.node.id, p);
    });
    return out;
  };
  let index = indexTree(working.root, pack.tree);
  const reindex = () => {
    index = indexWorking();
  };
  const fail = (invariant: string, what: string, hint?: string) =>
    applyProblems.push(
      problem(invariant, `Nothing was applied: ${what}.`, hint ? { hint } : {})
    );

  /** Give a written node and its nested nodes their kinds, checking each against its place. */
  const prepare = (
    node: Record<string, unknown>,
    parentKind: string,
    key: string,
    at: string
  ): boolean => {
    const kind =
      typeof node.kind === 'string'
        ? node.kind
        : pack.tree.inferKind(node, parentKind, key);
    if (!kind) {
      fail(
        'apply-failed',
        `${at}: cannot tell what kind of node this is from its shape`,
        'Give the node a `kind`, or copy its shape from a node read from the document.'
      );
      return false;
    }
    let ok = true;
    if (isNodeId(node.id)) {
      const original = view.get(node.id as string);
      if (original && original.kind !== kind) {
        fail(
          'id-shape-mismatch',
          `${at}: ${node.id} is a ${original.kind} in the document but is written as a ${kind}`,
          'A node that carries an id is that node, kept or copied; nodes you create carry no id.'
        );
        ok = false;
      }
    }
    if (!pack.tree.accepts(parentKind, key, kind)) {
      fail(
        'apply-failed',
        `${at}: a ${kind} cannot be placed in the ${key} of a ${parentKind}`
      );
      ok = false;
    }
    node.kind = kind;
    for (const listKey of pack.tree.childLists(node as NfNode)) {
      const list = listAt(node, listKey);
      if (!list) continue;
      list.forEach((child, i) => {
        if (!isPlainObject(child)) {
          fail('apply-failed', `${at}.${listKey}[${i}] is not a node`);
          ok = false;
        } else if (!prepare(child, kind, listKey, `${at}.${listKey}[${i}]`))
          ok = false;
      });
    }
    return ok;
  };

  const locate = (id: string, at: string) => {
    const placement = index.get(id);
    if (!placement)
      fail(
        'apply-failed',
        `${at}: ${id} is no longer in the document at this point of the write (an earlier change removed it)`
      );
    return placement;
  };
  const listOf = (parent: NfNode, key: string) =>
    listAt(parent, key) as unknown[];
  const insideOf = (id: string, ancestor: string) => {
    let p = index.get(id)?.parent ?? null;
    while (p) {
      if (p.id === ancestor) return true;
      p = index.get(p.id)?.parent ?? null;
    }
    return false;
  };

  // Changes on one anchor land in the order listed (contract 6.1): each placement after an anchor
  // goes after what the last one placed there, not straight after the anchor.
  const placedAfter = new Map<string, Record<string, unknown>>();
  /** Where a node goes after `anchor`: after the last node placed after it, while that sits beside it. */
  const afterIndex = (
    anchorId: string,
    parent: NfNode,
    key: string,
    anchorIndex: number
  ): number => {
    const last = placedAfter.get(anchorId);
    const list = listOf(parent, key) as unknown[];
    const at = last ? list.indexOf(last) : -1;
    return at > anchorIndex ? at + 1 : anchorIndex + 1;
  };

  changes.forEach((change, i) => {
    const at = `changes[${i}]`;
    switch (change.kind) {
      case 'replace': {
        const target = locate(change.id, at);
        if (!target) return;
        if (!target.parent || target.key === null) {
          fail('apply-failed', `${at}: the root cannot be replaced`);
          return;
        }
        const node = change.node as Record<string, unknown>;
        if (!prepare(node, target.parent.kind, target.key, `${at}.node`))
          return;
        if (node.id === undefined && node.kind === target.node.kind)
          node.id = target.node.id;
        listOf(target.parent, target.key)[target.index] = node;
        written.add(node);
        reindex();
        factsFor.push(() => ({
          kind: 'replaced',
          ids: [String(node.id)],
          summary: `${node.kind} ${change.id}${
            node.id !== change.id ? ` replaced by ${node.id}` : ' replaced'
          }${snippet(pack, node as NfNode)}`
        }));
        return;
      }
      case 'insert_before':
      case 'insert_after': {
        const anchor = locate(change.anchor, at);
        if (!anchor) return;
        if (!anchor.parent || anchor.key === null) {
          fail(
            'apply-failed',
            `${at}: the anchor ${change.anchor} is not in a list`
          );
          return;
        }
        const node = change.node as Record<string, unknown>;
        if (!prepare(node, anchor.parent.kind, anchor.key, `${at}.node`))
          return;
        listOf(anchor.parent, anchor.key).splice(
          change.kind === 'insert_after'
            ? afterIndex(change.anchor, anchor.parent, anchor.key, anchor.index)
            : anchor.index,
          0,
          node
        );
        if (change.kind === 'insert_after')
          placedAfter.set(change.anchor, node);
        written.add(node);
        reindex();
        const where = change.kind === 'insert_after' ? 'after' : 'before';
        factsFor.push((landed) => ({
          kind: 'inserted',
          ids: [String(node.id)],
          summary: `1 ${node.kind} inserted ${where} ${change.anchor}${snippet(
            pack,
            node as NfNode
          )}${landing(landed, pack, String(node.id))}`
        }));
        return;
      }
      case 'delete': {
        const target = locate(change.id, at);
        if (!target) return;
        if (!target.parent || target.key === null) {
          fail('apply-failed', `${at}: the root cannot be deleted`);
          return;
        }
        const removed = target.node;
        listOf(target.parent, target.key).splice(target.index, 1);
        reindex();
        factsFor.push(() => ({
          kind: 'deleted',
          ids: [change.id],
          summary: `${removed.kind} ${change.id} deleted${snippet(
            pack,
            removed
          )}`
        }));
        return;
      }
      case 'move': {
        const target = locate(change.id, at);
        if (!target) return;
        if (!locate(change.anchor, at)) return;
        if (!target.parent || target.key === null) {
          fail('apply-failed', `${at}: the root cannot be moved`);
          return;
        }
        if (change.anchor === change.id || insideOf(change.anchor, change.id)) {
          fail(
            'apply-failed',
            `${at}: ${change.id} cannot move next to ${change.anchor}, which is inside it`
          );
          return;
        }
        const node = target.node;
        listOf(target.parent, target.key).splice(target.index, 1);
        reindex();
        const anchor = index.get(change.anchor);
        if (!anchor?.parent || anchor.key === null) {
          fail(
            'apply-failed',
            `${at}: the anchor ${change.anchor} is not in a list`
          );
          return;
        }
        if (!pack.tree.accepts(anchor.parent.kind, anchor.key, node.kind)) {
          fail(
            'apply-failed',
            `${at}: a ${node.kind} cannot be placed in the ${anchor.key} of a ${anchor.parent.kind}`
          );
          return;
        }
        listOf(anchor.parent, anchor.key).splice(
          change.position === 'after'
            ? afterIndex(change.anchor, anchor.parent, anchor.key, anchor.index)
            : anchor.index,
          0,
          node
        );
        if (change.position === 'after')
          placedAfter.set(change.anchor, node as Record<string, unknown>);
        reindex();
        factsFor.push(() => ({
          kind: 'moved',
          ids: [change.id],
          summary: `${node.kind} ${change.id} moved ${change.position} ${
            change.anchor
          }${snippet(pack, node)}`
        }));
        return;
      }
      case 'set': {
        const t = change.target;
        const props = change.props;
        if ('formatId' in t) {
          const problems = formatPropertyProblems(pack, props, t.formatId);
          if (problems.length) {
            applyProblems.push(...problems);
            return;
          }
          const entry = working.formats[t.formatId];
          for (const [name, value] of Object.entries(props))
            pack.properties.setOnFormat(entry, name, value);
          factsFor.push(() => ({
            kind: 'set',
            ids: [],
            summary: `${describeProps(props)} set on format ${
              t.formatId
            }, shared by ${t.referrers} node(s)`
          }));
          return;
        }
        let targets: string[];
        if ('find' in t)
          targets = matchQuery(view, pack, bulkQuery(t.find)).map((h) => h.id);
        else if ('match' in t) targets = [t.id];
        else targets = t.ids;
        const gone =
          'ids' in t
            ? t.ids.filter((id) => isGoneOnAccept(view, pack, id))
            : [];
        if (gone.length) {
          fail(
            'apply-failed',
            `${at}: a pending deletion removes ${gone.join(', ')}`,
            'Leave what is pending deletion out of the target.'
          );
          return;
        }
        const nodes: NfNode[] = [];
        for (const id of targets) {
          const placement = 'find' in t ? index.get(id) : locate(id, at);
          if (placement) nodes.push(placement.node);
        }
        const kinds = new Map(nodes.map((n) => [n.kind, n]));
        const problems = [...kinds].flatMap(([kind, node]) =>
          propertyProblems(pack, kind, props, node.id, node)
        );
        if (problems.length) {
          applyProblems.push(...problems);
          return;
        }
        if ('match' in t) {
          const node = nodes[0];
          if (!node) return;
          const text = pack.text(node);
          const found =
            text === null
              ? null
              : text.slice(t.match.span.start, t.match.span.end);
          if (
            found === null ||
            found.toLowerCase() !== t.match.text.toLowerCase()
          ) {
            fail(
              'apply-failed',
              `${at}: ${t.id} ${
                text === null
                  ? 'has no text'
                  : `reads ${JSON.stringify(found)} at [${
                      t.match.span.start
                    }, ${t.match.span.end}), not ${JSON.stringify(
                      t.match.text
                    )}`
              }`,
              spanHint(view, pack, node, t.match.text)
            );
            return;
          }
          if (!pack.properties.setOnSpan) {
            fail(
              'apply-failed',
              `${at}: text spans cannot carry their own properties in this document`,
              'Use the ids target.'
            );
            return;
          }
          const why = pack.properties.setOnSpan(
            node,
            t.match.span,
            t.match.text,
            props,
            formatTable
          );
          if (why) {
            fail('apply-failed', `${at}: ${why}`);
            return;
          }
        } else
          for (const node of nodes)
            for (const [name, value] of Object.entries(props))
              pack.properties.setOverride(node, name, value, formatTable);
        reindex();
        factsFor.push(() => ({
          kind: 'set',
          ids: nodes.map((n) => n.id),
          summary: `${describeProps(props)} set on ${nodes.length} node(s)${
            'match' in t ? ` (span "${t.match.text}")` : ''
          }`
        }));
      }
    }
  });
  runner.run('apply-failed', () =>
    applyProblems.filter((p) => p.invariant === 'apply-failed')
  );
  runner.run('id-shape-mismatch', () =>
    applyProblems.filter((p) => p.invariant === 'id-shape-mismatch')
  );
  runner.run('property-invalid', () =>
    applyProblems.filter((p) => p.invariant === 'property-invalid')
  );
  if (runner.failed) return refused();

  // Ids for everything the write created or copied; residue follows kept and copied nodes.
  const minted = mintWritten(
    working.root,
    pack.tree,
    ids,
    (id) => view.placement(id)?.parent?.id ?? null,
    (node) => written.has(node)
  );
  Object.assign(mapping, minted.mapping);

  // What the write itself changed, kept apart from what the finalizers changed after it
  const afterWrite = makeView(clone(working), pack);
  const ofWrite = diffTrees(view, afterWrite, pack);
  const reported: Array<{ name: string; ids: Set<string> }> = [];
  const finalizerFacts: Fact[] = [];
  for (const finalizer of pack.finalizers) {
    const result = finalizer.run(working, {
      before: view,
      formats: formatTable,
      residue: state.residue,
      copies: minted.copies
    });
    reported.push({ name: finalizer.name, ids: new Set(result.ids) });
    finalizerFacts.push(...(result.facts ?? []));
    warnings.push(...(result.warnings ?? []));
  }
  mintWritten(working.root, pack.tree, ids, () => null);
  const after = makeView(working, pack);
  const ofFinalizers = diffTrees(afterWrite, after, pack);
  // a node in neither the document before nor the one after (a copy the write minted and a
  // finalizer removed) was never in the document: it is reported nowhere
  const real = (id: string) => !!view.get(id) || !!after.get(id);
  const idsOf = (d: TreeDiff) => [
    ...d.changed,
    ...d.removed,
    ...d.created,
    ...d.moved
  ];
  const finalizerScope = attributeFinalizerScope(
    reported,
    idsOf(ofFinalizers),
    (id) =>
      (after.get(id) ? after : afterWrite).placement(id)?.parent?.id ?? null,
    (id) => real(id) && !ofWrite.created.has(id)
  ).map((f) => ({ ...f, ids: f.ids.filter(real) }));
  const touched = [
    ...new Set([
      ...idsOf(ofWrite),
      ...idsOf(ofFinalizers),
      ...reported.flatMap((r) => [...r.ids])
    ])
  ].filter(real);

  const intendedResidue: Residue = {};
  walk(working.root, pack.tree, ({ node }) => {
    if (node.id in state.residue)
      intendedResidue[node.id] = state.residue[node.id];
  });
  for (const [copy, original] of Object.entries(minted.copies))
    if (original in state.residue)
      intendedResidue[copy] = clone(state.residue[original]);

  const diff = diffTrees(view, after, pack);
  runInvariants(runner, pack, {
    before: view,
    after,
    changed: diff.changed,
    removed: diff.removed,
    created: diff.created,
    copies: minted.copies
  });
  if (runner.failed) return refused();

  const facts = [...factsFor.map((f) => f(after)), ...finalizerFacts];
  return {
    outcome: 'verified',
    intended: working,
    intendedResidue,
    copies: minted.copies,
    mapping,
    touched,
    finalizerScope,
    facts,
    warnings,
    checks: runner.checks,
    diff,
    title: cardTitle({
      pack,
      before: view,
      after,
      diff,
      derived: new Set(reported.flatMap((r) => [...r.ids]))
    })
  };
}

/**
 * Name the finalizer behind each node the pass touched: the one that reported the node, or the
 * nearest ancestor of it (a run a finalizer dropped from a control it rewrote is that finalizer's).
 * A node no finalizer's report reaches is listed as `unreported`, still the engine's.
 */
function attributeFinalizerScope(
  reported: Array<{ name: string; ids: Set<string> }>,
  touched: Iterable<string>,
  parentOf: (id: string) => string | null,
  reportable: (id: string) => boolean
): FinalizerScope[] {
  const scope = reported.map((r) => ({ name: r.name, ids: [...r.ids] }));
  const unreported: string[] = [];
  for (const id of touched) {
    // the root is no finalizer's node (its list changing is reported on what it holds)
    if (id === ROOT_ID || reported.some((r) => r.ids.has(id))) continue;
    let owner = -1;
    for (let at = parentOf(id); at && owner < 0; at = parentOf(at))
      owner = reported.findIndex((r) => r.ids.has(at as string));
    if (owner >= 0) scope[owner].ids.push(id);
    // a node the write created is the write's, whatever a finalizer did to it
    else if (reportable(id)) unreported.push(id);
  }
  return unreported.length
    ? [...scope, { name: 'unreported', ids: unreported }]
    : scope;
}
