/**
 * The core's completion gate: a toy document round-trips through all four verbs against the fake
 * pack, through the bridge payload and response of contract section 10, with proof, rollback,
 * conflicts, the one-write rule and undo routing.
 */
import {
  Verb,
  ReadResult,
  VerbResult,
  bridgeResultSchema,
  descriptorSchema,
  validateVerbResult
} from './envelope';
import { DocumentSession, DispatchOutcome } from './session';
import { NfNode } from './tree';
import {
  ToyHost,
  TOY_FORMAT,
  box,
  makeToyPack,
  para,
  toyNative
} from './tests/toyPack';

const doc = toyNative(
  para('Insurance proposal', { bold: true }),
  box([para('Motor'), para('Property', { x: 'native-only' })], {
    name: 'lines'
  }),
  para('Items: 2', { formula: 'count(lines)' })
);
const target = { type: 'envelope', id: 'env_1' };

function mount(native = doc) {
  const host = new ToyHost(native);
  const session = new DocumentSession({
    pack: makeToyPack(),
    host,
    target,
    editorId: 'ed-1'
  });
  let turn = 0;
  const call = (
    verb: string,
    input: unknown,
    turnId = `turn-${turn}`
  ): VerbResult => {
    const out: DispatchOutcome = session.dispatch(verb as Verb, {
      turnId,
      editorId: 'ed-1',
      target,
      input
    });
    if (out.status !== 'ok')
      throw new Error(`dispatch failed: ${JSON.stringify(out)}`);
    expect(bridgeResultSchema.safeParse(out.result).success).toBe(true);
    expect(validateVerbResult(verb as never, out.result)).toEqual({
      ok: true
    });
    return out.result;
  };
  const nextTurn = () => {
    turn += 1;
  };
  return { host, session, call, nextTurn };
}

const nodeOf = (r: VerbResult, id: string) =>
  (r as ReadResult).nodes.find(
    (n) => n.id === id
  ) as ReadResult['nodes'][number];

