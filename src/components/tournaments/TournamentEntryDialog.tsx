import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { addTournamentEntry, updateTournamentEntry } from "../../domain/commands/tournaments";
import type { ClubDatabase, Tournament, TournamentEntry } from "../../domain/types";
import Dialog from "../Dialog";

function Issues({ issues }: { issues: CommandIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="dialog-error" role="alert">
      {issues.map((issue, index) => (
        <p key={`${issue.path}-${index}`}>{issue.path ? `${issue.path}: ` : ""}{issue.message}</p>
      ))}
    </div>
  );
}

/** Draft entry/team with an optional manual seed. No automatic seeding. */
export default function TournamentEntryDialog({
  db,
  tournament,
  entry,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  tournament: Tournament;
  entry: TournamentEntry | null;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const needed = tournament.entryMode === "singles" ? 1 : 2;
  const players = db.players
    .filter((player) => player.status === "active")
    .slice()
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
  const [p1, setP1] = useState(entry?.playerIds[0] ?? "");
  const [p2, setP2] = useState(entry?.playerIds[1] ?? "");
  const [name, setName] = useState(entry?.name ?? "");
  const [seed, setSeed] = useState(entry?.seed?.toString() ?? "");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const selected = needed === 2 ? [p1, p2] : [p1];
  const selectedNames = selected
    .map((id) => players.find((player) => player.id === id)?.fullName ?? id)
    .filter(Boolean);

  const playerSelect = (label: string, value: string, onChange: (value: string) => void) => (
    <div className="field" style={{ marginTop: 10 }}>
      <label>{label}</label>
      <select value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>
        <option value="">Choose player</option>
        {players
          .filter((player) => player.id === value || !selected.includes(player.id))
          .map((player) => (
            <option key={player.id} value={player.id}>{player.fullName}</option>
          ))}
      </select>
    </div>
  );

  const submit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    if (selected.some((id) => !id)) {
      setIssues([{ path: "playerIds", message: `Choose ${needed} player(s) for this entry.` }]);
      return;
    }
    const entryName = name.trim() || selectedNames.join(" & ");
    const seedValue = seed.trim() ? Number(seed) : null;
    const outcome = entry
      ? runCommand((current) =>
          updateTournamentEntry(
            current,
            { entryId: entry.id, playerIds: selected, name: entryName, seed: seedValue },
            createCommandContext(),
          ),
        )
      : runCommand((current) =>
          addTournamentEntry(
            current,
            { tournamentId: tournament.id, playerIds: selected, name: entryName, seed: seedValue },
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
    <Dialog open onClose={onClose} eyebrow="Tournament roster" title={entry ? "Edit entry" : "Add entry"}>
      <form onSubmit={submit} noValidate>
        <div className="field-grid">
          {playerSelect("Player 1", p1, setP1)}
          {needed === 2 && playerSelect("Player 2", p2, setP2)}
        </div>
        <div className="field">
          <label htmlFor="entry-name">{needed === 2 ? "Team name" : "Entry name"}</label>
          <input
            id="entry-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={selectedNames.join(" & ") || "Names default to the players"}
          />
        </div>
        <div className="field">
          <label htmlFor="entry-seed">Manual seed (optional)</label>
          <input id="entry-seed" type="number" min={1} step={1} value={seed} onChange={(event) => setSeed(event.target.value)} />
          <p className="muted module-note">
            Seeds are host-assigned only. No rating-based or automatic seeding is applied (§18.5).
          </p>
        </div>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{entry ? "Save entry" : "Add entry"}</button>
        </div>
      </form>
    </Dialog>
  );
}
