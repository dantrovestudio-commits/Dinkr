import {
  CLUB_SCHEMA_VERSION,
  RATING_FORMULA_VERSION,
  RATING_PARAMETER_VERSION,
  SEEDING_ALGORITHM_VERSION,
  type ActivityEntityType,
  type ClubDatabase,
  type EventParticipant,
  type Match,
  type TournamentSnapshotPayload,
} from "./types";
import { isEngineHistoryContinuous, isSideOutState, readEngineSession } from "./scoring/sideOut";
import { APPROVED_SIDE_OUT_PRESETS } from "./scoring/sideOut";
import { gamesNeeded } from "./scoring/sideOut";

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationOptions {
  /**
   * Replays the stored undo history against the match rules. Used on load and
   * for backup import/export, where the data was not produced by this session.
   */
  verifyHistoryContinuity?: boolean;
}

/**
 * Shape guards below are deliberately plain boolean predicates; the public
 * validator reports detailed issues instead of relying on TypeScript narrowing.
 */
type Guard = (v: unknown) => boolean;

// ————— Primitive helpers —————

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v);
const isNonNegInt = (v: unknown): v is number => isInt(v) && v >= 0;
const isPosInt = (v: unknown): v is number => isInt(v) && v >= 1;
const isUint32 = (v: unknown): v is number => isInt(v) && v >= 0 && v <= 0xffffffff;
const isBool = (v: unknown): v is boolean => typeof v === "boolean";

function isOneOf<T extends string>(values: readonly T[]): (v: unknown) => boolean {
  const set = new Set<string>(values);
  return (v: unknown): boolean => typeof v === "string" && set.has(v);
}

function isNullable(guard: Guard): (v: unknown) => boolean {
  return (v: unknown): boolean => v === null || guard(v);
}

function isArrayOf(guard: Guard): (v: unknown) => boolean {
  return (v: unknown): boolean => Array.isArray(v) && v.every(guard);
}

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const isIsoDateTime = (v: unknown): v is string =>
  typeof v === "string" && ISO_DATETIME_RE.test(v) && !Number.isNaN(Date.parse(v));

const isLocalDate = (v: unknown): v is string => {
  if (typeof v !== "string") return false;
  const m = LOCAL_DATE_RE.exec(v);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
};

const isLocalTime = (v: unknown): v is string => typeof v === "string" && LOCAL_TIME_RE.test(v);

function isJsonValue(v: unknown, depth = 0): boolean {
  if (depth > 80) return false;
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every((item) => isJsonValue(item, depth + 1));
  if (isObj(v)) return Object.values(v).every((item) => isJsonValue(item, depth + 1));
  return false;
}

// ————— Entity shape guards —————

const SIDE_IDS = ["A", "B"] as const;
const MATCH_FORMATS = ["singles", "doubles"] as const;
const MATCH_STATUSES = ["scheduled", "in-progress", "completed", "void"] as const;
const MATCH_CATEGORIES = [
  "open-play", "tournament", "internal-mini-tournament", "event", "practice", "friendly",
  "exhibition", "standalone", "external-tournament",
] as const;
const SESSION_STATUSES = ["planned", "active", "completed", "cancelled"] as const;
const PARTICIPANT_STATUSES = ["rostered", "present", "late", "sitting-out", "departed", "removed"] as const;
const RATING_APP_KINDS = ["match", "initial-assessment", "reversal", "replay"] as const;
const RECURRENCE_PATTERNS = ["daily", "weekly", "selected-weekdays", "every-two-weeks", "monthly"] as const;
const EVENT_STATUSES = ["planned", "active", "completed", "cancelled"] as const;
const EVENT_REGISTRATION_STATUSES = ["confirmed", "waitlisted", "offered", "cancelled", "withdrawn"] as const;
const EVENT_ATTENDANCE_STATUSES = ["not-recorded", "checked-in", "late", "no-show", "withdrawn"] as const;
const MATCH_RESULT_KINDS = ["played", "forfeit", "walkover"] as const;
const MATCH_ASSIGNMENT_ORIGINS = ["manual", "generated", "regenerated"] as const;
const TOURNAMENT_FORMATS = [
  "round-robin", "swiss", "pool-play", "single-elimination", "double-elimination", "consolation",
] as const;
const TOURNAMENT_ENTRY_MODES = ["singles", "fixed-doubles"] as const;
const TOURNAMENT_STATUSES = ["draft", "in-progress", "completed", "cancelled"] as const;
const TOURNAMENT_ENTRY_STATUSES = [
  "active", "checked-in", "late", "no-show", "withdrawn", "disqualified",
] as const;
const TOURNAMENT_STAGES = [
  "round-robin", "pool", "swiss", "winners", "losers", "consolation", "championship", "final", "grand-final-reset",
] as const;
const CHAMPIONSHIP_FORMATS = ["single-elimination", "round-robin", "none"] as const;
const ENTITY_TYPES: readonly ActivityEntityType[] = [
  "settings", "player", "venue", "court", "open-play-session", "open-play-series",
  "session-participant", "match", "rating-application", "event", "event-participant",
  "event-offer", "guest", "tournament", "tournament-entry", "tournament-pool",
  "tournament-match", "tournament-snapshot", "tournament-operation", "club-database",
];

const isSideId = isOneOf(SIDE_IDS);
const isFormat = isOneOf(MATCH_FORMATS);
const isMatchStatus = isOneOf(MATCH_STATUSES);
const isMatchCategory = isOneOf(MATCH_CATEGORIES);
const isSessionStatus = isOneOf(SESSION_STATUSES);
const isParticipantStatus = isOneOf(PARTICIPANT_STATUSES);
const isRatingKind = isOneOf(RATING_APP_KINDS);
const isRecurrencePattern = isOneOf(RECURRENCE_PATTERNS);
const isEventStatus = isOneOf(EVENT_STATUSES);
const isEventRegistrationStatus = isOneOf(EVENT_REGISTRATION_STATUSES);
const isEventAttendanceStatus = isOneOf(EVENT_ATTENDANCE_STATUSES);
const isMatchResultKind = isOneOf(MATCH_RESULT_KINDS);
const isAssignmentOrigin = isOneOf(MATCH_ASSIGNMENT_ORIGINS);
const isTournamentFormat = isOneOf(TOURNAMENT_FORMATS);
const isEntryMode = isOneOf(TOURNAMENT_ENTRY_MODES);
const isTournamentStatus = isOneOf(TOURNAMENT_STATUSES);
const isEntryStatus = isOneOf(TOURNAMENT_ENTRY_STATUSES);
const isTournamentStage = isOneOf(TOURNAMENT_STAGES);
const isChampionshipFormat = isOneOf(CHAMPIONSHIP_FORMATS);
const isEntityType = isOneOf(ENTITY_TYPES);

function hasStrings(o: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((k) => isStr(o[k]));
}
function hasIsoDateTimes(o: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((k) => isIsoDateTime(o[k]));
}
function hasIds(o: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((k) => isNonEmptyStr(o[k]));
}

function isDivision(v: unknown): boolean {
  return isObj(v) && hasIds(v, ["id"]) && isNonEmptyStr(v.name) && isNonNegInt(v.sortOrder) && isBool(v.active);
}

function isApprovedScoringConfig(v: unknown): boolean {
  return (
    isObj(v) &&
    v.mode === "side-out" &&
    isBool(v.winByTwo) &&
    isPosInt(v.targetScore) &&
    isPosInt(v.bestOf) &&
    APPROVED_SIDE_OUT_PRESETS.some(
      (preset) =>
        preset.targetScore === v.targetScore &&
        preset.winByTwo === v.winByTwo &&
        preset.bestOf === v.bestOf,
    )
  );
}

function isRatingParameters(v: unknown): boolean {
  return (
    isObj(v) &&
    isNum(v.startingRating) && v.startingRating >= 0 &&
    isNum(v.minimumRating) && v.minimumRating >= 0 &&
    isNum(v.kFactor) && v.kFactor >= 0 &&
    isNum(v.marginMultiplier) && v.marginMultiplier >= 0 &&
    isNum(v.expectedOutcomeDivisor) && v.expectedOutcomeDivisor > 0 &&
    isNum(v.maximumRatingChange) && v.maximumRatingChange >= 0 &&
    isNullable(isNum)(v.maximumRating) &&
    (v.maximumRating === null || (isNum(v.maximumRating) && v.maximumRating >= v.minimumRating)) &&
    v.formulaVersion === RATING_FORMULA_VERSION &&
    isNonEmptyStr(v.parameterVersion)
  );
}

function isScoringDefaults(v: unknown): boolean {
  return isApprovedScoringConfig(v);
}

function isScoringConfig(v: unknown): boolean {
  return isApprovedScoringConfig(v);
}

function isOpenPlayDefaults(v: unknown): boolean {
  return (
    isObj(v) && isFormat(v.format) &&
    isPosInt(v.targetCompletedMatches) &&
    isNullable(isPosInt)(v.maxGamesPerPlayer)
  );
}

function isClubSettings(v: unknown): boolean {
  return (
    isObj(v) &&
    isStr(v.clubName) && isStr(v.clubDetails) &&
    isArrayOf(isDivision)(v.divisions) &&
    isArrayOf(isNonEmptyStr)(v.venueIds) &&
    isArrayOf(isNonEmptyStr)(v.courtIds) &&
    isNum(v.defaultStartingRating) && isNum(v.minimumRating) &&
    v.minimumRating >= 0 && v.defaultStartingRating >= v.minimumRating &&
    // Mirrored rating settings must agree with the parameter snapshot, and
    // the parameter minimum must not exceed the parameter starting rating.
    isRatingParameters(v.ratingParameters) &&
    isObj(v.ratingParameters) &&
    v.defaultStartingRating === v.ratingParameters.startingRating &&
    v.minimumRating === v.ratingParameters.minimumRating &&
    v.ratingParameters.minimumRating <= v.ratingParameters.startingRating &&
    isScoringDefaults(v.scoringDefaults) &&
    isOpenPlayDefaults(v.openPlayDefaults) &&
    isIsoDateTime(v.updatedAt)
  );
}

