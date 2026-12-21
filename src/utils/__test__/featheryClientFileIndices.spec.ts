/**
 * The multipart body for a repeatable file field must carry the repeat index of
 * every file it sends, so a file uploaded into row 3 is stored at row 3.
 */
import FeatheryClient from '../featheryClient';
import { hasLiveFileWrite, resetFileWrites } from '../pendingFileWrites';

// init.ts constructs a FeatheryClient at module load, so pulling in the real
// module from here would be circular. Stub it with the same mutable stores the
// client reads. babel-plugin-jest-hoist lifts this above the import, and the
// factory owns the stores because that hoist also clears any const.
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
  markStepCompleted: () => {},
  registerKnownFieldKeys: () => {},
  registerTextVariableFields: () => {}
}));

const { fieldValues, filePathMap, fileDeduplicationCount } =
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

const waitFor = async (done: () => boolean) => {
  for (let i = 0; i < 50 && !done(); i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
};

const bodyOf = (client: any) => client._fetch.mock.calls[0][1].body as FormData;
const indicesOf = (body: FormData) => body.get('__feathery_file_indices');

beforeEach(() => {
  Object.keys(filePathMap).forEach((k) => delete (filePathMap as any)[k]);
  Object.keys(fieldValues).forEach((k) => delete (fieldValues as any)[k]);
  Object.keys(fileDeduplicationCount).forEach(
    (k) => delete fileDeduplicationCount[k]
  );
  jest.restoreAllMocks();
  resetFileWrites();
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
    // Pending only while the store still holds its row
    const queued = jest
      .spyOn(client.offlineRequestHandler, 'hasQueuedFileWrite')
      .mockResolvedValue(true);
    await expect(client.hasPendingFileUpload('f')).resolves.toBe(true);
    expect(queued).toHaveBeenCalledWith('f');
    queued.mockResolvedValue(false);
    await expect(client.hasPendingFileUpload('f')).resolves.toBe(false);
  });

  it('counts concurrent live writes of a field until the last one settles', async () => {
    const client = newClient();
    jest
      .spyOn(client.offlineRequestHandler, 'hasQueuedFileWrite')
      .mockResolvedValue(false);
    const answers: ((value: any) => void)[] = [];
    client._fetch.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve))
    );
    const first = client._submitFileData(
      { ...servar, file_upload: [new Blob(['one'])] },
      'Insurance'
    );
    const second = client._submitFileData(
      { ...servar, file_upload: [new Blob(['one']), new Blob(['two'])] },
      'Insurance'
    );
    await waitFor(() => answers.length === 2);
    await expect(client.hasPendingFileUpload('f')).resolves.toBe(true);
    answers[0]({});
    await first;
    await expect(client.hasPendingFileUpload('f')).resolves.toBe(true);
    answers[1]({});
    await second;
    await expect(client.hasPendingFileUpload('f')).resolves.toBe(false);
  });

  describe('a step submit', () => {
    const step = { key: 'Insurance', buttons: [], subgrids: [] };
    const upload = { ...servar, file_upload: [new Blob(['one'])] };

    function stubSubmit(client: any) {
      let resetDone: () => void = () => {};
      jest
        .spyOn(client.offlineRequestHandler, 'resetAnswerWriteRetries')
        .mockReturnValue(
          new Promise<void>((resolve) => {
            resetDone = resolve;
          })
        );
      jest.spyOn(client, '_submitJSONData').mockResolvedValue(undefined);
      jest.spyOn(client, 'submitCustom').mockResolvedValue(undefined);
      return () => resetDone();
    }

    it('counts its file write from the call, before its first await', async () => {
      const client = newClient();
      const resetDone = stubSubmit(client);
      const answers: ((value: any) => void)[] = [];
      client._fetch.mockImplementation(
        () => new Promise((resolve) => answers.push(resolve))
      );

      const submission = client.submitStep([upload], step, false);
      expect(hasLiveFileWrite('f')).toBe(true);
      resetDone();
      await waitFor(() => answers.length === 1);
      expect(hasLiveFileWrite('f')).toBe(true);
      answers[0]({});
      await submission;
      expect(hasLiveFileWrite('f')).toBe(false);
    });

    it('stops counting when the file write fails to start', async () => {
      const client = newClient();
      const resetDone = stubSubmit(client);
      jest.spyOn(client, '_submitFileData').mockImplementation(() => {
        throw new Error('boom');
      });

      const submission = client.submitStep([upload], step, false);
      expect(hasLiveFileWrite('f')).toBe(true);
      resetDone();
      await expect(submission).rejects.toThrow('boom');
      expect(hasLiveFileWrite('f')).toBe(false);
    });
  });

  it('treats an unreadable queue as pending', async () => {
    const client = newClient();
    jest
      .spyOn(client.offlineRequestHandler, 'hasQueuedFileWrite')
      .mockRejectedValue(new Error('Saved answers could not be read'));
    await expect(client.hasPendingFileUpload('f')).resolves.toBe(true);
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
    jest
      .spyOn(client.offlineRequestHandler, 'hasQueuedFileWrite')
      .mockResolvedValue(false);
    await expect(client.hasPendingFileUpload('f')).resolves.toBe(false);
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
    const client = newClient();
    await client._submitFileData(
      { ...servar, file_upload: [null, null, Promise.resolve(file)] },
      'step'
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
