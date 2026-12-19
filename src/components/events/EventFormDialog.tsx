import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { createEvent, updateEvent } from "../../domain/commands/events";
import type { ClubDatabase, Event } from "../../domain/types";
import Dialog from "../Dialog";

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

/** ISO instant → `datetime-local` value in the device timezone. */
function toDateTimeLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDateTimeLocal(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Creates or edits an event's own fields. Participants are out of scope here. */
export default function EventFormDialog({
  db,
  event,
  runCommand,
  onClose,
  onCreated,
}: {
  db: ClubDatabase;
  event: Event | null;
  runCommand: RunCommand;
  onClose: () => void;
  onCreated: (eventId: string) => void;
}) {
  const [name, setName] = useState(event?.name ?? "");
  const [type, setType] = useState(event?.type ?? "");
  const [date, setDate] = useState(event?.date ?? "");
  const [startTime, setStartTime] = useState(event?.startTime ?? "");
  const [endTime, setEndTime] = useState(event?.endTime ?? "");
  const [venueId, setVenueId] = useState(event?.venueId ?? "");
  const [capacity, setCapacity] = useState(event?.capacity?.toString() ?? "");
  const [registrationOpensAt, setRegistrationOpensAt] = useState(toDateTimeLocal(event?.registrationOpensAt ?? null));
  const [registrationClosesAt, setRegistrationClosesAt] = useState(toDateTimeLocal(event?.registrationClosesAt ?? null));
  const [linkedTournamentId, setLinkedTournamentId] = useState(event?.linkedTournamentId ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const venues = [...db.venues].sort((a, b) => a.name.localeCompare(b.name));
  const tournaments = [...db.tournaments].sort((a, b) => a.name.localeCompare(b.name));

  const errorFor = (path: string) => issues.find((issue) => issue.path === path)?.message ?? null;
  const errorProps = (path: string, id: string) => {
    const message = errorFor(path);
    return message ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {};
  };
  const fieldError = (path: string, id: string) => {
    const message = errorFor(path);
    return message ? <p id={`${id}-error`} className="field-error">{message}</p> : null;
  };

  const submit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    const input = {
      name,
      type,
      date,
      startTime,
      endTime: endTime || null,
      venueId: venueId || null,
      description,
      capacity: capacity.trim() ? Number(capacity) : null,
      registrationOpensAt: fromDateTimeLocal(registrationOpensAt),
      registrationClosesAt: fromDateTimeLocal(registrationClosesAt),
      notes,
      linkedTournamentId: linkedTournamentId || null,
    };
    if (event) {
      const outcome = runCommand((current) =>
        updateEvent(current, { ...input, eventId: event.id }, createCommandContext()),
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
    const outcome = runCommand((current) => createEvent(current, input, createCommandContext()));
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

  return (
    <Dialog open onClose={onClose} eyebrow="Events" title={event ? "Edit event" : "New event"}>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="event-name">Event name</label>
          <input id="event-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus required aria-required="true" {...errorProps("name", "event-name")} />
          {fieldError("name", "event-name")}
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="event-type">Type</label>
            <input
              id="event-type"
              type="text"
              value={type}
              onChange={(e) => setType(e.target.value)}
              placeholder="e.g. Club gathering, Friendly games"
            />
          </div>
          <div className="field">
            <label htmlFor="event-date">Date</label>
            <input id="event-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required aria-required="true" {...errorProps("date", "event-date")} />
            {fieldError("date", "event-date")}
          </div>
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="event-start">Start time</label>
            <input id="event-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required aria-required="true" {...errorProps("startTime", "event-start")} />
            {fieldError("startTime", "event-start")}
          </div>
          <div className="field">
            <label htmlFor="event-end">End time (optional)</label>
            <input id="event-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} {...errorProps("endTime", "event-end")} />
            {fieldError("endTime", "event-end")}
          </div>
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="event-venue">Venue</label>
            <select id="event-venue" value={venueId} onChange={(e) => setVenueId(e.target.value)} {...errorProps("venueId", "event-venue")}>
              <option value="">No venue</option>
              {venues.map((venue) => (
                <option key={venue.id} value={venue.id}>
                  {venue.name}
                  {venue.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
            {fieldError("venueId", "event-venue")}
          </div>
          <div className="field">
            <label htmlFor="event-capacity">Capacity (optional)</label>
            <input
              id="event-capacity"
              type="number"
              min={1}
              step={1}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              {...errorProps("capacity", "event-capacity")}
            />
            {fieldError("capacity", "event-capacity")}
          </div>
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="event-registration-opens">Registration opens (optional)</label>
            <input
              id="event-registration-opens"
              type="datetime-local"
              value={registrationOpensAt}
              onChange={(e) => setRegistrationOpensAt(e.target.value)}
              {...errorProps("registrationOpensAt", "event-registration-opens")}
            />
            {fieldError("registrationOpensAt", "event-registration-opens")}
          </div>
          <div className="field">
            <label htmlFor="event-registration-closes">Registration closes (optional)</label>
            <input
              id="event-registration-closes"
              type="datetime-local"
              value={registrationClosesAt}
              onChange={(e) => setRegistrationClosesAt(e.target.value)}
              {...errorProps("registrationClosesAt", "event-registration-closes")}
            />
            {fieldError("registrationClosesAt", "event-registration-closes")}
          </div>
        </div>
        <div className="field">
          <label htmlFor="event-tournament">Linked tournament (optional)</label>
          <select
            id="event-tournament"
            value={linkedTournamentId}
            onChange={(e) => setLinkedTournamentId(e.target.value)}
            {...errorProps("linkedTournamentId", "event-tournament")}
          >
            <option value="">No linked tournament</option>
            {tournaments.map((tournament) => (
              <option key={tournament.id} value={tournament.id}>{tournament.name}</option>
            ))}
          </select>
          {fieldError("linkedTournamentId", "event-tournament")}
        </div>
        <div className="field">
          <label htmlFor="event-description">Description</label>
          <textarea id="event-description" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="event-notes">Notes</label>
          <textarea id="event-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <p className="muted module-note">
          Only confirmed registrations consume capacity. When capacity is full, new registrations join the waitlist and
          receive two-hour promotion offers as places free up.
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{event ? "Save event" : "Create event"}</button>
        </div>
      </form>
    </Dialog>
  );
}
