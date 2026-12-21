import FeatheryClient, { API_URL } from '../featheryClient';

jest.mock('../init', () => ({
  initInfo: jest.fn(() => ({ sdkKey: 'sdkKey', userId: 'user-1' })),
  initFormsPromise: Promise.resolve(),
  initState: { formSessions: {} },
  fieldValues: {},
  filePathMap: {},
  fileDeduplicationCount: {},
  fileRetryStatus: {}
}));

const SCREENING = {
  screening_id: 'screening-1',
  result: 'clear',
  threshold: 90,
  screened_at: '2026-12-18T00:00:00Z',
  list_versions: [],
  matches: [],
  match_count: 0,
  matches_hidden: false
};

const respond = (status: number, body: any) =>
  ({ status, json: async () => body } as Response);

describe('FeatheryClient.screenSanctions', () => {
  let client: FeatheryClient;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    client = new FeatheryClient('formKey');
    fetchSpy = jest.spyOn(client, '_fetch');
  });

  it('sends the name with the form and user, and returns the screening', async () => {
    fetchSpy.mockResolvedValue(respond(201, SCREENING));

    const screening = await client.screenSanctions({
      name: 'Jane Smith',
      entityType: 'individual',
      threshold: 95
    });

    expect(screening).toEqual(SCREENING);
    const [url, options, parseResponse] = fetchSpy.mock.calls[0];
    expect(url).toBe(`${API_URL}sanctions/screen/`);
    expect(options.method).toBe('POST');
    expect(parseResponse).toBe(false);
    expect(JSON.parse(options.body)).toEqual({
      form_key: 'formKey',
      fuser_key: 'user-1',
      name: 'Jane Smith',
      entity_type: 'individual',
      threshold: 95
    });

    await client.screenSanctions({ name: 'Acme' });
    expect(JSON.parse(fetchSpy.mock.calls[1][1].body)).toEqual({
      form_key: 'formKey',
      fuser_key: 'user-1',
      name: 'Acme'
    });
  });

  it('rejects with the reason whenever the screening did not run', async () => {
    const cases: [Response | undefined, string][] = [
      [
        respond(400, [{ message: 'Sanctions screening is not enabled' }]),
        'Sanctions screening is not enabled'
      ],
      [
        respond(400, { threshold: ['Ensure this value is at least 80.'] }),
        'threshold: Ensure this value is at least 80.'
      ],
      [respond(429, { detail: 'Throttled' }), 'too many screenings'],
      [undefined, 'the request could not be sent']
    ];
    for (const [response, message] of cases) {
      fetchSpy.mockResolvedValueOnce(response);
      await expect(
        client.screenSanctions({ name: 'Jane Smith' })
      ).rejects.toThrow(message);
    }
  });
});
