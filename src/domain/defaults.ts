import {
  CLUB_SCHEMA_VERSION,
  RATING_FORMULA_VERSION,
  RATING_PARAMETER_VERSION,
  type ClubDatabase,
  type ClubSettings,
  type Division,
  type RatingParameters,
  type ScoringConfig,
  type ScoringDefaults,
} from "./types";

/**
 * Default divisions, in the PRD §4.3 order. They are configuration, not demo
 * club records, and a fresh club database contains nothing else.
 */
export const DEFAULT_DIVISIONS: ReadonlyArray<{ id: string; name: string }> = [
  { id: "3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000001", name: "Beginner" },
  { id: "3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000002", name: "Advanced Beginner" },
  { id: "3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000003", name: "Low Novice" },
  { id: "3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000004", name: "High Novice" },
  { id: "3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000005", name: "Low Intermediate" },
  { id: "3f1d6a7e-6a4b-4d2e-9f0a-1d1a00000006", name: "High Intermediate" },
];

export const DEFAULT_STARTING_RATING = 2.5;
export const DEFAULT_MINIMUM_RATING = 2.0;
export const DEFAULT_TARGET_COMPLETED_MATCHES = 3;
export const DEFAULT_SOFT_MAX_COMPLETED_MATCHES = 4;

/** Owner-authorized dinkr-rating-v1 initial values. */
export const INITIAL_RATING_PARAMETERS: Readonly<RatingParameters> = {
  startingRating: DEFAULT_STARTING_RATING,
  minimumRating: DEFAULT_MINIMUM_RATING,
  kFactor: 0.06,
  marginMultiplier: 0.5,
  expectedOutcomeDivisor: 0.35,
  maximumRatingChange: 0.15,
  maximumRating: null,
  formulaVersion: RATING_FORMULA_VERSION,
  parameterVersion: RATING_PARAMETER_VERSION,
};

/** Approved S-1 scoring presets. No arbitrary target/best-of combination exists. */
export const APPROVED_SCORING_PRESETS: ReadonlyArray<ScoringConfig> = [
  { mode: "side-out", targetScore: 11, winByTwo: true, bestOf: 3 }, // Default / Best 2 of 3
  { mode: "side-out", targetScore: 11, winByTwo: true, bestOf: 1 }, // One game to 11
  { mode: "side-out", targetScore: 15, winByTwo: true, bestOf: 1 }, // Short tournament game
  { mode: "side-out", targetScore: 21, winByTwo: true, bestOf: 1 }, // One game to 21
  { mode: "side-out", targetScore: 11, winByTwo: true, bestOf: 5 }, // Long tournament format
];

export const DEFAULT_SCORING_CONFIG: Readonly<ScoringConfig> = APPROVED_SCORING_PRESETS[0];

/** Traditional side-out only; default games to 11, win by 2, best of 3. */
export const INITIAL_SCORING_DEFAULTS: Readonly<ScoringDefaults> = {
  ...DEFAULT_SCORING_CONFIG,
};

export function createDefaultDivisions(): Division[] {
  return DEFAULT_DIVISIONS.map((d, index) => ({
    id: d.id,
    name: d.name,
    sortOrder: index + 1,
    active: true,
  }));
}

export function createDefaultRatingParameters(): RatingParameters {
  return { ...INITIAL_RATING_PARAMETERS };
}

export function createDefaultScoringConfig(): ScoringConfig {
  return { ...DEFAULT_SCORING_CONFIG };
}

export function createEmptyClubSettings(now: string = new Date().toISOString()): ClubSettings {
  return {
    clubName: "",
    clubDetails: "",
    divisions: createDefaultDivisions(),
    venueIds: [],
    courtIds: [],
    defaultStartingRating: DEFAULT_STARTING_RATING,
    minimumRating: DEFAULT_MINIMUM_RATING,
    ratingParameters: createDefaultRatingParameters(),
    scoringDefaults: createDefaultScoringConfig(),
    openPlayDefaults: {
      // PRD §6.2: doubles is the primary/default Open Play format.
      format: "doubles",
      targetCompletedMatches: DEFAULT_TARGET_COMPLETED_MATCHES,
      maxGamesPerPlayer: DEFAULT_SOFT_MAX_COMPLETED_MATCHES,
    },
    updatedAt: now,
  };
}

/**
 * A fresh club database: default configuration only, zero club records.
 * Never contains seeded players, matches, events, ratings or activity.
 */
export function createEmptyClubDatabase(now: string = new Date().toISOString()): ClubDatabase {
  return {
    schemaVersion: CLUB_SCHEMA_VERSION,
    settings: createEmptyClubSettings(now),
    players: [],
    venues: [],
    courts: [],
    openPlaySeries: [],
    openPlaySessions: [],
    sessionParticipants: [],
    matches: [],
    matchResultVersions: [],
    liveMatchSnapshots: [],
    ratingApplications: [],
    guests: [],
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