function isPlayer(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "divisionId"]) &&
    isNonEmptyStr(v.fullName) &&
    hasStrings(v, ["avatarUrl", "phone", "email", "notes"]) &&
    isOneOf(["active", "inactive"] as const)(v.status) &&
    isNum(v.rating) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isVenue(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isNonEmptyStr(v.name) &&
    hasStrings(v, ["address", "notes"]) && isBool(v.active) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isCourt(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "venueId"]) && isNonEmptyStr(v.name) &&
    isNonNegInt(v.sortOrder) && isBool(v.active) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isOpenPlaySeries(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isNonEmptyStr(v.name) &&
    isLocalTime(v.startTime) && isNullable(isLocalTime)(v.endTime) &&
    isPosInt(v.durationMinutes) &&
    isNullable(isNonEmptyStr)(v.venueId) && isArrayOf(isNonEmptyStr)(v.courtIds) &&
    isStr(v.notes) && isFormat(v.format) &&
    isPosInt(v.targetCompletedMatches) && isNullable(isPosInt)(v.maxGamesPerPlayer) &&
    isScoringConfig(v.scoringSnapshot) &&
    isRecurrencePattern(v.pattern) &&
    isLocalDate(v.anchorDate) &&
    isArrayOf((w) => isInt(w) && w >= 0 && w <= 6)(v.weekdays) &&
    isBool(v.active) && isNonNegInt(v.templateRevision) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isOpenPlaySession(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isNonEmptyStr(v.name) &&
    isLocalDate(v.date) && isLocalTime(v.startTime) && isNullable(isLocalTime)(v.endTime) &&
    isNullable(isNonEmptyStr)(v.venueId) && isArrayOf(isNonEmptyStr)(v.courtIds) &&
    isStr(v.notes) && isFormat(v.format) &&
    isPosInt(v.targetCompletedMatches) &&
    isNullable(isPosInt)(v.maxGamesPerPlayer) &&
    isScoringConfig(v.scoringSnapshot) &&
    isSessionStatus(v.status) &&
    isNullable(isNonEmptyStr)(v.seriesId) &&
    isNullable(isNonEmptyStr)(v.seriesOccurrenceKey) &&
    isNullable(isPosInt)(v.seriesRevision) &&
    isBool(v.seriesOverride) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isSessionParticipant(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "sessionId", "playerId"]) &&
    isParticipantStatus(v.status) &&
    isNullable(isIsoDateTime)(v.arrivedAt) &&
    isNullable(isIsoDateTime)(v.lastAvailableAt) &&
    isNullable(isIsoDateTime)(v.departedAt) &&
    isStr(v.notes) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isMatchParticipant(v: unknown): boolean {
  return isObj(v) && isNonEmptyStr(v.playerId) && isNonEmptyStr(v.name);
}

function isMatchSide(v: unknown): boolean {
  return isObj(v) && isStr(v.label) && isArrayOf(isMatchParticipant)(v.players);
}

function isMatchGame(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (!isPosInt(v.gameNumber) || !isNonNegInt(v.scoreA) || !isNonNegInt(v.scoreB) || !isSideId(v.winner)) {
    return false;
  }
  // A decided game must have a strictly higher score on the winning side.
  return v.winner === "A" ? v.scoreA > v.scoreB : v.scoreB > v.scoreA;
}

function isRatingEligibility(v: unknown): boolean {
  return isObj(v) && isBool(v.eligible) && isStr(v.reason);
}

function isMatch(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) &&
    isMatchCategory(v.category) &&
    isNullable(isNonEmptyStr)(v.sessionId) &&
    isNullable(isNonEmptyStr)(v.eventId) &&
    isNullable(isNonEmptyStr)(v.tournamentId) &&
    isFormat(v.format) &&
    isObj(v.sides) && isMatchSide(v.sides.A) && isMatchSide(v.sides.B) &&
    isScoringConfig(v.scoring) &&
    isRatingParameters(v.ratingParameters) &&
    isArrayOf(isMatchGame)(v.games) &&
    isNullable(isSideId)(v.winner) &&
    isNullable(isNonEmptyStr)(v.courtId) &&
    isNullable(isNonNegInt)(v.scheduledOrder) &&
    isNullable(isIsoDateTime)(v.scheduledStartAt) &&
    isMatchStatus(v.status) &&
    isMatchResultKind(v.resultKind) &&
    isNullable(isStr)(v.administrativeReason) &&
    isNullable(isStr)(v.administrativeActor) &&
    isRatingEligibility(v.ratingEligibility) &&
    isNonNegInt(v.resultVersion) &&
    isBool(v.locked) &&
    isAssignmentOrigin(v.assignmentOrigin) &&
    isNullable(isStr)(v.overrideReason) &&
    isBool(v.reviewRequired) &&
    isNullable(isStr)(v.reviewReason) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"]) &&
    isNullable(isIsoDateTime)(v.startedAt) &&
    isNullable(isIsoDateTime)(v.completedAt) &&
    isStr(v.notes) &&
    isNullable(isStr)(v.voidReason) &&
    isNullable(isIsoDateTime)(v.voidedAt) &&
    isNullable(isStr)(v.hostLabel)
  );
}

function isMatchResultVersion(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "matchId"]) &&
    isPosInt(v.version) &&
    isMatchResultKind(v.resultKind) &&
    isArrayOf(isMatchGame)(v.games) && isSideId(v.winner) &&
    isNullable(isStr)(v.correctionReason) &&
    isNullable(isStr)(v.administrativeReason) &&
    isNullable(isStr)(v.administrativeActor) &&
    isIsoDateTime(v.timestamp) &&
    isNullable(isStr)(v.hostLabel)
  );
}

function isLiveMatchSnapshot(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "matchId"]) &&
    isPosInt(v.currentGame) &&
    isObj(v.score) && isNonNegInt(v.score.A) && isNonNegInt(v.score.B) &&
    isSideId(v.servingSide) && (v.serverNumber === 1 || v.serverNumber === 2) &&
    isObj(v.timeouts) && isNonNegInt(v.timeouts.A) && isNonNegInt(v.timeouts.B) &&
    isBool(v.paused) &&
    isSideOutState(v.engineState) &&
    Array.isArray(v.undoHistory) && v.undoHistory.every(isSideOutState) &&
    isIsoDateTime(v.lastSavedAt)
  );
}

function isRatingApplication(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isNullable(isNonEmptyStr)(v.matchId) &&
    isNonEmptyStr(v.playerId) &&
    isNum(v.ratingBefore) && isNum(v.delta) && isNum(v.ratingAfter) &&
    isNullable(isMatchCategory)(v.matchCategory) &&
    isRatingParameters(v.calculationParameters) &&
    isNonEmptyStr(v.parameterVersion) && isNonEmptyStr(v.formulaVersion) &&
    isNullable(isPosInt)(v.sourceResultVersion) &&
    isIsoDateTime(v.timestamp) && isNullable(isNonEmptyStr)(v.reversalReference) &&
    isRatingKind(v.kind) && isStr(v.reason) &&
    isNullable(isNonEmptyStr)(v.supersededBy) &&
    isNullable(isIsoDateTime)(v.supersededAt) &&
    isNullable(isStr)(v.supersededReason) &&
    isNullable(isStr)(v.administrator) &&
    isNullable(isNonEmptyStr)(v.replacesApplicationId) &&
    isNullable(isNonEmptyStr)(v.replayBatchId)
  );
}

function isGuest(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isNonEmptyStr(v.displayName) &&
    hasStrings(v, ["phone", "email", "notes"]) &&
    v.isGuest === true &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isEvent(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isNonEmptyStr(v.name) && isStr(v.type) &&
    isLocalDate(v.date) && isLocalTime(v.startTime) && isNullable(isLocalTime)(v.endTime) &&
    isNullable(isNonEmptyStr)(v.venueId) && isStr(v.description) &&
    isNullable(isPosInt)(v.capacity) &&
    isNullable(isIsoDateTime)(v.registrationOpensAt) &&
    isNullable(isIsoDateTime)(v.registrationClosesAt) &&
    isEventStatus(v.status) && isStr(v.notes) &&
    isNullable(isNonEmptyStr)(v.linkedTournamentId) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isEventParticipant(v: unknown): boolean {
  if (!isObj(v)) return false;
  const playerIdOk = isNullable(isNonEmptyStr)(v.playerId);
  const guestIdOk = isNullable(isNonEmptyStr)(v.guestId);
  if (!playerIdOk || !guestIdOk) return false;
  const hasPlayer = v.playerId !== null;
  const hasGuest = v.guestId !== null;
  if (hasPlayer === hasGuest) return false;
  return (
    hasIds(v, ["id", "eventId"]) &&
    isEventRegistrationStatus(v.registrationStatus) &&
    isEventAttendanceStatus(v.attendanceStatus) &&
    isNullable(isPosInt)(v.waitlistPosition) &&
    isNullable(isIsoDateTime)(v.offeredAt) &&
    isNullable(isIsoDateTime)(v.offerExpiresAt) &&
    isIsoDateTime(v.registeredAt) &&
    isNullable(isIsoDateTime)(v.confirmedAt) &&
    isNullable(isIsoDateTime)(v.cancelledAt) &&
    isNullable(isIsoDateTime)(v.checkedInAt) &&
    isStr(v.notes) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isTournamentSeedingConfig(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (v.drawSeed !== undefined && !isUint32(v.drawSeed)) return false;
  if (v.algorithm !== undefined && v.algorithm !== SEEDING_ALGORITHM_VERSION) return false;
  if (
    v.rawDraws !== undefined &&
    !isArrayOf((d) => isObj(d) && isNonEmptyStr(d.entryId) && isUint32(d.value))(v.rawDraws)
  ) {
    return false;
  }
  if (v.order !== undefined && !isArrayOf(isNonEmptyStr)(v.order)) return false;
  if (v.seededAt !== undefined && !isNullable(isIsoDateTime)(v.seededAt)) return false;
  return true;
}

function isTournamentQualificationRules(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (v.poolAdvancePerPool !== undefined && !isNullable(isPosInt)(v.poolAdvancePerPool)) return false;
  if (v.championshipFormat !== undefined && !isChampionshipFormat(v.championshipFormat)) return false;
  if (v.consolationEnabled !== undefined && !isBool(v.consolationEnabled)) return false;
  if (v.consolationEntryIds !== undefined && !isArrayOf(isNonEmptyStr)(v.consolationEntryIds)) return false;
  if (v.consolationEntryStage !== undefined && !isNullable(isTournamentStage)(v.consolationEntryStage)) {
    return false;
  }
  if (v.swissRounds !== undefined && !isNullable(isPosInt)(v.swissRounds)) return false;
  if (v.swissDrawsPermitted !== undefined && !isBool(v.swissDrawsPermitted)) return false;
  if (v.swissChampionshipMatch !== undefined && !isBool(v.swissChampionshipMatch)) return false;
  if (v.qualifiedEntryIds !== undefined && !isArrayOf(isNonEmptyStr)(v.qualifiedEntryIds)) return false;
  if (
    v.poolTieResolutions !== undefined &&
    !isArrayOf(
      (resolution) =>
        isObj(resolution) &&
        isNonEmptyStr(resolution.poolId) &&
        isArrayOf(isNonEmptyStr)(resolution.advancingEntryIds) &&
        isNonEmptyStr(resolution.reason) &&
        isNullable(isNonEmptyStr)(resolution.actor) &&
        isIsoDateTime(resolution.timestamp),
    )(v.poolTieResolutions)
  ) {
    return false;
  }
  return true;
}

function isTournament(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isNonEmptyStr(v.name) &&
    isLocalDate(v.date) && isLocalTime(v.startTime) &&
    isNullable(isNonEmptyStr)(v.venueId) && isArrayOf(isNonEmptyStr)(v.courtIds) &&
    isFormat(v.format) && isTournamentFormat(v.tournamentFormat) && isEntryMode(v.entryMode) &&
    (v.format === "singles" ? v.entryMode === "singles" : v.entryMode === "fixed-doubles") &&
    isScoringConfig(v.scoringSnapshot) &&
    isTournamentSeedingConfig(v.seedingConfig) &&
    isTournamentQualificationRules(v.qualificationRules) &&
    isTournamentStatus(v.status) && isNullable(isIsoDateTime)(v.rosterLockedAt) &&
    isStr(v.notes) && hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isReplacementAudit(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (!isIsoDateTime(v.timestamp) || !isNonEmptyStr(v.operation) || !isStr(v.summary)) return false;
  if (v.actor !== undefined && !isNullable(isStr)(v.actor)) return false;
  if (v.reason !== undefined && !isNullable(isStr)(v.reason)) return false;
  if (v.beforePlayerIds !== undefined && !isArrayOf(isNonEmptyStr)(v.beforePlayerIds)) return false;
  if (v.afterPlayerIds !== undefined && !isArrayOf(isNonEmptyStr)(v.afterPlayerIds)) return false;
  if (v.affectedMatchIds !== undefined && !isArrayOf(isNonEmptyStr)(v.affectedMatchIds)) return false;
  if (v.originalName !== undefined && !isNullable(isStr)(v.originalName)) return false;
  return true;
}

function isTournamentEntry(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "tournamentId"]) && isNonEmptyStr(v.name) &&
    isArrayOf(isNonEmptyStr)(v.playerIds) &&
    isNullable(isPosInt)(v.seed) && isNullable(isNonEmptyStr)(v.poolId) &&
    isEntryStatus(v.status) && isNullable(isIsoDateTime)(v.checkedInAt) &&
    isArrayOf(isReplacementAudit)(v.replacementAudit) &&
    (v.originalName === undefined || isNullable(isStr)(v.originalName)) &&
    (v.originalPlayerIds === undefined || isArrayOf(isNonEmptyStr)(v.originalPlayerIds)) &&
    hasIsoDateTimes(v, ["createdAt", "updatedAt"])
  );
}

function isTournamentPool(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "tournamentId"]) && isNonEmptyStr(v.name) &&
    isArrayOf(isNonEmptyStr)(v.entryIds) &&
    (v.sortOrder === undefined || isInt(v.sortOrder))
  );
}

