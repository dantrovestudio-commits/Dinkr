import { beforeEach, describe, expect, it } from 'vitest';
import { computeRoundCapacity, playersPerMatch } from '../../src/domain/matchmaking/capacity';
import { deriveMatchmakingPool } from '../../src/domain/matchmaking/eligibility';
import { derivePriorityMetrics } from '../../src/domain/matchmaking/metrics';
import { deriveMatchmakingReadiness } from '../../src/domain/matchmaking/readiness';
import { validateMatchmakingProposal } from '../../src/domain/matchmaking/validateProposal';
import { createMatch, startMatch } from '../../src/domain/commands/matches';
import type { CommandContext, CommandResult } from '../../src/domain/commands/result';
import type { ClubDatabase, ScoringConfig, SessionParticipantStatus } from '../../src/domain/types';
import { addMatch, addPlayer, freshDb } from './helpers/playerFixtures';

const NOW = '2026-12-17T10:00:00.000Z';
const CLOCK = new Date(NOW);
const SCORING: ScoringConfig = { mode: 'side-out', targetScore: 3, winByTwo: false, bestOf: 3 };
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

const roster: Array<[string, SessionParticipantStatus, string | null]> = [
  ['p1', 'present', '2026-12-17T09:00:00.000Z'],
  ['p2', 'present', '2026-12-17T08:00:00.000Z'],
  ['p3', 'late', '2026-12-17T09:30:00.000Z'],
  ['p4', 'present', '2026-12-17T09:15:00.000Z'],
  ['p5', 'sitting-out', '2026-12-17T08:30:00.000Z'],
  ['p6', 'departed', '2026-12-17T08:15:00.000Z'],
  ['p7', 'rostered', null],
];

function baseDb(): ClubDatabase {
  const db = freshDb();
  for (const [id] of roster) addPlayer(db, id, { fullName: `Player ${id.toUpperCase()}` });
  addPlayer(db, 'p8', { fullName: 'Player P8', status: 'inactive' });
  db.venues.push({ id: 'v1', name: 'Riverside', address: '', notes: '', active: true, createdAt: NOW, updatedAt: NOW });
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c3', venueId: 'v1', name: 'Court 3', sortOrder: 3, active: true, createdAt: NOW, updatedAt: NOW },
  );
  db.settings.venueIds = ['v1'];
  db.settings.courtIds = ['c1', 'c2', 'c3'];
  db.openPlaySessions.push({
    id: 's1',
    name: 'Morning Open Play',
    date: '2026-12-17',
    startTime: '08:00',
    endTime: null,
    venueId: 'v1',
    courtIds: ['c1', 'c2'],
    notes: '',
    format: 'doubles',
    maxGamesPerPlayer: 2,
    scoringSnapshot: SCORING,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
  });
  roster.forEach(([playerId, status, arrivedAt], index) => {
    db.sessionParticipants.push({
      id: `sp-${playerId}`,
      sessionId: 's1',
      playerId,
      status,
      arrivedAt: arrivedAt || null,
      lastAvailableAt: arrivedAt || null,
      departedAt: status === 'departed' ? NOW : null,
      notes: '',
      createdAt: NOW,
      updatedAt: NOW,
    });
    void index;
  });
  // p8 is inactive but present on the roster to prove the inactive-player rule.
  db.sessionParticipants.push({
    id: 'sp-p8',
    sessionId: 's1',
    playerId: 'p8',
    status: 'present',
    arrivedAt: NOW,
    lastAvailableAt: NOW,
    departedAt: null,
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });
  return db;
}

function linkToSession(db: ClubDatabase, matchIds: string[]): ClubDatabase {
  db.matches = db.matches.map((match) =>
    matchIds.includes(match.id) ? { ...match, sessionId: 's1', category: 'open-play' as const } : match,
  );
  return db;
}

