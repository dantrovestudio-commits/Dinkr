import { deriveDashboardOverview, type RatingClassification } from "../overview";
import { activeInitialAssessments } from "../playerLedger";
import type {
  ClubDatabase,
  ID,
  Player,
  RatingApplication,
  RatingApplicationKind,
  RatingParameters,
} from "../types";
import { validateClubDatabase, type ValidationIssue } from "../validation";

/**
 * Club rating-ledger projection (PRD §9.7–9.9, §13.2, Phase 4 audit display).
 *
 * The ledger is append-only and is the source of truth; `Player.rating` is a
 * cache. This projection reports a cache/ledger disagreement but never repairs
 * it, and it never deletes or reinterprets an application. No rating formula is
 * implemented here: values are read exactly as stored.
 */

export type LedgerEntryState = "active" | "reversed" | "reversal";

export interface LedgerEntryView {
  /** Original array index; a stable tie-break for equal timestamps. */
  sequence: number;
  application: RatingApplication;
  playerName: string;
  state: LedgerEntryState;
  /** ID of the reversal that retired this application, if any. */
  reversedBy: ID | null;
  /** Target application when this entry is itself a reversal. */
  reversalOf: ID | null;
  isCurrentBaseline: boolean;
}

export type CacheConsistency = "consistent" | "mismatch" | "not-derivable";

export interface PlayerLedgerSummary {
  player: Player;
  entries: LedgerEntryView[];
  currentBaseline: RatingApplication | null;
  activeBaselineCount: number;
  hasMatchApplications: boolean;
  cacheConsistency: CacheConsistency;
  cacheNote: string;
}

export type LedgerCountsByKind = Record<RatingApplicationKind, number>;

export interface ClubRatingLedger {
  players: PlayerLedgerSummary[];
  /** Every application across players, newest first. */
  entries: LedgerEntryView[];
  countsByKind: LedgerCountsByKind;
  reversalCount: number;
  activeApplicationIds: ID[];
  reversedApplicationIds: ID[];
  classifications: Record<RatingClassification, number>;
  eligibleMatchCounts: Record<ID, number>;
  averageRating: number | null;
  minimumRating: number | null;
  maximumRating: number | null;
  parameters: RatingParameters;
  formulaVersion: string | null;
  parameterVersions: string[];
  formulaVersions: string[];
  /** Structural ledger issues plus cache mismatches. Reporting only. */
  inconsistencies: ValidationIssue[];
}

function cacheStatus(
  player: Player,
  currentBaseline: RatingApplication | null,
  hasMatchApplications: boolean,
): { cacheConsistency: CacheConsistency; cacheNote: string } {
  if (hasMatchApplications) {
    return {
      cacheConsistency: "not-derivable",
      cacheNote:
        "Match-based rating applications exist; the cached rating can only be verified with the approved formula (§18.1).",
    };
  }
  if (!currentBaseline) {
    return {
      cacheConsistency: "not-derivable",
      cacheNote: "No initial assessment baseline exists for this player.",
    };
  }
  if (Math.abs(player.rating - currentBaseline.ratingAfter) < 1e-9) {
    return {
      cacheConsistency: "consistent",
      cacheNote: "The cached rating matches the current baseline.",
    };
  }
  return {
    cacheConsistency: "mismatch",
    cacheNote: `Cached rating ${player.rating.toFixed(2)} differs from the current baseline ${currentBaseline.ratingAfter.toFixed(2)}. This is reported, not repaired.`,
  };
}

