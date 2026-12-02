import { cloneCopyValues, collapseTemplateCopies } from '../templateCopies';

describe('collapseTemplateCopies', () => {
  it('folds a run of template copies into one entry', () => {
    const tags = ['x'];
    const alice = { owner_name: 'Alice', optional_election: '' };
    const docs = [
      { documentId: 'A', values: alice },
      { documentId: 'a', values: { owner_name: 'Bob', tags } },
      'other-template',
      { kind: 'quik' as const }
    ];

    const result = collapseTemplateCopies(docs);
    alice.owner_name = 'changed after the call';
    tags.push('mutated');

    expect(result).toEqual([
      {
        kind: 'template',
        document_id: 'A',
        values: [
          { owner_name: 'Alice', optional_election: '' },
          { owner_name: 'Bob', tags: ['x'] }
        ]
      },
      'other-template',
      { kind: 'quik' }
    ]);
  });

  it('rejects copies of a template that are not next to each other', () => {
    // Folding B's neighbour away would shift the position B is excluded by.
    expect(() =>
      collapseTemplateCopies([
        { documentId: 'A', values: {} },
        'B',
        { documentId: 'A', values: {} }
      ])
    ).toThrow('next to each other');
  });

  it('keeps one reference per copy and rejects a partial set', () => {
    expect(
      collapseTemplateCopies([
        { documentId: 'A', values: {}, reference: 'first' },
        { documentId: 'A', values: {}, reference: 'second' }
      ])
    ).toEqual([
      {
        kind: 'template',
        document_id: 'A',
        values: [{}, {}],
        references: ['first', 'second']
      }
    ]);
    expect(() =>
      collapseTemplateCopies([
        { documentId: 'A', values: {}, reference: 'first' },
        { documentId: 'A', values: {} }
      ])
    ).toThrow('reference');
    expect(() =>
      collapseTemplateCopies([
        { documentId: 'A', values: {} },
        { documentId: 'A', values: {}, reference: 'second' }
      ])
    ).toThrow('reference');
  });

  it('rejects malformed template copy entries instead of forwarding them', () => {
    for (const bad of [
      { documentId: '', values: {} },
      { documentId: 'A', values: null },
      { documentId: 'A', values: [{ owner_name: 'Alice' }] },
      { documentId: 'A' }
    ]) {
      expect(() => collapseTemplateCopies([bad as any])).toThrow(
        /generateDocuments:/
      );
    }
  });

  it('deep-clones nested arrays in cloneCopyValues', () => {
    const tags = ['a'];
    const cloned = cloneCopyValues({ owner_name: 'Alice', tags });
    tags.push('b');
    expect(cloned).toEqual({ owner_name: 'Alice', tags: ['a'] });
  });
});
