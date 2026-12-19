import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import { registerPlayer, updatePlayer } from "../../domain/commands/players";
import type { ClubDatabase, Player } from "../../domain/types";
import Dialog from "../Dialog";
import { CommandIssues } from "./playerUi";
import { issuesFor } from "./playerOutcome";

/**
 * Register (no `player`) or edit (with `player`) a club member.
 *
 * Only host-editable fields are exposed. The stable ID, rating ledger, status
 * and timestamps are system-managed and never appear as form fields.
 */
export default function PlayerFormDialog({
  db,
  player,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  player: Player | null;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const divisions = [...db.settings.divisions].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  // Existing players may keep an inactive division; new assignments need an active one.
  const selectable = divisions.filter((division) => division.active || division.id === player?.divisionId);

  const [fullName, setFullName] = useState(player?.fullName ?? "");
  const [divisionId, setDivisionId] = useState(player?.divisionId ?? selectable[0]?.id ?? "");
  const [rating, setRating] = useState(String(db.settings.defaultStartingRating));
  const [phone, setPhone] = useState(player?.phone ?? "");
  const [email, setEmail] = useState(player?.email ?? "");
  const [avatarUrl, setAvatarUrl] = useState(player?.avatarUrl ?? "");
  const [notes, setNotes] = useState(player?.notes ?? "");
  const [issues, setIssues] = useState<ReturnType<typeof issuesFor>>([]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const outcome = runCommand((current) => {
      const ctx = createCommandContext();
      return player
        ? updatePlayer(
            current,
            { playerId: player.id, fullName, divisionId, phone, email, notes, avatarUrl },
            ctx,
          )
        : registerPlayer(
            current,
            { fullName, divisionId, initialRating: Number(rating), phone, email, notes, avatarUrl },
            ctx,
          );
    });
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      onClose();
      return;
    }
    setIssues(issuesFor(outcome));
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow={player ? "Player management" : "New club member"}
      title={player ? "Edit player" : "Register player"}
    >
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="player-name">Full name</label>
          <input
            id="player-name"
            type="text"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            autoComplete="name"
            autoFocus
          />
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="player-division">Club division</label>
            <select
              id="player-division"
              value={divisionId}
              onChange={(event) => setDivisionId(event.target.value)}
            >
              {selectable.map((division) => (
                <option key={division.id} value={division.id}>
                  {division.name}
                  {division.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </div>
          {!player && (
            <div className="field">
              <label htmlFor="player-rating">Initial rating</label>
              <input
                id="player-rating"
                type="number"
                step="0.01"
                min={db.settings.minimumRating}
                max={db.settings.ratingParameters.maximumRating ?? undefined}
                value={rating}
                onChange={(event) => setRating(event.target.value)}
              />
            </div>
          )}
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="player-phone">Phone (optional)</label>
            <input id="player-phone" type="text" value={phone} onChange={(event) => setPhone(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="player-email">Email (optional)</label>
            <input id="player-email" type="text" value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
        </div>

        <div className="field">
          <label htmlFor="player-avatar">Avatar image URL (optional)</label>
          <input
            id="player-avatar"
            type="url"
            value={avatarUrl}
            onChange={(event) => setAvatarUrl(event.target.value)}
            placeholder="https://…"
          />
        </div>

        <div className="field">
          <label htmlFor="player-notes">Host notes</label>
          <input id="player-notes" type="text" value={notes} onChange={(event) => setNotes(event.target.value)} />
        </div>

        <p className="muted module-note">
          {player
            ? "The player ID, rating and status are managed separately. Rating changes are recorded as assessments from the profile."
            : `The initial rating defaults to ${db.settings.defaultStartingRating.toFixed(2)} and cannot be below ${db.settings.minimumRating.toFixed(2)}. It is recorded as a baseline assessment, never as a match result.`}
        </p>

        <CommandIssues issues={issues} />

        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            {player ? "Save player" : "Register player"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