export function deriveClubRatingLedger(db: ClubDatabase): ClubRatingLedger {
  const overview = deriveDashboardOverview(db);

  const reversalByTarget = new Map<ID, RatingApplication>();
  for (const application of db.ratingApplications) {
    if (application.kind === "reversal" && application.reversalReference !== null) {
      if (!reversalByTarget.has(application.reversalReference)) {
        reversalByTarget.set(application.reversalReference, application);
      }
    }
  }

  const players: PlayerLedgerSummary[] = [...db.players]
    .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id))
    .map((player) => {
      const baselines = activeInitialAssessments(db, player.id);
      const currentBaseline = baselines[baselines.length - 1] ?? null;
      const entries: LedgerEntryView[] = db.ratingApplications
        .map((application, sequence) => ({ application, sequence }))
        .filter(({ application }) => application.playerId === player.id)
        .sort(
          (a, b) =>
            a.application.timestamp.localeCompare(b.application.timestamp) || a.sequence - b.sequence,
        )
        .map(({ application, sequence }) => {
          const reversedBy = reversalByTarget.get(application.id)?.id ?? null;
          const state: LedgerEntryState =
            application.kind === "reversal" ? "reversal" : reversedBy ? "reversed" : "active";
          return {
            sequence,
            application,
            playerName: player.fullName,
            state,
            reversedBy,
            reversalOf: application.reversalReference,
            isCurrentBaseline: application.id === currentBaseline?.id,
          };
        });
      const hasMatchApplications = db.ratingApplications.some(
        (application) =>
          application.playerId === player.id &&
          (application.kind === "match" || application.kind === "replay"),
      );
      const { cacheConsistency, cacheNote } = cacheStatus(player, currentBaseline, hasMatchApplications);
      return {
        player,
        entries,
        currentBaseline,
        activeBaselineCount: baselines.length,
        hasMatchApplications,
        cacheConsistency,
        cacheNote,
      };
    });

  const entries = players
    .flatMap((summary) => summary.entries)
    .sort(
      (a, b) =>
        b.application.timestamp.localeCompare(a.application.timestamp) || b.sequence - a.sequence,
    );
  const countsByKind: LedgerCountsByKind = { "initial-assessment": 0, match: 0, reversal: 0, replay: 0 };
  for (const application of db.ratingApplications) countsByKind[application.kind] += 1;

  const parameterVersions = [
    ...new Set(
      db.ratingApplications
        .map((application) => application.parameterVersion)
        .filter((version): version is string => version !== null),
    ),
  ].sort();
  const formulaVersions = [
    ...new Set([
      ...db.ratingApplications
        .map((application) => application.formulaVersion)
        .filter((version): version is string => version !== null),
      ...(db.settings.ratingParameters.formulaVersion
        ? [db.settings.ratingParameters.formulaVersion]
        : []),
    ]),
  ].sort();

  const inconsistencies = validateClubDatabase(db).filter(
    (issue) =>
      issue.path.startsWith("ratingApplications") ||
      (issue.path.startsWith("players[") && issue.path.endsWith(".rating")),
  );
  for (const summary of players) {
    if (summary.cacheConsistency !== "mismatch") continue;
    const index = db.players.findIndex((player) => player.id === summary.player.id);
    inconsistencies.push({ path: `players[${index}].rating`, message: summary.cacheNote });
  }

  return {
    players,
    entries,
    countsByKind,
    reversalCount: db.ratingApplications.filter((application) => application.kind === "reversal").length,
    activeApplicationIds: entries
      .filter((entry) => entry.state === "active")
      .map((entry) => entry.application.id)
      .sort(),
    reversedApplicationIds: entries
      .filter((entry) => entry.state === "reversed")
      .map((entry) => entry.application.id)
      .sort(),
    classifications: overview.ratingOverview.classifications,
    eligibleMatchCounts: overview.ratingOverview.eligibleMatchCounts,
    averageRating: overview.ratingOverview.average,
    minimumRating: overview.ratingOverview.minimum,
    maximumRating: overview.ratingOverview.maximum,
    parameters: db.settings.ratingParameters,
    formulaVersion: db.settings.ratingParameters.formulaVersion,
    parameterVersions,
    formulaVersions,
    inconsistencies,
  };
}

export function derivePlayerRatingLedger(
  db: ClubDatabase,
  playerId: ID,
): PlayerLedgerSummary | null {
  return deriveClubRatingLedger(db).players.find((summary) => summary.player.id === playerId) ?? null;
}
