import {
  comparable,
  comparableText,
  differences,
  prove,
  rollback,
  toFixedPoint
} from './proof';
import type { Normalization } from './pack';
import { canonicalJson, NfNode, NormalForm } from './tree';
import { ToyHost, makeToyPack, para, toyNative } from './tests/toyPack';

const pack = makeToyPack();
const nf = (native: string) => pack.adapter.toNormalForm(native).nf;
const nothingElse = { turnId: 't', intendedResidue: {}, liveResidue: {} };

describe('proof', () => {
  const before = nf(toyNative(para('a'), para('b')));
  const intended: NormalForm = JSON.parse(JSON.stringify(before));
  (intended.root.blocks as NfNode[])[1].text = 'B';

  it('compares documents by the canonical text of comparable, computed in one pass', () => {
    const live = nf(
      toyNative(
        para('a'),
        para('b', { rev: 'del', by: 't' }),
        para('B', { rev: 'ins', by: 't' })
      )
    );
    for (const doc of [before, intended, live])
      expect(comparableText(pack, doc)).toBe(
        canonicalJson(comparable(pack, doc))
      );
  });

  it('passes a tracked change that landed exactly and rejects back to before (true negative)', () => {
    const live = nf(
      toyNative(
        para('a'),
        para('b', { rev: 'del', by: 't' }),
        para('B', { rev: 'ins', by: 't' })
      )
    );
    expect(prove(pack, { before, intended, live, ...nothingElse })).toEqual({
      passed: true,
      landed: true,
      reversible: true,
      conserved: true,
      authorship: true,
      normalizations: [],
      landedDiff: [],
      reversibleDiff: [],
      conservedDiff: [],
      authorshipDiff: []
    });
  });

  it('reads a key written as null as absent: an unbinding lands though the live node has no binding', () => {
    const live = nf(
      toyNative(
        para('a'),
        para('b', { rev: 'del', by: 't' }),
        para('B', { rev: 'ins', by: 't' })
      )
    );
    const unbound: NormalForm = JSON.parse(JSON.stringify(intended));
    (unbound.root.blocks as NfNode[])[1].binding = null;
    expect(
      prove(pack, { before, intended: unbound, live, ...nothingElse }).landed
    ).toBe(true);
  });

  it('fails when the change landed beside the target (true positive for landed)', () => {
    const live = nf(
      toyNative(para('a'), para('b'), para('B', { rev: 'ins', by: 't' }))
    );
    const p = prove(pack, { before, intended, live, ...nothingElse });
    expect([p.passed, p.landed, p.reversible]).toEqual([false, false, true]);
    expect(p.landedDiff[0]).toContain('3 items, expected 2');
  });

  it('fails when rejecting would not restore the document (true positive for reversible)', () => {
    const live = nf(toyNative(para('a'), para('B')));
    const p = prove(pack, { before, intended, live, ...nothingElse });
    expect([p.passed, p.landed, p.reversible]).toEqual([false, true, false]);
    expect(p.reversibleDiff).toEqual([
      '/blocks/1/text: "B" where "b" was intended'
    ]);
  });

  it('admits only the enumerated normalizations and reports the ones it needed', () => {
    const spaced: NormalForm = JSON.parse(JSON.stringify(intended));
    (spaced.root.blocks as NfNode[])[1].text = 'B  ';
    const live = nf(
      toyNative(
        para('a'),
        para('b', { rev: 'del', by: 't' }),
        para('B', { rev: 'ins', by: 't' })
      )
    );
    const p = prove(pack, { before, intended: spaced, live, ...nothingElse });
    expect([p.passed, p.normalizations]).toEqual([true, ['T1']]);
    // a normalization that changes neither side is not named
    const idle = makeToyPack({
      projections: {
        ...pack.projections,
        normalizations: [
          { name: 'T0', apply: (x: NormalForm) => x },
          ...pack.projections.normalizations
        ]
      }
    });
    expect(
      prove(idle, { before, intended: spaced, live, ...nothingElse })
        .normalizations
    ).toEqual(['T1']);
    const strict = makeToyPack({
      projections: { ...pack.projections, normalizations: [] }
    });
    expect(
      prove(strict, { before, intended: spaced, live, ...nothingElse }).passed
    ).toBe(false);
  });

  it('fails when native data the normal form does not show was lost (true positive for conserved)', () => {
    const live = nf(
      toyNative(
        para('a'),
        para('b', { rev: 'del', by: 't' }),
        para('B', { rev: 'ins', by: 't' })
      )
    );
    const ok = prove(pack, {
      before,
      intended,
      live,
      turnId: 't',
      intendedResidue: { t0: { x: 'k' } },
      liveResidue: { t0: { x: 'k' } }
    });
    expect(ok.conserved).toBe(true);
    const lost = prove(pack, {
      before,
      intended,
      live,
      turnId: 't',
      intendedResidue: { t0: { x: 'k' } },
      liveResidue: {}
    });
    expect([lost.passed, lost.conserved, lost.conservedDiff.length]).toEqual([
      false,
      false,
      1
    ]);
  });

  it('fails when a pending change not authored by this turn was re-authored or left ungrouped (true positive for authorship)', () => {
    const userBefore = nf(
      toyNative(para('a', { rev: 'ins', by: 'user' }), para('b'))
    );
    const userIntended: NormalForm = JSON.parse(JSON.stringify(userBefore));
    (userIntended.root.blocks as NfNode[])[1].text = 'B';
    const live = (a: Record<string, string>, b: Record<string, string>) =>
      nf(
        toyNative(
          para('a', { rev: 'ins', ...a }),
          para('b', { rev: 'del', ...b }),
          para('B', { rev: 'ins', ...b })
        )
      );
    const run = (l: NormalForm) =>
      prove(pack, {
        before: userBefore,
        intended: userIntended,
        live: l,
        ...nothingElse
      });
    expect(run(live({ by: 'user' }, { by: 't' })).authorship).toBe(true);
    const reauthored = run(live({ by: 't' }, { by: 't' }));
    expect([reauthored.passed, reauthored.authorship]).toEqual([false, false]);
    expect(reauthored.authorshipDiff[0]).toContain('lost or re-authored');
    const ungrouped = run(live({ by: 'user' }, {}));
    expect(ungrouped.authorshipDiff).toEqual(
      expect.arrayContaining([
        expect.stringContaining('not grouped under this change')
      ])
    );
  });

  it("keeps authorship when the editor glues another author's pending pieces it re-split (true negative)", () => {
    const glue: Normalization = {
      name: 'glue',
      apply: (doc) => {
        const blocks = doc.root.blocks as NfNode[];
        const merged: NfNode[] = [];
        const look = (block: NfNode) =>
          canonicalJson({ ...block, id: null, text: null });
        for (const block of blocks) {
          const prev = merged[merged.length - 1];
          if (prev && look(prev) === look(block)) {
            merged[merged.length - 1] = {
              ...prev,
              text: `${prev.text}${block.text}`
            };
            continue;
          }
          merged.push(block);
        }
        return merged.length === blocks.length
          ? doc
          : { ...doc, root: { ...doc.root, blocks: merged } };
      }
    };
    const gluing = makeToyPack({
      projections: { ...pack.projections, normalizations: [glue] }
    });
    const piecesBefore = nf(
      toyNative(
        para('a', { rev: 'ins', by: 'user' }),
        para('b', { rev: 'ins', by: 'user' }),
        para('c')
      )
    );
    const piecesIntended: NormalForm = JSON.parse(JSON.stringify(piecesBefore));
    (piecesIntended.root.blocks as NfNode[])[2].text = 'C';
    const glued = nf(
      toyNative(
        para('ab', { rev: 'ins', by: 'user' }),
        para('c', { rev: 'del', by: 't' }),
        para('C', { rev: 'ins', by: 't' })
      )
    );
    const p = prove(gluing, {
      before: piecesBefore,
      intended: piecesIntended,
      live: glued,
      ...nothingElse
    });
    expect([p.passed, p.authorship]).toEqual([true, true]);
  });

  it('names the property that differs when a format reference does not land as intended', () => {
    const live = nf(toyNative(para('x', { bold: false })));
    const boldIntended = nf(toyNative(para('x', { bold: true })));
    const p = prove(pack, {
      before: live,
      intended: boldIntended,
      live,
      ...nothingElse
    });
    expect(p.landed).toBe(false);
    expect(p.landedDiff).toEqual([
      '/blocks/0/style/bold: false where true was intended'
    ]);
  });

  it('compares format references by the entry they name, not by key', () => {
    const a = nf(toyNative(para('x', { bold: true })));
    const b: NormalForm = JSON.parse(JSON.stringify(a));
    b.formats = { other: b.formats.s0 };
    (b.root.blocks as NfNode[])[0].style = 'other';
    (b.root.blocks as NfNode[])[0].id = 'zz';
    expect(comparable(pack, a)).toEqual(comparable(pack, b));
  });

  it('lists differing paths, capped', () => {
    expect(differences({ a: [1, 2], b: 'x' }, { a: [1, 3], b: 'y' })).toEqual([
      '/a/1: 2 where 3 was intended',
      '/b: "x" where "y" was intended'
    ]);
    expect(differences({ a: 1 }, { a: 1 })).toEqual([]);
  });

  it('names the property when only one side carries a format reference', () => {
    const named = (n: string) =>
      n === 'format:a' ? { bold: true } : undefined;
    expect(differences({ style: 'format:a' }, {}, named)).toEqual([
      '/style/bold: true where undefined was intended'
    ]);
  });
});

