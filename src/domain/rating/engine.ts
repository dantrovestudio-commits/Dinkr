import {
  RATING_FORMULA_VERSION,
  type ID,
  type Match,
  type MatchCategory,
  type MatchGame,
  type RatingParameters,
  type SideId,
} from "../types";
import { classificationForEligibleMatchCount } from "../overview";

/**
 * Pure owner-authorized dinkr-rating-v1 calculation (docs/RATING_SYSTEM.md).
 *
 * - Pre-match classification from eligible completed matches (R-5).
 * - Shared Effective_K across all participants (R-3).
 * - Margin over actually played games only (R-1).
 * - Clamp raw delta ±0.150 BEFORE half-away-from-zero rounding to 2dp.
 * - Add rounded delta to previous rating, then apply the 2.00 floor.
 * - Both team members use the same team delta before the individual floor.
 */

export const CLASSIFICATION_MULTIPLIERS = {
  Provisional: 1.5,
  Developing: 1.0,
  Established: 0.75,
} as const;

export interface MatchRatingInput {
  matchId: ID;
  category: MatchCategory;
  resultVersion: number;
  games: readonly MatchGame[];
  winner: SideId;
  format: "singles" | "doubles";
  sides: {
    A: ReadonlyArray<{ playerId: ID }>;
    B: ReadonlyArray<{ playerId: ID }>;
  };
  parameters: RatingParameters;
  /** Eligible completed matches per player before this match. */
  priorEligibleCounts: Readonly<Record<ID, number>>;
  /** Pre-match rating per participant (same snapshot for all sides). */
  ratingsBefore: Readonly<Record<ID, number>>;
  /** Draws only when an explicitly configured format permits them; presets do not. */
  drawsPermitted?: boolean;
}

export interface PlayerRatingCalculation {
  playerId: ID;
  side: SideId;
  ratingBefore: number;
  classification: "Provisional" | "Developing" | "Established";
  playerK: number;
  expected: number;
  actual: number;
  rawDelta: number;
  clampedDelta: number;
  roundedDelta: number;
  delta: number;
  ratingAfter: number;
  floorApplied: boolean;
}

export interface MatchRatingCalculation {
  matchId: ID;
  formulaVersion: string;
  parameterVersion: string;
  sourceResultVersion: number;
  effectiveK: number;
  teamAverages: { A: number; B: number };
  expected: { A: number; B: number };
  actual: { A: number; B: number };
  marginRatio: number;
  marginMultiplier: number;
  players: PlayerRatingCalculation[];
}

export class RatingCalculationError extends Error {}

/** Round to 2 decimal places, half away from zero, avoiding binary `.xx5` drift. */
export function roundRatingDelta(value: number): number {
  if (!Number.isFinite(value)) throw new RatingCalculationError("Rating delta must be finite.");
  const scaled = Math.abs(value) * 100;
  const rounded = Math.floor(scaled + 0.5 + 1e-10) / 100;
  const signed = value < 0 ? -rounded : rounded;
  return Object.is(signed, -0) ? 0 : Number(signed.toFixed(2));
}

export function roundRating(value: number): number {
  return roundRatingDelta(value);
}

export function playerKFactor(parameters: RatingParameters, classification: keyof typeof CLASSIFICATION_MULTIPLIERS): number {
  return parameters.kFactor * CLASSIFICATION_MULTIPLIERS[classification];
}

export function expectedOutcome(teamAverageA: number, teamAverageB: number, divisor: number): number {
  if (!Number.isFinite(divisor) || divisor <= 0) {
    throw new RatingCalculationError("Expected-outcome divisor must be positive.");
  }
  return 1 / (1 + Math.pow(10, (teamAverageB - teamAverageA) / divisor));
}