function isTournamentSlotRef(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (v.type === "seed") return isPosInt(v.seed);
  if (v.type === "entrant") return isNonEmptyStr(v.entryId);
  if (v.type === "winner-of" || v.type === "loser-of") return isNonEmptyStr(v.matchId);
  if (v.type === "empty") return true;
  return false;
}

function isTournamentMatchReference(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "tournamentId"]) &&
    isNullable(isNonEmptyStr)(v.matchId) &&
    isTournamentStage(v.stage) && isPosInt(v.round) && isNullable(isNonEmptyStr)(v.poolId) &&
    isTournamentSlotRef(v.slotA) && isTournamentSlotRef(v.slotB) &&
    (v.bracketLabel === undefined || isStr(v.bracketLabel)) &&
    (v.position === undefined || (isInt(v.position) && v.position >= 0)) &&
    (v.byeEntryId === undefined || isNullable(isNonEmptyStr)(v.byeEntryId)) &&
    (v.sideEntryIds === undefined ||
      (isObj(v.sideEntryIds) &&
        isNullable(isNonEmptyStr)(v.sideEntryIds.A) &&
        isNullable(isNonEmptyStr)(v.sideEntryIds.B)))
  );
}

function isTournamentSnapshotPayloadShape(v: unknown): v is TournamentSnapshotPayload {
  return (
    isObj(v) && isTournament(v.tournament) &&
    isArrayOf(isTournamentEntry)(v.entries) &&
    isArrayOf(isTournamentPool)(v.pools) &&
    isArrayOf(isMatch)(v.matches) &&
    isArrayOf(isTournamentMatchReference)(v.matchReferences) &&
    isArrayOf(isMatchResultVersion)(v.resultVersions) &&
    isJsonValue(v.standings) &&
    isIsoDateTime(v.capturedAt)
  );
}

function isTournamentSnapshot(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id", "tournamentId"]) &&
    isIsoDateTime(v.timestamp) && isStr(v.reason) && isStr(v.operation) &&
    isTournamentSnapshotPayloadShape(v.payload) && isPosInt(v.schemaVersion) &&
    isBool(v.pinned) && isBool(v.knownGood) &&
    v.payload.tournament.id === v.tournamentId
  );
}

function isActivityLog(v: unknown): boolean {
  return (
    isObj(v) && hasIds(v, ["id"]) && isIsoDateTime(v.timestamp) &&
    isNonEmptyStr(v.action) && isEntityType(v.entityType) &&
    isNullable(isNonEmptyStr)(v.entityId) &&
    isStr(v.summary) && isNullable(isStr)(v.beforeRef) && isNullable(isStr)(v.afterRef)
  );
}

// ————— Validation helpers —————

function checkArray<T>(value: unknown, guard: (v: unknown) => boolean, path: string, issues: ValidationIssue[]): value is T[] {
  if (!Array.isArray(value)) {
    issues.push({ path, message: "must be an array." });
    return false;
  }
  let ok = true;
  value.forEach((item, index) => {
    if (!guard(item)) {
      issues.push({ path: `${path}[${index}]`, message: "invalid record shape." });
      ok = false;
    }
  });
  return ok;
}

function indexById<T extends { id: string }>(records: T[], path: string, issues: ValidationIssue[]): Map<string, T> {
  const map = new Map<string, T>();
  records.forEach((rec, i) => {
    if (map.has(rec.id)) {
      issues.push({ path: `${path}[${i}].id`, message: `duplicate id "${rec.id}".` });
      return;
    }
    map.set(rec.id, rec);
  });
  return map;
}

function sameSet(a: Iterable<string>, b: Iterable<string>): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const item of sa) if (!sb.has(item)) return false;
  return true;
}

function pushDuplicateRefs(refs: string[], path: string, issues: ValidationIssue[], label: string): void {
  const seen = new Set<string>();
  refs.forEach((ref, i) => {
    if (seen.has(ref)) issues.push({ path: `${path}[${i}]`, message: `duplicate ${label} reference "${ref}".` });
    seen.add(ref);
  });
}

// ————— Public validation —————

/**
 * Detects any cycle in winner-of/loser-of bracket source references.
 * Shared by the live database validator and tournament snapshot payloads.
 */
function bracketReferenceCycle(
  refs: ReadonlyArray<{ matchId: string | null; slotA: { type: string; matchId?: unknown }; slotB: { type: string; matchId?: unknown } }>,
): boolean {
  const refByMatch = new Map<string, (typeof refs)[number]>();
  refs.forEach((ref) => {
    if (ref.matchId !== null && !refByMatch.has(ref.matchId)) refByMatch.set(ref.matchId, ref);
  });
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (matchId: string): boolean => {
    if (visiting.has(matchId)) return true;
    if (visited.has(matchId)) return false;
    const ref = refByMatch.get(matchId);
    if (!ref) return false;
    visiting.add(matchId);
    for (const slot of [ref.slotA, ref.slotB]) {
      if ((slot.type === "winner-of" || slot.type === "loser-of") && typeof slot.matchId === "string" && hasCycle(slot.matchId)) return true;
    }
    visiting.delete(matchId);
    visited.add(matchId);
    return false;
  };
  return refs.some((ref) => ref.matchId !== null && hasCycle(ref.matchId));
}

function derivedRatingEligibility(
  category: Match["category"],
  status: Match["status"],
  resultKind: Match["resultKind"],
): boolean {
  return (
    status === "completed" &&
    resultKind === "played" &&
    (category === "open-play" || category === "internal-mini-tournament")
  );
}

function validateMatchRecord(m: Match, path: string, issues: ValidationIssue[]): void {
  const expectedSize = m.format === "singles" ? 1 : 2;
  const sideA = m.sides.A.players;
  const sideB = m.sides.B.players;
  if (sideA.length !== expectedSize || sideB.length !== expectedSize) {
    issues.push({ path: `${path}.sides`, message: `${m.format} requires exactly ${expectedSize} player(s) per side.` });
  }
  const playerIds = [...sideA, ...sideB].map((p) => p.playerId);
  if (new Set(playerIds).size !== playerIds.length) {
    issues.push({ path: `${path}.sides`, message: "a player cannot appear twice in the same match." });
  }

  const gameNumbers = m.games.map((g) => g.gameNumber);
  if (new Set(gameNumbers).size !== gameNumbers.length) {
    issues.push({ path: `${path}.games`, message: "duplicate game numbers." });
  }

  const expectedEligible = derivedRatingEligibility(m.category, m.status, m.resultKind);
  if (m.ratingEligibility.eligible !== expectedEligible) {
    issues.push({
      path: `${path}.ratingEligibility`,
      message: expectedEligible
        ? "completed valid Open Play / approved internal mini-tournament matches must be rating-eligible."
        : "scheduled, void, non-played or unapproved-category matches cannot be rating-eligible.",
    });
  }
  if (m.resultKind !== "played") {
    if (!m.administrativeReason || !m.administrativeReason.trim()) {
      issues.push({ path: `${path}.administrativeReason`, message: "administrative results require a reason." });
    }
    if (m.status === "completed") {
      const needed = gamesNeeded(m.scoring.bestOf);
      if (m.games.length !== needed) {
        issues.push({ path: `${path}.games`, message: `administrative result requires exactly ${needed} games of 11-0.` });
      }
      m.games.forEach((game, gi) => {
        if (game.winner !== m.winner || game.scoreA + game.scoreB !== 11 || Math.max(game.scoreA, game.scoreB) !== 11 || Math.min(game.scoreA, game.scoreB) !== 0) {
          issues.push({ path: `${path}.games[${gi}]`, message: "administrative result games must be 11-0 for the winner." });
        }
      });
    }
  } else if (m.administrativeReason !== null || m.administrativeActor !== null) {
    issues.push({ path: `${path}.administrativeReason`, message: "only administrative results carry administrative metadata." });
  }

  if (m.status === "scheduled") {
    if (m.winner !== null || m.games.length > 0 || m.resultVersion !== 0 ||
        m.startedAt !== null || m.completedAt !== null) {
      issues.push({ path, message: "a scheduled match must not carry a result or timestamps." });
    }
  }
  if (m.status === "in-progress") {
    if (m.winner !== null || m.resultVersion !== 0 || m.completedAt !== null || m.startedAt === null) {
      issues.push({ path, message: "an in-progress match must have a start time and no final result." });
    }
  }
  if (m.status === "completed") {
    const winsA = m.games.filter((g) => g.winner === "A").length;
    const winsB = m.games.filter((g) => g.winner === "B").length;
    if (m.winner === null || m.completedAt === null || m.resultVersion < 1 || m.games.length === 0) {
      issues.push({ path, message: "a completed match requires games, a winner, a completion time and a result version." });
    } else if (winsA === winsB || (m.winner === "A" ? winsA < winsB : winsB < winsA)) {
      issues.push({ path: `${path}.winner`, message: "winner must be the side with more game wins." });
    }
  }
  if (m.status === "void") {
    if (!m.voidReason || !m.voidReason.trim() || m.voidedAt === null) {
      issues.push({ path, message: "a void match requires a reason and a void timestamp." });
    }
  } else if (m.voidReason !== null || m.voidedAt !== null) {
    issues.push({ path, message: "only a void match may carry void details." });
  }
  if (m.reviewRequired && (!m.reviewReason || !m.reviewReason.trim())) {
    issues.push({ path: `${path}.reviewReason`, message: "review-required matches need a review reason." });
  }
}

