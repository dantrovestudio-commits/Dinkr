import {
  CLUB_SCHEMA_VERSION,
  type ClubDatabase,
  type ClubSettings,
  type Division,
  type RatingParameters,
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

/** PRD §9.2 initial parameter values. No formula is attached to them yet. */
export const INITIAL_RATING_PARAMETERS: Readonly<RatingParameters> = {
  startingRating: DEFAULT_STARTING_RATING,
  minimumRating: DEFAULT_MINIMUM_RATING,
  kFactor: 0.06,
  marginMultiplier: 0.5,
  expectedOutcomeDivisor: 0.35,
  maximumRatingChange: 0.15,
  maximumRating: null,
  formulaVersion: null,
};

/**
 * Traditional side-out is fixed by PRD §5.2. The scoring defaults are left
 * unresolved (null) because PRD §18.3 blocks inventing them.
 */
export const INITIAL_SCORING_DEFAULTS: Readonly<ScoringDefaults> = {
  mode: "side-out",
  targetScore: null,
  winByTwo: null,
  bestOf: null,
};

export function createDefaultDivisions(): Division[] {
  return DEFAULT_DIVISIONS.map((d, index) => ({
    id: d.id,
    name: d.name,
    sortOrder: index + 1,
    active: true,
  }));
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
    ratingParameters: { ...INITIAL_RATING_PARAMETERS },
    scoringDefaults: { ...INITIAL_SCORING_DEFAULTS },
    openPlayDefaults: {
      // PRD §6.2: doubles is the primary/default Open Play format.
      format: "doubles",
      // No default is specified by the PRD; the host sets it per session.
      maxGamesPerPlayer: null,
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