export function validateRatingParameters(parameters: RatingParameters): string[] {
  const issues: string[] = [];
  if (parameters.formulaVersion !== RATING_FORMULA_VERSION) {
    issues.push(`Only formula version ${RATING_FORMULA_VERSION} is supported.`);
  }
  if (!Number.isFinite(parameters.startingRating) || parameters.startingRating < 0) {
    issues.push("Starting rating must be a non-negative finite number.");
  }
  if (!Number.isFinite(parameters.minimumRating) || parameters.minimumRating < 0) {
    issues.push("Minimum rating must be a non-negative finite number.");
  }
  if (parameters.minimumRating > parameters.startingRating) {
    issues.push("Minimum rating must not exceed the starting rating.");
  }
  if (!Number.isFinite(parameters.kFactor) || parameters.kFactor < 0) {
    issues.push("K factor must be non-negative.");
  }
  if (!Number.isFinite(parameters.marginMultiplier) || parameters.marginMultiplier < 0) {
    issues.push("Margin coefficient must be non-negative.");
  }
  if (!Number.isFinite(parameters.expectedOutcomeDivisor) || parameters.expectedOutcomeDivisor <= 0) {
    issues.push("Expected-outcome divisor must be positive.");
  }
  if (!Number.isFinite(parameters.maximumRatingChange) || parameters.maximumRatingChange < 0) {
    issues.push("Maximum rating change must be non-negative.");
  }
  if (parameters.maximumRating !== null && (!Number.isFinite(parameters.maximumRating) || parameters.maximumRating < parameters.minimumRating)) {
    issues.push("Maximum rating must be null or at least the minimum rating.");
  }
  return issues;
}

export function calculateMatchRatings(input: MatchRatingInput): MatchRatingCalculation {
  const parameterIssues = validateRatingParameters(input.parameters);
  if (parameterIssues.length > 0) throw new RatingCalculationError(parameterIssues.join(" "));

  const sideA = input.sides.A.map((p) => p.playerId);
  const sideB = input.sides.B.map((p) => p.playerId);
  const expectedSize = input.format === "singles" ? 1 : 2;
  const allIds = [...sideA, ...sideB];
  if (sideA.length !== expectedSize || sideB.length !== expectedSize) {
    throw new RatingCalculationError(`${input.format} requires ${expectedSize} player(s) per side.`);
  }
  if (new Set(allIds).size !== allIds.length) {
    throw new RatingCalculationError("A player cannot appear twice in the same match.");
  }
  if (input.games.length === 0) throw new RatingCalculationError("A played result needs at least one game.");
  for (const id of allIds) {
    if (!Number.isFinite(input.ratingsBefore[id])) {
      throw new RatingCalculationError(`Missing pre-match rating for player "${id}".`);
    }
  }

  const average = (ids: readonly ID[]) =>
    ids.reduce((sum, id) => sum + input.ratingsBefore[id], 0) / ids.length;
  const teamAverageA = average(sideA);
  const teamAverageB = average(sideB);
  const expectedA = expectedOutcome(teamAverageA, teamAverageB, input.parameters.expectedOutcomeDivisor);
  const expectedB = 1 - expectedA;

  let actualA: number;
  let actualB: number;
  if (input.winner === "A") {
    actualA = 1;
    actualB = 0;
  } else if (input.winner === "B") {
    actualA = 0;
    actualB = 1;
  } else {
    if (!input.drawsPermitted) throw new RatingCalculationError("Draws are not permitted by approved formatting.");
    actualA = 0.5;
    actualB = 0.5;
  }

  let pointsA = 0;
  let pointsB = 0;
  for (const game of input.games) {
    if (!Number.isInteger(game.scoreA) || !Number.isInteger(game.scoreB) || game.scoreA < 0 || game.scoreB < 0) {
      throw new RatingCalculationError("Played game scores must be non-negative whole numbers.");
    }
    pointsA += game.scoreA;
    pointsB += game.scoreB;
  }
  const totalPoints = pointsA + pointsB;
  if (totalPoints <= 0) {
    throw new RatingCalculationError("Points for plus points against must be greater than zero.");
  }
  const marginRatio = Math.abs(pointsA - pointsB) / totalPoints;
  const marginMultiplier =
    1 + (input.parameters.marginMultiplier * marginRatio) / input.parameters.expectedOutcomeDivisor;

  const playerKs: Record<ID, number> = {};
  const classifications: Record<ID, "Provisional" | "Developing" | "Established"> = {};
  for (const id of allIds) {
    const classification = classificationForEligibleMatchCount(Math.max(0, Math.floor(input.priorEligibleCounts[id] ?? 0)));
    classifications[id] = classification;
    playerKs[id] = playerKFactor(input.parameters, classification);
  }
  const effectiveK = allIds.reduce((sum, id) => sum + playerKs[id], 0) / allIds.length;

  const calculateTeam = (side: SideId, ids: readonly ID[], expected: number, actual: number) => {
    const rawDelta = effectiveK * (actual - expected) * marginMultiplier;
    const limit = input.parameters.maximumRatingChange;
    const clampedDelta = Math.min(limit, Math.max(-limit, rawDelta));
    const roundedDelta = roundRatingDelta(clampedDelta);
    return ids.map<PlayerRatingCalculation>((playerId) => {
      const ratingBefore = input.ratingsBefore[playerId];
      const candidate = ratingBefore + roundedDelta;
      const ratingAfter = Math.max(input.parameters.minimumRating, roundRating(candidate));
      const delta = roundRating(ratingAfter - ratingBefore);
      return {
        playerId,
        side,
        ratingBefore,
        classification: classifications[playerId],
        playerK: playerKs[playerId],
        expected,
        actual,
        rawDelta,
        clampedDelta,
        roundedDelta,
        delta,
        ratingAfter,
        floorApplied: ratingAfter !== roundRating(candidate),
      };
    });
  };

  return {
    matchId: input.matchId,
    formulaVersion: input.parameters.formulaVersion,
    parameterVersion: input.parameters.parameterVersion,
    sourceResultVersion: input.resultVersion,
    effectiveK,
    teamAverages: { A: teamAverageA, B: teamAverageB },
    expected: { A: expectedA, B: expectedB },
    actual: { A: actualA, B: actualB },
    marginRatio,
    marginMultiplier,
    players: [
      ...calculateTeam("A", sideA, expectedA, actualA),
      ...calculateTeam("B", sideB, expectedB, actualB),
    ],
  };
}

