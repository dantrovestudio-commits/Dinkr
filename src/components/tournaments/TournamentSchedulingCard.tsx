import { useState } from "react";
import type { RunCommand } from "../../app/executeCommand";
import { tournamentSchedulingSuggestions } from "../../domain/tournaments/scheduling";
import type { ClubDatabase } from "../../domain/types";
import ScheduleMatchDialog from "./ScheduleMatchDialog";

/**
 * Manual court and queue placement for scheduled tournament matches, plus the
 * deterministic SC-3 priority suggestions. It never auto-applies a schedule;
 * the host always confirms (§18.10).
 */
export default function TournamentSchedulingCard({
  db,
  tournamentId,
  runCommand,
}: {
  db: ClubDatabase;
  tournamentId: string;
  runCommand: RunCommand;
}) {
  const [targetId, setTargetId] = useState<string | null>(null);
  const [now] = useState(() => new Date().toISOString());
  const tournament = db.tournaments.find((candidate) => candidate.id === tournamentId);
  if (!tournament) return null;

  const matches = db.matches
    .filter((match) => match.tournamentId === tournamentId && match.status === "scheduled")
    .sort(
      (a, b) =>
        (a.scheduledOrder ?? Number.MAX_SAFE_INTEGER) - (b.scheduledOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.createdAt.localeCompare(b.createdAt),
    );
  const suggestions = tournamentSchedulingSuggestions({
    tournamentId,
    now,
    fallbackSince: tournament.createdAt,
    matches: db.matches,
    references: db.tournamentMatchReferences,
    entries: db.tournamentEntries,
  });
  const courtName = (courtId: string | null) =>
    courtId ? (db.courts.find((court) => court.id === courtId)?.name ?? "Unknown court") : "No court";
  const roundOf = (matchId: string) =>
    db.tournamentMatchReferences.find(
      (reference) => reference.tournamentId === tournamentId && reference.matchId === matchId,
    )?.round ?? null;
  const target = targetId ? (db.matches.find((match) => match.id === targetId) ?? null) : null;

  return (
    <section className="card" aria-label="Tournament scheduling">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Scheduling</div>
          <h3 className="display card-title">Court &amp; queue placement</h3>
        </div>
        <span className="chip">{matches.length} scheduled match(es)</span>
      </div>

      {tournament.courtIds.length === 0 && (
        <p className="muted module-note" style={{ padding: "0 22px 14px" }}>
          Select courts in tournament setup before scheduling matches.
        </p>
      )}
      {matches.length === 0 ? (
        <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
          No scheduled matches to place yet.
        </p>
      ) : (
        <div className="list-stack">
          {matches.map((match) => (
            <div className="list-row settings-row" key={match.id}>
              <span className="list-main">
                <b>{match.sides.A.label} vs {match.sides.B.label}</b>
                <span className="muted">
                  {roundOf(match.id) !== null ? `Round ${roundOf(match.id)} · ` : ""}
                  {courtName(match.courtId)} ·{" "}
                  {match.scheduledOrder === null ? "No queue position" : `Queue ${match.scheduledOrder}`}
                  {match.scheduledStartAt
                    ? ` · ${new Date(match.scheduledStartAt).toLocaleString()}`
                    : ""}
                </span>
              </span>
              <button type="button" className="btn btn-ghost sm" onClick={() => setTargetId(match.id)}>
                Schedule
              </button>
            </div>
          ))}
        </div>
      )}

      {target && (
        <ScheduleMatchDialog
          db={db}
          match={target}
          tournament={tournament}
          runCommand={runCommand}
          onClose={() => setTargetId(null)}
        />
      )}

      <div className="eyebrow" style={{ marginTop: 16, padding: "0 22px" }}>Suggested order · SC-3</div>
      {suggestions.length === 0 ? (
        <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
          No unstarted matches to prioritize.
        </p>
      ) : (
        <div className="list-stack">
          {suggestions.map((suggestion, index) => (
            <div className="list-row settings-row" key={suggestion.matchId}>
              <span className="mono" style={{ fontWeight: 800, color: "var(--faint)", width: 20 }}>{index + 1}</span>
              <span className="list-main">
                <b>{suggestion.label}</b>
                <span className="muted">{suggestion.reasons.join(" · ")}</span>
              </span>
              <button type="button" className="btn btn-ghost sm" onClick={() => setTargetId(suggestion.matchId)}>
                Schedule
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
        Priority keys apply in order: championship-critical, longest current wait, unlocks a bracket node, then
        stage/round. Stable match ID only breaks display ties. Manual scheduling may deviate from this order; rest
        overrides still require a recorded reason.
      </p>
    </section>
  );
}
