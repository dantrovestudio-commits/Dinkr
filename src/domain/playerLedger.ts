import type { ClubDatabase, ID, RatingApplication } from "./types";

/**
 * Pure rating-ledger queries shared by commands and projections.
 *
 * The ledger is append-only. An initial assessment is a baseline snapshot;
 * a valid reversal retires its target without deleting it.
 */

/** All applications for a player in chronological order (array order breaks timestamp ties). */
export function chronologicalApplications(db: ClubDatabase, playerId: ID): RatingApplication[] {
  return db.ratingApplications
    .map((application, index) => ({ application, index }))
    .filter(({ application }) => application.playerId === playerId)
    .sort(
      (x, y) =>
        x.application.timestamp.localeCompare(y.application.timestamp) || x.index - y.index,
    )
    .map(({ application }) => application);
}

export function isReversed(db: ClubDatabase, applicationId: ID): boolean {
  return db.ratingApplications.some(
    (application) => application.kind === "reversal" && application.reversalReference === applicationId,
  );
}

/** Non-reversed initial assessment baselines, oldest first. */
export function activeInitialAssessments(db: ClubDatabase, playerId: ID): RatingApplication[] {
  return chronologicalApplications(db, playerId).filter(
    (application) => application.kind === "initial-assessment" && !isReversed(db, application.id),
  );
}

export function currentInitialAssessment(db: ClubDatabase, playerId: ID): RatingApplication | null {
  const baselines = activeInitialAssessments(db, playerId);
  return baselines[baselines.length - 1] ?? null;
}

/** Any match-derived application (even a reversed one) closes baseline reassessment. */
export function hasMatchBasedApplications(db: ClubDatabase, playerId: ID): boolean {
  return db.ratingApplications.some(
    (application) =>
      application.playerId === playerId &&
      (application.kind === "match" || application.kind === "replay"),
  );
}
