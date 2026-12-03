// Harness entry: the real DocxEditor with bindings on, opened on the costs
// fixture, so editable formula cells can be tried without a form or backend.
// Not part of the package build.

import React from 'react';
import { createRoot } from 'react-dom/client';
import DocxEditor from '../../src/elements/components/DocxEditor';
import { featheryDoc } from '../../src/utils/browser';
import {
  formatTag,
  parseTag
} from '../../src/elements/components/DocxEditor/bindings/core/tagDsl';
import { buildCostsFixture } from '../../src/elements/components/DocxEditor/bindings/core/tests/fixtures/costsFixture';

// Feathery's init() normally sets this up; the editor loads Syncfusion through it.
(globalThis as any).scriptjsLoadPromise = import('scriptjs');

// The fixture writes formulas with names (sum(costs.line_total)); the mock
// shows them Excel style instead, as cell references. Costs: header row 1,
// lines 2-3, Subtotal 4, Tax 5, Total 6, amounts in D. Expenses: the same
// shape in column B. A formula outside a table names its table (costs!D6).
const POSITIONAL: Record<string, string> = {
  'line_total|r-1': 'mul(B2,C2)',
  'line_total|r-2': 'mul(B3,C3)',
  costs_subtotal: 'sum(D2:D3)',
  costs_tax: 'mul(D4,tax_rate)',
  grand_total: 'sum(costs!D4:D5)',
  expenses_subtotal: 'sum(B2:B3)',
  expenses_tax: 'mul(B4,tax_rate)',
  expenses_total: 'sum(B4:B5)',
  combined_total: 'sum(costs!D6,expenses!B6)'
};

function rewriteAsCellRefs(node: any): void {
  if (Array.isArray(node)) {
    node.forEach(rewriteAsCellRefs);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const props = node.contentControlProperties;
  const def: any = props?.tag ? parseTag(props.tag) : null;
  if (def?.kind === 'formula') {
    const expression =
      POSITIONAL[`${def.name}|${def.options?.row}`] ?? POSITIONAL[def.name];
    if (expression) props.tag = formatTag({ ...def, expression });
  }
  Object.values(node).forEach(rewriteAsCellRefs);
}

const doc = buildCostsFixture();
rewriteAsCellRefs(doc);
const sfdt = JSON.stringify(doc);

createRoot(featheryDoc().getElementById('root') as HTMLElement).render(
  <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
    <DocxEditor
      source={{ sfdt }}
      fileName='proposal'
      bindings={{ enabled: true }}
      onSave={() => undefined}
    />
  </div>
);
