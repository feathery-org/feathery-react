import {
  addField,
  addSigner,
  assignField,
  fieldSignerIndex,
  fromServer,
  prefilledValues,
  removalBlocker,
  removeField,
  removeSigner,
  ReviewState,
  sendProblems,
  toServer,
  updateField,
  updateSigner,
  withStamped
} from './state';

const ENVELOPE = 'env-1';
const ROLE = 'role-1';

const loaded = (): ReviewState =>
  fromServer({
    documents: [
      {
        envelope_id: ENVELOPE,
        roles: [{ id: ROLE, label: 'Client' }],
        annotated_fields: [
          {
            id: 'widget',
            type: 'signature',
            page: 0,
            x: 10,
            y: 10,
            width: 100,
            height: 30,
            required: true,
            signer_role: ROLE,
            fixed: true,
            prefilled: false,
            value: ''
          }
        ]
      }
    ],
    signers: [
      {
        email: 'client@example.com',
        name: 'Client',
        roles: [{ envelope_id: ENVELOPE, role_id: ROLE, builtin: false }]
      }
    ]
  });

describe('PDF editor state', () => {
  it('gives a new signer a role the first time they get a field', () => {
    const { state: withSigner, signer } = addSigner(loaded());
    const { state: withField, field } = addField(
      withSigner,
      ENVELOPE,
      'signature',
      0,
      350,
      200
    );
    const assigned = assignField(withField, ENVELOPE, field.id, signer.key);

    const added = assigned.signers[1];
    expect(added.roles).toHaveLength(1);
    const placed = assigned.documents[0].annotated_fields[1];
    expect(placed.signer_role).toBe(added.roles[0].role_id);
    expect(fieldSignerIndex(assigned, ENVELOPE, placed)).toBe(1);
    // Centered on the drop point.
    expect([placed.x, placed.y]).toEqual([270, 180]);

    // A second field on the same document reuses that role.
    const second = addField(assigned, ENVELOPE, 'date', 0, 100, 100);
    const both = assignField(
      second.state,
      ENVELOPE,
      second.field.id,
      signer.key
    );
    expect(both.signers[1].roles).toHaveLength(1);
  });

  it('keeps a field the pdf owns and a signer who still has fields', () => {
    const state = loaded();
    expect(removeField(state, ENVELOPE, 'widget')).toEqual(state);
    expect(removalBlocker(state, state.signers[0])).toMatch(/fields first/);
    expect(removeSigner(state, state.signers[0].key)).toBe(state);
  });

  it('reports what blocks sending and what only warns', () => {
    const { state: withSigner, signer } = addSigner(loaded());
    expect(sendProblems(withSigner).blocking).toEqual([
      'Signer 2 needs an email.',
      'Signer 2 has no signature field.'
    ]);

    const { state: withField, field } = addField(
      withSigner,
      ENVELOPE,
      'signature',
      0,
      350,
      200
    );
    const ready = updateSigner(
      assignField(withField, ENVELOPE, field.id, signer.key),
      signer.key,
      { email: 'CLIENT@example.com' }
    );
    expect(sendProblems(ready)).toEqual({
      blocking: [],
      warnings: ['CLIENT@example.com and Client share an email.']
    });
  });

  it('saves only signers with something to sign, without client-only keys', () => {
    const { state } = addSigner(loaded());
    const saved = toServer(state);

    expect(saved.signers).toEqual([
      {
        email: 'client@example.com',
        name: 'Client',
        roles: [{ envelope_id: ENVELOPE, role_id: ROLE }]
      }
    ]);
    expect(saved.documents[0].annotated_fields[0]).not.toHaveProperty('fixed');
  });
  it('keeps showing a stamped value without saving it again', () => {
    const { state, field } = addField(loaded(), ENVELOPE, 'text', 0, 100, 100);
    const filled = updateField(state, ENVELOPE, field.id, {
      value: 'Approved'
    });

    // After a finalize the server no longer lists the spent field.
    const reloaded = withStamped(loaded(), prefilledValues(filled));

    const kept = reloaded.documents[0].annotated_fields[1];
    expect([kept.value, kept.stamped]).toEqual(['Approved', true]);
    expect(toServer(reloaded).documents[0].annotated_fields).toHaveLength(1);
  });
});
