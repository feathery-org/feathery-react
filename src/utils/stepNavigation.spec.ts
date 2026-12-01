import { getStepNavigation } from './stepNavigation';

const step = (key: string, extra: Record<string, any> = {}) => ({
  key,
  id: key,
  previous_conditions: [],
  next_conditions: [],
  ...extra
});

// a -> b -> c, with b <-> c also linked back, and floating step f
const steps = {
  a: step('a', {
    origin: true,
    next_conditions: [{ previous_step_key: 'a', next_step_key: 'b' }]
  }),
  b: step('b', {
    previous_conditions: [
      { previous_step_key: 'a', next_step_key: 'b' },
      { previous_step_key: 'c', next_step_key: 'b' }
    ],
    next_conditions: [{ previous_step_key: 'b', next_step_key: 'c' }]
  }),
  c: step('c', {
    previous_conditions: [{ previous_step_key: 'b', next_step_key: 'c' }],
    next_conditions: [{ previous_step_key: 'c', next_step_key: 'b' }]
  }),
  f: step('f')
};

describe('getStepNavigation', () => {
  it('splits one-way links by direction and two-way links by depth', () => {
    expect(getStepNavigation(steps, steps.b)).toEqual({
      previous: ['a'],
      next: ['c']
    });
    expect(getStepNavigation(steps, steps.c)).toEqual({
      previous: ['b'],
      next: []
    });
  });

  it('lets the first step go back to floating steps', () => {
    expect(getStepNavigation(steps, steps.a)).toEqual({
      previous: ['f'],
      next: ['b']
    });
  });

  it('lets a floating step go forward to the origin', () => {
    expect(getStepNavigation(steps, steps.f)).toEqual({
      previous: [],
      next: ['a']
    });
  });
});
