import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { ExecuteOutcome, RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { createOpenPlaySession, createOpenPlaySeries, generateOpenPlaySeriesOccurrences, updateOpenPlaySession } from "../../domain/commands/openPlay";
import type { ClubDatabase, MatchFormat, OpenPlaySession, RecurrencePattern } from "../../domain/types";
import { DEFAULT_SCORING_CONFIG } from "../../domain/defaults";
import Dialog from "../Dialog";
import { Issues } from "./openPlayUi";

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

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
  // New sessions start from the approved club default; edited sessions keep their snapshot.
  const defaultScoring = db.settings.scoringDefaults ?? DEFAULT_SCORING_CONFIG;
  const [maxGames, setMaxGames] = useState(
    session ? (session.maxGamesPerPlayer?.toString() ?? "") : (db.settings.openPlayDefaults.maxGamesPerPlayer?.toString() ?? ""),
  );
  const [targetCompleted, setTargetCompleted] = useState(
    (session?.targetCompletedMatches ?? db.settings.openPlayDefaults.targetCompletedMatches).toString(),
  );
  const [target, setTarget] = useState(session?.scoringSnapshot?.targetScore.toString() ?? defaultScoring.targetScore.toString());
  const [bestOf, setBestOf] = useState(session?.scoringSnapshot?.bestOf.toString() ?? defaultScoring.bestOf.toString());
  const [winByTwo, setWinByTwo] = useState<"" | "yes" | "no">(
    session?.scoringSnapshot ? (session.scoringSnapshot.winByTwo ? "yes" : "no") : defaultScoring.winByTwo ? "yes" : "",
  );
  const [notes, setNotes] = useState(session?.notes ?? "");
  const [roster, setRoster] = useState<string[]>([]);
  const [repeat, setRepeat] = useState<"none" | RecurrencePattern>("none");
  const [anchorDate, setAnchorDate] = useState(session?.date ?? "");
  const [weekdays, setWeekdays] = useState<number[]>([]);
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
      targetCompletedMatches: Number(targetCompleted),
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

    if (repeat !== "none") {
      const local: CommandIssue[] = [];
      if (!anchorDate) local.push({ path: "anchorDate", message: "Choose the series anchor date." });
      if (!endTime) local.push({ path: "endTime", message: "An end time is required to derive the series duration." });
      if (repeat === "selected-weekdays" && weekdays.length === 0) {
        local.push({ path: "weekdays", message: "Select at least one weekday." });
      }
      if (local.length > 0) {
        setIssues(local);
        return;
      }
      const [startHour, startMinute] = startTime.split(":").map(Number);
      const [endHour, endMinute] = endTime.split(":").map(Number);
      const durationMinutes = endHour * 60 + endMinute - (startHour * 60 + startMinute);
      const outcome = runCommand((current) =>
        createOpenPlaySeries(
          current,
          {
            name,
            startTime,
            endTime,
            durationMinutes,
            venueId: venueId || null,
            courtIds,
            notes,
            format,
            targetCompletedMatches: Number(targetCompleted),
            maxGamesPerPlayer: maxGames.trim() ? Number(maxGames) : null,
            scoring,
            pattern: repeat,
            anchorDate,
            weekdays,
          },
          createCommandContext(),
        ),
      );
      if (outcome.status !== "saved") {
        setIssues(issuesFor(outcome));
        return;
      }
      const seriesId = outcome.value;
      const generated = runCommand((current) =>
        generateOpenPlaySeriesOccurrences(current, { seriesId }, createCommandContext()),
      );
      if (generated.status !== "saved" && generated.status !== "unchanged") {
        setIssues(issuesFor(generated));
        return;
      }
      onClose();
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
            <label htmlFor="session-target-completed">Target completed matches</label>
            <input id="session-target-completed" type="number" min={1} step={1} value={targetCompleted} onChange={(e) => setTargetCompleted(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="session-max-games">Soft max games per player (optional)</label>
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
            <option value="yes">Yes (required)</option>
          </select>
        </div>

        {!session && (
          <>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="session-repeat">Repeat</label>
                <select
                  id="session-repeat"
                  value={repeat}
                  onChange={(event) => {
                    const value = event.target.value as "none" | RecurrencePattern;
                    setRepeat(value);
                    if (value !== "none" && !anchorDate) setAnchorDate(date);
                  }}
                >
                  <option value="none">Does not repeat</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="selected-weekdays">Selected weekdays</option>
                  <option value="every-two-weeks">Every two weeks</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              {repeat !== "none" && (
                <div className="field">
                  <label htmlFor="session-anchor">Anchor date</label>
                  <input
                    id="session-anchor"
                    type="date"
                    value={anchorDate}
                    onChange={(event) => setAnchorDate(event.target.value)}
                  />
                </div>
              )}
            </div>
            {repeat === "selected-weekdays" && (
              <div className="field">
                <label>Weekdays</label>
                <div className="checkbox-grid">
                  {WEEKDAY_LABELS.map((label, value) => (
                    <label key={label}>
                      <input
                        type="checkbox"
                        checked={weekdays.includes(value)}
                        onChange={() =>
                          setWeekdays((current) =>
                            current.includes(value) ? current.filter((day) => day !== value) : [...current, value],
                          )
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {repeat !== "none" && (
              <p className="muted module-note">
                The next eight weeks of occurrences are generated from the anchor. Existing occurrences, including
                cancelled ones, are never duplicated.
              </p>
            )}
          </>
        )}

        {!session && repeat === "none" && (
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
