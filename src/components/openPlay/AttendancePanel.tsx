import { useState } from "react";
import { Plus } from "lucide-react";
import type { RunCommand } from "../../app/executeCommand";
import { deriveAttendanceBoard } from "../../domain/projections/attendance";
import type { ClubDatabase, SessionParticipantStatus } from "../../domain/types";
import { Avatar } from "../ui";
import AddParticipantDialog from "./AddParticipantDialog";
import AttendanceDialog from "./AttendanceDialog";
import { ATTENDANCE_LABEL } from "./attendanceFormat";
import { formatTimestamp } from "./sessionFormat";

const STATUS_ORDER: SessionParticipantStatus[] = [
  "rostered",
  "present",
  "late",
  "sitting-out",
  "departed",
  "removed",
];

export default function AttendancePanel({
  db,
  sessionId,
  runCommand,
}: {
  db: ClubDatabase;
  sessionId: string;
  runCommand: RunCommand;
}) {
  const board = deriveAttendanceBoard(db, sessionId);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | SessionParticipantStatus>("all");

  if (!board) return null;
  const rows = filter === "all" ? board.rows : board.rows.filter((row) => row.participant.status === filter);

  return (
    <section className="card" aria-label="Session roster">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Roster &amp; attendance</div>
          <h3 className="display card-title">
            {board.rows.length} participant{board.rows.length === 1 ? "" : "s"}
          </h3>
        </div>
        <button
          type="button"
          className="btn btn-primary sm"
          onClick={() => setAddOpen(true)}
          disabled={board.readOnly}
        >
          <Plus size={14} /> Add player
        </button>
      </div>

      <div className="module-chips" style={{ padding: "0 22px 12px" }}>
        {STATUS_ORDER.filter((status) => board.counts[status] > 0).map((status) => (
          <span className="chip" key={status}>
            {ATTENDANCE_LABEL[status]} · {board.counts[status]}
          </span>
        ))}
        <span className="chip lime">{board.availableCount} available</span>
        {board.playingCount > 0 && <span className="chip">{board.playingCount} in match</span>}
        {board.paused && <span className="chip">Session paused</span>}
        {board.readOnly && <span className="chip">Read-only</span>}
      </div>

      {board.rows.length > 0 && (
        <div className="field" style={{ padding: "0 22px 14px", marginTop: 0 }}>
          <label htmlFor="attendance-filter">Filter</label>
          <select
            id="attendance-filter"
            value={filter}
            onChange={(event) => setFilter(event.target.value as typeof filter)}
          >
            <option value="all">All participants</option>
            {STATUS_ORDER.map((status) => (
              <option key={status} value={status}>
                {ATTENDANCE_LABEL[status]}
              </option>
            ))}
          </select>
        </div>
      )}

      {board.rows.length === 0 ? (
        <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
          No players on the roster yet. Add a player to begin attendance.
        </p>
      ) : rows.length === 0 ? (
        <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
          No participants match this filter.
        </p>
      ) : (
        <div className="list-stack">
          {rows.map((row) => (
            <div className="list-row settings-row" key={row.participant.id}>
              <Avatar name={row.playerName} size="sm" />
              <span className="list-main">
                <b>
                  {row.playerName}
                  {row.player && row.player.status !== "active" ? " · inactive" : ""}
                </b>
                <span className="muted">
                  {row.divisionName ?? "Unknown division"}
                  {row.participant.arrivedAt ? ` · arrived ${formatTimestamp(row.participant.arrivedAt)}` : ""}
                  {row.participant.departedAt ? ` · departed ${formatTimestamp(row.participant.departedAt)}` : ""}
                </span>
              </span>
              <span className="chip">{ATTENDANCE_LABEL[row.participant.status]}</span>
              <span className={`chip ${row.availability === "available" ? "lime" : ""}`}>
                {row.availability === "available" ? "Available" : "Unavailable"}
              </span>
              {row.activeMatch && <span className="chip">In match</span>}
              <button
                type="button"
                className="btn btn-ghost sm"
                disabled={row.allowedTransitions.length === 0}
                onClick={() => setTargetId(row.participant.id)}
              >
                Update
              </button>
            </div>
          ))}
        </div>
      )}

      {targetId && (
        <AttendanceDialog db={db} participantId={targetId} runCommand={runCommand} onClose={() => setTargetId(null)} />
      )}
      {addOpen && (
        <AddParticipantDialog db={db} sessionId={sessionId} runCommand={runCommand} onClose={() => setAddOpen(false)} />
      )}
    </section>
  );
}
