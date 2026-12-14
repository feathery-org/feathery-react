import { getChecklistStatus, getChecklistTarget } from './checklist';
import { fieldValues } from './init';

const entry = (...keys: string[]) => ({
  label: 'Section',
  fields: keys.map((key) => ({
    field: key,
    field_type: 'servar' as const,
    field_key: key
  }))
});

const field = (
  key: string,
  type: string,
  required: boolean,
  position: number[],
  extra: Record<string, any> = {}
) => ({
  servar: { key, type, required, metadata: {}, ...extra },
  position
});

describe('getChecklistStatus', () => {
  const step = {
    servar_fields: [
      field('name', 'text_field', true, [0]),
      field('roles', 'button_group', true, [1]),
      field('notes', 'text_area', false, [2]),
      field('outside_name', 'text_field', true, [3])
    ]
  };
  const visible = { '0': [true], '1': [true], '2': [true], '3': [false] };

  beforeEach(() => {
    Object.keys(fieldValues).forEach((k) => delete (fieldValues as any)[k]);
  });

  it('is empty with nothing filled in', () => {
    expect(getChecklistStatus(entry('name', 'roles'), step, visible)).toBe(
      'empty'
    );
  });

  it('is in progress with some required fields filled', () => {
    Object.assign(fieldValues, { name: 'Tim' });
    expect(getChecklistStatus(entry('name', 'roles'), step, visible)).toBe(
      'partial'
    );
  });

  it('is complete once every required field is filled, ignoring optional ones', () => {
    Object.assign(fieldValues, { name: 'Tim', roles: ['Trustee'] });
    expect(
      getChecklistStatus(entry('name', 'roles', 'notes'), step, visible)
    ).toBe('complete');
  });

  it('skips fields hidden by a show/hide rule', () => {
    Object.assign(fieldValues, { name: 'Tim' });
    expect(
      getChecklistStatus(entry('name', 'outside_name'), step, visible)
    ).toBe('complete');
  });

  it('treats an empty button group selection as not filled', () => {
    Object.assign(fieldValues, { roles: [] });
    expect(getChecklistStatus(entry('roles'), step, visible)).toBe('empty');
  });

  it('counts fields from other steps by value alone', () => {
    Object.assign(fieldValues, { elsewhere: 'x' });
    expect(getChecklistStatus(entry('elsewhere'), step, visible)).toBe(
      'complete'
    );
  });

  describe('fields a rule hides on another step', () => {
    // Step 2 shows "spouse" only when marital_status is "married"
    const steps = {
      'step-2': {
        key: 'step-2',
        subgrids: [{ position: [] }],
        servar_fields: [
          {
            ...field('spouse', 'text_field', true, [0]),
            show_logic: true,
            hide_ifs: [
              {
                index: 0,
                field_type: 'servar',
                field_key: 'marital_status',
                comparison: 'equal',
                values: ['married']
              }
            ]
          }
        ]
      }
    };

    it('do not count, so the section is complete while hidden', () => {
      Object.assign(fieldValues, { marital_status: 'single' });
      expect(
        getChecklistStatus(entry('spouse'), step, visible, steps, 'form-1')
      ).toBe('complete');
    });

    it('count again once the rule shows them', () => {
      Object.assign(fieldValues, { marital_status: 'married' });
      expect(
        getChecklistStatus(entry('spouse'), step, visible, steps, 'form-1')
      ).toBe('empty');
    });

    it('are not a click target while hidden', () => {
      Object.assign(fieldValues, { marital_status: 'single' });
      expect(
        getChecklistTarget(entry('spouse'), step, visible, steps, 'form-1')
      ).toBeNull();
      Object.assign(fieldValues, { marital_status: 'married' });
      expect(
        getChecklistTarget(entry('spouse'), step, visible, steps, 'form-1')
      ).toEqual({ type: 'step', stepKey: 'step-2' });
    });
  });

  it('is complete when every tracked field is hidden', () => {
    // e.g. a Revocation section hidden because the trust is irrevocable
    expect(getChecklistStatus(entry('outside_name'), step, visible)).toBe(
      'complete'
    );
  });

  it('is empty when the section tracks no fields', () => {
    expect(getChecklistStatus(entry(), step, visible)).toBe('empty');
  });

  describe('answered values', () => {
    const typed = (servarField: any) => ({
      servar_fields: [servarField]
    });
    const status = (key: string, servarField: any) =>
      getChecklistStatus(entry(key), typed(servarField), { '0': [true] });

    it('treats a repeated field with only empty rows as not filled', () => {
      const repeated = field('names', 'text_field', true, [0], {
        repeated: true
      });
      Object.assign(fieldValues, { names: ['', ''] });
      expect(status('names', repeated)).toBe('empty');
      Object.assign(fieldValues, { names: ['', 'Tim'] });
      expect(status('names', repeated)).toBe('complete');
    });

    it('treats a repeated button group with empty rows as not filled', () => {
      const repeated = field('roles', 'button_group', true, [0], {
        repeated: true
      });
      Object.assign(fieldValues, { roles: [[], []] });
      expect(status('roles', repeated)).toBe('empty');
    });

    it('treats an unchecked checkbox as not answered', () => {
      const box = field('agree', 'checkbox', false, [0]);
      Object.assign(fieldValues, { agree: false });
      expect(status('agree', box)).toBe('empty');
      Object.assign(fieldValues, { agree: true });
      expect(status('agree', box)).toBe('complete');
    });

    it('treats a 0 rating as not answered', () => {
      Object.assign(fieldValues, { stars: 0 });
      expect(status('stars', field('stars', 'rating', false, [0]))).toBe(
        'empty'
      );
    });

    it('treats a slider at its starting value as not answered', () => {
      const slider = field('amount', 'slider', false, [0], { min_length: 10 });
      Object.assign(fieldValues, { amount: 10 });
      expect(status('amount', slider)).toBe('empty');
      Object.assign(fieldValues, { amount: 25 });
      expect(status('amount', slider)).toBe('complete');
      const withDefault = field('amount', 'slider', false, [0], {
        min_length: 0,
        metadata: { default_value: '50' }
      });
      Object.assign(fieldValues, { amount: 50 });
      expect(status('amount', withDefault)).toBe('empty');
      // A cleared default starts the slider at its minimum, as the form does
      const clearedDefault = field('amount', 'slider', false, [0], {
        min_length: 10,
        metadata: { default_value: '' }
      });
      Object.assign(fieldValues, { amount: 10 });
      expect(status('amount', clearedDefault)).toBe('empty');
    });

    it('treats the default color as not answered', () => {
      Object.assign(fieldValues, { color: 'ffffffff' });
      expect(status('color', field('color', 'hex_color', false, [0]))).toBe(
        'empty'
      );
    });

    it('treats an empty matrix as not answered', () => {
      const matrix = field('grid', 'matrix', false, [0], {
        metadata: { questions: [{ id: 'q1' }, { id: 'q2' }] }
      });
      Object.assign(fieldValues, { grid: {} });
      expect(status('grid', matrix)).toBe('empty');
      Object.assign(fieldValues, { grid: { q1: ['a'], q2: ['b'] } });
      expect(status('grid', matrix)).toBe('complete');
    });

    it('treats empty values of fields not on any step as not answered', () => {
      Object.assign(fieldValues, { a: false, b: {}, c: ['', null] });
      expect(getChecklistStatus(entry('a', 'b', 'c'))).toBe('empty');
      Object.assign(fieldValues, { a: 0 });
      expect(getChecklistStatus(entry('a', 'b', 'c'))).toBe('partial');
    });
  });

  describe('fields on other steps', () => {
    const steps = {
      intro: { key: 'intro', ...step },
      details: {
        key: 'details',
        servar_fields: [
          field('stars', 'rating', false, [0]),
          field('ssn', 'text_field', true, [1]),
          field('nickname', 'text_field', false, [2])
        ]
      }
    };

    it('reads their type, so a 0 rating is not answered off the step', () => {
      Object.assign(fieldValues, { stars: 0 });
      expect(getChecklistStatus(entry('stars'), step, visible, steps)).toBe(
        'empty'
      );
    });

    it('reads their required flag, so the status matches on every step', () => {
      // Only the required field is filled
      Object.assign(fieldValues, { ssn: '123' });
      const onDetails = getChecklistStatus(
        entry('ssn', 'nickname'),
        steps.details,
        { '0': [true], '1': [true], '2': [true] },
        steps
      );
      const elsewhere = getChecklistStatus(
        entry('ssn', 'nickname'),
        step,
        visible,
        steps
      );
      expect(onDetails).toBe('complete');
      expect(elsewhere).toBe('complete');
    });
  });
});

describe('getChecklistTarget', () => {
  const step = {
    key: 'intro',
    servar_fields: [
      field('name', 'text_field', true, [0]),
      field('hidden_name', 'text_field', true, [1])
    ]
  };
  const steps = {
    intro: step,
    details: {
      key: 'details',
      servar_fields: [field('ssn', 'text_field', true, [0])]
    }
  };
  const visible = { '0': [true], '1': [false] };

  it('scrolls to a field shown on the open step', () => {
    expect(
      getChecklistTarget(entry('ssn', 'name'), step, visible, steps)
    ).toEqual({ type: 'scroll' });
  });

  it('opens the step holding a field elsewhere', () => {
    expect(getChecklistTarget(entry('ssn'), step, visible, steps)).toEqual({
      type: 'step',
      stepKey: 'details'
    });
  });

  it('has no target for hidden fields or ones a rule hides', () => {
    expect(
      getChecklistTarget(
        entry('hidden_name', 'not_a_field'),
        step,
        visible,
        steps
      )
    ).toBeNull();
  });
});
