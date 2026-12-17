/**
 * Dinkr club domain types (PRD v2.0 §13.2).
 *
 * Phase 1 defines the stable vocabulary and persistence shapes only.
 * Rating calculations, automatic matchmaking and blocked tournament
 * generation rules are intentionally absent.
 */

export const CLUB_SCHEMA_VERSION = 2 as const;

export type ID = string;
export type ISODateTime = string;
export type LocalDate = string; // YYYY-MM-DD
export type LocalTime = string; // HH:mm
export type SideId = "A" | "B";
export type MatchFormat = "singles" | "doubles";
export type ScoringMode = "side-out";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

// ————— Club configuration —————

export interface Division {
  id: ID;
  name: string;
  sortOrder: number;
  active: boolean;
}

/**
 * Initial values come from PRD §9.2. They are configuration only: no rating
 * formula is implemented until the §18.1 release gate is resolved.
 */
export interface RatingParameters {
  startingRating: number;
  minimumRating: number;
  kFactor: number;
  marginMultiplier: number;
  expectedOutcomeDivisor: number;
  maximumRatingChange: number;
  maximumRating: number | null;
  formulaVersion: string | null;
}

/**
 * Traditional side-out is fixed. Target, win-by-two and best-of defaults
 * are `null` until the owner resolves the §18.3 release gate.
 */
export interface ScoringDefaults {
  mode: ScoringMode;
  targetScore: number | null;
  winByTwo: boolean | null;
  bestOf: number | null;
}

export interface ScoringConfig {
  mode: ScoringMode;
  targetScore: number;
  winByTwo: boolean;
  bestOf: number;
}

export interface OpenPlayDefaults {
  format: MatchFormat;
  maxGamesPerPlayer: number | null;
}

export interface ClubSettings {
  clubName: string;
  clubDetails: string;
  divisions: Division[];
  venueIds: ID[];
  courtIds: ID[];
  defaultStartingRating: number;
  minimumRating: number;
  ratingParameters: RatingParameters;
  scoringDefaults: ScoringDefaults;
  openPlayDefaults: OpenPlayDefaults;
  updatedAt: ISODateTime;
}

// ————— People and places —————

export type PlayerStatus = "active" | "inactive";

export interface Player {
  id: ID;
  fullName: string;
  avatarUrl: string;
  phone: string;
  email: string;
  status: PlayerStatus;
  divisionId: ID;
  /** Rating cache. Official history lives in the append-only ledger. */
  rating: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  notes: string;
}

