import { beforeEach, describe, expect, it } from 'vitest';
import {
  completeSession,
  createSessionMatch,
  reorderSessionQueue,
  setOpenPlaySessionPaused,
  startSessionMatch,
  voidScheduledSessionMatch,
} from '../../src/domain/commands/openPlay';
import { completeMatch, createMatch, scoreMatch, startMatch, updateScheduledMatch } from '../../src/domain/commands/matches';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import { deriveSessionDetail } from '../../src/domain/projections/sessionBoard';
import { deriveSessionSummary } from '../../src/domain/projections/sessionSummary';
import type {
  ClubDatabase,
  OpenPlaySession,
  ScoringConfig,
  SessionParticipant,
  SessionParticipantStatus,
} from '../../src/domain/types';
import { validateClubDatabase } from '../../src/domain/validation';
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
  expect(result.ok, result.ok ? '' : result.issues.map((i) => `${i.path}: ${i.message}`).join('; ')).toBe(true);
  if (!result.ok) throw new Error(result.issues.map((i) => `${i.path}: ${i.message}`).join('; '));
  return result;
}

function baseDb(): ClubDatabase {
  const db = freshDb();
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']) addPlayer(db, id, { fullName: `Player ${id}` });
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  for (const id of ['c1', 'c2', 'c3']) {
    db.courts.push({ id, venueId: 'v1', name: `Court ${id}`, sortOrder: Number(id.slice(1)), active: true, createdAt: NOW, updatedAt: NOW });
  }
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2', 'c3'];
  const session: OpenPlaySession = {
    id: 's1',
    name: 'Session s1',
    date: '2026-12-17',
    startTime: '18:00',
    endTime: null,
    venueId: 'v1',
    courtIds: ['c1', 'c2'],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: null,
    scoringSnapshot: SCORING,
    status: 'active',
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  db.openPlaySessions.push(session);
  for (const id of ['p1', 'p2', 'p3', 'p4']) {
    const participant: SessionParticipant = {
      id: `sp-${id}`,
      sessionId: 's1',
      playerId: id,
      status: 'present',
      arrivedAt: NOW,
      lastAvailableAt: NOW,
      departedAt: null,
      notes: '',
      createdAt: NOW,
      updatedAt: NOW,
    };
    db.sessionParticipants.push(participant);
  }
  return db;
}

function setParticipant(db: ClubDatabase, playerId: string, status: SessionParticipantStatus) {
  db.sessionParticipants = db.sessionParticipants.map((participant) =>
    participant.playerId === playerId ? { ...participant, status } : participant,
  );
}

function assign(
  db: ClubDatabase,
  overrides: Partial<{ courtId: string | null; sideA: string[]; sideB: string[]; scheduledOrder: number | null }> = {},
) {
  return createSessionMatch(
    db,
    {
      sessionId: 's1',
      courtId: 'c1',
      format: 'doubles',
      sideA: ['p1', 'p2'],
      sideB: ['p3', 'p4'],
      ...overrides,
    },
    ctx(),
  );
}

describe('manual session match assignment (M5.3)', () => {
  it('creates a scheduled session match from the session scoring snapshot', () => {
    const result = ok(assign(baseDb()));
    const match = result.db.matches[0];
    expect(match).toMatchObject({
      id: result.value,
      category: 'open-play',
      sessionId: 's1',
      courtId: 'c1',
      status: 'scheduled',
      scheduledOrder: 1,
      scoring: SCORING,
      winner: null,
    });
    expect(match.ratingEligibility.eligible).toBe(false);
    expect(validateClubDatabase(result.db)).toEqual([]);
    expect(result.db.activityLog.at(-1)?.action).toBe('match.create');
  });

  it('requires an Active, unpaused session with valid scoring', () => {
    const planned = baseDb();
    planned.openPlaySessions[0].status = 'planned';
    expect(assign(planned).ok).toBe(false);

    const paused = ok(
      setOpenPlaySessionPaused(baseDb(), { sessionId: 's1', paused: true }, ctx()),
    );
    expect(assign(paused.db).ok).toBe(false);

    const noScoring = baseDb();
    noScoring.openPlaySessions[0].scoringSnapshot = null;
    expect(assign(noScoring).ok).toBe(false);

    const invalidScoring = baseDb();
    invalidScoring.openPlaySessions[0].scoringSnapshot = { ...SCORING, bestOf: 2 };
    expect(assign(invalidScoring).ok).toBe(false);
  });

  it('rejects unavailable or unrostered players and invalid courts', () => {
    for (const status of ['rostered', 'sitting-out', 'departed', 'removed'] as const) {
      const db = baseDb();
      setParticipant(db, 'p1', status);
      expect(assign(db).ok, status).toBe(false);
    }

    const unrostered = baseDb();
    unrostered.sessionParticipants = unrostered.sessionParticipants.filter((p) => p.playerId !== 'p1');
    expect(assign(unrostered).ok).toBe(false);

    const inactive = baseDb();
    inactive.players = inactive.players.map((p) => (p.id === 'p1' ? { ...p, status: 'inactive' as const } : p));
    expect(assign(inactive).ok).toBe(false);

    expect(assign(baseDb(), { courtId: 'c3' }).ok).toBe(false);
    expect(assign(baseDb(), { courtId: null }).ok).toBe(true);
    expect(assign(baseDb(), { sideA: ['p1', 'p1'] }).ok).toBe(false);
  });

  it('requires the match format to match the parent session format', () => {
    const mismatched = createSessionMatch(
      baseDb(),
      { sessionId: 's1', courtId: 'c1', format: 'singles', sideA: ['p1'], sideB: ['p2'] },
      ctx(),
    );
    expect(mismatched.ok).toBe(false);
    if (mismatched.ok) return;
    expect(mismatched.issues[0].path).toBe('format');
    expect(mismatched.issues[0].message).toMatch(/doubles/);

    // Rejection creates no match and mutates neither the session nor the database.
    const db = baseDb();
    const before = JSON.stringify(db);
    createSessionMatch(
      db,
      { sessionId: 's1', courtId: 'c1', format: 'singles', sideA: ['p1'], sideB: ['p2'] },
      ctx(),
    );
    expect(db.matches).toHaveLength(0);
    expect(JSON.stringify(db)).toBe(before);

    // A matching format is still accepted.
    const matching = ok(assign(baseDb()));
    expect(matching.db.matches).toHaveLength(1);
    expect(matching.db.matches[0].format).toBe('doubles');
  });

  it('allows the same player in multiple future scheduled matches', () => {
    const first = ok(assign(baseDb()));
    const second = assign(first.db, { sideA: ['p1', 'p3'], sideB: ['p2', 'p4'], courtId: 'c2' });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.db.matches.filter((m) => m.status === 'scheduled')).toHaveLength(2);
  });

  it('edits only scheduled matches and preserves identity, scoring and session', () => {
    const created = ok(assign(baseDb()));
    const matchId = created.value;
    const updated = ok(
      updateScheduledMatch(
        created.db,
        { matchId, sideA: ['p1', 'p3'], sideB: ['p2', 'p4'], courtId: 'c2', scheduledOrder: 7 },
        ctx(),
      ),
    );
    const match = updated.db.matches[0];
    expect(match.id).toBe(matchId);
    expect(match.sessionId).toBe('s1');
    expect(match.scoring).toEqual(SCORING);
    expect(match.format).toBe('doubles');
    expect(match.courtId).toBe('c2');
    expect(match.scheduledOrder).toBe(7);
    expect(updated.db.activityLog.at(-1)?.action).toBe('match.update');

    const started = ok(startMatch(updated.db, { matchId, firstServer: 'A' }, ctx()));
    expect(
      updateScheduledMatch(started.db, { matchId, sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], courtId: 'c1', scheduledOrder: 1 }, ctx()).ok,
    ).toBe(false);
  });

  it('reorders the complete scheduled queue and rejects partial orders', () => {
    const first = ok(assign(baseDb()));
    const second = ok(assign(first.db, { sideA: ['p2', 'p3'], sideB: ['p1', 'p4'], courtId: 'c2' }));
    const third = ok(assign(second.db, { sideA: ['p1', 'p3'], sideB: ['p2', 'p4'], courtId: 'c1' }));
    const ids = third.db.matches.map((match) => match.id);
    const reversed = [...ids].reverse();

    const reordered = ok(reorderSessionQueue(third.db, { sessionId: 's1', orderedMatchIds: reversed }, ctx()));
    const order = [...reordered.db.matches].sort((a, b) => (a.scheduledOrder ?? 0) - (b.scheduledOrder ?? 0));
    expect(order.map((match) => match.id)).toEqual(reversed);
    expect(order.map((match) => match.scheduledOrder)).toEqual([1, 2, 3]);

    expect(reorderSessionQueue(third.db, { sessionId: 's1', orderedMatchIds: ids.slice(1) }, ctx()).ok).toBe(false);
    expect(reorderSessionQueue(third.db, { sessionId: 's1', orderedMatchIds: [ids[0], ids[0], ids[1]] }, ctx()).ok).toBe(false);
    expect(ok(reorderSessionQueue(third.db, { sessionId: 's1', orderedMatchIds: ids }, ctx())).db).toBe(third.db);
  });

  it('voids a scheduled session match only with a reason and keeps the record', () => {
    const created = ok(assign(baseDb()));
    expect(voidScheduledSessionMatch(created.db, { matchId: created.value, reason: '  ' }, ctx()).ok).toBe(false);

    const voided = ok(
      voidScheduledSessionMatch(created.db, { matchId: created.value, reason: 'Court closed' }, ctx()),
    );
    expect(voided.db.matches[0].status).toBe('void');
    expect(voided.db.matches[0].voidReason).toBe('Court closed');
    expect(voided.db.matches).toHaveLength(1);
    expect(validateClubDatabase(voided.db)).toEqual([]);

    const started = ok(startMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx()));
    expect(voidScheduledSessionMatch(started.db, { matchId: created.value, reason: 'Late' }, ctx()).ok).toBe(false);
  });

  it('prevents two in-progress matches on the same court', () => {
    const db = baseDb();
    const first = ok(assign(db));
    const live = ok(startMatch(first.db, { matchId: first.value, firstServer: 'A' }, ctx()));

    const second = ok(
      createMatch(
        live.db,
        { format: 'doubles', sideA: ['p5', 'p6'], sideB: ['p7', 'p8'], scoring: SCORING, courtId: 'c1' },
        ctx(),
      ),
    );
    const outcome = startMatch(second.db, { matchId: second.value, firstServer: 'A' }, ctx());
    expect(outcome.ok).toBe(false);
  });

  it('starts a session match only when the session, court and players are ready', () => {
    const assigned = ok(assign(baseDb()));
    const started = ok(startSessionMatch(assigned.db, { matchId: assigned.value, firstServer: 'A' }, ctx()));
    expect(started.db.matches[0].status).toBe('in-progress');
    expect(started.db.liveMatchSnapshots).toHaveLength(1);

    const noCourt = ok(assign(baseDb(), { courtId: null }));
    expect(startSessionMatch(noCourt.db, { matchId: noCourt.value, firstServer: 'A' }, ctx()).ok).toBe(false);

    const sittingDb = baseDb();
    const sittingMatch = ok(assign(sittingDb));
    setParticipant(sittingMatch.db, 'p1', 'sitting-out');
    expect(startSessionMatch(sittingMatch.db, { matchId: sittingMatch.value, firstServer: 'A' }, ctx()).ok).toBe(false);

    const created = ok(assign(baseDb()));
    const paused = ok(setOpenPlaySessionPaused(created.db, { sessionId: 's1', paused: true }, ctx()));
    expect(startSessionMatch(paused.db, { matchId: created.value, firstServer: 'A' }, ctx()).ok).toBe(false);

    // Court already live.
    const live = ok(startSessionMatch(created.db, { matchId: created.value, firstServer: 'A' }, ctx()));
    const sameCourt = ok(assign(live.db, { courtId: 'c1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] }));
    const courtConflict = startSessionMatch(sameCourt.db, { matchId: sameCourt.value, firstServer: 'A' }, ctx());
    expect(courtConflict.ok).toBe(false);
    if (!courtConflict.ok) expect(courtConflict.issues[0].message).toMatch(/court already has a match/i);

    // Same player in another live match on another court.
    const otherCourt = ok(assign(live.db, { courtId: 'c2', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] }));
    const playerConflict = startSessionMatch(otherCourt.db, { matchId: otherCourt.value, firstServer: 'A' }, ctx());
    expect(playerConflict.ok).toBe(false);
    if (!playerConflict.ok) expect(playerConflict.issues[0].message).toMatch(/already in an in-progress match/i);
  });

  it('projects per-court live matches, queues and the unassigned queue', () => {    const first = ok(assign(baseDb(), { courtId: 'c1', scheduledOrder: 2 }));
    const second = ok(assign(first.db, { courtId: 'c1', scheduledOrder: 1, sideA: ['p2', 'p3'], sideB: ['p1', 'p4'] }));
    const third = ok(assign(second.db, { courtId: 'c2', sideA: ['p1', 'p3'], sideB: ['p2', 'p4'] }));
    const fourth = ok(assign(third.db, { courtId: null, sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] }));

    let detail = deriveSessionDetail(fourth.db, 's1')!;
    expect(detail.courtBoard.map((row) => row.court.id)).toEqual(['c1', 'c2']);
    expect(detail.courtBoard[0].queue.map((m) => m.scheduledOrder)).toEqual([1, 2]);
    expect(detail.courtBoard[1].queue).toHaveLength(1);
    expect(detail.unassignedQueue).toHaveLength(1);
    expect(detail.liveMatches).toEqual([]);

    const live = ok(startMatch(fourth.db, { matchId: second.value, firstServer: 'A' }, ctx()));
    detail = deriveSessionDetail(live.db, 's1')!;
    expect(detail.liveMatches.map((m) => m.id)).toEqual([second.value]);
    expect(detail.courtBoard[0].inProgress?.id).toBe(second.value);
    expect(detail.courtBoard[0].queue.map((m) => m.id)).toEqual([first.value]);
  });
});

