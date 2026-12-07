import {
  clearFormSecret,
  defaultClient,
  getFieldValues,
  fieldValues,
  init,
  initInfo,
  initState,
  registerTextVariableFields,
  restoredFileKeys,
  setFieldValues,
  setFieldValuesByLogic,
  setFormSecret,
  updateUserId
} from '../init';
import { resolveSecret } from '../accessLinkRequest';
import { getFieldsSetOnlyByLogic } from '../fieldValueSources';
import { processFileValues, updateSessionValues } from '../formHelperFunctions';
import { clearOptionLabels, getOptionLabel } from '../optionLabels';
import {
  FEATHERY_INTERACTION_EVENT,
  isInteractionDetected,
  setInteractionDetected
} from '../interactionState';
import FeatheryClient from '../featheryClient';
import * as featheryClientModule from '../featheryClient';
import { featheryWindow } from '../browser';
import {
  getUploadsSnapshot,
  setUploadIndicatorEnabled,
  startUpload
} from '../fileUploadProgress';

describe('init', () => {
  describe('init', () => {
    it('initializes with API and user keys', () => {
      // Arrange
      const sdkKey = 'sdkKey';
      const userId = 'userId';
      const expected = { sdkKey, userId };

      // Act
      init(sdkKey, { userId: userId });
      const actual = initInfo();

      // Assert
      expect(actual).toMatchObject(expected);
    });

    it('keeps the first session unless the host restarts', async () => {
      // The suite's earlier init holds otherwise
      await init('first-key', { userId: 'first-user', _restart: true });
      initState.formSessions.form = { form_completed: false };
      setFieldValues({ answer: 'kept' }, false, true);
      const remount = jest.fn();
      initState.remountCallbacks.mounted = remount;

      await init('second-key', { userId: 'ignored' });
      expect(initInfo()).toMatchObject({
        sdkKey: 'first-key',
        userId: 'first-user'
      });
      expect(remount).not.toHaveBeenCalled();

      await init('second-key', {
        userId: 'second-user',
        collaboratorId: 'collab',
        _restart: true
      });
      expect(initInfo()).toMatchObject({
        sdkKey: 'second-key',
        userId: 'second-user',
        collaboratorId: 'collab',
        formSessions: {},
        authenticationError: undefined
      });
      expect(getFieldValues()).toEqual({});
      expect(remount).toHaveBeenCalledTimes(1);

      await init('third-key', { _restart: true });
      expect(initInfo().collaboratorId).toBe('');
      expect(initInfo().userId).not.toBe('second-user');
      delete initState.remountCallbacks.mounted;
    });

    it('drops buffered custom submits, interaction state, and upload progress on restart', async () => {
      jest.useFakeTimers();
      try {
        await init('first-key', { userId: 'first-user', _restart: true });
        setInteractionDetected();
        setUploadIndicatorEnabled('form-a', true);
        startUpload('form-a', 'doc', ['a.pdf']);
        expect(isInteractionDetected()).toBe(true);
        expect(getUploadsSnapshot()).toHaveLength(1);

        const fetchSpy = jest
          .spyOn(defaultClient, '_fetch')
          .mockResolvedValue({});
        setFieldValues({ secret: 'from-first-org' }, false, false);
        expect(defaultClient.pendingCustomFieldUpdates).toEqual({
          secret: 'from-first-org'
        });

        await init('second-key', { userId: 'second-user', _restart: true });
        jest.advanceTimersByTime(2000);

        expect(defaultClient.pendingCustomFieldUpdates).toEqual({});
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(isInteractionDetected()).toBe(false);
        expect(getUploadsSnapshot()).toEqual([]);
        fetchSpy.mockRestore();
      } finally {
        jest.useRealTimers();
      }
    });

    it("drops the previous session's embed secrets on restart", async () => {
      await init('first-key', { userId: 'first-user', _restart: true });
      setFormSecret('form-a', 'first-secret', Symbol('first-mount'));
      expect(resolveSecret()).toBe('first-secret');

      await init('second-key', { userId: 'second-user', _restart: true });
      expect(initState.formSecrets).toEqual({});
      expect(resolveSecret()).toBe('');

      const secondMount = Symbol('second-mount');
      setFormSecret('form-a', 'second-secret', secondMount);
      clearFormSecret('form-a', 'second-secret', secondMount);
      expect(resolveSecret('form-a')).toBe('');
    });

    it("drops the previous session's global secret unless the restart names one", async () => {
      await init('first-key', { secret: 'first-global', _restart: true });
      expect(resolveSecret()).toBe('first-global');

      await init('second-key', { _restart: true });
      expect(resolveSecret()).toBe('');

      await init('third-key', { secret: 'third-global', _restart: true });
      expect(resolveSecret()).toBe('third-global');
    });
  });

  describe('restart retires the previous session', () => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const originalFetch = global.fetch;
    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('sends nothing from a form client left over from before the restart', async () => {
      await init('first-key', { userId: 'first-user', _restart: true });
      const leftover = new FeatheryClient('form-a');
      const fetchMock = jest.fn().mockResolvedValue({ status: 200, ok: true });
      global.fetch = fetchMock as any;
      leftover.submitCustom({ secret: 'first-user-answer' });
      leftover.registerEvent({ step_key: 'step', event: 'load' });

      await init('second-key', { userId: 'second-user', _restart: true });
      expect(leftover.isRetired()).toBe(true);
      setInteractionDetected();
      featheryWindow().dispatchEvent(
        new CustomEvent(FEATHERY_INTERACTION_EVENT)
      );
      await flush();

      expect(fetchMock).not.toHaveBeenCalled();
      expect(leftover.pendingCustomFieldUpdates).toEqual({});
    });

    it('never delivers a response that was in flight when the host restarted', async () => {
      await init('first-key', { userId: 'first-user', _restart: true });
      const client = new FeatheryClient('form-a');
      let respond: (response: any) => void = () => {};
      global.fetch = jest.fn(
        () => new Promise((resolve) => (respond = resolve))
      ) as any;
      const delivered = jest.fn();
      client
        ._fetch('https://api.feathery.io/api/panel/session/v3/')
        .then(delivered, delivered);
      await flush();

      await init('second-key', { userId: 'second-user', _restart: true });
      respond({ status: 200, ok: true });
      await flush();

      expect(delivered).not.toHaveBeenCalled();
      expect(initInfo().userId).toBe('second-user');
    });

    it('keeps the default client working after a restart', async () => {
      await init('first-key', { userId: 'first-user', _restart: true });
      await init('second-key', { userId: 'second-user', _restart: true });
      const response = { status: 200, ok: true };
      global.fetch = jest.fn().mockResolvedValue(response) as any;

      expect(defaultClient.isRetired()).toBe(false);
      await expect(
        defaultClient._fetch('https://api.feathery.io/api/x/', {}, false)
      ).resolves.toBe(response);
    });

    it('returns to the SDK API host when a restart names no region', async () => {
      await init('org-key', {
        userId: 'first-user',
        _enterpriseRegion: 'eu',
        _restart: true
      });
      expect(featheryClientModule.API_URL).toBe(
        'https://api-eu.feathery.io/api/'
      );

      await init('sales-key', { userId: 'second-user', _restart: true });
      expect(initState.region).toBe('');
      expect(featheryClientModule.API_URL).toBe('https://api.feathery.io/api/');
    });

    it('talks to the backend a session names and returns to its own on the next restart', async () => {
      await init('org-key', {
        userId: 'first-user',
        _environment: 'staging2',
        _restart: true
      });
      expect(featheryClientModule.API_URL).toBe(
        'https://staging-api-2.feathery.io/api/'
      );

      await init('sales-key', { userId: 'second-user', _restart: true });
      expect(featheryClientModule.API_URL).toBe('https://api.feathery.io/api/');
    });

    it('does not send custom fields the default client was resolving when the host restarted', async () => {
      await init('first-key', { userId: 'first-user', _restart: true });
      setInteractionDetected();
      const fetchMock = jest
        .fn()
        .mockResolvedValue({ status: 200, ok: true, json: async () => ({}) });
      global.fetch = fetchMock as any;
      let resolveAnswer: (value: string) => void = () => {};
      defaultClient.submitCustom(
        { secret: new Promise<string>((resolve) => (resolveAnswer = resolve)) },
        { shouldFlush: true }
      );
      await flush();

      await init('second-key', { userId: 'second-user', _restart: true });
      resolveAnswer('first-user-answer');
      await flush();
      await flush();

      expect(fetchMock).not.toHaveBeenCalledWith(
        expect.stringContaining('panel/custom/submit/v3/'),
        expect.anything()
      );
    });

    it('saves custom fields in the new session while a step submit from before it never answers', async () => {
      await init('first-key', { userId: 'first-user', _restart: true });
      global.fetch = jest.fn(() => new Promise(() => {})) as any;
      new FeatheryClient('form-a').submitStep(
        [{ key: 'name', text_field: 'Ana' }],
        { buttons: [], subgrids: [] },
        true
      );
      await flush();

      await init('second-key', { userId: 'second-user', _restart: true });
      const fetchMock = jest
        .fn()
        .mockResolvedValue({ status: 200, ok: true, json: async () => ({}) });
      global.fetch = fetchMock as any;
      setInteractionDetected();
      const saved = new FeatheryClient('form-b').submitCustom(
        { note: 'second-user-answer' },
        { shouldFlush: true }
      );
      await Promise.race([
        saved,
        new Promise((resolve) => setTimeout(resolve, 1000))
      ]);

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('panel/custom/submit/v3/'),
        expect.anything()
      );
    });
  });

  describe('registerTextVariableFields', () => {
    const numberField = (key: string, metadata: any) => ({
      servar: { key, type: 'integer_field', format: 'currency', metadata }
    });
    const optionField = (key: string, metadata: any, properties?: any) => ({
      servar: { key, type: 'dropdown', metadata },
      properties
    });
    const schema = (fields: any[]) => ({
      steps: { s1: { servar_fields: fields } }
    });

    beforeEach(() => {
      initState.textVariableFormats = {};
      clearOptionLabels();
    });

    describe('number formats', () => {
      it('registers a field that opted in', () => {
        registerTextVariableFields(
          schema([numberField('amount', { show_format_in_text: true })])
        );
        expect(initState.textVariableFormats.amount).toMatchObject({
          format: 'currency'
        });
      });

      it('skips a field that did not, which is every pre-existing field', () => {
        registerTextVariableFields(schema([numberField('amount', {})]));
        expect(initState.textVariableFormats).toEqual({});
      });

      it('skips non-number fields even with the flag set', () => {
        registerTextVariableFields(
          schema([
            {
              servar: {
                key: 'name',
                type: 'text_field',
                metadata: { show_format_in_text: true }
              }
            }
          ])
        );
        expect(initState.textVariableFormats).toEqual({});
      });

      it('releases a key when a later load has the option turned off', () => {
        registerTextVariableFields(
          schema([numberField('amount', { show_format_in_text: true })])
        );
        registerTextVariableFields(schema([numberField('amount', {})]));
        expect(initState.textVariableFormats).toEqual({});
      });

      it('walks every step', () => {
        registerTextVariableFields({
          steps: {
            s1: {
              servar_fields: [numberField('a', { show_format_in_text: true })]
            },
            s2: {
              servar_fields: [numberField('b', { show_format_in_text: true })]
            }
          }
        });
        expect(Object.keys(initState.textVariableFormats).sort()).toEqual([
          'a',
          'b'
        ]);
      });

      it('accepts steps as an array, which is the form-off shape', () => {
        registerTextVariableFields({
          steps: [
            { servar_fields: [numberField('a', { show_format_in_text: true })] }
          ]
        });
        expect(Object.keys(initState.textVariableFormats)).toEqual(['a']);
      });
    });

    describe('option labels', () => {
      it('registers the labels an option field renders its values as', () => {
        registerTextVariableFields(
          schema([
            optionField('plan', {
              options: ['pro'],
              option_labels: ['Professional']
            })
          ])
        );
        expect(getOptionLabel('plan', 'pro')).toBe('Professional');
      });

      it('registers an option field the number branch returns early on', () => {
        registerTextVariableFields(
          schema([
            optionField('plan', {
              options: ['pro'],
              option_labels: ['Professional']
            }),
            numberField('amount', { show_format_in_text: true })
          ])
        );
        expect(getOptionLabel('plan', 'pro')).toBe('Professional');
        expect(initState.textVariableFormats.amount).toMatchObject({
          format: 'currency'
        });
      });

      it('releases a key when a later load has the labels cleared', () => {
        registerTextVariableFields(
          schema([
            optionField('plan', {
              options: ['pro'],
              option_labels: ['Professional']
            })
          ])
        );
        registerTextVariableFields(
          schema([optionField('plan', { options: ['pro'], option_labels: [] })])
        );
        expect(getOptionLabel('plan', 'pro')).toBeUndefined();
      });

      it('walks every step', () => {
        registerTextVariableFields({
          steps: {
            s1: {
              servar_fields: [
                optionField('a', { options: ['1'], option_labels: ['One'] })
              ]
            },
            s2: {
              servar_fields: [
                optionField('b', { options: ['2'], option_labels: ['Two'] })
              ]
            }
          }
        });
        expect(getOptionLabel('a', '1')).toBe('One');
        expect(getOptionLabel('b', '2')).toBe('Two');
      });

      it('leaves a field whose type carries no options unregistered', () => {
        registerTextVariableFields(
          schema([
            { servar: { key: 'name', type: 'text_field', metadata: {} } }
          ])
        );
        expect(getOptionLabel('name', 'anything')).toBeUndefined();
      });

      // The country name comes from the country list rather than the servar,
      // and the element properties that override it live beside the servar on
      // the field, so this is the one path that needs both halves passed on.
      it('registers a country field off its element translations', () => {
        registerTextVariableFields(
          schema([
            {
              servar: {
                key: 'country',
                type: 'gmap_country',
                metadata: { store_abbreviation: true }
              },
              properties: { translate: { US: 'Estados Unidos' } }
            }
          ])
        );
        expect(getOptionLabel('country', 'US')).toBe('Estados Unidos');
        expect(getOptionLabel('country', 'CA')).toBe('Canada');
      });

      it('labels each selection of a multiselect value rather than the array as a whole', () => {
        registerTextVariableFields(
          schema([
            {
              servar: {
                key: 'colors',
                type: 'multiselect',
                metadata: {
                  options: ['r', 'g', 'b'],
                  option_labels: ['Red', 'Green', 'Blue']
                }
              }
            }
          ])
        );
        expect(getOptionLabel('colors', ['r', 'b'])).toBe('Red,Blue');
      });

      it('falls back to the raw value for selections without a label', () => {
        registerTextVariableFields(
          schema([
            {
              servar: {
                key: 'colors',
                type: 'multiselect',
                metadata: {
                  options: ['r', 'g'],
                  option_labels: ['Red', 'Green']
                }
              }
            }
          ])
        );
        expect(getOptionLabel('colors', ['r', 'purple'])).toBe('Red,purple');
      });
    });

    it.each([
      ['no schema', undefined],
      ['no steps', {}],
      ['a step with no fields', { steps: { s1: {} } }],
      ['a field with no servar', { steps: { s1: { servar_fields: [{}] } } }],
      [
        'a field with no properties',
        {
          steps: {
            s1: {
              servar_fields: [
                { servar: { key: 'country', type: 'gmap_country' } }
              ]
            }
          }
        }
      ]
    ])('tolerates %s', (_label, input) => {
      expect(() => registerTextVariableFields(input)).not.toThrow();
      expect(initState.textVariableFormats).toEqual({});
    });
  });
});

