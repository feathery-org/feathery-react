/**
 * A step submit deletes stored files it doesn't name, so every open phone
 * capture panel is flushed into its field before the step is read, and the
 * submit stops unless every panel confirms its link closed.
 */
import {
  flushPhoneCaptures,
  PHONE_CAPTURE_FLUSH_TIMEOUT_MS,
  registerPhoneCapture
} from '../phoneCaptureFlush';

const cleanups: (() => void)[] = [];
const register = (key: string, flush: () => Promise<boolean>) => {
  const unregister = registerPhoneCapture(key, flush);
  cleanups.push(unregister);
  return unregister;
};

afterEach(() => {
  cleanups.splice(0).forEach((unregister) => unregister());
  jest.useRealTimers();
});

it('lets the submit go ahead at once when no panel is open', async () => {
  await expect(flushPhoneCaptures()).resolves.toBe(true);
});

it('runs each open panel once per flush and waits for all of them', async () => {
  const order: string[] = [];
  const photos = jest.fn(async () => {
    await Promise.resolve();
    order.push('photos');
    return true;
  });
  const id = jest.fn(async () => {
    order.push('id');
    return true;
  });
  register('photos', photos);
  register('id', id);

  await expect(flushPhoneCaptures()).resolves.toBe(true);

  expect(photos).toHaveBeenCalledTimes(1);
  expect(id).toHaveBeenCalledTimes(1);
  expect(order.sort()).toEqual(['id', 'photos']);
});

it('stops flushing a panel once it unregisters', async () => {
  const flush = jest.fn(async () => false);
  const unregister = register('photos', flush);
  unregister();
  await expect(flushPhoneCaptures()).resolves.toBe(true);
  expect(flush).not.toHaveBeenCalled();
});

it('only lets a panel unregister itself, not the one that replaced it', async () => {
  const first = jest.fn(async () => true);
  const second = jest.fn(async () => true);
  const unregisterFirst = register('photos', first);
  register('photos', second);
  unregisterFirst();

  await flushPhoneCaptures();

  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
});

it('stops the submit when any panel only polled its files', async () => {
  const ok = jest.fn(async () => true);
  register('photos', async () => false);
  register('id', ok);
  await expect(flushPhoneCaptures()).resolves.toBe(false);
  expect(ok).toHaveBeenCalledTimes(1);
});

it('stops the submit when a panel throws', async () => {
  const ok = jest.fn(async () => true);
  register('photos', () => Promise.reject(new Error('offline')));
  register('id', ok);
  await expect(flushPhoneCaptures()).resolves.toBe(false);
  expect(ok).toHaveBeenCalledTimes(1);
});

it('stops the submit on a request that never answers', async () => {
  jest.useFakeTimers();
  register('photos', () => new Promise<boolean>(() => {}));
  let result: boolean | undefined;
  const flushed = flushPhoneCaptures().then((ok) => {
    result = ok;
  });
  await Promise.resolve();
  expect(result).toBeUndefined();
  jest.advanceTimersByTime(PHONE_CAPTURE_FLUSH_TIMEOUT_MS);
  await flushed;
  expect(result).toBe(false);
});
