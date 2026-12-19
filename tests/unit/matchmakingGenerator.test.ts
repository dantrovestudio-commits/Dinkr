import { describe, expect, it } from 'vitest';
import {
  MATCHMAKING_WEIGHTS,
  generateMatchmakingDecision,
  isRestRequired,
} from '../../src/domain/matchmaking/generator';
import { addMatch, addPlayer, freshDb } from './helpers/playerFixtures';
import type { ClubDatabase, ID, OpenPlaySession, SessionParticipantStatus } from '../../src/domain/types';

const NOW = '2026-12-17T10:00:00.000Z';
const MINS = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();

function base(players: Array<{ id: ID; rating?: number; waitingMinutes?: number; status?: SessionParticipantStatus }>): ClubDatabase {
  const db = freshDb();
  const session: OpenPlaySession = {
    id: 's1',
    name: 'Morning',
    date: '2026-12-17',
    startTime: '09:00',
    endTime: null,
    venueId: null,
    courtIds: ['c1', 'c2'],
    notes: '',
    format: 'doubles',
    targetCompletedMatches: 3,
    maxGamesPerPlayer: 4,
    scoringSnapshot: { mode: 'side-out', targetScore: 11, winByTwo: true, bestOf: 3 },
    status: 'active',
    seriesId: null,
    seriesOccurrenceKey: null,
    seriesRevision: null,
    seriesOverride: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  db.openPlaySessions.push(session);
  db.courts.push(
    { id: 'c1', venueId: 'v1', name: 'Court 1', sortOrder: 1, active: true, createdAt: NOW, updatedAt: NOW },
    { id: 'c2', venueId: 'v1', name: 'Court 2', sortOrder: 2, active: true, createdAt: NOW, updatedAt: NOW },
  );
  for (const player of players) {
    addPlayer(db, player.id, { rating: player.rating ?? 2.5 });
    db.sessionParticipants.push({
      id: `sp-${player.id}`,
      sessionId: 's1',
      playerId: player.id,
      status: player.status ?? 'present',
      arrivedAt: MINS(player.waitingMinutes ?? 30),
      lastAvailableAt: MINS(player.waitingMinutes ?? 30),
      departedAt: null,
      notes: '',
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  return db;
}

/** Adds a completed session match for the given players and returns the db. */
function completed(db: ClubDatabase, id: string, sideA: ID[], sideB: ID[], completedAt: string): ClubDatabase {
  addMatch(db, {
    id,
    sideA,
    sideB,
    eligible: true,
    completedAt,
    category: 'open-play',
    winner: 'A',
  });
  db.matches = db.matches.map((match) => (match.id === id ? { ...match, sessionId: 's1' } : match));
  return db;
}

function includes(candidate: { sideA: ID[]; sideB: ID[] }, playerId: ID): boolean {
  return candidate.sideA.includes(playerId) || candidate.sideB.includes(playerId);
}

describe('owner matchmaking weights', () => {
  it('uses exactly the owner weights, totalling 100%', () => {
    expect(MATCHMAKING_WEIGHTS).toEqual({
      fewerCompletedMatches: 0.3,
      longerWaiting: 0.3,
      balancedRatings: 0.25,
      repeatedPartners: 0.1,
      repeatedOpponents: 0.05,
    });
    const sum = Object.values(MATCHMAKING_WEIGHTS).reduce((total, weight) => total + weight, 0);
    expect(sum).toBeCloseTo(1, 12);
  });

  it('presents every exact top-score tie instead of silently picking one', () => {
    const decision = generateMatchmakingDecision(
      base([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }, { id: 'p4' }]),
      's1',
      NOW,
    )!;
    // Four equal players produce three symmetric doubles splits, all tied.
    expect(decision.tied).toBe(true);
    expect(decision.best).toHaveLength(3);
    const keys = decision.best.map((candidate) =>
      [[...candidate.sideA].sort().join(','), [...candidate.sideB].sort().join(',')].sort().join('|'),
    );
    expect(new Set(keys).size).toBe(3);
    // Presentation is deterministic.
    const again = generateMatchmakingDecision(base([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }, { id: 'p4' }]), 's1', NOW)!;
    expect(JSON.stringify(again.best)).toBe(JSON.stringify(decision.best));
  });

  it('prefers the most balanced team ratings', () => {
    const decision = generateMatchmakingDecision(
      base([
        { id: 'p1', rating: 3.0 },
        { id: 'p2', rating: 3.0 },
        { id: 'p3', rating: 2.0 },
        { id: 'p4', rating: 2.0 },
      ]),
      's1',
      NOW,
    )!;
    expect(decision.best).toHaveLength(2);
    for (const candidate of decision.best) {
      expect(candidate.raw.ratingDifference).toBeCloseTo(0, 12);
    }
  });

  it('prefers longer waiting players', () => {
    const decision = generateMatchmakingDecision(
      base([
        { id: 'p1', waitingMinutes: 120 },
        { id: 'p2', waitingMinutes: 10 },
        { id: 'p3', waitingMinutes: 10 },
        { id: 'p4', waitingMinutes: 10 },
      ]),
      's1',
      NOW,
    )!;
    for (const candidate of decision.best) expect(includes(candidate, 'p1')).toBe(true);
  });

  it('prefers players with fewer completed matches', () => {
    let db = base([
      { id: 'p1' },
      { id: 'p2' },
      { id: 'p3' },
      { id: 'p4' },
      { id: 'p5' },
      { id: 'p6' },
      { id: 'p7' },
      { id: 'p8' },
    ]);
    // p1 alone carries three completed matches (singles history), while
    // p5–p8 have none, so a full zero-match candidate exists.
    db = completed(db, 'm1', ['p1'], ['p2'], MINS(30));
    db = completed(db, 'm2', ['p1'], ['p3'], MINS(20));
    db = completed(db, 'm3', ['p1'], ['p4'], MINS(10));
    const decision = generateMatchmakingDecision(db, 's1', NOW)!;
    for (const candidate of decision.best) expect(includes(candidate, 'p1')).toBe(false);
  });

  it('avoids repeated partners and opponents from completed session matches', () => {
    let db = base([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }, { id: 'p4' }]);
    db = completed(db, 'm1', ['p1', 'p2'], ['p3', 'p4'], MINS(20));
    const decision = generateMatchmakingDecision(db, 's1', NOW)!;
    // The only split with no repeat partner/opponent is a cross split; all
    // other factors are neutral except balance, so a cross split wins.
    for (const candidate of decision.best) {
      expect(candidate.raw.partnerRepeat).toBe(0);
    }
    expect(decision.candidatesEvaluated).toBe(3);
  });

  it('excludes players at the soft maximum while enough below-limit players remain', () => {
    let db = base([
      { id: 'p1' },
      { id: 'p2' },
      { id: 'p3' },
      { id: 'p4' },
      { id: 'p5' },
      { id: 'p6' },
    ]);
    db.openPlaySessions[0].maxGamesPerPlayer = 1;
    db = completed(db, 'm-0', ['p1'], ['p2'], MINS(30));
    const decision = generateMatchmakingDecision(db, 's1', NOW)!;
    expect(decision.excluded.some((entry) => entry.playerId === 'p1' && /soft maximum/.test(entry.reason))).toBe(true);
    for (const candidate of decision.best) expect(includes(candidate, 'p1')).toBe(false);

    const override = generateMatchmakingDecision(db, 's1', NOW, { overrideSoftMax: true })!;
    expect(override.excluded.some((entry) => entry.playerId === 'p1' && /soft maximum/.test(entry.reason))).toBe(false);
  });

  it('excludes rest-required players while enough rested players remain', () => {
    let db = base([
      { id: 'p1' },
      { id: 'p2' },
      { id: 'p3' },
      { id: 'p4' },
      { id: 'p5' },
      { id: 'p6' },
    ]);
    db = completed(db, 'm1', ['p1'], ['p2'], MINS(10));
    expect(isRestRequired(db, 's1', 'p1')).toBe(true);
    expect(isRestRequired(db, 's1', 'p5')).toBe(false);
    const decision = generateMatchmakingDecision(db, 's1', NOW)!;
    expect(decision.excluded.some((entry) => entry.playerId === 'p1' && /Rest required/.test(entry.reason))).toBe(true);
    for (const candidate of decision.best) expect(includes(candidate, 'p1')).toBe(false);

    const override = generateMatchmakingDecision(db, 's1', NOW, { overrideRest: true })!;
    expect(override.excluded.some((entry) => entry.playerId === 'p1' && /Rest required/.test(entry.reason))).toBe(false);
  });

  it('treats a player reserved by a scheduled match as unavailable', () => {
    const db = base([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }, { id: 'p4' }, { id: 'p5' }]);
    addMatch(db, { id: 'scheduled', sideA: ['p1'], sideB: ['p2'], status: 'scheduled', category: 'open-play' });
    db.matches = db.matches.map((match) => (match.id === 'scheduled' ? { ...match, sessionId: 's1' } : match));
    const decision = generateMatchmakingDecision(db, 's1', NOW)!;
    expect(decision.excluded.some((entry) => entry.playerId === 'p1' && /Reserved/.test(entry.reason))).toBe(true);
    for (const candidate of decision.best) expect(includes(candidate, 'p1')).toBe(false);
  });

  it('generates singles candidates with two players', () => {
    const db = base([{ id: 'p1' }, { id: 'p2' }]);
    db.openPlaySessions[0].format = 'singles';
    const decision = generateMatchmakingDecision(db, 's1', NOW)!;
    expect(decision.playersPerMatch).toBe(2);
    expect(decision.best).toHaveLength(1);
    expect(decision.best[0].sideA).toHaveLength(1);
    expect(decision.best[0].sideB).toHaveLength(1);
  });

  it('reports no proposal when the pool cannot fill a match', () => {
    const decision = generateMatchmakingDecision(base([{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]), 's1', NOW)!;
    expect(decision.best).toEqual([]);
    expect(decision.bestScore).toBeNull();
  });
});
