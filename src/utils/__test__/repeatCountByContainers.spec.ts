import { getVisiblePositions } from '../hideAndRepeats';
import { fieldValues } from '../init';

// A repeating container whose rows only show through {{field}} in a nested
// container's custom HTML or iframe URL, with no inputs or text elements
const summaryStep = (properties: Record<string, string>) => ({
  subgrids: [
    { position: [0], repeated: true, properties: {} },
    { position: [0, 0], properties }
  ],
  buttons: [],
  texts: [],
  servar_fields: [],
  progress_bars: [],
  images: [],
  videos: [],
  tables: [],
  tabs: []
});

describe('repeat rows from container text variables', () => {
  beforeEach(() => {
    fieldValues.row_name = ['Tim Barr', 'John Bond', 'Ann Lee'];
  });
  afterEach(() => {
    delete fieldValues.row_name;
  });

  it.each([
    ['custom HTML', { custom_html: '<b>{{row_name}}</b>' }],
    ['an iframe URL', { iframe_url: 'https://example.com/?n={{row_name}}' }]
  ])('renders a row per value used in %s', (_, properties) => {
    const visible = getVisiblePositions(summaryStep(properties), 'internal');
    expect(visible['0']).toEqual([true, true, true]);
    expect(visible['0,0']).toEqual([true, true, true]);
  });

  it('counts the repeating container itself', () => {
    const step = summaryStep({});
    step.subgrids[0].properties = { custom_html: '{{row_name}}' } as any;
    const visible = getVisiblePositions(step, 'internal');
    expect(visible['0']).toEqual([true, true, true]);
  });

  it('ignores containers outside the repeat', () => {
    const step = summaryStep({});
    step.subgrids.push({
      position: [1],
      properties: { custom_html: '{{row_name}}' }
    } as any);
    const visible = getVisiblePositions(step, 'internal');
    expect(visible['0']).toEqual([true]);
    expect(visible['1']).toEqual([true]);
  });
});
