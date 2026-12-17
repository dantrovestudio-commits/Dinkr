import { beforeEach, describe, expect, it } from 'vitest';
import {
  LEGACY_LIVE_RESCUE_KEY,
  preserveUnreadableLegacyLive,
  retireLegacyLiveSnapshot,
} from '../../src/storage/legacyLive';
import type { StorageLike } from '../../src/storage/clubDb';
import { createMemoryLocalStorage, type MemoryStorage } from './helpers/memoryLocalStorage';

let store: MemoryStorage;

beforeEach(() => {
  store = createMemoryLocalStorage();
});

describe('transitional legacy live snapshot helpers', () => {
  it('retires only dinkr.live.v1 after completion and leaves every other key untouched', () => {
    const others: Record<string, string> = {
      'dinkr.club.v2': '{"schemaVersion":2}',
      'dinkr.history.v1': '[]',
      'dinkr.rsvps.v1': '{}',
      'dinkr.stats.v1': '{}',
      'dinkr.import-backup.v1': '{"old":true}',
    };
    store = createMemoryLocalStorage({ ...others, 'dinkr.live.v1': '{"version":1}' });

    expect(retireLegacyLiveSnapshot(store)).toEqual({ ok: true });
    expect(store.getItem('dinkr.live.v1')).toBeNull();
    for (const [key, value] of Object.entries(others)) {
      expect(store.getItem(key)).toBe(value);
    }
  });

  it('keeps the legacy snapshot in place when removal fails or cannot be verified', () => {
    const raw = '{"version":1}';
    const original = createMemoryLocalStorage({ 'dinkr.live.v1': raw });
    const unremovable: StorageLike = {
      getItem: (key) => original.getItem(key),
      setItem: (key, value) => original.setItem(key, value),
      removeItem: () => {
        throw new Error('removal blocked');
      },
    };

    const result = retireLegacyLiveSnapshot(unremovable);
    expect(result.ok).toBe(false);
    expect(original.getItem('dinkr.live.v1')).toBe(raw);

    const lying: StorageLike = {
      getItem: () => raw,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(retireLegacyLiveSnapshot(lying).ok).toBe(false);
  });

  it('preserves an unreadable legacy snapshot under a rescue key before discard without overwriting older copies', () => {
    const first = '{"damaged":1}';
    store = createMemoryLocalStorage({ 'dinkr.live.v1': first });

    expect(preserveUnreadableLegacyLive(store)).toBe(true);
    expect(store.getItem(LEGACY_LIVE_RESCUE_KEY)).toBe(first);
    // Same raw again is idempotent.
    expect(preserveUnreadableLegacyLive(store)).toBe(true);
    expect(store.getItem(LEGACY_LIVE_RESCUE_KEY)).toBe(first);

    const second = '{"damaged":2}';
    store.setItem('dinkr.live.v1', second);
    expect(preserveUnreadableLegacyLive(store)).toBe(true);
    expect(store.getItem(LEGACY_LIVE_RESCUE_KEY)).toBe(first);
    const rescueKeys = Object.keys(store.snapshot()).filter((key) => key.startsWith(LEGACY_LIVE_RESCUE_KEY));
    expect(rescueKeys.length).toBe(2);
    expect(rescueKeys.some((key) => store.getItem(key) === second)).toBe(true);
    expect(store.getItem('dinkr.live.v1')).toBe(second);
  });

  it('reports failure instead of claiming success when the rescue write throws', () => {
    store = createMemoryLocalStorage({ 'dinkr.live.v1': '{"damaged":true}' });
    store.failNextSetKey = LEGACY_LIVE_RESCUE_KEY;
    expect(preserveUnreadableLegacyLive(store)).toBe(false);
    expect(store.getItem(LEGACY_LIVE_RESCUE_KEY)).toBeNull();
    expect(store.getItem('dinkr.live.v1')).toBe('{"damaged":true}');
  });
});
