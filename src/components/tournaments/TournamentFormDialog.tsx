import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { createTournament, updateTournament } from "../../domain/commands/tournaments";
import type { ClubDatabase, Tournament } from "../../domain/types";
import { DEFAULT_SCORING_CONFIG } from "../../domain/defaults";
import Dialog from "../Dialog";
import { ENTRY_MODE_LABEL, TOURNAMENT_FORMAT_LABEL } from "./tournamentFormat";

function Issues({ issues }: { issues: CommandIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="dialog-error" role="alert">
      {issues.map((issue, index) => (
        <p key={`${issue.path}-${index}`}>
          {issue.path ? <b>{issue.path}: </b> : null}
          {issue.message}
        </p>
      ))}
    </div>
  );
}

/**
 * Draft tournament setup. Manual seeding and entries are managed from the
 * tournament detail. Automated seeding, pools and brackets are not offered.
 */
export default function TournamentFormDialog({
  db,
  tournament,
  runCommand,
  onClose,
  onCreated,
}: {
  db: ClubDatabase;
  tournament: Tournament | null;
  runCommand: RunCommand;
  onClose: () => void;
  onCreated: (tournamentId: string) => void;
}) {
  const [name, setName] = useState(tournament?.name ?? "");
  const [date, setDate] = useState(tournament?.date ?? "");
  const [startTime, setStartTime] = useState(tournament?.startTime ?? "");
  const [venueId, setVenueId] = useState(tournament?.venueId ?? "");
  const [courtIds, setCourtIds] = useState<string[]>(tournament?.courtIds ?? []);
  const [format, setFormat] = useState(tournament?.format ?? "doubles");
  const [tournamentFormat, setTournamentFormat] = useState(tournament?.tournamentFormat ?? "round-robin");
  const [entryMode, setEntryMode] = useState(tournament?.entryMode ?? "fixed-doubles");
  // New tournaments start from the approved club default; edited ones keep their snapshot.
  const defaultScoring = db.settings.scoringDefaults ?? DEFAULT_SCORING_CONFIG;
  const [target, setTarget] = useState(tournament?.scoringSnapshot?.targetScore.toString() ?? defaultScoring.targetScore.toString());
  const [bestOf, setBestOf] = useState(tournament?.scoringSnapshot?.bestOf.toString() ?? defaultScoring.bestOf.toString());
  const [winByTwo, setWinByTwo] = useState<"" | "yes" | "no">(
    tournament?.scoringSnapshot ? (tournament.scoringSnapshot.winByTwo ? "yes" : "no") : defaultScoring.winByTwo ? "yes" : "",
  );
  const [eventId, setEventId] = useState(
    tournament
      ? (db.events.find((event) => event.linkedTournamentId === tournament.id)?.id ?? "")
      : "",
  );
  const [notes, setNotes] = useState(tournament?.notes ?? "");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const venues = [...db.venues].sort((a, b) => a.name.localeCompare(b.name));
  const venueCourts = (venueId ? db.courts.filter((court) => court.venueId === venueId) : [])
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const events = [...db.events].sort((a, b) => a.name.localeCompare(b.name));

  const changeVenue = (value: string) => {
    setVenueId(value);
    setCourtIds((current) =>
      current.filter((courtId) => db.courts.find((court) => court.id === courtId)?.venueId === value),
    );
  };

  const submit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    const local: CommandIssue[] = [];
    if (target.trim() === "" || bestOf.trim() === "" || winByTwo === "") {
      local.push({ path: "scoring", message: "Enter target, best-of and win-by-two." });
    }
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
      venueId: venueId || null,
      courtIds,
      format,
      tournamentFormat,
      entryMode,
      scoring,
      notes,
      eventId: eventId || null,
    };
    if (tournament) {
      const outcome = runCommand((current) =>
        updateTournament(current, { ...input, tournamentId: tournament.id }, createCommandContext()),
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
      return;
    }
    const outcome = runCommand((current) => createTournament(current, input, createCommandContext()));
    if (outcome.status === "saved") {
      onCreated(outcome.value);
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

  const errorFor = (path: string) => issues.find((issue) => issue.path === path)?.message ?? null;

  return (
    <Dialog open onClose={onClose} eyebrow="Tournaments" title={tournament ? "Edit tournament" : "New tournament"}>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="tournament-name">Tournament name</label>
          <input id="tournament-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus required aria-required="true" />
          {errorFor("name") && <p className="field-error">{errorFor("name")}</p>}
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="tournament-date">Date</label>
            <input id="tournament-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required aria-required="true" />
            {errorFor("date") && <p className="field-error">{errorFor("date")}</p>}
          </div>
          <div className="field">
            <label htmlFor="tournament-start">Start time</label>
            <input id="tournament-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required aria-required="true" />
            {errorFor("startTime") && <p className="field-error">{errorFor("startTime")}</p>}
          </div>
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="tournament-venue">Venue</label>
            <select id="tournament-venue" value={venueId} onChange={(e) => changeVenue(e.target.value)}>
              <option value="">No venue</option>
              {venues.map((venue) => (
                <option key={venue.id} value={venue.id}>
                  {venue.name}
                  {venue.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
            {errorFor("venueId") && <p className="field-error">{errorFor("venueId")}</p>}
          </div>
          <div className="field">
            <label htmlFor="tournament-entry-mode">Entry mode</label>
            <select id="tournament-entry-mode" value={entryMode} onChange={(e) => setEntryMode(e.target.value as typeof entryMode)}>
              <option value="fixed-doubles">Fixed doubles teams</option>
              <option value="singles">Singles entries</option>
            </select>
            {errorFor("entryMode") && <p className="field-error">{errorFor("entryMode")}</p>}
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
                    onChange={() =>
                      setCourtIds((current) =>
                        current.includes(court.id) ? current.filter((id) => id !== court.id) : [...current, court.id],
                      )
                    }
                  />
                  {court.name}
                  {court.active ? "" : " (inactive)"}
                </label>
              ))}
            </div>
          )}
          {errorFor("courtIds") && <p className="field-error">{errorFor("courtIds")}</p>}
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="tournament-match-format">Match format</label>
            <select id="tournament-match-format" value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
              <option value="doubles">Doubles</option>
              <option value="singles">Singles</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="tournament-format">Tournament format</label>
            <select id="tournament-format" value={tournamentFormat} onChange={(e) => setTournamentFormat(e.target.value as typeof tournamentFormat)}>
              {Object.entries(TOURNAMENT_FORMAT_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="tournament-target">Target score (optional)</label>
            <input id="tournament-target" type="number" min={1} step={1} value={target} onChange={(e) => setTarget(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tournament-best-of">Best of (optional)</label>
            <input id="tournament-best-of" type="number" min={1} step={2} value={bestOf} onChange={(e) => setBestOf(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="tournament-win-by-two">Win by two (optional)</label>
          <select id="tournament-win-by-two" value={winByTwo} onChange={(e) => setWinByTwo(e.target.value as typeof winByTwo)}>
            <option value="">Not configured</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
          {errorFor("scoring") && <p className="field-error">{errorFor("scoring")}</p>}
        </div>

        <div className="field">
          <label htmlFor="tournament-event">Linked event (optional)</label>
          <select id="tournament-event" value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">No linked event</option>
            {events.map((event) => (
              <option key={event.id} value={event.id}>
                {event.name}
                {event.linkedTournamentId && event.linkedTournamentId !== tournament?.id ? " (linked to another tournament)" : ""}
              </option>
            ))}
          </select>
          {errorFor("eventId") && <p className="field-error">{errorFor("eventId")}</p>}
        </div>

        <div className="field">
          <label htmlFor="tournament-notes">Notes</label>
          <textarea id="tournament-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <p className="muted module-note">
          Setup only. Automated seeding, pools, byes, brackets, scheduling and standings stay blocked until the
          corresponding PRD §18 rules are approved.
        </p>
        <p className="muted module-note">
          Entry mode: {ENTRY_MODE_LABEL[entryMode]}. Scoring remains unset unless all three fields are provided; no
          default is assumed (§18.3).
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{tournament ? "Save tournament" : "Create tournament"}</button>
        </div>
      </form>
    </Dialog>
  );
}
