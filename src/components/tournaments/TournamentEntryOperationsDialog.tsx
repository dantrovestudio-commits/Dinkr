import { useId, useState } from "react";
import { Clock, UserCog } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import {
  allowedTournamentEntryTransitions,
  replaceTournamentEntry,
  resolveTournamentEntryExit,
  setTournamentEntryStatus,
} from "../../domain/commands/tournaments";
import type { ClubDatabase, ID, Tournament, TournamentEntry, TournamentEntryStatus } from "../../domain/types";
import Dialog from "../Dialog";

const STATUS_LABEL: Record<TournamentEntryStatus, string> = {
  active: "Active",
  "checked-in": "Checked in",
  late: "Late",
  "no-show": "No-show",
  withdrawn: "Withdrawn",
  disqualified: "Disqualified",
};

const ADVERSE: TournamentEntryStatus[] = ["no-show", "withdrawn", "disqualified"];

/** Default late-arrival grace after the scheduled match/check-in time (O-1). */
export const LATE_GRACE_MINUTES = 10;

function Issues({ issues }: { issues: CommandIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="dialog-error" role="alert">
      {issues.map((issue, index) => (
        <p key={`${issue.path}-${index}`}>{issue.message}</p>
      ))}
    </div>
  );
}

/**
 * Host operations for one entry (O-1–O-3): check-in, late arrival with the
 * grace window shown, adverse exits that resolve unplayed matches
 * administratively, and prospective replacement with preserved history.
 */
