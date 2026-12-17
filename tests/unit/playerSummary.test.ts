import { describe, expect, it } from 'vitest';
import { availablePlayers, derivePlayerSummary } from '../../src/domain/projections/playerSummary';
import type { ClubDatabase, RatingApplication } from '../../src/domain/types';
import { addMatch, addMatchApplication, addPlayer, freshDb } from './helpers/playerFixtures';

function baseline(id: string, rating: number, timestamp: string): RatingApplication {
  return {
    id,
    matchId: null,
    playerId: 'p1',
    ratingBefore: rating,
    delta: 0,
    ratingAfter: rating,
    parameterVersion: null,
    formulaVersion: null,
    timestamp,
    reversalReference: null,
    kind: 'initial-assessment',
    reason: 'fixture',
  };
}

function dbWithEligibleMatches(count: number, extra: (db: ClubDatabase) => void = () => {}): ClubDatabase {
  const db = freshDb();
  addPlayer(db, 'p1');
  addPlayer(db, 'p2');
  for (let i = 0; i < count; i += 1) {
    addMatch(db, { id: `eligible-${i}`, sideA: ['p1'], sideB: ['p2'], eligible: true, winner: 'A' });
  }
  extra(db);
  return db;
}

describe('playerSummary (M2)', () => {
  it('derives classification only from eligible completed matches', () => {
    const cases: Array<[number, string]> = [
      [0, 'Provisional'],
      [8, 'Provisional'],
      [9, 'Developing'],
      [19, 'Developing'],
      [20, 'Established'],
    ];
    for (const [count, expected] of cases) {
      const db = dbWithEligibleMatches(count, (d) => {
        addMatch(d, { id: 'ineligible', sideA: ['p1'], sideB: ['p2'], eligible: false });
        addMatch(d, { id: 'scheduled', sideA: ['p1'], sideB: ['p2'], status: 'scheduled' });
        addMatch(d, { id: 'in-progress', sideA: ['p1'], sideB: ['p2'], status: 'in-progress' });
        addMatch(d, { id: 'void', sideA: ['p1'], sideB: ['p2'], status: 'void' });
      });
      const summary = derivePlayerSummary(db, 'p1')!;
      expect(summary.eligibleMatchCount, `${count} eligible`).toBe(count);
      expect(summary.classification, `${count} eligible`).toBe(expected);
    }
  });

  it('derives wins and losses only from valid completed matches', () => {
    const db = dbWithEligibleMatches(2, (d) => {
      addMatch(d, { id: 'loss', sideA: ['p1'], sideB: ['p2'], eligible: false, winner: 'B' });
      addMatch(d, { id: 'scheduled', sideA: ['p1'], sideB: ['p2'], status: 'scheduled' });
      addMatch(d, { id: 'void', sideA: ['p1'], sideB: ['p2'], status: 'void' });
    });
    const summary = derivePlayerSummary(db, 'p1')!;
    expect(summary.wins).toBe(2);
    expect(summary.losses).toBe(1);
    const scheduled = summary.matchHistory.find((entry) => entry.match.id === 'scheduled')!;
    expect(scheduled.result).toBeNull();
    const loss = summary.matchHistory.find((entry) => entry.match.id === 'loss')!;
    expect(loss.result).toBe('loss');
  });

  it('excludes inactive players from new selection workflows', () => {
    const db = freshDb();
    addPlayer(db, 'active');
    addPlayer(db, 'inactive', { status: 'inactive' });
    expect(availablePlayers(db).map((p) => p.id)).toEqual(['active']);
  });

  it('keeps division, numerical rating and classification independent', () => {
    const db = dbWithEligibleMatches(9);
    db.players[0].rating = 2.5;
    db.players[0].divisionId = db.settings.divisions[0].id;
    const summary = derivePlayerSummary(db, 'p1')!;
    expect(summary.division?.id).toBe(db.settings.divisions[0].id);
    expect(summary.player.rating).toBe(2.5);
    expect(summary.classification).toBe('Developing');
  });

  it('reports assessment history newest-first with current and reversed flags', () => {
    const db = freshDb();
    addPlayer(db, 'p1', { rating: 2.5 });
    const first = baseline('a1', 2.5, '2026-12-16T09:00:00.000Z');
    const second = baseline('a2', 3.1, '2026-12-16T10:00:00.000Z');
    const reversal: RatingApplication = {
      id: 'r1',
      matchId: null,
      playerId: 'p1',
      ratingBefore: 3.1,
      delta: -0.6,
      ratingAfter: 2.5,
      parameterVersion: null,
      formulaVersion: null,
      timestamp: '2026-12-16T11:00:00.000Z',
      reversalReference: 'a2',
      kind: 'reversal',
      reason: 'fixture',
    };
    db.ratingApplications = [first, second, reversal];

    const summary = derivePlayerSummary(db, 'p1')!;
    expect(summary.currentBaseline?.id).toBe('a1');
    expect(summary.ratingHistory.map((entry) => entry.application.id)).toEqual(['r1', 'a2', 'a1']);
    expect(summary.ratingHistory.find((entry) => entry.application.id === 'a2')?.reversed).toBe(true);
    expect(summary.ratingHistory.find((entry) => entry.application.id === 'a1')?.isCurrentBaseline).toBe(true);
    expect(summary.canReverseCurrentAssessment).toBe(false);
  });

  it('blocks reassessment and reversal once match-based applications exist', () => {
    const db = dbWithEligibleMatches(1, (d) => {
      d.ratingApplications.push(baseline('a1', 2.5, '2026-12-16T09:00:00.000Z'));
      addMatchApplication(d, 'eligible-0', 'p1');
    });
    const summary = derivePlayerSummary(db, 'p1')!;
    expect(summary.canReassess).toBe(false);
    expect(summary.reassessBlockedReason).toMatch(/rating replay/);
    expect(summary.canReverseCurrentAssessment).toBe(false);
    expect(summary.reverseBlockedReason).toMatch(/rating replay/);
  });

  it('returns null for an unknown player', () => {
    expect(derivePlayerSummary(freshDb(), 'missing')).toBeNull();
  });
});
