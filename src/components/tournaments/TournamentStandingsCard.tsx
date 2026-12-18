import { deriveTournamentStandings } from "../../domain/projections/tournamentStandings";
import type { ClubDatabase } from "../../domain/types";

/**
 * Round-robin standings. Ordering follows PRD §10.7 exactly; unresolved ties
 * are labelled rather than ordered by an invented rule.
 */
export default function TournamentStandingsCard({
  db,
  tournamentId,
}: {
  db: ClubDatabase;
  tournamentId: string;
}) {
  const standings = deriveTournamentStandings(db, tournamentId);
  if (!standings) return null;

  return (
    <section className="card" aria-label="Tournament standings">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Standings</div>
          <h3 className="display card-title">Round Robin table</h3>
        </div>
        <span className="chip">
          {standings.completedMatches} completed · {standings.scheduledMatches} remaining
        </span>
      </div>

      {!standings.hasResults ? (
        <p className="muted module-note" style={{ padding: "0 22px 14px" }}>
          No completed matches yet. Positions are not assigned until results exist.
        </p>
      ) : null}

      <div className="list-stack">
        {standings.rows.map((row) => (
          <div className="list-row settings-row" key={row.entryId}>
            <span className="chip">{row.tied ? `T${row.position}` : (row.position ?? "–")}</span>
            <span className="list-main">
              <b>{row.entryName}</b>
              <span className="muted">
                {row.played} played · {row.wins}W–{row.losses}L · {row.pointsFor}–{row.pointsAgainst} (
                {row.differential >= 0 ? "+" : ""}{row.differential}) · {row.remaining} left
                {row.byes > 0 ? ` · ${row.byes} bye${row.byes === 1 ? "" : "s"} (no win)` : ""}
              </span>
              <span className="muted">{row.playerNames.join(" & ")}</span>
            </span>
            {row.tied && <span className="chip">Tied · policy pending</span>}
          </div>
        ))}
      </div>

      {standings.ties.length > 0 && (
        <div className="rule-note" style={{ margin: "12px 22px 0" }}>
          <b>Unresolved ties:</b>{" "}
          {standings.ties.map((tie) => tie.entryNames.join(" / ")).join("; ")}. Final order is pending an approved
          tie-break policy.
        </div>
      )}
      {standings.inconsistencies.length > 0 && (
        <div className="notice-banner warning" role="alert" style={{ margin: "12px 22px 0" }}>
          <span>
            {standings.inconsistencies.map((message, index) => (
              <span key={index} style={{ display: "block" }}>{message}</span>
            ))}
          </span>
        </div>
      )}
      <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
        Ordering follows PRD §10.7: match wins, head-to-head only when exactly two entries are tied, point
        differential, then points scored. Remaining ties are flagged, never ordered by an invented rule. BYEs are not
        counted as wins or played matches.
      </p>
    </section>
  );
}
