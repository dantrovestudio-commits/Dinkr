import { beforeEach, describe, expect, it } from 'vitest';
import { CommandState } from '../../src/app/commandState';
import {
  commandFailed,
  commandSucceeded,
  type CommandResult,
} from '../../src/domain/commands/result';
import { createEmptyClubDatabase } from '../../src/domain/defaults';
import type { ClubDatabase } from '../../src/domain/types';
import { CLUB_DB_KEY, saveClubDatabase } from '../../src/storage/clubDb';
import { createMemoryLocalStorage, type MemoryStorage } from './helpers/memoryLocalStorage';

const NOW = '2026-12-16T10:00:00.000Z';

let store: MemoryStorage;

beforeEach(() => {
  store = createMemoryLocalStorage();
});

function persist(db: ClubDatabase, expectedRaw: string | null) {
  return saveClubDatabase(db, store, { expectedRaw });
}

function appendDetail(text: string) {
  return (db: ClubDatabase): CommandResult<string> => {
    const next = {
      ...db,
      settings: { ...db.settings, clubDetails: `${db.settings.clubDetails}${text}`, updatedAt: NOW },
    };
    return commandSucceeded(next, text);
  };
}

function initialized(db: ClubDatabase = createEmptyClubDatabase(NOW)): CommandState {
  store.setItem(CLUB_DB_KEY, JSON.stringify(db));
  return new CommandState({ db, baselineRaw: store.getItem(CLUB_DB_KEY) });
}

function stored(): ClubDatabase {
  return JSON.parse(store.getItem(CLUB_DB_KEY)!) as ClubDatabase;
}

describe('CommandState (pre-M2 hardening)', () => {
  it('executes a stale callback against the latest committed database', () => {
    const state = initialized();
    // Captured before the first command completes; it must not reuse an old snapshot.
    const staleCallback = () => state.run(appendDetail('B'), persist);

    expect(state.run(appendDetail('A'), persist).status).toBe('saved');
    expect(staleCallback().status).toBe('saved');

    expect(state.current()!.db.settings.clubDetails).toBe('AB');
    expect(stored().settings.clubDetails).toBe('AB');
  });

  it('cannot lose either of two overlapping commands', () => {
    const state = initialized();
    state.run(appendDetail('A'), persist);
    state.run(appendDetail('B'), persist);
    state.run(appendDetail('C'), persist);
    expect(state.current()!.db.settings.clubDetails).toBe('ABC');
    expect(stored().settings.clubDetails).toBe('ABC');
  });

  it('does not advance the database or baseline for a failed command', () => {
    const state = initialized();
    const before = state.current();
    const storedBefore = store.getItem(CLUB_DB_KEY);

    const outcome = state.run(
      () => commandFailed([{ path: 'name', message: 'Rejected' }]),
      persist,
    );

    expect(outcome.status).toBe('invalid');
    expect(state.current()).toBe(before);
    expect(store.getItem(CLUB_DB_KEY)).toBe(storedBefore);
  });

  it('does not advance the database or baseline for a failed save', () => {
    const state = initialized();
    const before = state.current();
    const storedBefore = store.getItem(CLUB_DB_KEY);
    store.failNextSetKey = CLUB_DB_KEY;

    const outcome = state.run(appendDetail('X'), persist);

    expect(outcome.status).toBe('save-failed');
    expect(state.current()).toBe(before);
    expect(store.getItem(CLUB_DB_KEY)).toBe(storedBefore);
  });

  it('rejects a stale tab and keeps the newer stored database', () => {
    const state = initialized();
    const newer = createEmptyClubDatabase(NOW);
    newer.settings.clubName = 'Saved by another tab';
    const newerRaw = JSON.stringify(newer);
    store.setItem(CLUB_DB_KEY, newerRaw);

    const outcome = state.run(appendDetail('X'), persist);
    expect(outcome.status).toBe('save-failed');
    if (outcome.status !== 'save-failed') return;
    expect(outcome.code).toBe('concurrent-change');
    expect(store.getItem(CLUB_DB_KEY)).toBe(newerRaw);
    expect(state.current()!.db.settings.clubDetails).toBe('');
  });

  it('keeps the baseline identical to storage after a successful command', () => {
    const state = initialized();
    state.run(appendDetail('A'), persist);
    expect(state.current()!.baselineRaw).toBe(store.getItem(CLUB_DB_KEY));
  });

  it('allows a subsequent valid command after reloading a stale tab', () => {
    const state = initialized();
    const newer = createEmptyClubDatabase(NOW);
    newer.settings.clubName = 'Saved by another tab';
    store.setItem(CLUB_DB_KEY, JSON.stringify(newer));

    expect(state.run(appendDetail('X'), persist).status).toBe('save-failed');

    // Simulate the required reload: adopt exactly what is stored.
    const reloadedDb = JSON.parse(store.getItem(CLUB_DB_KEY)!) as ClubDatabase;
    const reloaded = new CommandState({ db: reloadedDb, baselineRaw: store.getItem(CLUB_DB_KEY) });
    const outcome = reloaded.run(appendDetail('Y'), persist);

    expect(outcome.status).toBe('saved');
    expect(stored().settings.clubDetails).toBe('Y');
    expect(stored().settings.clubName).toBe('Saved by another tab');
  });

  it('updates database and baseline together after restore or recovery', () => {
    const state = initialized();
    const restored = createEmptyClubDatabase(NOW);
    restored.settings.clubName = 'Restored club';
    const restoredRaw = JSON.stringify(restored);
    store.setItem(CLUB_DB_KEY, restoredRaw);

    state.reset({ db: restored, baselineRaw: restoredRaw });
    expect(state.current()).toEqual({ db: restored, baselineRaw: restoredRaw });

    const outcome = state.run(appendDetail('A'), persist);
    expect(outcome.status).toBe('saved');
    expect(stored().settings.clubName).toBe('Restored club');
    expect(state.current()!.baselineRaw).toBe(store.getItem(CLUB_DB_KEY));
  });

  it('treats an unavailable database as an invalid command without persisting', () => {
    const state = new CommandState(null);
    const outcome = state.run(appendDetail('A'), persist);
    expect(outcome.status).toBe('invalid');
    expect(store.getItem(CLUB_DB_KEY)).toBeNull();
  });
});
