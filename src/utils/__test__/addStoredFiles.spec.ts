/**
 * Files a phone uploads are already stored, so they join the field with their
 * S3 paths: the next submit keeps them by path instead of uploading them again,
 * and a stale dedupe count can't stop the corrected list from being sent.
 */
import {
  addStoredFiles,
  hasPhoneStoredFiles,
  resetPhoneStoredKeys,
  updateMultiFilePaths
} from '../formHelperFunctions';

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

const { filePathMap, fileDeduplicationCount, fileRetryStatus } =
  jest.requireMock('../init');

const local = Promise.resolve(new File(['a'], 'local.jpg'));
const restored = Promise.resolve(new File(['b'], 'restored.jpg'));
const stored = [
  { url: 'https://s3/one.jpg', path: 'servar/1/one.jpg' },
  { url: 'https://s3/two.jpg', path: 'servar/1/two.jpg' }
];

beforeEach(() => {
  Object.keys(filePathMap).forEach((k) => delete filePathMap[k]);
  Object.keys(fileDeduplicationCount).forEach(
    (k) => delete fileDeduplicationCount[k]
  );
  Object.keys(fileRetryStatus).forEach((k) => delete fileRetryStatus[k]);
  resetPhoneStoredKeys();
  global.fetch = jest.fn(async () => ({ blob: async () => new Blob(['x']) }));
});

it('adds to a multi-file field in the order the server will keep', () => {
  filePathMap.photos = ['servar/1/restored.jpg', null];
  fileDeduplicationCount.photos = 3;

  const value = addStoredFiles('photos', [restored, local], stored, true);

  // Stored files first, then the new stored ones, then files still to upload
  expect(value).toHaveLength(4);
  expect(value[0]).toBe(restored);
  expect(value[3]).toBe(local);
  expect(filePathMap.photos).toEqual([
    'servar/1/restored.jpg',
    'servar/1/one.jpg',
    'servar/1/two.jpg',
    null
  ]);
  expect(fileDeduplicationCount.photos).toBeUndefined();
});

it('drops empty slots together with their paths', () => {
  // A restored value can hold a null where a file was removed
  filePathMap.photos = ['servar/1/gone.jpg', 'servar/1/restored.jpg'];

  const value = addStoredFiles('photos', [null, restored], stored, true);

  expect(value).toHaveLength(3);
  expect(value[0]).toBe(restored);
  expect(filePathMap.photos).toEqual([
    'servar/1/restored.jpg',
    'servar/1/one.jpg',
    'servar/1/two.jpg'
  ]);
});

it('treats a cleared path entry as files that still need uploading', () => {
  filePathMap.photos = null;
  const value = addStoredFiles('photos', [local], stored.slice(0, 1), true);
  expect(value[1]).toBe(local);
  expect(filePathMap.photos).toEqual(['servar/1/one.jpg', null]);
});

it('replaces a single-file field with the newest stored file', () => {
  const value = addStoredFiles('id', [local], stored, false);
  expect(value).toHaveLength(1);
  expect(filePathMap.id).toEqual(['servar/1/two.jpg']);
});

it('leaves the field alone when nothing new arrived', () => {
  const current = [local];
  expect(addStoredFiles('photos', current, [], true)).toBe(current);
  expect(filePathMap.photos).toBeUndefined();
});

describe('adding a local file after phone files', () => {
  it('keeps the phone files stored so only the new file uploads', () => {
    const value = addStoredFiles('photos', [restored], stored, true);
    fileDeduplicationCount.photos = '3:0,1,2:';
    fileRetryStatus.photos = true;
    const extra = Promise.resolve(new File(['c'], 'extra.jpg'));

    // What the field hands back: the same file references plus the new one
    updateMultiFilePaths('photos', value, [...value, extra] as any[]);

    expect(filePathMap.photos).toEqual([
      'servar/1/one.jpg',
      'servar/1/two.jpg',
      null,
      null
    ]);
    // The changed list is sent on the next submit, not skipped as a repeat
    expect(fileDeduplicationCount.photos).toBeUndefined();
    expect(fileRetryStatus.photos).toBe(false);
  });

  it('keeps the remaining paths when one file is removed', () => {
    const value = addStoredFiles('photos', [], stored, true);
    updateMultiFilePaths('photos', value, [value[1]] as any[]);
    expect(filePathMap.photos).toEqual(['servar/1/two.jpg']);
  });

  it('follows the files past empty slots in the stored value', () => {
    filePathMap.photos = [null, 'servar/1/restored.jpg'];
    updateMultiFilePaths('photos', [null, restored], [restored, local]);
    expect(filePathMap.photos).toEqual(['servar/1/restored.jpg', null]);
  });

  it('clears the entry when no paths are known', () => {
    filePathMap.photos = null;
    fileDeduplicationCount.photos = '1:0:';
    updateMultiFilePaths('photos', [restored], [restored, local]);
    expect(filePathMap.photos).toBeNull();
    expect(fileDeduplicationCount.photos).toBeUndefined();
  });
});

describe('which fields keep stored paths when edited', () => {
  it('marks only fields that took files from a phone', () => {
    expect(hasPhoneStoredFiles('photos')).toBe(false);
    addStoredFiles('photos', [], stored, true);
    expect(hasPhoneStoredFiles('photos')).toBe(true);
    expect(hasPhoneStoredFiles('id')).toBe(false);
  });

  it("doesn't mark a field when nothing arrived", () => {
    addStoredFiles('photos', [local], [], true);
    expect(hasPhoneStoredFiles('photos')).toBe(false);
  });

  it('forgets every field on reset', () => {
    addStoredFiles('photos', [], stored, true);
    resetPhoneStoredKeys();
    expect(hasPhoneStoredFiles('photos')).toBe(false);
  });
});
