import FeatheryClient, { API_URL, CDN_URL } from '../index';
import { initInfo, initState } from '../../init';
import { apiFetch } from '@feathery/client-utils';

jest.mock('@feathery/client-utils', () => ({
  ...jest.requireActual('@feathery/client-utils'),
  apiFetch: jest.fn()
}));

jest.mock('../../init', () => ({
  initInfo: jest.fn(),
  initFormsPromise: Promise.resolve(),
  initState: {
    formSchemas: {},
    formSessions: {},
    fieldValuesInitialized: false,
    linkToken: '',
    linkSecret: '',
    auth_secret: '',
    formAuthSecrets: {},
    remountCallbacks: {}
  },
  fieldValues: {},
  filePathMap: {},
  registerKnownFieldKeys: jest.fn(),
  registerTextVariableFields: jest.fn(),
  normalizeKnownAsciiValues: jest.fn((values) => values),
  findSelectionServars: jest.fn(() => new Map()),
  setFieldValues: jest.fn(),
  markStepCompleted: jest.fn(),
  fileDeduplicationCount: {},
  fileRetryStatus: {}
}));

const mockedApiFetch = apiFetch as jest.Mock;
const mockedInitInfo = initInfo as jest.Mock;

describe('FeatheryClient auth_secret handling', () => {
  beforeEach(() => {
    mockedApiFetch.mockReset();
    mockedApiFetch.mockResolvedValue({
      json: async () => ({ steps: [] })
    });
    mockedInitInfo.mockReturnValue({
      sdkKey: 'sdk-key',
      formSchemas: {},
      language: '',
      theme: ''
    });
    initState.auth_secret = '';
    initState.formAuthSecrets = {};
  });

  it('uses CDN_URL without an auth_secret and switches to API_URL with X-Feathery-Embed-Auth-Secret when set', async () => {
    const publicClient = new FeatheryClient('form-a');
    await publicClient.fetchCacheForm();
    expect(mockedApiFetch).toHaveBeenCalledTimes(1);
    expect(mockedApiFetch.mock.calls[0][1]).toContain(`${CDN_URL}panel/v20/`);
    expect(
      mockedApiFetch.mock.calls[0][2]?.headers?.[
        'X-Feathery-Embed-Auth-Secret'
      ]
    ).toBeUndefined();

    mockedApiFetch.mockClear();
    initState.formAuthSecrets = { 'form-a': 'fthr_emb_form_a' };
    await publicClient.fetchCacheForm();

    expect(mockedApiFetch).toHaveBeenCalledTimes(1);
    expect(mockedApiFetch.mock.calls[0][1]).toContain(`${API_URL}panel/v20/`);
    expect(mockedApiFetch.mock.calls[0][2]?.headers).toMatchObject({
      'X-Feathery-Embed-Auth-Secret': 'fthr_emb_form_a'
    });
  });

  it('sends distinct per-form secrets for multiple forms on the same page', async () => {
    initState.formAuthSecrets = {
      'form-a': 'fthr_emb_a',
      'form-b': 'fthr_emb_b'
    };
    const clientA = new FeatheryClient('form-a');
    const clientB = new FeatheryClient('form-b');

    await clientA.fetchCacheForm();
    await clientB.fetchCacheForm();

    expect(mockedApiFetch.mock.calls[0][2]?.headers).toMatchObject({
      'X-Feathery-Embed-Auth-Secret': 'fthr_emb_a'
    });
    expect(mockedApiFetch.mock.calls[1][2]?.headers).toMatchObject({
      'X-Feathery-Embed-Auth-Secret': 'fthr_emb_b'
    });
  });

  it('keeps a public form on CDN_URL without sending another form’s secret', async () => {
    initState.formAuthSecrets = { 'form-a': 'fthr_emb_a' };
    const publicClient = new FeatheryClient('form-b');

    await publicClient.fetchCacheForm();

    expect(mockedApiFetch).toHaveBeenCalledTimes(1);
    expect(mockedApiFetch.mock.calls[0][1]).toContain(`${CDN_URL}panel/v20/`);
    expect(
      mockedApiFetch.mock.calls[0][2]?.headers?.[
        'X-Feathery-Embed-Auth-Secret'
      ]
    ).toBeUndefined();
  });
});
