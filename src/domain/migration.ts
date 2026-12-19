import {
  CLUB_SCHEMA_VERSION,
  RATING_FORMULA_VERSION,
  RATING_PARAMETER_VERSION,
  SEEDING_ALGORITHM_VERSION,
  type ClubDatabase,
  type EventAttendanceStatus,
  type EventParticipant,
  type EventRegistrationStatus,
  type Match,
  type MatchResultVersion,
  type OpenPlaySession,
  type RatingApplication,
  type RatingParameters,
  type ScoringConfig,
  type Tournament,
  type TournamentQualificationRules,
  type TournamentSeedingConfig,
  type TournamentSnapshot,
} from "./types";
import {
  DEFAULT_SCORING_CONFIG,
  INITIAL_RATING_PARAMETERS,
  createEmptyClubSettings,
} from "./defaults";
import { validateClubDatabase, type ValidationIssue } from "./validation";

/**
 * Pure deterministic schema v2 -> v3 migration.
 *
 * The entire migration happens on an in-memory copy. It never drops records,
 * never rewrites historical results/ledger rows, and never fabricates match
 * history. Legacy unresolved null scoring configurations are resolved to the
 * owner-approved default scoring snapshot for records that had no concrete
 * snapshot, while every existing concrete snapshot is preserved verbatim.
 */

