import { useState } from "react";
import { Play, Plus, Swords } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { startMatch } from "../../domain/commands/matches";
import type { ClubDatabase, Match, SideId } from "../../domain/types";
import Dialog from "../Dialog";
import MatchSetupDialog from "./MatchSetupDialog";
import MatchSummaryDialog from "./MatchSummaryDialog";
import { Issues } from "./matchUi";

/**
 * Dashboard match center: record, start, resume and review matches. Every row
 * comes from stored match records; scheduled and in-progress matches are never
 * presented as completed.
 */
export default function MatchesCard({
  db,
  runCommand,
  onOpenMatch,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  onOpenMatch: (matchId: string) => void;
}) {
  const [setupOpen, setSetupOpen] = useState(false);
  const [summaryId, setSummaryId] = useState<string | null>(null);
  const [startTarget, setStartTarget] = useState<Match | null>(null);
  const [firstServer, setFirstServer] = useState<SideId>("A");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const inProgress = db.matches.filter((match) => match.status === "in-progress");
  const scheduled = db.matches.filter((match) => match.status === "scheduled");
  const completedAll = db.matches.filter((match) => match.status === "completed");
  const completedRecent = [...completedAll]
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
    .slice(0, 3);
  const voided = db.matches.filter((match) => match.status === "void").length;
  const snapshotFor = (matchId: string) => db.liveMatchSnapshots.find((snapshot) => snapshot.matchId === matchId);
  const title = (match: Match) => `${match.sides.A.label} vs ${match.sides.B.label}`;
  const summaryMatch = summaryId ? db.matches.find((match) => match.id === summaryId) ?? null : null;

  const startNow = () => {
    if (!startTarget) return;
    const outcome = runCommand((current) =>
      startMatch(current, { matchId: startTarget.id, firstServer }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      const id = startTarget.id;
      setStartTarget(null);
      onOpenMatch(id);
      return;
    }
    setIssues(outcome.status === "invalid" ? outcome.issues : [{ path: "", message: outcome.error }]);
  };

  return (
    <section className="card" aria-label="Matches">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Match center</div>
          <h3 className="display card-title">Matches</h3>
        </div>
        <button type="button" className="btn btn-primary sm" onClick={() => setSetupOpen(true)}>
          <Plus size={14} /> Record match
        </button>
      </div>

      <div className="module-chips" style={{ padding: "0 22px 14px" }}>
        <span className="chip">{inProgress.length} in progress</span>
        <span className="chip">{scheduled.length} scheduled</span>
        <span className="chip">{completedAll.length} completed</span>
        <span className="chip">{voided} void</span>
      </div>

      {db.matches.length === 0 ? (
        <div className="empty-block" role="status">
          <span className="empty-ico" aria-hidden><Swords size={18} /></span>
          <div style={{ minWidth: 0 }}>
            <b className="display">No matches recorded yet</b>
            <p className="muted">
              Record a match to start a live side-out session. Scheduled and in-progress matches never count as
              completed.
            </p>
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {inProgress.map((match) => {
            const snapshot = snapshotFor(match.id);
            return (
              <div className="list-row settings-row" key={match.id}>
                <span className="list-main">
                  <b>{title(match)}</b>
                  <span className="muted">
                    {snapshot
                      ? `Game ${snapshot.currentGame} · ${snapshot.score.A}–${snapshot.score.B} · ${snapshot.servingSide} serving`
                      : "Scoring state unavailable"}
                  </span>
                </span>
                <span className="chip">In progress</span>
                <button type="button" className="btn btn-primary sm" onClick={() => onOpenMatch(match.id)}>
                  Resume
                </button>
              </div>
            );
          })}
          {scheduled.map((match) => (
            <div className="list-row settings-row" key={match.id}>
              <span className="list-main">
                <b>{title(match)}</b>
                <span className="muted">{match.format === "doubles" ? "Doubles" : "Singles"} · not started</span>
              </span>
              <span className="chip">Scheduled</span>
              <button
                type="button"
                className="btn btn-ghost sm"
                onClick={() => {
                  setIssues([]);
                  setFirstServer("A");
                  setStartTarget(match);
                }}
              >
                <Play size={14} /> Start
              </button>
            </div>
          ))}
          {completedRecent.map((match) => (
            <div className="list-row settings-row" key={match.id}>
              <span className="list-main">
                <b>{title(match)}</b>
                <span className="muted">
                  Winner: {match.winner ? match.sides[match.winner].label : "Not recorded"} ·{" "}
                  {match.games.length} game{match.games.length === 1 ? "" : "s"}
                </span>
              </span>
              <span className="chip">Completed</span>
              <button type="button" className="btn btn-ghost sm" onClick={() => setSummaryId(match.id)}>
                View
              </button>
            </div>
          ))}
        </div>
      )}

      {setupOpen && (
        <MatchSetupDialog
          db={db}
          runCommand={runCommand}
          onClose={() => setSetupOpen(false)}
          onOpenMatch={onOpenMatch}
        />
      )}

      {summaryMatch && <MatchSummaryDialog match={summaryMatch} onClose={() => setSummaryId(null)} />}

      {startTarget && (
        <Dialog open onClose={() => setStartTarget(null)} eyebrow="Start match" title={title(startTarget)}>
          <div className="field">
            <label htmlFor="start-first-server">First serve</label>
            <select
              id="start-first-server"
              value={firstServer}
              onChange={(event) => setFirstServer(event.target.value as SideId)}
            >
              <option value="A">{startTarget.sides.A.label}</option>
              <option value="B">{startTarget.sides.B.label}</option>
            </select>
          </div>
          <Issues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setStartTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={startNow}>
              <Play size={14} /> Start match
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