export interface Venue {
  id: ID;
  name: string;
  address: string;
  notes: string;
  active: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Court {
  id: ID;
  venueId: ID;
  name: string;
  sortOrder: number;
  active: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

// ————— Open Play —————

export type OpenPlaySessionStatus = "planned" | "active" | "completed" | "cancelled";

export interface OpenPlaySession {
  id: ID;
  name: string;
  date: LocalDate;
  startTime: LocalTime;
  endTime: LocalTime | null;
  venueId: ID | null;
  courtIds: ID[];
  notes: string;
  format: MatchFormat;
  maxGamesPerPlayer: number | null;
  /** Null until the §18.3 scoring defaults gate is resolved. */
  scoringSnapshot: ScoringConfig | null;
  status: OpenPlaySessionStatus;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

/** Invited/rostered, Present, Late, Sitting out, Departed, Removed. */
export type SessionParticipantStatus =
  | "rostered"
  | "present"
  | "late"
  | "sitting-out"
  | "departed"
  | "removed";

export interface SessionParticipant {
  id: ID;
  sessionId: ID;
  playerId: ID;
  status: SessionParticipantStatus;
  arrivedAt: ISODateTime | null;
  lastAvailableAt: ISODateTime | null;
  departedAt: ISODateTime | null;
  notes: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

// ————— Matches and live snapshots —————

export type MatchCategory =
  | "open-play"
  | "tournament"
  | "event"
  | "practice"
  | "friendly"
  | "standalone"
  | "external-tournament";

export type MatchStatus = "scheduled" | "in-progress" | "completed" | "void";

export interface MatchParticipant {
  playerId: ID;
  /** Display snapshot captured with the match; never used as identity. */
  name: string;
}

export interface MatchSide {
  label: string;
  players: MatchParticipant[];
}

export interface MatchGame {
  gameNumber: number;
  scoreA: number;
  scoreB: number;
  winner: SideId;
}

export interface RatingEligibility {
  eligible: boolean;
  reason: string;
}

export interface Match {
  id: ID;
  category: MatchCategory;
  sessionId: ID | null;
  eventId: ID | null;
  tournamentId: ID | null;
  format: MatchFormat;
  sides: { A: MatchSide; B: MatchSide };
  scoring: ScoringConfig;
  games: MatchGame[];
  winner: SideId | null;
  courtId: ID | null;
  scheduledOrder: number | null;
  status: MatchStatus;
  ratingEligibility: RatingEligibility;
  /** Zero before completion; incremented with every corrected result version. */
  resultVersion: number;
  createdAt: ISODateTime;
  startedAt: ISODateTime | null;
  completedAt: ISODateTime | null;
  updatedAt: ISODateTime;
  notes: string;
  voidReason: string | null;
  voidedAt: ISODateTime | null;
  hostLabel: string | null;
}

export interface MatchResultVersion {
  id: ID;
  matchId: ID;
  version: number;
  games: MatchGame[];
  winner: SideId;
  correctionReason: string | null;
  timestamp: ISODateTime;
  hostLabel: string | null;
}

/**
 * One independent snapshot per active match. Scoring engine internals are
 * stored as JSON so the Phase 3 pure reducer can own their exact shape.
 */
export interface LiveMatchSnapshot {
  id: ID;
  matchId: ID;
  currentGame: number;
  score: { A: number; B: number };
  servingSide: SideId;
  serverNumber: 1 | 2;
  timeouts: { A: number; B: number };
  paused: boolean;
  undoHistory: JsonValue[];
  engineState: JsonObject;
  lastSavedAt: ISODateTime;
}

// ————— Rating ledger (structure only until §18.1 is approved) —————

export type RatingApplicationKind = "match" | "initial-assessment" | "reversal" | "replay";

export interface RatingApplication {
  id: ID;
  matchId: ID | null;
  playerId: ID;
  ratingBefore: number;
  delta: number;
  ratingAfter: number;
  parameterVersion: string | null;
  formulaVersion: string | null;
  timestamp: ISODateTime;
  reversalReference: ID | null;
  kind: RatingApplicationKind;
  reason: string;
}

// ————— Events —————

export type EventStatus = "planned" | "active" | "completed" | "cancelled";

export interface Event {
  id: ID;
  name: string;
  type: string;
  date: LocalDate;
  startTime: LocalTime;
  endTime: LocalTime | null;
  venueId: ID | null;
  description: string;
  capacity: number | null;
  status: EventStatus;
  notes: string;
  linkedTournamentId: ID | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export type EventParticipantStatus =
  | "registered"
  | "checked-in"
  | "late"
  | "withdrawn"
  | "no-show"
  | "waitlisted";

export interface EventParticipant {
  id: ID;
  eventId: ID;
  playerId: ID;
  status: EventParticipantStatus;
  registeredAt: ISODateTime;
  checkedInAt: ISODateTime | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

// ————— Tournaments —————

export type TournamentFormat =
  | "round-robin"
  | "swiss"
  | "pool-play"
  | "single-elimination"
  | "double-elimination"
  | "consolation";

export type TournamentEntryMode = "singles" | "fixed-doubles";
export type TournamentStatus = "draft" | "in-progress" | "completed" | "cancelled";

export interface Tournament {
  id: ID;
  name: string;
  date: LocalDate;
  startTime: LocalTime;
  venueId: ID | null;
  courtIds: ID[];
  format: MatchFormat;
  tournamentFormat: TournamentFormat;
  entryMode: TournamentEntryMode;
  /** Null until the §18.3 scoring defaults gate is resolved. */
  scoringSnapshot: ScoringConfig | null;
  /** Host-supplied or future approved configuration; no algorithm is assumed. */
  seedingConfig: JsonObject;
  qualificationRules: JsonObject;
  status: TournamentStatus;
  rosterLockedAt: ISODateTime | null;
  notes: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export type TournamentEntryStatus = "active" | "checked-in" | "late" | "no-show" | "withdrawn" | "disqualified";

export interface TournamentReplacementAudit {
  timestamp: ISODateTime;
  operation: string;
  summary: string;
}

export interface TournamentEntry {
  id: ID;
  tournamentId: ID;
  name: string;
  playerIds: ID[];
  seed: number | null;
  poolId: ID | null;
  status: TournamentEntryStatus;
  checkedInAt: ISODateTime | null;
  replacementAudit: TournamentReplacementAudit[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface TournamentPool {
  id: ID;
  tournamentId: ID;
  name: string;
  entryIds: ID[];
}

export type TournamentStage =
  | "round-robin"
  | "pool"
  | "swiss"
  | "winners"
  | "losers"
  | "consolation"
  | "final";

export type TournamentSlotRef =
  | { type: "seed"; seed: number }
  | { type: "entrant"; entryId: ID }
  | { type: "winner-of"; matchId: ID }
  | { type: "loser-of"; matchId: ID };

export interface TournamentMatchReference {
  id: ID;
  tournamentId: ID;
  matchId: ID;
  stage: TournamentStage;
  round: number;
  poolId: ID | null;
  slotA: TournamentSlotRef;
  slotB: TournamentSlotRef;
}

export interface TournamentSnapshotPayload {
  tournament: Tournament;
  entries: TournamentEntry[];
  pools: TournamentPool[];
  matches: Match[];
  matchReferences: TournamentMatchReference[];
}

export interface TournamentSnapshot {
  id: ID;
  tournamentId: ID;
  timestamp: ISODateTime;
  reason: string;
  operation: string;
  payload: TournamentSnapshotPayload;
  schemaVersion: number;
}

// ————— Activity log —————

export type ActivityEntityType =
  | "settings"
  | "player"
  | "venue"
  | "court"
  | "open-play-session"
  | "session-participant"
  | "match"
  | "rating-application"
  | "event"
  | "event-participant"
  | "tournament"
  | "tournament-entry"
  | "tournament-pool"
  | "tournament-match"
  | "tournament-snapshot"
  | "club-database";

export interface ActivityLog {
  id: ID;
  timestamp: ISODateTime;
  action: string;
  entityType: ActivityEntityType;
  entityId: ID | null;
  summary: string;
  beforeRef: string | null;
  afterRef: string | null;
}

// ————— The single versioned club database document —————

export interface ClubDatabase {
  schemaVersion: typeof CLUB_SCHEMA_VERSION;
  settings: ClubSettings;
  players: Player[];
  venues: Venue[];
  courts: Court[];
  openPlaySessions: OpenPlaySession[];
  sessionParticipants: SessionParticipant[];
  matches: Match[];
  matchResultVersions: MatchResultVersion[];
  liveMatchSnapshots: LiveMatchSnapshot[];
  ratingApplications: RatingApplication[];
  events: Event[];
  eventParticipants: EventParticipant[];
  tournaments: Tournament[];
  tournamentEntries: TournamentEntry[];
  tournamentPools: TournamentPool[];
  tournamentMatchReferences: TournamentMatchReference[];
  tournamentSnapshots: TournamentSnapshot[];
  activityLog: ActivityLog[];
}
