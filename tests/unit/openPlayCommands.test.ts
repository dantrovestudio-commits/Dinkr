import { beforeEach, describe, expect, it } from 'vitest';
import {
  createOpenPlaySession,
  setOpenPlaySessionPaused,
  setOpenPlaySessionStatus,
  updateOpenPlaySession,
  type OpenPlaySessionInput,
} from '../../src/domain/commands/openPlay';
import { createMatch, startMatch } from '../../src/domain/commands/matches';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { isSessionPaused } from '../../src/domain/openPlayState';
import { deriveSessionDetail, deriveSessionList } from '../../src/domain/projections/sessionBoard';
import type { ClubDatabase, ScoringConfig } from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { applyClubBackup, createClubBackup, validateClubBackup } from '../../src/storage/clubDb';
import { createMemoryLocalStorage } from './helpers/memoryLocalStorage';
import { addPlayer, freshDb } from './helpers/playerFixtures';

const NOW = '2026-12-17T10:00:00.000Z';
const SCORING: ScoringConfig = { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 };
let counter: number;

beforeEach(() => {
  counter = 0;
});

function ctx(): CommandContext {
  return { now: NOW, createId: () => `id-${++counter}` };
}

function ok<T>(result: CommandResult<T>): Extract<CommandResult<T>, { ok: true }> {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
  return result;
}

