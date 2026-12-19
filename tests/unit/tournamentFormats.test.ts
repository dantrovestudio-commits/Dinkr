import { describe, expect, it } from 'vitest';
import {
  bracketSizeFor,
  canonicalSeedOrder,
  drawSeededOrder,
  firstRoundPairings,
  mulberry32Uint32,
  orderEntriesForSeeding,
  orderStandings,
  poolSizesFor,
  snakeAllocate,
  swissDefaultRounds,
  swissPairings,
} from '../../src/domain/tournaments/formats';

describe('deterministic draw (P-2)', () => {
  it('generates reproducible uint32 values from the recorded seed', () => {
    const one = mulberry32Uint32(12345);
    const two = mulberry32Uint32(12345);
    const values = Array.from({ length: 5 }, () => one());
    expect(values).toEqual(Array.from({ length: 5 }, () => two()));
    expect(values.every((value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff)).toBe(true);
    expect(new Set(values).size).toBeGreaterThan(1);
  });

  it('draws in canonical entry-ID order and sorts by value with ID tiebreak', () => {
    const { rawDraws, order } = drawSeededOrder(['e3', 'e1', 'e2'], 99);
    expect(rawDraws.map((draw) => draw.entryId)).toEqual(['e1', 'e2', 'e3']);
    expect([...order].sort()).toEqual(['e1', 'e2', 'e3']);
    for (let index = 1; index < order.length; index += 1) {
      const previous = rawDraws.find((draw) => draw.entryId === order[index - 1])!;
      const current = rawDraws.find((draw) => draw.entryId === order[index])!;
      expect(previous.value < current.value || (previous.value === current.value && previous.entryId < current.entryId)).toBe(true);
    }
  });
});

describe('seeding order (P-1)', () => {
  it('orders manual seeds first, then rating, eligible count and draw', () => {
    const { order } = orderEntriesForSeeding(
      [
        { entryId: 'e1', manualSeed: 2, rating: 2.0, eligibleCount: 0 },
        { entryId: 'e2', manualSeed: 1, rating: 2.0, eligibleCount: 0 },
        { entryId: 'e3', manualSeed: null, rating: 3.0, eligibleCount: 1 },
        { entryId: 'e4', manualSeed: null, rating: 3.0, eligibleCount: 5 },
        { entryId: 'e5', manualSeed: null, rating: 2.5, eligibleCount: 99 },
      ],
      7,
    );
    expect(order.slice(0, 4)).toEqual(['e2', 'e1', 'e4', 'e3']);
    expect(order[4]).toBe('e5');
  });
});

describe('pool sizing and snake allocation (P-3)', () => {
  it('sizes pools exactly per the owner rule', () => {
    expect(poolSizesFor(0)).toEqual([]);
    expect(poolSizesFor(1)).toEqual([1]);
    expect(poolSizesFor(4)).toEqual([4]);
    expect(poolSizesFor(5)).toEqual([3, 2]);
    expect(poolSizesFor(6)).toEqual([3, 3]);
    expect(poolSizesFor(7)).toEqual([4, 3]);
    expect(poolSizesFor(12)).toEqual([3, 3, 3, 3]);
    expect(poolSizesFor(13)).toEqual([4, 3, 3, 3]);
  });

  it('snakes seeds through pools in alternating direction', () => {
    const ordered = Array.from({ length: 12 }, (_, index) => `e${index + 1}`);
    expect(snakeAllocate(ordered, poolSizesFor(12))).toEqual([
      ['e1', 'e8', 'e9'],
      ['e2', 'e7', 'e10'],
      ['e3', 'e6', 'e11'],
      ['e4', 'e5', 'e12'],
    ]);
    expect(() => snakeAllocate(ordered, [4, 4])).toThrow(/Expected 8 entrants/);
  });
});

describe('single elimination (P-6)', () => {
  it('computes bracket size and canonical seed slots', () => {
    expect(bracketSizeFor(0)).toBe(1);
    expect(bracketSizeFor(1)).toBe(1);
    expect(bracketSizeFor(3)).toBe(4);
    expect(bracketSizeFor(8)).toBe(8);
    expect(bracketSizeFor(9)).toBe(16);
    expect(canonicalSeedOrder(1)).toEqual([1]);
    expect(canonicalSeedOrder(2)).toEqual([1, 2]);
    expect(canonicalSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(canonicalSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(() => canonicalSeedOrder(6)).toThrow(/power of two/);
  });

  it('assigns byes to the highest seeds and never creates a bye match', () => {
    const pairings = firstRoundPairings(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
    expect(pairings).toHaveLength(4);
    expect(pairings[0]).toMatchObject({ byeEntryId: 'e1' });
    expect(pairings[1]).toMatchObject({ byeEntryId: null });
    expect(pairings[1].slotA.entryId).toBe('e4');
    expect(pairings[1].slotB.entryId).toBe('e5');
    expect(pairings[2]).toMatchObject({ byeEntryId: 'e2' });
    // Exactly two byes (seeds 1 and 2); the last pairing is a real match.
    expect(pairings[3]).toMatchObject({ byeEntryId: null });
    expect(pairings[3].slotA.entryId).toBe('e3');
    expect(pairings[3].slotB.entryId).toBe('e6');
    expect(pairings.filter((pair) => pair.byeEntryId !== null)).toHaveLength(2);
    // Seeds 1 and 2 are in opposite halves.
    const half = (entryId: string) => pairings.findIndex((pair) => pair.slotA.entryId === entryId || pair.slotB.entryId === entryId) < 2 ? 0 : 1;
    expect(half('e1')).not.toBe(half('e2'));
  });
});

describe('Swiss (SW-1–SW-3)', () => {
  it('derives default rounds with the owner minimum', () => {
    expect(swissDefaultRounds(0)).toBe(0);
    expect(swissDefaultRounds(1)).toBe(0);
    expect(swissDefaultRounds(2)).toBe(1);
    expect(swissDefaultRounds(3)).toBe(3);
    expect(swissDefaultRounds(4)).toBe(3);
    expect(swissDefaultRounds(8)).toBe(3);
    expect(swissDefaultRounds(12)).toBe(4);
  });

  it('pairs similar ranks while avoiding repeats when possible', () => {
    const plain = swissPairings(['p1', 'p2', 'p3', 'p4'], new Map());
    expect(plain).toEqual({ pairs: [['p1', 'p2'], ['p3', 'p4']], bye: null });

    const repeat = swissPairings(
      ['p1', 'p2', 'p3', 'p4'],
      new Map([
        ['p1', new Set(['p2'])],
        ['p2', new Set(['p1'])],
      ]),
    );
    expect(repeat.pairs.some(([a, b]) => (a === 'p1' && b === 'p2') || (a === 'p2' && b === 'p1'))).toBe(false);
  });

  it('gives the bye to the lowest-ranked participant without one', () => {
    const first = swissPairings(['p1', 'p2', 'p3', 'p4', 'p5'], new Map());
    expect(first.bye).toBe('p5');
    expect(first.pairs).toEqual([['p1', 'p2'], ['p3', 'p4']]);
    const second = swissPairings(['p1', 'p2', 'p3', 'p4', 'p5'], new Map(), new Map([['p5', 1]]));
    expect(second.bye).toBe('p4');
  });
});

describe('standings (P-5)', () => {
  it('orders wins, then head-to-head only for exactly two tied teams', () => {
    const twoWay = orderStandings([
      { entryId: 'a', wins: 1, pointDifferential: -2, pointsScored: 10, headToHeadWins: new Set(['b']) },
      { entryId: 'b', wins: 1, pointDifferential: 5, pointsScored: 30 },
      { entryId: 'c', wins: 0, pointDifferential: 0, pointsScored: 5 },
    ]);
    expect(twoWay.ordered).toEqual(['a', 'b', 'c']);

    const threeWay = orderStandings([
      { entryId: 'a', wins: 1, pointDifferential: -2, pointsScored: 10, headToHeadWins: new Set(['b']) },
      { entryId: 'b', wins: 1, pointDifferential: 5, pointsScored: 30 },
      { entryId: 'c', wins: 1, pointDifferential: 1, pointsScored: 20 },
    ]);
    expect(threeWay.ordered).toEqual(['b', 'c', 'a']);
  });

  it('reports an unresolved tie instead of inventing a tiebreak', () => {
    const result = orderStandings([
      { entryId: 'b', wins: 2, pointDifferential: 3, pointsScored: 20 },
      { entryId: 'a', wins: 2, pointDifferential: 3, pointsScored: 20 },
    ]);
    expect(result.unresolvedTies).toEqual([['a', 'b']]);
    expect(result.ordered).toEqual(['a', 'b']); // ID only for presentation
  });
});
