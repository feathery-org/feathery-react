/**
 * The pack through the engine, end to end, on the flagship document, with an editor stand-in that
 * holds the bytes (the splice path needs nothing more; the native seams run in the headless lane).
 */
import * as fs from 'fs';
import * as path from 'path';
import { ReadResult, Verb, VerbResult, validateVerbResult } from '../../../envelope';
import { conformanceProblems, packProblems } from '../../../pack';
import { DocumentSession } from '../../../session';
import { baseOf, NfNode } from '../../../tree';
import { makeView } from '../../../view';
import { prepareWrite } from '../../../verbs';
import { docxPack } from '../index';
import { cardAuthor } from '../adapter/revisions';
import { scanBindings } from '../../../../../elements/components/DocxEditor/bindings/core/sfdtAdapter';

const corpus = path.join(__dirname, 'corpus');
const flagship = fs.readFileSync(path.join(corpus, 'flagship-v4b.sfdt.json'), 'utf8');

class ByteHost {
  doc: string;
  opens = 0;
  constructor(doc: string) {
    this.doc = doc;
  }
  serialize() {
    return this.doc;
  }
  open(s: string) {
    this.doc = s;
    this.opens += 1;
  }
  canUndo() {
    return false;
  }
  undo() {}
  canRedo() {
    return false;
  }
  redo() {}
  readOnly() {
    return false;
  }
}

function mount(doc = flagship) {
  const host = new ByteHost(doc);
  const session = new DocumentSession({ pack: docxPack, host, target: { type: 'envelope', id: 'env' }, editorId: 'ed' });
  let turn = 0;
  const call = (verb: string, input: unknown): VerbResult => {
    const out = session.dispatch(verb as Verb, { turnId: `turn-${turn}`, editorId: 'ed', target: { type: 'envelope', id: 'env' }, input });
    if (out.status !== 'ok') throw new Error(JSON.stringify(out));
    expect(validateVerbResult(verb as never, out.result)).toEqual({ ok: true });
    return out.result;
  };
  return { host, session, call, next: () => (turn += 1) };
}
const nodeOf = (r: VerbResult, id: string) => (r as ReadResult).nodes.find((n) => n.id === id) as ReadResult['nodes'][number];

