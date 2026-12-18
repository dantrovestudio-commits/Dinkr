import { useId, useState } from "react";
import { Zap } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { generateRoundRobin } from "../../domain/commands/tournaments";
import type { TournamentDetailView } from "../../domain/projections/tournamentBoard";
import { deriveRoundRobin } from "../../domain/projections/tournamentBoard";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import MatchResultDialog from "./MatchResultDialog";

/**
 * Round Robin generation and round-by-round view. It generates fixtures only:
 * no courts, start times, results, standings or ratings are produced.
 */
export default function RoundRobinPanel({
  db,
  detail,
  runCommand,
}: {
  db: ClubDatabase;
  detail: TournamentDetailView;
  runCommand: RunCommand;
}) {
  const { tournament } = detail;
  const roundRobin = deriveRoundRobin(db, tournament.id)!;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const messageId = useId();
  const [resultMatchId, setResultMatchId] = useState<string | null>(null);
  const resultMatch = resultMatchId
    ? (db.matches.find((match) => match.id === resultMatchId) ?? null)
    : null;

  const blockedReasons: string[] = [];
  if (tournament.tournamentFormat !== "round-robin") {
    blockedReasons.push("Only Round Robin generation is available; other formats await the PRD §18 rules.");
  }
  if (tournament.status !== "draft") blockedReasons.push("Fixtures can only be generated while the tournament is a draft.");
  if (!tournament.scoringSnapshot) blockedReasons.push("Configure scoring in tournament setup first (§18.3).");
  if (detail.entryCount < 2) blockedReasons.push("Add at least two active entries.");
  if (roundRobin.hasResults) blockedReasons.push("Existing fixtures have results or live matches; regeneration is blocked.");
  const canGenerate = blockedReasons.length === 0;
  const byeCount = roundRobin.rounds.filter((round) => round.byeEntryName !== null).length;
  const status = !roundRobin.generated
    ? "Not generated"
    : roundRobin.hasResults
      ? "Generated · results exist"
      : roundRobin.stale
        ? "Out of date"
        : "Generated";

  const generate = () => {
    const outcome = runCommand((current) =>
      generateRoundRobin(
        current,
        { tournamentId: tournament.id, replaceExisting: roundRobin.generated },
        createCommandContext(),
      ),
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
    <section className="card" aria-label="Round Robin fixtures">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Fixtures</div>
          <h3 className="display card-title">Round Robin</h3>
        </div>
        <span className={`chip ${roundRobin.generated && !roundRobin.stale && !roundRobin.hasResults ? "lime" : ""}`}>{status}</span>
      </div>

      <div className="module-chips" style={{ padding: "0 22px 12px" }}>
        <span className="chip">{roundRobin.totalRounds} round(s)</span>
        <span className="chip">{roundRobin.totalMatches} match(es)</span>
        {byeCount > 0 && <span className="chip">{byeCount} BYE(s)</span>}
        {roundRobin.generated && roundRobin.totalMatches !== roundRobin.expectedMatches && (
          <span className="chip">Expected {roundRobin.expectedMatches}</span>
        )}
      </div>

      {blockedReasons.length > 0 && (
        <div className="rule-note" style={{ margin: "0 22px 12px" }}>
          <b>Generation unavailable:</b> {blockedReasons.join(" ")}
        </div>
      )}
      {roundRobin.staleReason && (
        <div className="rule-note" style={{ margin: "0 22px 12px" }}>
          <b>Fixtures are out of date.</b> {roundRobin.staleReason}
        </div>
      )}

      <div style={{ padding: "0 22px 14px" }}>
        <button
          type="button"
          className="btn btn-primary sm"
          disabled={!canGenerate}
          onClick={() => { setIssues([]); setConfirmOpen(true); }}
        >
          <Zap size={14} /> {roundRobin.generated ? "Regenerate Round Robin" : "Generate Round Robin"}
        </button>
        <span className="muted" style={{ fontSize: 12.5, marginLeft: 10 }}>
          Draft only · deterministic circle method · no courts or times assigned
        </span>
      </div>

      {!roundRobin.generated ? (
        <div className="empty-block" role="status">
          <span className="empty-ico" aria-hidden><Zap size={18} /></span>
          <div style={{ minWidth: 0 }}>
            <b className="display">No fixtures generated yet</b>
            <p className="muted">
              Every entry will face every other entry exactly once. An odd roster gets one BYE per round.
            </p>
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {roundRobin.rounds.map((round) => (
            <div className="round-block" key={round.round}>
              <div className="spread">
                <b className="display">Round {round.round}</b>
                <span className="chip">{round.matches.length} match(es)</span>
              </div>
              <div className="list-stack" style={{ marginTop: 8 }}>
                {round.matches.map((entry) => {
                  const match = entry.match;
                  const scoreText =
                    match && match.games.length > 0
                      ? match.games.map((game) => `${game.scoreA}–${game.scoreB}`).join(", ")
                      : null;
                  return (
                    <div className="list-row settings-row" key={entry.reference.id}>
                      <span className="list-main">
                        <b>{entry.sideAName} vs {entry.sideBName}</b>
                        <span className="muted">
                          {match ? match.status.replace(/-/g, " ") : "Missing match record"}
                          {scoreText ? ` · ${scoreText}` : ""}
                          {match?.winner
                            ? ` · won by ${match.winner === "A" ? entry.sideAName : entry.sideBName}`
                            : ""}
                        </span>
                      </span>
                      {match?.status === "scheduled" ? (
                        <button
                          type="button"
                          className="btn btn-primary sm"
                          onClick={() => setResultMatchId(match.id)}
                        >
                          Record result
                        </button>
                      ) : (
                        match && <span className="chip">{match.status.replace(/-/g, " ")}</span>
                      )}
                    </div>
                  );
                })}
              </div>
              {round.byeEntryName && (
                <p className="muted module-note" style={{ marginTop: 8 }}>
                  BYE: {round.byeEntryName} — no match is recorded for this bye.
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {resultMatch && (
        <MatchResultDialog match={resultMatch} runCommand={runCommand} onClose={() => setResultMatchId(null)} />
      )}

      {confirmOpen && (
        <Dialog
          open
          onClose={() => setConfirmOpen(false)}
          eyebrow="Round Robin"
          title={roundRobin.generated ? "Replace the existing fixtures?" : "Generate Round Robin fixtures?"}
          ariaDescribedBy={messageId}
        >
          <p id={messageId} className="dialog-text">
            {detail.entryCount} active entr{detail.entryCount === 1 ? "y" : "ies"} will produce{" "}
            {roundRobin.expectedMatches} match(es) across {detail.entryCount % 2 === 1 ? detail.entryCount : detail.entryCount - 1}{" "}
            round(s){detail.entryCount % 2 === 1 ? ", with one BYE per round" : ""}.
            {roundRobin.generated
              ? " The current scheduled fixtures are removed and a tournament snapshot is saved first."
              : ""}{" "}
            No courts, start times, results, standings or ratings are assigned.
          </p>
          {issues.length > 0 && (
            <div className="dialog-error" role="alert">
              {issues.map((issue, index) => <p key={`${issue.path}-${index}`}>{issue.message}</p>)}
            </div>
          )}
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={generate}>
              {roundRobin.generated ? "Replace fixtures" : "Generate fixtures"}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
