import { FetchError } from '@feathery/client-utils';
import {
  appendsPickedFiles,
  closeAndCollect,
  doneAction,
  endedLabel,
  isLiveStatus,
  keepWaitingForPhone,
  offersPhoneCapture,
  PhoneCaptureTimeoutError,
  pollDelayMs,
  qrModulePath,
  qrPixelSize,
  receivedLabel,
  receivingLabel,
  RetiredLinks,
  shouldAutoClose,
  takeNewFiles,
  unsavedFileCount,
  waitingLabel,
  withTimeout
} from '../phoneCapture';

const desktop = () => ({ matches: true });
const touch = () => ({ matches: false });

describe('offersPhoneCapture', () => {
  it('needs the field option and a device with a mouse', () => {
    const servar = { metadata: { phone_capture: true } };
    expect(offersPhoneCapture(servar, desktop)).toBe(true);
    expect(offersPhoneCapture(servar, touch)).toBe(false);
    expect(offersPhoneCapture(servar, undefined)).toBe(false);
    expect(offersPhoneCapture({ metadata: {} }, desktop)).toBe(false);
  });

  it('is never offered on repeated fields, which the server refuses', () => {
    const servar = { repeated: true, metadata: { phone_capture: true } };
    expect(offersPhoneCapture(servar, desktop)).toBe(false);
  });
});

describe('takeNewFiles', () => {
  it('hands over each stored file once, across polls and the final close', () => {
    const seen = new Set<string>();
    const one = { url: 'u1', path: 'p1', name: 'one.jpg' };
    const two = { url: 'u2', path: 'p2', name: 'two.jpg' };

    expect(takeNewFiles([one], seen)).toEqual([one]);
    expect(takeNewFiles([one, two], seen)).toEqual([two]);
    expect(takeNewFiles([one, two], seen)).toEqual([]);
    expect(takeNewFiles(undefined, seen)).toEqual([]);
  });
});

it('counts received files', () => {
  expect(receivedLabel(1)).toBe('1 file received');
  expect(receivedLabel(3)).toBe('3 files received');
});

describe('link status', () => {
  it('keeps polling a link the phone has claimed', () => {
    expect(isLiveStatus('open')).toBe(true);
    expect(isLiveStatus('claimed')).toBe(true);
    expect(isLiveStatus('expired')).toBe(false);
    expect(isLiveStatus('revoked')).toBe(false);
    expect(isLiveStatus('closed')).toBe(false);
  });

  it('says why the code stopped working', () => {
    expect(endedLabel('expired')).toBe('This code has expired');
    expect(endedLabel('revoked')).toBe(
      'This code was closed or replaced in another tab'
    );
    expect(endedLabel('closed')).toBe(
      "This field isn't accepting uploads right now"
    );
    expect(endedLabel(undefined)).toBe('This code has expired');
  });
});

describe('phone activity', () => {
  it('counts the files still on their way', () => {
    expect(receivingLabel(1)).toBe('Receiving 1 file…');
    expect(receivingLabel(3)).toBe('Receiving 3 files…');
  });

  it("closes once for the phone's Done", () => {
    const state = { status: 'open' as const, files: [], phone_done: true };
    expect(shouldAutoClose(state, false)).toBe(true);
    expect(shouldAutoClose(state, true)).toBe(false);
    expect(shouldAutoClose({ ...state, phone_done: false }, false)).toBe(false);
    expect(shouldAutoClose({ status: 'open', files: [] }, false)).toBe(false);
    expect(shouldAutoClose(undefined, false)).toBe(false);
  });
});

describe('pollDelayMs', () => {
  it('doubles the delay per failure in a row, up to 15 seconds', () => {
    expect([0, 1, 2, 3, 4, 5, 50].map(pollDelayMs)).toEqual([
      1500, 3000, 6000, 12000, 15000, 15000, 15000
    ]);
  });
});

describe('withTimeout', () => {
  afterEach(() => jest.useRealTimers());

  it('fails a request that never answers', async () => {
    jest.useFakeTimers();
    const result = withTimeout(new Promise(() => {}), 1000);
    jest.advanceTimersByTime(1000);
    await expect(result).rejects.toBeInstanceOf(PhoneCaptureTimeoutError);
  });

  it('passes an answer in time straight through', async () => {
    expect(await withTimeout(Promise.resolve('ok'), 1000)).toBe('ok');
  });
});

describe("Done while the phone's sending", () => {
  it('waits first, and a second Done closes now', () => {
    expect(doneAction(2, false)).toBe('wait');
    expect(doneAction(2, true)).toBe('close');
    expect(doneAction(0, false)).toBe('close');
  });

  it('stops waiting once the files are in or time is up', () => {
    expect(keepWaitingForPhone(1, 0, 19999)).toBe(true);
    expect(keepWaitingForPhone(1, 0, 20000)).toBe(false);
    expect(keepWaitingForPhone(0, 0, 100)).toBe(false);
  });

  it('counts the files it waits on', () => {
    expect(waitingLabel(1)).toBe('Waiting for 1 file to finish…');
    expect(waitingLabel(2)).toBe('Waiting for 2 files to finish…');
  });
});

