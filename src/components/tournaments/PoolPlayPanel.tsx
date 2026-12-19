import { useId, useState } from "react";
import { LayoutGrid, Zap } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { generatePoolPlay } from "../../domain/commands/tournaments";
import type { TournamentDetailView } from "../../domain/projections/tournamentBoard";
import type { ClubDatabase, ID } from "../../domain/types";
import Dialog from "../Dialog";
import MatchResultDialog from "./MatchResultDialog";

/** Host panel for balanced pool generation and pool fixtures (P-3). */
export default function PoolPlayPanel({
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
  const pools = db.tournamentPools
    .filter((pool) => pool.tournamentId === tournament.id)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const references = db.tournamentMatchReferences.filter(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "pool",
  );
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const entryById = new Map(db.tournamentEntries.map((entry) => [entry.id, entry]));
  const generated = pools.length > 0 || references.length > 0;
  const hasResults = references.some((reference) => {
    const match = reference.matchId === null ? null : matchById.get(reference.matchId);
    return match !== null && match !== undefined && match.status !== "scheduled";
  });
  const blockedReasons: string[] = [];
  if (tournament.status !== "draft") blockedReasons.push("Pools can only be generated while the tournament is a draft.");
  if (detail.entryCount < 2) blockedReasons.push("Add at least two active entries.");
  if (hasResults) blockedReasons.push("Existing pool matches have results; regeneration is blocked.");
  const canGenerate = blockedReasons.length === 0;
  const resultMatch = resultMatchId ? (matchById.get(resultMatchId) ?? null) : null;

  const generate = () => {
    const outcome = runCommand((current) =>
      generatePoolPlay(current, { tournamentId: tournament.id, replaceExisting: generated }, createCommandContext()),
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
    <section className="card" aria-label="Pool play">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Pools</div>
          <h3 className="display card-title">Pool play</h3>
        </div>
        <span className={`chip ${generated && !hasResults ? "lime" : ""}`}>
          {generated ? (hasResults ? "In play" : "Generated") : "Not generated"}
        </span>
      </div>

      {blockedReasons.length > 0 && (
        <div className="rule-note" style={{ margin: "0 22px 12px" }}>
          <b>Generation unavailable:</b> {blockedReasons.join(" ")}
        </div>
      )}

      <div style={{ padding: "0 22px 14px" }}>
        <button
          type="button"
          className="btn btn-primary sm"
          disabled={!canGenerate}
          onClick={() => { setIssues([]); setConfirmOpen(true); }}
        >
          <Zap size={14} /> {generated ? "Regenerate pools" : "Generate pools"}
        </button>
        <span className="muted" style={{ fontSize: 12.5, marginLeft: 10 }}>
          Balanced sizes · snake seeding · Round Robin inside each pool
        </span>
      </div>

      {!generated ? (
        <div className="empty-block" role="status">
          <span className="empty-ico" aria-hidden><LayoutGrid size={18} /></span>
          <div style={{ minWidth: 0 }}>
            <b className="display">No pools generated yet</b>
            <p className="muted">
              Entrants are distributed into balanced pools by seed, then play a Round Robin inside their pool.
            </p>
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {pools.map((pool) => (
            <div className="round-block" key={pool.id}>
              <div className="spread">
                <b className="display">{pool.name}</b>
                <span className="chip">{pool.entryIds.length} entr{pool.entryIds.length === 1 ? "y" : "ies"}</span>
              </div>
              <p className="muted module-note" style={{ marginTop: 4 }}>
                {pool.entryIds.map((entryId) => entryById.get(entryId)?.name ?? entryId).join(" · ")}
              </p>
              <div className="list-stack" style={{ marginTop: 8 }}>
                {references
                  .filter((reference) => reference.poolId === pool.id)
                  .sort((a, b) => a.round - b.round || (a.position ?? 0) - (b.position ?? 0))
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
                            {a ? entryById.get(a)?.name ?? a : "Unknown"} vs {b ? entryById.get(b)?.name ?? b : "Unknown"}
                          </b>
                          <span className="muted">
                            Round {reference.round}
                            {match ? ` · ${match.status.replace(/-/g, " ")}` : ""}
                            {scoreText ? ` · ${scoreText}` : ""}
                          </span>
                        </span>
                        {match?.status === "scheduled" ? (
                          <button type="button" className="btn btn-primary sm" onClick={() => setResultMatchId(match.id)}>
                            Record result
                          </button>
                        ) : (
                          <span className="chip">{match?.status.replace(/-/g, " ") ?? "pending"}</span>
                        )}
                      </div>
                    );
                  })}
              </div>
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
          eyebrow="Pool play"
          title={generated ? "Replace the existing pools?" : "Generate pools?"}
          ariaDescribedBy={messageId}
        >
          <p id={messageId} className="dialog-text">
            {detail.entryCount} active entr{detail.entryCount === 1 ? "y" : "ies"} will be distributed into balanced
            pools by seed and play Round Robin inside each pool.
            {generated ? " The current scheduled pools are removed and a tournament snapshot is saved first." : ""}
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
              {generated ? "Replace pools" : "Generate pools"}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
