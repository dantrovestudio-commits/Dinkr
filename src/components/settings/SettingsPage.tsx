import { useState, type ChangeEvent, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  MapPin,
  Pencil,
  Plus,
  Power,
  Settings as SettingsIcon,
  ShieldCheck,
  Users,
  Volleyball,
} from "lucide-react";
import type { ExecuteOutcome } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { setCourtActive, setDivisionActive, setDivisionOrder, setVenueActive, updateClubDefaults, updateRatingParameters } from "../../domain/commands/settings";
import { APPROVED_SCORING_PRESETS } from "../../domain/defaults";
import type { ClubDatabase, Court, Division, MatchFormat, Venue } from "../../domain/types";
import { createCommandContext } from "../../app/commandContext";
import BackupControls from "../BackupControls";
import SettingsDialogs, { type ConfigEditor } from "./SettingsDialogs";
import type { RunCommand } from "../../app/executeCommand";

function Issues({ issues }: { issues: CommandIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="notice-banner warning" role="alert">
      <span>
        {issues.map((issue, index) => (
          <span key={`${issue.path}-${index}`} style={{ display: "block" }}>
            {issue.path ? <b>{issue.path}: </b> : null}
            {issue.message}
          </span>
        ))}
      </span>
    </div>
  );
}

function ActionButtons({ children }: { children: ReactNode }) {
  return <div className="row-actions">{children}</div>;
}

