/**
 * Dinkr club domain types (PRD v2.0 §13.2 + PRD v2.1 Addendum Stage 2).
 *
 * Schema v3 encodes the owner-authorized formulas, scoring presets, event
 * capacity/waitlist/guest records, recurring Open Play series, tournament
 * formats/operations/snapshots and full rating ledger metadata explicitly.
 * All domain values remain plain JSON-serializable data.
 */

export const CLUB_SCHEMA_VERSION = 3 as const;

export const RATING_FORMULA_VERSION = "dinkr-rating-v1" as const;
export const RATING_PARAMETER_VERSION = "dinkr-rating-v1" as const;
export const SEEDING_ALGORITHM_VERSION = "mulberry32-v1" as const;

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

/** Owner-authorized dinkr-rating-v1 parameters. */
export interface RatingParameters {
  startingRating: number;
  minimumRating: number;
  kFactor: number;
  marginMultiplier: number;
  expectedOutcomeDivisor: number;
  maximumRatingChange: number;
  maximumRating: number | null;
  formulaVersion: string;
  parameterVersion: string;
}

/** Approved presets: (11,true,3), (11,true,1), (15,true,1), (21,true,1), (11,true,5). */
export interface ScoringConfig {
  mode: ScoringMode;
  targetScore: number;
  winByTwo: boolean;
  bestOf: number;
}

export type ScoringDefaults = ScoringConfig;

export interface OpenPlayDefaults {
  format: MatchFormat;
  targetCompletedMatches: number;
  /** Soft maximum completed matches per player (default 4). */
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

// ————— Open Play and recurring series —————

export type OpenPlaySessionStatus = "planned" | "active" | "completed" | "cancelled";

export type RecurrencePattern =
  | "daily"
  | "weekly"
  | "selected-weekdays"
  | "every-two-weeks"
  | "monthly";

export interface OpenPlaySeries {
  id: ID;
  name: string;
  startTime: LocalTime;
  endTime: LocalTime | null;
  durationMinutes: number;
  venueId: ID | null;
  courtIds: ID[];
  notes: string;
  format: MatchFormat;
  /** Owner defaults 3 target / 4 soft maximum unless host overrides. */
  targetCompletedMatches: number;
  maxGamesPerPlayer: number | null;
  scoringSnapshot: ScoringConfig;
  pattern: RecurrencePattern;
  /** Local calendar anchor date for weekly/biweekly/monthly patterns. */
  anchorDate: LocalDate;
  /** Weekdays 0=Sunday .. 6=Saturday for selected-weekdays (and anchor weekday). */
  weekdays: number[];
  active: boolean;
  templateRevision: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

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
  targetCompletedMatches: number;
  /** Soft maximum completed matches per player; null means no soft limit. */
  maxGamesPerPlayer: number | null;
  scoringSnapshot: ScoringConfig;
  status: OpenPlaySessionStatus;
  /** Recurring-series linkage. Null for one-time sessions. */
  seriesId: ID | null;
  /** Idempotency key `seriesId|localDate|startTime`. Null for one-time sessions. */
  seriesOccurrenceKey: string | null;
  seriesRevision: number | null;
  /** True when this occurrence was individually edited away from the template. */
  seriesOverride: boolean;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

/** Rostered, Present, Late, Sitting out, Departed, Removed. */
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
  /**
   * Start of the current availability/waiting interval. Assignment clears it;
   * completion/restoration starts a fresh interval.
   */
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
  | "internal-mini-tournament"
  | "event"
  | "practice"
  | "friendly"
  | "exhibition"
  | "standalone"
  | "external-tournament";

export type MatchStatus = "scheduled" | "in-progress" | "completed" | "void";

/** Played matches vs administrative forfeits/walkovers. */
export type MatchResultKind = "played" | "forfeit" | "walkover";

export type MatchAssignmentOrigin = "manual" | "generated" | "regenerated";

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
  /** Parameter snapshot captured with the match for deterministic replay. */
  ratingParameters: RatingParameters;
  games: MatchGame[];
  winner: SideId | null;
  courtId: ID | null;
  scheduledOrder: number | null;
  /** Optional scheduled start instant used by tournament rest checks. */
  scheduledStartAt: ISODateTime | null;
  status: MatchStatus;
  resultKind: MatchResultKind;
  administrativeReason: string | null;
  administrativeActor: string | null;
  ratingEligibility: RatingEligibility;
  /** Zero before completion; incremented with every corrected result version. */
  resultVersion: number;
  /** Locked matches are never modified by automatic generation/regeneration. */
  locked: boolean;
  assignmentOrigin: MatchAssignmentOrigin;
  /** Recorded reason when a host explicitly overrides soft-max/rest gating. */
  overrideReason: string | null;
  /** Downstream bracket/tournament match flagged for host review. */
  reviewRequired: boolean;
  reviewReason: string | null;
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
  resultKind: MatchResultKind;
  games: MatchGame[];
  winner: SideId;
  correctionReason: string | null;
  administrativeReason: string | null;
  administrativeActor: string | null;
  timestamp: ISODateTime;
  hostLabel: string | null;
}

/**
 * One independent snapshot per active match. Scoring engine internals are
 * stored as JSON so the pure side-out engine owns their exact shape.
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

// ————— Rating ledger —————

export type RatingApplicationKind = "match" | "initial-assessment" | "reversal" | "replay";

export interface RatingApplication {
  id: ID;
  matchId: ID | null;
  playerId: ID;
  ratingBefore: number;
  delta: number;
  ratingAfter: number;
  matchCategory: MatchCategory | null;
  /** Full parameter snapshot used for this calculation. */
  calculationParameters: RatingParameters;
  parameterVersion: string;
  formulaVersion: string;
  sourceResultVersion: number | null;
  timestamp: ISODateTime;
  reversalReference: ID | null;
  kind: RatingApplicationKind;
  reason: string;
  /** Supersession metadata: rows are never deleted, only marked superseded. */
  supersededBy: ID | null;
  supersededAt: ISODateTime | null;
  supersededReason: string | null;
  administrator: string | null;
  /** Links replacement/replay rows to the row they replace, when any. */
  replacesApplicationId: ID | null;
  replayBatchId: ID | null;
}

