import { FetchError } from '@feathery/client-utils';

export interface PhoneCaptureFile {
  url: string;
  path: string;
  name: string;
}

export type PhoneCaptureStatus =
  | 'open'
  | 'expired'
  | 'revoked'
  | 'closed'
  | 'claimed';

export interface PhoneCaptureLink {
  token: string;
  url: string;
  expires_at: string;
}

export interface PhoneCaptureState {
  status: PhoneCaptureStatus;
  opened?: boolean;
  files: PhoneCaptureFile[];
  /** Files the phone says it's still sending, 0 once it stops reporting. */
  receiving?: number;
  /** The person tapped Done on the phone. */
  phone_done?: boolean;
}

export const PHONE_CAPTURE_POLL_MS = 1500;

/** Polls missed in a row before the panel says it can't reach the server. */
export const PHONE_CAPTURE_POLL_FAILURES_TO_WARN = 5;

/** Longest wait between polls while they keep failing. */
export const PHONE_CAPTURE_POLL_MAX_MS = 15000;

/** A poll, close or mint that hasn't answered by then counts as failed. */
export const PHONE_CAPTURE_REQUEST_TIMEOUT_MS = 10000;

/**
 * Per request while a submit waits: replaced codes (1.5s) plus a close and its
 * retry (3s + 0.4s + 3s) fit the 8s flush budget.
 */
export const PHONE_CAPTURE_SUBMIT_REQUEST_TIMEOUT_MS = 3000;

/** Longest the desktop's Done waits on files the phone is still sending. */
export const PHONE_CAPTURE_DONE_WAIT_MS = 20000;

/** Delay before the next poll: doubles per failure in a row, up to the max. */
export function pollDelayMs(failures: number): number {
  if (failures <= 0) return PHONE_CAPTURE_POLL_MS;
  // Capped before doubling, so a long outage can't overflow
  const doubled = PHONE_CAPTURE_POLL_MS * 2 ** Math.min(failures, 8);
  return Math.min(doubled, PHONE_CAPTURE_POLL_MAX_MS);
}

export class PhoneCaptureTimeoutError extends Error {
  constructor() {
    super('Phone capture request timed out');
    // The es5 build otherwise returns a plain Error, so instanceof is false
    Object.setPrototypeOf(this, PhoneCaptureTimeoutError.prototype);
    this.name = 'PhoneCaptureTimeoutError';
  }
}

/** Rejects if the request hasn't settled in time, so no caller can hang on it. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  if (!(ms > 0)) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((resolve, reject) => {
    timer = setTimeout(() => reject(new PhoneCaptureTimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * How many files a field holds that the server doesn't have yet: those with no
 * stored path. The phone's room leaves space for them, so the field can't end
 * up over the file limit once they're submitted. None once the field's last
 * upload is confirmed, since uploaded desktop files get no path.
 */
export function unsavedFileCount(
  value: unknown,
  paths: unknown,
  uploaded = false
): number {
  if (uploaded || !Array.isArray(value)) return 0;
  const stored = Array.isArray(paths) ? paths : [paths];
  return value.filter((file, index) => file && !stored[index]).length;
}

/** A device with a mouse, where taking a photo is awkward. */
export const PHONE_CAPTURE_MEDIA = '(hover: hover) and (pointer: fine)';

/** Phone capture is offered on devices with a mouse, where taking a photo is awkward. */
export function offersPhoneCapture(
  servar: any,
  matchMedia?: (query: string) => { matches: boolean }
): boolean {
  if (!servar?.metadata?.phone_capture || servar.repeated) return false;
  if (!matchMedia) return false;
  return matchMedia(PHONE_CAPTURE_MEDIA).matches;
}

/**
 * Whether desktop files picked into the field add to its value. A hidden
 * preview replaces it, except in a multi-file phone capture field holding
 * phone files, whose stored rows the next submit would otherwise delete.
 */
export function appendsPickedFiles(
  servar: any,
  hidePreview: boolean,
  holdsPhoneFiles: boolean
): boolean {
  if (!hidePreview) return true;
  return (
    !!servar?.metadata?.multiple &&
    !!servar?.metadata?.phone_capture &&
    holdsPhoneFiles
  );
}

/** The files not handed to the field yet, recording them as seen. */
export function takeNewFiles(
  files: PhoneCaptureFile[] | undefined,
  seen: Set<string>
): PhoneCaptureFile[] {
  const fresh = (files ?? []).filter((file) => !seen.has(file.path));
  fresh.forEach((file) => seen.add(file.path));
  return fresh;
}

export function receivedLabel(count: number): string {
  return count === 1 ? '1 file received' : `${count} files received`;
}

export function receivingLabel(count: number): string {
  return count === 1 ? 'Receiving 1 file…' : `Receiving ${count} files…`;
}

export function waitingLabel(count: number): string {
  return count === 1
    ? 'Waiting for 1 file to finish…'
    : `Waiting for ${count} files to finish…`;
}

/** Done waits first while the phone is mid-upload; a second Done closes now. */
export function doneAction(
  receiving: number,
  alreadyWaiting: boolean
): 'wait' | 'close' {
  return !alreadyWaiting && receiving > 0 ? 'wait' : 'close';
}

/** Whether Done's wait goes on: files still sending, within the wait budget. */
export function keepWaitingForPhone(
  receiving: number,
  waitingSinceMs: number,
  nowMs: number,
  maxMs = PHONE_CAPTURE_DONE_WAIT_MS
): boolean {
  return receiving > 0 && nowMs - waitingSinceMs < maxMs;
}

