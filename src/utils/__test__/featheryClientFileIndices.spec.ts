/**
 * The multipart body for a repeatable file field must carry the repeat index of
 * every file it sends, so a file uploaded into row 3 is stored at row 3.
 */
import FeatheryClient from '../featheryClient';

// init.ts constructs a FeatheryClient at module load, so pulling in the real
// module from here would be circular. Stub it with the same mutable stores the
// client reads. babel-plugin-jest-hoist lifts this above the import, and the
// factory owns the stores because that hoist also clears any const.
jest.mock('../init', () => {
  const initState: Record<string, any> = {
    defaultErrors: {},
    language: '',
    formSessions: {}
  };
  return {
    initInfo: () => ({
      sdkKey: 'key',
      userId: 'user',
      formSchemas: {},
      release: initState.release
    }),
    initFormsPromise: Promise.resolve(),
    initState,
    fieldValues: {},
    filePathMap: {},
    fileDeduplicationCount: {},
    fileRetryStatus: {},
    restoredFileKeys: new Set(),
    setFieldValues: () => {},
    markStepCompleted: () => {},
    registerKnownFieldKeys: () => {},
    registerTextVariableFields: () => {}
  };
});

const { fieldValues, filePathMap, fileDeduplicationCount, initState } =
  jest.requireMock('../init');

const servar = { key: 'f', type: 'file_upload', repeated: true };

function newClient() {
  const client: any = new FeatheryClient('form', Promise.resolve());
  jest
    .spyOn(client.offlineRequestHandler, 'runOrSaveRequest')
    .mockImplementation((run: any) => run());
  jest
    .spyOn(client.offlineRequestHandler, 'resetRetryAttemptsByUrl')
    .mockResolvedValue(undefined);
  jest.spyOn(client, '_fetch').mockResolvedValue({} as any);
  return client;
}

const bodyOf = (client: any) => client._fetch.mock.calls[0][1].body as FormData;
const indicesOf = (body: FormData) => body.get('__feathery_file_indices');

beforeEach(() => {
  Object.keys(filePathMap).forEach((k) => delete (filePathMap as any)[k]);
  Object.keys(fieldValues).forEach((k) => delete (fieldValues as any)[k]);
  Object.keys(fileDeduplicationCount).forEach(
    (k) => delete fileDeduplicationCount[k]
  );
  delete initState.release;
  jest.restoreAllMocks();
});

describe('release on form runtime requests', () => {
  it('names the release on the CDN form load and a step submit', async () => {
    initState.release = 'Staging';
    const client = newClient();
    client._fetch.mockResolvedValue(undefined);
    await client.fetchCacheForm();
    await client._submitJSONData([{ key: 'k', checkbox: true }], 'step');

    const [loadUrl, submitUrl] = client._fetch.mock.calls.map((c: any) => c[0]);
    expect(loadUrl).toMatch(/panel\/v20\/\?.*release=Staging/);
    expect(submitUrl).toMatch(/panel\/step\/submit\/v3\/\?release=Staging$/);
    // A request naming no form names it alongside the release, and only then
    await client.pollUserData();
    expect(client._fetch.mock.calls[2][0]).toMatch(
      /fuser\/poll\/\?fuser_key=user&release=Staging&form_key=form$/
    );

    delete initState.release;
    await client._submitJSONData([{ key: 'k', checkbox: true }], 'step');
    await client.pollUserData();
    expect(client._fetch.mock.calls[3][0]).toMatch(/submit\/v3\/$/);
    expect(client._fetch.mock.calls[4][0]).toMatch(
      /fuser\/poll\/\?fuser_key=user$/
    );
  });
});

