import { deriveSessionSummary } from "../../domain/projections/sessionSummary";
import type { ClubDatabase } from "../../domain/types";

/**
 * Derived session metrics: completed matches and individual games are shown
 * separately, and waiting data is raw (no ranking until the PRD defines it).
 */
export default function SessionSummaryCard({ db, sessionId }: { db: ClubDatabase; sessionId: string }) {
  const summary = deriveSessionSummary(db, sessionId);
  if (!summary) return null;

  return (
    <section className="card card-pad" aria-label="Session summary">
      <div className="eyebrow">Session summary</div>
      <h3 className="display card-title">Derived from recorded matches</h3>
      <div className="stat-grid">
        <div className="stat-box"><b>{summary.completed}</b><span>Completed matches</span></div>
        <div className="stat-box"><b>{summary.completedGames}</b><span>Games completed</span></div>
        <div className="stat-box"><b>{summary.onSite}</b><span>Players on site</span></div>
        <div className="stat-box"><b>{summary.participants}</b><span>Roster size</span></div>
      </div>

      {summary.players.length === 0 ? (
        <p className="muted module-note">No players are on the roster yet.</p>
      ) : (
        <div className="list-stack" style={{ marginTop: 12 }}>
          {summary.players.map((metric) => (
            <div className="list-row static" key={metric.participant.id}>
              <span className="list-main">
                <b>{metric.playerName}</b>
                <span className="muted">
                  {metric.completedMatches} completed match{metric.completedMatches === 1 ? "" : "es"} ·{" "}
                  {metric.matchWins}W–{metric.matchLosses}L · {metric.gamesWon}/{metric.gamesPlayed} games won
                </span>
              </span>
              <span className="chip">{metric.participant.status.replace(/-/g, " ")}</span>
            </div>
          ))}
        </div>
      )}

      <p className="muted module-note">
        Completed matches and games won are different measures and are never merged. Waiting data stays as raw
        arrival/availability timestamps until the PRD defines a ranking rule (§7.6).
      </p>
    </section>
  );
}