describe('restoredFileKeys', () => {
  it('holds restored file fields until the submission changes', async () => {
    init('sdkKey', { userId: 'old-submission' });
    global.fetch = jest.fn().mockResolvedValue({
      blob: () => Promise.resolve(new Blob(['x']))
    }) as any;
    processFileValues({ f: { url: 'https://x/a.pdf', path: 'a.pdf' } });
    expect(restoredFileKeys.has('f')).toBe(true);

    await updateUserId('new-submission');
    expect(restoredFileKeys.has('f')).toBe(false);
  });
});

describe('setFieldValues', () => {
  const formSchema = (servars: Record<string, any>[]) => ({
    steps: { main: { servar_fields: servars.map((servar) => ({ servar })) } }
  });

  beforeEach(() => {
    initState.formSchemas = {
      intake: formSchema([
        { key: 'trustee', type: 'button_group', repeated: false },
        { key: 'owners', type: 'button_group', repeated: true },
        { key: 'name', type: 'text_field', repeated: false },
        { key: 'shared', type: 'dropdown_multi', repeated: false }
      ]),
      review: formSchema([
        { key: 'shared', type: 'text_field', repeated: false }
      ])
    };
  });

  afterEach(() => {
    initState.formSchemas = {};
    ['trustee', 'owners', 'name', 'shared', 'unknown'].forEach(
      (key) => delete fieldValues[key]
    );
  });

  it('stores selection fields as selection lists', () => {
    setFieldValues({ trustee: 'No', owners: ['Yes', ''] }, false, true);

    expect(fieldValues.trustee).toEqual(['No']);
    expect(fieldValues.owners).toEqual([['Yes'], []]);
  });

  it('leaves other and unknown fields as given', () => {
    setFieldValues({ name: 'Jane', unknown: 'No' }, false, true);

    expect(fieldValues.name).toBe('Jane');
    expect(fieldValues.unknown).toBe('No');
  });

  it('leaves a key alone when loaded forms disagree on its type', () => {
    setFieldValues({ shared: 'CA' }, false, true);

    expect(fieldValues.shared).toBe('CA');
  });

  it('reshapes bare selections loaded from a session', () => {
    updateSessionValues({
      servars: ['trustee', 'owners', 'name'],
      file_values: {},
      field_values: { trustee: 'No', owners: [['Yes'], null], name: 'Jane' }
    });

    expect(fieldValues.trustee).toEqual(['No']);
    expect(fieldValues.owners).toEqual([['Yes'], []]);
    expect(fieldValues.name).toBe('Jane');
  });
});

describe('setFieldValuesByLogic', () => {
  it('counts host-set values as set by logic until the submission changes', async () => {
    init('sdkKey', { userId: 'old-submission' });
    setFieldValuesByLogic({ agree: true }, false, true);
    expect(getFieldsSetOnlyByLogic(['agree', 'other'])).toEqual(['agree']);

    await updateUserId('new-submission');
    expect(getFieldsSetOnlyByLogic(['agree'])).toEqual([]);
  });
});