export interface MatchRatingEligibilityContext {
  category: MatchCategory;
  /** Explicit host/internal approval marker for mini-tournaments. */
  approvedInternal?: boolean;
}

/**
 * Rating eligibility is derived from the explicit match category and status,
 * never freely toggled by UI. Only Open Play and explicitly designated
 * approved internal mini-tournament matches are eligible.
 */
export function ratingEligibilityForMatch(match: Pick<Match, "category" | "status" | "resultKind">): {
  eligible: boolean;
  reason: string;
} {
  if (match.status !== "completed") {
    return { eligible: false, reason: "Only completed matches can be rating-eligible." };
  }
  if (match.resultKind !== "played") {
    return { eligible: false, reason: "Administrative forfeits/walkovers never affect ratings." };
  }
  switch (match.category) {
    case "open-play":
      return { eligible: true, reason: "Completed valid Open Play match." };
    case "internal-mini-tournament":
      return { eligible: true, reason: "Completed valid approved internal mini-tournament match." };
    case "tournament":
      return { eligible: false, reason: "Internal tournament eligibility requires explicit approval as a mini-tournament." };
    case "external-tournament":
      return { eligible: false, reason: "External tournament results never change the official club rating." };
    case "friendly":
      return { eligible: false, reason: "Friendly matches are not rating-eligible." };
    case "practice":
      return { eligible: false, reason: "Practice matches are not rating-eligible." };
    case "exhibition":
      return { eligible: false, reason: "Exhibition matches are not rating-eligible." };
    case "event":
      return { eligible: false, reason: "Event matches are not rating-eligible without an approved match category." };
    case "standalone":
    default:
      return { eligible: false, reason: "Standalone matches are not an approved rating-eligible category." };
  }
}
