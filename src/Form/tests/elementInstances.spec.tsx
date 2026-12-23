import { ClientMod } from './testMocks';
import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { defineElement } from '../../elementRuntime/define';

// This suite runs the real grid, validation and field formatting on top of the
// shared Form mocks, so an element instance is exercised end to end.
[
  '../grid',
  '../../utils/hideAndRepeats',
  '../../utils/validation',
  '../../utils/fieldHelperFunctions',
  '../../utils/formHelperFunctions',
  '../../utils/internalState',
  '../../utils/formContext',
  '../../utils/repeat',
  '../../utils/array',
  '../../utils/hydration',
  '../../elements/styles'
].forEach((path) => jest.dontMock(path));

const mockRating = defineElement({
  key: 'rating',
  name: 'Rating',
  kind: 'field',
  value: 'number',
  properties: {
    max: { label: 'Max', control: 'number', default: 5, writable: true },
    note: { label: 'Note', control: 'text', default: '' }
  },
  state: { open: false },
  actions: { open: { label: 'Open', run: () => ({ open: true }) } },
  events: { rated: { label: 'Rated', payload: { stars: 'number' } } },
  isEmpty: (value: any) => !value,
  validate: (value: any, { properties }: any) =>
    value > properties.max ? `At most ${properties.max}` : null,
  render: ({ value, setValue, field, emit, state, properties, click }: any) => (
    <div>
      <button type='button' onClick={click.run}>
        {click.pending ? 'click pending' : 'run click'}
      </button>
      <button type='button' onClick={() => emit('rated', { stars: 4 })}>
        emit rated
      </button>
      <output data-testid='rating-state'>
        {state.open ? 'open' : 'closed'} max {properties.max}
      </output>
      <button type='button' id={field.id} onClick={() => setValue(3)}>
        rate 3
      </button>
      <button type='button' onClick={() => setValue(9)}>
        rate 9
      </button>
      <output data-testid='rating-value'>{String(value)}</output>
    </div>
  )
});

jest.mock('../../elementRuntime/loader', () => ({
  getLoadedDefinition: (url: string) =>
    url === 'https://cdn.test/rating.js' ? mockRating : undefined,
  loadDefinition: () => Promise.resolve(mockRating)
}));

const REQUIRED_MESSAGE = 'This field is required';
const FORM_UUID = 'iid-element-instance';

const step = {
  key: 'step-1',
  id: 's1',
  next_conditions: [],
  subgrids: [
    {
      id: 'root',
      key: 'root',
      position: [],
      properties: {},
      styles: {},
      mobile_styles: {},
      width: 'fill',
      height: 'fit'
    }
  ],
  element_instances: [
    {
      id: 'inst-rating',
      key: 'rating_1',
      position: [0],
      styles: {},
      mobile_styles: {},
      definition_id: 'def-rating',
      definition_key: 'rating',
      version: 2,
      properties: { max: 5 },
      part_styles: {},
      actions: [],
      servar: {
        id: 'servar-rating',
        key: 'satisfaction',
        name: 'Satisfaction',
        type: 'custom',
        required: true,
        metadata: { element: true }
      }
    }
  ],
  servar_fields: [],
  texts: [],
  buttons: [],
  progress_bars: [],
  images: [],
  videos: [],
  tables: []
};

const elementDefinitions = {
  'def-rating:2': {
    definition_id: 'def-rating',
    key: 'rating',
    version: 2,
    manifest: {
      properties: mockRating.properties,
      actions: { open: { label: 'Open' } },
      state: { open: false }
    },
    artifact_url: 'https://cdn.test/rating.js',
    hash: 'abc'
  }
};

