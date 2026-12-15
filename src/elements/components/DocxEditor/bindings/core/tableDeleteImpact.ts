// Dry run for "delete this table": which formulas elsewhere stop evaluating?
//
// Deleting a table takes its input values with it. A formula outside the table
// that reads them keeps its last computed number, fails every following
// reconcile, and blocks saving - while itself being non-deletable (formulas are
// del=keep by design). So before a table is deleted, this answers what the
// deletion orphans, by running the pure engine on the document with and without
// the table and diffing which formulas newly fail. The engine is the authority
// on reference resolution; nothing here re-implements it.

import { applyRules, ApplyRulesResult } from './engine';
import { parseExpression } from './formula';
import { scanBindings } from './sfdtAdapter';
import { formatTag, parseTag } from './tagDsl';
import { SfdtBlock, SfdtDocument, SfdtRow } from './sfdtTypes';

export interface OrphanedFormula {
  name: string;
  /** Tags of the surviving occurrences, for unwrapping them to plain text. */
  tags: string[];
}

export interface FormulaRewrite {
  fromTag: string;
  toTag: string;
}

export interface TableDeleteImpact {
  /** What is being deleted, for the confirmation copy. */
  scope: 'table' | 'row' | 'range';
  /** Bound table id when the block is a tagged wrapper, else null. */
  tableId: string | null;
  orphans: OrphanedFormula[];
  rewrites?: FormulaRewrite[];
}

/** Rows of the table at (section, block): a bare table or a cc-wrapped one. */
export function tableRowsAt(
  doc: SfdtDocument,
  sectionIndex: number,
  blockIndex: number
): SfdtRow[] | null {
  const block = tableBlockAt(doc, sectionIndex, blockIndex);
  const rows = !block
    ? undefined
    : Array.isArray(block.rows)
    ? block.rows
    : (
        block.blocks?.find((child) =>
          Array.isArray((child as SfdtBlock).rows)
        ) as SfdtBlock
      )?.rows;
  return Array.isArray(rows) ? (rows as SfdtRow[]) : null;
}

/** The block when it is a table or a block content control wrapping one. */
function tableBlockAt(
  doc: SfdtDocument,
  sectionIndex: number,
  blockIndex: number
): SfdtBlock | null {
  const block = doc.sections?.[sectionIndex]?.blocks?.[blockIndex];
  if (!block) return null;
  if (Array.isArray(block.rows)) return block;
  if (
    block.contentControlProperties &&
    Array.isArray(block.blocks) &&
    block.blocks.some((child) => Array.isArray((child as SfdtBlock).rows))
  )
    return block;
  return null;
}

function boundTableId(block: SfdtBlock): string | null {
  const tag = block.contentControlProperties?.tag;
  if (!tag) return null;
  try {
    const def = parseTag(String(tag));
    return def && def.kind === 'table' ? def.tableId : null;
  } catch {
    return null;
  }
}

/** Names of formulas that failed to evaluate, keyed off diagnostic paths. */
function failedFormulaNames(result: ApplyRulesResult): Set<string> {
  const byPath = new Map<string, string>();
  for (const occurrence of result.index.occurrences) {
    if (occurrence.def.kind === 'formula')
      byPath.set(JSON.stringify(occurrence.path), occurrence.name);
  }
  const failed = new Set<string>();
  for (const diagnostic of result.diagnostics) {
    if (diagnostic.severity !== 'error') continue;
    const name = byPath.get(JSON.stringify(diagnostic.path));
    if (name) failed.add(name);
  }
  return failed;
}

/**
 * Impact of deleting the table at sections[sectionIndex].blocks[blockIndex]
 * (Syncfusion's hierarchical selection index gives exactly those two numbers -
 * the wrapper occupies the block slot). Null when the block is not a table.
 */
export function analyzeTableDeleteImpact(
  doc: SfdtDocument,
  sectionIndex: number,
  blockIndex: number
): TableDeleteImpact | null {
  const block = tableBlockAt(doc, sectionIndex, blockIndex);
  if (!block) return null;
  const trimmed = JSON.parse(JSON.stringify(doc)) as SfdtDocument;
  trimmed.sections?.[sectionIndex]?.blocks?.splice(blockIndex, 1);
  return {
    scope: 'table',
    tableId: boundTableId(block),
    orphans: analyzeBindingOrphans(doc, trimmed)
  };
}

/**
 * Impact of deleting rows [rowStart..rowEnd] of the table at
 * sections[sectionIndex].blocks[blockIndex]. Deleting every row removes the
 * table itself, so that case reports as a table deletion. Null when the block
 * is not a table or the range is out of bounds.
 */
export function analyzeRowDeleteImpact(
  doc: SfdtDocument,
  sectionIndex: number,
  blockIndex: number,
  rowStart: number,
  rowEnd: number
): TableDeleteImpact | null {
  const block = tableBlockAt(doc, sectionIndex, blockIndex);
  if (!block) return null;
  const rows = Array.isArray(block.rows)
    ? block.rows
    : (block.blocks?.find((child) => Array.isArray(child.rows)) as SfdtBlock)
        ?.rows;
  if (!Array.isArray(rows)) return null;
  if (rowStart < 0 || rowEnd < rowStart || rowEnd >= rows.length) return null;
  if (rowEnd - rowStart + 1 >= rows.length)
    return analyzeTableDeleteImpact(doc, sectionIndex, blockIndex);

  const trimmed = JSON.parse(JSON.stringify(doc)) as SfdtDocument;
  const trimmedBlock = trimmed.sections?.[sectionIndex]?.blocks?.[blockIndex];
  const trimmedRows = Array.isArray(trimmedBlock?.rows)
    ? trimmedBlock?.rows
    : trimmedBlock?.blocks?.find((child) => Array.isArray(child.rows))?.rows;
  trimmedRows?.splice(rowStart, rowEnd - rowStart + 1);
  const orphans = analyzeBindingOrphans(doc, trimmed);
  const rewrites = orphans.length ? sumRewrites(doc, trimmed, orphans) : [];
  return {
    scope: 'row',
    tableId: boundTableId(block),
    orphans: rewrites.length ? [] : orphans,
    rewrites
  };
}

