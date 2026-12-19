import { describe, expect, it } from 'vitest';
import { migrateClubDatabaseV2ToV3, migrateIfNeeded } from '../../src/domain/migration';
import { CLUB_DB_KEY, loadClubState, validateClubBackup } from '../../src/storage/clubDb';
import { validateClubDatabase } from '../../src/domain/validation';
import { addBaseline, addMatch, addPlayer, freshDb } from './helpers/playerFixtures';
import { createMemoryLocalStorage, type MemoryStorage } from './helpers/memoryLocalStorage';

const NOW = '2026-12-16T10:00:00.000Z';

/** A realistic schema-2 document: no v3 fields, null formula versions. */
function v2Document(): Record<string, unknown> {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alice' });
  addPlayer(db, 'p2', { fullName: 'Bob' });
  addBaseline(db, 'p1', 2.5);
  addBaseline(db, 'p2', 2.5);
  addMatch(db, { id: 'm1', sideA: ['p1'], sideB: ['p2'], eligible: true, completedAt: '2026-12-16T09:00:00.000Z' });
  const clone = JSON.parse(JSON.stringify(db)) as Record<string, unknown> & {
    matches: Array<Record<string, unknown>>;
    matchResultVersions: Array<Record<string, unknown>>;
    ratingApplications: Array<Record<string, unknown>>;
  };
  clone.schemaVersion = 2;
  delete clone.openPlaySeries;
  delete clone.guests;
  for (const match of clone.matches) {
    for (const key of [
      'ratingParameters',
      'scheduledStartAt',
      'resultKind',
      'administrativeReason',
      'administrativeActor',
      'locked',
      'assignmentOrigin',
      'overrideReason',
      'reviewRequired',
      'reviewReason',
    ]) {
      delete match[key];
    }
  }
  for (const version of clone.matchResultVersions) {
    delete version.resultKind;
    delete version.administrativeReason;
    delete version.administrativeActor;
  }
  for (const application of clone.ratingApplications) {
    for (const key of [
      'matchCategory',
      'calculationParameters',
      'sourceResultVersion',
      'supersededBy',
      'supersededAt',
      'supersededReason',
      'administrator',
      'replacesApplicationId',
      'replayBatchId',
    ]) {
      delete application[key];
    }
    application.parameterVersion = null;
    application.formulaVersion = null;
  }
  return clone;
}

describe('schema v2 -> v3 migration (BK-2)', () => {
  it('migrates a valid v2 document without dropping records', () => {
    const source = v2Document();
    const result = migrateClubDatabaseV2ToV3(source);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.db.schemaVersion).toBe(3);
    expect(result.db.players.map((player) => player.id)).toEqual(['p1', 'p2']);
    expect(result.db.matches).toHaveLength(1);
    expect(result.db.matchResultVersions).toHaveLength(1);
    expect(result.db.ratingApplications).toHaveLength(2);
    expect(result.db.openPlaySeries).toEqual([]);
    expect(result.db.guests).toEqual([]);
    expect(validateClubDatabase(result.db, { verifyHistoryContinuity: true })).toEqual([]);

    const match = result.db.matches[0];
    expect(match.resultKind).toBe('played');
    expect(match.ratingParameters).toMatchObject({
      startingRating: 2.5,
      minimumRating: 2.0,
      kFactor: 0.06,
      marginMultiplier: 0.5,
      expectedOutcomeDivisor: 0.35,
      maximumRatingChange: 0.15,
      formulaVersion: 'dinkr-rating-v1',
    });
    expect(result.db.matchResultVersions[0].resultKind).toBe('played');
    expect(result.db.ratingApplications[0]).toMatchObject({
      matchCategory: null,
      parameterVersion: 'dinkr-rating-v1',
      formulaVersion: 'dinkr-rating-v1',
      sourceResultVersion: null,
    });
    // Source object is untouched.
    expect(source.schemaVersion).toBe(2);
  });

  it('is pure and deterministic', () => {
    const source = v2Document();
    const one = migrateClubDatabaseV2ToV3(source);
    const two = migrateClubDatabaseV2ToV3(source);
    expect(JSON.stringify(one)).toBe(JSON.stringify(two));
  });

  it('accepts an already-current document and rejects unknown versions', () => {
    const current = migrateIfNeeded(freshDb());
    expect(current.ok).toBe(true);

    const legacy = migrateClubDatabaseV2ToV3({ schemaVersion: 1, players: [] });
    expect(legacy.ok).toBe(false);
    if (!legacy.ok) expect(legacy.issues[0].message).toMatch(/Cannot migrate schema version 1/);

    const malformed = migrateClubDatabaseV2ToV3({ schemaVersion: 2, settings: {}, players: [] });
    expect(malformed.ok).toBe(false);
  });

  it('rejects v2 data that cannot produce a valid v3 database', () => {
    const source = v2Document();
    (source.events as unknown[]).push({ id: 'broken' });
    const result = migrateClubDatabaseV2ToV3(source);
    expect(result.ok).toBe(false);
  });
});