describe('qrModulePath', () => {
  it('offsets the modules by a four-module quiet zone', () => {
    const { path, size } = qrModulePath(
      2,
      (row, col) => row === col // two dark modules on the diagonal
    );
    expect(size).toBe(10);
    expect(path).toBe('M4 4h1v1h-1zM5 5h1v1h-1z');
  });
});

describe('qrPixelSize', () => {
  it('gives every module the same whole number of pixels', () => {
    // 25 modules plus an 8-module quiet zone
    expect(qrPixelSize(204, 33)).toBe(198);
    expect(qrPixelSize(204, 34)).toBe(204);
  });

  it('never shrinks a module below one pixel', () => {
    expect(qrPixelSize(20, 33)).toBe(33);
  });
});

describe('unsavedFileCount', () => {
  const file = Promise.resolve(new File(['x'], 'a.jpg'));

  it('counts the files with no stored path', () => {
    expect(unsavedFileCount([file, file, file], ['p1', null])).toBe(2);
    expect(unsavedFileCount([file, file], ['p1', 'p2'])).toBe(0);
  });

  it('counts every file once the paths were cleared', () => {
    expect(unsavedFileCount([file, file], null)).toBe(2);
    expect(unsavedFileCount([file, file], undefined)).toBe(2);
  });

  it('skips empty slots and values that hold no list', () => {
    expect(unsavedFileCount([null, file, undefined], null)).toBe(1);
    expect(unsavedFileCount(null, ['p1'])).toBe(0);
    expect(unsavedFileCount(file, null)).toBe(0);
  });

  it('counts nothing once the last upload of the field is confirmed', () => {
    // Uploaded desktop files get no path, but the server has them
    expect(unsavedFileCount([file, file], ['p1', null], true)).toBe(0);
    expect(unsavedFileCount([file, file], null, true)).toBe(0);
  });
});

describe('appendsPickedFiles', () => {
  const phoneField = { metadata: { multiple: true, phone_capture: true } };

  it('always appends when the preview shows', () => {
    expect(appendsPickedFiles({ metadata: {} }, false, false)).toBe(true);
  });

  it('keeps phone files in a hidden-preview multi-file field', () => {
    expect(appendsPickedFiles(phoneField, true, true)).toBe(true);
  });

  it('replaces as before otherwise', () => {
    expect(appendsPickedFiles(phoneField, true, false)).toBe(false);
    expect(
      appendsPickedFiles({ metadata: { phone_capture: true } }, true, true)
    ).toBe(false);
    expect(
      appendsPickedFiles({ metadata: { multiple: true } }, true, true)
    ).toBe(false);
  });
});

describe('RetiredLinks', () => {
  const file = { url: 'u1', path: 'p1', name: 'one.jpg' };
  const offline = () => Promise.reject(new TypeError('Failed to fetch'));
  const noDelay = { retryDelayMs: 0 };

  it('settles at once with no replaced code', async () => {
    const links = new RetiredLinks(
      { closePhoneCapture: jest.fn(), pollPhoneCapture: jest.fn() },
      jest.fn()
    );
    await expect(links.settle(10)).resolves.toBe(true);
  });

  it('holds a flush while a replaced code is unconfirmed, then retries it', async () => {
    const deliver = jest.fn();
    const client = {
      closePhoneCapture: jest
        .fn()
        .mockImplementationOnce(offline)
        .mockImplementationOnce(offline)
        .mockResolvedValue({ status: 'revoked', files: [file] }),
      pollPhoneCapture: jest.fn(offline)
    };
    const links = new RetiredLinks(client, deliver);
    await links.retire('old', noDelay);
    expect(links.size).toBe(1);
    expect(deliver).not.toHaveBeenCalled();

    await expect(links.settle(1000, noDelay)).resolves.toBe(true);
    expect(deliver).toHaveBeenCalledWith([file]);
    expect(links.size).toBe(0);
  });

  it('delivers polled files but stays unconfirmed until the close lands', async () => {
    const deliver = jest.fn();
    const client = {
      closePhoneCapture: jest.fn(offline),
      pollPhoneCapture: jest.fn(async () => ({
        status: 'open' as const,
        files: [file]
      }))
    };
    const links = new RetiredLinks(client, deliver);
    await expect(links.settle(1000)).resolves.toBe(true);
    await links.retire('old', noDelay);
    expect(deliver).toHaveBeenCalledWith([file]);
    await expect(links.settle(1000, noDelay)).resolves.toBe(false);
  });

  it('stops waiting on a hung close after the wait, still unconfirmed', async () => {
    jest.useFakeTimers();
    const hang = () => new Promise<undefined>(() => {});
    const client = { closePhoneCapture: jest.fn(hang), pollPhoneCapture: hang };
    const links = new RetiredLinks(client, jest.fn());
    links.retire('old', { ...noDelay, timeoutMs: 60000 });
    const settled = links.settle(2000);
    jest.advanceTimersByTime(2000);
    await expect(settled).resolves.toBe(false);
    // The attempt in flight is joined, not sent again
    expect(client.closePhoneCapture).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });
});