describe('the format pack', () => {
  it('is complete and passes the conformance suite over the corpus', () => {
    const fixtures = Object.fromEntries(fs.readdirSync(corpus).map((f) => [f, fs.readFileSync(path.join(corpus, f), 'utf8')]));
    expect(conformanceProblems(docxPack, fixtures)).toEqual([]);
    expect(packProblems(docxPack)).toEqual([]);
  });

  it('describes the document and reads bindings with their readers and computed values', () => {
    const { session, call } = mount();
    expect(session.descriptor()).toEqual(expect.objectContaining({ format: 'docx-sfdt', readOnly: false }));
    const row = nodeOf(call('read', { ids: ['n133'] }), 'n133');
    const cells = JSON.stringify(row);
    expect(cells).toContain('"name":"line_total"');
    expect(cells).toContain('"usedBy":["n228"]');
    expect(cells).toContain('"derived":{"value":"7686');
    const hits = call('find', { text: 'stock' }) as { hits: Array<{ id: string; kind: string }> };
    expect(hits.hits.some((h) => h.kind === 'paragraph')).toBe(true);
    const formulas = call('find', { feature: { name: 'formula' } }) as { total: number };
    expect(formulas.total).toBeGreaterThan(10);
  });

  it("reads each node's own format before its children, so a cell's format is not read as its row's (Hilb ffb38cdf)", () => {
    const { call } = mount();
    const row = nodeOf(call('read', { ids: ['n133'] }), 'n133') as unknown as Record<string, unknown>;
    const cell = (row.cells as Array<Record<string, unknown>>)[0];
    expect(Object.keys(row).indexOf('style')).toBeLessThan(Object.keys(row).indexOf('cells'));
    expect(Object.keys(cell).indexOf('style')).toBeLessThan(Object.keys(cell).indexOf('blocks'));
  });

  it('outlines at block level: rows and text boxes with a preview, no runs or cells, never a hash', () => {
    const { session, call } = mount();
    const outline = call('outline', {}) as { lines: string; depth: number };
    const lines = outline.lines.split('\n');
    const kinds = new Set(lines.map((l) => l.trim().split(' ')[1]).filter(Boolean));
    expect(kinds.has('run')).toBe(false);
    expect(kinds.has('cell')).toBe(false);
    // the grammar: <id> <kind> <pack detail>, never a base
    const view = session.state.view;
    for (const line of lines) {
      const m = /^\s*(n\d+) (\w+)/.exec(line);
      if (!m) continue; // a story label
      expect(line).not.toContain(baseOf( view.get(m[1]) as NfNode).slice(0, 8));
    }
    // the cover title sits in a text box and a row's cells are joined: both findable from the outline
    expect(lines.find((l) => / shape text box "Commercial Combined Insurance Proposal"$/.test(l))).toBeDefined();
    expect(lines.some((l) => / row "Buildings \| 12 \| \$640\.50 \| \$7,686\.00"/.test(l))).toBe(true);
    // find still searches the full text, not the preview
    expect((call('find', { text: 'valid from' }) as { total: number }).total).toBeGreaterThan(0);
    // the flagship outline stays small: about 3.7k tokens at three characters a token
    expect(outline.lines.length).toBeLessThan(12000);
    // an explicit depth renders every kind
    expect((call('outline', { depth: 6 }) as { lines: string }).lines).toMatch(/ run "/);
  });

  it('describes the look of every list a paragraph style or a paragraph uses, so a new item joins one that shows (Hilb 08d37625, ef32ffbe)', () => {
    const doc = JSON.parse(flagship);
    doc.styles = [
      ...doc.styles,
      { name: 'List Bullet', type: 'Paragraph', basedOn: 'Normal', paragraphFormat: { listFormat: { listId: 3 } } },
      { name: 'List Number', type: 'Paragraph', basedOn: 'Normal', paragraphFormat: { listFormat: { listId: 4, listLevelNumber: 1 } } }
    ];
    doc.lists = [
      { listId: 3, abstractListId: 30 },
      { listId: 4, abstractListId: 40 },
      { listId: 5, abstractListId: 50 }
    ];
    doc.abstractLists = [
      { abstractListId: 30, levels: [{ listLevelPattern: 'Bullet', numberFormat: '\uf0b7', characterFormat: { fontFamily: 'Symbol' } }] },
      { abstractListId: 40, levels: [{ listLevelPattern: 'UpRoman', numberFormat: '%1.' }, { listLevelPattern: 'LowLetter', numberFormat: '%1.%2)' }] },
      { abstractListId: 50, levels: [{ listLevelPattern: 'Bullet', numberFormat: '' }] }
    ];
    const item = (text: string) => ({ paragraphFormat: { listFormat: { listId: 5, listLevelNumber: 0 } }, inlines: [{ text }] });
    doc.sections[0].blocks.push(item('First item'), item('Second item'));
    expect(mount(JSON.stringify(doc)).session.descriptor().listStyles).toEqual([
      { name: 'List Bullet', listId: 3, look: 'bullet', marker: '\uf0b7', font: 'Symbol' },
      { name: 'List Number', listId: 4, look: 'numbered', marker: 'I.a)' },
      { listId: 5, look: 'bullet', marker: '' }
    ]);
    expect(mount().session.descriptor()).not.toHaveProperty('listStyles');
  });

  it('adds a row beside an anchor named from the outline', () => {
    const { call, next } = mount();
    const lines = (call('outline', {}) as { lines: string }).lines.split('\n');
    const [, id] = /^\s*(n\d+) table/.exec(lines.find((l) => / table /.test(l)) as string) as RegExpExecArray;
    const table = nodeOf(call('read', { ids: [id] }), id) as unknown as { rows: Array<Record<string, unknown>>; };
    const row = table.rows[1];
    const copy = JSON.parse(JSON.stringify(row, (k, v) => (k === 'id' || k === 'base' || k === 'shape' ? undefined : v)));
    next();
    const r = call('write', { intent: 'Add a line.', changes: [{ kind: 'insert_after', anchor: row.id, node: copy }] }) as { ok: boolean };
    expect(r).toEqual(expect.objectContaining({ ok: true }));
  });

  it('a span aimed at a run names its paragraph and where the text reads there (matrix-1 T1)', () => {
    const { session, call } = mount();
    const para = session.state.view.nodes().find((n) => n.kind === 'paragraph' && /valid from/.test(JSON.stringify(n))) as NfNode;
    const run = (para.inlines as NfNode[]).find((i) => i.kind === 'run' && /valid from/.test(String(i.text))) as NfNode;
    const r = call('write', { intent: 'Bold it.', changes: [{ kind: 'set', target: { id: run.id, match: { text: 'valid from', span: { start: 0, end: 10 } } }, props: { bold: true } }] }) as { ok: boolean; refusal: { hint: string } };
    expect(r.ok).toBe(false);
    expect(r.refusal.hint).toMatch(new RegExp(`${para.id} reads "valid from" at \\[\\d+, \\d+\\)`));
  });

  it('finds a formula by its feature whatever the control is titled (QA-1: the client titles controls by name)', () => {
    const control = (tag: string, title: string, text: string) => ({ inlines: [{ text }], contentControlProperties: { lockContents: true, tag, color: '#00000000', title, type: 'Text' } });
    const doc = JSON.stringify({
      sections: [
        {
          blocks: [
            { inlines: [{ text: 'Auto ' }, control('[[name=AutoPremium|type=currency]]', 'AutoPremium', '$1,000.00')] },
            { inlines: [{ text: 'Home ' }, control('[[name=HomePremium|type=currency]]', 'HomePremium', '$2,000.00')] },
            { inlines: [{ text: 'Total ' }, control('[[name=TotalAnnualPremium|expr=sum(AutoPremium,HomePremium)]]', 'TotalAnnualPremium', '$3,000.00')] }
          ]
        }
      ]
    });
    const { call } = mount(doc);
    const all = call('find', { feature: { name: 'formula' } }) as { total: number; hits: Array<{ kind: string }> };
    expect(all.total).toBe(1);
    expect(all.hits[0].kind).toBe('control');
    expect((call('find', { feature: { name: 'formula', value: 'TotalAnnualPremium' } }) as { total: number }).total).toBe(1);
    expect((call('find', { feature: { name: 'binding' } }) as { total: number }).total).toBe(3);
  });

  it('describes the binding errors that hold saving at the node they name (Hilb 54cbff54)', () => {
    const control = (tag: string, title: string, text: string) => ({ inlines: [{ text }], contentControlProperties: { lockContents: true, tag, color: '#00000000', title, type: 'Text' } });
    const doc = (expr: string) =>
      JSON.stringify({
        sections: [
          {
            blocks: [
              { inlines: [{ text: 'Umbrella ' }, control('[[name=Row4Fees|type=currency]]', 'Row4Fees', '$149.95')] },
              { inlines: [{ text: 'Total ' }, control(`[[name=Row4Total|expr=${expr}]]`, 'Row4Total', '…')] }
            ]
          }
        ]
      });
    const broken = mount(doc('sum(Row4Premium,Row4Fees)')).session;
    const total = broken.state.view.nodes().find((n) => n.kind === 'control' && JSON.stringify(n.binding).includes('Row4Total')) as NfNode;
    expect(broken.descriptor().bindingErrors).toEqual([expect.objectContaining({ id: total.id, message: expect.stringContaining('Row4Premium') })]);
    expect(mount(doc('sum(Row4Fees)')).session.descriptor()).not.toHaveProperty('bindingErrors');
  });

  it('lets a total read a blank number (Hilb f02471c8)', () => {
    const control = (tag: string, title: string, text: string) => ({ inlines: [{ text }], contentControlProperties: { lockContents: true, tag, color: '#00000000', title, type: 'Text' } });
    const doc = JSON.stringify({
      sections: [
        {
          blocks: [
            { inlines: [{ text: 'Prior term ' }, control('[[name=PriorTermPremium|type=currency]]', 'PriorTermPremium', '')] },
            { inlines: [{ text: 'Total' }] }
          ]
        }
      ]
    });
    const { session, call } = mount(doc);
    expect(session.descriptor()).not.toHaveProperty('bindingErrors');
    const total = session.state.view.nodes().find((n) => n.kind === 'paragraph' && JSON.stringify(n).includes('"Total"')) as NfNode;
    const node = { kind: 'paragraph', inlines: [{ kind: 'run', text: 'Total ' }, { kind: 'control', binding: { name: 'PriorTermTotalPremium', expr: 'sum(PriorTermPremium)', type: 'currency' }, inlines: [{ kind: 'run', text: '$0.00' }] }] };
    const out = call('write', { intent: 'Add the prior term total.', changes: [{ kind: 'replace', id: total.id, base: baseOf(total), node }] }) as { ok: boolean };
    expect(out.ok).toBe(true);
    expect(session.descriptor()).not.toHaveProperty('bindingErrors');
  });

  it('flags a paragraph or row holding tracked changes in the outline and on find hits, since its text joins both sides', () => {
    const doc = JSON.stringify({
      sections: [
        {
          blocks: [
            { inlines: [{ text: 'About ' }, { text: 'Hilb Group', revisionIds: ['d1'] }, { text: 'Hilb', revisionIds: ['i1'] }] },
            { inlines: [{ text: 'Untouched' }] },
            { rows: [{ cells: [{ blocks: [{ inlines: [{ text: 'Premium ' }, { text: '$1,000', revisionIds: ['i1'] }] }] }] }] }
          ]
        }
      ],
      revisions: [
        { author: 'Robin', date: '2026-10-19T00:00:00Z', revisionType: 'Deletion', revisionId: 'd1' },
        { author: 'Robin', date: '2026-10-19T00:00:00Z', revisionType: 'Insertion', revisionId: 'i1' }
      ]
    });
    const { call } = mount(doc);
    const lines = (call('outline', {}) as { lines: string }).lines.split('\n');
    expect(lines.find((l) => l.includes('"About Hilb GroupHilb"'))).toMatch(/tracked changes inside/);
    expect(lines.find((l) => / row /.test(l))).toMatch(/tracked changes inside/);
    expect(lines.find((l) => l.includes('Untouched'))).not.toMatch(/tracked changes/);
    const hits = (text: string) => (call('find', { text }) as { hits: Array<{ trackedChangesInside?: boolean }> }).hits;
    expect(hits('Hilb').map((h) => h.trackedChangesInside)).toEqual([true]);
    expect(hits('Untouched').map((h) => h.trackedChangesInside)).toEqual([undefined]);
    const shallow = (call('outline', { depth: 3 }) as { lines: string }).lines.split('\n');
    expect(shallow.find((l) => / cell /.test(l))).toMatch(/"Premium \$1,000" \(tracked changes inside: by Robin\)/);
    const sections = (call('find', { kind: 'section' }) as { hits: Array<{ trackedChangesInside?: boolean }> }).hits;
    expect(sections.map((h) => h.trackedChangesInside)).toEqual([undefined]);
  });

  it("finds no text in a person's pending deletion of a whole paragraph, and still finds a paragraph they deleted part of", () => {
    const doc = JSON.stringify({
      sections: [
        {
          blocks: [
            { characterFormat: { revisionIds: ['p1'] }, inlines: [{ text: 'Commercial lines', revisionIds: ['p1'] }] },
            { inlines: [{ text: 'Commercial ' }, { text: 'auto', revisionIds: ['p1'] }] },
            { inlines: [{ text: 'Commercial property' }] }
          ]
        }
      ],
      revisions: [{ author: 'Reviewer', date: '2026-11-24T00:00:00Z', revisionType: 'Deletion', revisionId: 'p1' }]
    });
    const { call } = mount(doc);
    const hits = (call('find', { text: 'Commercial' }) as { hits: Array<{ snippet: string; trackedChangesInside?: boolean }> }).hits;
    expect(hits.map((h) => [h.snippet, h.trackedChangesInside])).toEqual([
      ['Commercial auto', true],
      ['Commercial property', undefined]
    ]);
  });

  it('searches, formats and hints only at words no pending deletion removes (BUG-107)', () => {
    const run = (text: string, deleted = false) => ({ characterFormat: {}, text, ...(deleted ? { revisionIds: ['p1'] } : {}) });
    const para = (...inlines: unknown[]) => ({ paragraphFormat: {}, characterFormat: {}, inlines });
    const paragraphs = (deleted: boolean) => JSON.stringify({
      sections: [
        {
          blocks: [
            para(run('Property deductible')),
            para(run('Flood '), run('deductible', deleted), run(' excluded')),
            para(run('Old deductible, ', true), run('new deductible'))
          ]
        }
      ],
      revisions: [{ author: 'Broker', date: '2026-12-22T00:00:00Z', revisionType: 'Deletion', revisionId: 'p1' }]
    });
    const find = (native: string, text = 'deductible') => mount(native).call('find', { text }) as { total: number; hits: Array<{ id: string; snippet: string; span: { start: number } }> };
    const found = find(paragraphs(true));
    expect(found.hits.map((h) => [h.snippet, h.span.start])).toEqual([
      ['Property deductible', 9],
      ['Old deductible, new deductible', 20]
    ]);
    expect(find(paragraphs(true), '\0').total).toBe(0);

    const bold = (target: unknown) => {
      const { host, call } = mount(paragraphs(true));
      const result = call('write', { intent: 'bold', changes: [{ kind: 'set', target, props: { bold: true } }] });
      const boldRuns = JSON.parse(host.doc).sections[0].blocks.map((b: any) => b.inlines.some((r: any) => r.characterFormat?.bold));
      return { result, boldRuns };
    };
    const beforeDeletion = find(paragraphs(false)).total;
    expect(bold({ find: { text: 'deductible' }, total: beforeDeletion }).result).toMatchObject({ ok: false, conflict: { bulk: [{ total: 3, live: 2 }] } });
    expect(bold({ find: { text: 'deductible' }, total: found.total })).toMatchObject({ result: { ok: true }, boldRuns: [true, false, true] });

    const missed = bold({ id: found.hits[1].id, match: { text: 'deductible', span: { start: 0, end: 10 } } }).result;
    expect(missed).toMatchObject({ ok: false, refusal: { hint: expect.stringContaining('[20, 30)') } });
  });

  it('refuses formatting a paragraph struck since it was read, and names an insert by the neighbours that stay', () => {
    const run = (text: string, struck = false) => ({ characterFormat: {}, text, ...(struck ? { revisionIds: ['p1'] } : {}) });
    const para = (inlines: unknown[], struck = false) => ({ paragraphFormat: {}, characterFormat: struck ? { revisionIds: ['p1'] } : {}, inlines });
    const native = (struck: boolean) => JSON.stringify({
      sections: [{ blocks: [para([run('Alpha')]), para([run('Struck paragraph', struck)], struck), para([run('Old ', struck), run('Omega')])] }],
      revisions: struck ? [{ author: 'Broker', date: '2026-12-23T00:00:00Z', revisionType: 'Deletion', revisionId: 'p1' }] : []
    });
    const { host, call } = mount(native(false));
    const [alpha, struck] = ['Alpha', 'Struck paragraph'].map((text) => (call('find', { text }) as { hits: Array<{ id: string }> }).hits[0].id);
    host.doc = native(true);

    const bold = call('write', { intent: 'bold', changes: [{ kind: 'set', target: { ids: [struck] }, props: { bold: true } }] });
    expect(bold).toMatchObject({ ok: false, refusal: { invariant: 'apply-failed' } });
    expect(host.doc).toBe(native(true));

    const inserted = call('write', { intent: 'add a line', changes: [{ kind: 'insert_after', anchor: alpha, node: { kind: 'paragraph', inlines: [{ kind: 'run', text: 'New' }] } }] }) as { facts: Array<{ summary: string }> };
    expect(inserted.facts[0].summary).toContain('now after "Alpha" and before "Omega"');
  });

  it.each([
    ['i\u0307stanbul office', '\u0130stanbul', 'i\u0307stanbul'],
    ['\u0130zmir deductible', 'deductible', 'deductible'],
    ['\u0130stanbul office', '\u0130stanbul', '\u0130stanbul'],
    ['AL\u0130 (Ali)', 'Ali', 'Ali']
  ])('finds and hints at the whole word in %j when lowercasing changes its length', (text, words, written) => {
    const { call } = mount(JSON.stringify({ sections: [{ blocks: [{ paragraphFormat: {}, characterFormat: {}, inlines: [{ characterFormat: {}, text }] }] }] }));
    const [hit] = (call('find', { text: words }) as { hits: Array<{ id: string; span: { start: number; end: number } }> }).hits;
    expect(text.slice(hit.span.start, hit.span.end)).toBe(written);

    const bold = (span: { start: number; end: number }) => call('write', { intent: 'bold', changes: [{ kind: 'set', target: { id: hit.id, match: { text: words, span } }, props: { bold: true } }] });
    expect(bold({ start: 0, end: 1 })).toMatchObject({ ok: false, refusal: { hint: expect.stringContaining(`[${hit.span.start}, ${hit.span.end})`) } });
    expect(bold(hit.span)).toMatchObject({ ok: true });
  });

  const williams = path.join(process.env.ROBIN_DOCUMENT_PRIVATE_CORPUS ?? '/nonexistent', 'hilb-williams.sfdt.json');
  (fs.existsSync(williams) ? it : it.skip)('refuses the captain\'s table split, which deleted rows and reused their ids in the new table, as ambiguous-move (private corpus only)', () => {
    const { call } = mount(fs.readFileSync(williams, 'utf8'));
    const run = JSON.parse(fs.readFileSync(path.join(__dirname, 'runs', 'captain-split-run.json'), 'utf8')) as { input: unknown };
    const r = call('write', run.input) as { ok: boolean; refusal?: { invariant: string; destroyed: string } };
    expect(r.ok).toBe(false);
    expect(r.refusal?.invariant).toBe('ambiguous-move');
    expect(r.refusal?.destroyed).toMatch(/deletes n768, which changes\[1\] also reuses/);
  });
  (fs.existsSync(williams) ? it : it.skip)('finds the client document\'s TotalAnnualPremium formula (private corpus only)', () => {
    const { call } = mount(fs.readFileSync(williams, 'utf8'));
    expect((call('find', { feature: { name: 'formula', value: 'TotalAnnualPremium' } }) as { total: number }).total).toBe(1);
  });

  it('a rewritten formula pending as a tracked replacement counts once: the old control is paired by its marker', () => {
    const { host, session, call } = mount();
    const control = session.state.view.nodes().find((n) => n.kind === 'control' && typeof (n.binding as { expr?: unknown } | undefined)?.expr === 'string' && Array.isArray(n.inlines)) as NfNode;
    const name = String((control.binding as { name: string }).name);
    const count = () => scanBindings(JSON.parse(host.doc)).occurrences.filter((o) => o.name === name).length;
    const before = count();
    expect(before).toBeGreaterThan(0);
    const read = nodeOf(call('read', { ids: [control.id] }), control.id) as unknown as Record<string, unknown>;
    const node = JSON.parse(JSON.stringify(read, (k, v) => (['base', 'shape', 'usedBy', 'derived', 'pending'].includes(k) ? undefined : v)));
    node.binding = { ...node.binding, expr: `mul(${node.binding.expr},1)` };
    const r = call('write', { intent: 'Write the formula out.', changes: [{ kind: 'replace', id: control.id, base: read.base, node }] }) as { ok: boolean };
    expect(r.ok).toBe(true);
    // both controls are in the document until the card is resolved; the bindings count the new one
    expect(count()).toBe(before);
  });

  it('refuses deleting a bound table that formulas read, naming them (WP2 T9)', () => {
    const { call } = mount();
    const control = nodeOf(call('read', { ids: ['n534'] }), 'n534');
    const r = call('write', { intent: 'Delete the motor table.', changes: [{ kind: 'delete', id: 'n534', base: control.base }] }) as {
      ok: boolean;
      refusal: { invariant: string; read: string[]; destroyed: string; problems?: Array<{ invariant: string }> };
    };
    expect(r.ok).toBe(false);
    expect(r.refusal.invariant).toBe('orphaned-dependents');
    expect(r.refusal.read).toEqual(['binding']);
    expect(r.refusal.destroyed).toContain('summary_subtotal');
  });

  it('copies a bound row: new identity minted, formulas recomputed, committed by splice and proved', () => {
    const { host, call } = mount();
    const read = call('read', { ids: ['n169', 'n119'] });
    const row = nodeOf(read, 'n169');
    const table = nodeOf(read, 'n119');
    const strip = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as object).filter(([k]) => !['base', 'shape', 'usedBy', 'derived'].includes(k)).map(([k, x]) => [k, strip(x)])) : v;
    const result = call('write', {
      intent: 'Add another Stock line to the property premium table.',
      changes: [{ kind: 'insert_after', anchor: 'n169', node: strip(row) }]
    }) as { ok: boolean; committed: boolean; landed: string; facts: Array<{ kind: string; name?: string; summary: string }>; trace: { committed: { seams: string[] }; proof: { outcome: string } }; refusal?: unknown; };
    expect(result.refusal).toBeUndefined();
    expect(result).toEqual(expect.objectContaining({ ok: true, committed: true, landed: 'card' }));
    expect(result.trace.committed.seams).toEqual(['splice']);
    expect(result.trace.proof.outcome).toBe('passed');
    // the Stock row holds the start of a bookmark the table keeps: the copy leaves it out
    expect(result.facts.map((f) => f.name ?? f.kind)).toEqual(expect.arrayContaining(['inserted', 'bookmarks', 'rows', 'formulas']));
    expect(host.opens).toBe(1);
    // the spliced document carries Robin's insertion, grouped under the turn
    const doc = JSON.parse(host.doc);
    expect(doc.revisions).toEqual(expect.arrayContaining([expect.objectContaining({ revisionType: 'Insertion', author: cardAuthor('turn-0'), customData: expect.stringContaining('"changeSetId":"turn-0"') })]));
    const outline = (call('outline', { depth: 4 }) as { lines: string }).lines;
    expect(outline).toMatch(/row=property-r4/);
  });

  it('carries an edited field to its other occurrences', () => {
    const { host, call } = mount();
    const control = nodeOf(call('read', { ids: ['n15'] }), 'n15');
    const run = (control.inlines as Array<{ id: string; text: string }>)[0];
    const r = call('write', {
      intent: 'Rename the client.',
      changes: [{ kind: 'replace', id: run.id, base: (run as unknown as { base: string }).base, node: { ...JSON.parse(JSON.stringify(run)), base: undefined, shape: undefined, text: 'Contoso Foods' } }]
    }) as { ok: boolean; facts: Array<{ name?: string; ids: string[] }>; refusal?: unknown };
    expect(r.refusal).toBeUndefined();
    expect(r.facts.find((f) => f.name === 'formulas')?.ids.length).toBeGreaterThan(1);
    expect((host.doc.match(/Contoso Foods/g) ?? []).length).toBeGreaterThan(2);
  });

  it('refuses separating a bookmark start from its end', () => {
    const { call } = mount();
    const start = nodeOf(call('read', { ids: ['n172'] }), 'n172');
    expect(start.kind).toBe('bookmark');
    const r = call('write', { intent: 'Remove the bookmark start.', changes: [{ kind: 'delete', id: 'n172', base: start.base }] }) as { refusal: { invariant: string } };
    expect(r.refusal.invariant).toBe('bookmark-pair-broken');
  });

  it('inserts a paragraph and deletes another by splice, reversibly', () => {
    const { call } = mount();
    const read = call('read', { ids: ['n36', 'n38', 'n35'] });
    const heading = nodeOf(read, 'n36');
    const section = nodeOf(read, 'n35');
    const body = nodeOf(read, 'n38');
    const r = call('write', {
      intent: 'Add an introduction line and drop the conditions paragraph.',
      changes: [
        { kind: 'insert_after', anchor: 'n36', node: { style: body.style, markStyle: body.markStyle, inlines: [{ text: 'This section covers buildings, contents and stock.' }] } },
        { kind: 'delete', id: 'n38', base: body.base }
      ]
    }) as { ok: boolean; trace: { proof: { outcome: string; reversible: boolean } }; refusal?: unknown };
    expect(r.refusal).toBeUndefined();
    expect(r.trace.proof).toEqual(expect.objectContaining({ outcome: 'passed', reversible: true }));
    expect(heading.kind).toBe('paragraph');
  });
});

