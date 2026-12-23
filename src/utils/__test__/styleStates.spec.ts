import { fieldValues } from '../init';
import {
  applyStyleStates,
  getActiveStyleStates,
  getStyleStateReferences
} from '../styleStates';

const condition = (fieldKey: string, value: any, index = 0): any => ({
  field_type: 'servar',
  field_id: `${fieldKey}-id`,
  field_key: fieldKey,
  comparison: 'equal',
  values: [value],
  index
});

const clearFieldValues = () =>
  Object.keys(fieldValues).forEach((key) => delete fieldValues[key]);

describe('getActiveStyleStates', () => {
  beforeEach(clearFieldValues);

  it('activates a state when every condition in one rule holds', () => {
    const states = [
      {
        id: 'both',
        conditions: [condition('plan', 'free'), condition('seats', '5')]
      }
    ];

    Object.assign(fieldValues, { plan: 'free', seats: '2' });
    expect(getActiveStyleStates(states)).toEqual([]);

    Object.assign(fieldValues, { seats: '5' });
    expect(getActiveStyleStates(states)).toEqual(['both']);
  });

  it('activates a state when any one of its rules holds', () => {
    const states = [
      {
        id: 'either',
        conditions: [
          condition('plan', 'free', 0),
          condition('plan', 'trial', 1)
        ]
      }
    ];

    Object.assign(fieldValues, { plan: 'trial' });

    expect(getActiveStyleStates(states)).toEqual(['either']);
  });

  it('never activates a state that has no conditions', () => {
    expect(getActiveStyleStates([{ id: 'empty', conditions: [] }])).toEqual([]);
    expect(getActiveStyleStates([{ id: 'missing' }])).toEqual([]);
  });

  it('evaluates repeated fields against the row being rendered', () => {
    const states = [
      { id: 'flagged', conditions: [condition('status', 'bad')] }
    ];
    Object.assign(fieldValues, { status: ['ok', 'bad'] });

    expect(getActiveStyleStates(states, 0)).toEqual([]);
    expect(getActiveStyleStates(states, 1)).toEqual(['flagged']);
  });
});

describe('getStyleStateReferences', () => {
  it('collects the fields on both sides of every condition', () => {
    const states = [
      {
        id: 'a',
        conditions: [
          condition('total', {
            field_type: 'servar',
            field_id: 'limit-id',
            field_key: 'limit'
          })
        ]
      }
    ];

    expect(getStyleStateReferences(states)).toEqual(
      new Set(['total', 'limit'])
    );
    expect(getStyleStateReferences(undefined)).toEqual(new Set());
  });
});

describe('applyStyleStates', () => {
  const node = {
    id: 'el',
    styles: {
      background_color: 'FFFFFFFF',
      gradient_color: '000000FF',
      border_top_width: 1,
      cond_a_background_color: 'FF0000FF',
      cond_a_border_top_width: 0,
      cond_a_corner_top_left_radius: '',
      cond_b_background_color: '00FF00FF'
    },
    mobile_styles: { background_color: 'EEEEEEFF' }
  };

  it('returns the node untouched when no state is active', () => {
    expect(applyStyleStates(node, [])).toBe(node);
    expect(applyStyleStates(node, ['unknown'])).toBe(node);
  });

  it('replaces base values with the active state and leaves the source intact', () => {
    const styled = applyStyleStates(node, ['a']);

    expect(styled.styles.background_color).toBe('FF0000FF');
    expect(styled.styles.border_top_width).toBe(0);
    expect(node.styles.background_color).toBe('FFFFFFFF');
  });

  it('treats an empty state value as unset', () => {
    const styled = applyStyleStates(node, ['a']);

    expect(styled.styles.corner_top_left_radius).toBeUndefined();
  });

  it('lets the later of two active states win', () => {
    expect(applyStyleStates(node, ['a', 'b']).styles.background_color).toBe(
      '00FF00FF'
    );
  });

  it('clears a gradient that would cover the state background', () => {
    expect(applyStyleStates(node, ['a']).styles.gradient_color).toBe('');
  });

  it('beats a base mobile value so the state shows on small screens', () => {
    const styled = applyStyleStates(node, ['a']);

    expect(styled.mobile_styles.background_color).toBe('FF0000FF');
    expect(styled.mobile_styles.border_top_width).toBeUndefined();
  });

  it('uses a mobile-specific state value on small screens', () => {
    const styled = applyStyleStates(
      { ...node, mobile_styles: { cond_a_background_color: '0000FFFF' } },
      ['a']
    );

    expect(styled.styles.background_color).toBe('FF0000FF');
    expect(styled.mobile_styles.background_color).toBe('0000FFFF');
  });

  it('recolors rich text runs, which otherwise win over the font color', () => {
    const styled = applyStyleStates(
      {
        styles: { cond_a_font_color: 'FF0000FF' },
        properties: {
          text_formatted: [
            {
              insert: 'Hi',
              attributes: {
                font_color: '000000FF',
                mobile_font_color: '111111FF'
              }
            },
            { insert: ' there' }
          ]
        }
      },
      ['a']
    );

    expect(
      styled.properties.text_formatted.map((run: any) => run.attributes)
    ).toEqual([{ font_color: 'FF0000FF' }, { font_color: 'FF0000FF' }]);
  });
});
