import { canRunAction } from '../elementActions';

describe('canRunAction', () => {
  const STEP_ID = 'step-1';

  const actionRule = (elements: string[], afterClick = false) => ({
    trigger_event: 'action',
    steps: [],
    elements,
    metadata: { after_click: afterClick }
  });

  const viewRule = (elements: string[]) => ({
    trigger_event: 'view',
    steps: [],
    elements,
    metadata: {}
  });

  const changeRule = (elements: string[]) => ({
    trigger_event: 'change',
    steps: [],
    elements,
    metadata: {}
  });

  describe('action rules', () => {
    const props = (triggerId: string, beforeClickActions = true) => ({
      trigger: { id: triggerId, type: 'tab' },
      beforeClickActions
    });

    it('matches on trigger element id', () => {
      expect(
        canRunAction(
          actionRule(['tab-el-1']),
          STEP_ID,
          props('tab-el-1'),
          undefined
        )
      ).toBe(true);
    });

    it('matches on altMatchId (tab group link_id)', () => {
      expect(
        canRunAction(
          actionRule(['link-abc']),
          STEP_ID,
          props('tab-el-1'),
          'link-abc'
        )
      ).toBe(true);
    });

    it('does not match unrelated ids', () => {
      expect(
        canRunAction(
          actionRule(['other-el']),
          STEP_ID,
          props('tab-el-1'),
          'link-abc'
        )
      ).toBe(false);
    });

    it('does not match when altMatchId is undefined and only link_id is stored', () => {
      expect(
        canRunAction(
          actionRule(['link-abc']),
          STEP_ID,
          props('tab-el-1'),
          undefined
        )
      ).toBe(false);
    });

    it('respects after_click sequencing', () => {
      const rule = actionRule(['link-abc'], true);
      expect(
        canRunAction(rule, STEP_ID, props('tab-el-1', true), 'link-abc')
      ).toBe(false);
      expect(
        canRunAction(rule, STEP_ID, props('tab-el-1', false), 'link-abc')
      ).toBe(true);
    });
  });

  describe('change rules', () => {
    const props = (servarId: string, relatedServarIds?: string[]) => ({
      trigger: {
        id: 'address_line_1',
        _servarId: servarId,
        _relatedServarIds: relatedServarIds,
        type: 'addressSelect'
      }
    });

    it('matches on the servar the user interacted with', () => {
      expect(
        canRunAction(
          changeRule(['servar-line-1']),
          STEP_ID,
          props('servar-line-1'),
          undefined
        )
      ).toBe(true);
    });

    // An address autocomplete writes country/state/city at the same time as the
    // address line, so a rule bound to any of those must still run
    it('matches on a related servar changed by the same interaction', () => {
      expect(
        canRunAction(
          changeRule(['servar-country']),
          STEP_ID,
          props('servar-line-1', ['servar-city', 'servar-country']),
          undefined
        )
      ).toBe(true);
    });

    it('matches a rule bound to the table whose cell was edited', () => {
      const cellEdit = {
        trigger: {
          id: 'hidden_plan_types',
          _servarId: undefined,
          _elementId: 'table-1',
          repeatIndex: 2,
          rowIndices: [2],
          type: 'table'
        }
      };
      expect(
        canRunAction(changeRule(['table-1']), STEP_ID, cellEdit, undefined)
      ).toBe(true);
      expect(
        canRunAction(changeRule(['table-2']), STEP_ID, cellEdit, undefined)
      ).toBe(false);
      // The edit is not saved yet when its rules start, so a server-side
      // rule would read the answers from before it.
      expect(
        canRunAction(
          { ...changeRule(['table-1']), server_side: true },
          STEP_ID,
          cellEdit,
          undefined
        )
      ).toBe(false);
    });

    it('does not match a servar that did not change', () => {
      expect(
        canRunAction(
          changeRule(['servar-state']),
          STEP_ID,
          props('servar-line-1', ['servar-city', 'servar-country']),
          undefined
        )
      ).toBe(false);
    });

    it('handles a missing related servar list', () => {
      expect(
        canRunAction(
          changeRule(['servar-country']),
          STEP_ID,
          props('servar-line-1'),
          undefined
        )
      ).toBe(false);
    });
  });

  describe('view rules', () => {
    const props = (elementId: string) => ({
      visibilityStatus: { elementId, isVisible: true }
    });

    it('matches on reported element id', () => {
      expect(
        canRunAction(viewRule(['el-1']), STEP_ID, props('el-1'), undefined)
      ).toBe(true);
    });

    it('matches when the reported id is a tab group link_id', () => {
      expect(
        canRunAction(
          viewRule(['link-abc']),
          STEP_ID,
          props('link-abc'),
          undefined
        )
      ).toBe(true);
    });

    it('does not match unrelated ids', () => {
      expect(
        canRunAction(viewRule(['link-abc']), STEP_ID, props('el-1'), undefined)
      ).toBe(false);
    });
  });
});

describe('canRunAction document review rules', () => {
  const STEP_ID = 'step-1';
  const reviewRule = (reviewActions?: string[]) => ({
    trigger_event: 'document_review',
    steps: [],
    elements: [],
    metadata: reviewActions ? { review_actions: reviewActions } : {}
  });
  const props = (action: string) => ({
    trigger: { id: '', type: 'document_review', action }
  });

  it('runs for every toolbar action when no filter is set', () => {
    for (const action of ['sign', 'draft', 'download', 'save', 'fill']) {
      expect(
        canRunAction(reviewRule(), STEP_ID, props(action), undefined)
      ).toBe(true);
      expect(
        canRunAction(reviewRule([]), STEP_ID, props(action), undefined)
      ).toBe(true);
    }
  });

  it('runs only for the configured actions', () => {
    const rule = reviewRule(['sign', 'draft']);
    expect(canRunAction(rule, STEP_ID, props('sign'), undefined)).toBe(true);
    expect(canRunAction(rule, STEP_ID, props('draft'), undefined)).toBe(true);
    expect(canRunAction(rule, STEP_ID, props('download'), undefined)).toBe(
      false
    );
  });

  it('tolerates a rule saved without metadata', () => {
    const rule = { trigger_event: 'document_review', steps: [], elements: [] };
    expect(canRunAction(rule, STEP_ID, props('save'), undefined)).toBe(true);
  });
});
