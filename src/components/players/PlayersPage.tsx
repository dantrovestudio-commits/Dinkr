import { useEffect, useMemo, useState } from "react";
import { FilterX, Plus, Search, Users } from "lucide-react";
import type { RunCommand } from "../../app/executeCommand";
import { classificationForEligibleMatchCount, deriveDashboardOverview } from "../../domain/overview";
import type { ClubDatabase, Player } from "../../domain/types";
import { Avatar } from "../ui";
import AssessmentDialog from "./AssessmentDialog";
import PlayerFormDialog from "./PlayerFormDialog";
import PlayerProfileDialog from "./PlayerProfileDialog";

type Sort = "name" | "rating-desc" | "rating-asc" | "newest";

export default function PlayersPage({
  db,
  runCommand,
  initialPlayerId = null,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  initialPlayerId?: string | null;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [divisionFilter, setDivisionFilter] = useState("all");
  const [sort, setSort] = useState<Sort>("name");
  const [form, setForm] = useState<{ player: Player | null } | null>(null);
  const [profileId, setProfileId] = useState<string | null>(initialPlayerId);
  const [assessId, setAssessId] = useState<string | null>(null);

  // The URL is the source of truth for deep-linked profiles. This mirrors the
  // parameter into local dialog state only (it never navigates, so it cannot
  // loop) and leaves directory search/filters untouched. Manually opened
  // profiles are unaffected because the parameter does not change.
  useEffect(() => {
    // eslint-disable-next-line react/set-state-in-effect -- mirrors the URL into dialog state; guarded, idempotent and never navigates
    setProfileId((current) => (current === initialPlayerId ? current : initialPlayerId));
  }, [initialPlayerId]);

  const overview = deriveDashboardOverview(db);
  const divisions = [...db.settings.divisions].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  const divisionById = new Map(divisions.map((division) => [division.id, division]));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = db.players.filter(
      (player) =>
        (!q || player.fullName.toLowerCase().includes(q)) &&
        (status === "all" || player.status === status) &&
        (divisionFilter === "all" || player.divisionId === divisionFilter),
    );
    return list.slice().sort((a, b) => {
      switch (sort) {
        case "rating-desc":
          return b.rating - a.rating || a.fullName.localeCompare(b.fullName);
        case "rating-asc":
          return a.rating - b.rating || a.fullName.localeCompare(b.fullName);
        case "newest":
          return b.createdAt.localeCompare(a.createdAt) || a.fullName.localeCompare(b.fullName);
        default:
          return a.fullName.localeCompare(b.fullName);
      }
    });
  }, [db.players, query, status, divisionFilter, sort]);

  const activeCount = db.players.filter((player) => player.status === "active").length;
  const hasFilters = query.trim() !== "" || status !== "all" || divisionFilter !== "all";

  const clearFilters = () => {
    setQuery("");
    setStatus("all");
    setDivisionFilter("all");
  };

  return (
    <div className="view-enter">
      <header className="card card-pad module-head">
        <div className="eyebrow">Module · Players</div>
        <h1 className="display module-title">Players</h1>
        <p className="muted module-intro">
          The club directory: host-assigned divisions, numerical ratings, and classifications derived from eligible
          completed matches. Everything shown comes from the club database on this device.
        </p>
        <div className="module-chips">
          <span className="chip lime"><Users size={13} /> {db.players.length} registered</span>
          <span className="chip">{activeCount} active</span>
          <span className="chip">{db.players.length - activeCount} inactive</span>
        </div>
      </header>

      <section className="card" aria-label="Player directory" style={{ marginTop: 18 }}>
        <div className="card-head spread">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Directory</div>
            <h2 className="display card-title">Club players</h2>
          </div>
          <button type="button" className="btn btn-primary sm" onClick={() => setForm({ player: null })}>
            <Plus size={14} /> Register player
          </button>
        </div>

        <div className="player-toolbar">
          <div className="field">
            <label htmlFor="player-search">Search</label>
            <input
              id="player-search"
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name"
            />
          </div>
          <div className="field">
            <label htmlFor="player-status-filter">Status</label>
            <select id="player-status-filter" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="player-division-filter">Division</label>
            <select id="player-division-filter" value={divisionFilter} onChange={(event) => setDivisionFilter(event.target.value)}>
              <option value="all">All divisions</option>
              {divisions.map((division) => (
                <option key={division.id} value={division.id}>
                  {division.name}
                  {division.active ? "" : " (inactive)"}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="player-sort">Sort</label>
            <select id="player-sort" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
              <option value="name">Name A–Z</option>
              <option value="rating-desc">Rating high–low</option>
              <option value="rating-asc">Rating low–high</option>
              <option value="newest">Newest first</option>
            </select>
          </div>
        </div>

        <div className="module-chips" style={{ padding: "0 22px 14px" }}>
          <span className="chip lime">{filtered.length} of {db.players.length} shown</span>
          {hasFilters && <span className="chip coral">Filters active</span>}
        </div>

        {db.players.length === 0 ? (
          <div className="empty-block" role="status">
            <span className="empty-ico" aria-hidden><Users size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <b className="display">No players stored yet</b>
              <p className="muted">Register the first club member to start the directory. Nothing is pre-filled.</p>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-block" role="status">
            <span className="empty-ico" aria-hidden><Search size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <b className="display">No players match these filters</b>
              <p className="muted">Try a different name, status, or division.</p>
              {hasFilters && (
                <button type="button" className="btn btn-ghost sm" style={{ marginTop: 8 }} onClick={clearFilters}>
                  <FilterX size={14} /> Clear filters
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="list-stack">
            {filtered.map((player) => {
              const division = divisionById.get(player.divisionId);
              const eligible = overview.ratingOverview.eligibleMatchCounts[player.id] ?? 0;
              return (
                <button
                  type="button"
                  className="list-row"
                  key={player.id}
                  onClick={() => setProfileId(player.id)}
                  aria-label={`Open profile for ${player.fullName}`}
                >
                  <Avatar name={player.fullName} size="md" src={player.avatarUrl || null} />
                  <span className="list-main">
                    <b>{player.fullName}</b>
                    <span className="muted">
                      {division?.name ?? "Unknown division"}
                      {division && !division.active ? " (inactive)" : ""} · Rating {player.rating.toFixed(2)} ·{" "}
                      {classificationForEligibleMatchCount(eligible)} ({eligible} eligible)
                    </span>
                  </span>
                  <span className={`chip ${player.status === "active" ? "lime" : ""}`}>
                    {player.status === "active" ? "Active" : "Inactive"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {form && (
        <PlayerFormDialog db={db} player={form.player} runCommand={runCommand} onClose={() => setForm(null)} />
      )}
      {profileId && (
        <PlayerProfileDialog
          playerId={profileId}
          db={db}
          runCommand={runCommand}
          onEdit={() => {
            const player = db.players.find((candidate) => candidate.id === profileId) ?? null;
            setProfileId(null);
            if (player) setForm({ player });
          }}
          onAssess={() => {
            setAssessId(profileId);
            setProfileId(null);
          }}
          onClose={() => setProfileId(null)}
        />
      )}
      {assessId && (
        <AssessmentDialog playerId={assessId} db={db} runCommand={runCommand} onClose={() => setAssessId(null)} />
      )}
    </div>
  );
}