function dbWithFacilities(): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alex Rivera' });
  addPlayer(db, 'p2', { fullName: 'Maya Chen' });
  addPlayer(db, 'p3', { fullName: 'Inactive Player', status: 'inactive' });
  db.venues.push(
    { id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'v2', name: 'Northside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c3', venueId: 'v2', name: 'North Court', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1', 'v2'];
  db.settings.courtIds = ['c1', 'c2', 'c3'];
  return db;
}

function input(overrides: Partial<OpenPlaySessionInput> = {}): OpenPlaySessionInput {
  return {
    name: 'Wednesday Open Play',
    date: '2026-12-17',
    startTime: '18:00',
    endTime: '20:00',
    venueId: 'v1',
    courtIds: ['c1', 'c2'],
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: 6,
    scoring: SCORING,
    notes: 'Club night',
    ...overrides,
  };
}

function withRoster(db: ClubDatabase, sessionId: string, playerIds: string[]): ClubDatabase {
  return {
    ...db,
    sessionParticipants: [
      ...db.sessionParticipants,
      ...playerIds.map((playerId) => ({
        id: `roster-${sessionId}-${playerId}`,
        sessionId,
        playerId,
        status: 'present' as const,
        arrivedAt: NOW,
        lastAvailableAt: NOW,
        departedAt: null,
        notes: '',
        createdAt: NOW,
        updatedAt: NOW,
      })),
    ],
  };
}

describe('Open Play session commands (M5.1)', () => {
  it('creates a planned one-time session with courts, scoring snapshot and rostered participants', () => {
    const result = ok(
      createOpenPlaySession(dbWithFacilities(), { ...input(), rosterPlayerIds: ['p1', 'p2'] }, ctx()),
    );
    const session = result.db.openPlaySessions[0];
    expect(session).toMatchObject({
      id: result.value,
      name: 'Wednesday Open Play',
      date: '2026-12-17',
      startTime: '18:00',
      endTime: '20:00',
      venueId: 'v1',
      courtIds: ['c1', 'c2'],
      format: 'doubles',
      maxGamesPerPlayer: 6,
      scoringSnapshot: SCORING,
      status: 'planned',
    });
    expect(result.db.sessionParticipants).toHaveLength(2);
    expect(result.db.sessionParticipants.every((p) => p.status === 'rostered')).toBe(true);
    expect(result.db.activityLog.at(-1)?.action).toBe('session.create');
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('allows a session without a venue or courts', () => {
    const result = ok(createOpenPlaySession(dbWithFacilities(), input({ venueId: null, courtIds: [] }), ctx()));
    expect(result.db.openPlaySessions[0]).toMatchObject({ venueId: null, courtIds: [] });
  });

  it('rejects invalid fields, references, duplicates and explicit scoring', () => {
    const db = dbWithFacilities();
    const rejects = (overrides: Partial<OpenPlaySessionInput>, roster?: string[]) =>
      createOpenPlaySession(db, { ...input(overrides), rosterPlayerIds: roster }, ctx()).ok;

    expect(rejects({ name: '   ' })).toBe(false);
    expect(rejects({ date: '2026-02-30' })).toBe(false);
    expect(rejects({ startTime: '25:00' })).toBe(false);
    expect(rejects({ endTime: '9:00' })).toBe(false);
    expect(rejects({ venueId: 'missing' })).toBe(false);
    expect(rejects({ courtIds: ['c1', 'missing'] })).toBe(false);
    expect(rejects({ courtIds: ['c1', 'c1'] })).toBe(false);
    expect(rejects({ courtIds: ['c3'] })).toBe(false);
    expect(rejects({ venueId: null })).toBe(false);
    expect(rejects({ scoring: { ...SCORING, targetScore: 0 } })).toBe(false);
    expect(rejects({ scoring: { ...SCORING, bestOf: 2 } })).toBe(false);
    expect(rejects({}, ['p1', 'p1'])).toBe(false);
    expect(rejects({}, ['p3'])).toBe(false);
    expect(rejects({}, ['missing'])).toBe(false);
  });

  it('edits a planned session without touching its roster or matches', () => {
    const created = ok(createOpenPlaySession(dbWithFacilities(), { ...input(), rosterPlayerIds: ['p1'] }, ctx()));
    const participantIds = created.db.sessionParticipants.map((p) => p.id);

    const updated = ok(
      updateOpenPlaySession(
        created.db,
        { ...input({ name: 'Renamed session', courtIds: ['c1'] }), sessionId: created.value },
        ctx(),
      ),
    );
    expect(updated.db.openPlaySessions[0]).toMatchObject({ name: 'Renamed session', courtIds: ['c1'], status: 'planned' });
    expect(updated.db.sessionParticipants.map((p) => p.id)).toEqual(participantIds);
    expect(updated.db.activityLog.at(-1)?.action).toBe('session.update');
    expect(validateClubDatabase(updated.db)).toEqual([]);
  });

  it('keeps the four documented statuses with valid transitions', () => {
    const created = ok(createOpenPlaySession(dbWithFacilities(), input(), ctx()));
    const id = created.value;

    const active = ok(setOpenPlaySessionStatus(created.db, { sessionId: id, status: 'active' }, ctx()));
    expect(active.db.openPlaySessions[0].status).toBe('active');
    expect(setOpenPlaySessionStatus(active.db, { sessionId: id, status: 'planned' }, ctx()).ok).toBe(false);

    const completed = ok(setOpenPlaySessionStatus(active.db, { sessionId: id, status: 'completed' }, ctx()));
    expect(completed.db.openPlaySessions[0].status).toBe('completed');
    expect(setOpenPlaySessionStatus(completed.db, { sessionId: id, status: 'active' }, ctx()).ok).toBe(false);
    expect(updateOpenPlaySession(completed.db, { ...input(), sessionId: id }, ctx()).ok).toBe(false);

    const cancelled = ok(setOpenPlaySessionStatus(created.db, { sessionId: id, status: 'cancelled' }, ctx()));
    expect(cancelled.db.openPlaySessions[0].status).toBe('cancelled');
  });

  it('blocks completion while session matches are live or scheduled', () => {
    const created = ok(createOpenPlaySession(dbWithFacilities(), input(), ctx()));
    const active = ok(setOpenPlaySessionStatus(created.db, { sessionId: created.value, status: 'active' }, ctx()));
    const match = ok(
      createMatch(active.db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()),
    );
    const scheduled: ClubDatabase = withRoster(
      {
        ...match.db,
        matches: match.db.matches.map((m) => (m.id === match.value ? { ...m, sessionId: created.value, category: "open-play" as const } : m)),
      },
      created.value,
      ['p1', 'p2'],
    );
    expect(setOpenPlaySessionStatus(scheduled, { sessionId: created.value, status: 'completed' }, ctx()).ok).toBe(false);

    const live = ok(startMatch(scheduled, { matchId: match.value, firstServer: 'A' }, ctx()));
    expect(setOpenPlaySessionStatus(live.db, { sessionId: created.value, status: 'completed' }, ctx()).ok).toBe(false);
    expect(setOpenPlaySessionStatus(live.db, { sessionId: created.value, status: 'cancelled' }, ctx()).ok).toBe(false);
  });

  it('pauses and resumes an active session without touching matches or live snapshots', () => {
    const created = ok(createOpenPlaySession(dbWithFacilities(), input(), ctx()));
    const active = ok(setOpenPlaySessionStatus(created.db, { sessionId: created.value, status: 'active' }, ctx()));
    expect(setOpenPlaySessionPaused(created.db, { sessionId: created.value, paused: true }, ctx()).ok).toBe(false);

    const match = ok(
      createMatch(active.db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()),
    );
    const withSession: ClubDatabase = withRoster(
      {
        ...match.db,
        matches: match.db.matches.map((m) => (m.id === match.value ? { ...m, sessionId: created.value, category: "open-play" as const } : m)),
      },
      created.value,
      ['p1', 'p2'],
    );
    const live = ok(startMatch(withSession, { matchId: match.value, firstServer: 'A' }, ctx()));

    const paused = ok(setOpenPlaySessionPaused(live.db, { sessionId: created.value, paused: true }, ctx()));
    expect(isSessionPaused(paused.db, created.value)).toBe(true);
    expect(JSON.stringify(paused.db.matches)).toBe(JSON.stringify(live.db.matches));
    expect(JSON.stringify(paused.db.liveMatchSnapshots)).toBe(JSON.stringify(live.db.liveMatchSnapshots));
    expect(paused.db.activityLog.at(-1)?.action).toBe('session.pause');
    expect(validateClubDatabase(paused.db)).toEqual([]);

    expect(ok(setOpenPlaySessionPaused(paused.db, { sessionId: created.value, paused: true }, ctx())).db).toBe(paused.db);
    const resumed = ok(setOpenPlaySessionPaused(paused.db, { sessionId: created.value, paused: false }, ctx()));
    expect(isSessionPaused(resumed.db, created.value)).toBe(false);
    expect(resumed.db.activityLog.at(-1)?.action).toBe('session.resume');
  });

  it('blocks starting a match while its session is paused', () => {
    const created = ok(createOpenPlaySession(dbWithFacilities(), input(), ctx()));
    const active = ok(setOpenPlaySessionStatus(created.db, { sessionId: created.value, status: 'active' }, ctx()));
    const paused = ok(setOpenPlaySessionPaused(active.db, { sessionId: created.value, paused: true }, ctx()));
    const match = ok(
      createMatch(paused.db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()),
    );
    const withSession: ClubDatabase = withRoster(
      {
        ...match.db,
        matches: match.db.matches.map((m) => (m.id === match.value ? { ...m, sessionId: created.value, category: "open-play" as const } : m)),
      },
      created.value,
      ['p1', 'p2'],
    );
    const outcome = startMatch(withSession, { matchId: match.value, firstServer: 'A' }, ctx());
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0].message).toMatch(/paused/);
    expect(withSession.liveMatchSnapshots).toEqual([]);
  });

  it('preserves pause state across backup and restore', () => {
    const created = ok(createOpenPlaySession(dbWithFacilities(), input(), ctx()));
    const active = ok(setOpenPlaySessionStatus(created.db, { sessionId: created.value, status: 'active' }, ctx()));
    const paused = ok(setOpenPlaySessionPaused(active.db, { sessionId: created.value, paused: true }, ctx()));

    const backup = createClubBackup(paused.db, '2026-12-17T12:00:00.000Z');
    const check = validateClubBackup(JSON.stringify(backup));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const target = createMemoryLocalStorage();
    const applied = applyClubBackup(check.backup, target);
    expect(applied.ok).toBe(true);
    expect(isSessionPaused(applied.db!, created.value)).toBe(true);
  });

  it('allows multiple Active sessions', () => {
    const first = ok(createOpenPlaySession(dbWithFacilities(), input({ name: 'Morning' }), ctx()));
    const second = ok(createOpenPlaySession(first.db, input({ name: 'Evening', courtIds: ['c1'] }), ctx()));
    const activeFirst = ok(setOpenPlaySessionStatus(second.db, { sessionId: first.value, status: 'active' }, ctx()));
    const activeBoth = ok(setOpenPlaySessionStatus(activeFirst.db, { sessionId: second.value, status: 'active' }, ctx()));
    expect(activeBoth.db.openPlaySessions.filter((s) => s.status === 'active')).toHaveLength(2);
  });
});

describe('Open Play session board projection (M5.1)', () => {
  it('lists sessions by status then date with real counts and pause state', () => {
    const db = dbWithFacilities();
    const planned = ok(createOpenPlaySession(db, input({ name: 'Planned', date: '2026-12-20' }), ctx()));
    const active = ok(
      createOpenPlaySession(planned.db, { ...input({ name: 'Active', date: '2026-12-18' }), rosterPlayerIds: ['p1', 'p2'] }, ctx()),
    );
    const started = ok(setOpenPlaySessionStatus(active.db, { sessionId: active.value, status: 'active' }, ctx()));
    const paused = ok(setOpenPlaySessionPaused(started.db, { sessionId: active.value, paused: true }, ctx()));

    const rows = deriveSessionList(paused.db);
    expect(rows.map((row) => row.session.name)).toEqual(['Active', 'Planned']);
    expect(rows[0]).toMatchObject({ paused: true, participantCount: 2 });
    expect(rows[1]).toMatchObject({ paused: false, participantCount: 0 });
  });

  it('returns a detailed view or null for an unknown session', () => {
    const created = ok(
      createOpenPlaySession(dbWithFacilities(), { ...input(), rosterPlayerIds: ['p1'] }, ctx()),
    );
    const detail = deriveSessionDetail(created.db, created.value)!;
    expect(detail.session.id).toBe(created.value);
    expect(detail.courts.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(detail.participants[0].playerName).toBe('Alex Rivera');
    expect(detail.matches).toEqual({ scheduled: 0, inProgress: 0, completed: 0, void: 0 });
    expect(deriveSessionDetail(created.db, 'missing')).toBeNull();
  });
});
