import { LIVE_KEY } from "../storage";
import type { StorageLike } from "./clubDb";

export const LEGACY_LIVE_RESCUE_KEY = "dinkr.unreadable.dinkr.live.v1";

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Removes the legacy `dinkr.live.v1` snapshot after a completed legacy match.
 * Never writes to the v2 club database and never touches legacy v1 history,
 * stats or RSVPs. If removal fails the snapshot is left exactly as it was so it
 * remains recoverable.
 */
export function retireLegacyLiveSnapshot(storageArg?: StorageLike): { ok: boolean; error?: string } {
  const storage = resolveStorage(storageArg);
  if (!storage) return { ok: false, error: "Local storage isn't available in this browser." };
  try {
    storage.removeItem(LIVE_KEY);
    if (storage.getItem(LIVE_KEY) === null) return { ok: true };
    return { ok: false, error: "The finished match snapshot could not be removed." };
  } catch {
    return { ok: false, error: "The finished match snapshot could not be removed." };
  }
}

/**
 * Before explicitly discarding an unreadable legacy snapshot, preserve its raw
 * text under a rescue key (never overwriting a different rescue copy).
 * Any read/write failure aborts and returns false, leaving the snapshot intact.
 */
export function preserveUnreadableLegacyLive(storageArg?: StorageLike): boolean {
  const storage = resolveStorage(storageArg);
  if (!storage) return false;
  try {
    const raw = storage.getItem(LIVE_KEY);
    if (raw === null) return true;
    const base = storage.getItem(LEGACY_LIVE_RESCUE_KEY);
    if (base === raw) return true;
    let key: string | null = null;
    if (base === null) {
      key = LEGACY_LIVE_RESCUE_KEY;
    } else {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      let suffix = 0;
      // Bounded search for a verified-unused slot. A failed read throws out of
      // this function and aborts; an occupied slot is never reused.
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const candidate = `${LEGACY_LIVE_RESCUE_KEY}.${stamp}${suffix === 0 ? "" : `-${suffix}`}`;
        suffix += 1;
        if (storage.getItem(candidate) === null) {
          key = candidate;
          break;
        }
      }
    }
    if (key === null) return false;
    storage.setItem(key, raw);
    return storage.getItem(key) === raw;
  } catch {
    return false;
  }
}
