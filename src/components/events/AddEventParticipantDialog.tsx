import { useState } from "react";
import { Plus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { addEventParticipant } from "../../domain/commands/events";
import type { ClubDatabase } from "../../domain/types";
import Dialog from "../Dialog";
import { Avatar } from "../ui";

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

export default function AddEventParticipantDialog({
  db,
  eventId,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  eventId: string;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const event = db.events.find((candidate) => candidate.id === eventId);
  const existing = new Set(
    db.eventParticipants.filter((participant) => participant.eventId === eventId).map((p) => p.playerId),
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
      addEventParticipant(current, { eventId, playerId }, createCommandContext()),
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
    <Dialog open onClose={onClose} eyebrow="Participants" title="Add player to event">
      <div className="field">
        <label htmlFor="event-player-search">Search players</label>
        <input id="event-player-search" type="text" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
      </div>
      {candidates.length === 0 ? (
        <p className="dialog-text">
          {db.players.filter((player) => player.status === "active").length === 0
            ? "No active players are stored yet."
            : "Every active player is already on this event."}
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
      {event && <p className="muted module-note">Adding to “{event.name}”. Capacity is informational only (§18.4).</p>}
      <Issues issues={issues} />
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-ghost" onClick={onClose}>Done</button>
      </div>
    </Dialog>
  );
}