export function validateClubDatabase(value: unknown, options: ValidationOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isObj(value)) return [{ path: "", message: "Club database must be an object." }];
  if (value.schemaVersion !== CLUB_SCHEMA_VERSION) {
    return [{ path: "schemaVersion", message: `expected schema version ${CLUB_SCHEMA_VERSION}.` }];
  }
  if (!isClubSettings(value.settings)) {
    const settingsIssues: ValidationIssue[] = [];
    const s = value.settings;
    if (isObj(s)) {
      const rp = isObj(s.ratingParameters) ? s.ratingParameters : null;
      if (rp) {
        if (isNum(s.defaultStartingRating) && isNum(rp.startingRating) && s.defaultStartingRating !== rp.startingRating) {
          settingsIssues.push({ path: "settings.defaultStartingRating", message: "must equal settings.ratingParameters.startingRating." });
        }
        if (isNum(s.minimumRating) && isNum(rp.minimumRating) && s.minimumRating !== rp.minimumRating) {
          settingsIssues.push({ path: "settings.minimumRating", message: "must equal settings.ratingParameters.minimumRating." });
        }
        if (isNum(rp.minimumRating) && isNum(rp.startingRating) && rp.minimumRating > rp.startingRating) {
          settingsIssues.push({ path: "settings.ratingParameters.minimumRating", message: "must not exceed settings.ratingParameters.startingRating." });
        }
      }
    }
    settingsIssues.push({ path: "settings", message: "invalid club settings." });
    return settingsIssues;
  }

  const playersOk = checkArray(value.players, isPlayer, "players", issues);
  const venuesOk = checkArray(value.venues, isVenue, "venues", issues);
  const courtsOk = checkArray(value.courts, isCourt, "courts", issues);
  const seriesOk = checkArray(value.openPlaySeries, isOpenPlaySeries, "openPlaySeries", issues);
  const sessionsOk = checkArray(value.openPlaySessions, isOpenPlaySession, "openPlaySessions", issues);
  const sessionParticipantsOk = checkArray(value.sessionParticipants, isSessionParticipant, "sessionParticipants", issues);
  const matchesOk = checkArray(value.matches, isMatch, "matches", issues);
  const resultVersionsOk = checkArray(value.matchResultVersions, isMatchResultVersion, "matchResultVersions", issues);
  const snapshotsOk = checkArray(value.liveMatchSnapshots, isLiveMatchSnapshot, "liveMatchSnapshots", issues);
  const ratingAppsOk = checkArray(value.ratingApplications, isRatingApplication, "ratingApplications", issues);
  const guestsOk = checkArray(value.guests, isGuest, "guests", issues);
  const eventsOk = checkArray(value.events, isEvent, "events", issues);
  const eventParticipantsOk = checkArray(value.eventParticipants, isEventParticipant, "eventParticipants", issues);
  const tournamentsOk = checkArray(value.tournaments, isTournament, "tournaments", issues);
  const tournamentEntriesOk = checkArray(value.tournamentEntries, isTournamentEntry, "tournamentEntries", issues);
  const tournamentPoolsOk = checkArray(value.tournamentPools, isTournamentPool, "tournamentPools", issues);
  const tournamentRefsOk = checkArray(value.tournamentMatchReferences, isTournamentMatchReference, "tournamentMatchReferences", issues);
  const tournamentSnapshotsOk = checkArray(value.tournamentSnapshots, isTournamentSnapshot, "tournamentSnapshots", issues);
  const activityOk = checkArray(value.activityLog, isActivityLog, "activityLog", issues);

  const allShapesOk = playersOk && venuesOk && courtsOk && seriesOk && sessionsOk && sessionParticipantsOk &&
    matchesOk && resultVersionsOk && snapshotsOk && ratingAppsOk && guestsOk && eventsOk &&
    eventParticipantsOk && tournamentsOk && tournamentEntriesOk && tournamentPoolsOk &&
    tournamentRefsOk && tournamentSnapshotsOk && activityOk;
  if (!allShapesOk) return issues;

  const db = value as unknown as ClubDatabase;
  const settings = db.settings;

  // Divisions & settings references.
  const divisionIds = new Set<string>();
  settings.divisions.forEach((d, i) => {
    if (divisionIds.has(d.id)) issues.push({ path: `settings.divisions[${i}].id`, message: "duplicate division id." });
    divisionIds.add(d.id);
  });
  pushDuplicateRefs(settings.venueIds, "settings.venueIds", issues, "venue");
  pushDuplicateRefs(settings.courtIds, "settings.courtIds", issues, "court");

  const playerById = indexById(db.players, "players", issues);
  const venueById = indexById(db.venues, "venues", issues);
  const courtById = indexById(db.courts, "courts", issues);
  const seriesById = indexById(db.openPlaySeries, "openPlaySeries", issues);
  const sessionById = indexById(db.openPlaySessions, "openPlaySessions", issues);
  indexById(db.sessionParticipants, "sessionParticipants", issues);
  const matchById = indexById(db.matches, "matches", issues);
  indexById(db.matchResultVersions, "matchResultVersions", issues);
  indexById(db.liveMatchSnapshots, "liveMatchSnapshots", issues);
  const ratingAppById = indexById(db.ratingApplications, "ratingApplications", issues);
  const guestById = indexById(db.guests, "guests", issues);
  const eventById = indexById(db.events, "events", issues);
  indexById(db.eventParticipants, "eventParticipants", issues);
  const tournamentById = indexById(db.tournaments, "tournaments", issues);
  const entryById = indexById(db.tournamentEntries, "tournamentEntries", issues);
  const poolById = indexById(db.tournamentPools, "tournamentPools", issues);
  indexById(db.tournamentMatchReferences, "tournamentMatchReferences", issues);
  indexById(db.tournamentSnapshots, "tournamentSnapshots", issues);
  indexById(db.activityLog, "activityLog", issues);

  settings.venueIds.forEach((id) => {
    if (!venueById.has(id)) issues.push({ path: "settings.venueIds", message: `unknown venue "${id}".` });
  });
  if (!sameSet(settings.venueIds, venueById.keys())) {
    issues.push({ path: "settings.venueIds", message: "must list every stored venue exactly once." });
  }
  settings.courtIds.forEach((id) => {
    if (!courtById.has(id)) issues.push({ path: "settings.courtIds", message: `unknown court "${id}".` });
  });
  if (!sameSet(settings.courtIds, courtById.keys())) {
    issues.push({ path: "settings.courtIds", message: "must list every stored court exactly once." });
  }

  db.players.forEach((p, i) => {
    if (!divisionIds.has(p.divisionId)) {
      issues.push({ path: `players[${i}].divisionId`, message: `unknown division "${p.divisionId}".` });
    }
    const maximumRating = settings.ratingParameters.maximumRating;
    if (p.rating < settings.minimumRating) {
      issues.push({ path: `players[${i}].rating`, message: `rating must be at least ${settings.minimumRating}.` });
    }
    if (maximumRating !== null && p.rating > maximumRating) {
      issues.push({ path: `players[${i}].rating`, message: `rating must not exceed ${maximumRating}.` });
    }
  });

  db.courts.forEach((c, i) => {
    if (!venueById.has(c.venueId)) {
      issues.push({ path: `courts[${i}].venueId`, message: `unknown venue "${c.venueId}".` });
    }
  });

  // ————— Recurring series & Open Play sessions —————

  const occurrenceKeys = new Set<string>();
  db.openPlaySeries.forEach((series, i) => {
    if (series.venueId !== null && !venueById.has(series.venueId)) {
      issues.push({ path: `openPlaySeries[${i}].venueId`, message: `unknown venue "${series.venueId}".` });
    }
    pushDuplicateRefs(series.courtIds, `openPlaySeries[${i}].courtIds`, issues, "court");
    series.courtIds.forEach((id) => {
      if (!courtById.has(id)) {
        issues.push({ path: `openPlaySeries[${i}].courtIds`, message: `unknown court "${id}".` });
      }
    });
    const weekdaySet = new Set(series.weekdays);
    if (weekdaySet.size !== series.weekdays.length) {
      issues.push({ path: `openPlaySeries[${i}].weekdays`, message: "duplicate weekday." });
    }
    if (series.pattern === "selected-weekdays" && series.weekdays.length === 0) {
      issues.push({ path: `openPlaySeries[${i}].weekdays`, message: "selected-weekdays requires at least one weekday." });
    }
    if (series.endTime !== null && series.endTime <= series.startTime) {
      issues.push({ path: `openPlaySeries[${i}].endTime`, message: "end time must be later than start time." });
    }
  });

  db.openPlaySessions.forEach((s, i) => {
    if (s.venueId !== null && !venueById.has(s.venueId)) {
      issues.push({ path: `openPlaySessions[${i}].venueId`, message: `unknown venue "${s.venueId}".` });
    }
    pushDuplicateRefs(s.courtIds, `openPlaySessions[${i}].courtIds`, issues, "court");
    s.courtIds.forEach((id) => {
      if (!courtById.has(id)) {
        issues.push({ path: `openPlaySessions[${i}].courtIds`, message: `unknown court "${id}".` });
      }
    });
    if (s.endTime !== null && s.endTime <= s.startTime) {
      issues.push({ path: `openPlaySessions[${i}].endTime`, message: "end time must be later than start time." });
    }
    if (s.seriesId !== null) {
      if (!seriesById.has(s.seriesId)) {
        issues.push({ path: `openPlaySessions[${i}].seriesId`, message: `unknown series "${s.seriesId}".` });
      }
      const expectedKey = `${s.seriesId}|${s.date}|${s.startTime}`;
      if (s.seriesOccurrenceKey !== expectedKey) {
        issues.push({ path: `openPlaySessions[${i}].seriesOccurrenceKey`, message: `series occurrence key must be "${expectedKey}".` });
      }
      if (s.seriesRevision === null) {
        issues.push({ path: `openPlaySessions[${i}].seriesRevision`, message: "series occurrence requires a template revision." });
      }
    } else if (s.seriesOccurrenceKey !== null || s.seriesRevision !== null) {
      issues.push({ path: `openPlaySessions[${i}]`, message: "one-time sessions must not carry series linkage." });
    }
    if (s.seriesOccurrenceKey !== null) {
      if (occurrenceKeys.has(s.seriesOccurrenceKey)) {
        issues.push({ path: `openPlaySessions[${i}].seriesOccurrenceKey`, message: `duplicate occurrence key "${s.seriesOccurrenceKey}".` });
      }
      occurrenceKeys.add(s.seriesOccurrenceKey);
    }
  });

  const participantPairs = new Set<string>();
  db.sessionParticipants.forEach((p, i) => {
    if (!sessionById.has(p.sessionId)) {
      issues.push({ path: `sessionParticipants[${i}].sessionId`, message: `unknown session "${p.sessionId}".` });
    }
    if (!playerById.has(p.playerId)) {
      issues.push({ path: `sessionParticipants[${i}].playerId`, message: `unknown player "${p.playerId}".` });
    }
    const pair = `${p.sessionId}\u0000${p.playerId}`;
    if (participantPairs.has(pair)) {
      issues.push({ path: `sessionParticipants[${i}]`, message: "player is listed twice in the same session." });
    }
    participantPairs.add(pair);
  });

  // ————— Matches, result versions and live snapshots —————

  const snapshotByMatch = new Map<string, number>();
  db.liveMatchSnapshots.forEach((s, i) => {
    if (snapshotByMatch.has(s.matchId)) {
      issues.push({ path: `liveMatchSnapshots[${i}].matchId`, message: "more than one live snapshot for the same match." });
    }
    snapshotByMatch.set(s.matchId, i);
    const m = matchById.get(s.matchId);
    if (!m) {
      issues.push({ path: `liveMatchSnapshots[${i}].matchId`, message: `unknown match "${s.matchId}".` });
    } else if (m.status !== "in-progress") {
      issues.push({ path: `liveMatchSnapshots[${i}].matchId`, message: "only an in-progress match may have a live snapshot." });
    }
    // The mirrored snapshot fields must agree with the authoritative engine state.
    const engine = s.engineState;
    if (isSideOutState(engine)) {
      if (s.score.A !== engine.score.A || s.score.B !== engine.score.B) {
        issues.push({ path: `liveMatchSnapshots[${i}].score`, message: "score must match the scoring engine state." });
      }
      if (s.servingSide !== engine.serving) {
        issues.push({ path: `liveMatchSnapshots[${i}].servingSide`, message: "serving side must match the scoring engine state." });
      }
      const expectedServerNumber = m?.format === "singles" ? 1 : engine.serverNumber;
      if (s.serverNumber !== expectedServerNumber) {
        issues.push({ path: `liveMatchSnapshots[${i}].serverNumber`, message: "server number must match the scoring engine state." });
      }
      if (m?.format === "singles") {
        if (engine.serverIndex !== 0) {
          issues.push({ path: `liveMatchSnapshots[${i}].engineState.serverIndex`, message: "singles has one server and must use player index 0." });
        }
        const positionsReferenceOnlyPlayerZero = (["A", "B"] as const).every(
          (side) => engine.positions[side][0] === 0 && engine.positions[side][1] === 0,
        );
        if (!positionsReferenceOnlyPlayerZero) {
          issues.push({ path: `liveMatchSnapshots[${i}].engineState.positions`, message: "singles court positions must reference only player index 0." });
        }
      } else if (m) {
        for (const side of ["A", "B"] as const) {
          const [right, left] = engine.positions[side];
          if (right === left) {
            issues.push({ path: `liveMatchSnapshots[${i}].engineState.positions`, message: "doubles court positions must reference two different players." });
          }
        }
      }
      if (options.verifyHistoryContinuity && m) {
        const session = readEngineSession(engine, s.undoHistory);
        if (session && !isEngineHistoryContinuous(session, m.scoring, m.format)) {
          issues.push({
            path: `liveMatchSnapshots[${i}].undoHistory`,
            message: "undo history is not a continuous scoring sequence for this match.",
          });
        }
      }
    }
  });

  db.matches.forEach((m, i) => {
    const path = `matches[${i}]`;
    validateMatchRecord(m, path, issues);
    const playerIds = [...m.sides.A.players, ...m.sides.B.players].map((p) => p.playerId);
    playerIds.forEach((id) => {
      if (!playerById.has(id)) issues.push({ path: `${path}.sides`, message: `unknown player "${id}".` });
    });

    if (m.sessionId !== null && !sessionById.has(m.sessionId)) {
      issues.push({ path: `${path}.sessionId`, message: `unknown session "${m.sessionId}".` });
    }
    if (m.sessionId !== null && m.tournamentId !== null) {
      issues.push({ path, message: "a match cannot belong to both a session and a tournament." });
    }
    if (m.eventId !== null && !eventById.has(m.eventId)) {
      issues.push({ path: `${path}.eventId`, message: `unknown event "${m.eventId}".` });
    }
    if (m.tournamentId !== null && !tournamentById.has(m.tournamentId)) {
      issues.push({ path: `${path}.tournamentId`, message: `unknown tournament "${m.tournamentId}".` });
    }
    if (m.courtId !== null && !courtById.has(m.courtId)) {
      issues.push({ path: `${path}.courtId`, message: `unknown court "${m.courtId}".` });
    }
    if (m.sessionId !== null) {
      const session = sessionById.get(m.sessionId);
      if (session) {
        if (m.category !== "open-play") {
          issues.push({ path: `${path}.category`, message: "a session-linked match must use the open-play category." });
        }
        if (m.courtId !== null && !session.courtIds.includes(m.courtId)) {
          issues.push({ path: `${path}.courtId`, message: "court is not assigned to this session." });
        }
        playerIds.forEach((playerId) => {
          const rostered = db.sessionParticipants.some(
            (participant) => participant.sessionId === m.sessionId && participant.playerId === playerId,
          );
          if (!rostered) {
            issues.push({ path: `${path}.sides`, message: `player "${playerId}" is not on the session roster.` });
          }
        });
      }
    }
    if (m.tournamentId !== null && m.category !== "tournament") {
      issues.push({ path: `${path}.category`, message: "a tournament-linked match must use the tournament category." });
    }
    if (m.eventId !== null && m.category !== "event") {
      issues.push({ path: `${path}.category`, message: "an event-linked match must use the event category." });
    }
  });

  // No player may be in two simultaneous in-progress matches.
  const activePlayerMatch = new Map<string, string>();
  db.matches.forEach((m) => {
    if (m.status !== "in-progress") return;
    [...m.sides.A.players, ...m.sides.B.players].forEach((p) => {
      const existing = activePlayerMatch.get(p.playerId);
      if (existing && existing !== m.id) {
        issues.push({ path: `matches`, message: `player "${p.playerId}" is in two simultaneous in-progress matches.` });
      }
      activePlayerMatch.set(p.playerId, m.id);
    });
  });

  // A court can host only one in-progress match at a time.
  const activeCourtMatch = new Map<string, string>();
  db.matches.forEach((m) => {
    if (m.status !== "in-progress" || m.courtId === null) return;
    const existing = activeCourtMatch.get(m.courtId);
    if (existing && existing !== m.id) {
      issues.push({ path: `matches`, message: `court "${m.courtId}" is used by two simultaneous in-progress matches.` });
    }
    activeCourtMatch.set(m.courtId, m.id);
  });

  // Scheduled matches sharing a queue position are treated as simultaneous:
  // no player and no court may appear twice in the same position.
  const scheduledPlayerSlots = new Map<string, string>();
  const scheduledCourtSlots = new Map<string, string>();
  db.matches.forEach((m) => {
    if (m.status !== "scheduled" || m.scheduledOrder === null) return;
    const slot = String(m.scheduledOrder);
    [...m.sides.A.players, ...m.sides.B.players].forEach((p) => {
      const key = `${slot}\u0000${p.playerId}`;
      const existing = scheduledPlayerSlots.get(key);
      if (existing && existing !== m.id) {
        issues.push({ path: `matches`, message: `player "${p.playerId}" is scheduled in two simultaneous matches (queue position ${slot}).` });
      }
      scheduledPlayerSlots.set(key, m.id);
    });
    if (m.courtId !== null) {
      const key = `${slot}\u0000${m.courtId}`;
      const existing = scheduledCourtSlots.get(key);
      if (existing && existing !== m.id) {
        issues.push({ path: `matches`, message: `court "${m.courtId}" is scheduled for two simultaneous matches (queue position ${slot}).` });
      }
      scheduledCourtSlots.set(key, m.id);
    }
  });

  const versionKeys = new Set<string>();
  const versionsByMatch = new Map<string, typeof db.matchResultVersions>();
  db.matchResultVersions.forEach((v, i) => {
    const key = `${v.matchId}\u0000${v.version}`;
    if (versionKeys.has(key)) {
      issues.push({ path: `matchResultVersions[${i}]`, message: "duplicate result version for this match." });
    }
    versionKeys.add(key);
    const match = matchById.get(v.matchId);
    if (!match) {
      issues.push({ path: `matchResultVersions[${i}].matchId`, message: `unknown match "${v.matchId}".` });
      return;
    }
    if (match.status !== "completed" && match.status !== "void") {
      issues.push({ path: `matchResultVersions[${i}].matchId`, message: "only completed or void matches may have result versions." });
    }
    const list = versionsByMatch.get(v.matchId) ?? [];
    list.push(v);
    versionsByMatch.set(v.matchId, list);
  });

  db.matches.forEach((m, i) => {
    const versions = versionsByMatch.get(m.id) ?? [];
    if (m.status === "completed") {
      const current = versions.find((v) => v.version === m.resultVersion);
      if (!current) {
        issues.push({ path: `matches[${i}].resultVersion`, message: "completed match is missing its current result version." });
      } else {
        if (current.winner !== m.winner || JSON.stringify(current.games) !== JSON.stringify(m.games)) {
          issues.push({ path: `matches[${i}].resultVersion`, message: "current result version does not match the match result." });
        }
        if (current.resultKind !== m.resultKind) {
          issues.push({ path: `matches[${i}].resultVersion`, message: "current result version result kind does not match the match." });
        }
      }
    }
  });

  // ————— Rating ledger (structural integrity; no formula in validation) —————

  // Only a valid reversal of an original application marks that application
  // reversed. Invalid references never suppress the checks below, and a
  // reversal can never target another reversal (no chains or cycles).
  const reversedIds = new Set<string>();
  db.ratingApplications.forEach((a, i) => {
    if (a.kind !== "reversal") {
      if (a.reversalReference !== null) {
        issues.push({ path: `ratingApplications[${i}].reversalReference`, message: "only a reversal application may carry a reversal reference." });
      }
    } else if (a.reversalReference !== null) {
      if (a.reversalReference === a.id) {
        issues.push({ path: `ratingApplications[${i}].reversalReference`, message: "an application cannot reverse itself." });
      } else {
        const target = ratingAppById.get(a.reversalReference);
        if (!target) {
          issues.push({ path: `ratingApplications[${i}].reversalReference`, message: `unknown application "${a.reversalReference}".` });
        } else {
          let valid = true;
          if (target.playerId !== a.playerId) {
            issues.push({ path: `ratingApplications[${i}].reversalReference`, message: "a reversal must reference the same player." });
            valid = false;
          }
          if (target.kind === "reversal") {
            issues.push({ path: `ratingApplications[${i}].reversalReference`, message: "a reversal may only target an original, non-reversal application." });
            valid = false;
          }
          if (a.matchId !== target.matchId) {
            issues.push({ path: `ratingApplications[${i}].matchId`, message: "a reversal must reference the same match as its target." });
            valid = false;
          }
          if (reversedIds.has(target.id)) {
            issues.push({ path: `ratingApplications[${i}].reversalReference`, message: "this application has already been reversed." });
            valid = false;
          }
          if (valid) reversedIds.add(target.id);
        }
      }
    }
    if (a.kind === "initial-assessment" && a.matchId !== null) {
      issues.push({ path: `ratingApplications[${i}].matchId`, message: "an initial assessment must not reference a match." });
    }
    if (a.kind === "initial-assessment") {
      // Approved M2 semantics: a baseline snapshot, never a rating change.
      if (a.delta !== 0) {
        issues.push({ path: `ratingApplications[${i}].delta`, message: "an initial assessment is a baseline and must have a zero delta." });
      }
      if (a.ratingBefore !== a.ratingAfter) {
        issues.push({ path: `ratingApplications[${i}].ratingAfter`, message: "an initial assessment must keep the same rating before and after." });
      }
    }
    if ((a.kind === "match" || a.kind === "replay") && a.matchId === null) {
      issues.push({ path: `ratingApplications[${i}].matchId`, message: `${a.kind} application requires a match.` });
    }
    if (a.kind === "reversal" && a.reversalReference === null) {
      issues.push({ path: `ratingApplications[${i}].reversalReference`, message: "a reversal requires a reversal reference." });
    }
    if (a.playerId && !playerById.has(a.playerId)) {
      issues.push({ path: `ratingApplications[${i}].playerId`, message: `unknown player "${a.playerId}".` });
    }
    if (a.matchId !== null && !matchById.has(a.matchId)) {
      issues.push({ path: `ratingApplications[${i}].matchId`, message: `unknown match "${a.matchId}".` });
    }
    if (Math.abs(a.ratingBefore + a.delta - a.ratingAfter) > 1e-6) {
      issues.push({ path: `ratingApplications[${i}]`, message: "ratingAfter must equal ratingBefore + delta." });
    }
    if (a.supersededBy !== null) {
      const replacement = ratingAppById.get(a.supersededBy);
      if (!replacement) {
        issues.push({ path: `ratingApplications[${i}].supersededBy`, message: `unknown replacement application "${a.supersededBy}".` });
      } else if (replacement.replacesApplicationId !== a.id) {
        issues.push({ path: `ratingApplications[${i}].supersededBy`, message: "replacement application must link back to the superseded row." });
      }
      if (a.supersededAt === null) {
        issues.push({ path: `ratingApplications[${i}].supersededAt`, message: "a row with a supersededBy link requires a supersession timestamp." });
      }
    } else if (a.supersededAt !== null && a.kind !== "initial-assessment") {
      // Retired rows (voided/cancelled source) have no replacement and keep a timestamp/reason.
      if (a.supersededReason === null || !a.supersededReason.trim()) {
        issues.push({ path: `ratingApplications[${i}].supersededReason`, message: "a superseded row requires a reason." });
      }
    }
    if (a.replacesApplicationId !== null) {
      const replaced = ratingAppById.get(a.replacesApplicationId);
      if (!replaced) {
        issues.push({ path: `ratingApplications[${i}].replacesApplicationId`, message: `unknown replaced application "${a.replacesApplicationId}".` });
      } else if (replaced.matchId !== a.matchId || replaced.playerId !== a.playerId) {
        issues.push({ path: `ratingApplications[${i}].replacesApplicationId`, message: "replacement must reference the same match and player." });
      } else if (replaced.supersededBy !== a.id && reversedIds.has(replaced.id) === false) {
        // Link is expected for corrected rows; a voided retirement creates no replacement.
        issues.push({ path: `ratingApplications[${i}].replacesApplicationId`, message: "replaced application must be marked superseded by this replacement." });
      }
    }
    if (a.formulaVersion !== RATING_FORMULA_VERSION) {
      issues.push({ path: `ratingApplications[${i}].formulaVersion`, message: `unsupported formula version "${a.formulaVersion}".` });
    }
    if (a.parameterVersion !== RATING_PARAMETER_VERSION) {
      issues.push({ path: `ratingApplications[${i}].parameterVersion`, message: `unsupported parameter version "${a.parameterVersion}".` });
    }
    if (a.kind === "match" || a.kind === "replay") {
      const match = a.matchId !== null ? matchById.get(a.matchId) : undefined;
      if (match) {
        if (a.matchCategory !== match.category) {
          issues.push({ path: `ratingApplications[${i}].matchCategory`, message: "match category must match the referenced match." });
        }
        if (a.sourceResultVersion === null) {
          issues.push({ path: `ratingApplications[${i}].sourceResultVersion`, message: "match applications require a source result version." });
        }
      }
    }
  });

  const activeApplications = new Map<string, string>();
  db.ratingApplications.forEach((a, i) => {
    if (
      a.matchId === null || reversedIds.has(a.id) ||
      a.supersededAt !== null || a.supersededBy !== null
    ) {
      return;
    }
    const match = matchById.get(a.matchId);
    if (!match || match.status !== "completed" || !match.ratingEligibility.eligible) {
      issues.push({ path: `ratingApplications[${i}]`, message: "an active rating application requires a completed, eligible match." });
    } else {
      if (match.resultKind !== "played") {
        issues.push({ path: `ratingApplications[${i}]`, message: "administrative results never create rating applications." });
      }
      if (a.sourceResultVersion !== match.resultVersion) {
        issues.push({ path: `ratingApplications[${i}].sourceResultVersion`, message: "active application must reference the match's current result version." });
      }
      if (a.matchCategory !== match.category) {
        issues.push({ path: `ratingApplications[${i}].matchCategory`, message: "active application must reference the match category." });
      }
    }
    const key = `${a.matchId}\u0000${a.playerId}`;
    if (activeApplications.has(key)) {
      issues.push({ path: `ratingApplications[${i}]`, message: "a match may have at most one active rating application per player." });
    }
    activeApplications.set(key, a.id);
  });

  // ————— Guests & Events —————
  db.guests.forEach((g, i) => {
    if (!g.displayName.trim()) {
      issues.push({ path: `guests[${i}].displayName`, message: "guest display name is required." });
    }
  });

  db.events.forEach((e, i) => {
    if (e.venueId !== null && !venueById.has(e.venueId)) {
      issues.push({ path: `events[${i}].venueId`, message: `unknown venue "${e.venueId}".` });
    }
    if (e.linkedTournamentId !== null && !tournamentById.has(e.linkedTournamentId)) {
      issues.push({ path: `events[${i}].linkedTournamentId`, message: `unknown tournament "${e.linkedTournamentId}".` });
    }
    if (e.registrationOpensAt !== null && e.registrationClosesAt !== null && e.registrationClosesAt <= e.registrationOpensAt) {
      issues.push({ path: `events[${i}].registrationClosesAt`, message: "registration close must be after registration open." });
    }
    if (e.endTime !== null && e.endTime <= e.startTime) {
      issues.push({ path: `events[${i}].endTime`, message: "event end time must be later than start time." });
    }
  });

  const eventParticipantPairs = new Set<string>();
  const waitlistPositions = new Map<string, Set<number>>();
  const confirmedCounts = new Map<string, number>();
  const offeredCounts = new Map<string, number>();
  const isActiveRegistration = (status: EventParticipant["registrationStatus"]) =>
    status === "confirmed" || status === "waitlisted" || status === "offered";
  db.eventParticipants.forEach((p, i) => {
    const path = `eventParticipants[${i}]`;
    const event = eventById.get(p.eventId);
    if (!event) {
      issues.push({ path: `${path}.eventId`, message: `unknown event "${p.eventId}".` });
    }
    if (p.playerId !== null) {
      if (!playerById.has(p.playerId)) {
        issues.push({ path: `${path}.playerId`, message: `unknown player "${p.playerId}".` });
      }
      const pair = `${p.eventId}\u0000player\u0000${p.playerId}`;
      if (isActiveRegistration(p.registrationStatus) && eventParticipantPairs.has(pair)) {
        issues.push({ path, message: "player is listed twice on the same event." });
      }
      if (isActiveRegistration(p.registrationStatus)) eventParticipantPairs.add(pair);
    }
    if (p.guestId !== null) {
      if (!guestById.has(p.guestId)) {
        issues.push({ path: `${path}.guestId`, message: `unknown guest "${p.guestId}".` });
      }
      const pair = `${p.eventId}\u0000guest\u0000${p.guestId}`;
      if (isActiveRegistration(p.registrationStatus) && eventParticipantPairs.has(pair)) {
        issues.push({ path, message: "guest is listed twice on the same event." });
      }
      if (isActiveRegistration(p.registrationStatus)) eventParticipantPairs.add(pair);
    }
    const isOffer = p.registrationStatus === "offered";
    const isWaitlisted = p.registrationStatus === "waitlisted";
    if (p.waitlistPosition !== null) {
      // Positions are unique across all rows, including retired ones, so a
      // cancelled/withdrawn registration's number is never reused.
      const seen = waitlistPositions.get(p.eventId) ?? new Set<number>();
      if (seen.has(p.waitlistPosition)) {
        issues.push({ path: `${path}.waitlistPosition`, message: "waitlist position is duplicated for this event." });
      }
      seen.add(p.waitlistPosition);
      waitlistPositions.set(p.eventId, seen);
    }
    if (isOffer || isWaitlisted) {
      if (p.waitlistPosition === null) {
        issues.push({ path: `${path}.waitlistPosition`, message: "waitlisted/offered participants require a waitlist position." });
      }
    } else if (p.waitlistPosition !== null && p.registrationStatus !== "cancelled" && p.registrationStatus !== "withdrawn") {
      issues.push({ path: `${path}.waitlistPosition`, message: "only waitlisted/offered (or retired historical) participants carry a waitlist position." });
    }
    if (isOffer) {
      if (p.offeredAt === null || p.offerExpiresAt === null) {
        issues.push({ path: `${path}.offeredAt`, message: "pending offers require offeredAt and offerExpiresAt." });
      } else if (p.offerExpiresAt <= p.offeredAt) {
        issues.push({ path: `${path}.offerExpiresAt`, message: "offer expiry must be after offer creation." });
      }
      offeredCounts.set(p.eventId, (offeredCounts.get(p.eventId) ?? 0) + 1);
    } else if (p.offeredAt !== null || p.offerExpiresAt !== null) {
      issues.push({ path: `${path}.offeredAt`, message: "only offered participants carry offer timestamps." });
    }
    if (p.registrationStatus === "confirmed") {
      confirmedCounts.set(p.eventId, (confirmedCounts.get(p.eventId) ?? 0) + 1);
      if (p.confirmedAt === null) {
        issues.push({ path: `${path}.confirmedAt`, message: "confirmed registrations require a confirmation timestamp." });
      }
    }
    if (p.attendanceStatus === "checked-in" || p.attendanceStatus === "late") {
      if (p.checkedInAt === null) {
        issues.push({ path: `${path}.checkedInAt`, message: "checked-in/late attendance requires a check-in timestamp." });
      }
      if (p.registrationStatus !== "confirmed") {
        issues.push({ path: `${path}.attendanceStatus`, message: "only confirmed registrations may record attendance." });
      }
    } else if (p.attendanceStatus === "no-show" || p.attendanceStatus === "withdrawn") {
      if (p.registrationStatus !== "confirmed" && p.registrationStatus !== "withdrawn" && p.registrationStatus !== "cancelled") {
        issues.push({ path: `${path}.attendanceStatus`, message: "attendance requires a confirmed/withdrawn registration." });
      }
    }
  });
  db.events.forEach((e, i) => {
    const confirmed = confirmedCounts.get(e.id) ?? 0;
    const offered = offeredCounts.get(e.id) ?? 0;
    if (e.capacity !== null) {
      if (confirmed > e.capacity) {
        issues.push({ path: `events[${i}].capacity`, message: "capacity must not be below the confirmed registration count." });
      }
      if (confirmed + offered > e.capacity) {
        issues.push({ path: `events[${i}].capacity`, message: "pending offers reserve places and must fit within capacity." });
      }
    }
  });

  // ————— Tournaments —————

  db.tournaments.forEach((t, i) => {
    if (t.venueId !== null && !venueById.has(t.venueId)) {
      issues.push({ path: `tournaments[${i}].venueId`, message: `unknown venue "${t.venueId}".` });
    }
    pushDuplicateRefs(t.courtIds, `tournaments[${i}].courtIds`, issues, "court");
    t.courtIds.forEach((id) => {
      if (!courtById.has(id)) {
        issues.push({ path: `tournaments[${i}].courtIds`, message: `unknown court "${id}".` });
      }
    });
    const seeding = t.seedingConfig;
    if (seeding.rawDraws !== undefined) {
      pushDuplicateRefs(seeding.rawDraws.map((d) => d.entryId), `tournaments[${i}].seedingConfig.rawDraws`, issues, "entry draw");
    }
    if (seeding.order !== undefined) {
      pushDuplicateRefs(seeding.order, `tournaments[${i}].seedingConfig.order`, issues, "entry order");
      seeding.order.forEach((entryId) => {
        const entry = entryById.get(entryId);
        if (!entry || entry.tournamentId !== t.id) {
          issues.push({ path: `tournaments[${i}].seedingConfig.order`, message: `unknown entry "${entryId}" in this tournament.` });
        }
      });
    }
    t.qualificationRules.consolationEntryIds?.forEach((entryId) => {
      const entry = entryById.get(entryId);
      if (!entry || entry.tournamentId !== t.id) {
        issues.push({ path: `tournaments[${i}].qualificationRules.consolationEntryIds`, message: `unknown entry "${entryId}" in this tournament.` });
      }
    });
    t.qualificationRules.qualifiedEntryIds?.forEach((entryId) => {
      const entry = entryById.get(entryId);
      if (!entry || entry.tournamentId !== t.id) {
        issues.push({ path: `tournaments[${i}].qualificationRules.qualifiedEntryIds`, message: `unknown entry "${entryId}" in this tournament.` });
      }
    });
  });

  const tournamentPlayerEntry = new Map<string, string>();
  const activeEntryStatuses = new Set(["active", "checked-in", "late"]);
  db.tournamentEntries.forEach((e, i) => {
    const path = `tournamentEntries[${i}]`;
    const t = tournamentById.get(e.tournamentId);
    if (!t) {
      issues.push({ path: `${path}.tournamentId`, message: `unknown tournament "${e.tournamentId}".` });
    } else {
      const expectedSize = t.entryMode === "singles" ? 1 : 2;
      if (e.playerIds.length !== expectedSize) {
        issues.push({ path: `${path}.playerIds`, message: `${t.entryMode} entries require exactly ${expectedSize} player(s).` });
      }
      const formatMatches = t.entryMode === "singles" ? t.format === "singles" : t.format === "doubles";
      if (!formatMatches) {
        issues.push({ path: `${path}.playerIds`, message: "entry mode must match the tournament match format." });
      }
    }
    if (new Set(e.playerIds).size !== e.playerIds.length) {
      issues.push({ path: `${path}.playerIds`, message: "duplicate player in entry." });
    }
    e.playerIds.forEach((id) => {
      if (!playerById.has(id)) issues.push({ path: `${path}.playerIds`, message: `unknown player "${id}".` });
      if (activeEntryStatuses.has(e.status)) {
        const key = `${e.tournamentId}\u0000${id}`;
        if (tournamentPlayerEntry.has(key)) {
          issues.push({ path, message: `player "${id}" has more than one active entry in this tournament.` });
        }
        tournamentPlayerEntry.set(key, e.id);
      }
    });
    if (e.poolId !== null) {
      const pool = poolById.get(e.poolId);
      if (!pool || pool.tournamentId !== e.tournamentId) {
        issues.push({ path: `${path}.poolId`, message: `unknown pool "${e.poolId}" in this tournament.` });
      } else if (!pool.entryIds.includes(e.id)) {
        issues.push({ path: `${path}.poolId`, message: "entry is not listed in its assigned pool." });
      }
    }
  });

  // Duplicate seeds among active entries of the same tournament.
  const activeSeeds = new Map<string, string>();
  db.tournamentEntries.forEach((e, i) => {
    if (e.seed === null || !activeEntryStatuses.has(e.status)) return;
    const key = `${e.tournamentId}\u0000${e.seed}`;
    if (activeSeeds.has(key)) {
      issues.push({ path: `tournamentEntries[${i}].seed`, message: `seed ${e.seed} is assigned to more than one active entry.` });
    }
    activeSeeds.set(key, e.id);
  });

  db.tournamentPools.forEach((p, i) => {
    const path = `tournamentPools[${i}]`;
    if (!tournamentById.has(p.tournamentId)) {
      issues.push({ path: `${path}.tournamentId`, message: `unknown tournament "${p.tournamentId}".` });
    }
    pushDuplicateRefs(p.entryIds, `${path}.entryIds`, issues, "entry");
    p.entryIds.forEach((entryId) => {
      const entry = entryById.get(entryId);
      if (!entry || entry.tournamentId !== p.tournamentId) {
        issues.push({ path: `${path}.entryIds`, message: `unknown entry "${entryId}" in this tournament.` });
      } else if (entry.poolId !== p.id) {
        issues.push({ path: `${path}.entryIds`, message: `entry "${entryId}" does not point back to this pool.` });
      }
    });
  });

  const refsByMatchId = new Map<string, number>();
  const bracketPositions = new Map<string, number>();
  db.tournamentMatchReferences.forEach((ref, i) => {
    const path = `tournamentMatchReferences[${i}]`;
    if (ref.matchId !== null) {
      if (refsByMatchId.has(ref.matchId)) {
        issues.push({ path: `${path}.matchId`, message: "more than one tournament reference for the same match." });
      }
      refsByMatchId.set(ref.matchId, i);
    }
    if (!tournamentById.has(ref.tournamentId)) {
      issues.push({ path: `${path}.tournamentId`, message: `unknown tournament "${ref.tournamentId}".` });
    }
    if (ref.position !== undefined) {
      const key = `${ref.tournamentId}\u0000${ref.stage}\u0000${ref.round}\u0000${ref.position}`;
      const previous = bracketPositions.get(key);
      if (previous !== undefined) {
        issues.push({ path: `${path}.position`, message: `bracket position ${ref.position} is used more than once in this round.` });
      }
      bracketPositions.set(key, i);
    }
    const match = ref.matchId === null ? undefined : matchById.get(ref.matchId);
    if (ref.matchId === null) {
      const pendingSource = ref.slotA.type === "winner-of" || ref.slotA.type === "loser-of" ||
        ref.slotB.type === "winner-of" || ref.slotB.type === "loser-of";
      if (!pendingSource && (ref.byeEntryId ?? null) === null) {
        issues.push({ path: `${path}.matchId`, message: "a bracket node without a match must be an explicit bye or still reference a source match." });
      }
    } else if (!match) {
      issues.push({ path: `${path}.matchId`, message: `unknown match "${ref.matchId}".` });
    } else if (match.tournamentId !== ref.tournamentId) {
      issues.push({ path: `${path}.matchId`, message: "match does not belong to this tournament." });
    }
    if (ref.matchId !== null && (ref.byeEntryId ?? null) !== null) {
      issues.push({ path: `${path}.byeEntryId`, message: "a linked match cannot also be an explicit bye." });
    }
    if ((ref.byeEntryId ?? null) !== null) {
      const byeEntry = entryById.get(ref.byeEntryId!);
      if (!byeEntry || byeEntry.tournamentId !== ref.tournamentId) {
        issues.push({ path: `${path}.byeEntryId`, message: `unknown entrant "${ref.byeEntryId}" in this tournament.` });
      }
    }
    if (ref.sideEntryIds !== undefined) {
      for (const side of ["A", "B"] as const) {
        const entryId = ref.sideEntryIds[side];
        if (entryId === null) continue;
        const entry = entryById.get(entryId);
        if (!entry || entry.tournamentId !== ref.tournamentId) {
          issues.push({ path: `${path}.sideEntryIds.${side}`, message: `unknown entrant "${entryId}" in this tournament.` });
        }
      }
    }
    if (ref.poolId !== null) {
      const pool = poolById.get(ref.poolId);
      if (!pool || pool.tournamentId !== ref.tournamentId) {
        issues.push({ path: `${path}.poolId`, message: `unknown pool "${ref.poolId}" in this tournament.` });
      }
    }
    (["slotA", "slotB"] as const).forEach((slotKey) => {
      const slot = ref[slotKey];
      if (slot.type === "entrant") {
        const entry = entryById.get(slot.entryId);
        if (!entry || entry.tournamentId !== ref.tournamentId) {
          issues.push({ path: `${path}.${slotKey}`, message: `unknown entrant "${slot.entryId}" in this tournament.` });
        }
      } else if (slot.type === "winner-of" || slot.type === "loser-of") {
        const source = refsByMatchId.get(slot.matchId);
        const sourceMatch = matchById.get(slot.matchId);
        // Source references may point forward in the array, so resolve at the end.
        if (!sourceMatch && source === undefined) {
          issues.push({ path: `${path}.${slotKey}`, message: `unknown source match "${slot.matchId}".` });
        } else if (slot.matchId === ref.matchId) {
          issues.push({ path: `${path}.${slotKey}`, message: "a bracket slot cannot reference its own match." });
        }
      }
    });
    if (JSON.stringify(ref.slotA) === JSON.stringify(ref.slotB)) {
      issues.push({ path, message: "both bracket slots reference the same source." });
    }
  });

  // Resolve winner-of/loser-of references now that every ref is indexed.
  db.tournamentMatchReferences.forEach((ref, i) => {
    (["slotA", "slotB"] as const).forEach((slotKey) => {
      const slot = ref[slotKey];
      if (slot.type !== "winner-of" && slot.type !== "loser-of") return;
      const sourceRefIndex = refsByMatchId.get(slot.matchId);
      const sourceMatch = matchById.get(slot.matchId);
      if (sourceRefIndex === undefined || !sourceMatch) {
        issues.push({ path: `tournamentMatchReferences[${i}].${slotKey}`, message: `unknown source match "${slot.matchId}".` });
        return;
      }
      const sourceRef = db.tournamentMatchReferences[sourceRefIndex];
      if (sourceRef.tournamentId !== ref.tournamentId || sourceMatch.tournamentId !== ref.tournamentId) {
        issues.push({ path: `tournamentMatchReferences[${i}].${slotKey}`, message: "source match belongs to another tournament." });
      }
    });
  });

  // Bracket references must be acyclic.
  if (bracketReferenceCycle(db.tournamentMatchReferences)) {
    issues.push({ path: "tournamentMatchReferences", message: "bracket source references contain a cycle." });
  }

  db.tournamentSnapshots.forEach((snap, i) => {
    const payloadIssues = validateTournamentSnapshotPayload(snap.payload, `tournamentSnapshots[${i}].payload`);
    issues.push(...payloadIssues);
  });

  return issues;
}

