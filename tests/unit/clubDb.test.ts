import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyClubDatabase } from '../../src/domain/defaults';
import type { ClubDatabase, Player } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import {
  CLUB_DB_KEY,
  CLUB_RESCUE_KEY,
  LEGACY_FORMAT_ERROR,
  RESTORE_SAFETY_KEY,
  applyClubBackup,
  createClubBackup,
  loadClubState,
  preserveRescueCopy,
  recoverToEmptyClubDatabase,
  saveClubDatabase,
  summarizeClubBackup,
  validateClubBackup,
  type ClubBackupV2,
  type StorageLike,
} from '../../src/storage/clubDb';
import { createMemoryLocalStorage, type MemoryStorage } from './helpers/memoryLocalStorage';

const NOW = '2026-12-16T10:00:00.000Z';

let store: MemoryStorage;

function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  return createMemoryLocalStorage(initial);
}

function makePlayer(id: string, fullName: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    fullName,
    avatarUrl: '',
    phone: '',
    email: '',
    status: 'active',
    divisionId: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001',
    rating: 2.5,
    createdAt: NOW,
    updatedAt: NOW,
    notes: '',
    ...overrides,
  };
}

function dbWithPlayer(...players: Player[]): ClubDatabase {
  const db = createEmptyClubDatabase(NOW);
  db.players = players;
  return db;
}

beforeEach(() => {
  store = memoryStorage();
});

describe('versioned club database storage', () => {
  it('creates and persists a completely empty database on a fresh install', () => {
    const result = loadClubState(store, NOW);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;

    expect(result.source).toBe('new');
    expect(result.persisted).toBe(true);
    expect(result.db.schemaVersion).toBe(2);
    expect(result.db.players).toEqual([]);
    expect(result.db.matches).toEqual([]);
    expect(result.db.events).toEqual([]);
    expect(result.db.ratingApplications).toEqual([]);
    expect(result.db.activityLog).toEqual([]);
    expect(result.db.openPlaySessions).toEqual([]);
    expect(result.db.tournaments).toEqual([]);
    expect(result.db.settings.divisions).toHaveLength(6);
    expect(validateClubDatabase(result.db)).toEqual([]);

    const raw = store.getItem(CLUB_DB_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toEqual(result.db);
    expect(store.getItem(RESTORE_SAFETY_KEY)).toBeNull();
    expect(store.getItem(CLUB_RESCUE_KEY)).toBeNull();

    const reload = loadClubState(store, NOW);
    expect(reload.status).toBe('ok');
    if (reload.status === 'ok') {
      expect(reload.source).toBe('stored');
      expect(reload.db).toEqual(result.db);
    }
  });

  it('leaves every legacy v1 key byte-identical during a fresh load and reload', () => {
    const legacy: Record<string, string> = {
      'dinkr.history.v1': JSON.stringify([{ id: 'legacy', note: 'kept' }]),
      'dinkr.rsvps.v1': JSON.stringify({ e1: true }),
      'dinkr.stats.v1': JSON.stringify({ rating: 4.25, winRate: 0.5, sessions: 10, streak: 2, wins: 5, losses: 5 }),
      'dinkr.live.v1': '{ "version": 1, "damaged-but-untouched": true }',
      'dinkr.import-backup.v1': '{"marker":"old safety copy"}',
    };
    store = memoryStorage(legacy);

    const first = loadClubState(store, NOW);
    expect(first.status).toBe('ok');
    for (const [key, value] of Object.entries(legacy)) {
      expect(store.getItem(key)).toBe(value);
    }
    const second = loadClubState(store, NOW);
    expect(second.status).toBe('ok');
    for (const [key, value] of Object.entries(legacy)) {
      expect(store.getItem(key)).toBe(value);
    }
    expect(store.getItem(CLUB_DB_KEY)).not.toBeNull();
  });

  it('reports a new database that could not yet be persisted without losing state', () => {
    store.failNextSetKey = CLUB_DB_KEY;
    const result = loadClubState(store, NOW);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.source).toBe('new');
    expect(result.persisted).toBe(false);
    expect(result.warning).toMatch(/could not be saved/i);
    expect(store.getItem(CLUB_DB_KEY)).toBeNull();
  });

  it('refuses to open when storage is unavailable', () => {
    const broken: StorageLike = {
      getItem() {
        throw new Error('storage blocked');
      },
      setItem() {
        throw new Error('storage blocked');
      },
      removeItem() {
        throw new Error('storage blocked');
      },
    };
    const result = loadClubState(broken, NOW);
    expect(result.status).toBe('unavailable');
    if (result.status === 'unavailable') expect(result.error).toMatch(/blocked/i);
  });

  it('saves a valid database with read-back verification and rolls back on write failure', () => {
    store = memoryStorage({ [CLUB_DB_KEY]: JSON.stringify(dbWithPlayer(makePlayer('p1', 'Alice')) ) });
    const next = dbWithPlayer(makePlayer('p1', 'Alice Updated'));

    store.failNextSetKey = CLUB_DB_KEY;
    const failed = saveClubDatabase(next, store);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error).toMatch(/previous data was kept/i);
    expect(JSON.parse(store.getItem(CLUB_DB_KEY)!).players[0].fullName).toBe('Alice');

    const ok = saveClubDatabase(next, store);
    expect(ok).toEqual({ ok: true });
    expect(JSON.parse(store.getItem(CLUB_DB_KEY)!).players[0].fullName).toBe('Alice Updated');
  });

  it('rejects saving an invalid database without touching the stored document', () => {
    const before = JSON.stringify(dbWithPlayer(makePlayer('p1', 'Alice')));
    store = memoryStorage({ [CLUB_DB_KEY]: before });
    const invalid = dbWithPlayer(makePlayer('p1', 'Alice', { divisionId: 'missing-division' }));

    const result = saveClubDatabase(invalid, store);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/invalid/i);
    expect(store.getItem(CLUB_DB_KEY)).toBe(before);
  });
});

