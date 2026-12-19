import type {
  ClubDatabase,
  ID,
  Match,
  RatingApplication,
  RatingParameters,
} from "../types";
import { RATING_FORMULA_VERSION, RATING_PARAMETER_VERSION } from "../types";
import type { CommandContext } from "../commands/result";
import { calculateMatchRatings, type MatchRatingCalculation } from "./engine";

/**
 * Deterministic ledger reconciliation and replay (R-7/R-8/R-9).
 *
 * Every eligible completed played match is recalculated in original
 * chronological order (completedAt ascending, then matchId). Rows whose
 * calculation is unchanged stay active untouched; changed rows are marked
 * superseded (never deleted) and replacement rows are appended. Voided,
 * corrected or no-longer-eligible matches have their active effects retired.
 */

export interface LedgerReplayOptions {
  reason?: string;
  administrator?: string | null;
}

export interface LedgerReplayResult {
  db: ClubDatabase;
  changed: boolean;
  appended: number;
  superseded: number;
  calculations: MatchRatingCalculation[];
}

export function isApplicationSuperseded(app: RatingApplication): boolean {
  return app.supersededAt !== null || app.supersededBy !== null;
}

function reversedApplicationIds(db: ClubDatabase): Set<ID> {
  const reversed = new Set<ID>();
  for (const app of db.ratingApplications) {
    if (app.kind === "reversal" && app.reversalReference !== null) reversed.add(app.reversalReference);
  }
  return reversed;
}

export function ratingBaselineForPlayer(db: ClubDatabase, playerId: ID): number {
  const player = db.players.find((candidate) => candidate.id === playerId);
  const reversed = reversedApplicationIds(db);
  const ordered = db.ratingApplications
    .map((application, index) => ({ application, index }))
    .filter(({ application }) => application.playerId === playerId)
    .sort(
      (x, y) =>
        x.application.timestamp.localeCompare(y.application.timestamp) || x.index - y.index,
    )
    .map(({ application }) => application);
  const activeInitial = ordered.filter(
    (application) => application.kind === "initial-assessment" && !reversed.has(application.id),
  );
  if (activeInitial.length > 0) return activeInitial[activeInitial.length - 1].ratingAfter;
  const earliest = ordered.find((application) => application.kind === "match" || application.kind === "replay");
  if (earliest) return earliest.ratingBefore;
  if (player) return player.rating;
  return db.settings.ratingParameters.startingRating;
}

function parametersEqual(a: RatingParameters, b: RatingParameters): boolean {
  return (
    a.startingRating === b.startingRating &&
    a.minimumRating === b.minimumRating &&
    a.kFactor === b.kFactor &&
    a.marginMultiplier === b.marginMultiplier &&
    a.expectedOutcomeDivisor === b.expectedOutcomeDivisor &&
    a.maximumRatingChange === b.maximumRatingChange &&
    a.maximumRating === b.maximumRating &&
    a.formulaVersion === b.formulaVersion &&
    a.parameterVersion === b.parameterVersion
  );
}

function existingMatchesCalculation(
  existing: RatingApplication,
  calc: MatchRatingCalculation,
  match: Match,
  playerCalc: MatchRatingCalculation["players"][number],
): boolean {
  return (
    existing.sourceResultVersion === match.resultVersion &&
    existing.ratingBefore === playerCalc.ratingBefore &&
    existing.delta === playerCalc.delta &&
    existing.ratingAfter === playerCalc.ratingAfter &&
    existing.matchCategory === match.category &&
    existing.formulaVersion === calc.formulaVersion &&
    existing.parameterVersion === calc.parameterVersion &&
    parametersEqual(existing.calculationParameters, match.ratingParameters)
  );
}

function parametersForMatch(db: ClubDatabase, match: Match): RatingParameters {
  return match.ratingParameters ?? db.settings.ratingParameters;
}

/** Matches that currently produce official rating effects, in R-7 order. */
export function ratingEligibleTimeline(db: ClubDatabase): Match[] {
  return db.matches
    .filter(
      (match) =>
        match.status === "completed" &&
        match.resultKind === "played" &&
        match.ratingEligibility.eligible &&
        (match.category === "open-play" || match.category === "internal-mini-tournament") &&
        match.winner !== null &&
        match.games.length > 0,
    )
    .slice()
    .sort(
      (a, b) =>
        (a.completedAt ?? "").localeCompare(b.completedAt ?? "") || a.id.localeCompare(b.id),
    );
}

export function calculateRatingTimeline(db: ClubDatabase): MatchRatingCalculation[] {
  const timeline = ratingEligibleTimeline(db);
  const baseline = new Map<ID, number>();
  for (const player of db.players) baseline.set(player.id, ratingBaselineForPlayer(db, player.id));

  const priorCounts: Record<ID, number> = {};
  const running = new Map(baseline);
  const calculations: MatchRatingCalculation[] = [];

  for (const match of timeline) {
    const ids = [...match.sides.A.players, ...match.sides.B.players].map((p) => p.playerId);
    const ratingsBefore: Record<ID, number> = {};
    for (const id of ids) {
      ratingsBefore[id] = running.get(id) ?? baseline.get(id) ?? db.settings.ratingParameters.startingRating;
    }
    const calc = calculateMatchRatings({
      matchId: match.id,
      category: match.category,
      resultVersion: match.resultVersion,
      games: match.games,
      winner: match.winner!,
      format: match.format,
      sides: { A: match.sides.A.players, B: match.sides.B.players },
      parameters: parametersForMatch(db, match),
      priorEligibleCounts: priorCounts,
      ratingsBefore,
    });
    calculations.push(calc);
    for (const playerCalc of calc.players) {
      running.set(playerCalc.playerId, playerCalc.ratingAfter);
      priorCounts[playerCalc.playerId] = (priorCounts[playerCalc.playerId] ?? 0) + 1;
    }
  }
  return calculations;
}

