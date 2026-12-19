import { beforeEach, describe, expect, it } from 'vitest';
import {
  ATTENDANCE_STATUSES,
  addSessionParticipant,
  allowedAttendanceTransitions,
  attendanceTransitionRequiresReason,
  setSessionParticipantStatus,
} from '../../src/domain/commands/attendance';
import { createMatch, startMatch } from '../../src/domain/commands/matches';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import type {
  ClubDatabase,
  OpenPlaySession,
  ScoringConfig,
  SessionParticipant,
  SessionParticipantStatus,
} from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
import { addBaseline, addMatch, addMatchApplication, addPlayer, freshDb } from './helpers/playerFixtures';

const NOW = '2026-12-17T10:00:00.000Z';
const EARLIER = '2026-12-16T09:00:00.000Z';
const SCORING: ScoringConfig = { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 };
let counter: number;

beforeEach(() => {
  counter = 0;
});

function ctx(): CommandContext {
  return { now: NOW, createId: () => `id-${++counter}` };
}

function ok<T>(result: CommandResult<T>): Extract<CommandResult<T>, { ok: true }> {
  expect(result.ok, result.ok ? '' : result.issues.map((i) => `${i.path}: ${i.message}`).join('; ')).toBe(true);
  if (!result.ok) throw new Error(result.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
  return result;
}

function addSession(db: ClubDatabase, id: string, status: OpenPlaySession['status'] = 'active') {
  const session: OpenPlaySession = {
    id,
    name: `Session ${id}`,
    date: '2026-12-17',
    startTime: '18:00',
    endTime: null,
    venueId: null,
    courtIds: [],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: null,
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    status,
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  db.openPlaySessions.push(session);
  return session;
}

function addParticipant(
  db: ClubDatabase,
  id: string,
  sessionId: string,
  playerId: string,
  status: SessionParticipantStatus = 'rostered',
): SessionParticipant {
  const onSite = status === 'present' || status === 'late' || status === 'sitting-out' || status === 'departed';
  const participant: SessionParticipant = {
    id,
    sessionId,
    playerId,
    status,
    arrivedAt: onSite ? EARLIER : null,
    lastAvailableAt: status === 'present' || status === 'late' || status === 'sitting-out' ? EARLIER : null,
    departedAt: status === 'departed' ? EARLIER : null,
    notes: '',
    createdAt: EARLIER,
    updatedAt: EARLIER,
  };
  db.sessionParticipants.push(participant);
  return participant;
}

function baseDb(): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1', { fullName: 'Alex Rivera' });
  addPlayer(db, 'p2', { fullName: 'Maya Chen' });
  addPlayer(db, 'p3', { fullName: 'Inactive Player', status: 'inactive' });
  addSession(db, 's1', 'active');
  addSession(db, 's2', 'active');
  return db;
}

describe('attendance commands (M5.2.1)', () => {
  it('adds an eligible player to a session roster as rostered with audit refs', () => {
    const result = ok(addSessionParticipant(baseDb(), { sessionId: 's1', playerId: 'p1' }, ctx()));
    const participant = result.db.sessionParticipants[0];
    expect(participant).toMatchObject({
      id: result.value,
      sessionId: 's1',
      playerId: 'p1',
      status: 'rostered',
      arrivedAt: null,
      lastAvailableAt: null,
      departedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(result.db.activityLog.at(-1)).toMatchObject({
      action: 'attendance.add',
      entityType: 'session-participant',
      entityId: result.value,
      timestamp: NOW,
      beforeRef: null,
      afterRef: 'rostered',
    });
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('rejects duplicate roster entries, including previously removed participants', () => {
    const added = ok(addSessionParticipant(baseDb(), { sessionId: 's1', playerId: 'p1' }, ctx()));
    expect(addSessionParticipant(added.db, { sessionId: 's1', playerId: 'p1' }, ctx()).ok).toBe(false);

    const removed = ok(
      setSessionParticipantStatus(added.db, { participantId: added.value, status: 'removed' }, ctx()),
    );
    const duplicate = addSessionParticipant(removed.db, { sessionId: 's1', playerId: 'p1' }, ctx());
    expect(duplicate.ok).toBe(false);
    if (duplicate.ok) return;
    expect(duplicate.issues[0].message).toMatch(/already on this roster/);
  });

  it('rejects unknown sessions and players, inactive players, and closed sessions', () => {
    const db = baseDb();
    expect(addSessionParticipant(db, { sessionId: 'missing', playerId: 'p1' }, ctx()).ok).toBe(false);
    expect(addSessionParticipant(db, { sessionId: 's1', playerId: 'missing' }, ctx()).ok).toBe(false);
    expect(addSessionParticipant(db, { sessionId: 's1', playerId: 'p3' }, ctx()).ok).toBe(false);

    const completed = baseDb();
    completed.openPlaySessions[0].status = 'completed';
    expect(addSessionParticipant(completed, { sessionId: 's1', playerId: 'p1' }, ctx()).ok).toBe(false);
  });

  it('accepts every allowed transition and rejects every other pair', () => {
    for (const from of ATTENDANCE_STATUSES) {
      const allowed = allowedAttendanceTransitions(from);
      for (const to of ATTENDANCE_STATUSES) {
        const db = baseDb();
        addParticipant(db, 'sp1', 's1', 'p1', from);
        const reason = attendanceTransitionRequiresReason(from, to) ? 'Host correction' : undefined;
        const result = setSessionParticipantStatus(db, { participantId: 'sp1', status: to, reason }, ctx());
        if (from === to) {
          // Same-state updates are safe no-ops, not new audit events.
          expect(result.ok, `${from} -> ${to} no-op`).toBe(true);
          if (result.ok) expect(result.db).toBe(db);
        } else if (!allowed.includes(to)) {
          expect(result.ok, `${from} -> ${to} must be rejected`).toBe(false);
        } else {
          expect(result.ok, `${from} -> ${to} must be accepted`).toBe(true);
          if (result.ok) expect(validateClubDatabase(result.db)).toEqual([]);
        }
      }
    }
  });

  it('requires a reason for departed→present and removed→rostered corrections', () => {
    for (const [from, to] of [
      ['departed', 'present'],
      ['removed', 'rostered'],
    ] as Array<[SessionParticipantStatus, SessionParticipantStatus]>) {
      const db = baseDb();
      addParticipant(db, 'sp1', 's1', 'p1', from);
      expect(setSessionParticipantStatus(db, { participantId: 'sp1', status: to }, ctx()).ok).toBe(false);
      expect(
        setSessionParticipantStatus(db, { participantId: 'sp1', status: to, reason: '   ' }, ctx()).ok,
      ).toBe(false);
      const corrected = ok(
        setSessionParticipantStatus(db, { participantId: 'sp1', status: to, reason: 'Host corrected this' }, ctx()),
      );
      const entry = corrected.db.activityLog.at(-1)!;
      expect(entry.beforeRef).toBe(from);
      expect(entry.afterRef).toBe(to);
      expect(entry.summary).toContain('Host corrected this');
    }
  });

  it('updates timestamps according to the attendance change', () => {
    const cases: Array<{
      from: SessionParticipantStatus;
      to: SessionParticipantStatus;
      expected: Partial<SessionParticipant>;
      reason?: string;
    }> = [
      { from: 'rostered', to: 'present', expected: { arrivedAt: NOW, lastAvailableAt: NOW, departedAt: null } },
      { from: 'present', to: 'sitting-out', expected: { lastAvailableAt: NOW } },
      { from: 'present', to: 'departed', expected: { departedAt: NOW } },
      {
        from: 'departed',
        to: 'present',
        expected: { arrivedAt: EARLIER, lastAvailableAt: NOW, departedAt: null },
        reason: 'Returned',
      },
      {
        from: 'removed',
        to: 'rostered',
        expected: { departedAt: null },
        reason: 'Restored to roster',
      },
    ];
    for (const testCase of cases) {
      const db = baseDb();
      addParticipant(db, 'sp1', 's1', 'p1', testCase.from);
      const result = ok(
        setSessionParticipantStatus(
          db,
          { participantId: 'sp1', status: testCase.to, reason: testCase.reason },
          ctx(),
        ),
      );
      expect(result.db.sessionParticipants[0], `${testCase.from} -> ${testCase.to}`).toMatchObject(testCase.expected);
      expect(result.db.sessionParticipants[0].updatedAt).toBe(NOW);
      expect(validateClubDatabase(result.db)).toEqual([]);
    }
  });

  it('keeps a no-op unchanged without writing another audit entry', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 's1', 'p1', 'present');
    const result = ok(setSessionParticipantStatus(db, { participantId: 'sp1', status: 'present' }, ctx()));
    expect(result.db).toBe(db);
  });

  it('keeps attendance history isolated per session', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 's1', 'p1');
    addParticipant(db, 'sp2', 's2', 'p2');
    const otherBefore = db.sessionParticipants.find((p) => p.id === 'sp2')!;
    const result = ok(setSessionParticipantStatus(db, { participantId: 'sp1', status: 'present' }, ctx()));
    expect(result.db.sessionParticipants.find((p) => p.id === 'sp2')).toEqual(otherBefore);
    expect(result.db.sessionParticipants.find((p) => p.id === 'sp1')?.status).toBe('present');
  });

  it('never mutates matches or live snapshots', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 's1', 'p1', 'present');
    const created = ok(
      createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()),
    );
    const live = ok(startMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx()));
    const matchesBefore = JSON.stringify(live.db.matches);
    const snapshotsBefore = JSON.stringify(live.db.liveMatchSnapshots);

    const result = ok(setSessionParticipantStatus(live.db, { participantId: 'sp1', status: 'departed' }, ctx()));
    expect(JSON.stringify(result.db.matches)).toBe(matchesBefore);
    expect(JSON.stringify(result.db.liveMatchSnapshots)).toBe(snapshotsBefore);
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('never mutates the rating ledger or player ratings', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 's1', 'p1', 'present');
    addBaseline(db, 'p1', 2.5);
    addMatch(db, { id: 'm1', sideA: ['p1'], sideB: ['p2'], eligible: true });
    addMatchApplication(db, 'm1', 'p1');
    const ledgerBefore = JSON.stringify(db.ratingApplications);
    const ratingsBefore = JSON.stringify(db.players.map((p) => p.rating));

    const result = ok(setSessionParticipantStatus(db, { participantId: 'sp1', status: 'sitting-out' }, ctx()));
    expect(JSON.stringify(result.db.ratingApplications)).toBe(ledgerBefore);
    expect(JSON.stringify(result.db.players.map((p) => p.rating))).toBe(ratingsBefore);
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('rejects unknown participant IDs and unknown runtime statuses', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 's1', 'p1');
    expect(setSessionParticipantStatus(db, { participantId: 'missing', status: 'present' }, ctx()).ok).toBe(false);
    expect(
      setSessionParticipantStatus(db, { participantId: 'sp1', status: 'benched' as SessionParticipantStatus }, ctx()).ok,
    ).toBe(false);
  });

  it('rejects speculative transitions not supported by the requirements', () => {
    const speculative: Array<[SessionParticipantStatus, SessionParticipantStatus]> = [
      ['present', 'late'],
      ['late', 'sitting-out'],
      ['sitting-out', 'late'],
      ['departed', 'removed'],
    ];
    for (const [from, to] of speculative) {
      const db = baseDb();
      addParticipant(db, 'sp1', 's1', 'p1', from);
      const result = setSessionParticipantStatus(db, { participantId: 'sp1', status: to }, ctx());
      expect(result.ok, `${from} -> ${to} must be rejected`).toBe(false);
      if (!result.ok) {
        expect(result.issues[0].path).toBe('status');
      }
    }
  });
});