describe('storage migration', () => {
  it('loads a stored v2 document, migrates it in memory and persists v3 once', () => {
    const v2Raw = JSON.stringify(v2Document());
    const store = createMemoryLocalStorage({ [CLUB_DB_KEY]: v2Raw });
    const loaded = loadClubState(store, NOW);
    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.source).toBe('stored');
    expect(loaded.persisted).toBe(true);
    expect(loaded.db.schemaVersion).toBe(3);
    expect(JSON.parse(store.getItem(CLUB_DB_KEY)!).schemaVersion).toBe(3);
    // A reload is a normal v3 read.
    const reload = loadClubState(store, NOW);
    expect(reload.status).toBe('ok');
    if (reload.status === 'ok') expect(reload.source).toBe('stored');
  });

  it('leaves the stored document untouched when the migrated write fails', () => {
    const v2Raw = JSON.stringify(v2Document());
    const inner: MemoryStorage = createMemoryLocalStorage({ [CLUB_DB_KEY]: v2Raw });
    const failing = {
      getItem: (key: string) => inner.getItem(key),
      removeItem: (key: string) => inner.removeItem(key),
      setItem: () => {
        throw new Error('Quota exceeded');
      },
    };
    const loaded = loadClubState(failing, NOW);
    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') return;
    expect(loaded.persisted).toBe(false);
    expect(loaded.warning).toMatch(/could not be saved/);
    expect(loaded.db.schemaVersion).toBe(3);
    expect(inner.getItem(CLUB_DB_KEY)).toBe(v2Raw);
  });

  it('keeps unreadable v2 data untouched with a rescue copy', () => {
    const raw = JSON.stringify({ ...v2Document(), matches: 'not-an-array' });
    const store = createMemoryLocalStorage({ [CLUB_DB_KEY]: raw });
    const loaded = loadClubState(store, NOW);
    expect(loaded.status).toBe('corrupt');
    expect(store.getItem(CLUB_DB_KEY)).toBe(raw);
  });

  it('validates and migrates a selected v2 backup in memory only', () => {
    const backupText = JSON.stringify({
      app: 'Dinkr',
      kind: 'dinkr-backup',
      format: 2,
      schemaVersion: 2,
      exportedAt: '2026-12-16T12:00:00.000Z',
      payload: v2Document(),
    });
    const check = validateClubBackup(backupText);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.migratedFrom).toBe(2);
    expect(check.backup.schemaVersion).toBe(3);
    expect(check.backup.payload.schemaVersion).toBe(3);
    expect(check.backup.payload.players).toHaveLength(2);
    // The source text is unchanged (read-only input).
    expect(JSON.parse(backupText).schemaVersion).toBe(2);
  });

  it('rejects a damaged v2 backup without producing a payload', () => {
    const backupText = JSON.stringify({
      app: 'Dinkr',
      kind: 'dinkr-backup',
      format: 2,
      schemaVersion: 2,
      exportedAt: '2026-12-16T12:00:00.000Z',
      payload: { ...v2Document(), players: [{ id: 'x' }] },
    });
    const check = validateClubBackup(backupText);
    expect(check.ok).toBe(false);
  });
});



