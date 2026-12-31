/**
 * Logic rules often assign a single option to a selection field
 * (`field.value = 'No'`). The backend only accepts a list of selections for
 * these fields on step saves, so the SDK has to store the list shape.
 */
import Field from '../entities/Field';
import internalState from '../internalState';

jest.mock('../init', () => ({
  initInfo: () => ({ sdkKey: 'key', userId: 'user' }),
  initFormsPromise: Promise.resolve(),
  initState: { defaultErrors: {}, language: '', formSessions: {} },
  defaultClient: { submitCustom: jest.fn() },
  fieldValues: {},
  filePathMap: {},
  fileDeduplicationCount: {},
  fileRetryStatus: {},
  findSelectionServars: jest.fn(() => new Map()),
  normalizeKnownAsciiValues: (values: any) => values,
  setFieldValues: () => {},
  markStepCompleted: () => {},
  registerKnownFieldKeys: () => {},
  registerTextVariableFields: () => {}
}));

const { fieldValues, findSelectionServars } = jest.requireMock('../init');

const FORM_UUID = 'selection-form';

const servarFields = [
  { servar: { key: 'trustee', type: 'button_group', repeated: false } },
  { servar: { key: 'owners', type: 'button_group', repeated: true } },
  {
    servar: {
      key: 'states',
      type: 'dropdown_multi',
      repeated: false,
      metadata: { options: ['CA', 'NY', 'Washington, DC'] }
    }
  },
  { servar: { key: 'colors', type: 'multiselect', repeated: false } },
  {
    servar: {
      key: 'state',
      type: 'dropdown_multi',
      repeated: false,
      max_length: 1,
      metadata: { options: ['CA', 'NY'] }
    }
  },
  {
    servar: {
      key: 'tags',
      type: 'dropdown_multi',
      repeated: false,
      metadata: {
        options: null,
        repeat_options: [null, [null, { value: 'A' }, 'B']]
      }
    }
  },
  {
    servar: {
      key: 'answer',
      type: 'button_group',
      repeated: false,
      metadata: { options: ['A', 'B'] }
    }
  },
  { servar: { key: 'docs', type: 'file_upload', repeated: false } },
  { servar: { key: 'name', type: 'text_field', repeated: false } },
  { servar: { key: 'age', type: 'integer_field', repeated: false } },
  { servar: { key: 'agree', type: 'checkbox', repeated: false } }
];

beforeEach(() => {
  Object.keys(fieldValues).forEach((key) => delete fieldValues[key]);
  internalState[FORM_UUID] = {
    steps: { main: { servar_fields: servarFields } },
    client: { formKey: 'form', submitCustom: jest.fn() }
  } as any;
});

afterEach(() => {
  delete internalState[FORM_UUID];
});

function assign(key: string, value: any) {
  new Field(key, FORM_UUID).value = value;
  return fieldValues[key];
}

describe('assigning a selection field value', () => {
  it('wraps a single option in a list', () => {
    expect(assign('trustee', 'No')).toEqual(['No']);
    expect(assign('states', 'CA')).toEqual(['CA']);
    expect(assign('colors', 'Red')).toEqual(['Red']);
  });

  it.each(['', null, undefined])('stores %p as no selection', (empty) => {
    expect(assign('trustee', empty)).toEqual([]);
  });

  it('keeps a list of selections', () => {
    expect(assign('states', ['CA', 'NY'])).toEqual(['CA', 'NY']);
  });

  it('stores numbers and booleans as strings', () => {
    expect(assign('colors', 3)).toEqual(['3']);
    expect(assign('colors', [1, true])).toEqual(['1', 'true']);
  });

  it('splits a comma-separated string only when every part is an option', () => {
    expect(assign('states', 'CA, NY')).toEqual(['CA', 'NY']);
    expect(assign('states', 'Washington, DC')).toEqual(['Washington, DC']);
    expect(assign('states', 'CA, Texas')).toEqual(['CA, Texas']);
  });

  it('drops null entries from a list', () => {
    expect(assign('colors', [null])).toEqual([]);
    expect(assign('colors', ['Red', null, undefined])).toEqual(['Red']);
  });

  it('does not split for a dropdown capped at one selection', () => {
    expect(assign('state', 'CA, NY')).toEqual(['CA, NY']);
  });

  it('splits against option metadata that holds nulls', () => {
    expect(assign('tags', 'A, B')).toEqual(['A', 'B']);
  });

  it('does not split for a single-select button group', () => {
    expect(assign('answer', 'A,B')).toEqual(['A,B']);
  });

  it('wraps each row of a repeated field without double-wrapping lists', () => {
    expect(assign('owners', ['No', ['Yes'], ''])).toEqual([
      ['No'],
      ['Yes'],
      []
    ]);
  });

  it('wraps only the row assigned through a repeated field', () => {
    fieldValues.owners = [['Yes'], ['Yes']];

    const owners = new Field('owners', FORM_UUID).value as any[];
    owners[1] = 'No';
    owners[0] = '';

    expect(fieldValues.owners).toEqual([[], ['No']]);
  });

  it('leaves a selection inside a single list unwrapped', () => {
    fieldValues.states = ['CA', 'NY'];

    new Field('states', FORM_UUID).value[0] = 'TX';

    expect(fieldValues.states).toEqual(['TX', 'NY']);
  });

  it('stores an entry written into a single list as a string', () => {
    fieldValues.colors = ['Red'];

    const colors = new Field('colors', FORM_UUID).value as any[];
    colors[0] = 42;
    colors.push(true);

    expect(fieldValues.colors).toEqual(['42', 'true']);
  });

  it('uses the selection field from another loaded form', () => {
    findSelectionServars.mockReturnValueOnce(
      new Map([['shared', { key: 'shared', type: 'button_group' }]])
    );

    expect(assign('shared', 'No')).toEqual(['No']);
  });

  it('leaves file, hidden and other fields unchanged', () => {
    const file = Promise.resolve(new File(['a'], 'a.pdf'));
    expect(assign('docs', file)).toBe(file);

    const hidden = new Field('trustee', FORM_UUID, true);
    hidden.value = 'No';
    expect(fieldValues.trustee).toBe('No');

    expect(assign('name', 'Jane')).toBe('Jane');
    expect(assign('age', 42)).toBe(42);
    expect(assign('agree', true)).toBe(true);
  });
});
