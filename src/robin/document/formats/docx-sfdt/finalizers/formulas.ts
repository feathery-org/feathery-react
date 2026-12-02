/**
 * Formula recompute and field fan-out: after the changes, the product's binding engine
 * (`applyRules`, given the values before the change so it can tell what was edited) computes every
 * formula, carries an edited field's value to its other occurrences, and re-renders field values in
 * their type's display; each control whose text differs takes the engine's text: its first run
 * keeps its id and look, any other run goes, as the editor's own write does. The summary gives each
 * recomputed value's change and names a sum that leaves out something nothing defines.
 */
import type { FactDetail } from '../../../envelope';
import type { Finalizer } from '../../../pack';
import type { NfNode } from '../../../tree';
import {
  cmp,
  sub
} from '../../../../../elements/components/DocxEditor/bindings/core/decimal';
import type { FieldType } from '../../../../../elements/components/DocxEditor/bindings/core/tagDsl';
import {
  isNumericType,
  isValueError,
  parseDisplay,
  renderDisplay
} from '../../../../../elements/components/DocxEditor/bindings/core/valueTypes';
import { KIND } from '../adapter/keys';
import { bindingState, computeBindingState } from '../features/binding';
import { revisionsIn } from '../adapter/revisions';
import { arr } from '../util';

/**
 * Write a bound control's text as the editor's own write does: its first run keeps its id and look
 * and takes the text, the other runs go, and every other inline (a bookmark end, a field) stays
 * where it was. Returns the ids changed, empty when the control already reads `text`.
 */
export function setControlText(control: NfNode, text: string): string[] {
  const host = Array.isArray(control.inlines)
    ? control
    : arr<NfNode>(control.blocks).find((b) => b.kind === KIND.paragraph);
  if (!host) return [];
  const inlines = arr<NfNode>(host.inlines);
  // a run pending deletion is another card's: it stays where it is and is not the control's text
  const deleted = (i: NfNode) =>
    revisionsIn(i.pending).some((r) => r.kind === 'Deletion');
  const runs = inlines.filter((i) => i.kind === KIND.run && !deleted(i));
  const first = runs[0];
  if (first && first.text === text && runs.length === 1) return [];
  const run: NfNode = first
    ? { ...first, text }
    : ({ kind: KIND.run, text } as unknown as NfNode);
  const out: NfNode[] = [];
  let placed = false;
  for (const inline of inlines) {
    if (inline.kind !== KIND.run || deleted(inline)) out.push(inline);
    else if (!placed) {
      out.push(run);
      placed = true;
    }
  }
  if (!placed) out.push(run);
  host.inlines = out;
  return [
    control.id,
    ...(host !== control ? [host.id] : []),
    ...(first ? [first.id] : [])
  ];
}

/**
 * The text a bound control reads now, as the binding engine reads it (`ccText`): its own inlines, or
 * every inline of its blocks, through nested controls, less what is pending deletion.
 */
function controlText(control: NfNode): string {
  const inlines = Array.isArray(control.inlines)
    ? arr<NfNode>(control.inlines)
    : arr<NfNode>(control.blocks).flatMap((b) => arr<NfNode>(b.inlines));
  let out = '';
  for (const i of inlines) {
    if (revisionsIn(i.pending).some((r) => r.kind === 'Deletion')) continue;
    if (i.kind === KIND.control) out += controlText(i);
    else if (i.kind === KIND.run) out += String(i.text ?? '');
  }
  return out;
}

/** How far a numeric value moved, in its own display (`+$1,714.95`), or nothing when either side is not a number */
function changeOf(
  fieldType: FieldType,
  before: string,
  after: string
): string | undefined {
  if (!isNumericType(fieldType)) return undefined;
  try {
    const change = sub(
      parseDisplay(fieldType, after),
      parseDisplay(fieldType, before)
    );
    if (cmp(change, '0') === 0) return undefined;
    const shown = renderDisplay(fieldType, change);
    return change.startsWith('-') ? shown : `+${shown}`;
  } catch (error) {
    if (isValueError(error)) return undefined;
    throw error;
  }
}

/** At most this many values are named in the summary; the detail lists them all. */
const NAMED_IN_SUMMARY = 6;