/**
 * Each stranded sum's tag without the names the delete removed, or none unless
 * every stranded formula then evaluates again
 */
function sumRewrites(
  doc: SfdtDocument,
  trimmed: SfdtDocument,
  orphans: OrphanedFormula[]
): FormulaRewrite[] {
  const surviving = new Set(
    scanBindings(trimmed).occurrences.map((occurrence) => occurrence.name)
  );
  const removed = new Set(
    scanBindings(doc)
      .occurrences.map((occurrence) => occurrence.name)
      .filter((name) => !surviving.has(name))
  );
  const rewrites: FormulaRewrite[] = [];
  for (const tag of orphans.flatMap((orphan) => orphan.tags)) {
    const def = parseTag(tag);
    if (def?.kind !== 'formula') continue;
    const ast = parseExpression(def.expression);
    const args = topLevelArgs(def.expression);
    if (!('op' in ast) || ast.op !== 'sum' || args.length !== ast.args.length)
      continue;
    const kept = args.filter((arg) => !removed.has(arg));
    if (!kept.length || kept.length === args.length) continue;
    rewrites.push({
      fromTag: tag,
      toTag: formatTag({ ...def, expression: `sum(${kept.join(',')})` })
    });
  }
  if (!rewrites.length) return [];
  const rewritten = JSON.parse(JSON.stringify(trimmed)) as SfdtDocument;
  retagContentControls(rewritten, rewrites);
  return analyzeBindingOrphans(doc, rewritten).length ? [] : rewrites;
}

/** The arguments of a call like `sum(a,b)`, as written */
function topLevelArgs(expression: string): string[] {
  const body = expression.slice(
    expression.indexOf('(') + 1,
    expression.lastIndexOf(')')
  );
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '(') depth++;
    else if (body[i] === ')') depth--;
    else if (body[i] === ',' && !depth) {
      args.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  args.push(body.slice(start).trim());
  return args;
}

function retagContentControls(node: unknown, rewrites: FormulaRewrite[]): void {
  if (!node || typeof node !== 'object') return;
  const props = (node as { contentControlProperties?: { tag?: string } })
    .contentControlProperties;
  const rewrite = rewrites.find(({ fromTag }) => fromTag === props?.tag);
  if (props && rewrite) props.tag = rewrite.toTag;
  for (const value of Object.values(node as Record<string, unknown>))
    retagContentControls(value, rewrites);
}

/**
 * Impact of a prose deletion that removes every occurrence of each tag in
 * `removedTags` (the guard passes only tags whose whole set the selection
 * covers; a partially-covered name keeps a survivor and strands nothing). The
 * orphans are formulas ELSEWHERE that read one of those now-absent names.
 */
export function analyzeRangeDeleteImpact(
  doc: SfdtDocument,
  removedTags: string[]
): TableDeleteImpact {
  const removed = new Set(removedTags);
  const trimmed = JSON.parse(JSON.stringify(doc)) as SfdtDocument;
  stripContentControls(trimmed, removed);
  return {
    scope: 'range',
    tableId: null,
    orphans: analyzeBindingOrphans(doc, trimmed)
  };
}

/** Remove every content control node whose tag is in `tags`, in place. */
function stripContentControls(node: unknown, tags: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = node.length - 1; i >= 0; i--) {
      const child = node[i] as Record<string, unknown>;
      const props = child?.contentControlProperties as
        | { tag?: string }
        | undefined;
      if (props && tags.has(String(props.tag ?? ''))) {
        node.splice(i, 1);
        continue;
      }
      stripContentControls(child, tags);
    }
    return;
  }
  for (const value of Object.values(node as Record<string, unknown>))
    stripContentControls(value, tags);
}

/** Formulas that fail in `trimmed` but evaluated fine in `doc`. */
export function analyzeBindingOrphans(
  doc: SfdtDocument,
  trimmed: SfdtDocument
): OrphanedFormula[] {
  const before = applyRules(doc, { adoptRows: false });
  const after = applyRules(trimmed, { adoptRows: false });
  // Only failures the deletion introduces count; a formula already broken
  // before is not this deletion's dependent.
  const alreadyFailing = failedFormulaNames(before);
  const orphans: OrphanedFormula[] = [];
  for (const name of failedFormulaNames(after)) {
    if (alreadyFailing.has(name)) continue;
    const tags = new Set<string>();
    for (const occurrence of after.index.occurrences) {
      if (occurrence.def.kind === 'formula' && occurrence.name === name)
        tags.add(occurrence.tag);
    }
    if (tags.size) orphans.push({ name, tags: [...tags] });
  }
  orphans.sort((a, b) => a.name.localeCompare(b.name));
  return orphans;
}
