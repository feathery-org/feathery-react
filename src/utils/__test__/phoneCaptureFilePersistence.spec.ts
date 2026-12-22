/**
 * Files added on the desktop and files sent from a phone share one field. The
 * phone's are already stored, so the step submit has to keep them by path and
 * upload only the desktop's local files, with nothing dropped or sent twice,
 * in the order the server will hold them in.
 */
import FeatheryClient from '../featheryClient';
import {
  addStoredFiles,
  clearFilePathMapEntry,
  processFileValues,
  resetPhoneStoredKeys,
  updateMultiFilePaths
} from '../formHelperFunctions';
import { toList } from '../array';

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

const {
  fieldValues,
  filePathMap,
  fileDeduplicationCount,
  fileRetryStatus,
  restoredFileKeys
} = jest.requireMock('../init');

const KEY = 'photos';
const multi = {
  key: KEY,
  type: 'file_upload',
  repeated: false,
  metadata: { multiple: true, phone_capture: true }
};
const single = { ...multi, metadata: { phone_capture: true } };

const localFile = (name: string) =>
  Promise.resolve(new File([name], `${name}.jpg`));
const phoneFile = (name: string) => ({
  url: `https://s3/${name}.jpg`,
  path: `servar/1/${name}.jpg`
});

const value = () => toList(fieldValues[KEY]);

// What Element does when the field reports a pick or a removal
function fieldChange(next: any[], servar: any = multi) {
  if (servar.metadata.multiple) updateMultiFilePaths(KEY, value(), next);
  else clearFilePathMapEntry(KEY, null);
  fieldValues[KEY] = next;
}

// What Element does when the phone panel hands over new files
function phoneSends(files: { url: string; path: string }[], servar = multi) {
  fieldValues[KEY] = addStoredFiles(
    KEY,
    value(),
    files,
    !!servar.metadata.multiple
  );
}

function newClient() {
  const client: any = new FeatheryClient('form', Promise.resolve());
  jest
    .spyOn(client.offlineRequestHandler, 'runOrSaveRequest')
    .mockImplementation((run: any) => run());
  jest
    .spyOn(client.offlineRequestHandler, 'resetRetryAttemptsByUrl')
    .mockResolvedValue(undefined);
  jest
    .spyOn(client.offlineRequestHandler, 'hasRejectedFileWrite')
    .mockResolvedValue(false);
  jest.spyOn(client, '_fetch').mockResolvedValue({} as any);
  return client;
}

/** Submit the field, returning what went on the wire, or null if skipped. */
async function submit(client: any, servar: any = multi) {
  const calls = client._fetch.mock.calls.length;
  await client._submitFileData(
    { ...servar, file_upload: fieldValues[KEY] },
    'Step 1'
  );
  if (client._fetch.mock.calls.length === calls) return null;
  const body = client._fetch.mock.calls[calls][1].body as FormData;
  const sent = body.getAll(KEY);
  return {
    keep: sent.filter((v) => typeof v === 'string'),
    uploads: sent
      .filter((v): v is File => typeof v !== 'string')
      .map((file) => file.name),
    indices: body.get('__feathery_file_indices')
  };
}

beforeEach(() => {
  [fieldValues, filePathMap, fileDeduplicationCount, fileRetryStatus].forEach(
    (store) => Object.keys(store).forEach((k) => delete store[k])
  );
  restoredFileKeys.clear();
  resetPhoneStoredKeys();
  jest.restoreAllMocks();
  global.fetch = jest.fn(async () => ({
    blob: async () => new Blob(['x'])
  })) as any;
});