describe('session completion and metrics (M5.5)', () => {
  it('completes an active session with no matches', () => {
    const result = ok(completeSession(baseDb(), { sessionId: 's1' }, ctx()));
    expect(result.db.openPlaySessions[0].status).toBe('completed');
    expect(result.db.activityLog.at(-1)?.action).toBe('session.complete');
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('blocks completion while a match is live', () => {
    const assigned = ok(assign(baseDb()));
    const live = ok(startSessionMatch(assigned.db, { matchId: assigned.value, firstServer: 'A' }, ctx()));
    expect(completeSession(live.db, { sessionId: 's1' }, ctx()).ok).toBe(false);
  });

  it('requires a reason to resolve scheduled matches, then voids them and completes', () => {
    const first = ok(assign(baseDb()));
    const second = ok(assign(first.db, { courtId: 'c2', sideA: ['p2', 'p3'], sideB: ['p1', 'p4'] }));

    const blocked = completeSession(second.db, { sessionId: 's1' }, ctx());
    expect(blocked.ok).toBe(false);
    expect(second.db.openPlaySessions[0].status).toBe('active');
    expect(second.db.matches.every((match) => match.status === 'scheduled')).toBe(true);

    const result = ok(completeSession(second.db, { sessionId: 's1', resolutionReason: 'Rain stopped play' }, ctx()));
    expect(result.db.openPlaySessions[0].status).toBe('completed');
    expect(result.db.matches).toHaveLength(2);
    expect(result.db.matches.every((match) => match.status === 'void' && match.voidReason === 'Rain stopped play')).toBe(true);
    expect(result.db.activityLog.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['session.queue-resolved', 'session.complete']),
    );
    expect(validateClubDatabase(result.db)).toEqual([]);
  });

  it('derives metrics from completed matches only and separates matches from games', () => {
    const db = baseDb();
    db.openPlaySessions[0].scoringSnapshot = { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 };
    const assigned = ok(assign(db));
    const live = ok(startSessionMatch(assigned.db, { matchId: assigned.value, firstServer: 'A' }, ctx()));
    let next = live.db;
    for (let point = 0; point < 11; point += 1) {
      next = ok(scoreMatch(next, { matchId: assigned.value, action: { type: 'rally', winner: 'A' } }, ctx())).db;
    }
    next = ok(scoreMatch(next, { matchId: assigned.value, action: { type: 'start-next-game' } }, ctx())).db;
    for (let point = 0; point < 11; point += 1) {
      next = ok(scoreMatch(next, { matchId: assigned.value, action: { type: 'rally', winner: 'A' } }, ctx())).db;
    }
    const completed = ok(completeMatch(next, { matchId: assigned.value }, ctx())).db;

    const scheduled = ok(assign(completed, { courtId: 'c2', sideA: ['p2', 'p3'], sideB: ['p1', 'p4'] }));
    const voided = ok(voidScheduledSessionMatch(scheduled.db, { matchId: scheduled.value, reason: 'Duplicate' }, ctx()));

    const summary = deriveSessionSummary(voided.db, 's1')!;
    expect(summary.completed).toBe(1);
    expect(summary.completedGames).toBe(2);
    expect(summary.scheduled).toBe(0);
    expect(summary.void).toBe(1);
    const p1 = summary.players.find((metric) => metric.playerName === 'Player p1')!;
    const p3 = summary.players.find((metric) => metric.playerName === 'Player p3')!;
    expect(p1).toMatchObject({ completedMatches: 1, matchWins: 1, matchLosses: 0, gamesPlayed: 2, gamesWon: 2 });
    expect(p3).toMatchObject({ completedMatches: 1, matchWins: 0, matchLosses: 1, gamesPlayed: 2, gamesWon: 0 });
    expect(summary.onSite).toBe(4);
    expect(summary.waiting.find((row) => row.playerName === 'Player p1')?.arrivedAt).toBe(NOW);
    expect(deriveSessionSummary(voided.db, 'missing')).toBeNull();
  });
});
