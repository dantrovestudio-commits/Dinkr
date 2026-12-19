import { useState } from "react";
import { Plus, UserPlus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { registerEventParticipant } from "../../domain/commands/events";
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

const ACTIVE_REGISTRATIONS = new Set(["confirmed", "waitlisted", "offered"]);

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
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const event = db.events.find((candidate) => candidate.id === eventId);
  const existingPlayers = new Set(
    db.eventParticipants
      .filter(
        (participant) =>
          participant.eventId === eventId &&
          participant.playerId !== null &&
          ACTIVE_REGISTRATIONS.has(participant.registrationStatus),
      )
      .map((participant) => participant.playerId),
  );
  const normalized = query.trim().toLowerCase();
  const candidates = db.players
    .filter(
      (player) =>
        player.status === "active" &&
        !existingPlayers.has(player.id) &&
        (!normalized || player.fullName.toLowerCase().includes(normalized)),
    )
    .slice()
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const report = (outcome: ReturnType<RunCommand>) => {
    if (outcome.status === "saved" || outcome.status === "unchanged") {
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

  const addPlayer = (playerId: string) => {
    report(runCommand((current) => registerEventParticipant(current, { eventId, playerId }, createCommandContext())));
  };

  const addGuest = () => {
    if (!guestName.trim()) {
      setIssues([{ path: "displayName", message: "Guest display name is required." }]);
      return;
    }
    const outcome = runCommand((current) =>
      registerEventParticipant(
        current,
        {
          eventId,
          guest: { displayName: guestName, phone: guestPhone, email: guestEmail },
        },
        createCommandContext(),
      ),
    );
    report(outcome);
    if (outcome.status === "saved") {
      setGuestName("");
      setGuestPhone("");
      setGuestEmail("");
    }
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Participants" title="Register for event">
      <div className="field">
        <label htmlFor="event-player-search">Search players</label>
        <input id="event-player-search" type="text" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
      </div>
      {candidates.length === 0 ? (
        <p className="dialog-text">
          {db.players.filter((player) => player.status === "active").length === 0
            ? "No active players are stored yet."
            : "Every active player already has an active registration for this event."}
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
              <button type="button" className="btn btn-primary sm" onClick={() => addPlayer(player.id)}>
                <Plus size={14} /> Register
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="field" style={{ marginTop: 18 }}>
        <label htmlFor="event-guest-name">Guest display name</label>
        <input id="event-guest-name" type="text" value={guestName} onChange={(event) => setGuestName(event.target.value)} />
      </div>
      <div className="field-grid">
        <div className="field">
          <label htmlFor="event-guest-phone">Guest phone (optional)</label>
          <input id="event-guest-phone" type="tel" value={guestPhone} onChange={(event) => setGuestPhone(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="event-guest-email">Guest email (optional)</label>
          <input id="event-guest-email" type="email" value={guestEmail} onChange={(event) => setGuestEmail(event.target.value)} />
        </div>
      </div>
      <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn btn-ghost sm" onClick={addGuest}>
          <UserPlus size={14} /> Register guest
        </button>
      </div>
      <p className="muted module-note">
        A guest is an event record only: no player account and no rating are created. Registration is confirmed while a
        place is free, otherwise it joins the waitlist.
      </p>

      {event && <p className="muted module-note">Registering for “{event.name}”.</p>}
      <Issues issues={issues} />
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-ghost" onClick={onClose}>Done</button>
      </div>
    </Dialog>
  );
}
