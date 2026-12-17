import { useState, type FormEvent } from "react";
import type { ExecuteOutcome } from "../../app/executeCommand";
import { createCommandContext } from "../../app/commandContext";
import type { CommandIssue, CommandResult } from "../../domain/commands/result";
import {
  addCourt,
  addDivision,
  addVenue,
  renameDivision,
  updateClubDetails,
  updateCourt,
  updateVenue,
} from "../../domain/commands/settings";
import type { ClubDatabase, Court, Division, Venue } from "../../domain/types";
import Dialog from "../Dialog";

export type RunCommand = <T>(
  command: (db: ClubDatabase) => CommandResult<T>,
) => ExecuteOutcome<T>;

export type ConfigEditor =
  | { kind: "club-details" }
  | { kind: "division"; division: Division | null }
  | { kind: "venue"; venue: Venue | null }
  | { kind: "court"; court: Court | null };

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

function issuesFor(outcome: ExecuteOutcome<unknown>): CommandIssue[] {
  if (outcome.status === "invalid") return outcome.issues;
  if (outcome.status === "save-failed") return [{ path: "", message: outcome.error }];
  return [];
}

function ClubDetailsForm({
  db,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [clubName, setClubName] = useState(db.settings.clubName);
  const [clubDetails, setClubDetails] = useState(db.settings.clubDetails);
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const outcome = runCommand((current) =>
      updateClubDetails(current, { clubName, clubDetails }, createCommandContext()),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      onClose();
      return;
    }
    setIssues(issuesFor(outcome));
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Club configuration" title="Club details">
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="settings-club-name">Club name</label>
          <input
            id="settings-club-name"
            type="text"
            value={clubName}
            onChange={(event) => setClubName(event.target.value)}
            autoComplete="organization"
          />
        </div>
        <div className="field">
          <label htmlFor="settings-club-details">Club details</label>
          <textarea
            id="settings-club-details"
            value={clubDetails}
            onChange={(event) => setClubDetails(event.target.value)}
            placeholder="Location, contact notes, or anything the host should see"
          />
        </div>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save club details
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DivisionForm({
  division,
  runCommand,
  onClose,
}: {
  division: Division | null;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [name, setName] = useState(division?.name ?? "");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const outcome = runCommand((current) => {
      const ctx = createCommandContext();
      return division
        ? renameDivision(current, { divisionId: division.id, name }, ctx)
        : addDivision(current, { name }, ctx);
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
      eyebrow="Club divisions"
      title={division ? "Rename division" : "Add division"}
    >
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="settings-division-name">Division name</label>
          <input
            id="settings-division-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoFocus
          />
        </div>
        <p className="muted module-note">
          Divisions are assigned by the host. A player&apos;s numerical rating never changes their division.
          Divisions are deactivated, never deleted, so existing player references stay valid.
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save division
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function VenueForm({
  venue,
  runCommand,
  onClose,
}: {
  venue: Venue | null;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [name, setName] = useState(venue?.name ?? "");
  const [address, setAddress] = useState(venue?.address ?? "");
  const [notes, setNotes] = useState(venue?.notes ?? "");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const outcome = runCommand((current) => {
      const ctx = createCommandContext();
      return venue
        ? updateVenue(current, { venueId: venue.id, name, address, notes }, ctx)
        : addVenue(current, { name, address, notes }, ctx);
    });
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      onClose();
      return;
    }
    setIssues(issuesFor(outcome));
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Facilities" title={venue ? "Edit venue" : "Add venue"}>
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="settings-venue-name">Venue name</label>
          <input id="settings-venue-name" type="text" value={name} onChange={(event) => setName(event.target.value)} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="settings-venue-address">Address</label>
          <input id="settings-venue-address" type="text" value={address} onChange={(event) => setAddress(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="settings-venue-notes">Notes</label>
          <input id="settings-venue-notes" type="text" value={notes} onChange={(event) => setNotes(event.target.value)} />
        </div>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save venue
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function CourtForm({
  db,
  court,
  runCommand,
  onClose,
}: {
  db: ClubDatabase;
  court: Court | null;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const firstVenue = db.venues.find((venue) => venue.active) ?? db.venues[0];
  const [venueId, setVenueId] = useState(court?.venueId ?? firstVenue?.id ?? "");
  const [name, setName] = useState(court?.name ?? "");
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const hasVenues = db.venues.length > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const outcome = runCommand((current) => {
      const ctx = createCommandContext();
      return court
        ? updateCourt(current, { courtId: court.id, venueId, name }, ctx)
        : addCourt(current, { venueId, name }, ctx);
    });
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      onClose();
      return;
    }
    setIssues(issuesFor(outcome));
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Facilities" title={court ? "Edit court" : "Add court"}>
      {hasVenues ? (
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="settings-court-venue">Venue</label>
            <select id="settings-court-venue" value={venueId} onChange={(event) => setVenueId(event.target.value)}>
              {db.venues.map((venue) => (
                <option key={venue.id} value={venue.id}>
                  {venue.name}
                  {venue.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="settings-court-name">Court name or number</label>
            <input id="settings-court-name" type="text" value={name} onChange={(event) => setName(event.target.value)} autoFocus />
          </div>
          <Issues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save court
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="dialog-text">Add a venue first. Every court belongs to a venue.</p>
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export default function SettingsDialogs({
  editor,
  db,
  runCommand,
  onClose,
}: {
  editor: ConfigEditor | null;
  db: ClubDatabase;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  if (!editor) return null;
  switch (editor.kind) {
    case "club-details":
      return <ClubDetailsForm db={db} runCommand={runCommand} onClose={onClose} />;
    case "division":
      return <DivisionForm division={editor.division} runCommand={runCommand} onClose={onClose} />;
    case "venue":
      return <VenueForm venue={editor.venue} runCommand={runCommand} onClose={onClose} />;
    case "court":
      return <CourtForm db={db} court={editor.court} runCommand={runCommand} onClose={onClose} />;
  }
}