export default function SettingsPage({
  db,
  runCommand,
  onExport,
  onImport,
  persisted,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  onExport: () => void;
  onImport: (file: File) => void;
  persisted: boolean | null;
}) {
  const [editor, setEditor] = useState<ConfigEditor | null>(null);
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [ratingForm, setRatingForm] = useState(() => {
    const parameters = db.settings.ratingParameters;
    return {
      startingRating: String(parameters.startingRating),
      minimumRating: String(parameters.minimumRating),
      kFactor: String(parameters.kFactor),
      marginMultiplier: String(parameters.marginMultiplier),
      expectedOutcomeDivisor: String(parameters.expectedOutcomeDivisor),
      maximumRatingChange: String(parameters.maximumRatingChange),
      maximumRating: parameters.maximumRating === null ? "" : String(parameters.maximumRating),
    };
  });
  const [ratingNotice, setRatingNotice] = useState<string | null>(null);
  const [defaultsNotice, setDefaultsNotice] = useState<string | null>(null);
  const [defaultsForm, setDefaultsForm] = useState(() => {
    const scoring = db.settings.scoringDefaults;
    const presetIndex = APPROVED_SCORING_PRESETS.findIndex(
      (preset) =>
        preset.targetScore === scoring.targetScore &&
        preset.bestOf === scoring.bestOf &&
        preset.winByTwo === scoring.winByTwo,
    );
    return {
      preset: String(presetIndex < 0 ? 0 : presetIndex),
      format: db.settings.openPlayDefaults.format,
      targetCompleted: String(db.settings.openPlayDefaults.targetCompletedMatches),
      maxGames:
        db.settings.openPlayDefaults.maxGamesPerPlayer === null
          ? ""
          : String(db.settings.openPlayDefaults.maxGamesPerPlayer),
    };
  });

  const ratingField = (key: keyof typeof ratingForm) => ({
    value: ratingForm[key],
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      setRatingForm((current) => ({ ...current, [key]: event.target.value })),
  });

  const saveRatingParameters = () => {
    setRatingNotice(null);
    const required = Object.entries(ratingForm).filter(([key, value]) => key !== "maximumRating" && value.trim() === "");
    if (required.length > 0) {
      setIssues([{ path: "ratingParameters", message: "Every rating parameter except the maximum rating is required." }]);
      return;
    }
    const outcome = runCommand((current) =>
      updateRatingParameters(
        current,
        {
          ...current.settings.ratingParameters,
          startingRating: Number(ratingForm.startingRating),
          minimumRating: Number(ratingForm.minimumRating),
          kFactor: Number(ratingForm.kFactor),
          marginMultiplier: Number(ratingForm.marginMultiplier),
          expectedOutcomeDivisor: Number(ratingForm.expectedOutcomeDivisor),
          maximumRatingChange: Number(ratingForm.maximumRatingChange),
          maximumRating: ratingForm.maximumRating.trim() === "" ? null : Number(ratingForm.maximumRating),
        },
        createCommandContext(),
      ),
    );
    handleInvalid(outcome);
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setRatingNotice("Rating parameters saved for future matches. Existing history is unchanged.");
    }
  };

  const saveDefaults = () => {
    setDefaultsNotice(null);
    const outcome = runCommand((current) =>
      updateClubDefaults(
        current,
        {
          scoringDefaults: { ...APPROVED_SCORING_PRESETS[Number(defaultsForm.preset)] },
          openPlayDefaults: {
            format: defaultsForm.format,
            targetCompletedMatches: Number(defaultsForm.targetCompleted),
            maxGamesPerPlayer: defaultsForm.maxGames.trim() ? Number(defaultsForm.maxGames) : null,
          },
        },
        createCommandContext(),
      ),
    );
    handleInvalid(outcome);
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setDefaultsNotice("Defaults saved. Existing sessions and matches keep their recorded snapshots.");
    }
  };

  const orderedDivisions = [...db.settings.divisions].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  const playerCount = (divisionId: string) => db.players.filter((p) => p.divisionId === divisionId).length;
  const venueName = (venueId: string) => db.venues.find((v) => v.id === venueId)?.name ?? "Unknown venue";
  const courtCount = (venueId: string) => db.courts.filter((c) => c.venueId === venueId).length;

  const handleInvalid = (outcome: ExecuteOutcome<unknown>) => {
    setIssues(outcome.status === "invalid" ? outcome.issues : []);
  };

  const moveDivision = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= orderedDivisions.length) return;
    const ids = orderedDivisions.map((d) => d.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    const outcome = runCommand((current) =>
      setDivisionOrder(current, { orderedIds: ids }, createCommandContext()),
    );
    handleInvalid(outcome);
  };

  const toggleDivision = (division: Division) => {
    const outcome = runCommand((current) =>
      setDivisionActive(current, { divisionId: division.id, active: !division.active }, createCommandContext()),
    );
    handleInvalid(outcome);
  };

  const toggleVenue = (venue: Venue) => {
    const outcome = runCommand((current) =>
      setVenueActive(current, { venueId: venue.id, active: !venue.active }, createCommandContext()),
    );
    handleInvalid(outcome);
  };

  const toggleCourt = (court: Court) => {
    const outcome = runCommand((current) =>
      setCourtActive(current, { courtId: court.id, active: !court.active }, createCommandContext()),
    );
    handleInvalid(outcome);
  };

  return (
    <div className="view-enter">
      <header className="card card-pad module-head">
        <div className="eyebrow">Module · Settings</div>
        <h1 className="display module-title">Settings</h1>
        <p className="muted module-intro">
          Club configuration for this device: club details, divisions, venues, and courts. Everything is stored
          locally and included in your Dinkr backups.
        </p>
        <div className="module-chips">
          <span className="chip lime"><SettingsIcon size={13} /> Schema v{db.schemaVersion}</span>
          <span className="chip"><ShieldCheck size={13} /> Local-first</span>
          <span className="chip"><Users size={13} /> {db.players.length} player{db.players.length === 1 ? "" : "s"}</span>
        </div>
      </header>

      <Issues issues={issues} />

      <div className="module-grid">
        <section className="card card-pad" aria-label="Club details">
          <div className="spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Club</div>
              <h2 className="display card-title">Club details</h2>
            </div>
            <button type="button" className="btn btn-ghost sm" onClick={() => setEditor({ kind: "club-details" })}>
              <Pencil size={14} /> Edit club details
            </button>
          </div>
          <dl className="kv-list">
            <div><dt>Club name</dt><dd>{db.settings.clubName.trim() || "Not set"}</dd></div>
            <div><dt>Details</dt><dd>{db.settings.clubDetails.trim() || "Not set"}</dd></div>
            <div><dt>Last settings update</dt><dd>{new Date(db.settings.updatedAt).toLocaleString()}</dd></div>
          </dl>
        </section>

        <section className="card card-pad" aria-label="Rating parameters">
          <div className="spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Ratings</div>
              <h2 className="display card-title">Rating parameters</h2>
            </div>
            <span className="chip">{db.settings.ratingParameters.parameterVersion}</span>
          </div>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="param-starting">Starting rating</label>
              <input id="param-starting" type="number" step="0.01" min="0" {...ratingField("startingRating")} />
            </div>
            <div className="field">
              <label htmlFor="param-minimum">Minimum rating</label>
              <input id="param-minimum" type="number" step="0.01" min="0" {...ratingField("minimumRating")} />
            </div>
            <div className="field">
              <label htmlFor="param-k">K factor</label>
              <input id="param-k" type="number" step="0.001" min="0" {...ratingField("kFactor")} />
            </div>
            <div className="field">
              <label htmlFor="param-margin">Margin coefficient</label>
              <input id="param-margin" type="number" step="0.001" min="0" {...ratingField("marginMultiplier")} />
            </div>
            <div className="field">
              <label htmlFor="param-divisor">Expected-outcome divisor</label>
              <input id="param-divisor" type="number" step="0.001" min="0.001" {...ratingField("expectedOutcomeDivisor")} />
            </div>
            <div className="field">
              <label htmlFor="param-max-change">Maximum rating change</label>
              <input id="param-max-change" type="number" step="0.001" min="0" {...ratingField("maximumRatingChange")} />
            </div>
            <div className="field">
              <label htmlFor="param-maximum">Maximum rating (optional)</label>
              <input id="param-maximum" type="number" step="0.01" min="0" placeholder="No maximum" {...ratingField("maximumRating")} />
            </div>
          </div>
          {ratingNotice && <div className="rule-note" style={{ marginTop: 0 }}>{ratingNotice}</div>}
          <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="btn btn-primary sm" onClick={saveRatingParameters}>
              Save rating parameters
            </button>
          </div>
          <p className="muted module-note">
            Changes apply prospectively: new matches snapshot the saved values, while existing matches and ledger
            rows keep the parameters recorded when they were rated. Historical values are never rewritten. A
            correction replays the affected eligible matches deterministically under those recorded snapshots.
          </p>
        </section>

        <section className="card card-pad" aria-label="Session and match defaults">
          <div className="spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Defaults</div>
              <h2 className="display card-title">Open Play &amp; scoring</h2>
            </div>
            <span className="chip">Snapshotted per session</span>
          </div>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="defaults-preset">Scoring preset</label>
              <select
                id="defaults-preset"
                value={defaultsForm.preset}
                onChange={(event) => setDefaultsForm((current) => ({ ...current, preset: event.target.value }))}
              >
                {APPROVED_SCORING_PRESETS.map((preset, index) => (
                  <option key={`${preset.targetScore}-${preset.bestOf}`} value={index}>
                    {preset.targetScore} points · best of {preset.bestOf} · win by 2
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="defaults-format">Open Play match format</label>
              <select
                id="defaults-format"
                value={defaultsForm.format}
                onChange={(event) =>
                  setDefaultsForm((current) => ({ ...current, format: event.target.value as MatchFormat }))
                }
              >
                <option value="doubles">Doubles (primary)</option>
                <option value="singles">Singles</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="defaults-target">Target completed matches</label>
              <input
                id="defaults-target"
                type="number"
                min={1}
                step={1}
                value={defaultsForm.targetCompleted}
                onChange={(event) => setDefaultsForm((current) => ({ ...current, targetCompleted: event.target.value }))}
              />
            </div>
            <div className="field">
              <label htmlFor="defaults-max">Soft max games per player (optional)</label>
              <input
                id="defaults-max"
                type="number"
                min={1}
                step={1}
                value={defaultsForm.maxGames}
                onChange={(event) => setDefaultsForm((current) => ({ ...current, maxGames: event.target.value }))}
              />
            </div>
          </div>
          {defaultsNotice && <div className="rule-note" style={{ marginTop: 0 }}>{defaultsNotice}</div>}
          <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="btn btn-primary sm" onClick={saveDefaults}>
              Save defaults
            </button>
          </div>
          <p className="muted module-note">
            Only the owner-approved scoring presets are offered. Sessions and matches copy these values when created;
            later changes never rewrite recorded history.
          </p>
        </section>

        <section className="card" aria-label="Divisions">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Divisions</div>
              <h2 className="display card-title">Club divisions</h2>
            </div>
            <button type="button" className="btn btn-primary sm" onClick={() => setEditor({ kind: "division", division: null })}>
              <Plus size={14} /> Add division
            </button>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Division</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">Players</th>
                  <th scope="col"><span className="hidden-sm">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {orderedDivisions.map((division, index) => (
                  <tr key={division.id}>
                    <td>{index + 1}</td>
                    <td>{division.name}</td>
                    <td><span className="chip">{division.active ? "Active" : "Inactive"}</span></td>
                    <td className="num">{playerCount(division.id)}</td>
                    <td>
                      <ActionButtons>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Rename ${division.name}`}
                          title="Rename"
                          onClick={() => setEditor({ kind: "division", division })}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Move ${division.name} up`}
                          title="Move up"
                          disabled={index === 0}
                          onClick={() => moveDivision(index, -1)}
                        >
                          <ArrowUp size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Move ${division.name} down`}
                          title="Move down"
                          disabled={index === orderedDivisions.length - 1}
                          onClick={() => moveDivision(index, 1)}
                        >
                          <ArrowDown size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`${division.active ? "Deactivate" : "Reactivate"} ${division.name}`}
                          title={division.active ? "Deactivate" : "Reactivate"}
                          onClick={() => toggleDivision(division)}
                        >
                          <Power size={14} />
                        </button>
                      </ActionButtons>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted module-note" style={{ padding: "0 22px 18px" }}>
            Divisions are assigned by the host and never inferred from a numerical rating. Renaming, reordering,
            or deactivating a division never rewrites player history; deactivated divisions remain referenced by
            existing players and cannot be selected for new assignments.
          </p>
        </section>

        <section className="card" aria-label="Venues">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Facilities</div>
              <h2 className="display card-title">Venues</h2>
            </div>
            <button type="button" className="btn btn-primary sm" onClick={() => setEditor({ kind: "venue", venue: null })}>
              <Plus size={14} /> Add venue
            </button>
          </div>
          {db.venues.length === 0 ? (
            <div className="empty-block" role="status">
              <span className="empty-ico" aria-hidden><MapPin size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b className="display">No venues stored yet</b>
                <p className="muted">Add a venue first, then attach courts to it. Nothing is pre-filled.</p>
              </div>
            </div>
          ) : (
            <div className="list-stack">
              {db.venues.map((venue) => (
                <div className="list-row settings-row" key={venue.id}>
                  <span className="list-main">
                    <b>{venue.name}</b>
                    <span className="muted">
                      {venue.address || "No address"} · {courtCount(venue.id)} court{courtCount(venue.id) === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="chip">{venue.active ? "Active" : "Inactive"}</span>
                  <ActionButtons>
                    <button type="button" className="icon-btn" aria-label={`Edit ${venue.name}`} title="Edit" onClick={() => setEditor({ kind: "venue", venue })}>
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`${venue.active ? "Deactivate" : "Reactivate"} ${venue.name}`}
                      title={venue.active ? "Deactivate" : "Reactivate"}
                      onClick={() => toggleVenue(venue)}
                    >
                      <Power size={14} />
                    </button>
                  </ActionButtons>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card" aria-label="Courts">
          <div className="card-head spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Facilities</div>
              <h2 className="display card-title">Courts</h2>
            </div>
            <button type="button" className="btn btn-primary sm" onClick={() => setEditor({ kind: "court", court: null })}>
              <Plus size={14} /> Add court
            </button>
          </div>
          {db.courts.length === 0 ? (
            <div className="empty-block" role="status">
              <span className="empty-ico" aria-hidden><Volleyball size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b className="display">No courts stored yet</b>
                <p className="muted">Courts belong to a venue. Add a venue, then add courts for scheduling and Open Play.</p>
              </div>
            </div>
          ) : (
            <div className="list-stack">
              {db.courts.map((court) => (
                <div className="list-row settings-row" key={court.id}>
                  <span className="list-main">
                    <b>{court.name}</b>
                    <span className="muted">{venueName(court.venueId)}</span>
                  </span>
                  <span className="chip">{court.active ? "Active" : "Inactive"}</span>
                  <ActionButtons>
                    <button type="button" className="icon-btn" aria-label={`Edit ${court.name} court`} title="Edit" onClick={() => setEditor({ kind: "court", court })}>
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`${court.active ? "Deactivate" : "Reactivate"} ${court.name} court`}
                      title={court.active ? "Deactivate" : "Reactivate"}
                      onClick={() => toggleCourt(court)}
                    >
                      <Power size={14} />
                    </button>
                  </ActionButtons>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <BackupControls onExport={onExport} onImport={onImport} persisted={persisted} />

      <SettingsDialogs editor={editor} db={db} runCommand={runCommand} onClose={() => setEditor(null)} />
    </div>
  );
}