describe('corrupt data recovery', () => {
  it('preserves raw damaged data in a rescue copy and never overwrites it with empty data', () => {
    const raw = '{"schemaVersion":2, "players": [';
    store = memoryStorage({ [CLUB_DB_KEY]: raw });

    const result = loadClubState(store, NOW);
    expect(result.status).toBe('corrupt');
    if (result.status !== 'corrupt') return;
    expect(result.raw).toBe(raw);
    expect(result.rescueSaved).toBe(true);
    expect(result.rescueKey).toBe(CLUB_RESCUE_KEY);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(store.getItem(CLUB_DB_KEY)).toBe(raw);
    expect(store.getItem(CLUB_RESCUE_KEY)).toBe(raw);
  });

  it('preserves validate-shaped but structurally invalid data as raw text', () => {
    const bad = createEmptyClubDatabase(NOW);
    const broken = JSON.stringify({ ...bad, players: [{ id: 'p1' }] });
    store = memoryStorage({ [CLUB_DB_KEY]: broken });

    const result = loadClubState(store, NOW);
    expect(result.status).toBe('corrupt');
    if (result.status !== 'corrupt') return;
    expect(result.rescueKey).toBe(CLUB_RESCUE_KEY);
    expect(store.getItem(CLUB_RESCUE_KEY)).toBe(broken);
  });

  it('keeps a different older rescue copy instead of overwriting it', () => {
    const older = '{"previous":"rescue"}';
    const raw = 'not json at all';
    store = memoryStorage({ [CLUB_DB_KEY]: raw, [CLUB_RESCUE_KEY]: older });

    const rescue = preserveRescueCopy(raw, store);
    expect(rescue.saved).toBe(true);
    expect(rescue.key).not.toBe(CLUB_RESCUE_KEY);
    expect(rescue.key).toMatch(/^dinkr\.unreadable\.dinkr\.club\.v2\./);
    expect(store.getItem(CLUB_RESCUE_KEY)).toBe(older);
    expect(store.getItem(rescue.key!)).toBe(raw);
  });

  it('disables destructive recovery when a rescue copy cannot be saved', () => {
    const raw = '{"broken":';
    store = memoryStorage({ [CLUB_DB_KEY]: raw });
    store.failNextSetKey = CLUB_RESCUE_KEY;

    const result = loadClubState(store, NOW);
    expect(result.status).toBe('corrupt');
    if (result.status !== 'corrupt') return;
    expect(result.rescueSaved).toBe(false);
    expect(result.rescueKey).toBeNull();
    expect(result.rescueError).toMatch(/quota/i);
    // The simulated failure only fires once; fail the rescue write again
    // when the destructive recovery path is invoked.
    store.failNextSetKey = CLUB_RESCUE_KEY;

    const reset = recoverToEmptyClubDatabase(raw, store, NOW);
    expect(reset.ok).toBe(false);
    expect(store.getItem(CLUB_DB_KEY)).toBe(raw);
    expect(store.getItem(CLUB_RESCUE_KEY)).toBeNull();
  });

  it('recovers to a fresh empty database only when the raw value is unchanged and rescued', () => {
    const raw = '{"broken":';
    store = memoryStorage({ [CLUB_DB_KEY]: raw });

    const stale = recoverToEmptyClubDatabase('{"different":', store, NOW);
    expect(stale.ok).toBe(false);
    expect(store.getItem(CLUB_DB_KEY)).toBe(raw);

    const reset = recoverToEmptyClubDatabase(raw, store, NOW);
    expect(reset.ok).toBe(true);
    expect(reset.rescueKey).toBe(CLUB_RESCUE_KEY);
    expect(reset.db).toBeDefined();
    expect(reset.db!.players).toEqual([]);
    expect(store.getItem(CLUB_RESCUE_KEY)).toBe(raw);
    expect(JSON.parse(store.getItem(CLUB_DB_KEY)!)).toEqual(reset.db);

    const reload = loadClubState(store, NOW);
    expect(reload.status).toBe('ok');
    if (reload.status === 'ok') expect(reload.source).toBe('stored');
  });

  it('refuses to interpret a newer schema version and leaves it untouched', () => {
    const raw = JSON.stringify({ schemaVersion: 3, futureField: true });
    store = memoryStorage({ [CLUB_DB_KEY]: raw });

    const result = loadClubState(store, NOW);
    expect(result.status).toBe('unsupported');
    if (result.status !== 'unsupported') return;
    expect(result.schemaVersion).toBe(3);
    expect(result.raw).toBe(raw);
    expect(store.getItem(CLUB_DB_KEY)).toBe(raw);
    expect(store.getItem(CLUB_RESCUE_KEY)).toBeNull();
    expect(store.getItem(RESTORE_SAFETY_KEY)).toBeNull();
  });
});

