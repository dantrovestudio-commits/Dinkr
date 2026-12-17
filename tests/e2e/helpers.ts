import type { Page } from '@playwright/test';

export const LEGACY_LIVE_KEY = 'dinkr.live.v1';
export const CLUB_DB_KEY = 'dinkr.club.v2';
export const CLUB_RESCUE_KEY = 'dinkr.unreadable.dinkr.club.v2';
export const RESTORE_SAFETY_KEY = 'dinkr.club.safety.v2';

export interface LegacyFixtureOptions {
  a?: number;
  b?: number;
  serving?: 'A' | 'B';
  serverNum?: 1 | 2;
  savedAt?: number;
  matchWinner?: 'A' | 'B' | null;
  pendingWinner?: 'A' | 'B' | null;
  gamesWonA?: number;
  gamesWonB?: number;
  endedEarly?: boolean;
  recorded?: boolean;
}

/** Shape accepted by the legacy `loadLiveMatch` validator. */
export function legacyLiveFixture(options: LegacyFixtureOptions = {}) {
  return {
    version: 1 as const,
    savedAt: options.savedAt ?? 1765000000000,
    config: {
      format: 'doubles' as const,
      teamAName: 'Alex & Jordan',
      teamBName: 'Maya & Sofia',
      playersA: ['Alex Rivera', 'Jordan Park'],
      playersB: ['Maya Chen', 'Sofia Reyes'],
      court: 'Riverside Courts · Court 3',
      target: 11,
      winBy2: true,
      firstServer: 'A' as const,
    },
    core: {
      a: options.a ?? 0,
      b: options.b ?? 0,
      serving: options.serving ?? ('A' as const),
      serverNum: options.serverNum ?? (1 as const),
      gamesWonA: options.gamesWonA ?? 0,
      gamesWonB: options.gamesWonB ?? 0,
      gameResults: [] as Array<{ a: number; b: number; winner: 'A' | 'B' }>,
      momentum: [] as Array<'A' | 'B'>,
      log: [] as Array<{ id: string; kind: string; title: string; sub: string; time: string }>,
      rallies: 0,
      longestRally: 0,
      totalShots: 0,
      faultsA: 0,
      faultsB: 0,
      mvpPoints: {} as Record<string, number>,
    },
    history: [] as unknown[],
    shots: 8,
    elapsed: 0,
    paused: false,
    pendingWinner: options.pendingWinner ?? null,
    matchWinner: options.matchWinner ?? null,
    endedEarly: options.endedEarly ?? false,
    timeouts: { A: 0, B: 0 },
    recorded: options.recorded ?? false,
  };
}

export function emptyClubPayload(now = '2026-12-16T10:00:00.000Z') {
  return {
    schemaVersion: 2,
    settings: {
      clubName: '',
      clubDetails: '',
      divisions: [
        { id: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001', name: 'Beginner', sortOrder: 1, active: true },
        { id: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000002', name: 'Advanced Beginner', sortOrder: 2, active: true },
        { id: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000003', name: 'Low Novice', sortOrder: 3, active: true },
        { id: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000004', name: 'High Novice', sortOrder: 4, active: true },
        { id: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000005', name: 'Low Intermediate', sortOrder: 5, active: true },
        { id: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000006', name: 'High Intermediate', sortOrder: 6, active: true },
      ],
      venueIds: [],
      courtIds: [],
      defaultStartingRating: 2.5,
      minimumRating: 2.0,
      ratingParameters: {
        startingRating: 2.5,
        minimumRating: 2.0,
        kFactor: 0.06,
        marginMultiplier: 0.5,
        expectedOutcomeDivisor: 0.35,
        maximumRatingChange: 0.15,
        maximumRating: null,
        formulaVersion: null,
      },
      scoringDefaults: { mode: 'side-out', targetScore: null, winByTwo: null, bestOf: null },
      openPlayDefaults: { format: 'doubles', maxGamesPerPlayer: null },
      updatedAt: now,
    },
    players: [],
    venues: [],
    courts: [],
    openPlaySessions: [],
    sessionParticipants: [],
    matches: [],
    matchResultVersions: [],
    liveMatchSnapshots: [],
    ratingApplications: [],
    events: [],
    eventParticipants: [],
    tournaments: [],
    tournamentEntries: [],
    tournamentPools: [],
    tournamentMatchReferences: [],
    tournamentSnapshots: [],
    activityLog: [],
  };
}

export function backupWithPlayer(name = 'Restored Player', id = 'restored-player-1') {
  const payload = emptyClubPayload();
  payload.players = [
    {
      id,
      fullName: name,
      avatarUrl: '',
      phone: '',
      email: '',
      status: 'active' as const,
      divisionId: '3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001',
      rating: 2.5,
      createdAt: '2026-12-16T10:00:00.000Z',
      updatedAt: '2026-12-16T10:00:00.000Z',
      notes: '',
    },
  ];
  return {
    app: 'Dinkr',
    kind: 'dinkr-backup',
    format: 2,
    schemaVersion: 2,
    exportedAt: '2026-12-16T12:30:00.000Z',
    payload,
  };
}

export async function seedLocalStorage(page: Page, entries: Record<string, string>) {
  await page.addInitScript((items) => {
    if (!location.origin.startsWith('http')) return;
    for (const [key, value] of Object.entries(items)) {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    }
  }, entries);
}

export function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}