export default function TournamentEntryOperationsDialog({
  db,
  tournament,
  entry,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  tournament: Tournament;
  entry: TournamentEntry;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [now] = useState(() => new Date().toISOString());
  const [reason, setReason] = useState("");
  const [actor, setActor] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceName, setReplaceName] = useState(entry.name);
  const [replacePlayerIds, setReplacePlayerIds] = useState<ID[]>([...entry.playerIds]);
  const [approveAfterPlay, setApproveAfterPlay] = useState(false);
  const messageId = useId();

  const playerIds = new Set(entry.playerIds);
  const entryMatches = db.matches.filter(
    (match) =>
      match.tournamentId === tournament.id &&
      [...match.sides.A.players, ...match.sides.B.players].some((player) => playerIds.has(player.playerId)),
  );
  const playBegun = entryMatches.some((match) => match.status === "completed" || match.status === "in-progress");
  const earliestStart = entryMatches
    .map((match) => match.scheduledStartAt)
    .filter((value): value is string => value !== null)
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b)[0];
  const referenceStart = earliestStart ?? Date.parse(`${tournament.date}T${tournament.startTime}`);
  const graceEnds = Number.isFinite(referenceStart)
    ? referenceStart + LATE_GRACE_MINUTES * 60_000
    : Number.NaN;
  const withinGrace = Number.isFinite(graceEnds) && Date.parse(now) <= graceEnds;
  const scheduledInvolving = entryMatches.filter((match) => match.status === "scheduled").length;

  const candidates = db.players
    .filter((player) => player.status === "active")
    .filter(
      (player) =>
        entry.playerIds.includes(player.id) ||
        !db.tournamentEntries.some(
          (candidate) =>
            candidate.tournamentId === tournament.id &&
            candidate.id !== entry.id &&
            ["active", "checked-in", "late"].includes(candidate.status) &&
            candidate.playerIds.includes(player.id),
        ),
    );
  const expectedPlayers = entry.playerIds.length;

  const report = (outcome: ReturnType<RunCommand>) => {
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setIssues([]);
      onClose();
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

  const changeStatus = (status: TournamentEntryStatus) => {
    if (status === "late" && !withinGrace && !reason.trim()) {
      setIssues([
        {
          path: "reason",
          message: `The ${LATE_GRACE_MINUTES}-minute late-arrival grace has elapsed. Record a reason to extend or waive it.`,
        },
      ]);
      return;
    }
    const outcome = ADVERSE.includes(status)
      ? runCommand((current) =>
          resolveTournamentEntryExit(
            current,
            { entryId: entry.id, status: status as "withdrawn" | "no-show" | "disqualified", reason, actor: actor || null },
            createCommandContext(),
          ),
        )
      : runCommand((current) =>
          setTournamentEntryStatus(
            current,
            { entryId: entry.id, status, reason: reason || undefined, actor: actor || null },
            createCommandContext(),
          ),
        );
    report(outcome);
  };

  const replace = () => {
    const outcome = runCommand((current) =>
      replaceTournamentEntry(
        current,
        {
          entryId: entry.id,
          playerIds: replacePlayerIds,
          name: replaceName,
          reason,
          actor: actor || null,
          approveAfterPlay: approveAfterPlay || undefined,
        },
        createCommandContext(),
      ),
    );
    report(outcome);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="Entry operations"
      title={entry.name}
      ariaDescribedBy={messageId}
    >
      <p id={messageId} className="dialog-text">
        Operations never rewrite a completed result. Adverse exits resolve this entry&apos;s unplayed scheduled
        matches as administrative forfeits and flag dependent bracket matches for review.
      </p>
      <dl className="kv-list">
        <div><dt>Status</dt><dd>{STATUS_LABEL[entry.status]}</dd></div>
        <div><dt>Checked in</dt><dd>{entry.checkedInAt ? new Date(entry.checkedInAt).toLocaleString() : "Not checked in"}</dd></div>
        <div><dt>Scheduled matches involving this entry</dt><dd>{scheduledInvolving}</dd></div>
      </dl>

      <div className="rule-note" style={{ marginTop: 12 }}>
        <b><Clock size={12} /> Late-arrival grace (O-1).</b> Default {LATE_GRACE_MINUTES} minutes after the scheduled
        match or check-in time. {withinGrace ? "The grace window is still open." : "The grace window has elapsed; a host reason is required for a late marking."}{" "}
        Only the host records a late mark or no-show; nothing is automatic.
      </div>

      <div className="field">
        <label htmlFor="entry-op-reason">Reason (required for adverse operations)</label>
        <input id="entry-op-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="entry-op-actor">Administrator (optional)</label>
        <input id="entry-op-actor" value={actor} onChange={(event) => setActor(event.target.value)} />
      </div>

      <div className="eyebrow" style={{ marginTop: 12 }}>Status operations</div>
      <div className="row-actions" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
        {allowedTournamentEntryTransitions(entry.status).map((status) => (
          <button
            key={status}
            type="button"
            className={`btn btn-ghost sm ${ADVERSE.includes(status) ? "btn-danger" : ""}`}
            onClick={() => changeStatus(status)}
          >
            {status === "active" ? "Return to active" : STATUS_LABEL[status]}
          </button>
        ))}
        {allowedTournamentEntryTransitions(entry.status).length === 0 && (
          <span className="muted">No status operation is available from {STATUS_LABEL[entry.status]}.</span>
        )}
      </div>

      <div className="eyebrow" style={{ marginTop: 16 }}>Replacement (O-3)</div>
      {!replaceOpen ? (
        <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn btn-ghost sm" onClick={() => setReplaceOpen(true)}>
            <UserCog size={14} /> Replace entry identity
          </button>
        </div>
      ) : (
        <>
          <div className="field">
            <label htmlFor="replace-name">Entry name</label>
            <input id="replace-name" value={replaceName} onChange={(event) => setReplaceName(event.target.value)} />
          </div>
          <div className="field">
            <label>Players</label>
            <div className="radio-list">
              {candidates.map((player) => (
                <label key={player.id}>
                  <input
                    type="checkbox"
                    checked={replacePlayerIds.includes(player.id)}
                    disabled={!replacePlayerIds.includes(player.id) && replacePlayerIds.length >= expectedPlayers}
                    onChange={(event) =>
                      setReplacePlayerIds((current) =>
                        event.target.checked
                          ? [...current, player.id]
                          : current.filter((id) => id !== player.id),
                      )
                    }
                  />
                  {player.fullName}
                  <span className="muted" style={{ fontWeight: 600 }}> · rating {player.rating.toFixed(2)}</span>
                </label>
              ))}
            </div>
          </div>
          {playBegun && (
            <label className="list-row static" style={{ paddingLeft: 0, paddingRight: 0 }}>
              <input
                type="checkbox"
                checked={approveAfterPlay}
                onChange={(event) => setApproveAfterPlay(event.target.checked)}
              />
              <span className="list-main">
                <b>Host approval after play began</b>
                <span className="muted">
                  Applies only to unstarted matches; the original identity and history are preserved.
                </span>
              </span>
            </label>
          )}
          <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="btn btn-ghost" onClick={() => setReplaceOpen(false)}>Cancel replacement</button>
            <button type="button" className="btn btn-primary" onClick={replace}>
              Replace prospectively
            </button>
          </div>
        </>
      )}

      <div className="eyebrow" style={{ marginTop: 16 }}>Operation history</div>
      {entry.replacementAudit.length === 0 ? (
        <p className="muted module-note">No operations recorded for this entry.</p>
      ) : (
        <div className="list-stack">
          {[...entry.replacementAudit].reverse().map((auditEntry, index) => (
            <div className="list-row static" key={`${auditEntry.timestamp}-${index}`}>
              <span className="list-main">
                <b>{auditEntry.operation}</b>
                <span className="muted">
                  {auditEntry.summary} · {new Date(auditEntry.timestamp).toLocaleString()}
                  {auditEntry.actor ? ` · ${auditEntry.actor}` : ""}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}

      <Issues issues={issues} />
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
