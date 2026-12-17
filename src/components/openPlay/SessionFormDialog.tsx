import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { ExecuteOutcome, RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { createOpenPlaySession, updateOpenPlaySession } from "../../domain/commands/openPlay";
import type { ClubDatabase, MatchFormat, OpenPlaySession } from "../../domain/types";
import Dialog from "../Dialog";
import { Issues } from "./openPlayUi";

function issuesFor(outcome: ExecuteOutcome<unknown>): CommandIssue[] {
  if (outcome.status === "invalid") return outcome.issues;
  if (outcome.status === "save-failed") return [{ path: "", message: outcome.error }];
  return [];
}

/**
 * Create or edit a one-time Open Play session. Scoring configuration is always
 * explicit: PRD §18.3 leaves the defaults undecided, so nothing is pre-filled.
 * On creation an optional initial roster is recorded as `rostered` only.
 */
export default function SessionFormDialog({
  db,
  session,
  runCommand,
  onClose,
  onCreated,
}: {
  db: ClubDatabase;
  session: OpenPlaySession | null;
  runCommand: RunCommand;
  onClose: () => void;
  onCreated: (sessionId: string) => void;
}) {
  const [name, setName] = useState(session?.name ?? "");
  const [date, setDate] = useState(session?.date ?? "");
  const [startTime, setStartTime] = useState(session?.startTime ?? "");
  const [endTime, setEndTime] = useState(session?.endTime ?? "");
  const [venueId, setVenueId] = useState(session?.venueId ?? "");
  const [courtIds, setCourtIds] = useState<string[]>(session?.courtIds ?? []);
  const [format, setFormat] = useState<MatchFormat>(session?.format ?? "doubles");
  const [maxGames, setMaxGames] = useState(session?.maxGamesPerPlayer?.toString() ?? "");
  const [target, setTarget] = useState(session?.scoringSnapshot?.targetScore.toString() ?? "");
  const [bestOf, setBestOf] = useState(session?.scoringSnapshot?.bestOf.toString() ?? "");
  const [winByTwo, setWinByTwo] = useState<"" | "yes" | "no">(
    session?.scoringSnapshot ? (session.scoringSnapshot.winByTwo ? "yes" : "no") : "",
  );
  const [notes, setNotes] = useState(session?.notes ?? "");
  const [roster, setRoster] = useState<string[]>([]);
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const venues = [...db.venues].sort((a, b) => a.name.localeCompare(b.name));
  const venueCourts = (venueId ? db.courts.filter((court) => court.venueId === venueId) : [])
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const activePlayers = db.players
    .filter((player) => player.status === "active")
    .slice()
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const changeVenue = (value: string) => {
    setVenueId(value);
    setCourtIds((current) =>
      current.filter((courtId) => db.courts.find((court) => court.id === courtId)?.venueId === value),
    );
  };

  const toggle = (list: string[], setList: (next: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const local: CommandIssue[] = [];
    if (!target.trim()) local.push({ path: "scoring.targetScore", message: "Enter the target score." });
    if (!bestOf.trim()) local.push({ path: "scoring.bestOf", message: "Enter the best-of setting." });
    if (winByTwo === "") local.push({ path: "scoring.winByTwo", message: "Choose whether games must be won by two." });
    if (local.length > 0) {
      setIssues(local);
      return;
    }

    const scoring = {
      mode: "side-out" as const,
      targetScore: Number(target),
      winByTwo: winByTwo === "yes",
      bestOf: Number(bestOf),
    };
    const input = {
      name,
      date,
      startTime,
      endTime: endTime || null,
      venueId: venueId || null,
      courtIds,
      format,
      maxGamesPerPlayer: maxGames.trim() ? Number(maxGames) : null,
      scoring,
      notes,
    };
    if (session) {
      const outcome = runCommand((current) =>
        updateOpenPlaySession(current, { ...input, sessionId: session.id }, createCommandContext()),
      );
      if (outcome.status === "saved" || outcome.status === "unchanged") {
        onClose();
        return;
      }
      setIssues(issuesFor(outcome));
      return;
    }

    const outcome = runCommand((current) =>
      createOpenPlaySession(current, { ...input, rosterPlayerIds: roster }, createCommandContext()),
    );
    if (outcome.status === "saved") {
      onCreated(outcome.value);
      onClose();
      return;
    }
    setIssues(issuesFor(outcome));
  };

  return (
    <Dialog
      open
      onClose={onClose}
      eyebrow="Open Play"
      title={session ? "Edit session" : "New session"}
    >
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="session-name">Session name</label>
          <input id="session-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="session-date">Date</label>
            <input id="session-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="session-format">Match format</label>
            <select id="session-format" value={format} onChange={(e) => setFormat(e.target.value as MatchFormat)}>
              <option value="doubles">Doubles (primary)</option>
              <option value="singles">Singles</option>
            </select>
          </div>
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="session-start">Start time</label>
            <input id="session-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="session-end">End time (optional)</label>
            <input id="session-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </div>
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="session-venue">Venue</label>
            <select id="session-venue" value={venueId} onChange={(e) => changeVenue(e.target.value)}>
              <option value="">No venue</option>
              {venues.map((venue) => (
                <option key={venue.id} value={venue.id}>
                  {venue.name}
                  {venue.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="session-max-games">Max games per player (optional)</label>
            <input id="session-max-games" type="number" min={1} step={1} value={maxGames} onChange={(e) => setMaxGames(e.target.value)} />
          </div>
        </div>

        <div className="field">
          <label>Courts</label>
          {!venueId ? (
            <p className="muted" style={{ fontSize: 13 }}>Choose a venue to select its courts.</p>
          ) : venueCourts.length === 0 ? (
            <p className="muted" style={{ fontSize: 13 }}>No courts are stored for this venue.</p>
          ) : (
            <div className="checkbox-grid">
              {venueCourts.map((court) => (
                <label key={court.id}>
                  <input
                    type="checkbox"
                    checked={courtIds.includes(court.id)}
                    onChange={() => toggle(courtIds, setCourtIds, court.id)}
                  />
                  {court.name}
                  {court.active ? "" : " (inactive)"}
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="session-target">Target score</label>
            <input id="session-target" type="number" min={1} step={1} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Required" />
          </div>
          <div className="field">
            <label htmlFor="session-best-of">Best of</label>
            <input id="session-best-of" type="number" min={1} step={2} value={bestOf} onChange={(e) => setBestOf(e.target.value)} placeholder="Odd number" />
          </div>
        </div>

        <div className="field">
          <label htmlFor="session-win-by-two">Win by two</label>
          <select id="session-win-by-two" value={winByTwo} onChange={(e) => setWinByTwo(e.target.value as typeof winByTwo)}>
            <option value="">Choose…</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </div>

        {!session && (
          <div className="field">
            <label>Initial roster (optional)</label>
            {activePlayers.length === 0 ? (
              <p className="muted" style={{ fontSize: 13 }}>No active players are stored yet.</p>
            ) : (
              <div className="checkbox-grid">
                {activePlayers.map((player) => (
                  <label key={player.id}>
                    <input
                      type="checkbox"
                      checked={roster.includes(player.id)}
                      onChange={() => toggle(roster, setRoster, player.id)}
                    />
                    {player.fullName}
                  </label>
                ))}
              </div>
            )}
            <p className="muted module-note" style={{ marginTop: 8 }}>
              Rostered players are recorded with status <b>rostered</b>. Attendance states are managed in the next phase.
            </p>
          </div>
        )}

        <div className="field">
          <label htmlFor="session-notes">Notes</label>
          <textarea id="session-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <p className="muted module-note">
          Target score, best-of and win-by-two are required because the PRD leaves their defaults undecided (§18.3).
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{session ? "Save session" : "Create session"}</button>
        </div>
      </form>
    </Dialog>
  );
}
