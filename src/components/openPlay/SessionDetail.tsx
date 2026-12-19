import { useId, useRef, useState } from "react";
import { ArrowLeft, Pause, Pencil, Play, Power, Square } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { setOpenPlaySessionPaused, setOpenPlaySessionStatus, startSessionMatch, completeSession } from "../../domain/commands/openPlay";
import type { SessionDetailView } from "../../domain/projections/sessionBoard";
import type { ClubDatabase, Match, OpenPlaySessionStatus, SideId } from "../../domain/types";
import Dialog from "../Dialog";
import MatchHost from "../matches/MatchHost";
import AttendancePanel from "./AttendancePanel";
import SessionSeriesCard from "./SessionSeriesCard";
import SessionCourtBoard from "./SessionCourtBoard";
import MatchmakingReadinessCard from "./MatchmakingReadinessCard";
import MatchmakingActionsCard from "./MatchmakingActionsCard";
import SessionSummaryCard from "./SessionSummaryCard";
import { Issues } from "./openPlayUi";
import { formatSessionDate, formatTimeRange, formatTimestamp } from "./sessionFormat";

const STATUS_LABEL: Record<OpenPlaySessionStatus, string> = {
  planned: "Planned",
  active: "Active",
  completed: "Completed",
  cancelled: "Cancelled",
};