describe('document session: the four verbs end to end', () => {
  it('describes the mounted document', () => {
    const { session, call } = mount();
    const d = session.descriptor();
    expect(descriptorSchema.safeParse(d).success).toBe(true);
    expect(d).toEqual({
      protocolVersion: 3,
      editorId: 'ed-1',
      target,
      format: TOY_FORMAT,
      readOnly: false,
      outline: (call('outline', {}) as { lines: string }).lines
    });
  });

  it('reads the selection from the editor: its text capped at 500 characters, and none when the editor cannot say', () => {
    const { host, session } = mount();
    host.selected = {
      start: { id: 'n1', offset: 0 },
      end: { id: 'n3', offset: 2 },
      text: 'x'.repeat(600)
    };
    const d = session.descriptor();
    expect(descriptorSchema.safeParse(d).success).toBe(true);
    expect(d.selection).toEqual({
      start: { id: 'n1', offset: 0 },
      end: { id: 'n3', offset: 2 },
      text: 'x'.repeat(500),
      truncated: true
    });
    host.selected = new Error('editor gone');
    expect(session.descriptor().selection).toBeUndefined();
    expect(session.descriptor().outline).toEqual(expect.any(String));
  });

  it('outline, find, read, write a tracked text change; the proof passes and the card is the turn', () => {
    const { host, call } = mount();
    const outline = call('outline', {}) as { lines: string };
    expect(outline.lines.split('\n')).toEqual([
      'n1 para "Insurance proposal"',
      expect.stringMatching(/^n2 box 2 items \[name=lines\] usedBy\[n5\]$/),
      '  n3 para "Motor"',
      '  n4 para "Property"',
      'n5 para "Items: 2" {formula=count(lines)}'
    ]);
    const found = call('find', { text: 'motor' }) as {
      hits: Array<{ id: string }>;
    };
    expect(found.hits.map((h) => h.id)).toEqual(['n3']);
    const read = call('read', { ids: ['n3'] });
    const n3 = nodeOf(read, 'n3');

    const result = call('write', {
      intent: 'Rename Motor to Motor fleet.',
      changes: [
        {
          kind: 'replace',
          id: 'n3',
          base: n3.base,
          node: { text: 'Motor fleet', style: n3.style }
        }
      ]
    });
    expect(result).toEqual(
      expect.objectContaining({
        ok: true,
        committed: true,
        landed: 'card',
        cardId: 'turn-0',
        touched: ['n3']
      })
    );
    const ok = result as Extract<VerbResult, { committed: boolean }>;
    expect(ok.trace.verified.outcome).toBe('passed');
    expect(ok.trace.committed).toEqual(
      expect.objectContaining({ outcome: 'committed', seams: ['text'] })
    );
    expect(ok.trace.proof).toEqual(
      expect.objectContaining({
        outcome: 'passed',
        landed: true,
        reversible: true
      })
    );
    expect(ok.facts.map((f) => f.summary)).toEqual([
      'para n3 replaced ("Motor fleet")'
    ]);
    // the editor holds a tracked change: one native undo group
    expect(JSON.parse(host.serialize()).body[1].items.slice(0, 2)).toEqual([
      { t: 'p', text: 'Motor', rev: 'del', by: 'turn-0' },
      { t: 'p', text: 'Motor fleet', rev: 'ins', by: 'turn-0' }
    ]);
    expect(host.undoStack).toHaveLength(1);
    // the id the model wrote to is the id it reads back
    const after = call('read', { ids: ['n3'] });
    expect(nodeOf(after, 'n3')).toEqual(
      expect.objectContaining({
        text: 'Motor fleet',
        pending: { kind: 'insertion', by: 'turn-0' }
      })
    );
  });

  it('inserts structure with temporary ids, recomputes formulas, and the mapped ids are live', () => {
    const { host, session, call } = mount();
    call('read', { ids: ['n2'] });
    const result = call('write', {
      intent: 'Add a Liability line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n4',
          node: { id: 'tmp:liability', text: 'Liability', style: 'f2' }
        }
      ]
    }) as Extract<VerbResult, { committed: boolean }>;
    expect(result).toEqual(
      expect.objectContaining({
        committed: true,
        landed: 'card',
        mapping: { 'tmp:liability': 'n6' }
      })
    );
    expect(result.trace.committed.seams).toEqual(['splice']);
    expect(result.warnings.map((w) => w.code)).toEqual([
      'undo-history-cleared'
    ]);
    expect(result.finalizerScope).toEqual([{ name: 'formulas', ids: ['n5'] }]);
    const read = call('read', { ids: ['n6', 'n5'] });
    expect(nodeOf(read, 'n6')).toEqual(
      expect.objectContaining({
        text: 'Liability',
        pending: { kind: 'insertion', by: 'turn-0' }
      })
    );
    expect(session.history.depth.undo).toBe(1);
    // the residue of untouched nodes survived the document replacement
    expect(JSON.parse(host.serialize()).body[1].items[1].x).toBe('native-only');
  });

  it('applies formatting immediately with no card, and Ctrl+Z goes to the editor', () => {
    const { host, session, call } = mount();
    call('read', { ids: ['n1'] });
    const result = call('write', {
      intent: 'Make the title larger.',
      changes: [
        {
          kind: 'set',
          target: { ids: ['n1'] },
          props: { size: 24 }
        }
      ]
    });
    expect(result).toEqual(
      expect.objectContaining({
        committed: true,
        landed: 'immediate',
        cardId: null
      })
    );
    expect(JSON.parse(host.serialize()).body[0]).toEqual({
      t: 'p',
      text: 'Insurance proposal',
      bold: true,
      size: 24
    });
    expect(session.undo()).toEqual({ via: 'editor' });
    expect(host.serialize()).toBe(doc);
  });

  it('routes undo to the engine after a structural change, and redo back', () => {
    const { host, session, call } = mount();
    call('read', { ids: ['n2'] });
    call('write', {
      intent: 'Add a line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n4',
          node: { text: 'Cyber', style: 'f2' }
        }
      ]
    });
    const committed = host.serialize();
    expect(session.undo()).toEqual(expect.objectContaining({ via: 'engine' }));
    expect(host.serialize()).toBe(doc);
    expect(session.redo()).toEqual(expect.objectContaining({ via: 'engine' }));
    expect(host.serialize()).toBe(committed);
  });

  it('a user edit between read and write is a conflict carrying the live node; re-planned, it commits', () => {
    const { host, call, nextTurn } = mount();
    const n4 = nodeOf(call('read', { ids: ['n4'] }), 'n4');
    host.userEdit((d) => {
      (d.body[1] as { items: Array<{ text: string }> }).items[1].text =
        'Property and casualty';
    });
    const rename = (base: string) => ({
      intent: 'Rename Property.',
      changes: [
        {
          kind: 'replace',
          id: 'n4',
          base,
          node: { text: 'Property lines', style: n4.style }
        }
      ]
    });
    const conflict = call('write', rename(n4.base as string));
    expect(conflict).toEqual(
      expect.objectContaining({
        ok: false,
        error: {
          code: 'document.conflict',
          message: '1 node(s) changed since they were read.'
        }
      })
    );
    const live = (
      conflict as {
        conflict: { stale: Array<{ live: NfNode & { base: string } }> };
      }
    ).conflict.stale[0].live;
    expect(live).toEqual(
      expect.objectContaining({ id: 'n4', text: 'Property and casualty' })
    );
    nextTurn();
    expect(call('write', rename(live.base))).toEqual(
      expect.objectContaining({ ok: true, committed: true })
    );
  });

  it('a user insert into the same list does not conflict an insert, which lands beside its anchor', () => {
    const { host, call } = mount();
    host.userEdit((d) => {
      (d.body[1] as { items: unknown[] }).items.push(para('Typed by the user'));
    });
    const result = call('write', {
      intent: 'Add a Liability line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n4',
          node: { text: 'Liability', style: 'f2' }
        }
      ]
    });
    expect(result).toEqual(
      expect.objectContaining({ ok: true, committed: true })
    );
    expect(host.serialize()).toMatch(/Property.*Liability.*Typed by the user/s);
  });

  it('a resent insert in the same turn replays its record and lands once (review)', () => {
    const { host, call } = mount();
    const insert = {
      intent: 'Add a closing line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n5',
          node: { text: 'Thank you.', style: 'f1' }
        }
      ]
    };
    const first = call('write', insert);
    expect(first).toEqual(expect.objectContaining({ committed: true }));
    const once = host.serialize();
    expect(call('write', insert)).toEqual(first);
    expect(host.serialize()).toBe(once);
  });

  it("a resend after its own card was rejected executes again, as the turn's next card", () => {
    const pending: Array<{ id: string; short: string }> = [];
    const host = new ToyHost(doc);
    const session = new DocumentSession({
      pack: makeToyPack({ cards: () => pending }),
      host,
      target,
      editorId: 'ed-1'
    });
    const call = (input: unknown) => {
      const out = session.dispatch('write', {
        turnId: 'turn-r',
        editorId: 'ed-1',
        target,
        input
      });
      if (out.status !== 'ok') throw new Error('dispatch failed');
      return out.result as VerbResult & { cardId?: string };
    };
    const insert = {
      intent: 'Add a closing line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n5',
          node: { text: 'Thank you.', style: 'f1' }
        }
      ]
    };
    const first = call(insert);
    pending.push({ id: first.cardId as string, short: 'turn-r' });
    // while the card is pending the resend replays
    expect(call(insert)).toEqual(first);
    // the person rejects it: the line is gone and the card no longer pending
    host.open(doc);
    pending.length = 0;
    const again = call(insert);
    expect(again).toEqual(
      expect.objectContaining({ committed: true, cardId: 'turn-r.2' })
    );
    expect(host.serialize().match(/Thank you\./g)).toHaveLength(1);
    // and the new write is the one a further resend replays
    pending.push({ id: 'turn-r.2', short: 'turn-r.2' });
    expect(call(insert)).toEqual(again);
  });

  it('a bulk set carries the total find returned: a different count of matches is a conflict (review)', () => {
    const { host, call, nextTurn } = mount();
    const query = { kind: 'para', within: 'n2' };
    const found = call('find', query) as { total: number };
    expect(found.total).toBe(2);
    const bulkSet = {
      intent: 'Bigger lines.',
      changes: [
        {
          kind: 'set',
          target: { find: query, total: 2 },
          props: { size: 14 }
        }
      ]
    };
    host.userEdit((d) => {
      (d.body[1] as { items: unknown[] }).items.push(para('Liability'));
    });
    const once = host.serialize();
    nextTurn();
    const stale = call('write', bulkSet) as {
      conflict: { bulk: Array<Record<string, unknown>> };
    };
    expect(stale.conflict.bulk).toEqual([
      expect.objectContaining({ total: 2, live: 3 })
    ]);
    expect(host.serialize()).toBe(once);
  });

  it('a write that changes nothing returns before any seam: no card, the editor and its undo untouched (review)', () => {
    const { host, call } = mount();
    host.userEdit((d) => d.body.push(para('Typed')));
    const userUndo = [...host.undoStack];
    call('read', { ids: ['n1', 'n2', 'n3'] });
    const before = host.serialize();
    const opens = host.opens;
    const writes = [
      // a property it already has
      {
        intent: 'Bold the title.',
        changes: [
          {
            kind: 'set',
            target: { ids: ['n1'] },
            props: { bold: true }
          }
        ]
      },
      // a move to where it already is
      {
        intent: 'Keep Motor first.',
        changes: [
          {
            kind: 'move',
            id: 'n3',
            anchor: 'n4',
            position: 'before'
          }
        ]
      }
    ];
    writes.forEach((write, i) => {
      const r = call('write', write, `same-${i}`);
      expect(r).toEqual(
        expect.objectContaining({
          ok: true,
          committed: false,
          cardId: null,
          landed: 'none',
          warnings: [expect.objectContaining({ code: 'no-change' })]
        })
      );
      expect((r as { trace: any }).trace.committed.seams).toEqual([]);
    });
    expect(host.serialize()).toBe(before);
    expect(host.opens).toBe(opens);
    expect(host.undoStack).toEqual(userUndo);
  });

  it('a resend replays the recorded result; a different write in the same turn is a new commit with the next card (protocol 2)', () => {
    const { host, call } = mount();
    const nodes = (call('read', { ids: ['n1', 'n3'] }) as ReadResult).nodes;
    const retitle = {
      intent: 'Retitle.',
      changes: [
        {
          kind: 'replace',
          id: 'n1',
          base: nodes[0].base,
          node: { text: 'Proposal', style: 'f1' }
        }
      ]
    };
    const first = call('write', retitle);
    expect(first).toEqual(
      expect.objectContaining({ committed: true, cardId: 'turn-0' })
    );
    const once = host.serialize();
    expect(call('write', retitle)).toEqual(first);
    expect(host.serialize()).toBe(once);
    const second = call('write', {
      intent: 'Rename the line.',
      changes: [
        {
          kind: 'replace',
          id: 'n3',
          base: nodes[1].base,
          node: { text: 'Motor fleet', style: nodes[1].style }
        }
      ]
    });
    expect(second).toEqual(
      expect.objectContaining({ committed: true, cardId: 'turn-0.2' })
    );
  });

  it('a resent recorded write answers with its record even after the editor turned read-only (review 6)', () => {
    const { host, call } = mount();
    const n1 = nodeOf(call('read', { ids: ['n1'] }), 'n1');
    const write = {
      intent: 'Retitle.',
      changes: [
        {
          kind: 'replace',
          id: 'n1',
          base: n1.base,
          node: { text: 'Proposal', style: 'f1' }
        }
      ]
    };
    const first = call('write', write, 'turn-ro');
    expect(first).toEqual(expect.objectContaining({ committed: true }));
    host.locked = true;
    expect(call('write', write, 'turn-ro')).toEqual(first);
    // a write the journal has no record of is read-only
    expect(
      call(
        'write',
        {
          ...write,
          intent: 'Other.',
          changes: [
            { ...write.changes[0], node: { text: 'Other', style: 'f1' } }
          ]
        },
        'turn-ro'
      )
    ).toEqual(
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({ code: 'document.read_only' })
      })
    );
  });

  it('a failed proof rolls back byte-equal and refuses with the trace saying so', () => {
    const { host, call } = mount();
    call('read', { ids: ['n2'] });
    host.corruptNextSeam = true;
    const result = call('write', {
      intent: 'Add a line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n4',
          node: { text: 'Cyber', style: 'f2' }
        }
      ]
    }) as {
      ok: false;
      refusal: { invariant: string; detail: { landed: string[] } };
      trace: { committed: unknown; proof: unknown };
    };
    expect(result.refusal.invariant).toBe('proof-failed');
    expect(result.refusal.detail.landed[0]).toContain('4 items, expected 3');
    expect(result.trace.committed).toEqual(
      expect.objectContaining({ outcome: 'rolled-back' })
    );
    expect(result.trace.proof).toEqual(
      expect.objectContaining({
        outcome: 'failed',
        landed: false,
        rollback: { byteEqual: true, exact: true, equivalent: true }
      })
    );
    expect(host.serialize()).toBe(doc);
  });

  it("a failed proof names the pack's method cards, so the model knows what to read before retrying", () => {
    const host = new ToyHost(doc);
    const session = new DocumentSession({
      pack: makeToyPack({ methodCards: ['writing-method'] }),
      host,
      target,
      editorId: 'ed-1'
    });
    const send = (verb: string, input: unknown) => {
      const out = session.dispatch(verb as Verb, {
        turnId: 't9',
        editorId: 'ed-1',
        target,
        input
      });
      if (out.status !== 'ok') throw new Error('dispatch failed');
      return out.result as any;
    };
    send('read', { ids: ['n2'] });
    host.corruptNextSeam = true;
    const result = send('write', {
      intent: 'Add a line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n4',
          node: { text: 'Cyber', style: 'f2' }
        }
      ]
    });
    expect(result.refusal.invariant).toBe('proof-failed');
    expect(result.refusal.read).toEqual(['writing-method']);
  });

  it('a seam that drops native-only data fails the proof and rolls back (residue is proved too)', () => {
    const { host, call } = mount();
    const n3 = nodeOf(call('read', { ids: ['n3'] }), 'n3');
    (host as unknown as { seamFault: string }).seamFault = 'drop-residue';
    const result = call('write', {
      intent: 'Rename Motor.',
      changes: [
        {
          kind: 'replace',
          id: 'n3',
          base: n3.base,
          node: { text: 'Auto', style: n3.style }
        }
      ]
    });
    expect(result).toEqual(
      expect.objectContaining({
        ok: false,
        refusal: expect.objectContaining({ invariant: 'proof-failed' })
      })
    );
    expect(host.serialize()).toBe(doc);
  });

  it("a seam that re-authors the user's pending change under this turn fails the proof", () => {
    const userDoc = toyNative(
      para('Title'),
      para('User typed this', { rev: 'ins', by: 'user' }),
      para('Other')
    );
    const { host, call } = mount(userDoc);
    const n3 = nodeOf(call('read', { ids: ['n3'] }), 'n3');
    (host as unknown as { seamFault: string }).seamFault = 'reauthor-foreign';
    const result = call('write', {
      intent: 'Rename Other.',
      changes: [
        {
          kind: 'replace',
          id: 'n3',
          base: n3.base,
          node: { text: 'Another', style: n3.style }
        }
      ]
    });
    expect(result).toEqual(
      expect.objectContaining({
        ok: false,
        refusal: expect.objectContaining({ invariant: 'proof-failed' })
      })
    );
    expect(host.serialize()).toBe(userDoc);
  });

  it("a seam that leaves its change outside this turn's group fails the proof", () => {
    const { host, call } = mount();
    const n3 = nodeOf(call('read', { ids: ['n3'] }), 'n3');
    (host as unknown as { seamFault: string }).seamFault = 'omit-group';
    const result = call('write', {
      intent: 'Rename Motor.',
      changes: [
        {
          kind: 'replace',
          id: 'n3',
          base: n3.base,
          node: { text: 'Auto', style: n3.style }
        }
      ]
    });
    expect(result).toEqual(
      expect.objectContaining({
        ok: false,
        refusal: expect.objectContaining({ invariant: 'proof-failed' })
      })
    );
    expect(host.serialize()).toBe(doc);
  });

  it('a seam that cannot place the change rolls back and refuses apply-failed', () => {
    const { host, call } = mount();
    const n3 = nodeOf(call('read', { ids: ['n3'] }), 'n3');
    host.failNextSeam = 'text';
    const result = call('write', {
      intent: 'Rename.',
      changes: [
        {
          kind: 'replace',
          id: 'n3',
          base: n3.base,
          node: { text: 'Auto', style: n3.style }
        }
      ]
    });
    expect(result).toEqual(
      expect.objectContaining({
        ok: false,
        refusal: expect.objectContaining({
          invariant: 'apply-failed',
          retry: 'modified_input'
        })
      })
    );
    expect(host.serialize()).toBe(doc);
  });

  it('refusals carry the trace; a pack invariant refuses with its own card', () => {
    const { call } = mount();
    const n2 = nodeOf(call('read', { ids: ['n2'] }), 'n2');
    const result = call('write', {
      intent: 'Drop the lines box.',
      changes: [{ kind: 'delete', id: 'n2', base: n2.base }]
    }) as {
      refusal: { invariant: string; read: string[] };
      trace: {
        verified: {
          outcome: string;
          checks: Array<{ name: string; pass: boolean }>;
        };
      };
    };
    expect(result.refusal).toEqual(
      expect.objectContaining({
        invariant: 'orphaned-dependents',
        read: ['formula']
      })
    );
    expect(result.trace.verified.outcome).toBe('refused');
    expect(
      result.trace.verified.checks.find((c) => c.name === 'orphaned-dependents')
    ).toEqual({ name: 'orphaned-dependents', pass: false });
  });

  it('a read-only editor refuses writes and still reads', () => {
    const { host, session, call } = mount();
    host.locked = true;
    expect(session.descriptor().readOnly).toBe(true);
    expect(
      call('write', {
        intent: 'x',
        changes: [{ kind: 'delete', id: 'n1', base: 'b' }]
      })
    ).toEqual(
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({ code: 'document.read_only' })
      })
    );
    expect(call('outline', {})).toEqual(expect.objectContaining({ ok: true }));
  });

  it('dispatch failures are typed codes with the message in result: a malformed payload, a wrong editor; an invalid input is a refusal', () => {
    const { session } = mount();
    const base = { turnId: 't', editorId: 'ed-1', target, input: {} };
    expect(session.dispatch('outline', { ...base, verb: 'outline' })).toEqual({
      status: 'error',
      error: 'handler-exception',
      result: { message: expect.stringContaining('malformed') }
    });
    // protocol 2 carries no version in the payload: the descriptor is the handshake
    expect(
      session.dispatch('outline', { ...base, protocolVersion: 2 })
    ).toEqual(expect.objectContaining({ error: 'handler-exception' }));
    expect(session.dispatch('outline', { ...base, editorId: 'ed-2' })).toEqual({
      status: 'error',
      error: 'wrong-editor',
      result: { message: expect.any(String) }
    });
    const invalid = session.dispatch('read', { ...base, input: { ids: [] } });
    expect(invalid).toEqual({
      status: 'ok',
      result: expect.objectContaining({
        ok: false,
        editorId: 'ed-1',
        target,
        refusal: expect.objectContaining({ invariant: 'envelope' })
      })
    });
  });

  it('a pack that throws mid-verb is a handler exception, which the server treats as uncertain', () => {
    const host = new ToyHost(doc);
    const pack = makeToyPack();
    const session = new DocumentSession({
      pack,
      host,
      target,
      editorId: 'ed-1'
    });
    pack.text = () => {
      throw new Error('broken pack');
    };
    expect(
      session.dispatch('find', {
        turnId: 't',
        editorId: 'ed-1',
        target,
        input: { text: 'x' }
      })
    ).toEqual({
      status: 'error',
      error: 'handler-exception',
      result: { message: 'broken pack' }
    });
  });

  it('a write with no changes whose refresh fails is refused instead of reporting the document current', () => {
    const host = new ToyHost(doc);
    const pack = makeToyPack();
    const session = new DocumentSession({
      pack,
      host,
      target,
      editorId: 'ed-1'
    });
    pack.reconcile = {
      ...pack.reconcile,
      refresh: () => {
        throw new Error('refresh broke');
      }
    };
    const out = session.dispatch('write', {
      turnId: 't',
      editorId: 'ed-1',
      target,
      input: { intent: 'Update the contents.', changes: [] }
    });
    expect(out.status).toBe('ok');
    expect(out.result).toEqual(
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({ code: 'document.refused' }),
        refusal: expect.objectContaining({ invariant: 'refresh-failed' })
      })
    );
    expect(validateVerbResult('write', out.result)).toEqual({ ok: true });
    expect(host.serialize()).toBe(doc);
  });

  it("an id the user's edit made ambiguous is a conflict until it is read again (review: two identical paragraphs)", () => {
    const twin = toyNative(
      para('Title'),
      para('Same'),
      para('Same'),
      para('End')
    );
    const { host, call, nextTurn } = mount(twin);
    const read = call('read', { ids: ['n2'] });
    const first = nodeOf(read, 'n2');
    // the user deletes the first of the two: which one survives cannot be told from the content
    host.userEdit((d) => d.body.splice(1, 1));
    nextTurn();
    const write = (base: string) =>
      call('write', {
        intent: 'x',
        changes: [
          {
            kind: 'replace',
            id: 'n2',
            base,
            node: { text: 'Changed', style: first.style }
          }
        ]
      }) as {
        ok: boolean;
        conflict?: { stale: Array<{ id: string; live: { base: string } }> };
      };
    const r = write(first.base as string);
    expect(r.ok).toBe(false);
    expect(r.conflict?.stale.map((s) => s.id)).toEqual(['n2']);
    // the conflict carries the node as it is now: a write from it lands
    nextTurn();
    expect(write(r.conflict?.stale[0].live.base as string).ok).toBe(true);
    // and a read settles it the same way
    const again = mount(twin);
    const seen = nodeOf(again.call('read', { ids: ['n3'] }), 'n3');
    again.host.userEdit((d) => d.body.splice(1, 1));
    again.nextTurn();
    const reread = nodeOf(again.call('read', { ids: ['n2'] }), 'n2');
    expect(reread.base).toBe(seen.base);
    again.nextTurn();
    expect(
      (
        again.call('write', {
          intent: 'x',
          changes: [
            {
              kind: 'replace',
              id: 'n2',
              base: reread.base,
              node: { text: 'Changed', style: reread.style }
            }
          ]
        }) as { ok: boolean }
      ).ok
    ).toBe(true);
  });

  it.each([
    ['a delete without a base', { kind: 'delete', id: 'n2' }],
    [
      'a bulk set within it',
      {
        kind: 'set',
        target: { find: { kind: 'para', within: 'n2' }, total: 1 },
        props: { bold: true }
      }
    ]
  ])(
    "an id the user's edit made ambiguous is a conflict for %s too",
    (_, change) => {
      const { host, call, nextTurn } = mount(
        toyNative(
          para('Title'),
          box([para('Same')]),
          box([para('Same')]),
          para('End')
        )
      );
      call('read', { ids: ['n2'] });
      host.userEdit((d) => d.body.splice(1, 1));
      nextTurn();
      const r = call('write', { intent: 'x', changes: [change] }) as {
        conflict?: { stale: Array<{ id: string }> };
      };
      expect(r.conflict?.stale.map((s) => s.id)).toEqual(['n2']);
    }
  );

  it('a refused write leaves no id guesses behind: the next write on a read node lands (ebe5a6ff 27-node conflict)', () => {
    const { host, call, nextTurn } = mount(
      toyNative(para('stray'), para('stray'), para('End'))
    );
    const read = call('read', { ids: ['root', 'n1'] });
    const first = nodeOf(read, 'n1');
    // The landing adds a third equal sibling, so reading it back guesses which stray is which
    host.corruptNextSeam = true;
    const refused = call('write', {
      intent: 'Add a line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n2',
          node: { text: 'Cyber', style: first.style }
        }
      ]
    }) as { refusal: { invariant: string } };
    expect(refused.refusal.invariant).toBe('proof-failed');
    nextTurn();
    const r = call('write', {
      intent: 'x',
      changes: [
        {
          kind: 'replace',
          id: 'n1',
          base: first.base,
          node: { text: 'Changed', style: first.style }
        }
      ]
    });
    expect(r).toEqual(expect.objectContaining({ ok: true }));
  });

  it('an equal paragraph the user adds elsewhere leaves the other twins writable without a fresh read (Hilb empty paragraphs)', () => {
    const { host, call, nextTurn } = mount(
      toyNative(para('Title'), para(''), para('Mid'), para(''), para('End'))
    );
    const read = call('read', { ids: ['n2', 'n4'] });
    // the user adds an empty paragraph after End: the two between Title and End are untouched
    host.userEdit((d) => d.body.push(para('')));
    nextTurn();
    const r = call('write', {
      intent: 'x',
      changes: ['n2', 'n4'].map((id) => {
        const seen = nodeOf(read, id);
        return {
          kind: 'replace',
          id,
          base: seen.base,
          node: { text: `Filled ${id}`, style: seen.style }
        };
      })
    });
    expect(r).toEqual(expect.objectContaining({ ok: true }));
  });

  it('a committed write returns fresh fingerprints, so a second write in the turn is not a conflict (3c41412c own-write conflicts)', () => {
    const { call } = mount();
    const first = nodeOf(call('read', { ids: ['n1'] }), 'n1');
    const write = (base: string, text: string) =>
      call('write', {
        intent: 'x',
        changes: [
          {
            kind: 'replace',
            id: 'n1',
            base,
            node: { text, style: first.style }
          }
        ]
      }) as {
        ok: boolean;
        fingerprints?: Record<string, { base: string }>;
        trace: { verified: { checks: Array<{ name: string; pass: boolean }> } };
      };
    const once = write(first.base as string, 'Once');
    expect(once.ok).toBe(true);
    expect(once.fingerprints?.root).toBeDefined();
    const bases = (r: ReturnType<typeof write>) =>
      r.trace.verified.checks.find((c) => c.name === 'base-hashes')?.pass;
    expect(bases(write(first.base as string, 'Stale'))).toBe(false);
    expect(bases(write(once.fingerprints?.n1.base as string, 'Twice'))).toBe(
      true
    );
  });

  it('fingerprints cover the nodes nested inside an insert', () => {
    const { call } = mount();
    call('read', { ids: ['root'] });
    const result = call('write', {
      intent: 'x',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n1',
          node: {
            id: 'tmp:box',
            items: [{ id: 'tmp:auto', text: 'Auto', style: 'f2' }]
          }
        }
      ]
    }) as {
      ok: boolean;
      mapping: Record<string, string>;
      fingerprints?: Record<string, unknown>;
    };
    expect(result.ok).toBe(true);
    expect(Object.keys(result.fingerprints ?? {})).toEqual(
      expect.arrayContaining([
        result.mapping['tmp:box'],
        result.mapping['tmp:auto']
      ])
    );
  });

  it('fingerprints cover the nodes an insert creates without temporary ids (Hilb 8b057437)', () => {
    const { call } = mount();
    call('read', { ids: ['root'] });
    const result = call('write', {
      intent: 'x',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n1',
          node: { items: [{ text: 'Auto', style: 'f2' }] }
        }
      ]
    }) as {
      ok: boolean;
      facts: Array<{ kind: string; ids: string[] }>;
      fingerprints?: Record<string, unknown>;
    };
    expect(result.ok).toBe(true);
    const box = result.facts.find((f) => f.kind === 'inserted')
      ?.ids[0] as string;
    const item = (
      nodeOf(call('read', { ids: [box] }), box).items as Array<{ id: string }>
    )[0].id;
    expect(Object.keys(result.fingerprints ?? {})).toEqual(
      expect.arrayContaining([box, item])
    );
  });

  it('a bulk set returns what the next write needs, so chaining on its result does not conflict (Hilb 2cb00732)', () => {
    const { call } = mount();
    const find = { kind: 'para', within: 'n2' };
    const found = call('find', find) as unknown as {
      hits: Array<{ id: string }>;
    };
    const ids = found.hits.map((h) => h.id);
    const first = call('write', {
      intent: 'x',
      changes: [
        {
          kind: 'set',
          target: { find, total: ids.length },
          props: { size: 14 }
        }
      ]
    }) as {
      ok: boolean;
      referencedFormats?: Record<string, { base: string }>;
    };
    expect(first.ok).toBe(true);
    const [formatId, entry] = Object.entries(first.referencedFormats ?? {})[0];

    const byIds = call('write', {
      intent: 'x',
      changes: [
        {
          kind: 'set',
          target: { ids },
          props: { align: 'center' }
        }
      ]
    }) as {
      ok: boolean;
      fingerprints?: unknown;
      referencedFormats?: Record<string, { base: string }>;
    };
    expect(byIds.ok).toBe(true);
    const [nextId, next] = Object.entries(byIds.referencedFormats ?? {})[0];

    const byFormat = call('write', {
      intent: 'x',
      changes: [
        {
          kind: 'set',
          target: { formatId: nextId, base: next.base, referrers: ids.length },
          props: { size: 16 }
        }
      ]
    }) as { ok: boolean };
    expect(byFormat.ok).toBe(true);
    expect(formatId).not.toBe(undefined);
    expect(entry.base).toEqual(expect.any(String));
  });

  it('fingerprints cover every ancestor and the nodes a finalizer changed (react#2001)', () => {
    const { call } = mount();
    call('read', { ids: ['n2'] });
    const result = call('write', {
      intent: 'Add a Liability line.',
      changes: [
        {
          kind: 'insert_after',
          anchor: 'n4',
          node: { text: 'Liability', style: 'f2' }
        }
      ]
    }) as { ok: boolean; fingerprints?: Record<string, { base: string }> };
    expect(result.ok).toBe(true);
    const fresh = call('read', { ids: ['root', 'n5'] }) as ReadResult;
    for (const id of ['root', 'n5'])
      expect(result.fingerprints?.[id]?.base).toBe(nodeOf(fresh, id).base);
  });

  it('an unambiguous user edit leaves ids writable without a fresh read', () => {
    const { host, call, nextTurn } = mount();
    const first = nodeOf(call('read', { ids: ['n1'] }), 'n1');
    host.userEdit((d) => d.body.push(para('Appended')));
    nextTurn();
    const r = call('write', {
      intent: 'x',
      changes: [
        {
          kind: 'replace',
          id: 'n1',
          base: first.base,
          node: { text: 'Changed', style: first.style }
        }
      ]
    }) as { ok: boolean };
    expect(r).toEqual(expect.objectContaining({ ok: true }));
  });

  it('ids continue across user edits between turns', () => {
    const { host, call } = mount();
    host.userEdit((d) => d.body.unshift(para('Cover note')));
    const outline = (call('outline', {}) as { lines: string }).lines.split(
      '\n'
    );
    expect(outline.slice(0, 3)).toEqual([
      'n6 para "Cover note"',
      'n1 para "Insurance proposal"',
      expect.stringMatching(/^n2 box 2 items \[name=lines\] usedBy\[n5\]$/)
    ]);
  });
});