describe('format-2 backup envelope and restore', () => {
  function backupFor(db: ClubDatabase): ClubBackupV2 {
    return createClubBackup(db, '2026-12-16T12:30:00.000Z');
  }

  it('creates a versioned format-2 envelope with the complete canonical payload', () => {
    const db = dbWithPlayer(makePlayer('p1', 'Alice'));
    const backup = backupFor(db);
    expect(backup).toMatchObject({
      app: 'Dinkr',
      kind: 'dinkr-backup',
      format: 2,
      schemaVersion: 2,
      exportedAt: '2026-12-16T12:30:00.000Z',
    });
    expect(Object.keys(backup.payload).sort()).toEqual(Object.keys(createEmptyClubDatabase(NOW)).sort());
    expect(backup.payload.players[0].fullName).toBe('Alice');

    // The exported payload is a copy, not a live reference.
    db.players[0].fullName = 'Changed After Export';
    expect(backup.payload.players[0].fullName).toBe('Alice');
  });

  it('refuses to create a backup from an invalid database', () => {
    const invalid = dbWithPlayer(makePlayer('p1', 'Alice', { divisionId: 'nope' }));
    expect(() => createClubBackup(invalid)).toThrow(/invalid club database/i);
  });

  it('validates a backup file without changing any storage', () => {
    const currentRaw = JSON.stringify(dbWithPlayer(makePlayer('p1', 'Current')));
    store = memoryStorage({ [CLUB_DB_KEY]: currentRaw, 'dinkr.history.v1': '[]' });
    const before = store.snapshot();

    const incoming = JSON.stringify(backupFor(dbWithPlayer(makePlayer('p2', 'Incoming'))));
    const check = validateClubBackup(incoming);
    expect(check.ok).toBe(true);
    expect(store.snapshot()).toEqual(before);
  });

  it('rejects format-1 legacy backups with a clear message and changes nothing', () => {
    const legacy = JSON.stringify({
      app: 'Dinkr',
      kind: 'dinkr-backup',
      format: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      data: { 'dinkr.history.v1': [] },
    });
    const currentRaw = JSON.stringify(createEmptyClubDatabase(NOW));
    store = memoryStorage({ [CLUB_DB_KEY]: currentRaw });

    const check = validateClubBackup(legacy);
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.error).toBe(LEGACY_FORMAT_ERROR);
    expect(check.legacyFormat).toBe(true);
    expect(store.getItem(CLUB_DB_KEY)).toBe(currentRaw);
  });

  it('rejects malformed files, wrong envelopes, unsupported versions and damaged payloads', () => {
    const valid = backupFor(dbWithPlayer(makePlayer('p1', 'Alice')));

    expect(validateClubBackup('{nope').ok).toBe(false);
    expect(validateClubBackup('[]').ok).toBe(false);
    expect(validateClubBackup(JSON.stringify({ ...valid, app: 'Other' })).ok).toBe(false);
    expect(validateClubBackup(JSON.stringify({ ...valid, kind: 'other' })).ok).toBe(false);
    expect(validateClubBackup(JSON.stringify({ ...valid, format: 3 })).ok).toBe(false);
    expect(validateClubBackup(JSON.stringify({ ...valid, schemaVersion: 3 })).ok).toBe(false);
    expect(validateClubBackup(JSON.stringify({ ...valid, exportedAt: 'not-a-date' })).ok).toBe(false);
    expect(validateClubBackup(JSON.stringify({ ...valid, payload: null })).ok).toBe(false);

    // Structural damage: player references an unknown division.
    const damagedPayload = dbWithPlayer(makePlayer('p1', 'Alice', { divisionId: 'missing' }));
    const damaged = { ...valid, payload: damagedPayload };
    const damagedCheck = validateClubBackup(JSON.stringify(damaged));
    expect(damagedCheck.ok).toBe(false);
    if (!damagedCheck.ok) expect(damagedCheck.error).toMatch(/unknown division/i);

    // Schema version inside payload mismatches the envelope.
    const wrongPayload = {
      ...valid,
      payload: { ...createEmptyClubDatabase(NOW), schemaVersion: 1 },
    };
    expect(validateClubBackup(JSON.stringify(wrongPayload)).ok).toBe(false);
  });

  it('round-trips a backup with full replacement (never merges records by name)', () => {
    const current = dbWithPlayer(makePlayer('p1', 'Alice'), makePlayer('p2', 'Shared Name'));
    const incoming = dbWithPlayer(makePlayer('p3', 'Shared Name'), makePlayer('p4', 'Bob'));
    store = memoryStorage({ [CLUB_DB_KEY]: JSON.stringify(current) });

    const check = validateClubBackup(JSON.stringify(backupFor(incoming)));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    const applied = applyClubBackup(check.backup, store);
    expect(applied.ok).toBe(true);
    expect(applied.safetyCopyKept).toBe(true);
    expect(applied.db?.players.map((p) => p.id)).toEqual(['p3', 'p4']);
    expect(JSON.parse(store.getItem(CLUB_DB_KEY)!).players.map((p: Player) => p.id)).toEqual(['p3', 'p4']);

    const safety = JSON.parse(store.getItem(RESTORE_SAFETY_KEY)!);
    expect(safety.key).toBe(CLUB_DB_KEY);
    expect(safety.existed).toBe(true);
    expect(JSON.parse(safety.raw).players.map((p: Player) => p.id)).toEqual(['p1', 'p2']);
  });

  it('restores an empty backup over existing records and records that no previous DB existed', () => {
    store = memoryStorage();
    const check = validateClubBackup(JSON.stringify(backupFor(createEmptyClubDatabase(NOW))));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(summarizeClubBackup(check.backup).isEmpty).toBe(true);
    expect(summarizeClubBackup(check.backup).parts).toEqual([]);

    const applied = applyClubBackup(check.backup, store);
    expect(applied.ok).toBe(true);
    const safety = JSON.parse(store.getItem(RESTORE_SAFETY_KEY)!);
    expect(safety.existed).toBe(false);
    expect(safety.raw).toBeNull();
    expect(JSON.parse(store.getItem(CLUB_DB_KEY)!).players).toEqual([]);
  });

  it('rolls back to the exact previous document when the replacement write fails', () => {
    const previousRaw = JSON.stringify(dbWithPlayer(makePlayer('p1', 'Original')));
    store = memoryStorage({ [CLUB_DB_KEY]: previousRaw });

    const check = validateClubBackup(JSON.stringify(backupFor(dbWithPlayer(makePlayer('p2', 'Replacement')))));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    store.failNextSetKey = CLUB_DB_KEY;
    const applied = applyClubBackup(check.backup, store);
    expect(applied.ok).toBe(false);
    expect(applied.rolledBack).toBe(true);
    expect(applied.safetyCopyKept).toBe(true);
    expect(applied.error).toMatch(/previous club database was put back/i);
    expect(store.getItem(CLUB_DB_KEY)).toBe(previousRaw);
    expect(store.getItem(RESTORE_SAFETY_KEY)).not.toBeNull();
  });

  it('refuses to proceed when the safety copy cannot be verified, changing nothing', () => {
    const previousRaw = JSON.stringify(dbWithPlayer(makePlayer('p1', 'Original')));
    store = memoryStorage({ [CLUB_DB_KEY]: previousRaw, [RESTORE_SAFETY_KEY]: '{"old":"safety"}' });

    const check = validateClubBackup(JSON.stringify(backupFor(dbWithPlayer(makePlayer('p2', 'Replacement')))));
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    store.failNextSetKey = RESTORE_SAFETY_KEY;
    const applied = applyClubBackup(check.backup, store);
    expect(applied.ok).toBe(false);
    expect(applied.safetyCopyKept).toBe(false);
    expect(applied.error).toMatch(/safety copy/i);
    expect(store.getItem(CLUB_DB_KEY)).toBe(previousRaw);
    expect(store.getItem(RESTORE_SAFETY_KEY)).toBe('{"old":"safety"}');
  });

  it('never touches legacy v1 keys during restore', () => {
    const legacyRaw = '{"untouched":true}';
    store = memoryStorage({
      [CLUB_DB_KEY]: JSON.stringify(createEmptyClubDatabase(NOW)),
      'dinkr.history.v1': legacyRaw,
      'dinkr.rsvps.v1': legacyRaw,
      'dinkr.stats.v1': legacyRaw,
      'dinkr.live.v1': legacyRaw,
      'dinkr.import-backup.v1': legacyRaw,
    });

    const check = validateClubBackup(JSON.stringify(backupFor(dbWithPlayer(makePlayer('p1', 'Alice')))));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const applied = applyClubBackup(check.backup, store);
    expect(applied.ok).toBe(true);
    for (const key of ['dinkr.history.v1', 'dinkr.rsvps.v1', 'dinkr.stats.v1', 'dinkr.live.v1', 'dinkr.import-backup.v1']) {
      expect(store.getItem(key)).toBe(legacyRaw);
    }
  });

  it('summarizes backup contents for the restore confirmation', () => {
    const backup = backupFor(dbWithPlayer(makePlayer('p1', 'Alice'), makePlayer('p2', 'Bob')));
    const summary = summarizeClubBackup(backup);
    expect(summary.isEmpty).toBe(false);
    expect(summary.counts.players).toBe(2);
    expect(summary.parts).toContain('2 players');
    expect(Number.isNaN(Date.parse(summary.exportedAt))).toBe(false);
    expect(summary.exportedAtLabel.length).toBeGreaterThan(0);
  });

  it('refuses applying a tampered backup object passed directly', () => {
    const valid = backupFor(createEmptyClubDatabase(NOW));
    const tampered = { ...valid, payload: { ...valid.payload, schemaVersion: 1 } } as unknown as ClubBackupV2;
    const before = store.snapshot();
    const applied = applyClubBackup(tampered, store);
    expect(applied.ok).toBe(false);
    expect(store.snapshot()).toEqual(before);
  });
});