it('keeps the phone files by path and uploads the unsaved local ones', async () => {
  const [l1, l2] = [localFile('l1'), localFile('l2')];
  fieldChange([l1, l2]);
  phoneSends([phoneFile('p1'), phoneFile('p2')]);

  expect(value()).toHaveLength(4);
  // Unsaved files move behind the stored ones, as the server will order them
  expect(value().slice(2)).toEqual([l1, l2]);
  expect(filePathMap[KEY]).toEqual([
    'servar/1/p1.jpg',
    'servar/1/p2.jpg',
    null,
    null
  ]);

  expect(await submit(newClient())).toEqual({
    keep: ['servar/1/p1.jpg', 'servar/1/p2.jpg'],
    uploads: ['l1.jpg', 'l2.jpg'],
    // A plain multi-file field stays on the dense representation
    indices: null
  });
});

it('keeps restored files and phone files together', async () => {
  processFileValues({ [KEY]: [phoneFile('d1'), phoneFile('d2')] });
  phoneSends([phoneFile('p1'), phoneFile('p2')]);

  expect(await submit(newClient())).toEqual({
    keep: ['d1', 'd2', 'p1', 'p2'].map((n) => `servar/1/${n}.jpg`),
    uploads: [],
    indices: null
  });
});

it('a local file added before the phone keeps the restored ones stored', async () => {
  processFileValues({ [KEY]: [phoneFile('d1')] });
  const l1 = localFile('l1');
  fieldChange([...value(), l1]);
  phoneSends([phoneFile('p1')]);

  expect(value()[2]).toBe(l1);
  expect(await submit(newClient())).toEqual({
    keep: ['servar/1/d1.jpg', 'servar/1/p1.jpg'],
    uploads: ['l1.jpg'],
    indices: null
  });
});

it('a local file added after the phone files uploads on its own', async () => {
  fieldChange([localFile('l1')]);
  phoneSends([phoneFile('p1'), phoneFile('p2')]);
  fieldChange([...value(), localFile('l2')]);

  expect(await submit(newClient())).toEqual({
    keep: ['servar/1/p1.jpg', 'servar/1/p2.jpg'],
    uploads: ['l1.jpg', 'l2.jpg'],
    indices: null
  });
});

it('removing a phone file and a local file, then adding one', async () => {
  fieldChange([localFile('l1'), localFile('l2')]);
  phoneSends([phoneFile('p1'), phoneFile('p2')]);
  const [, p2, l1, l2] = value();
  fieldChange([p2, l1, l2]);
  fieldChange([p2, l2]);
  fieldChange([p2, l2, localFile('l3')]);

  expect(await submit(newClient())).toEqual({
    keep: ['servar/1/p2.jpg'],
    uploads: ['l2.jpg', 'l3.jpg'],
    indices: null
  });
});

it('a second panel adds behind the first panel files', async () => {
  phoneSends([phoneFile('p1')]);
  fieldChange([...value(), localFile('l1')]);
  phoneSends([phoneFile('p2')]);

  expect(await submit(newClient())).toEqual({
    keep: ['servar/1/p1.jpg', 'servar/1/p2.jpg'],
    uploads: ['l1.jpg'],
    indices: null
  });
});

it('files from a later panel are sent even after a submit succeeded', async () => {
  const client = newClient();
  phoneSends([phoneFile('p1')]);
  await submit(client);
  // Nothing changed, so the repeat is skipped
  expect(await submit(client)).toBeNull();

  phoneSends([phoneFile('p2')]);
  expect((await submit(client))?.keep).toEqual([
    'servar/1/p1.jpg',
    'servar/1/p2.jpg'
  ]);
});

it('a phone file replaces the local file of a single-file field', async () => {
  fieldChange([localFile('l1')], single);
  phoneSends([phoneFile('p1')], single);

  expect(value()).toHaveLength(1);
  expect(await submit(newClient(), single)).toEqual({
    keep: ['servar/1/p1.jpg'],
    uploads: [],
    indices: null
  });
});

it('clears the server when every phone file is removed before any submit', async () => {
  phoneSends([phoneFile('p1')]);
  fieldChange([]);

  // Skipping a never-submitted empty field would leave the phone's file stored
  expect(await submit(newClient())).toEqual({
    keep: [''],
    uploads: [],
    indices: null
  });
});