function addSecondSession(db: ClubDatabase): ClubDatabase {
  const template = db.openPlaySessions[0];
  db.openPlaySessions.push({ ...template, id: 's2', name: 'Second Session' });
  for (const playerId of ['p1', 'p2']) {
    const participant = db.sessionParticipants.find((p) => p.sessionId === 's1' && p.playerId === playerId)!;
    db.sessionParticipants.push({ ...participant, id: `sp2-${playerId}`, sessionId: 's2' });
  }
  return db;
}

function startLiveMatch(db: ClubDatabase, sessionId: string | null): ClubDatabase {
  const created = ok(
    createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING }, ctx()),
  );
  const linked: ClubDatabase =
    sessionId === null
      ? created.db
      : {
          ...created.db,
          matches: created.db.matches.map((match) =>
            match.id === created.value ? { ...match, sessionId, category: 'open-play' as const } : match,
          ),
        };
  return ok(startMatch(linked, { matchId: created.value, firstServer: 'A' }, ctx())).db;
}

describe('matchmaking eligibility and capacity (M6.1)', () => {
  it('computes round capacity deterministically', () => {
    expect(playersPerMatch('singles')).toBe(2);
    expect(playersPerMatch('doubles')).toBe(4);
    expect(computeRoundCapacity({ format: 'doubles', courtCount: 2, playerCount: 8, sessionActive: true, paused: false })).toBe(2);
    expect(computeRoundCapacity({ format: 'doubles', courtCount: 2, playerCount: 7, sessionActive: true, paused: false })).toBe(1);
    expect(computeRoundCapacity({ format: 'singles', courtCount: 1, playerCount: 5, sessionActive: true, paused: false })).toBe(1);
    expect(computeRoundCapacity({ format: 'doubles', courtCount: 2, playerCount: 8, sessionActive: false, paused: false })).toBe(0);
    expect(computeRoundCapacity({ format: 'doubles', courtCount: 2, playerCount: 8, sessionActive: true, paused: true })).toBe(0);
  });

  it('derives the eligible pool from attendance, active players and live matches', () => {
    const pool = deriveMatchmakingPool(baseDb(), 's1')!;
    expect(pool.format).toBe('doubles');
    expect(pool.availablePlayers.map((p) => p.playerId)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(pool.players.find((p) => p.playerId === 'p5')?.unavailableReason).toBe('Sitting out');
    expect(pool.players.find((p) => p.playerId === 'p6')?.unavailableReason).toBe('Departed');
    expect(pool.players.find((p) => p.playerId === 'p7')?.unavailableReason).toBe('Not checked in (rostered)');
    expect(pool.players.find((p) => p.playerId === 'p8')?.unavailableReason).toBe('Inactive player');
    expect(pool.availableCourts).toHaveLength(2);
    expect(pool.roundCapacity).toBe(1);
  });

  it('excludes players already in a live match and locks their court', () => {
    const db = baseDb();
    const created = ok(
      createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING, courtId: 'c1' }, ctx()),
    );
    const live = ok(startMatch(linkToSession(created.db, [created.value]), { matchId: created.value, firstServer: 'A' }, ctx()));

    const pool = deriveMatchmakingPool(live.db, 's1')!;
    expect(pool.players.find((p) => p.playerId === 'p1')?.unavailableReason).toBe('Already in an in-progress match');
    expect(pool.players.find((p) => p.playerId === 'p1')?.activeMatchId).toBe(created.value);
    expect(pool.availablePlayers.map((p) => p.playerId)).toEqual(['p3', 'p4']);
    expect(pool.courts.find((c) => c.courtId === 'c1')?.lockedByMatchId).toBe(created.value);
    expect(pool.availableCourts.map((c) => c.courtId)).toEqual(['c2']);
  });

  it('excludes a player who is live in the current session, another session or standalone', () => {
    const current = startLiveMatch(baseDb(), 's1');
    expect(deriveMatchmakingPool(current, 's1')!.players.find((p) => p.playerId === 'p1')?.unavailableReason).toBe('Already in an in-progress match');

    const crossSession = startLiveMatch(addSecondSession(baseDb()), 's2');
    expect(deriveMatchmakingPool(crossSession, 's1')!.players.find((p) => p.playerId === 'p1')?.unavailableReason).toBe('Already in an in-progress match');

    const standalone = startLiveMatch(baseDb(), null);
    expect(deriveMatchmakingPool(standalone, 's1')!.players.find((p) => p.playerId === 'p1')?.unavailableReason).toBe('Already in an in-progress match');
  });

  it('keeps a player eligible after their previous match completed', () => {
    const db = baseDb();
    addMatch(db, { id: 'done', sideA: ['p1'], sideB: ['p2'], eligible: true });
    expect(deriveMatchmakingPool(db, 's1')!.availablePlayers.some((p) => p.playerId === 'p1')).toBe(true);
  });

  it('has zero capacity for a planned, paused or closed session', () => {
    const planned = baseDb();
    planned.openPlaySessions[0].status = 'planned';
    expect(deriveMatchmakingPool(planned, 's1')!.roundCapacity).toBe(0);

    const paused = baseDb();
    paused.activityLog.push({
      id: 'a1', timestamp: NOW, action: 'session.pause', entityType: 'open-play-session', entityId: 's1',
      summary: 'paused', beforeRef: null, afterRef: null,
    });
    expect(deriveMatchmakingPool(paused, 's1')!.roundCapacity).toBe(0);

    const closed = baseDb();
    closed.openPlaySessions[0].status = 'completed';
    expect(deriveMatchmakingPool(closed, 's1')!.roundCapacity).toBe(0);
    expect(deriveMatchmakingPool(baseDb(), 'missing')).toBeNull();
  });
});

