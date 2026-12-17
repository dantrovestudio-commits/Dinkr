import { describe, expect, it } from 'vitest';
import { computeEarlyEndOutcome, isLegacyMatchFinished } from '../../src/components/legacyOutcome';
import type { GameResult } from '../../src/data';

const game = (a: number, b: number, winner: 'A' | 'B'): GameResult => ({ a, b, winner });

function core(overrides: Partial<{
  a: number;
  b: number;
  gamesWonA: number;
  gamesWonB: number;
  gameResults: GameResult[];
}> = {}) {
  return { a: 0, b: 0, gamesWonA: 0, gamesWonB: 0, gameResults: [] as GameResult[], ...overrides };
}

describe('computeEarlyEndOutcome (L-4)', () => {
  it('keeps the completed games unchanged for a normal match completion', () => {
    const games = [game(11, 7, 'A'), game(9, 11, 'B'), game(11, 5, 'A')];
    const outcome = computeEarlyEndOutcome(core({ gamesWonA: 2, gamesWonB: 1, gameResults: games }), null, 'A');
    expect(outcome.winner).toBe('A');
    expect(outcome.games).toEqual(games);
  });

  it('records no partial game when ended early at 0–0', () => {
    const outcome = computeEarlyEndOutcome(core(), null, null);
    expect(outcome.winner).toBe('A');
    expect(outcome.games).toEqual([]);
  });

  it('records the partial game when ended early mid-game', () => {
    const outcome = computeEarlyEndOutcome(core({ a: 5, b: 3 }), null, null);
    expect(outcome.winner).toBe('A');
    expect(outcome.games).toEqual([game(5, 3, 'A')]);
  });

  it('prefers the current-game score when games are tied', () => {
    const outcome = computeEarlyEndOutcome(core({ a: 2, b: 8 }), null, null);
    expect(outcome.winner).toBe('B');
    expect(outcome.games).toEqual([game(2, 8, 'B')]);
  });

  it('prefers games won over the current-game score', () => {
    const outcome = computeEarlyEndOutcome(core({ a: 9, b: 1, gamesWonA: 0, gamesWonB: 1 }), null, null);
    expect(outcome.winner).toBe('B');
  });

  it('does not duplicate a pending game result', () => {
    const games = [game(11, 4, 'A')];
    const outcome = computeEarlyEndOutcome(core({ gamesWonA: 1, gameResults: games }), 'A', null);
    expect(outcome.winner).toBe('A');
    expect(outcome.games).toEqual(games);
  });

  it('does not duplicate the deciding game result', () => {
    const games = [game(11, 4, 'A'), game(11, 6, 'A')];
    const outcome = computeEarlyEndOutcome(core({ gamesWonA: 2, gameResults: games }), null, 'A');
    expect(outcome.winner).toBe('A');
    expect(outcome.games).toEqual(games);
  });

  it('is deterministic across repeated calls so a retry sends identical data', () => {
    const state = core({ a: 7, b: 6, gamesWonA: 1, gamesWonB: 1, gameResults: [game(11, 8, 'A'), game(6, 11, 'B')] });
    const first = computeEarlyEndOutcome(state, null, null);
    const second = computeEarlyEndOutcome(state, null, null);
    expect(second).toEqual(first);
  });
});

describe('isLegacyMatchFinished (L-4)', () => {
  it('is false while a match is still active', () => {
    expect(isLegacyMatchFinished({ matchWinner: null, endedEarly: false })).toBe(false);
  });

  it('is true when the match was decided', () => {
    expect(isLegacyMatchFinished({ matchWinner: 'A', endedEarly: false })).toBe(true);
  });

  it('is true when the match was ended early', () => {
    expect(isLegacyMatchFinished({ matchWinner: null, endedEarly: true })).toBe(true);
  });
});
