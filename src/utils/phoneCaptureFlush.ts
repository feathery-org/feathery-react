/**
 * Open phone capture panels, by file field key. A step submit replaces the
 * field's stored files with the ones it names, so a file the phone sent after
 * the panel's last poll would be deleted. Submitting flushes every open panel
 * first: each closes its link and adds whatever landed to its field.
 */
// True only once the link is closed and every file it took is in the field
type Flush = () => Promise<boolean>;

const openCaptures = new Map<string, Flush>();

// A request that never answers can't hold the submit up for longer than this
export const PHONE_CAPTURE_FLUSH_TIMEOUT_MS = 8000;

/** Returns the unregister function, which only removes this same flush. */
export function registerPhoneCapture(key: string, flush: Flush): () => void {
  openCaptures.set(key, flush);
  return () => {
    if (openCaptures.get(key) === flush) openCaptures.delete(key);
  };
}

/**
 * Close every open panel and add its files before the step is read. Resolves
 * false if any panel couldn't confirm its link closed in time, and the submit
 * must stop. Since an aborted submit deletes nothing, files that land after
 * the timeout are still added safely.
 */
export function flushPhoneCaptures(): Promise<boolean> {
  if (openCaptures.size === 0) return Promise.resolve(true);
  const flushes = Array.from(openCaptures.values());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), PHONE_CAPTURE_FLUSH_TIMEOUT_MS);
  });
  const all = Promise.all(
    flushes.map((flush) =>
      Promise.resolve()
        .then(flush)
        .then((ok) => ok === true)
        .catch(() => false)
    )
  ).then((results) => results.every(Boolean));
  return Promise.race([all, timeout]).finally(() => clearTimeout(timer));
}
