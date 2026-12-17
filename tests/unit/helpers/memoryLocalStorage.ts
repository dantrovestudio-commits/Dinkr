export interface MemoryStorage extends Storage {
  failNextSetKey: string | null;
  snapshot(): Record<string, string>;
}

/**
 * Minimal in-memory localStorage used to characterize the existing v1
 * storage helpers without touching a real browser profile.
 */
export function createMemoryLocalStorage(initial: Record<string, string> = {}): MemoryStorage {
  const data = new Map<string, string>(Object.entries(initial));
  let failNextSetKey: string | null = null;

  const storage: MemoryStorage = {
    get failNextSetKey() {
      return failNextSetKey;
    },
    set failNextSetKey(key: string | null) {
      failNextSetKey = key;
    },
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      if (failNextSetKey === key) {
        failNextSetKey = null;
        throw new DOMException('Simulated quota failure', 'QuotaExceededError');
      }
      data.set(key, String(value));
    },
    snapshot() {
      return Object.fromEntries(data.entries());
    },
  };

  return storage;
}
