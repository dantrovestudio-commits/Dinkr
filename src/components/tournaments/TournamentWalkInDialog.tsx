import { useState } from "react";
import { UserPlus } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { addTournamentWalkIn, entryPlayerCount } from "../../domain/commands/tournaments";
import type { ClubDatabase, ID, Tournament } from "../../domain/types";
import Dialog from "../Dialog";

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

interface VacantSlot {
  key: string;
  referenceId: ID;
  side: "A" | "B";
  label: string;
}

/**
 * Adds a walk-in (O-4). In a draft it is a normal seeded roster addition; after
 * play it can only fill an explicit vacant slot, chosen here, with a reason.
 */
export default function TournamentWalkInDialog({
  db,
  tournament,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  tournament: Tournament;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const expected = entryPlayerCount(tournament.entryMode);
  const [selected, setSelected] = useState<ID[]>([]);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [actor, setActor] = useState("");
  const [slotKey, setSlotKey] = useState("");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const entryById = new Map(db.tournamentEntries.map((entry) => [entry.id, entry]));
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const vacantSlots: VacantSlot[] = [];
  for (const reference of db.tournamentMatchReferences) {
    if (reference.tournamentId !== tournament.id) continue;
    const sides: Array<"A" | "B"> = [];
    if (reference.slotA.type === "empty") sides.push("A");
    if (reference.slotB.type === "empty") sides.push("B");
    for (const side of sides) {
      if (reference.matchId === null) {
        const byeEntryId = reference.byeEntryId ?? null;
        if (byeEntryId === null) continue;
        const opponent = entryById.get(byeEntryId)?.name ?? byeEntryId;
        vacantSlots.push({
          key: `${reference.id}:${side}`,
          referenceId: reference.id,
          side,
          label: `${reference.bracketLabel ?? `${reference.stage} round ${reference.round}`} · vs ${opponent} (bye slot)`,
        });
      } else {
        const match = matchById.get(reference.matchId);
        if (!match || match.status !== "scheduled") continue;
        vacantSlots.push({
          key: `${reference.id}:${side}`,
          referenceId: reference.id,
          side,
          label: `${reference.bracketLabel ?? `${reference.stage} round ${reference.round}`} · vacant side ${side}`,
        });
      }
    }
  }

  const candidates = db.players.filter(
    (player) =>
      player.status === "active" &&
      !db.tournamentEntries.some(
        (entry) =>
          entry.tournamentId === tournament.id &&
          ["active", "checked-in", "late"].includes(entry.status) &&
          entry.playerIds.includes(player.id),
      ),
  );
  const defaultName = selected
    .map((playerId) => db.players.find((player) => player.id === playerId)?.fullName ?? playerId)
    .join(" & ");
  const draft = tournament.status === "draft";

  const submit = () => {
    const slot = vacantSlots.find((candidate) => candidate.key === slotKey) ?? null;
    const outcome = runCommand((current) =>
      addTournamentWalkIn(
        current,
        {
          tournamentId: tournament.id,
          playerIds: selected,
          name: name.trim() || defaultName,
          reason,
          actor: actor || null,
          targetMatchId: slot?.referenceId ?? null,
          targetSide: slot?.side ?? null,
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
    <Dialog open onClose={onClose} eyebrow="Walk-in" title={`Add a walk-in to ${tournament.name}`}>
      <p className="dialog-text">
        {draft
          ? "The tournament is a draft, so the walk-in joins the roster under the normal seeding rules."
          : "Play has begun. A walk-in can only fill an explicit vacant slot without rewriting completed or progression-dependent results."}
      </p>

      <div className="field">
        <label>Players ({selected.length}/{expected})</label>
        <div className="radio-list">
          {candidates.length === 0 ? (
            <span className="muted">Every active player already has an entry.</span>
          ) : (
            candidates.map((player) => (
              <label key={player.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(player.id)}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked
                        ? [...current, player.id].slice(0, expected)
                        : current.filter((id) => id !== player.id),
                    )
                  }
                />
                {player.fullName}
                <span className="muted" style={{ fontWeight: 600 }}> · rating {player.rating.toFixed(2)}</span>
              </label>
            ))
          )}
        </div>
      </div>

      <div className="field">
        <label htmlFor="walkin-name">Entry name (optional)</label>
        <input
          id="walkin-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={defaultName || "Defaults to the players' names"}
        />
      </div>

      {!draft && (
        <div className="field">
          <label htmlFor="walkin-slot">Vacant slot</label>
          {vacantSlots.length === 0 ? (
            <p className="muted module-note">
              No vacant slot exists. A walk-in is blocked; use the replacement workflow for an occupied slot.
            </p>
          ) : (
            <select id="walkin-slot" value={slotKey} onChange={(event) => setSlotKey(event.target.value)}>
              <option value="">Choose a vacant slot…</option>
              {vacantSlots.map((slot) => (
                <option key={slot.key} value={slot.key}>{slot.label}</option>
              ))}
            </select>
          )}
        </div>
      )}

      <div className="field">
        <label htmlFor="walkin-reason">{draft ? "Note (optional)" : "Reason"}</label>
        <input id="walkin-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="walkin-actor">Administrator (optional)</label>
        <input id="walkin-actor" value={actor} onChange={(event) => setActor(event.target.value)} />
      </div>

      <Issues issues={issues} />
      <div className="dialog-actions">
        <span className="dialog-spacer" />
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={submit}
          disabled={selected.length !== expected || (!draft && slotKey === "")}
        >
          <UserPlus size={14} /> Add walk-in
        </button>
      </div>
    </Dialog>
  );
}