/** Whether a poll should close the panel for the phone: once, after its Done. */
export function shouldAutoClose(
  state: PhoneCaptureState | undefined,
  alreadyClosing: boolean
): boolean {
  return !alreadyClosing && !!state?.phone_done;
}

/** A claimed link is still live: the phone took it, and it can still send. */
export function isLiveStatus(status?: string): boolean {
  return status === 'open' || status === 'claimed';
}

/** Why a code the desktop is showing stopped working. */
export function endedLabel(status?: string): string {
  if (status === 'revoked')
    return 'This code was closed or replaced in another tab';
  if (status === 'closed')
    return "This field isn't accepting uploads right now";
  return 'This code has expired';
}

/** Light space a QR reader needs around the code, in modules. */
export const QR_QUIET_ZONE = 4;

/**
 * One SVG path of unit squares for the dark modules, offset by the quiet
 * zone so the code keeps its margin at any size. `size` is the viewBox side.
 */
export function qrModulePath(
  count: number,
  isDark: (row: number, col: number) => boolean,
  quiet = QR_QUIET_ZONE
): { path: string; size: number } {
  let path = '';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (isDark(row, col)) path += `M${col + quiet} ${row + quiet}h1v1h-1z`;
    }
  }
  return { path, size: count + quiet * 2 };
}

/**
 * The largest side up to `max` pixels that gives every module the same whole
 * number of pixels, so crisp edges don't make some modules wider than others.
 */
export function qrPixelSize(max: number, modules: number): number {
  if (modules <= 0) return max;
  return Math.max(modules, Math.floor(max / modules) * modules);
}

type PhoneCaptureRequestOptions = { keepalive?: boolean; timeoutMs?: number };

interface PhoneCaptureCloser {
  closePhoneCapture: (
    token: string,
    options?: PhoneCaptureRequestOptions
  ) => Promise<PhoneCaptureState | undefined>;
  pollPhoneCapture: (
    token: string,
    options?: PhoneCaptureRequestOptions
  ) => Promise<PhoneCaptureState | undefined>;
}

// The server forgot the link, so retrying can't recover anything
export const isGone = (error: unknown) =>
  error instanceof FetchError && error.message === "Can't find object";

/**
 * Close a link and collect every file it sent. A failed close is retried once,
 * then a poll still collects the files without closing (`closed: false`, so the
 * caller can close it later). Null means nothing could reach the server, and
 * the panel must stay open: the next submit deletes files the field never saw.
 * Each request is bounded by `timeoutMs`, so this always settles.
 */
export async function closeAndCollect(
  client: PhoneCaptureCloser,
  token: string,
  {
    retryDelayMs = 400,
    timeoutMs = PHONE_CAPTURE_REQUEST_TIMEOUT_MS,
    keepalive = false
  }: { retryDelayMs?: number; timeoutMs?: number; keepalive?: boolean } = {}
): Promise<{ files: PhoneCaptureFile[]; closed: boolean } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    // A blip that failed the first close has a moment to pass
    if (attempt > 0 && retryDelayMs > 0)
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    try {
      const state = await withTimeout(
        client.closePhoneCapture(
          token,
          keepalive ? { keepalive, timeoutMs } : { timeoutMs }
        ),
        timeoutMs
      );
      // No answer (a swallowed auth error) isn't a close, or the next submit
      // would delete the files the phone sent
      if (state) return { files: state.files ?? [], closed: true };
    } catch (error) {
      if (isGone(error)) return { files: [], closed: true };
    }
  }
  try {
    const state = await withTimeout(
      client.pollPhoneCapture(token, { timeoutMs }),
      timeoutMs
    );
    if (state) return { files: state.files ?? [], closed: false };
  } catch {
    // Falls through to the failure below
  }
  return null;
}

/**
 * Replaced codes whose close isn't confirmed. Each is closed and its files
 * handed over; one that fails stays here so the next close retries it.
 */
export class RetiredLinks {
  // The attempt in flight per code, or null between attempts
  private pending = new Map<string, Promise<void> | null>();

  private client: PhoneCaptureCloser;
  private deliver: (files: PhoneCaptureFile[]) => void;

  constructor(
    client: PhoneCaptureCloser,
    deliver: (files: PhoneCaptureFile[]) => void
  ) {
    this.client = client;
    this.deliver = deliver;
  }

  get size() {
    return this.pending.size;
  }

  retire(
    token: string,
    options: {
      keepalive?: boolean;
      timeoutMs?: number;
      retryDelayMs?: number;
    } = {}
  ): Promise<void> {
    const inFlight = this.pending.get(token);
    if (inFlight) return inFlight;
    const attempt = closeAndCollect(this.client, token, options).then(
      (result) => {
        if (result) this.deliver(result.files);
        if (result?.closed) this.pending.delete(token);
        else this.pending.set(token, null);
      },
      () => {
        this.pending.set(token, null);
      }
    );
    this.pending.set(token, attempt);
    return attempt;
  }

  /** Try every unconfirmed code again, joining attempts already in flight. */
  retryAll(options: { timeoutMs?: number; retryDelayMs?: number } = {}) {
    return Promise.all(
      Array.from(this.pending.keys()).map((token) =>
        this.retire(token, options)
      )
    );
  }

  /** True once every replaced code is closed, false if any isn't by `waitMs`. */
  async settle(
    waitMs: number,
    options: { timeoutMs?: number; retryDelayMs?: number } = {}
  ): Promise<boolean> {
    if (!this.pending.size) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    });
    await Promise.race([this.retryAll(options), timeout]);
    clearTimeout(timer);
    return this.pending.size === 0;
  }
}
