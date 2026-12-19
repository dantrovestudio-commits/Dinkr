import { useId, useState } from "react";
import { ListOrdered, Zap } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { generateSwissRound } from "../../domain/commands/tournaments";
import type { TournamentDetailView } from "../../domain/projections/tournamentBoard";
import { swissDefaultRounds } from "../../domain/tournaments/formats";
import { deriveSwissStandings } from "../../domain/tournaments/swiss";
import type { ClubDatabase, ID } from "../../domain/types";
import Dialog from "../Dialog";
import MatchResultDialog from "./MatchResultDialog";

/** Host panel for Swiss round generation, byes and live standings (SW-1–SW-3). */
export default function SwissPanel({
  db,
  detail,
  runCommand,
}: {
  db: ClubDatabase;
  detail: TournamentDetailView;
  runCommand: RunCommand;
}) {
  const { tournament } = detail;
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resultMatchId, setResultMatchId] = useState<ID | null>(null);
  const messageId = useId();
  const entries = db.tournamentEntries.filter(
    (entry) => entry.tournamentId === tournament.id && ["active", "checked-in", "late"].includes(entry.status),
  );
  const references = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "swiss",
  );
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const seedByEntry = new Map(
    (tournament.seedingConfig.order ?? []).map((entryId, index) => [entryId, index + 1]),
  );
  const standings = deriveSwissStandings(entries, references, db.matches, seedByEntry);
  const rowById = new Map(standings.rows.map((row) => [row.entryId, row]));
  const configured = tournament.qualificationRules.swissRounds ?? swissDefaultRounds(entries.length);
  const currentRound = references.reduce((maximum, reference) => Math.max(maximum, reference.round), 0);
  const currentComplete = references
    .filter((reference) => reference.round === currentRound && reference.matchId !== null)
    .every((reference) => matchById.get(reference.matchId!)?.status === "completed");
  const canGenerate =
    tournament.status !== "completed" &&
    tournament.status !== "cancelled" &&
    entries.length >= 2 &&
    (currentRound === 0 || (currentComplete && currentRound < configured));
  const resultMatch = resultMatchId ? (matchById.get(resultMatchId) ?? null) : null;
  const rounds = [...new Set(references.map((reference) => reference.round))].sort((a, b) => a - b);
  const entryName = (entryId: ID | null | undefined) =>
    entryId ? (db.tournamentEntries.find((entry) => entry.id === entryId)?.name ?? "Unknown entry") : "Unknown entry";

  const generate = () => {
    const outcome = runCommand((current) =>
      generateSwissRound(current, { tournamentId: tournament.id }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setConfirmOpen(false);
      setIssues([]);
      return;
    }
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  return (
    <section className="card" aria-label="Swiss rounds">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Rounds</div>
          <h3 className="display card-title">Swiss</h3>
        </div>
        <span className="chip">{currentRound} / {configured} round(s)</span>
      </div>

      {!currentComplete && currentRound > 0 && (
        <div className="rule-note" style={{ margin: "0 22px 12px" }}>
          Complete every match in the current round before generating the next one.
        </div>
      )}
      {currentRound >= configured && (
        <div className="rule-note" style={{ margin: "0 22px 12px" }}>
          All configured rounds are generated. Final standings determine the champion.
        </div>
      )}

      <div style={{ padding: "0 22px 14px" }}>
        <button
          type="button"
          className="btn btn-primary sm"
          disabled={!canGenerate}
          onClick={() => { setIssues([]); setConfirmOpen(true); }}
        >
          <Zap size={14} /> {currentRound === 0 ? "Generate round 1" : "Generate next round"}
        </button>
        <span className="muted" style={{ fontSize: 12.5, marginLeft: 10 }}>
          Avoid repeat opponents first · explicit bye worth one point
        </span>
      </div>

      {references.length === 0 ? (
        <div className="empty-block" role="status">
          <span className="empty-ico" aria-hidden><ListOrdered size={18} /></span>
          <div style={{ minWidth: 0 }}>
            <b className="display">No Swiss rounds yet</b>
            <p className="muted">
              Round 1 pairs by original seed. Later rounds re-rank by points, opponents' points,
              differential, scored points and seed.
            </p>
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {rounds.map((round) => (
            <div className="round-block" key={round}>
              <div className="spread">
                <b className="display">Round {round}</b>
                <span className="chip">
                  {references.filter((reference) => reference.round === round && reference.matchId !== null).length} match(es)
                </span>
              </div>
              <div className="list-stack" style={{ marginTop: 8 }}>
                {references
                  .filter((reference) => reference.round === round)
                  .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
                  .map((reference) => {
                    const match = reference.matchId === null ? null : matchById.get(reference.matchId);
                    const a = reference.sideEntryIds?.A ?? null;
                    const b = reference.sideEntryIds?.B ?? null;
                    const scoreText = match && match.games.length > 0
                      ? match.games.map((game) => `${game.scoreA}–${game.scoreB}`).join(", ")
                      : null;
                    return (
                      <div className="list-row settings-row" key={reference.id}>
                        <span className="list-main">
                          <b>
                            {reference.byeEntryId
                              ? `BYE · ${entryName(reference.byeEntryId)}`
                              : `${entryName(a)} vs ${entryName(b)}`}
                          </b>
                          <span className="muted">
                            {reference.byeEntryId
                              ? "No match is recorded; one tournament point is awarded."
                              : match
                                ? `${match.status.replace(/-/g, " ")}${scoreText ? ` · ${scoreText}` : ""}`
                                : "Pending"}
                          </span>
                        </span>
                        {match?.status === "scheduled" ? (
                          <button type="button" className="btn btn-primary sm" onClick={() => setResultMatchId(match.id)}>
                            Record result
                          </button>
                        ) : (
                          <span className="chip">{reference.byeEntryId ? "bye" : match?.status.replace(/-/g, " ") ?? "pending"}</span>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>
      )}

      {standings.rows.length > 0 && (
        <>
          <div className="card-head spread" style={{ marginTop: 18 }}>
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Standings</div>
              <h3 className="display card-title">Current ranking</h3>
            </div>
          </div>
          <div className="list-stack" style={{ padding: "0 22px 16px" }}>
            {standings.ordered.map((entryId, index) => {
              const row = rowById.get(entryId)!;
              return (
                <div className="list-row static" key={entryId}>
                  <span className={`chip ${index === 0 ? "lime" : ""}`}>{index + 1}</span>
                  <span className="list-main">
                    <b>{entryName(entryId)}</b>
                    <span className="muted">
                      {row.points} point(s) · {row.played} played · diff {row.pointDifferential >= 0 ? "+" : ""}
                      {row.pointDifferential} · {row.pointsScored} scored
                      {row.byeCount > 0 ? ` · ${row.byeCount} bye(s)` : ""}
                    </span>
                  </span>
                  <span className="chip">Seed {row.seed === Number.MAX_SAFE_INTEGER ? "–" : row.seed}</span>
                </div>
              );
            })}
          </div>
        </>
      )}

      {resultMatch && (
        <MatchResultDialog match={resultMatch} runCommand={runCommand} onClose={() => setResultMatchId(null)} />
      )}

      {confirmOpen && (
        <Dialog
          open
          onClose={() => setConfirmOpen(false)}
          eyebrow="Swiss"
          title={`Generate round ${currentRound + 1}?`}
          ariaDescribedBy={messageId}
        >
          <p id={messageId} className="dialog-text">
            Pairings use current tournament points and avoid repeat opponents whenever a zero-repeat
            matching exists. An odd field receives one explicit bye worth one point.
          </p>
          {issues.length > 0 && (
            <div className="dialog-error" role="alert">
              {issues.map((issue, index) => <p key={`${issue.path}-${index}`}>{issue.message}</p>)}
            </div>
          )}
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={generate}>Generate round</button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
