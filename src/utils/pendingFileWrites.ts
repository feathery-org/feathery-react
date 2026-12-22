// Live desktop writes per file field, from start until they settle. A write
// queued for replay is tracked by the offline store instead.
const liveFileWrites = new Map<string, number>();

export function beginFileWrite(key: string) {
  liveFileWrites.set(key, (liveFileWrites.get(key) ?? 0) + 1);
}

export function endFileWrite(key: string) {
  const count = (liveFileWrites.get(key) ?? 0) - 1;
  if (count > 0) liveFileWrites.set(key, count);
  else liveFileWrites.delete(key);
}

export function hasLiveFileWrite(key: string) {
  return (liveFileWrites.get(key) ?? 0) > 0;
}

export function resetFileWrites() {
  liveFileWrites.clear();
}
