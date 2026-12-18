import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { updateScheduledMatch } from "../../domain/commands/matches";
import { createSessionMatch } from "../../domain/commands/openPlay";
import { deriveAttendanceBoard } from "../../domain/projections/attendance";
import type { ClubDatabase, Match, OpenPlaySession } from "../../domain/types";
import Dialog from "../Dialog";
import { Issues } from "./openPlayUi";

/**
 * Manual assignment for one scheduled session match. Scoring always comes from
 * the session snapshot; this dialog only chooses sides, players and court.
 */
export default function AssignmentDialog({
  db,
  session,
  match,
  initialCourtId,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  session: OpenPlaySession;
  match: Match | null;
  initialCourtId: string | null;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const format = session.format;
  const needed = format === "doubles" ? 2 : 1;
  const currentIds = match
    ? [...match.sides.A.players, ...match.sides.B.players].map((player) => player.playerId)
    : [];
  const board = deriveAttendanceBoard(db, session.id);
  const availableIds = new Set(
    (board?.rows ?? [])
      .filter((row) => row.player && row.availability === "available")
      .map((row) => row.participant.playerId),
  );
  // Current players may stay even if they are no longer available; they are
  // marked so, and nobody unavailable can be newly added.
  const options = db.players
    .filter((player) => availableIds.has(player.id) || currentIds.includes(player.id))
    .slice()
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const initialA = match?.sides.A.players.map((player) => player.playerId) ?? [];
  const initialB = match?.sides.B.players.map((player) => player.playerId) ?? [];
  const [courtId, setCourtId] = useState(match?.courtId ?? initialCourtId ?? "");
  const [a1, setA1] = useState(initialA[0] ?? "");
  const [a2, setA2] = useState(initialA[1] ?? "");
  const [b1, setB1] = useState(initialB[0] ?? "");
  const [b2, setB2] = useState(initialB[1] ?? "");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const selected = [a1, b1, ...(format === "doubles" ? [a2, b2] : [])];

  const playerSelect = (
    label: string,
    value: string,
    onChange: (value: string) => void,
  ) => (
    <div className="field" style={{ marginTop: 10 }}>
      <label>{label}</label>
      <select value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>
        <option value="">Choose player</option>
        {options
          .filter((player) => player.id === value || !selected.includes(player.id))
          .map((player) => (
            <option key={player.id} value={player.id}>
              {player.fullName}
              {availableIds.has(player.id) ? "" : " (unavailable)"}
            </option>
          ))}
      </select>
    </div>
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const sideA = format === "doubles" ? [a1, a2] : [a1];
    const sideB = format === "doubles" ? [b1, b2] : [b1];
    if ([...sideA, ...sideB].some((id) => !id)) {
      setIssues([{ path: "players", message: "Choose every player for both sides." }]);
      return;
    }
    if (match) {
      const outcome = runCommand((current) =>
        updateScheduledMatch(
          current,
          { matchId: match.id, sideA, sideB, courtId: courtId || null, scheduledOrder: match.scheduledOrder },
          createCommandContext(),
        ),
      );
      if (outcome.status === "saved" || outcome.status === "unchanged") onClose();
      else setIssues(outcome.status === "invalid" ? outcome.issues : [{ path: "", message: outcome.error }]);
      return;
    }
    const outcome = runCommand((current) =>
      createSessionMatch(
        current,
        { sessionId: session.id, courtId: courtId || null, format, sideA, sideB },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") onClose();
    else setIssues(outcome.status === "invalid" ? outcome.issues : [{ path: "", message: outcome.error }]);
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Court assignment" title={match ? "Edit scheduled match" : "Assign a match"}>
      <form onSubmit={submit} noValidate>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="assignment-court">Court</label>
            <select id="assignment-court" value={courtId} onChange={(event) => setCourtId(event.target.value)}>
              <option value="">Unassigned queue</option>
              {session.courtIds.map((id) => (
                <option key={id} value={id}>
                  {db.courts.find((court) => court.id === id)?.name ?? id}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Format</label>
            <div className="rule-note" style={{ marginTop: 0 }}>
              {format === "doubles" ? "Doubles" : "Singles"} · follows the session format
            </div>
          </div>
        </div>

        <div className="field-grid">
          <div>
            <div className="eyebrow" style={{ marginTop: 14 }}>Side A</div>
            {playerSelect("Side A player 1", a1, setA1)}
            {needed === 2 && playerSelect("Side A player 2", a2, setA2)}
          </div>
          <div>
            <div className="eyebrow" style={{ marginTop: 14 }}>Side B</div>
            {playerSelect("Side B player 1", b1, setB1)}
            {needed === 2 && playerSelect("Side B player 2", b2, setB2)}
          </div>
        </div>

        <p className="muted module-note">
          Only present or late players are offered for a new assignment. The same player may appear in several
          future scheduled matches, but not twice in this one.
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{match ? "Save match" : "Add to queue"}</button>
        </div>
      </form>
    </Dialog>
  );
}
