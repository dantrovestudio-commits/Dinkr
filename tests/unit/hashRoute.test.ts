import { describe, expect, it } from 'vitest';
import { hashForRoute, parseHash, parseHashParams } from '../../src/hooks/useHashRoute';

describe('hash route parameters', () => {
  it('decodes a space encoded as +', () => {
    expect(parseHashParams('#/players?player=Alex+Rivera')).toEqual({ player: 'Alex Rivera' });
  });

  it('decodes percent-encoded characters exactly once', () => {
    expect(parseHashParams('#/players?note=caf%C3%A9')).toEqual({ note: 'café' });
    // %2520 is a double-encoded space: one decode must yield the literal "%20".
    expect(parseHashParams('#/players?q=%2520')).toEqual({ q: '%20' });
  });

  it('preserves UUID player IDs', () => {
    const id = '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001';
    expect(parseHashParams(`#/players?player=${id}`)).toEqual({ player: id });
  });

  it('handles missing, empty and malformed parameters safely', () => {
    expect(parseHashParams('#/players')).toEqual({});
    expect(parseHashParams('')).toEqual({});
    expect(parseHashParams('#/players?player=')).toEqual({ player: '' });
    expect(parseHashParams('#/players?player')).toEqual({ player: '' });
    expect(() => parseHashParams('#/players?q=%E0%A4%A')).not.toThrow();
  });

  it('round-trips values serialized by hashForRoute', () => {
    const hash = hashForRoute('players', { player: 'Alex Rivera', note: 'café & court' });
    expect(parseHash(hash)).toBe('players');
    expect(parseHashParams(hash)).toEqual({ player: 'Alex Rivera', note: 'café & court' });
  });
});