// ————— Events, waitlists and guests —————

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
  /** ISO timestamps bounding registration; null means unrestricted at that end. */
  registrationOpensAt: ISODateTime | null;
  registrationClosesAt: ISODateTime | null;
  status: EventStatus;
  notes: string;
  linkedTournamentId: ID | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

/** A guest is never a permanent Player and never receives a rating. */
export interface Guest {
  id: ID;
  displayName: string;
  phone: string;
  email: string;
  isGuest: true;
  notes: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export type EventRegistrationStatus = "confirmed" | "waitlisted" | "offered" | "cancelled" | "withdrawn";

export type EventAttendanceStatus = "not-recorded" | "checked-in" | "late" | "no-show" | "withdrawn";

export interface EventParticipant {
  id: ID;
  eventId: ID;
  /** Exactly one of playerId/guestId is non-null (XOR). */
  playerId: ID | null;
  guestId: ID | null;
  registrationStatus: EventRegistrationStatus;
  attendanceStatus: EventAttendanceStatus;
  /** Monotonic per-event waitlist position, never reused. */
  waitlistPosition: number | null;
  /** Active promotion offer timestamps (two-hour expiry). */
  offeredAt: ISODateTime | null;
  offerExpiresAt: ISODateTime | null;
  registeredAt: ISODateTime;
  confirmedAt: ISODateTime | null;
  cancelledAt: ISODateTime | null;
  checkedInAt: ISODateTime | null;
  notes: string;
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

export interface TournamentSeedDraw {
  entryId: ID;
  value: number;
}

export interface TournamentSeedingConfig {
  /** Unsigned 32-bit seed used for the deterministic draw. */
  drawSeed?: number;
  algorithm?: typeof SEEDING_ALGORITHM_VERSION;
  /** One raw uint32 draw per unseeded entrant in canonical entry-ID order. */
  rawDraws?: TournamentSeedDraw[];
  /** Persisted seeded entry order (strongest first). */
  order?: ID[];
  seededAt?: ISODateTime | null;
}

export interface TournamentPoolTieResolution {
  poolId: ID;
  advancingEntryIds: ID[];
  reason: string;
  actor: string | null;
  timestamp: ISODateTime;
}

export interface TournamentQualificationRules {
  /** Explicit advancing count per pool; null/absent means configuration required. */
  poolAdvancePerPool?: number | null;
  /** Championship stage generated after pools (or main format). */
  championshipFormat?: "single-elimination" | "round-robin" | "none";
  consolationEnabled?: boolean;
  consolationEntryIds?: ID[];
  consolationEntryStage?: TournamentStage | null;
  /** Swiss host override; null/absent means owner default rounds. */
  swissRounds?: number | null;
  swissDrawsPermitted?: boolean;
  /** Explicitly configured Swiss championship match between top two. */
  swissChampionshipMatch?: boolean;
  /** Qualified entry IDs derived from pool play and persisted at start. */
  qualifiedEntryIds?: ID[];
  /** Explicit host resolution of an unresolved pool tie (P-5). */
  poolTieResolutions?: TournamentPoolTieResolution[];
}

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
  scoringSnapshot: ScoringConfig;
  seedingConfig: TournamentSeedingConfig;
  qualificationRules: TournamentQualificationRules;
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
  actor?: string | null;
  reason?: string | null;
  beforePlayerIds?: ID[];
  afterPlayerIds?: ID[];
  affectedMatchIds?: ID[];
  originalName?: string | null;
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
  /** Original identity retained when a replacement swaps the slot after play. */
  originalName?: string | null;
  originalPlayerIds?: ID[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface TournamentPool {
  id: ID;
  tournamentId: ID;
  name: string;
  entryIds: ID[];
  sortOrder?: number;
}

export type TournamentStage =
  | "round-robin"
  | "pool"
  | "swiss"
  | "winners"
  | "losers"
  | "consolation"
  | "championship"
  | "final"
  | "grand-final-reset";

export type TournamentSlotRef =
  | { type: "seed"; seed: number }
  | { type: "entrant"; entryId: ID }
  | { type: "winner-of"; matchId: ID }
  | { type: "loser-of"; matchId: ID }
  /** Explicit empty bracket slot (a bye side); never a participant. */
  | { type: "empty" };

export interface TournamentMatchReference {
  id: ID;
  tournamentId: ID;
  /**
   * Linked match. Null only while the bracket node is unresolved (its slots
   * still reference source matches) or when it is an explicit bye record.
   */
  matchId: ID | null;
  stage: TournamentStage;
  round: number;
  poolId: ID | null;
  slotA: TournamentSlotRef;
  slotB: TournamentSlotRef;
  /** Optional human label (e.g. "Winners round 1", "Grand Final Reset"). */
  bracketLabel?: string;
  /** Slot position within the round (0-based) for deterministic bracket mapping. */
  position?: number;
  /** Explicit bye: this entrant advanced without a played match. */
  byeEntryId?: ID | null;
  /** Resolved entry identity on each side once the linked match exists. */
  sideEntryIds?: { A: ID | null; B: ID | null };
}

export interface TournamentSnapshotPayload {
  tournament: Tournament;
  entries: TournamentEntry[];
  pools: TournamentPool[];
  matches: Match[];
  matchReferences: TournamentMatchReference[];
  resultVersions: MatchResultVersion[];
  /** Reproducible standings state captured with the snapshot. */
  standings: JsonValue;
  capturedAt: ISODateTime;
}

export interface TournamentSnapshot {
  id: ID;
  tournamentId: ID;
  timestamp: ISODateTime;
  reason: string;
  operation: string;
  payload: TournamentSnapshotPayload;
  schemaVersion: number;
  pinned: boolean;
  /** Known-good recovery anchor: never automatically pruned. */
  knownGood: boolean;
}

// ————— Activity log —————

export type ActivityEntityType =
  | "settings"
  | "player"
  | "venue"
  | "court"
  | "open-play-session"
  | "open-play-series"
  | "session-participant"
  | "match"
  | "rating-application"
  | "event"
  | "event-participant"
  | "event-offer"
  | "guest"
  | "tournament"
  | "tournament-entry"
  | "tournament-pool"
  | "tournament-match"
  | "tournament-snapshot"
  | "tournament-operation"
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
  openPlaySeries: OpenPlaySeries[];
  openPlaySessions: OpenPlaySession[];
  sessionParticipants: SessionParticipant[];
  matches: Match[];
  matchResultVersions: MatchResultVersion[];
  liveMatchSnapshots: LiveMatchSnapshot[];
  ratingApplications: RatingApplication[];
  guests: Guest[];
  events: Event[];
  eventParticipants: EventParticipant[];
  tournaments: Tournament[];
  tournamentEntries: TournamentEntry[];
  tournamentPools: TournamentPool[];
  tournamentMatchReferences: TournamentMatchReference[];
  tournamentSnapshots: TournamentSnapshot[];
  activityLog: ActivityLog[];
}