export default function SessionDetail({
  detail,
  db,
  runCommand,
  onBack,
  onEdit,
}: {
  detail: SessionDetailView;
  db: ClubDatabase;
  runCommand: RunCommand;
  onBack: () => void;
  onEdit: () => void;
}) {
  const { session, paused, venueName, courts, matches, matchList } = detail;
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [confirmation, setConfirmation] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: "danger" | "primary";
    action: () => void;
  } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const messageId = useId();
  const completeMessageId = useId();
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [startTarget, setStartTarget] = useState<Match | null>(null);
  const [firstServer, setFirstServer] = useState<SideId>("A");
  const [startIssues, setStartIssues] = useState<CommandIssue[]>([]);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [resolutionReason, setResolutionReason] = useState("");
  const [completeIssues, setCompleteIssues] = useState<CommandIssue[]>([]);
  const editable = session.status === "planned" || session.status === "active";

  if (activeMatchId) {
    return (
      <MatchHost
        db={db}
        matchId={activeMatchId}
        runCommand={runCommand}
        onExit={() => setActiveMatchId(null)}
      />
    );
  }

  const startNow = () => {
    if (!startTarget) return;
    const outcome = runCommand((current) =>
      startSessionMatch(current, { matchId: startTarget.id, firstServer }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      const id = startTarget.id;
      setStartTarget(null);
      setActiveMatchId(id);
      return;
    }
    setStartIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const run = (command: Parameters<RunCommand>[0]) => {
    const outcome = runCommand(command);
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  const changeStatus = (status: OpenPlaySessionStatus) => {
    const apply = () =>
      run((db) => setOpenPlaySessionStatus(db, { sessionId: session.id, status }, createCommandContext()));
    if (status === "cancelled") {
      setConfirmation({
        title: "Cancel this session?",
        message: "The record is kept and no matches are changed.",
        confirmLabel: "Cancel session",
        tone: "danger",
        action: apply,
      });
      return;
    }
    if (status === "completed") {
      setCompleteIssues([]);
      setResolutionReason("");
      setCompleteOpen(true);
      return;
    }
    apply();
  };

  const togglePause = () => {
    run((db) =>
      setOpenPlaySessionPaused(db, { sessionId: session.id, paused: !paused }, createCommandContext()),
    );
  };

  const completeNow = () => {
    const outcome = runCommand((current) =>
      completeSession(
        current,
        { sessionId: session.id, resolutionReason: detail.matches.scheduled > 0 ? resolutionReason : undefined },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setCompleteOpen(false);
      setCompleteIssues([]);
      return;
    }
    setCompleteIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  return (
    <div className="view-enter">
      <div style={{ marginBottom: 14 }}>
        <button type="button" className="btn btn-ghost sm" onClick={onBack}>
          <ArrowLeft size={15} /> All sessions
        </button>
      </div>

      <section className="card card-pad" aria-label="Session details">
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Open Play session</div>
            <h2 className="display card-title">{session.name}</h2>
            <div className="module-chips">
              <span className={`chip ${session.status === "active" ? "lime" : ""}`}>{STATUS_LABEL[session.status]}</span>
              {paused && <span className="chip">Paused</span>}
              <span className="chip">{session.format === "doubles" ? "Doubles" : "Singles"}</span>
            </div>
          </div>
          <div className="row-actions">
            {editable && (
              <button type="button" className="btn btn-ghost sm" onClick={onEdit}>
                <Pencil size={14} /> Edit
              </button>
            )}
            {session.status === "planned" && (
              <button type="button" className="btn btn-primary sm" onClick={() => changeStatus("active")}>
                <Play size={14} /> Start session
              </button>
            )}
            {session.status === "active" && (
              <button type="button" className="btn btn-ghost sm" onClick={togglePause}>
                {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? "Resume" : "Pause"}
              </button>
            )}
            {session.status === "active" && (
              <button type="button" className="btn btn-primary sm" onClick={() => changeStatus("completed")}>
                <Square size={14} /> Complete
              </button>
            )}
            {editable && (
              <button type="button" className="btn btn-danger sm" onClick={() => changeStatus("cancelled")}>
                <Power size={14} /> Cancel session
              </button>
            )}
          </div>
        </div>

        <dl className="kv-list">
          <div><dt>Date</dt><dd>{formatSessionDate(session.date)}</dd></div>
          <div><dt>Time</dt><dd>{formatTimeRange(session.startTime, session.endTime)}</dd></div>
          <div><dt>Venue</dt><dd>{venueName ?? "Not assigned"}</dd></div>
          <div><dt>Courts</dt><dd>{courts.length === 0 ? "None selected" : courts.map((court) => court.name).join(", ")}</dd></div>
          <div><dt>Max games per player</dt><dd>{session.maxGamesPerPlayer ?? "Not set"}</dd></div>
          <div><dt>Notes</dt><dd>{session.notes.trim() || "None"}</dd></div>
          <div><dt>Last updated</dt><dd>{formatTimestamp(session.updatedAt)}</dd></div>
        </dl>

        {paused && (
          <div className="rule-note">
            <b>Session paused.</b> New match starts and assignments are blocked. In-progress matches stay scoreable,
            undoable and completable, and no live snapshot is changed.
          </div>
        )}
        <Issues issues={issues} />
      </section>

      <div className="module-grid">
        <SessionCourtBoard
          db={db}
          detail={detail}
          runCommand={runCommand}
          onOpenMatch={setActiveMatchId}
          onStartMatch={(matchId) => {
            const match = detail.matchList.find((candidate) => candidate.id === matchId) ?? null;
            if (!match) return;
            setStartIssues([]);
            setFirstServer("A");
            setStartTarget(match);
          }}
        />
        <section className="card card-pad" aria-label="Session scoring configuration">
          <div className="eyebrow">Scoring snapshot</div>
          <h3 className="display card-title">Match rules</h3>
          {session.scoringSnapshot ? (
            <dl className="kv-list">
              <div><dt>Mode</dt><dd>Traditional side-out</dd></div>
              <div><dt>Target score</dt><dd>{session.scoringSnapshot.targetScore}</dd></div>
              <div><dt>Best of</dt><dd>{session.scoringSnapshot.bestOf}</dd></div>
              <div><dt>Win by two</dt><dd>{session.scoringSnapshot.winByTwo ? "Yes" : "No"}</dd></div>
            </dl>
          ) : (
            <p className="muted module-note">No scoring configuration is stored for this session.</p>
          )}
          <p className="muted module-note">
            Each match copies this snapshot when it is created; later changes never rewrite existing matches (§12).
          </p>
        </section>

        <AttendancePanel db={db} sessionId={session.id} runCommand={runCommand} />
        <SessionSeriesCard db={db} sessionId={session.id} runCommand={runCommand} />

        <section className="card card-pad" aria-label="Session matches">
          <div className="eyebrow">Matches</div>
          <h3 className="display card-title">Session match records</h3>
          <div className="stat-grid">
            <div className="stat-box"><b>{matches.scheduled}</b><span>Scheduled</span></div>
            <div className="stat-box"><b>{matches.inProgress}</b><span>In progress</span></div>
            <div className="stat-box"><b>{matches.completed}</b><span>Completed</span></div>
            <div className="stat-box"><b>{matches.void}</b><span>Void</span></div>
          </div>
          {matchList.length === 0 ? (
            <p className="muted module-note">No matches are assigned to this session yet.</p>
          ) : (
            <div className="list-stack" style={{ marginTop: 10 }}>
              {matchList.map((match) => (
                <div className="list-row static" key={match.id}>
                  <span className="list-main">
                    <b>{match.sides.A.label} vs {match.sides.B.label}</b>
                    <span className="muted">
                      {courts.find((court) => court.id === match.courtId)?.name ?? "No court"} ·{" "}
                      {match.format === "doubles" ? "Doubles" : "Singles"}
                    </span>
                  </span>
                  <span className="chip">{match.status.replace(/-/g, " ")}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <SessionSummaryCard db={db} sessionId={session.id} />
        <MatchmakingActionsCard db={db} sessionId={session.id} runCommand={runCommand} />
        <MatchmakingReadinessCard db={db} sessionId={session.id} />
      </div>

      {startTarget && (
        <Dialog
          open
          onClose={() => setStartTarget(null)}
          eyebrow="Start match"
          title={`${startTarget.sides.A.label} vs ${startTarget.sides.B.label}`}
        >
          <div className="field">
            <label htmlFor="session-first-server">First serve</label>
            <select
              id="session-first-server"
              value={firstServer}
              onChange={(event) => setFirstServer(event.target.value as SideId)}
            >
              <option value="A">{startTarget.sides.A.label}</option>
              <option value="B">{startTarget.sides.B.label}</option>
            </select>
          </div>
          <Issues issues={startIssues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setStartTarget(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={startNow}>Start match</button>
          </div>
        </Dialog>
      )}

      {completeOpen && (
        <Dialog open onClose={() => setCompleteOpen(false)} eyebrow="Complete session" title="Complete this session?" ariaDescribedBy={completeMessageId}>
          <p id={completeMessageId} className="dialog-text">
            The session becomes read-only. Completed match history and attendance records are preserved.
          </p>
          <dl className="kv-list">
            <div><dt>In-progress matches</dt><dd>{detail.matches.inProgress}</dd></div>
            <div><dt>Scheduled matches</dt><dd>{detail.matches.scheduled}</dd></div>
            <div><dt>Completed matches</dt><dd>{detail.matches.completed}</dd></div>
          </dl>
          {detail.matches.inProgress > 0 ? (
            <div className="rule-note">
              <b>Resolve live matches first.</b> Finish or void every in-progress match before completing the session.
            </div>
          ) : detail.matches.scheduled > 0 ? (
            <>
              <div className="rule-note">
                <b>{detail.matches.scheduled} scheduled match(es) will be voided.</b> Their records and this reason stay in
                audit history.
              </div>
              <div className="field">
                <label htmlFor="resolution-reason">Reason for voiding remaining scheduled matches</label>
                <input id="resolution-reason" type="text" value={resolutionReason} onChange={(event) => setResolutionReason(event.target.value)} />
              </div>
            </>
          ) : null}
          <Issues issues={completeIssues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setCompleteOpen(false)}>Keep session open</button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={completeNow}
              disabled={detail.matches.inProgress > 0 || (detail.matches.scheduled > 0 && !resolutionReason.trim())}
            >
              Complete session
            </button>
          </div>
        </Dialog>
      )}

      {confirmation && (
        <Dialog
          open
          onClose={() => setConfirmation(null)}
          eyebrow="Confirm"
          title={confirmation.title}
          ariaDescribedBy={messageId}
          initialFocusRef={cancelRef}
        >
          <p id={messageId} className="dialog-text">{confirmation.message}</p>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={() => setConfirmation(null)}>
              Keep session
            </button>
            <button
              type="button"
              className={confirmation.tone === "danger" ? "btn btn-danger" : "btn btn-primary"}
              onClick={() => {
                const action = confirmation.action;
                setConfirmation(null);
                action();
              }}
            >
              {confirmation.confirmLabel}
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
