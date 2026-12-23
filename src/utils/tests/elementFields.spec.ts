import { isStepTerminal } from '../stepHelperFunctions';
import { saveInitialValuesAndUrlParams } from '../fieldHelperFunctions';

// Field-kind Elements v2 instances hold a field outside servar_fields
const elementServar = (overrides = {}) => ({
  id: 'sv1',
  key: 'stars',
  type: 'custom',
  required: true,
  metadata: { element: true },
  ...overrides
});

const stepWith = (instances: any[], extra = {}) => ({
  key: 'step-1',
  servar_fields: [],
  element_instances: instances,
  buttons: [{ properties: { submit: true, actions: [] } }],
  texts: [],
  subgrids: [],
  tabs: [],
  next_conditions: [],
  ...extra
});

describe('isStepTerminal with element instances', () => {
  it('is not terminal while a required element field can be submitted', () => {
    const step = stepWith([{ id: 'i1', servar: elementServar() }]);
    expect(isStepTerminal(step)).toBe(false);
  });

  it('ignores instances that hold no field', () => {
    const step = stepWith([{ id: 'i1', servar: null }], { buttons: [] });
    expect(isStepTerminal(step)).toBe(true);
  });
});

describe('initial values of element fields', () => {
  it('keeps the value type the element declares', () => {
    const steps = {
      'step-1': stepWith([{ id: 'i1', servar: elementServar() }], {
        servar_fields: [
          { servar: { key: 'age', type: 'integer_field', repeated: false } }
        ]
      })
    };
    const updateFieldValues = jest.fn();
    const client: any = { submitCustom: jest.fn() };
    const location = { search: '' };
    jest
      .spyOn(require('../browser'), 'featheryWindow')
      .mockReturnValue({ location } as any);

    saveInitialValuesAndUrlParams({
      updateFieldValues,
      client,
      saveUrlParams: false,
      initialValues: { stars: 3, age: '41', tags: { a: 1 } },
      steps,
      hiddenFields: {}
    });

    const [values] = client.submitCustom.mock.calls[0];
    expect(values.stars).toBe(3);
    expect(values.age).toBe(41);
  });
});
