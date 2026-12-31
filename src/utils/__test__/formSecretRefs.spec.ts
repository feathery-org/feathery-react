import {
  clearFormSecret,
  clearOwnerFormSecrets,
  initState,
  setFormSecret
} from '../init';

describe('form secret ownership and cleanup', () => {
  beforeEach(() => {
    initState.formSecrets = {};
  });

  it('deduplicates repeated registrations for the same mount owner (e.g. A/B new_form_id)', () => {
    const owner = Symbol('mount-1');

    // Initial mount on formA
    setFormSecret('formA', 'fthr_emb_1', owner);
    expect(initState.formSecrets).toEqual({ formA: 'fthr_emb_1' });

    // Eager registration when fetchForm returns new_form_id = formB
    setFormSecret('formB', 'fthr_emb_1', owner);
    // Effect cleanup for formA + effect body for formB
    clearFormSecret('formA', 'fthr_emb_1', owner);
    setFormSecret('formB', 'fthr_emb_1', owner);
    expect(initState.formSecrets).toEqual({ formB: 'fthr_emb_1' });

    // Single unmount cleanup removes formB completely (no leak)
    clearFormSecret('formB', 'fthr_emb_1', owner);
    expect(initState.formSecrets).toEqual({});
  });

  it('keeps a shared formId secret active until all mounted owners unmount', () => {
    const owner1 = Symbol('mount-1');
    const owner2 = Symbol('mount-2');

    setFormSecret('formA', 'fthr_emb_1', owner1);
    setFormSecret('formA', 'fthr_emb_2', owner2);
    expect(initState.formSecrets.formA).toBe('fthr_emb_2');

    clearFormSecret('formA', 'fthr_emb_2', owner2);
    expect(initState.formSecrets.formA).toBe('fthr_emb_1');

    clearFormSecret('formA', 'fthr_emb_1', owner1);
    expect(initState.formSecrets).toEqual({});
  });

  it('clears all formIds registered by an owner on unmount (e.g. unmount before A/B state commit)', () => {
    const owner1 = Symbol('mount-1');
    const owner2 = Symbol('mount-2');

    setFormSecret('formA', 'fthr_emb_1', owner1);
    setFormSecret('formB', 'fthr_emb_1', owner1);
    setFormSecret('formB', 'fthr_emb_2', owner2);

    clearOwnerFormSecrets(owner1);
    expect(initState.formSecrets).toEqual({ formB: 'fthr_emb_2' });

    clearOwnerFormSecrets(owner2);
    expect(initState.formSecrets).toEqual({});
  });
});
