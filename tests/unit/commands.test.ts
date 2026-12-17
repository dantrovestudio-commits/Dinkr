import { describe, expect, it, vi } from 'vitest';
import { executeClubCommand } from '../../src/app/executeCommand';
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

function freshDb(): ClubDatabase {
  return createEmptyClubDatabase(NOW);
}

function renameClub(name: string) {
  return (current: ClubDatabase): CommandResult<string> => {
    if (!name.trim()) {
      return commandFailed([{ path: 'name', message: 'Club name is required.' }]);
    }
    return commandSucceeded(
      { ...current, settings: { ...current.settings, clubName: name, updatedAt: NOW } },
      name,
    );
  };
}

describe('executeClubCommand (M0)', () => {
  it('persists a valid next database before publishing it', () => {
    const current = { db: freshDb(), baselineRaw: 'baseline' };
    const persist = vi.fn(() => ({ ok: true as const }));

    const executed = executeClubCommand(current, renameClub('Dinkr Club'), persist);

    expect(executed.outcome).toEqual({ status: 'saved', value: 'Dinkr Club' });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(
      expect.objectContaining({ settings: expect.objectContaining({ clubName: 'Dinkr Club' }) }),
      'baseline',
    );
    expect(executed.next?.baselineRaw).toBe(JSON.stringify(executed.next!.db));
    // The caller's database is untouched.
    expect(current.db.settings.clubName).toBe('');
  });

  it('returns validation issues and never persists an invalid command result', () => {
    const persist = vi.fn(() => ({ ok: true as const }));
    const executed = executeClubCommand({ db: freshDb(), baselineRaw: null }, renameClub('   '), persist);

    expect(executed.outcome.status).toBe('invalid');
    if (executed.outcome.status !== 'invalid') return;
    expect(executed.outcome.issues[0]).toEqual({ path: 'name', message: 'Club name is required.' });
    expect(persist).not.toHaveBeenCalled();
    expect(executed.next).toBeUndefined();
  });

  it('re-validates the complete database and refuses an invalid next database', () => {
    const persist = vi.fn(() => ({ ok: true as const }));
    const broken = (current: ClubDatabase): CommandResult => {
      const next = {
        ...current,
        settings: { ...current.settings, minimumRating: 9, defaultStartingRating: 9 },
      };
      // minimumRating 9 exceeds ratingParameters.startingRating 2.5.
      return commandSucceeded(next, undefined);
    };

    const executed = executeClubCommand({ db: freshDb(), baselineRaw: null }, broken, persist);
    expect(executed.outcome.status).toBe('invalid');
    expect(persist).not.toHaveBeenCalled();
    expect(executed.next).toBeUndefined();
  });

  it('does not publish or report success when persistence fails', () => {
    const persist = vi.fn(() => ({ ok: false as const, error: 'Quota exceeded', code: 'storage' }));
    const executed = executeClubCommand({ db: freshDb(), baselineRaw: null }, renameClub('Dinkr Club'), persist);

    expect(executed.outcome).toEqual({ status: 'save-failed', error: 'Quota exceeded', code: 'storage' });
    expect(executed.next).toBeUndefined();
  });

  it('treats a command that returns the same database reference as a no-op', () => {
    const db = freshDb();
    const persist = vi.fn(() => ({ ok: true as const }));
    const noop = (current: ClubDatabase): CommandResult => commandSucceeded(current, undefined);

    const executed = executeClubCommand({ db, baselineRaw: 'b' }, noop, persist);
    expect(executed.outcome.status).toBe('unchanged');
    expect(persist).not.toHaveBeenCalled();
    expect(executed.next).toBeUndefined();
  });

  it('surfaces the expected-raw concurrency refusal and preserves the newer stored data', () => {
    const store: MemoryStorage = createMemoryLocalStorage();
    const newer = JSON.stringify(freshDb());
    store.setItem(CLUB_DB_KEY, newer);

    const executed = executeClubCommand(
      { db: freshDb(), baselineRaw: 'the-raw-value-from-an-older-load' },
      renameClub('Dinkr Club'),
      (db, expectedRaw) => saveClubDatabase(db, store, { expectedRaw }),
    );

    expect(executed.outcome.status).toBe('save-failed');
    if (executed.outcome.status !== 'save-failed') return;
    expect(executed.outcome.code).toBe('concurrent-change');
    expect(executed.outcome.error).toMatch(/Another Dinkr tab changed the club database/);
    expect(store.getItem(CLUB_DB_KEY)).toBe(newer);
  });
});
