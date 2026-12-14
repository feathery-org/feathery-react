import { validateElements } from '../validation';
import { fieldValues } from '../init';
import { getVisibleElements } from '../hideAndRepeats';

jest.mock('../init', () => ({
  initInfo: jest.fn().mockReturnValue({
    defaultErrors: { required: 'This is a required field' }
  }),
  fieldValues: {}
}));
jest.mock('../hideAndRepeats', () => ({ getVisibleElements: jest.fn() }));
jest.mock('../formHelperFunctions', () => ({ setFormElementError: jest.fn() }));

const buttonGroup = {
  position: [1],
  properties: { options_source_field_key: 'people' },
  servar: {
    id: 'servar-person',
    key: 'person',
    type: 'button_group',
    required: true,
    repeated: false,
    metadata: { options: ['Static option'] }
  }
};
const step = { servar_fields: [buttonGroup] };

const validate = () =>
  validateElements({
    step,
    visiblePositions: {},
    triggerErrors: false,
    errorType: 'html5',
    formRef: { current: null } as any,
    setInlineErrors: () => {}
  } as any);

describe('required button group with options from a field', () => {
  beforeEach(() => {
    (getVisibleElements as jest.Mock).mockReturnValue([
      { element: buttonGroup, repeat: null, last: false, type: 'servar_fields' }
    ]);
    Object.keys(fieldValues).forEach((k) => delete (fieldValues as any)[k]);
    (fieldValues as any).person = [];
  });

  // The group shows an empty state with nothing to pick, so requiring it
  // would be an error the user can never clear
  it('does not block submission when the source field has no values', () => {
    (fieldValues as any).people = [];
    const { invalid, errors } = validate();
    expect(invalid).toBe(false);
    expect(errors.person).toBeUndefined();
  });

  it('still enforces required when the source field has values', () => {
    (fieldValues as any).people = ['Ann', 'Bo'];
    const { invalid, errors } = validate();
    expect(invalid).toBe(true);
    expect(errors.person).toBe('This is a required field');
  });

  it('enforces required again once an option is chosen', () => {
    (fieldValues as any).people = ['Ann', 'Bo'];
    (fieldValues as any).person = ['Ann'];
    expect(validate().invalid).toBe(false);
  });

  it('enforces required in a row whose options setFieldOptions set', () => {
    (fieldValues as any).people = [];
    const perRow = {
      ...buttonGroup,
      servar: {
        ...buttonGroup.servar,
        repeated: true,
        metadata: { options: [], repeat_options: [['Ann', 'Bo']] }
      }
    };
    (getVisibleElements as jest.Mock).mockReturnValue([
      { element: perRow, repeat: 0, last: true, type: 'servar_fields' }
    ]);
    (fieldValues as any).person = [[]];
    const { invalid } = validateElements({
      step: { servar_fields: [perRow] },
      visiblePositions: {},
      triggerErrors: false,
      errorType: 'html5',
      formRef: { current: null } as any,
      setInlineErrors: () => {}
    } as any);
    expect(invalid).toBe(true);
  });
});