export type MigrationResult =
  | { ok: true; db: ClubDatabase; notes: string[] }
  | { ok: false; issues: ValidationIssue[] };

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const nullableStr = (v: unknown): string | null => (typeof v === "string" ? v : null);
const bool = (v: unknown, fallback = false): boolean => (typeof v === "boolean" ? v : fallback);
const num = (v: unknown, fallback = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

function scoringOrDefault(value: unknown, fallback: ScoringConfig): ScoringConfig {
  if (isObj(value) && typeof value.targetScore === "number" && typeof value.bestOf === "number") {
    return {
      mode: "side-out",
      targetScore: value.targetScore,
      winByTwo: value.winByTwo === true,
      bestOf: value.bestOf,
    };
  }
  return { ...fallback };
}

function migrationParameters(value: unknown, fallback: RatingParameters): RatingParameters {
  if (!isObj(value)) return { ...fallback };
  return {
    startingRating: num(value.startingRating, fallback.startingRating),
    minimumRating: num(value.minimumRating, fallback.minimumRating),
    kFactor: num(value.kFactor, fallback.kFactor),
    marginMultiplier: num(value.marginMultiplier, fallback.marginMultiplier),
    expectedOutcomeDivisor: num(value.expectedOutcomeDivisor, fallback.expectedOutcomeDivisor),
    maximumRatingChange: num(value.maximumRatingChange, fallback.maximumRatingChange),
    maximumRating:
      value.maximumRating === null
        ? null
        : typeof value.maximumRating === "number"
          ? value.maximumRating
          : fallback.maximumRating,
    formulaVersion:
      typeof value.formulaVersion === "string" && value.formulaVersion.trim()
        ? value.formulaVersion
        : RATING_FORMULA_VERSION,
    parameterVersion:
      typeof value.parameterVersion === "string" && value.parameterVersion.trim()
        ? value.parameterVersion
        : RATING_PARAMETER_VERSION,
  };
}

export function migrateClubDatabaseV2ToV3(input: unknown): MigrationResult {
  if (!isObj(input)) {
    return { ok: false, issues: [{ path: "", message: "Club database must be an object." }] };
  }
  if (input.schemaVersion === CLUB_SCHEMA_VERSION) {
    const issues = validateClubDatabase(clone(input));
    return issues.length > 0 ? { ok: false, issues } : { ok: true, db: clone(input) as unknown as ClubDatabase, notes: [] };
  }
  if (input.schemaVersion !== 2) {
    return {
      ok: false,
      issues: [{ path: "schemaVersion", message: `Cannot migrate schema version ${String(input.schemaVersion)}; expected 2.` }],
    };
  }
  const requiredArrays = [
    "players",
    "venues",
    "courts",
    "openPlaySessions",
    "sessionParticipants",
    "matches",
    "matchResultVersions",
    "liveMatchSnapshots",
    "ratingApplications",
    "events",
    "eventParticipants",
    "tournaments",
    "tournamentEntries",
    "tournamentPools",
    "tournamentMatchReferences",
    "tournamentSnapshots",
    "activityLog",
  ];
  const shapeIssues: ValidationIssue[] = [];
  if (!isObj(input.settings)) shapeIssues.push({ path: "settings", message: "Missing settings object." });
  for (const key of requiredArrays) {
    if (!Array.isArray(input[key])) shapeIssues.push({ path: key, message: "Expected an array." });
  }
  if (shapeIssues.length > 0) return { ok: false, issues: shapeIssues };

  const notes: string[] = [];
  const oldSettings = input.settings as Obj;
  const baseSettings = createEmptyClubSettings(str(oldSettings.updatedAt, new Date(0).toISOString()));
  const oldScoringDefaults = isObj(oldSettings.scoringDefaults) ? oldSettings.scoringDefaults : {};
  const settings: ClubDatabase["settings"] = {
    ...baseSettings,
    clubName: str(oldSettings.clubName),
    clubDetails: str(oldSettings.clubDetails),
    divisions: clone(asArray(oldSettings.divisions) as ClubDatabase["settings"]["divisions"]),
    venueIds: clone(asArray(oldSettings.venueIds) as string[]),
    courtIds: clone(asArray(oldSettings.courtIds) as string[]),
    defaultStartingRating: num(oldSettings.defaultStartingRating, baseSettings.defaultStartingRating),
    minimumRating: num(oldSettings.minimumRating, baseSettings.minimumRating),
    ratingParameters: migrationParameters(oldSettings.ratingParameters, INITIAL_RATING_PARAMETERS),
    scoringDefaults:
      typeof oldScoringDefaults.targetScore === "number" && typeof oldScoringDefaults.bestOf === "number"
        ? {
            mode: "side-out",
            targetScore: oldScoringDefaults.targetScore,
            winByTwo: oldScoringDefaults.winByTwo === true,
            bestOf: oldScoringDefaults.bestOf,
          }
        : { ...DEFAULT_SCORING_CONFIG },
    openPlayDefaults: (() => {
      const old = isObj(oldSettings.openPlayDefaults) ? oldSettings.openPlayDefaults : {};
      return {
        format: old.format === "singles" ? "singles" : "doubles",
        targetCompletedMatches: num(old.targetCompletedMatches, 3),
        maxGamesPerPlayer:
          old.maxGamesPerPlayer === null
            ? null
            : typeof old.maxGamesPerPlayer === "number"
              ? old.maxGamesPerPlayer
              : 4,
      };
    })(),
    updatedAt: str(oldSettings.updatedAt, new Date(0).toISOString()),
  };
  if (!isObj(oldSettings.ratingParameters) || !oldSettings.ratingParameters.formulaVersion) {
    notes.push("Legacy unresolved rating parameters resolved to dinkr-rating-v1 defaults.");
  }
  if (typeof oldScoringDefaults.targetScore !== "number" || typeof oldScoringDefaults.bestOf !== "number") {
    notes.push("Legacy null scoring defaults resolved to the owner-approved default preset.");
  }

  const defaultScoring = scoringOrDefault(settings.scoringDefaults, DEFAULT_SCORING_CONFIG);

  const openPlaySessions: OpenPlaySession[] = clone(asArray(input.openPlaySessions)).map((raw) => {
    const s = raw as Obj;
    return {
      id: str(s.id),
      name: str(s.name),
      date: str(s.date),
      startTime: str(s.startTime),
      endTime: nullableStr(s.endTime),
      venueId: nullableStr(s.venueId),
      courtIds: clone(asArray(s.courtIds) as string[]),
      notes: str(s.notes),
      format: s.format === "singles" ? "singles" : "doubles",
      targetCompletedMatches: num(s.targetCompletedMatches, settings.openPlayDefaults.targetCompletedMatches),
      maxGamesPerPlayer:
        s.maxGamesPerPlayer === null
          ? null
          : typeof s.maxGamesPerPlayer === "number"
            ? s.maxGamesPerPlayer
            : settings.openPlayDefaults.maxGamesPerPlayer,
      scoringSnapshot: scoringOrDefault(s.scoringSnapshot, defaultScoring),
      status: (["planned", "active", "completed", "cancelled"] as const).includes(
        s.status as OpenPlaySession["status"],
      )
        ? (s.status as OpenPlaySession["status"])
        : "planned",
      seriesId: nullableStr(s.seriesId),
      seriesOccurrenceKey: nullableStr(s.seriesOccurrenceKey),
      seriesRevision: typeof s.seriesRevision === "number" ? s.seriesRevision : null,
      seriesOverride: bool(s.seriesOverride),
      createdAt: str(s.createdAt),
      updatedAt: str(s.updatedAt),
    };
  });

  const matches: Match[] = clone(asArray(input.matches)).map((raw) => {
    const m = raw as Obj;
    const params = migrationParameters(m.ratingParameters, settings.ratingParameters);
    return {
      id: str(m.id),
      category: str(m.category, "standalone") as Match["category"],
      sessionId: nullableStr(m.sessionId),
      eventId: nullableStr(m.eventId),
      tournamentId: nullableStr(m.tournamentId),
      format: m.format === "singles" ? "singles" : "doubles",
      sides: clone(m.sides as Match["sides"]),
      scoring: scoringOrDefault(m.scoring, defaultScoring),
      ratingParameters: params,
      games: clone(asArray(m.games) as Match["games"]),
      winner: (m.winner === "A" || m.winner === "B" ? m.winner : null) as Match["winner"],
      courtId: nullableStr(m.courtId),
      scheduledOrder:
        typeof m.scheduledOrder === "number" && Number.isInteger(m.scheduledOrder)
          ? m.scheduledOrder
          : null,
      scheduledStartAt: nullableStr(m.scheduledStartAt),
      status: (["scheduled", "in-progress", "completed", "void"] as const).includes(m.status as Match["status"])
        ? (m.status as Match["status"])
        : "scheduled",
      resultKind: "played",
      administrativeReason: null,
      administrativeActor: null,
      ratingEligibility: clone(m.ratingEligibility as Match["ratingEligibility"]),
      resultVersion: num(m.resultVersion, 0),
      locked: bool(m.locked),
      assignmentOrigin: "manual",
      overrideReason: null,
      reviewRequired: false,
      reviewReason: null,
      createdAt: str(m.createdAt),
      startedAt: nullableStr(m.startedAt),
      completedAt: nullableStr(m.completedAt),
      updatedAt: str(m.updatedAt),
      notes: str(m.notes),
      voidReason: nullableStr(m.voidReason),
      voidedAt: nullableStr(m.voidedAt),
      hostLabel: nullableStr(m.hostLabel),
    };
  });

  const matchById = new Map(matches.map((match) => [match.id, match]));
  const resultVersions: MatchResultVersion[] = clone(asArray(input.matchResultVersions)).map((raw) => {
    const v = raw as Obj;
    return {
      id: str(v.id),
      matchId: str(v.matchId),
      version: num(v.version, 1),
      resultKind: "played",
      games: clone(asArray(v.games) as MatchResultVersion["games"]),
      winner: (v.winner === "B" ? "B" : "A") as MatchResultVersion["winner"],
      correctionReason: nullableStr(v.correctionReason),
      administrativeReason: null,
      administrativeActor: null,
      timestamp: str(v.timestamp),
      hostLabel: nullableStr(v.hostLabel),
    };
  });

  const ratingApplications: RatingApplication[] = clone(asArray(input.ratingApplications)).map((raw) => {
    const a = raw as Obj;
    const matchId = nullableStr(a.matchId);
    const match = matchId ? matchById.get(matchId) : undefined;
    const params = match ? match.ratingParameters : settings.ratingParameters;
    return {
      id: str(a.id),
      matchId,
      playerId: str(a.playerId),
      ratingBefore: num(a.ratingBefore),
      delta: num(a.delta),
      ratingAfter: num(a.ratingAfter),
      matchCategory: match?.category ?? null,
      calculationParameters: clone(params),
      parameterVersion:
        typeof a.parameterVersion === "string" && a.parameterVersion.trim()
          ? a.parameterVersion
          : RATING_PARAMETER_VERSION,
      formulaVersion:
        typeof a.formulaVersion === "string" && a.formulaVersion.trim()
          ? a.formulaVersion
          : RATING_FORMULA_VERSION,
      sourceResultVersion: match ? match.resultVersion : null,
      timestamp: str(a.timestamp),
      reversalReference: nullableStr(a.reversalReference),
      kind: (["match", "initial-assessment", "reversal", "replay"] as const).includes(
        a.kind as RatingApplication["kind"],
      )
        ? (a.kind as RatingApplication["kind"])
        : "match",
      reason: str(a.reason),
      supersededBy: null,
      supersededAt: null,
      supersededReason: null,
      administrator: null,
      replacesApplicationId: null,
      replayBatchId: null,
    };
  });

  const events = clone(asArray(input.events)).map((raw) => {
    const e = raw as Obj;
    return {
      id: str(e.id),
      name: str(e.name),
      type: str(e.type),
      date: str(e.date),
      startTime: str(e.startTime),
      endTime: nullableStr(e.endTime),
      venueId: nullableStr(e.venueId),
      description: str(e.description),
      capacity:
        e.capacity === null
          ? null
          : typeof e.capacity === "number"
            ? e.capacity
            : null,
      registrationOpensAt: nullableStr(e.registrationOpensAt),
      registrationClosesAt: nullableStr(e.registrationClosesAt),
      status: (["planned", "active", "completed", "cancelled"] as const).includes(e.status as never)
        ? (e.status as ClubDatabase["events"][number]["status"])
        : "planned",
      notes: str(e.notes),
      linkedTournamentId: nullableStr(e.linkedTournamentId),
      createdAt: str(e.createdAt),
      updatedAt: str(e.updatedAt),
    };
  });

  const waitlistCounters = new Map<string, number>();
  const eventParticipants: EventParticipant[] = clone(asArray(input.eventParticipants)).map((raw) => {
    const p = raw as Obj;
    const eventId = str(p.eventId);
    const oldStatus = str(p.status, "registered");
    let registrationStatus: EventRegistrationStatus = "confirmed";
    let attendanceStatus: EventAttendanceStatus = "not-recorded";
    let waitlistPosition: number | null = null;
    if (oldStatus === "checked-in") {
      attendanceStatus = "checked-in";
    } else if (oldStatus === "late") {
      attendanceStatus = "late";
    } else if (oldStatus === "withdrawn") {
      registrationStatus = "withdrawn";
      attendanceStatus = "withdrawn";
    } else if (oldStatus === "no-show") {
      attendanceStatus = "no-show";
    } else if (oldStatus === "waitlisted") {
      registrationStatus = "waitlisted";
      const next = (waitlistCounters.get(eventId) ?? 0) + 1;
      waitlistCounters.set(eventId, next);
      waitlistPosition = next;
    }
    const registeredAt = str(p.registeredAt, str(p.createdAt));
    return {
      id: str(p.id),
      eventId,
      playerId: typeof p.playerId === "string" ? p.playerId : null,
      guestId: null,
      registrationStatus,
      attendanceStatus,
      waitlistPosition,
      offeredAt: null,
      offerExpiresAt: null,
      registeredAt,
      confirmedAt: registrationStatus === "confirmed" ? registeredAt : null,
      cancelledAt: registrationStatus === "withdrawn" ? str(p.updatedAt) : null,
      checkedInAt: nullableStr(p.checkedInAt),
      notes: typeof p.notes === "string" ? p.notes : "",
      createdAt: str(p.createdAt),
      updatedAt: str(p.updatedAt),
    };
  });

  const tournaments: Tournament[] = clone(asArray(input.tournaments)).map((raw) => {
    const t = raw as Obj;
    const seedingConfig = isObj(t.seedingConfig) ? clone(t.seedingConfig) : {};
    if (typeof seedingConfig.drawSeed !== "number") {
      // deterministic seed so migration output is reproducible
      let hash = 2166136261;
      for (const ch of str(t.id)) {
        hash ^= ch.charCodeAt(0);
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      seedingConfig.drawSeed = hash >>> 0;
      seedingConfig.algorithm = SEEDING_ALGORITHM_VERSION;
      seedingConfig.rawDraws = [];
      seedingConfig.order = [];
    }
    const qualificationRules = isObj(t.qualificationRules)
      ? (clone(t.qualificationRules) as TournamentQualificationRules)
      : {};
    return {
      id: str(t.id),
      name: str(t.name),
      date: str(t.date),
      startTime: str(t.startTime),
      venueId: nullableStr(t.venueId),
      courtIds: clone(asArray(t.courtIds) as string[]),
      format: t.format === "singles" ? "singles" : "doubles",
      tournamentFormat: str(t.tournamentFormat, "round-robin") as Tournament["tournamentFormat"],
      entryMode: t.entryMode === "singles" ? "singles" : "fixed-doubles",
      scoringSnapshot: scoringOrDefault(t.scoringSnapshot, defaultScoring),
      seedingConfig: seedingConfig as TournamentSeedingConfig,
      qualificationRules,
      status: (["draft", "in-progress", "completed", "cancelled"] as const).includes(
        t.status as Tournament["status"],
      )
        ? (t.status as Tournament["status"])
        : "draft",
      rosterLockedAt: nullableStr(t.rosterLockedAt),
      notes: str(t.notes),
      createdAt: str(t.createdAt),
      updatedAt: str(t.updatedAt),
    };
  });

  const tournamentEntries = clone(asArray(input.tournamentEntries)) as ClubDatabase["tournamentEntries"];
  const tournamentPools = clone(asArray(input.tournamentPools)) as ClubDatabase["tournamentPools"];
  const tournamentMatchReferences = clone(
    asArray(input.tournamentMatchReferences),
  ) as ClubDatabase["tournamentMatchReferences"];
  const tournamentSnapshots: TournamentSnapshot[] = clone(asArray(input.tournamentSnapshots)).map((raw) => {
    const s = raw as Obj;
    const payload = isObj(s.payload) ? (clone(s.payload) as Obj) : {};
    const payloadMatchIds = new Set(
      asArray(payload.matches)
        .map((m) => (isObj(m) ? str(m.id) : ""))
        .filter(Boolean),
    );
    return {
      id: str(s.id),
      tournamentId: str(s.tournamentId),
      timestamp: str(s.timestamp),
      reason: str(s.reason),
      operation: str(s.operation),
      payload: {
        tournament: payload.tournament as Tournament,
        entries: asArray(payload.entries) as ClubDatabase["tournamentEntries"],
        pools: asArray(payload.pools) as ClubDatabase["tournamentPools"],
        matches: asArray(payload.matches) as Match[],
        matchReferences: asArray(payload.matchReferences) as ClubDatabase["tournamentMatchReferences"],
        resultVersions: resultVersions.filter((version) => payloadMatchIds.has(version.matchId)),
        standings: isObj(payload.standings) || Array.isArray(payload.standings) ? (payload.standings as never) : {},
        capturedAt: str(payload.capturedAt, str(s.timestamp)),
      },
      schemaVersion: num(s.schemaVersion, CLUB_SCHEMA_VERSION),
      pinned: bool(s.pinned),
      knownGood: bool(s.knownGood),
    };
  });

  const db: ClubDatabase = {
    schemaVersion: CLUB_SCHEMA_VERSION,
    settings,
    players: clone(asArray(input.players)) as ClubDatabase["players"],
    venues: clone(asArray(input.venues)) as ClubDatabase["venues"],
    courts: clone(asArray(input.courts)) as ClubDatabase["courts"],
    openPlaySeries: [],
    openPlaySessions,
    sessionParticipants: clone(asArray(input.sessionParticipants)) as ClubDatabase["sessionParticipants"],
    matches,
    matchResultVersions: resultVersions,
    liveMatchSnapshots: clone(asArray(input.liveMatchSnapshots)) as ClubDatabase["liveMatchSnapshots"],
    ratingApplications,
    guests: [],
    events,
    eventParticipants,
    tournaments,
    tournamentEntries,
    tournamentPools,
    tournamentMatchReferences,
    tournamentSnapshots,
    activityLog: clone(asArray(input.activityLog)) as ClubDatabase["activityLog"],
  };

  const issues = validateClubDatabase(db, { verifyHistoryContinuity: true });
  if (issues.length > 0) {
    return {
      ok: false,
      issues: issues.map((issue) => ({
        path: issue.path ? `migration.${issue.path}` : "migration",
        message: issue.message,
      })),
    };
  }
  return { ok: true, db, notes };
}

export function migrateIfNeeded(input: unknown): MigrationResult {
  if (isObj(input) && input.schemaVersion === CLUB_SCHEMA_VERSION) {
    const copy = clone(input) as unknown as ClubDatabase;
    const issues = validateClubDatabase(copy, { verifyHistoryContinuity: true });
    return issues.length > 0 ? { ok: false, issues } : { ok: true, db: copy, notes: [] };
  }
  return migrateClubDatabaseV2ToV3(input);
}
