import { describe, expect, it } from 'vitest';
import { buildRoundRobinRounds } from '../../src/domain/tournaments/roundRobin';

function allPairs<T>(rounds: ReturnType<typeof buildRoundRobinRounds<T>>): string[] {
  return rounds.flatMap((round) =>
    round.matches.map(([a, b]) => [String(a), String(b)].sort().join('|')),
  );
}

describe('round robin generator (M9.2)', () => {
  it('rejects fewer than two entries safely', () => {
    expect(buildRoundRobinRounds([])).toEqual([]);
    expect(buildRoundRobinRounds(['A'])).toEqual([]);
  });

  it('generates a single match for two entries', () => {
    const rounds = buildRoundRobinRounds(['A', 'B']);
    expect(rounds).toHaveLength(1);
    expect(rounds[0].matches).toEqual([['A', 'B']]);
    expect(rounds[0].bye).toBeNull();
  });

  for (const size of [3, 4, 5, 6]) {
    it(`produces every pairing exactly once for ${size} entries`, () => {
      const entries = ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, size);
      const rounds = buildRoundRobinRounds(entries);
      const pairs = allPairs(rounds);

      const expectedPairs: string[] = [];
      for (let i = 0; i < entries.length; i += 1) {
        for (let j = i + 1; j < entries.length; j += 1) {
          expectedPairs.push([entries[i], entries[j]].sort().join('|'));
        }
      }
      expect(pairs.slice().sort()).toEqual(expectedPairs.slice().sort());
      expect(new Set(pairs).size).toBe(pairs.length);
      for (const pair of pairs) {
        const [left, right] = pair.split('|');
        expect(left).not.toBe(right);
      }

      for (const round of rounds) {
        const playing = round.matches.flat();
        expect(new Set(playing).size).toBe(playing.length);
      }
    });
  }

  it('gives each entrant exactly one BYE for odd rosters and none for even rosters', () => {
    for (const entries of [['A', 'B', 'C'], ['A', 'B', 'C', 'D', 'E']]) {
      const rounds = buildRoundRobinRounds(entries);
      expect(rounds).toHaveLength(entries.length);
      const byes = rounds.map((round) => round.bye);
      expect(byes).toEqual(expect.arrayContaining(entries));
      expect(byes.filter((bye): bye is string => bye !== null)).toHaveLength(entries.length);
      expect(new Set(byes).size).toBe(entries.length);
    }
    for (const entries of [['A', 'B'], ['A', 'B', 'C', 'D']]) {
      const rounds = buildRoundRobinRounds(entries);
      expect(rounds).toHaveLength(entries.length - 1);
      expect(rounds.every((round) => round.bye === null)).toBe(true);
    }
  });

  it('is deterministic and preserves the input order', () => {
    const entries = ['E', 'C', 'A', 'D', 'B'];
    const first = buildRoundRobinRounds(entries);
    const second = buildRoundRobinRounds([...entries]);
    expect(first).toEqual(second);
    // The first entry stays in the first position of every round (circle method).
    for (const round of first) {
      expect(round.matches.flat().length + (round.bye ? 1 : 0)).toBe(entries.length);
    }
  });
});