describe('document session: telling the host whose change it is', () => {
  function watched() {
    const host = new ToyHost(doc);
    const events: string[] = [];
    let writing = false;
    const session = new DocumentSession({
      pack: makeToyPack(),
      host,
      target,
      editorId: 'ed-1',
      writing: (commit) => {
        writing = true;
        events.push('writing');
        try {
          return commit();
        } finally {
          writing = false;
        }
      },
      onReplaced: (by) =>
        events.push(`replaced:${by}${writing ? ':marked' : ''}`)
    });
    const call = (verb: string, input: unknown, turnId = 'turn-1') => {
      const out = session.dispatch(verb as Verb, {
        turnId,
        editorId: 'ed-1',
        target,
        input
      });
      if (out.status !== 'ok') throw new Error('dispatch failed');
      return out.result;
    };
    return { host, session, call, events };
  }

  const addLine = () => ({
    intent: 'Add a line.',
    changes: [
      {
        kind: 'insert_after',
        anchor: 'n4',
        node: { text: 'Cyber', style: 'f2' }
      }
    ]
  });

  it('a structural commit runs marked as Robin and reports the replaced document while marked', () => {
    const { call, events } = watched();
    call('read', { ids: ['n2'] });
    call('write', addLine());
    expect(events).toEqual(['writing', 'replaced:robin:marked']);
  });

  it("an in-place commit runs marked; the editor's own change event reports it", () => {
    const { call, events } = watched();
    call('read', { ids: ['n1'] });
    call('write', {
      intent: 'Make the title larger.',
      changes: [
        {
          kind: 'set',
          target: { ids: ['n1'] },
          props: { size: 24 }
        }
      ]
    });
    expect(events).toEqual(['writing']);
  });

  it("an undo or redo through the engine's history is the person's replacement; the editor's own is not reported", () => {
    const { call, session, events } = watched();
    call('read', { ids: ['n2'] });
    call('write', addLine());
    events.length = 0;
    session.undo();
    session.redo();
    expect(events).toEqual(['replaced:person', 'replaced:person']);
  });

  it('a refused write is not marked and reports nothing', () => {
    const { call, events } = watched();
    call('write', {
      intent: 'Remove a line.',
      changes: [{ kind: 'delete', id: 'n4', base: 'stale' }]
    });
    expect(events).toEqual([]);
  });
});