describe('repeatable file upload wire format', () => {
  it('keeps an offline queued upload retryable until the server acknowledges it', async () => {
    const client = newClient();
    const { fileRetryStatus } = jest.requireMock('../init');
    delete fileRetryStatus.f;
    client.offlineRequestHandler.runOrSaveRequest.mockImplementation(
      async (
        _run: any,
        _url: any,
        _options: any,
        _type: any,
        _step: any,
        _metadata: any,
        onQueued: any
      ) => {
        onQueued();
      }
    );

    await client._submitFileData(
      { ...servar, file_upload: [new Blob(['synthetic card'])] },
      'Insurance'
    );

    expect(client._fetch).not.toHaveBeenCalled();
    expect(fileRetryStatus.f).toBe(false);
    expect(fileDeduplicationCount.f).toBeUndefined();
  });

  it('sends a file and preserves its acknowledged status when resetting stored retries fails', async () => {
    const client = newClient();
    client.offlineRequestHandler.resetRetryAttemptsByUrl.mockRejectedValue(
      new Error('IndexedDB connection lost')
    );
    const upload = { ...servar, file_upload: [new Blob(['synthetic card'])] };

    await expect(client._submitFileData(upload, 'Insurance')).resolves.toEqual(
      {}
    );
    expect(client._fetch).toHaveBeenCalledTimes(1);
    expect(jest.requireMock('../init').fileRetryStatus.f).toBe(true);
    await client._submitFileData(upload, 'Insurance');
    expect(client._fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a hole at every empty repeat row', async () => {
    const file = new Blob(['x']);
    const client = newClient();
    const resolved = await client._getFileValue({
      ...servar,
      file_upload: [null, null, Promise.resolve(file)]
    });
    expect(resolved).toEqual([null, null, file]);
  });

  it('does not throw when every repeat row is empty', async () => {
    const client = newClient();
    await expect(
      client._getFileValue({ ...servar, file_upload: [null, null] })
    ).resolves.toEqual([null, null]);
  });

  it('sends the repeat index of an uploaded file', async () => {
    const file = new Blob(['x']);
    initState.release = 'staging';
    const client = newClient();
    await client._submitFileData(
      { ...servar, file_upload: [null, null, Promise.resolve(file)] },
      'step'
    );
    expect(client._fetch.mock.calls[0][0]).toMatch(
      /submit\/file\/user\/\?release=staging$/
    );
    const body = bodyOf(client);
    expect(body.get('__feathery_sdk_version')).toBe('0.0.0-test');
    expect(body.getAll('f')).toHaveLength(1);
    expect(indicesOf(body)).toBe(
      JSON.stringify({ f: { keep: [], new: [2], length: 3 } })
    );
  });

  it('indexes a kept S3 path separately from a new upload', async () => {
    (filePathMap as any).f = [null, 's3/kept.pdf'];
    const client = newClient();
    await client._submitFileData(
      { ...servar, file_upload: [Promise.resolve(new Blob(['x'])), 'ignored'] },
      'step'
    );
    expect(client._fetch.mock.calls[0][0]).toMatch(/submit\/file\/user\/$/);
    const body = bodyOf(client);
    expect(indicesOf(body)).toBe(
      JSON.stringify({ f: { keep: [1], new: [0], length: 2 } })
    );
  });

  it('sends no indices when clearing the whole field', async () => {
    fileDeduplicationCount.f = 1;
    const client = newClient();
    await client._submitFileData({ ...servar, file_upload: [] }, 'step');
    const body = bodyOf(client);
    expect(body.getAll('f')).toEqual(['']);
    expect(indicesOf(body)).toBeNull();
  });

  it('clears an emptied field only when the server holds its file', async () => {
    // A file restored from an earlier session has no upload this session.
    delete jest.requireMock('../init').fileRetryStatus.f;
    const client = newClient();
    // Never submitted: the server may hold a file this client never saw.
    await client._submitFileData({ ...servar, file_upload: [] }, 'step');
    // Picked and removed in this tab leaves a filePathMap entry too, which
    // doesn't make it restored.
    filePathMap.f = null;
    await client._submitFileData({ ...servar, file_upload: [] }, 'step');
    expect(client._fetch).not.toHaveBeenCalled();

    // Restored, then removed: any submit clears it.
    const { restoredFileKeys } = jest.requireMock('../init');
    restoredFileKeys.add('f');
    await client._submitFileData({ ...servar, file_upload: [] }, 'step');
    expect(bodyOf(client).getAll('f')).toEqual(['']);
    restoredFileKeys.clear();
  });

  it('sends no indices for a non-repeated multi-file field', async () => {
    // Its entries are a flat list, not repeat rows. Indexing it would move the
    // field off the legacy dense representation on almost every submission.
    const client = newClient();
    await client._submitFileData(
      {
        key: 'f',
        type: 'file_upload',
        repeated: false,
        file_upload: [
          Promise.resolve(new Blob(['a'])),
          Promise.resolve(new Blob(['b']))
        ]
      },
      'step'
    );
    const body = bodyOf(client);
    expect(body.getAll('f')).toHaveLength(2);
    expect(indicesOf(body)).toBeNull();
  });

  it('sends no indices for a single non-repeated upload', async () => {
    const client = newClient();
    await client._submitFileData(
      {
        key: 'f',
        type: 'file_upload',
        repeated: false,
        file_upload: [Promise.resolve(new Blob(['a']))]
      },
      'step'
    );
    expect(indicesOf(bodyOf(client))).toBeNull();
  });

  it('indexes a repeated audio recording the same way as a file upload', async () => {
    const client = newClient();
    await client._submitFileData(
      {
        key: 'f',
        type: 'audio_recording',
        repeated: true,
        audio_recording: [Promise.resolve(new Blob(['clip'])), null, null]
      },
      'step'
    );
    const body = bodyOf(client);
    expect(body.getAll('f')).toHaveLength(1);
    expect(indicesOf(body)).toBe(
      JSON.stringify({ f: { keep: [], new: [0], length: 3 } })
    );
  });

  it('indexes a repeated signature the same way as a file upload', async () => {
    const client = newClient();
    await client._submitFileData(
      {
        key: 'f',
        type: 'signature',
        repeated: true,
        signature: [null, Promise.resolve(new Blob(['sig']))]
      },
      'step'
    );
    const body = bodyOf(client);
    expect(body.getAll('f')).toHaveLength(1);
    expect(indicesOf(body)).toBe(
      JSON.stringify({ f: { keep: [], new: [1], length: 2 } })
    );
  });
});