describe('rollback', () => {
  const A = toyNative(para('a'));

  it('does nothing when the bytes are already equal', () => {
    expect(rollback(new ToyHost(A), A, { undoLimit: 1 })).toEqual({
      byteEqual: true,
      exact: true,
      equivalent: true,
      via: 'nothing',
      undoSteps: 0
    });
  });

  it('undoes a native group back to the exact bytes', () => {
    const host = new ToyHost(A);
    host.seamEdit('text', (d) => d.body.push(para('x')));
    expect(rollback(host, A, { undoLimit: 1 })).toEqual({
      byteEqual: true,
      exact: true,
      equivalent: true,
      via: 'editor-undo',
      undoSteps: 1
    });
    expect(host.serialize()).toBe(A);
  });

  it('leaves nothing to redo after undoing a write back', () => {
    const host = new ToyHost(A);
    host.seamEdit('text', (d) => d.body.push(para('x')));
    rollback(host, A, { undoLimit: 1 });
    expect(host.canRedo()).toBe(false);
  });

  it('reopens the snapshot when undo cannot get back', () => {
    const host = new ToyHost(A);
    host.open(toyNative(para('replaced')));
    expect(rollback(host, A, { undoLimit: 1 })).toEqual({
      byteEqual: true,
      exact: true,
      equivalent: true,
      via: 'snapshot',
      undoSteps: 0
    });
    expect(host.serialize()).toBe(A);
  });

  it('a snapshot the editor reopens with re-laid-out bytes is equivalent, not a failed rollback', () => {
    // measured on the HILB Williams document: reopening it, unchanged, re-lays out cell widths
    const host = new ToyHost(A);
    host.open(toyNative(para('replaced')));
    const open = host.open.bind(host);
    host.open = (native: string) => open(native === A ? `${A} ` : native);
    expect(
      rollback(host, A, { undoLimit: 0, equivalent: (now) => now.trim() === A })
    ).toEqual({
      byteEqual: false,
      exact: false,
      equivalent: true,
      via: 'snapshot',
      undoSteps: 0
    });
    // a pack that knows the difference is only laid-out values calls it exact (troy-1)
    expect(
      rollback(host, A, {
        undoLimit: 0,
        equivalent: (now) => now.trim() === A,
        layoutOnly: (now) => now.trim() === A
      })
    ).toEqual(expect.objectContaining({ byteEqual: false, exact: true }));
  });
});

describe('toFixedPoint', () => {
  it('applies normalizations until none changes anything, whatever their order', () => {
    // b drops `x`; only then does a see an empty entry to drop: a listed first still runs after b
    const a: Normalization = {
      name: 'a',
      apply: (nf) =>
        nf.formats.f && !Object.keys(nf.formats.f).length
          ? { ...nf, formats: {} }
          : nf
    };
    const b: Normalization = {
      name: 'b',
      apply: (nf) => (nf.formats.f?.x ? { ...nf, formats: { f: {} } } : nf)
    };
    const nf = {
      root: { id: 'root', kind: 'doc' },
      formats: { f: { x: 1 } }
    } as unknown as NormalForm;
    const used = new Set<string>();
    expect(toFixedPoint([a, b], nf, used).formats).toEqual({});
    expect([...used].sort()).toEqual(['a', 'b']);
    // nothing to do: the input itself comes back
    expect(toFixedPoint([a, b], { ...nf, formats: {} } as NormalForm)).toEqual({
      ...nf,
      formats: {}
    });
  });
});