describe('the commit plan', () => {
  const planFor = (edit: (nf: { root: NfNode; formats: Record<string, Record<string, unknown>> }) => void) => {
    const host = new ByteHost(flagship);
    const session = new DocumentSession({ pack: docxPack, host, target: { type: 'envelope', id: 'env' } });
    const state = session.state;
    const intended = JSON.parse(JSON.stringify(state.view.nf));
    edit(intended);
    return docxPack.reconcile.plan({
      turnId: 't',
      before: state.view,
      intended: makeView(intended, docxPack),
      beforeResidue: state.residue,
      intendedResidue: state.residue,
      beforeNative: flagship
    });
  };
  const find = (n: NfNode, id: string): NfNode | null => {
    if (n.id === id) return n;
    for (const v of Object.values(n)) {
      const kids = Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v as object).flatMap((x) => (Array.isArray((x as { blocks?: unknown }).blocks) ? (x as { blocks: NfNode[] }).blocks : [])) : [];
      for (const k of kids as NfNode[]) if (k && typeof k === 'object' && typeof k.id === 'string') {
        const hit = find(k, id);
        if (hit) return hit;
      }
    }
    return null;
  };

  it('a text change inside a body paragraph is the native tracked text seam', () => {
    const p = planFor((nf) => {
      (find(nf.root, 'n39') as NfNode).text = 'Cover is subject to the general conditions in the schedule.';
    });
    expect([p.steps.map((s) => s.seam), p.landed, p.history]).toEqual([['text'], 'card', 'editor']);
    const [op] = p.steps[0].payload as Array<{ hi: string; oldMid: string; newMid: string }>;
    expect(op.hi).toBe('1;1');
    expect(op.oldMid.length).toBeGreaterThan(0);
  });

  it('a character format change is the native format seam, landing immediately', () => {
    const p = planFor((nf) => {
      nf.formats.fBold = { bold: true };
      (find(nf.root, 'n39') as NfNode).style = 'fBold';
    });
    expect([p.steps.map((s) => s.seam), p.landed]).toEqual([['format'], 'immediate']);
  });

  it('a write that changes nothing lands nothing', () => {
    const p = planFor(() => undefined);
    expect([p.steps, p.landed]).toEqual([[], 'immediate']);
  });

  it('table structure and header text are spliced', () => {
    const row = planFor((nf) => {
      const table = find(nf.root, 'n50') as NfNode;
      (table.rows as NfNode[]).pop();
    });
    expect([row.steps.map((s) => s.seam), row.history]).toEqual([['splice'], 'engine']);
    const header = planFor((nf) => {
      (find(nf.root, 'n23') as NfNode).text = 'Proposal for';
    });
    expect(header.steps.map((s) => s.seam)).toEqual(['splice']);
  });
});