export function replayRatingLedger(
  db: ClubDatabase,
  ctx: CommandContext,
  options: LedgerReplayOptions = {},
): LedgerReplayResult {
  const calculations = calculateRatingTimeline(db);
  const reversed = reversedApplicationIds(db);

  const existingActive = new Map<string, RatingApplication>();
  for (const app of db.ratingApplications) {
    if (app.kind !== "match" && app.kind !== "replay") continue;
    if (isApplicationSuperseded(app) || reversed.has(app.id)) continue;
    if (app.matchId !== null) {
      const key = `${app.matchId}\u0000${app.playerId}`;
      if (!existingActive.has(key)) existingActive.set(key, app);
    }
  }

  const wasEverApplied = new Set<string>();
  for (const app of db.ratingApplications) {
    if ((app.kind === "match" || app.kind === "replay") && app.matchId !== null) {
      wasEverApplied.add(`${app.matchId}\u0000${app.playerId}`);
    }
  }

  const supersededUpdates = new Map<ID, Partial<RatingApplication>>();
  const appended: RatingApplication[] = [];
  const keptKeys = new Set<string>();
  let batchId: ID | null = null;
  const administrator = options.administrator ?? null;
  const callerReason = options.reason?.trim();

  for (const calc of calculations) {
    const match = db.matches.find((candidate) => candidate.id === calc.matchId);
    if (!match) continue;
    for (const playerCalc of calc.players) {
      const key = `${match.id}\u0000${playerCalc.playerId}`;
      keptKeys.add(key);
      const existing = existingActive.get(key);
      if (existing && existingMatchesCalculation(existing, calc, match, playerCalc)) {
        continue;
      }
      const replacementId = ctx.createId();
      const hadPrior = wasEverApplied.has(key);
      const isReplayRow = hadPrior || existing !== undefined;
      if (isReplayRow && batchId === null) batchId = ctx.createId();
      const reason = callerReason
        ? callerReason
        : isReplayRow
          ? "Rating replay after result correction/void."
          : "Completed match applied under dinkr-rating-v1.";
      const replacement: RatingApplication = {
        id: replacementId,
        matchId: match.id,
        playerId: playerCalc.playerId,
        ratingBefore: playerCalc.ratingBefore,
        delta: playerCalc.delta,
        ratingAfter: playerCalc.ratingAfter,
        matchCategory: match.category,
        calculationParameters: { ...parametersForMatch(db, match) },
        parameterVersion: match.ratingParameters.parameterVersion ?? RATING_PARAMETER_VERSION,
        formulaVersion: match.ratingParameters.formulaVersion ?? RATING_FORMULA_VERSION,
        sourceResultVersion: match.resultVersion,
        timestamp: ctx.now,
        reversalReference: null,
        kind: isReplayRow || (options.reason && hadPrior) ? "replay" : "match",
        reason,
        supersededBy: null,
        supersededAt: null,
        supersededReason: null,
        administrator,
        replacesApplicationId: existing?.id ?? null,
        replayBatchId: isReplayRow ? batchId : null,
      };
      if (existing) {
        supersededUpdates.set(existing.id, {
          supersededBy: replacementId,
          supersededAt: ctx.now,
          supersededReason: reason,
          administrator: existing.administrator ?? administrator,
        });
      }
      appended.push(replacement);
    }
  }

  // Retire active effects whose source match is no longer in the eligible timeline.
  for (const [key, existing] of existingActive) {
    if (keptKeys.has(key)) continue;
    const reason =
      callerReason ??
      (db.matches.find((match) => match.id === existing.matchId)?.status === "void"
        ? "Source match was voided; rating effect superseded by deterministic replay."
        : "Source match is no longer rating-eligible; rating effect superseded.");
    supersededUpdates.set(existing.id, {
      supersededBy: null,
      supersededAt: ctx.now,
      supersededReason: reason,
      administrator: existing.administrator ?? administrator,
    });
  }

  const nextApplications = db.ratingApplications.map((app) => {
    const patch = supersededUpdates.get(app.id);
    return patch ? { ...app, ...patch } : app;
  });
  nextApplications.push(...appended);

  // caches: final ratings from the recomputed timeline (or baseline when no active match effects)
  const finalRatings = new Map<ID, number>();
  for (const player of db.players) finalRatings.set(player.id, ratingBaselineForPlayer(db, player.id));
  for (const calc of calculations) {
    for (const playerCalc of calc.players) finalRatings.set(playerCalc.playerId, playerCalc.ratingAfter);
  }
  let cacheChanged = false;
  const players = db.players.map((player) => {
    const desired = finalRatings.get(player.id) ?? player.rating;
    if (desired === player.rating) return player;
    cacheChanged = true;
    return { ...player, rating: desired, updatedAt: ctx.now };
  });

  const changed = supersededUpdates.size > 0 || appended.length > 0 || cacheChanged;
  const next: ClubDatabase = changed
    ? {
        ...db,
        players,
        ratingApplications: nextApplications,
      }
    : db;
  return {
    db: next,
    changed,
    appended: appended.length,
    superseded: supersededUpdates.size,
    calculations,
  };
}
