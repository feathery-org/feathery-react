import FeatheryClient from '../featheryClient';
import Field from '../entities/Field';
import internalState from '../internalState';
import {
  markFieldsSetOutsideLogic,
  resetFieldValueSources
} from '../fieldValueSources';

jest.mock('../interactionState', () => ({
  ...jest.requireActual('../interactionState'),
  isInteractionDetected: () => true
}));

jest.mock('@feathery/client-utils', () => ({
  ...jest.requireActual('@feathery/client-utils'),
  setRequestHeaderProvider: jest.fn()
}));

jest.mock('../init', () => ({
  initInfo: () => ({ sdkKey: 'key', userId: 'user' }),
  initFormsPromise: Promise.resolve(),
  initState: { defaultErrors: {}, language: '', formSessions: {} },
  fieldValues: {},
  filePathMap: {},
  fileDeduplicationCount: {},
  fileRetryStatus: {},
  restoredFileKeys: new Set(),
  setFieldValues: () => {},
  normalizeKnownAsciiValues: (values: Record<string, any>) => values,
  findSelectionServars: () => new Map(),
  markStepCompleted: () => {},
  registerKnownFieldKeys: () => {},
  registerTextVariableFields: () => {}
}));

const FORM_UUID = 'logic-set-form';
const TERMS_STEP = { key: 'Terms', buttons: [], subgrids: [] };

describe('step submit reports fields only logic set', () => {
  let client: any;
  let stepBodies: Record<string, unknown>[];

  beforeEach(() => {
    resetFieldValueSources();
    client = new FeatheryClient('form');
    internalState[FORM_UUID] = { client } as any;
    jest.spyOn(client, 'submitCustom').mockResolvedValue(undefined);
    jest
      .spyOn(client.offlineRequestHandler, 'runOrSaveRequest')
      .mockImplementation(async (request: any) => request());
    stepBodies = [];
    jest
      .spyOn(client, '_fetch')
      .mockImplementation(async (_url: any, options: any) => {
        stepBodies.push(JSON.parse(options.body));
        return {};
      });
  });

  afterEach(() => {
    delete internalState[FORM_UUID];
    jest.restoreAllMocks();
  });

  it('lists step fields logic set that the filler never entered', async () => {
    new Field('agree', FORM_UUID).value = true;
    // The filler typed this one, then a rule reformatted it
    markFieldsSetOutsideLogic(['nickname']);
    new Field('nickname', FORM_UUID).value = 'Ace';
    new Field('elsewhere', FORM_UUID).value = 'not on this step';

    await client.submitStep(
      [
        { key: 'agree', checkbox: true },
        { key: 'nickname', text_field: 'Ace' },
        { key: 'typed', text_field: 'Yes' }
      ],
      TERMS_STEP,
      false
    );

    expect(stepBodies[0].logic_set_fields).toEqual(['agree']);
  });

  it('leaves the list out when logic set no step field', async () => {
    await client.submitStep(
      [{ key: 'typed', text_field: 'Yes' }],
      TERMS_STEP,
      false
    );

    expect(stepBodies[0]).not.toHaveProperty('logic_set_fields');
  });
});
