import { useMemo, useState } from "react";
import { Activity, ShieldCheck, Trophy } from "lucide-react";
import type { RunCommand } from "../../app/executeCommand";
import { classificationForEligibleMatchCount } from "../../domain/overview";
import {
  deriveClubRatingLedger,
  type LedgerEntryState,
} from "../../domain/projections/ratingLedger";
import type { ClubDatabase, RatingApplicationKind } from "../../domain/types";
import PlayerRatingHistoryDialog from "./PlayerRatingHistoryDialog";
import RatingEntryDialog from "./RatingEntryDialog";
import { KIND_LABEL, STATE_LABEL, formatTimestamp, signed } from "./ratingUi";

const BANDS = [
  { label: "Provisional", range: "0–8 eligible matches" },
  { label: "Developing", range: "9–19 eligible matches" },
  { label: "Established", range: "20+ eligible matches" },
] as const;

const KINDS: RatingApplicationKind[] = ["initial-assessment", "match", "reversal", "replay"];
const STATES: LedgerEntryState[] = ["active", "reversed", "reversal"];

export default function RatingsPage({ db, runCommand }: { db: ClubDatabase; runCommand: RunCommand }) {
  const ledger = useMemo(() => deriveClubRatingLedger(db), [db]);
  const [playerFilter, setPlayerFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState<"all" | RatingApplicationKind>("all");
  const [stateFilter, setStateFilter] = useState<"all" | LedgerEntryState>("all");
  const [historyPlayerId, setHistoryPlayerId] = useState<string | null>(null);
  const [entryId, setEntryId] = useState<string | null>(null);

  const filteredEntries = ledger.entries.filter(
    (entry) =>
      (playerFilter === "all" || entry.application.playerId === playerFilter) &&
      (kindFilter === "all" || entry.application.kind === kindFilter) &&
      (stateFilter === "all" || entry.state === stateFilter),
  );
  const selectedEntry = entryId ? (ledger.entries.find((entry) => entry.application.id === entryId) ?? null) : null;
  const selectedSummary = selectedEntry
    ? (ledger.players.find((summary) => summary.player.id === selectedEntry.application.playerId) ?? null)
    : null;
  const historySummary = historyPlayerId
    ? (ledger.players.find((summary) => summary.player.id === historyPlayerId) ?? null)
    : null;
  const historyClassification = historySummary
    ? classificationForEligibleMatchCount(ledger.eligibleMatchCounts[historySummary.player.id] ?? 0)
    : "Provisional";

  const divisionName = (playerId: string) => {
    const player = db.players.find((candidate) => candidate.id === playerId);
    return player
      ? (db.settings.divisions.find((division) => division.id === player.divisionId)?.name ?? null)
      : null;
  };

  return (
    <div className="view-enter">
      <header className="card card-pad module-head">
        <div className="eyebrow">Module · Ratings</div>
        <h1 className="display module-title">Ratings</h1>
        <p className="muted module-intro">
          Official club ratings, classifications and the append-only audit ledger. The production rating formula is not
          approved yet (PRD §18.1), so no rating is calculated or changed in this build.
        </p>
        <div className="module-chips">
          <span className="chip lime"><Trophy size={13} /> {db.ratingApplications.length} ledger entries</span>
          <span className="chip">Formula pending §18.1</span>
          {ledger.players.length > 0 && (
            <span className="chip"><Activity size={13} /> {ledger.players.length} player{ledger.players.length === 1 ? "" : "s"}</span>
          )}
        </div>
      </header>

      <div className="rule-note" style={{ marginTop: 18 }}>
        <b>No rating calculation in this build.</b> PRD §18.1 leaves the expected-outcome equation, margin factor,
        cap scope, doubles distribution, rounding and clamp rules undecided. Parameters are read-only, and completing a
        match cannot change a player&apos;s rating.
      </div>

      <div className="module-grid">
        <section className="card card-pad" aria-label="Rating overview">
          <div className="eyebrow">Overview</div>
          <h2 className="display card-title">Stored ratings</h2>
          {ledger.players.length === 0 ? (
            <div className="empty-block" role="status">
              <span className="empty-ico" aria-hidden><Trophy size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b className="display">No player ratings yet</b>
                <p className="muted">Register players to establish their initial assessment baseline.</p>
              </div>
            </div>
          ) : (
            <div className="stat-grid">
              <div className="stat-box"><b>{ledger.averageRating?.toFixed(2) ?? "—"}</b><span>Average</span></div>
              <div className="stat-box"><b>{ledger.minimumRating?.toFixed(2) ?? "—"}</b><span>Lowest</span></div>
              <div className="stat-box"><b>{ledger.maximumRating?.toFixed(2) ?? "—"}</b><span>Highest</span></div>
            </div>
          )}
          <p className="muted module-note">
            Classification uses eligible completed matches only; division is host-assigned. Neither changes
            automatically with the numerical rating.
          </p>
        </section>

        <section className="card card-pad" aria-label="Classification distribution">
          <div className="eyebrow">Classification</div>
          <h2 className="display card-title">Eligible-match distribution</h2>
          <div className="list-stack">
            {BANDS.map((band) => (
              <div className="list-row static" key={band.label}>
                <span className="list-main">
                  <b>{band.label}</b>
                  <span className="muted">{band.range}</span>
                </span>
                <span className="chip">{ledger.classifications[band.label]}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card card-pad" aria-label="Rating parameters">
          <div className="spread">
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">Configuration · read-only</div>
              <h2 className="display card-title">Initial rating parameters</h2>
            </div>
            <span className="chip">§9.2</span>
          </div>
          <dl className="kv-list">
            <div><dt>Starting rating</dt><dd>{ledger.parameters.startingRating.toFixed(2)}</dd></div>
            <div><dt>Minimum rating</dt><dd>{ledger.parameters.minimumRating.toFixed(2)}</dd></div>
            <div><dt>K-factor</dt><dd>{ledger.parameters.kFactor.toFixed(3)}</dd></div>
            <div><dt>Margin multiplier</dt><dd>{ledger.parameters.marginMultiplier.toFixed(3)}</dd></div>
            <div><dt>Expected-outcome divisor</dt><dd>{ledger.parameters.expectedOutcomeDivisor.toFixed(3)}</dd></div>
            <div><dt>Maximum rating change</dt><dd>{ledger.parameters.maximumRatingChange.toFixed(3)}</dd></div>
            <div><dt>Maximum rating</dt><dd>{ledger.parameters.maximumRating === null ? "Not set" : ledger.parameters.maximumRating.toFixed(2)}</dd></div>
            <div><dt>Formula version</dt><dd>{ledger.parameters.formulaVersion ?? "Not approved"}</dd></div>
          </dl>
          <p className="muted module-note">
            Parameter editing stays unavailable until the formula and its parameter semantics are approved (§9.2, §9.9).
          </p>
        </section>

        <section className="card card-pad" aria-label="Ledger integrity">
          <div className="eyebrow">Integrity</div>
          <h2 className="display card-title">Ledger audit</h2>
          <div className="stat-grid">
            <div className="stat-box"><b>{ledger.countsByKind["initial-assessment"]}</b><span>Initial assessments</span></div>
            <div className="stat-box"><b>{ledger.countsByKind.match}</b><span>Match applications</span></div>
            <div className="stat-box"><b>{ledger.countsByKind.reversal}</b><span>Reversals</span></div>
            <div className="stat-box"><b>{ledger.countsByKind.replay}</b><span>Replays</span></div>
          </div>
          <dl className="kv-list">
            <div><dt>Active applications</dt><dd>{ledger.activeApplicationIds.length}</dd></div>
            <div><dt>Reversed applications</dt><dd>{ledger.reversedApplicationIds.length}</dd></div>
            <div><dt>Parameter versions</dt><dd>{ledger.parameterVersions.join(", ") || "None recorded"}</dd></div>
            <div><dt>Formula versions</dt><dd>{ledger.formulaVersions.join(", ") || "None recorded"}</dd></div>
          </dl>
          {ledger.inconsistencies.length === 0 ? (
            <p className="muted module-note"><ShieldCheck size={13} /> No ledger inconsistencies detected.</p>
          ) : (
            <div className="notice-banner warning" role="alert">
              <span>
                <b>{ledger.inconsistencies.length} ledger inconsistency item(s).</b> Reported only; nothing was
                changed or repaired.
                {ledger.inconsistencies.map((issue, index) => (
                  <span key={`${issue.path}-${index}`} style={{ display: "block", marginTop: 4 }}>
                    {issue.path ? <b>{issue.path}: </b> : null}
                    {issue.message}
                  </span>
                ))}
              </span>
            </div>
          )}
        </section>
      </div>

      <section className="card" aria-label="Rating ledger" style={{ marginTop: 18 }}>
        <div className="card-head spread">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Audit trail</div>
            <h2 className="display card-title">Rating applications</h2>
          </div>
          <span className="chip">{filteredEntries.length} shown</span>
        </div>

        <div className="player-toolbar">
          <div className="field">
            <label htmlFor="rating-player-filter">Player</label>
            <select id="rating-player-filter" value={playerFilter} onChange={(event) => setPlayerFilter(event.target.value)}>
              <option value="all">All players</option>
              {ledger.players
                .filter((summary) => summary.entries.length > 0)
                .map((summary) => (
                  <option key={summary.player.id} value={summary.player.id}>{summary.player.fullName}</option>
                ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rating-kind-filter">Kind</label>
            <select id="rating-kind-filter" value={kindFilter} onChange={(event) => setKindFilter(event.target.value as typeof kindFilter)}>
              <option value="all">All kinds</option>
              {KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="rating-state-filter">State</label>
            <select id="rating-state-filter" value={stateFilter} onChange={(event) => setStateFilter(event.target.value as typeof stateFilter)}>
              <option value="all">All states</option>
              {STATES.map((state) => <option key={state} value={state}>{STATE_LABEL[state]}</option>)}
            </select>
          </div>
        </div>

        {ledger.entries.length === 0 ? (
          <div className="empty-block" role="status">
            <span className="empty-ico" aria-hidden><Activity size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <b className="display">No rating ledger entries</b>
              <p className="muted">Initial assessments, match applications, reversals and replays appear here.</p>
            </div>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="empty-block" role="status">
            <span className="empty-ico" aria-hidden><Activity size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <b className="display">No ledger entries match these filters</b>
              <p className="muted">Choose a different player, kind or state.</p>
            </div>
          </div>
        ) : (
          <div className="list-stack">
            {filteredEntries.map((entry) => (
              <button
                type="button"
                className="list-row"
                key={entry.application.id}
                onClick={() => setEntryId(entry.application.id)}
                aria-label={`Open audit detail for ${entry.playerName} ${KIND_LABEL[entry.application.kind]}`}
              >
                <span className="list-main">
                  <b>{entry.playerName} · {KIND_LABEL[entry.application.kind]}</b>
                  <span className="muted">
                    {entry.application.ratingBefore.toFixed(2)} → {entry.application.ratingAfter.toFixed(2)} (
                    {signed(entry.application.delta)}) · {formatTimestamp(entry.application.timestamp)}
                    {entry.reversalOf ? ` · reverses ${entry.reversalOf}` : ""}
                    {entry.reversedBy ? ` · reversed by ${entry.reversedBy}` : ""}
                  </span>
                </span>
                {entry.isCurrentBaseline && <span className="chip lime">Baseline</span>}
                <span className="chip">{STATE_LABEL[entry.state]}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {historySummary && (
        <PlayerRatingHistoryDialog
          summary={historySummary}
          divisionName={divisionName(historySummary.player.id)}
          classification={historyClassification}
          eligibleMatchCount={ledger.eligibleMatchCounts[historySummary.player.id] ?? 0}
          onClose={() => setHistoryPlayerId(null)}
        />
      )}
      {selectedEntry && (
        <RatingEntryDialog
          entry={selectedEntry}
          playerSummary={selectedSummary}
          runCommand={runCommand}
          onClose={() => setEntryId(null)}
        />
      )}
      {/* Per-player history is reachable from the player filter's rows. */}
      {!historySummary && playerFilter !== "all" && (
        <button
          type="button"
          className="btn btn-ghost sm"
          style={{ marginTop: 12 }}
          onClick={() => setHistoryPlayerId(playerFilter)}
        >
          Open selected player&apos;s rating history
        </button>
      )}
    </div>
  );
}
