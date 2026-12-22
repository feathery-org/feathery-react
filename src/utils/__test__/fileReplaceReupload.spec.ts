/**
 * A logic rule that swaps the file in a file field for a different one has to
 * get the new file uploaded. The step submit dedupes a field whose upload
 * already succeeded, and that check has to notice which file is in each slot,
 * not only how many there are: a rule that reads several statements one at a
 * time through one field otherwise keeps getting the first one's results.
 */
// Imported from init rather than constructed: init builds its own client at
// module load, so importing the class here would cycle back through it.
import {
  defaultClient,
  fieldValues,
  filePathMap,
  fileRetryStatus,
  initState,
  setFieldValues
} from '../init';
import Field from '../entities/Field';

const client: any = defaultClient;
const fileA = new File(['statement a'], 'a.pdf');
const fileB = new File(['statement b'], 'b.pdf');

const servar = (key: string, repeated = false) => ({
  key,
  type: 'file_upload',
  repeated,
  metadata: {},
  file_upload: fieldValues[key]
});

// What reached the server, one entry per upload request: a file's name, or
// the stored path sent in its place
const uploads = () =>
  client._fetch.mock.calls.map(([, options]: any) => {
    const sent = (options.body as FormData).get('f');
    return typeof sent === 'string' ? sent : (sent as File).name;
  });

beforeEach(() => {
  initState.sdkKey = 'key';
  initState.userId = 'user';
  ['f'].forEach((k) => {
    delete (fieldValues as any)[k];
    delete (filePathMap as any)[k];
    delete (fileRetryStatus as any)[k];
  });
  jest.spyOn(client, 'submitCustom').mockResolvedValue(undefined);
  jest
    .spyOn(client.offlineRequestHandler, 'runOrSaveRequest')
    .mockImplementation((run: any) => run());
  jest
    .spyOn(client.offlineRequestHandler, 'resetRetryAttemptsByUrl')
    .mockResolvedValue(undefined);
  jest.spyOn(client, '_fetch').mockResolvedValue({});
});
afterEach(() => jest.restoreAllMocks());

describe('replacing an uploaded file from a logic rule', () => {
  it('uploads the new file after `field.value` replaces it', async () => {
    const field = new Field('f', 'form');
    field.value = fileA;
    await client._submitFileData(servar('f'), 'step');
    // A custom-endpoint save leaves no stored path behind
    (filePathMap as any).f = null;

    field.value = fileB;
    await client._submitFileData(servar('f'), 'step');

    expect(uploads()).toEqual(['a.pdf', 'b.pdf']);
  });

  it('uploads the new file after `field.value` replaces a repeat row', async () => {
    const field = new Field('f', 'form');
    field.value = [fileA];
    await client._submitFileData(servar('f', true), 'step');
    (filePathMap as any).f = null;

    field.value = [fileB];
    await client._submitFileData(servar('f', true), 'step');

    expect(uploads()).toEqual(['a.pdf', 'b.pdf']);
  });

  it('uploads the new file after setFieldValues replaces it', async () => {
    setFieldValues({ f: [fileA] }, false);
    await client._submitFileData(servar('f'), 'step');

    setFieldValues({ f: [fileB] }, false);
    await client._submitFileData(servar('f'), 'step');

    expect(uploads()).toEqual(['a.pdf', 'b.pdf']);
  });

  it('does not send the stored path of a file setFieldValues replaced', async () => {
    // Restored from an earlier session, so the old file is known by its path
    fieldValues.f = [Promise.resolve(fileA)];
    (filePathMap as any).f = ['s3/a.pdf'];

    setFieldValues({ f: [fileB] }, false);
    await client._submitFileData(servar('f'), 'step');

    expect(uploads()).toEqual(['b.pdf']);
  });

  it('still skips a resubmit when the same file is set again', async () => {
    const field = new Field('f', 'form');
    field.value = [fileA];
    await client._submitFileData(servar('f'), 'step');

    // Each write wraps the File in a fresh promise; the file is still the same
    field.value = [fileA];
    await client._submitFileData(servar('f'), 'step');
    setFieldValues({ f: [fileA] }, false);
    await client._submitFileData(servar('f'), 'step');

    expect(uploads()).toEqual(['a.pdf']);
  });
});
