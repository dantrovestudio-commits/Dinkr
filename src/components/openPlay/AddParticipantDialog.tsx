import { useState } from "react";
import { Plus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { addSessionParticipant } from "../../domain/commands/attendance";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import { Avatar } from "../ui";
import { Issues } from "./openPlayUi";

export default function AddParticipantDialog({
  db,
  sessionId,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  sessionId: string;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const session = db.openPlaySessions.find((candidate) => candidate.id === sessionId);
  const existing = new Set(
    db.sessionParticipants
      .filter((participant) => participant.sessionId === sessionId)
      .map((participant) => participant.playerId),
  );
  const normalized = query.trim().toLowerCase();
  const candidates = db.players
    .filter(
      (player) =>
        player.status === "active" &&
        !existing.has(player.id) &&
        (!normalized || player.fullName.toLowerCase().includes(normalized)),
    )
    .slice()
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const add = (playerId: string) => {
    const outcome = runCommand((current) =>
      addSessionParticipant(current, { sessionId, playerId }, createCommandContext()),
    );
    setIssues(
      outcome.status === "invalid"
        ? outcome.issues
        : outcome.status === "save-failed"
          ? [{ path: "", message: outcome.error }]
          : [],
    );
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Roster" title="Add player to roster">
      <div className="field">
        <label htmlFor="add-player-search">Search players</label>
        <input id="add-player-search" type="text" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
      </div>

      {candidates.length === 0 ? (
        <p className="dialog-text">
          {db.players.filter((player) => player.status === "active").length === 0
            ? "No active players are stored yet."
            : "Every active player is already on this roster."}
        </p>
      ) : (
        <div className="list-stack" style={{ marginTop: 8 }}>
          {candidates.map((player) => (
            <div className="list-row static" key={player.id}>
              <Avatar name={player.fullName} size="sm" />
              <span className="list-main">
                <b>{player.fullName}</b>
                <span className="muted">Rating {player.rating.toFixed(2)}</span>
              </span>
              <button type="button" className="btn btn-primary sm" onClick={() => add(player.id)}>
                <Plus size={14} /> Add
              </button>
            </div>
          ))}
        </div>
      )}

      {session && <p className="muted module-note">Adding to “{session.name}”. Attendance starts as rostered.</p>}
      <Issues issues={issues} />
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-ghost" onClick={onClose}>Done</button>
      </div>
    </Dialog>
  );
}
