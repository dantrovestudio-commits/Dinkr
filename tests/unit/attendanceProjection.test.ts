import { beforeEach, describe, expect, it } from 'vitest';
import { attendanceAvailability, deriveAttendanceBoard } from '../../src/domain/projections/attendance';
import { createMatch, startMatch } from '../../src/domain/commands/matches';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import type {
  ClubDatabase,
  OpenPlaySession,
  ScoringConfig,
  SessionParticipant,
  SessionParticipantStatus,
} from '../../src/domain/types';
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

function addSession(db: ClubDatabase, status: OpenPlaySession['status'] = 'active'): OpenPlaySession {
  const session: OpenPlaySession = {
    id: 's1',
    name: 'Session s1',
    date: '2026-12-17',
    startTime: '18:00',
    endTime: null,
    venueId: null,
    courtIds: [],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: null,
    scoringSnapshot: SCORING,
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
  playerId: string,
  status: SessionParticipantStatus,
): SessionParticipant {
  const participant: SessionParticipant = {
    id,
    sessionId: 's1',
    playerId,
    status,
    arrivedAt: null,
    lastAvailableAt: null,
    departedAt: null,
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  };
  db.sessionParticipants.push(participant);
  return participant;
}

function baseDb(): ClubDatabase {
  const db = freshDb();
  for (const id of ['p1', 'p2', 'p3']) addPlayer(db, id, { fullName: `Player ${id}` });
  addSession(db);
  return db;
}

describe('attendance availability projection (M5.2.2)', () => {
  it('maps the six attendance states exactly', () => {
    const db = baseDb();
    const player = db.players[0];
    expect(attendanceAvailability('present', player)).toBe('available');
    expect(attendanceAvailability('late', player)).toBe('available');
    expect(attendanceAvailability('sitting-out', player)).toBe('unavailable');
    expect(attendanceAvailability('rostered', player)).toBe('unavailable');
    expect(attendanceAvailability('departed', player)).toBe('unavailable');
    expect(attendanceAvailability('removed', player)).toBe('unavailable');
  });

  it('never makes an inactive player available', () => {
    const db = baseDb();
    db.players[0].status = 'inactive';
    expect(attendanceAvailability('present', db.players[0])).toBe('unavailable');
    expect(attendanceAvailability('late', db.players[0])).toBe('unavailable');
    expect(attendanceAvailability('present', null)).toBe('unavailable');
  });

  it('counts states and availability from participant records', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 'p1', 'present');
    addParticipant(db, 'sp2', 'p2', 'late');
    addParticipant(db, 'sp3', 'p3', 'sitting-out');
    const board = deriveAttendanceBoard(db, 's1')!;
    expect(board.counts).toEqual({ rostered: 0, present: 1, late: 1, 'sitting-out': 1, departed: 0, removed: 0 });
    expect(board.availableCount).toBe(2);
    expect(board.assignableCount).toBe(2);
    expect(board.rows.map((row) => row.playerName)).toEqual(['Player p1', 'Player p2', 'Player p3']);
  });

  it('requires an Active, non-paused session before assignment', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 'p1', 'present');
    expect(deriveAttendanceBoard(db, 's1')!.rows[0].assignable).toBe(true);

    db.openPlaySessions[0].status = 'planned';
    expect(deriveAttendanceBoard(db, 's1')!.rows[0].assignable).toBe(false);
    expect(deriveAttendanceBoard(db, 's1')!.rows[0].availability).toBe('available');

    db.openPlaySessions[0].status = 'active';
    db.activityLog.push({
      id: 'a1',
      timestamp: NOW,
      action: 'session.pause',
      entityType: 'open-play-session',
      entityId: 's1',
      summary: 'paused',
      beforeRef: null,
      afterRef: null,
    });
    const pausedBoard = deriveAttendanceBoard(db, 's1')!;
    expect(pausedBoard.paused).toBe(true);
    expect(pausedBoard.rows[0].assignable).toBe(false);
  });

  it('makes a completed or cancelled session read-only', () => {
    for (const status of ['completed', 'cancelled'] as const) {
      const db = baseDb();
      db.openPlaySessions[0].status = status;
      addParticipant(db, 'sp1', 'p1', 'present');
      const board = deriveAttendanceBoard(db, 's1')!;
      expect(board.readOnly, status).toBe(true);
      expect(board.rows[0].allowedTransitions, status).toEqual([]);
      expect(board.rows[0].assignable, status).toBe(false);
    }
  });

  it('exposes allowed transitions and reason-required corrections', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 'p1', 'departed');
    const row = deriveAttendanceBoard(db, 's1')!.rows[0];
    expect(row.allowedTransitions).toEqual(['present']);
    expect(row.transitionsRequiringReason).toEqual(['present']);
  });

  it('marks a player in an in-progress match and blocks another assignment', () => {
    const db = baseDb();
    addParticipant(db, 'sp1', 'p1', 'present');
    const created = ok(
      createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()),
    );
    const live = ok(startMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx()));
    live.db.matches[0].sessionId = 's1';

    const board = deriveAttendanceBoard(live.db, 's1')!;
    const row = board.rows.find((candidate) => candidate.participant.id === 'sp1')!;
    expect(row.availability).toBe('available');
    expect(row.activeMatch?.id).toBe(created.value);
    expect(row.assignable).toBe(false);
    expect(board.playingCount).toBe(1);
  });

  it('returns null for an unknown session', () => {
    expect(deriveAttendanceBoard(baseDb(), 'missing')).toBeNull();
  });
});

