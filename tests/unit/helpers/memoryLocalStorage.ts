export interface MemoryStorage extends Storage {
  /** Key whose next `setItem` call throws a simulated quota error (one-shot). */
  failNextSetKey: string | null;
  /** Key whose next `getItem` call throws (one-shot). */
  failNextGetKey: string | null;
  /** Key whose next `getItem` call returns tampered data (one-shot). */
  mangleNextGetKey: string | null;
  /** Key whose next `removeItem` call throws (one-shot). */
  failNextRemoveKey: string | null;
  snapshot(): Record<string, string>;
}

/**
 * Minimal in-memory localStorage used to characterize the existing v1
 * storage helpers without touching a real browser profile.
 *
 * Failure injection is deliberately keyed and one-shot so tests can target a
 * single stage (for example, only the read-back verification of a safety
 * copy) without affecting earlier setup reads/writes.
 */
export function createMemoryLocalStorage(initial: Record<string, string> = {}): MemoryStorage {
  const data = new Map<string, string>(Object.entries(initial));
  let failNextSetKey: string | null = null;
  let failNextGetKey: string | null = null;
  let mangleNextGetKey: string | null = null;
  let failNextRemoveKey: string | null = null;

  const storage: MemoryStorage = {
    get failNextSetKey() {
      return failNextSetKey;
    },
    set failNextSetKey(key: string | null) {
      failNextSetKey = key;
    },
    get failNextGetKey() {
      return failNextGetKey;
    },
    set failNextGetKey(key: string | null) {
      failNextGetKey = key;
    },
    get mangleNextGetKey() {
      return mangleNextGetKey;
    },
    set mangleNextGetKey(key: string | null) {
      mangleNextGetKey = key;
    },
    get failNextRemoveKey() {
      return failNextRemoveKey;
    },
    set failNextRemoveKey(key: string | null) {
      failNextRemoveKey = key;
    },
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      if (failNextGetKey === key) {
        failNextGetKey = null;
        throw new Error(`Simulated read failure for ${key}`);
      }
      if (mangleNextGetKey === key) {
        mangleNextGetKey = null;
        return data.has(key) ? `${data.get(key)!}__tampered` : '__tampered__';
      }
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      if (failNextRemoveKey === key) {
        failNextRemoveKey = null;
        throw new Error(`Simulated remove failure for ${key}`);
      }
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