describe('verifying a write the model got wrong', () => {
  it('refuses a new bound table placed inside an existing bound table control', () => {
    const host = new ByteHost(flagship);
    const session = new DocumentSession({ pack: docxPack, host, target: { type: 'envelope', id: 'env' } });
    const state = session.state;
    const table = state.view.get('n119') as NfNode;
    const r = prepareWrite(state, {
      intent: 'Split the table.',
      changes: [{ kind: 'insert_after', anchor: 'n119', node: { kind: 'table', rows: (table.rows as NfNode[]).slice(0, 1).map((x) => JSON.parse(JSON.stringify(x))) } }]
    } as never);
    expect(r.outcome).not.toBe('verified');
  });

  it('refuses a row pointed at a cell format, naming the cell format, and takes a copied row format with its grid widths (Hilb ffb38cdf)', () => {
    const session = new DocumentSession({ pack: docxPack, host: new ByteHost(flagship), target: { type: 'envelope', id: 'env' } });
    const state = session.state;
    const row = [...state.view.nodes()].find((n) => n.kind === 'row' && typeof n.style === 'string') as NfNode;
    const cells = row.cells as NfNode[];
    const restyled = (style: string, formats?: Record<string, unknown>) =>
      prepareWrite(state, {
        intent: 'Give the row a new look.',
        ...(formats ? { formats } : {}),
        changes: [{ kind: 'replace', id: row.id, base: baseOf(row), node: { id: row.id, kind: 'row', style, cells: cells.map((c) => ({ id: c.id, kind: c.kind })) } }]
      } as never);

    const mismatch = restyled(String(cells[0].style));
    expect(mismatch.outcome).toBe('refused');
    const problem = (mismatch as { refusal: { invariant: string; destroyed: string } }).refusal;
    expect(problem.invariant).toBe('format-kind-mismatch');
    expect(problem.destroyed).toContain(`${cells[0].style} is a cell format`);

    const copied = { ...state.view.nf.formats[String(row.style)], gridBeforeWidth: 0, gridBeforeWidthType: 'Point' };
    expect(restyled('tmp:row', { 'tmp:row': copied }).outcome).toBe('verified');
  });
});