export const formulasFinalizer: Finalizer = {
  name: 'formulas',
  run(after, { before }) {
    const state = computeBindingState(
      after,
      // the document before is a settled view: its state is cached
      bindingState(before.nf).result.values
    );
    const ids = new Set<string>();
    // every control whose text this pass wrote: the value it derived, by node, before and after
    const detail: FactDetail[] = [];
    const changeById = new Map<string, string>();
    for (const write of state.result.writes) {
      for (const occurrence of state.result.index.occurrences.filter(
        (o) => o.tag === write.tag
      )) {
        const control = state.nodeAt(occurrence.path);
        if (!control || control.kind !== KIND.control) continue;
        const changed = setControlText(control, write.text);
        if (!changed.length) continue;
        changed.forEach((id) => ids.add(id));
        const name = (control.binding as { name?: unknown } | undefined)?.name;
        // before is what the control read before the write (review finding 5); a control the
        // write created read nothing before
        const was = before.get(control.id);
        const wasText = was ? controlText(was) : undefined;
        const nowText = controlText(control);
        const change =
          wasText !== undefined
            ? changeOf(occurrence.def.fieldType, wasText, nowText)
            : undefined;
        if (change) changeById.set(control.id, change);
        detail.push({
          id: control.id,
          ...(typeof name === 'string' ? { name } : {}),
          ...(wasText !== undefined ? { before: wasText } : {}),
          after: nowText
        });
      }
    }
    // a formula the write itself created (a copied row's line total) is the engine's value too, even
    // where the copy already read it
    for (const occurrence of state.result.index.occurrences) {
      const control = state.nodeAt(occurrence.path);
      if (!control || control.kind !== KIND.control || before.get(control.id))
        continue;
      const binding = control.binding as
        | { name?: unknown; expr?: unknown }
        | undefined;
      if (typeof binding?.expr !== 'string') continue;
      if (detail.some((d) => d.id === control.id)) continue;
      // in the fact's ids too, with no before (review finding 7)
      ids.add(control.id);
      detail.push({
        id: control.id,
        ...(typeof binding.name === 'string' ? { name: binding.name } : {}),
        after: controlText(control)
      });
    }
    const list = [...ids];
    // a value whose text is the same before and after was kept: the engine put back its own value
    // over what the write left there (a model edit into a formula's run); it stays in the detail
    const kept = detail.filter(
      (d) => d.before !== undefined && d.before === d.after
    );
    const moved = detail.filter((d) => !kept.includes(d));
    const quote = (v: unknown) => JSON.stringify(v);
    const label = (d: FactDetail) => `${d.name ?? 'value'} ${d.id}`;
    const named = (
      entries: FactDetail[],
      render: (d: FactDetail) => string
    ): string =>
      entries.slice(0, NAMED_IN_SUMMARY).map(render).join('; ') +
      (entries.length > NAMED_IN_SUMMARY
        ? `; and ${entries.length - NAMED_IN_SUMMARY} more in detail`
        : '');
    const summary = [
      ...(moved.length
        ? [
            `${
              moved.length
            } bound value(s) recomputed, carried or re-rendered: ${named(
              moved,
              (d) =>
                d.before === undefined
                  ? `${label(d)}: ${quote(d.after)} (new)`
                  : `${label(d)}: ${quote(d.before)} to ${quote(d.after)}${
                      changeById.has(d.id) ? ` (${changeById.get(d.id)})` : ''
                    }`
            )}`
          ]
        : []),
      ...(kept.length
        ? [
            `${kept.length} bound value(s) kept: ${named(
              kept,
              (d) =>
                `${label(d)}: kept at ${quote(d.after)} (the engine owns it)`
            )}`
          ]
        : [])
    ].join('. ');
    // A sum this write left naming something undefined, not one the document already had
    const missingBefore = new Set(
      bindingState(before.nf)
        .result.diagnostics.filter((d) => d.code === 'missing-reference')
        .map((d) => d.message)
    );
    const missing = state.result.diagnostics.filter(
      (d) => d.code === 'missing-reference' && !missingBefore.has(d.message)
    );
    const missingIds = missing.flatMap((d) => state.nodeAt(d.path)?.id ?? []);
    return {
      ids: list,
      facts: [
        ...(detail.length
          ? [
              {
                kind: 'finalizer',
                name: 'formulas',
                ids: list,
                summary,
                detail
              }
            ]
          : []),
        ...(missing.length
          ? [
              {
                kind: 'finalizer',
                name: 'formulas',
                ids: missingIds,
                summary: missing.map((d) => d.message).join('. ')
              }
            ]
          : [])
      ]
    };
  }
};
