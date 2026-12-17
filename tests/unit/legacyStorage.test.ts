import { beforeEach, describe, expect, it } from 'vitest';
import {
  IMPORT_BACKUP_KEY,
  LIVE_KEY,
  applyBackup,
  createBackup,
  loadChecked,
  loadLiveMatch,
  saveLiveMatch,
  validateBackup,
  writeJSON,
  type LiveMatchInput,
} from '../../src/storage';
import { createMemoryLocalStorage, type MemoryStorage } from './helpers/memoryLocalStorage';

let store: MemoryStorage;

function liveInput(overrides: Partial<LiveMatchInput> = {}): LiveMatchInput {
  return {
    config: {
      format: 'doubles',
      teamAName: 'Alex & Jordan',
      teamBName: 'Maya & Sofia',
      playersA: ['Alex Rivera', 'Jordan Park'],
      playersB: ['Maya Chen', 'Sofia Reyes'],
      court: 'Riverside Courts · Court 3',
      target: 11,
      winBy2: true,
      firstServer: 'A',
    },
    core: {
      a: 0,
      b: 0,
      serving: 'A',
      serverNum: 1,
      gamesWonA: 0,
      gamesWonB: 0,
      gameResults: [],
      momentum: [],
      log: [],
      rallies: 0,
      longestRally: 0,
      totalShots: 0,
      faultsA: 0,
      faultsB: 0,
      mvpPoints: {},
    },
    history: [],
    shots: 8,
    elapsed: 0,
    paused: false,
    pendingWinner: null,
    matchWinner: null,
    endedEarly: false,
    timeouts: { A: 0, B: 0 },
    recorded: false,
    ...overrides,
  };
}

beforeEach(() => {
  store = createMemoryLocalStorage();
  globalThis.localStorage = store;
});

describe('legacy v1 storage characterization (pre-Phase-1 behavior)', () => {
  it('round-trips a valid unfinished live match and rejects a damaged one', () => {
    expect(saveLiveMatch(liveInput({ elapsed: 120 }))).toBe(true);
    const loaded = loadLiveMatch();
    expect(loaded?.version).toBe(1);
    expect(loaded?.elapsed).toBe(120);
    expect(loaded?.config.playersA).toEqual(['Alex Rivera', 'Jordan Park']);

    localStorage.setItem(LIVE_KEY, JSON.stringify({ version: 1, config: {}, core: {} }));
    expect(loadLiveMatch()).toBeNull();
  });

  it('preserves damaged legacy data under a rescue key before returning the fallback', () => {
    const raw = '{"broken":';
    localStorage.setItem('dinkr.history.v1', raw);
    const fallback = loadChecked('dinkr.history.v1', Array.isArray, () => ['fallback']);
    expect(fallback).toEqual(['fallback']);
    expect(localStorage.getItem('dinkr.unreadable.dinkr.history.v1')).toBe(raw);
  });

  it('validates and applies a v1 backup, keeping a safety copy of prior data', () => {
    const history = [
      {
        id: 'h1', opponent: 'Maya Chen & Kenji Tanaka', opponentShort: 'Chen / Tanaka',
        meta: 'Doubles · Riverside', detail: '11–7, 9–11, 11–6', gamesLabel: 'Won in 3 games',
        dateLabel: 'Sat, Dec 12', a: 11, b: 6, winner: 'A', completed: true, color: '#ff6b4a',
      },
    ];
    const stats = { rating: 4.25, winRate: 0.67, sessions: 128, streak: 4, wins: 86, losses: 42 };
    localStorage.setItem('dinkr.history.v1', JSON.stringify([]));
    localStorage.setItem('dinkr.stats.v1', JSON.stringify({ ...stats, rating: 3.5 }));
    writeJSON(IMPORT_BACKUP_KEY, { marker: 'skip' });

    const exportFile = createBackup();
    expect(exportFile.format).toBe(1);
    const incoming = validateBackup(
      JSON.stringify({ ...exportFile, data: { 'dinkr.history.v1': history, 'dinkr.stats.v1': stats } }),
    );
    expect(incoming.ok).toBe(true);
    if (!incoming.ok) return;

    const result = applyBackup(incoming.backup);
    expect(result.ok).toBe(true);
    expect(JSON.parse(localStorage.getItem('dinkr.history.v1')!)).toEqual(history);
    const safety = JSON.parse(localStorage.getItem(IMPORT_BACKUP_KEY)!);
    expect(safety.data['dinkr.history.v1']).toBe('[]');
  });

  it('rejects damaged backup shapes without writing anything', () => {
    const check = validateBackup(
      JSON.stringify({
        app: 'Dinkr', kind: 'dinkr-backup', format: 1, exportedAt: new Date().toISOString(),
        data: { 'dinkr.history.v1': [{ id: 'bad' }] },
      }),
    );
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.error).toMatch(/damaged/i);
    expect(localStorage.getItem('dinkr.history.v1')).toBeNull();
  });

  it('rolls back a failed v1 restore so no partially applied data remains', () => {
    const beforeHistory = JSON.stringify([]);
    const beforeStats = JSON.stringify({ rating: 4.25, winRate: 0.67, sessions: 128, streak: 4, wins: 86, losses: 42 });
    localStorage.setItem('dinkr.history.v1', beforeHistory);
    localStorage.setItem('dinkr.stats.v1', beforeStats);

    const incoming = {
      app: 'Dinkr' as const,
      kind: 'dinkr-backup' as const,
      format: 1 as const,
      exportedAt: new Date().toISOString(),
      data: {
        'dinkr.history.v1': [],
        'dinkr.stats.v1': { rating: 2.5, winRate: 0, sessions: 0, streak: 0, wins: 0, losses: 0 },
      },
    };
    store.failNextSetKey = 'dinkr.stats.v1';
    const result = applyBackup(incoming);
    expect(result.ok).toBe(false);
    expect(result.safetyCopyKept).toBe(true);
    expect(localStorage.getItem('dinkr.history.v1')).toBe(beforeHistory);
    expect(localStorage.getItem('dinkr.stats.v1')).toBe(beforeStats);
  });
});