describe('raw matchmaking metrics (M6.2)', () => {
  function withHistory(db: ClubDatabase): ClubDatabase {
    addMatch(db, { id: 'm1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], eligible: true, winner: 'A' });
    addMatch(db, { id: 'm2', sideA: ['p1', 'p3'], sideB: ['p2', 'p4'], eligible: true, winner: 'A' });
    // One multi-game match proves matches and games are separate measures.
    db.matches[0].games.push({ gameNumber: 2, scoreA: 5, scoreB: 11, winner: 'B' });
    addMatch(db, { id: 'scheduled', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], status: 'scheduled' });
    addMatch(db, { id: 'void', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], status: 'void' });
    linkToSession(db, ['m1', 'm2', 'scheduled', 'void']);
    for (const match of db.matches.filter((m) => m.status === 'completed')) match.completedAt = NOW;
    return db;
  }

  it('collects only completed session history, separating matches from games', () => {
    const metrics = derivePriorityMetrics(withHistory(baseDb()), 's1', CLOCK)!;
    const p1 = metrics.players.find((p) => p.playerId === 'p1')!;
    expect(p1.completedMatches).toBe(2);
    expect(p1.gamesPlayed).toBe(3);
    expect(p1.gamesWon).toBe(2);
    expect(p1.matchWins).toBe(2);
    expect(p1.matchLosses).toBe(0);
  });

  it('exposes both waiting-time definitions without choosing one', () => {
    const db = withHistory(baseDb());
    const metrics = derivePriorityMetrics(db, 's1', CLOCK)!;
    const p1 = metrics.players.find((p) => p.playerId === 'p1')!;
    expect(p1.waitingSinceArrivalMs).toBe(60 * 60 * 1000);
    // m1/m2 complete at the fixture timestamp (10:00), so last-match wait is zero.
    expect(p1.waitingSinceLastMatchMs).toBe(0);
    const p5 = metrics.players.find((p) => p.playerId === 'p5')!;
    expect(p5.waitingSinceLastMatchMs).toBe(p5.waitingSinceArrivalMs);
  });

  it('counts partners and opponents deterministically', () => {
    const metrics = derivePriorityMetrics(withHistory(baseDb()), 's1', CLOCK)!;
    const p1 = metrics.players.find((p) => p.playerId === 'p1')!;
    expect(p1.partnerCounts).toEqual([
      { playerId: 'p2', playerName: 'Player P2', count: 1 },
      { playerId: 'p3', playerName: 'Player P3', count: 1 },
    ]);
    expect(p1.opponentCounts.map((o) => o.playerId)).toEqual(['p2', 'p3', 'p4']);
    expect(metrics.players.map((p) => p.playerId)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
  });

  it('reports maximum-games data and explicitly unavailable information', () => {
    const metrics = derivePriorityMetrics(withHistory(baseDb()), 's1', CLOCK)!;
    expect(metrics.maxGamesPerPlayer).toBe(2);
    expect(metrics.players.find((p) => p.playerId === 'p1')?.maxGamesReached).toBe(true);
    expect(metrics.players.find((p) => p.playerId === 'p5')?.maxGamesReached).toBe(false);
    expect(metrics.players.every((p) => p.consecutiveSitOuts === null)).toBe(true);
    expect(metrics.notComputable.some((message) => /sit-outs/i.test(message))).toBe(true);
    expect(metrics.notComputable.some((message) => /waiting-time/i.test(message))).toBe(true);
  });
});

describe('dry-run proposal validation (M6.3)', () => {
  const proposal = (overrides: Partial<{ sessionId: string; format: 'doubles' | 'singles'; matches: Array<{ courtId: string | null; sideA: string[]; sideB: string[] }> }> = {}) => ({
    sessionId: 's1',
    format: 'doubles' as const,
    matches: [{ courtId: 'c1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] }],
    ...overrides,
  });

  it('accepts a valid proposal and changes nothing', () => {
    const db = baseDb();
    const before = JSON.stringify(db);
    const result = validateMatchmakingProposal(db, proposal());
    expect(result.ok).toBe(true);
    expect(result.blocking).toEqual([]);
    expect(JSON.stringify(db)).toBe(before);
  });

  it('rejects session, format and player-count problems', () => {
    expect(validateMatchmakingProposal(baseDb(), proposal({ sessionId: 'missing' })).blocking[0].code).toBe('session-not-found');
    expect(validateMatchmakingProposal(baseDb(), proposal({ format: 'singles' })).blocking.some((i) => i.code === 'format-mismatch')).toBe(true);
    const wrongCount = validateMatchmakingProposal(baseDb(), proposal({ matches: [{ courtId: 'c1', sideA: ['p1'], sideB: ['p3', 'p4'] }] }));
    expect(wrongCount.blocking.some((i) => i.code === 'wrong-player-count')).toBe(true);
  });

  it('rejects duplicate players within a match and across the round', () => {
    const within = validateMatchmakingProposal(baseDb(), proposal({ matches: [{ courtId: 'c1', sideA: ['p1', 'p1'], sideB: ['p3', 'p4'] }] }));
    expect(within.blocking.some((i) => i.code === 'duplicate-player-in-match')).toBe(true);

    const across = validateMatchmakingProposal(
      baseDb(),
      proposal({
        matches: [
          { courtId: 'c1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] },
          { courtId: 'c2', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] },
        ],
      }),
    );
    expect(across.blocking.filter((i) => i.code === 'player-repeated-in-round').length).toBeGreaterThan(0);
  });

  it('rejects unavailable, unrostered and unknown players', () => {
    const unavailable = validateMatchmakingProposal(baseDb(), proposal({ matches: [{ courtId: 'c1', sideA: ['p1', 'p5'], sideB: ['p3', 'p4'] }] }));
    expect(unavailable.blocking.some((i) => i.code === 'player-unavailable')).toBe(true);

    const inactive = validateMatchmakingProposal(baseDb(), proposal({ matches: [{ courtId: 'c1', sideA: ['p1', 'p8'], sideB: ['p3', 'p4'] }] }));
    expect(inactive.blocking.some((i) => i.code === 'player-unavailable' && /Inactive/.test(i.message))).toBe(true);

    const unrosteredDb = baseDb();
    addPlayer(unrosteredDb, 'stranger', { fullName: 'Stranger' });
    expect(
      validateMatchmakingProposal(unrosteredDb, proposal({ matches: [{ courtId: 'c1', sideA: ['stranger', 'p2'], sideB: ['p3', 'p4'] }] }))
        .blocking.some((i) => i.code === 'player-not-rostered'),
    ).toBe(true);

    const unknown = validateMatchmakingProposal(baseDb(), proposal({ matches: [{ courtId: 'c1', sideA: ['ghost', 'p2'], sideB: ['p3', 'p4'] }] }));
    expect(unknown.blocking.some((i) => i.code === 'unknown-player')).toBe(true);
  });

  it('rejects court ownership, duplicates and locked courts', () => {
    const notInSession = validateMatchmakingProposal(baseDb(), proposal({ matches: [{ courtId: 'c3', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] }] }));
    expect(notInSession.blocking.some((i) => i.code === 'court-not-in-session')).toBe(true);

    const duplicated = validateMatchmakingProposal(
      baseDb(),
      proposal({
        matches: [
          { courtId: 'c1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] },
          { courtId: 'c1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] },
        ],
      }),
    );
    expect(duplicated.blocking.some((i) => i.code === 'duplicate-court')).toBe(true);

    const db = baseDb();
    const created = ok(createMatch(db, { format: 'singles', sideA: ['p1'], sideB: ['p2'], scoring: SCORING, courtId: 'c1' }, ctx()));
    const live = ok(startMatch(linkToSession(created.db, [created.value]), { matchId: created.value, firstServer: 'A' }, ctx()));
    const locked = validateMatchmakingProposal(live.db, proposal({ matches: [{ courtId: 'c1', sideA: ['p3', 'p4'], sideB: ['p5', 'p7'] }] }));
    expect(locked.blocking.some((i) => i.code === 'court-unavailable')).toBe(true);
  });

  it('rejects a player who is in an in-progress match anywhere in the database', () => {
    const live = startLiveMatch(baseDb(), null);
    const result = validateMatchmakingProposal(
      live,
      proposal({ matches: [{ courtId: 'c1', sideA: ['p1', 'p3'], sideB: ['p4', 'p2'] }] }),
    );
    expect(result.ok).toBe(false);
    const issue = result.blocking.find((i) => i.code === 'player-in-progress-match');
    expect(issue).toBeTruthy();
    expect(issue?.message).toMatch(/in-progress match/);
  });

  it('reports capacity shortages, advisory max games and unassigned courts', () => {
    const tooManyPlayers = validateMatchmakingProposal(
      baseDb(),
      proposal({
        matches: [
          { courtId: 'c1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] },
          { courtId: 'c2', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] },
        ],
      }),
    );
    expect(tooManyPlayers.blocking.some((i) => i.code === 'insufficient-players')).toBe(true);

    const db = baseDb();
    addMatch(db, { id: 'm1', sideA: ['p1', 'p2'], sideB: ['p3', 'p4'], eligible: true });
    addMatch(db, { id: 'm2', sideA: ['p1', 'p3'], sideB: ['p2', 'p4'], eligible: true });
    linkToSession(db, ['m1', 'm2']);
    const advisory = validateMatchmakingProposal(db, proposal());
    expect(advisory.ok).toBe(true);
    expect(advisory.advisory.some((i) => i.code === 'max-games-reached')).toBe(true);

    const noCourt = validateMatchmakingProposal(baseDb(), proposal({ matches: [{ courtId: null, sideA: ['p1', 'p2'], sideB: ['p3', 'p4'] }] }));
    expect(noCourt.ok).toBe(true);
    expect(noCourt.advisory.some((i) => i.code === 'court-unassigned')).toBe(true);
  });
});

describe('matchmaking readiness projection', () => {
  it('composes pool and metrics with operational blockers', () => {
    const readiness = deriveMatchmakingReadiness(baseDb(), 's1', CLOCK)!;
    expect(readiness.pool.availablePlayers).toHaveLength(4);
    expect(readiness.metrics.length).toBeGreaterThan(0);
    expect(readiness.blockedReasons).toEqual([]);
    expect(readiness.notComputable.length).toBeGreaterThan(0);
    expect(deriveMatchmakingReadiness(baseDb(), 'missing', CLOCK)).toBeNull();
  });
});
