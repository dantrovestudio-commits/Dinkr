import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { scheduleTournamentMatch } from "../../domain/commands/tournaments";
import type { ClubDatabase, Match, Tournament } from "../../domain/types";
import Dialog from "../Dialog";

function Issues({ issues }: { issues: CommandIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="dialog-error" role="alert">
      {issues.map((issue, index) => <p key={`${issue.path}-${index}`}>{issue.message}</p>)}
    </div>
  );
}

/** ISO timestamp -> local datetime-local input value. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Manual court and queue assignment. No rest optimization or auto-scheduling. */
export default function ScheduleMatchDialog({
  db,
  match,
  tournament,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  match: Match;
  tournament: Tournament;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [courtId, setCourtId] = useState(match.courtId ?? "");
  const [order, setOrder] = useState(match.scheduledOrder?.toString() ?? "");
  const [startAt, setStartAt] = useState(toLocalInput(match.scheduledStartAt));
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideActor, setOverrideActor] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const courts = tournament.courtIds
    .map((id) => db.courts.find((court) => court.id === id))
    .filter((court): court is NonNullable<typeof court> => court !== undefined)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

  const submit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    const outcome = runCommand((current) =>
      scheduleTournamentMatch(
        current,
        {
          matchId: match.id,
          courtId: courtId || null,
          scheduledOrder: order.trim() ? Number(order) : null,
          scheduledStartAt: startAt ? new Date(startAt).toISOString() : null,
          restOverrideReason: overrideReason.trim() || undefined,
          restOverrideActor: overrideActor.trim() || undefined,
        },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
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

  return (
    <Dialog open onClose={onClose} eyebrow="Tournament scheduling" title="Schedule match">
      <form onSubmit={submit} noValidate>
        <p className="dialog-text">
          <b>{match.sides.A.label}</b> vs <b>{match.sides.B.label}</b>
        </p>
        <div className="field">
          <label htmlFor="schedule-court">Court</label>
          <select id="schedule-court" value={courtId} onChange={(event) => setCourtId(event.target.value)}>
            <option value="">No court</option>
            {courts.map((court) => <option key={court.id} value={court.id}>{court.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="schedule-order">Queue position (optional)</label>
          <input id="schedule-order" type="number" min={0} step={1} value={order} onChange={(event) => setOrder(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="schedule-start">Scheduled start (optional)</label>
          <input id="schedule-start" type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="schedule-override">Rest override reason (emergency only)</label>
          <input id="schedule-override" value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="schedule-actor">Override administrator (optional)</label>
          <input id="schedule-actor" value={overrideActor} onChange={(event) => setOverrideActor(event.target.value)} />
        </div>
        <p className="muted module-note">
          Manual scheduling only (§10.12). Matches sharing a queue position are simultaneous, so a player or court
          cannot appear twice in the same position. When a start time is set, both default rest rules are checked
          (15 minutes and one intervening completed match); overriding requires a recorded reason and is audited.
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save schedule</button>
        </div>
      </form>
    </Dialog>
  );
}