describe('closeAndCollect', () => {
  const file = { url: 'u1', path: 'p1', name: 'one.jpg' };
  const offline = () => Promise.reject(new TypeError('Failed to fetch'));
  const noDelay = { retryDelayMs: 0 };

  afterEach(() => jest.useRealTimers());

  it('waits a moment before retrying a failed close', async () => {
    jest.useFakeTimers();
    const client = {
      closePhoneCapture: jest
        .fn()
        .mockImplementationOnce(offline)
        .mockResolvedValueOnce({ status: 'revoked', files: [file] }),
      pollPhoneCapture: jest.fn()
    };
    const settle = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    const result = closeAndCollect(client, 't');
    await settle();
    jest.advanceTimersByTime(399);
    await settle();
    expect(client.closePhoneCapture).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    await settle();
    expect(client.closePhoneCapture).toHaveBeenCalledTimes(2);
    expect(await result).toEqual({ files: [file], closed: true });
  });

  it('closes the link and returns its files', async () => {
    const client = {
      closePhoneCapture: jest.fn(async () => ({
        status: 'revoked' as const,
        files: [file]
      })),
      pollPhoneCapture: jest.fn()
    };
    expect(await closeAndCollect(client, 't', noDelay)).toEqual({
      files: [file],
      closed: true
    });
    expect(client.pollPhoneCapture).not.toHaveBeenCalled();
  });

  it('retries a failed close once', async () => {
    const client = {
      closePhoneCapture: jest
        .fn()
        .mockImplementationOnce(offline)
        .mockResolvedValueOnce({ status: 'revoked', files: [file] }),
      pollPhoneCapture: jest.fn()
    };
    expect(await closeAndCollect(client, 't', noDelay)).toEqual({
      files: [file],
      closed: true
    });
    expect(client.closePhoneCapture).toHaveBeenCalledTimes(2);
  });

  it('still collects the files by polling when closing keeps failing', async () => {
    const client = {
      closePhoneCapture: jest.fn(offline),
      pollPhoneCapture: jest.fn(async () => ({
        status: 'open' as const,
        files: [file]
      }))
    };
    expect(await closeAndCollect(client, 't', noDelay)).toEqual({
      files: [file],
      closed: false
    });
  });

  it('reports failure when nothing reaches the server', async () => {
    const client = {
      closePhoneCapture: jest.fn(offline),
      pollPhoneCapture: jest.fn(offline)
    };
    expect(await closeAndCollect(client, 't', noDelay)).toBeNull();
  });

  it('never reads an unanswered close as closed', async () => {
    const client = {
      closePhoneCapture: jest.fn(async () => undefined),
      pollPhoneCapture: jest.fn(async () => ({
        status: 'open' as const,
        files: [file]
      }))
    };
    expect(await closeAndCollect(client, 't', noDelay)).toEqual({
      files: [file],
      closed: false
    });
    expect(client.closePhoneCapture).toHaveBeenCalledTimes(2);
  });

  it('reports failure when no request gets an answer', async () => {
    const client = {
      closePhoneCapture: jest.fn(async () => undefined),
      pollPhoneCapture: jest.fn(async () => undefined)
    };
    expect(await closeAndCollect(client, 't', noDelay)).toBeNull();
  });

  it('bounds every request, so a hung server still settles', async () => {
    jest.useFakeTimers();
    const hang = () => new Promise<undefined>(() => {});
    const client = {
      closePhoneCapture: jest.fn(hang),
      pollPhoneCapture: jest.fn(hang)
    };
    const result = closeAndCollect(client, 't', { ...noDelay, timeoutMs: 50 });
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 5; j++) await Promise.resolve();
      jest.advanceTimersByTime(50);
    }
    expect(await result).toBeNull();
    expect(client.closePhoneCapture).toHaveBeenCalledTimes(2);
    expect(client.pollPhoneCapture).toHaveBeenCalledTimes(1);
  });

  it('gives up on a link the server no longer has', async () => {
    const client = {
      closePhoneCapture: jest.fn(() =>
        Promise.reject(new FetchError("Can't find object"))
      ),
      pollPhoneCapture: jest.fn()
    };
    expect(await closeAndCollect(client, 't', noDelay)).toEqual({
      files: [],
      closed: true
    });
    expect(client.closePhoneCapture).toHaveBeenCalledTimes(1);
  });
});