export function isValidClubDatabase(value: unknown): value is ClubDatabase {
  return validateClubDatabase(value).length === 0;
}

/**
 * Validates one tournament snapshot payload (used inside the database and
 * before a snapshot restore). Stored as a full payload at save time.
 */
export function validateTournamentSnapshotPayload(payload: unknown, basePath = "payload"): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isTournamentSnapshotPayloadShape(payload)) {
    return [{ path: basePath, message: "invalid tournament snapshot payload." }];
  }
  const t = payload.tournament;
  const entryMap = new Map<string, (typeof payload.entries)[number]>();
  const activeEntryStatuses = new Set(["active", "checked-in", "late"]);
  const activePlayerEntry = new Map<string, string>();
  payload.entries.forEach((e, i) => {
    if (entryMap.has(e.id)) issues.push({ path: `${basePath}.entries[${i}].id`, message: "duplicate entry id." });
    entryMap.set(e.id, e);
    if (e.tournamentId !== t.id) {
      issues.push({ path: `${basePath}.entries[${i}].tournamentId`, message: "entry belongs to another tournament." });
    }
    const expectedSize = t.entryMode === "singles" ? 1 : 2;
    if (e.playerIds.length !== expectedSize) {
      issues.push({ path: `${basePath}.entries[${i}].playerIds`, message: `expected ${expectedSize} player(s).` });
    }
    if (new Set(e.playerIds).size !== e.playerIds.length) {
      issues.push({ path: `${basePath}.entries[${i}].playerIds`, message: "duplicate player in entry." });
    }
    if (activeEntryStatuses.has(e.status)) {
      e.playerIds.forEach((playerId) => {
        if (activePlayerEntry.has(playerId)) {
          issues.push({ path: `${basePath}.entries[${i}]`, message: `player "${playerId}" has more than one active entry in this tournament.` });
        }
        activePlayerEntry.set(playerId, e.id);
      });
    }
  });
  const poolMap = new Map<string, (typeof payload.pools)[number]>();
  payload.pools.forEach((p, i) => {
    if (poolMap.has(p.id)) issues.push({ path: `${basePath}.pools[${i}].id`, message: "duplicate pool id." });
    poolMap.set(p.id, p);
    if (p.tournamentId !== t.id) {
      issues.push({ path: `${basePath}.pools[${i}].tournamentId`, message: "pool belongs to another tournament." });
    }
    pushDuplicateRefs(p.entryIds, `${basePath}.pools[${i}].entryIds`, issues, "entry");
    p.entryIds.forEach((entryId) => {
      const entry = entryMap.get(entryId);
      if (!entry) issues.push({ path: `${basePath}.pools[${i}].entryIds`, message: `unknown entry "${entryId}".` });
      else if (entry.poolId !== p.id) issues.push({ path: `${basePath}.pools[${i}].entryIds`, message: "entry does not point back to this pool." });
    });
  });
  payload.entries.forEach((e, i) => {
    if (e.poolId !== null) {
      const pool = poolMap.get(e.poolId);
      if (!pool) {
        issues.push({ path: `${basePath}.entries[${i}].poolId`, message: `unknown pool "${e.poolId}".` });
      } else if (!pool.entryIds.includes(e.id)) {
        issues.push({ path: `${basePath}.entries[${i}].poolId`, message: "entry is not listed in its assigned pool." });
      }
    }
  });
  const matchMap = new Map<string, (typeof payload.matches)[number]>();
  payload.matches.forEach((m, i) => {
    if (matchMap.has(m.id)) issues.push({ path: `${basePath}.matches[${i}].id`, message: "duplicate match id." });
    matchMap.set(m.id, m);
    if (m.tournamentId !== t.id) {
      issues.push({ path: `${basePath}.matches[${i}].tournamentId`, message: "match belongs to another tournament." });
    }
    if (m.format !== t.format) {
      issues.push({ path: `${basePath}.matches[${i}].format`, message: "match format must match the tournament format." });
    }
    validateMatchRecord(m, `${basePath}.matches[${i}]`, issues);
  });
  const versionKeys = new Set<string>();
  const versionsByMatch = new Map<string, (typeof payload.resultVersions)>();
  payload.resultVersions.forEach((v, i) => {
    const key = `${v.matchId}\u0000${v.version}`;
    if (versionKeys.has(key)) {
      issues.push({ path: `${basePath}.resultVersions[${i}]`, message: "duplicate result version for this match." });
    }
    versionKeys.add(key);
    if (!matchMap.has(v.matchId)) {
      issues.push({ path: `${basePath}.resultVersions[${i}].matchId`, message: `unknown match "${v.matchId}".` });
      return;
    }
    const list = versionsByMatch.get(v.matchId) ?? [];
    list.push(v);
    versionsByMatch.set(v.matchId, list);
  });
  payload.matches.forEach((m, i) => {
    if (m.status === "completed") {
      const versions = versionsByMatch.get(m.id) ?? [];
      const current = versions.find((v) => v.version === m.resultVersion);
      if (!current) {
        issues.push({ path: `${basePath}.matches[${i}].resultVersion`, message: "completed match is missing its current result version." });
      } else if (current.winner !== m.winner || JSON.stringify(current.games) !== JSON.stringify(m.games)) {
        issues.push({ path: `${basePath}.matches[${i}].resultVersion`, message: "current result version does not match the match result." });
      }
    }
  });
  const refMatchIds = new Set<string>();
  const refIds = new Set<string>();
  const refByMatchId = new Map<string, (typeof payload.matchReferences)[number]>();
  payload.matchReferences.forEach((ref, i) => {
    if (refIds.has(ref.id)) {
      issues.push({ path: `${basePath}.matchReferences[${i}].id`, message: "duplicate reference id." });
    }
    refIds.add(ref.id);
    if (ref.tournamentId !== t.id) {
      issues.push({ path: `${basePath}.matchReferences[${i}].tournamentId`, message: "reference belongs to another tournament." });
    }
    if (ref.matchId !== null) {
      if (!matchMap.has(ref.matchId)) {
        issues.push({ path: `${basePath}.matchReferences[${i}].matchId`, message: `unknown match "${ref.matchId}".` });
      }
      if (refMatchIds.has(ref.matchId)) {
        issues.push({ path: `${basePath}.matchReferences[${i}].matchId`, message: "duplicate reference for match." });
      }
      refMatchIds.add(ref.matchId);
      if (!refByMatchId.has(ref.matchId)) refByMatchId.set(ref.matchId, ref);
    } else {
      const pendingSource = ref.slotA.type === "winner-of" || ref.slotA.type === "loser-of" ||
        ref.slotB.type === "winner-of" || ref.slotB.type === "loser-of";
      if (!pendingSource && (ref.byeEntryId ?? null) === null) {
        issues.push({ path: `${basePath}.matchReferences[${i}].matchId`, message: "a bracket node without a match must be an explicit bye or still reference a source match." });
      }
    }
    if ((ref.byeEntryId ?? null) !== null && !entryMap.has(ref.byeEntryId!)) {
      issues.push({ path: `${basePath}.matchReferences[${i}].byeEntryId`, message: `unknown entry "${ref.byeEntryId}".` });
    }
    if (ref.poolId !== null && !poolMap.has(ref.poolId)) {
      issues.push({ path: `${basePath}.matchReferences[${i}].poolId`, message: `unknown pool "${ref.poolId}".` });
    }
    if (JSON.stringify(ref.slotA) === JSON.stringify(ref.slotB)) {
      issues.push({ path: `${basePath}.matchReferences[${i}]`, message: "both bracket slots reference the same source." });
    }
    for (const slotKey of ["slotA", "slotB"] as const) {
      const slot = ref[slotKey];
      if (slot.type === "entrant") {
        const entry = entryMap.get(slot.entryId);
        if (!entry || entry.tournamentId !== t.id) {
          issues.push({ path: `${basePath}.matchReferences[${i}].${slotKey}`, message: `unknown entry "${slot.entryId}".` });
        }
      }
      if ((slot.type === "winner-of" || slot.type === "loser-of") && !refMatchIds.has(slot.matchId)) {
        // Forward references are resolved in a second pass below.
      }
    }
  });
  payload.matchReferences.forEach((ref, i) => {
    for (const slotKey of ["slotA", "slotB"] as const) {
      const slot = ref[slotKey];
      if (slot.type === "winner-of" || slot.type === "loser-of") {
        if (!refMatchIds.has(slot.matchId)) {
          issues.push({ path: `${basePath}.matchReferences[${i}].${slotKey}`, message: `unknown source match "${slot.matchId}".` });
        } else if (slot.matchId === ref.matchId) {
          issues.push({ path: `${basePath}.matchReferences[${i}].${slotKey}`, message: "slot references its own match." });
        } else {
          const sourceRef = refByMatchId.get(slot.matchId);
          const sourceMatch = matchMap.get(slot.matchId);
          if (!sourceRef || !sourceMatch) {
            issues.push({ path: `${basePath}.matchReferences[${i}].${slotKey}`, message: `unknown source match "${slot.matchId}".` });
          } else if (sourceRef.tournamentId !== t.id || sourceMatch.tournamentId !== t.id) {
            issues.push({ path: `${basePath}.matchReferences[${i}].${slotKey}`, message: "source match belongs to another tournament." });
          }
        }
      }
    }
  });
  if (bracketReferenceCycle(payload.matchReferences)) {
    issues.push({ path: `${basePath}.matchReferences`, message: "bracket source references contain a cycle." });
  }
  return issues;
}