describe('Form with a field-kind element instance', () => {
  let JSForm: any;
  let internalState: any;
  let fieldValues: any;

  beforeAll(() => {
    const init = jest.requireMock('../../utils/init');
    init.initInfo.mockImplementation(() => ({
      userId: '',
      sdkKey: '',
      formSessions: {},
      renderCallbacks: {},
      redirectCallbacks: {},
      remountCallbacks: {},
      defaultErrors: { required: REQUIRED_MESSAGE }
    }));
    fieldValues = init.fieldValues;
    // The shared browser mock only covers what the mocked grid needs
    jest.requireMock('../../utils/browser').isMobile = () => false;
    // The mocked client's payload carries no error_type; the API's does
    const helpers = jest.requireActual('../../utils/formHelperFunctions');
    const mapSettings = helpers.mapFormSettingsResponse;
    jest
      .spyOn(helpers, 'mapFormSettingsResponse')
      .mockImplementation((res: any) => ({
        ...mapSettings(res),
        errorType: 'inline'
      }));
    JSForm = require('..').JSForm;
    internalState = require('../../utils/internalState').default;
  });

  beforeEach(() => {
    ClientMod._spies.state.steps = [JSON.parse(JSON.stringify(step))];
    ClientMod._spies.state.elementDefinitions = elementDefinitions;
    ClientMod._spies.submitStep.mockClear();
    Object.keys(fieldValues).forEach((key) => delete fieldValues[key]);
    fieldValues.satisfaction = null;
  });

  afterEach(() => {
    cleanup();
    ClientMod._spies.state.steps = null;
    ClientMod._spies.state.elementDefinitions = undefined;
    ClientMod._spies.state.logicRules = [];
    delete internalState[FORM_UUID];
  });

  const renderForm = async () => {
    const view = render(<JSForm formId='f1' _internalId={FORM_UUID} />);
    await screen.findByText('rate 3');
    return view;
  };

  const submit = () =>
    act(async () => {
      await internalState[FORM_UUID].formActions.buttonOnClick({
        id: 'b1',
        properties: { actions: [], submit: true },
        repeat: 0
      });
    });

  it('renders the instance with platform chrome from its servar', async () => {
    const { container } = await renderForm();
    const host = container.querySelector('[data-el="inst-rating"]');
    expect(host?.getAttribute('data-element')).toBe('def-rating@2');
    expect(host?.getAttribute('data-mode')).toBe('live');
    expect(host?.querySelector('[data-part="label"]')?.textContent).toBe(
      'Satisfaction *'
    );
  });

  it('blocks submit with the required error while the element is empty', async () => {
    const { container } = await renderForm();
    await submit();

    expect(ClientMod._spies.submitStep).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(container.querySelector('[data-part="error"]')?.textContent).toBe(
        REQUIRED_MESSAGE
      )
    );
  });

  it("shows the element's own validate message as the field error", async () => {
    const { container } = await renderForm();
    fireEvent.click(screen.getByText('rate 9'));
    await submit();

    expect(ClientMod._spies.submitStep).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(container.querySelector('[data-part="error"]')?.textContent).toBe(
        'At most 5'
      )
    );
  });

  it('stores the value and submits it as a custom field', async () => {
    await renderForm();
    fireEvent.click(screen.getByText('rate 3'));
    await waitFor(() =>
      expect(screen.getByTestId('rating-value').textContent).toBe('3')
    );
    expect(fieldValues.satisfaction).toBe(3);

    await submit();
    await waitFor(() =>
      expect(ClientMod._spies.submitStep).toHaveBeenCalledWith(
        [{ key: 'satisfaction', custom: 3 }],
        expect.objectContaining({ key: 'step-1' }),
        expect.anything()
      )
    );
  });

  it('runs element_event rules scoped to the instance and event, with feathery.elements', async () => {
    const rule = (id: string, event: string, code: string) => ({
      id,
      name: id,
      trigger_event: 'element_event',
      steps: [],
      elements: ['inst-rating'],
      metadata: { element_event: event },
      enabled: true,
      valid: true,
      server_side: false,
      code
    });
    ClientMod._spies.state.logicRules = [
      rule(
        'on-rated',
        'rated',
        `const el = feathery.elements.rating_1;
         globalThis.__elementEventTrigger = {
           trigger: feathery.trigger,
           max: el.properties.max,
           state: el.state
         };
         el.setProperty('max', 10);
         el.setProperty('note', 'not writable');
         el.runAction('open');`
      ),
      rule('on-other', 'cleared', 'globalThis.__otherEventRan = true;')
    ];
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await renderForm();

    await act(async () => {
      fireEvent.click(screen.getByText('emit rated'));
    });

    await waitFor(() =>
      expect(screen.getByTestId('rating-state').textContent).toBe('open max 10')
    );
    const seen = (globalThis as any).__elementEventTrigger;
    expect(seen.trigger).toEqual({
      id: 'inst-rating',
      key: 'rating_1',
      type: 'element',
      event: 'rated',
      payload: { stars: 4 },
      repeatIndex: 0
    });
    expect(seen.max).toBe(5);
    expect(seen.state).toEqual({ open: false });
    expect((globalThis as any).__otherEventRan).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('"note" of element "rating_1" is not writable')
    );

    // The rule's override reaches the element's own validation
    fireEvent.click(screen.getByText('rate 9'));
    await submit();
    await waitFor(() =>
      expect(ClientMod._spies.submitStep).toHaveBeenCalledWith(
        [{ key: 'satisfaction', custom: 9 }],
        expect.anything(),
        expect.anything()
      )
    );
    warn.mockRestore();
    delete (globalThis as any).__elementEventTrigger;
  });

  it('runs action rules scoped to the instance when the element clicks', async () => {
    let release: () => void = () => {};
    (globalThis as any).__elementClickGate = new Promise<void>(
      (resolve) => (release = resolve)
    );
    ClientMod._spies.state.logicRules = [
      {
        id: 'on-click',
        name: 'on-click',
        trigger_event: 'action',
        steps: [],
        elements: ['inst-rating'],
        metadata: {},
        server_side: false,
        code: `globalThis.__elementClickTrigger = feathery.trigger;
               await globalThis.__elementClickGate;`
      }
    ];
    await renderForm();

    await act(async () => {
      fireEvent.click(screen.getByText('run click'));
    });
    expect(await screen.findByText('click pending')).toBeInTheDocument();
    expect((globalThis as any).__elementClickTrigger).toMatchObject({
      id: 'inst-rating',
      key: 'rating_1',
      type: 'element'
    });

    await act(async () => release());
    expect(await screen.findByText('run click')).toBeInTheDocument();
    delete (globalThis as any).__elementClickTrigger;
    delete (globalThis as any).__elementClickGate;
  });
});
