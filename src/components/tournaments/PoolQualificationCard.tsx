import { useId, useState } from "react";
import { GitBranch, ListOrdered, Trophy } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import {
  configurePoolQualification,
  generateChampionshipStage,
  qualifyPoolEntries,
  resolvePoolTie,
  type ChampionshipFormat,
} from "../../domain/commands/tournaments";
import type { TournamentDetailView } from "../../domain/projections/tournamentBoard";
import { derivePoolStandings, type PoolStandingsGroup } from "../../domain/projections/tournamentStandings";
import type { ClubDatabase, ID } from "../../domain/types";
import Dialog from "../Dialog";
import MatchResultDialog from "./MatchResultDialog";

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

const toIssues = (outcome: ReturnType<RunCommand>): CommandIssue[] =>
  outcome.status === "invalid"
    ? outcome.issues
    : outcome.status === "save-failed"
      ? [{ path: "", message: outcome.error }]
      : [];

/**
 * Host workflow from pool results to a championship stage (P-4, P-5): explicit
 * advancing count, per-pool standings, explicit tie resolution, persisted
 * qualification and the generated championship fixtures.
 */
export default function PoolQualificationCard({
  db,
  detail,
  runCommand,
}: {
  db: ClubDatabase;
  detail: TournamentDetailView;
  runCommand: RunCommand;
}) {
  const { tournament } = detail;
  const rules = tournament.qualificationRules;
  const [advance, setAdvance] = useState(rules.poolAdvancePerPool?.toString() ?? "");
  const [format, setFormat] = useState<ChampionshipFormat>(rules.championshipFormat ?? "none");
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [tiePoolId, setTiePoolId] = useState<ID | null>(null);
  const [tieSelection, setTieSelection] = useState<ID[]>([]);
  const [tieReason, setTieReason] = useState("");
  const [tieActor, setTieActor] = useState("");
  const [resultMatchId, setResultMatchId] = useState<ID | null>(null);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const messageId = useId();

  const pools = db.tournamentPools
    .filter((pool) => pool.tournamentId === tournament.id)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const standings = derivePoolStandings(db, tournament.id) ?? [];
  const entryById = new Map(db.tournamentEntries.map((entry) => [entry.id, entry]));
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const qualified = rules.qualifiedEntryIds ?? [];
  const championshipReferences = db.tournamentMatchReferences
    .filter((reference) => reference.tournamentId === tournament.id && reference.stage === "championship")
    .sort((a, b) => a.round - b.round || (a.position ?? 0) - (b.position ?? 0));
  const hasChampionship = championshipReferences.length > 0;
  const championshipHasResults = championshipReferences.some((reference) => {
    const match = reference.matchId === null ? null : matchById.get(reference.matchId);
    return match !== null && match !== undefined && match.status !== "scheduled";
  });
  const advanceCount = advance.trim() === "" ? null : Number(advance);

  const run = (command: Parameters<RunCommand>[0]) => {
    setIssues([]);
    const outcome = runCommand(command);
    setIssues(outcome.status === "saved" || outcome.status === "unchanged" ? [] : toIssues(outcome));
    return outcome;
  };

  const saveRules = () => {
    const outcome = run((current) =>
      configurePoolQualification(
        current,
        { tournamentId: tournament.id, poolAdvancePerPool: advanceCount, championshipFormat: format },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved") setNotice("Qualification rules saved. Earlier qualification was invalidated.");
  };

  const qualify = () => {
    const outcome = run((current) => qualifyPoolEntries(current, { tournamentId: tournament.id }, createCommandContext()));
    if (outcome.status === "saved") setNotice("Qualified entries persisted from the completed pool standings.");
    if (outcome.status === "unchanged") setNotice("Qualified entries are already up to date.");
  };

  const openTie = (group: PoolStandingsGroup) => {
    setTiePoolId(group.poolId);
    setTieSelection(
      (rules.poolTieResolutions ?? []).find((entry) => entry.poolId === group.poolId)?.advancingEntryIds ??
        group.rows.slice(0, advanceCount ?? 0).map((row) => row.entryId),
    );
    setTieReason("");
    setTieActor("");
    setIssues([]);
  };

  const saveTie = () => {
    if (!tiePoolId) return;
    const outcome = run((current) =>
      resolvePoolTie(
        current,
        {
          tournamentId: tournament.id,
          poolId: tiePoolId,
          advancingEntryIds: tieSelection,
          reason: tieReason,
          actor: tieActor || null,
        },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved") {
      setTiePoolId(null);
      setNotice("Tie resolution recorded. Confirm the advancing entries again.");
    }
  };

  const generate = () => {
    const outcome = run((current) =>
      generateChampionshipStage(
        current,
        { tournamentId: tournament.id, replaceExisting: hasChampionship },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setConfirmGenerate(false);
      setNotice("Championship stage generated from the qualified entries.");
    }
  };

  if (pools.length === 0) return null;
  const tieGroup = tiePoolId ? standings.find((group) => group.poolId === tiePoolId) ?? null : null;
  const resultMatch = resultMatchId ? (matchById.get(resultMatchId) ?? null) : null;

  return (
    <section className="card card-pad" aria-label="Pool qualification and championship">
      <div className="spread" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Qualification</div>
          <h3 className="display card-title">Pools → Championship</h3>
        </div>
        <span className={`chip ${hasChampionship ? "lime" : qualified.length > 0 ? "" : ""}`}>
          {hasChampionship ? "Championship generated" : qualified.length > 0 ? `${qualified.length} qualified` : "Not qualified"}
        </span>
      </div>

      <div className="player-toolbar" style={{ padding: 0, marginTop: 14 }}>
        <div className="field">
          <label htmlFor="pool-advance-count">Advancing entries per pool</label>
          <input
            id="pool-advance-count"
            type="number"
            min={1}
            step={1}
            value={advance}
            onChange={(event) => setAdvance(event.target.value)}
            placeholder="Required (P-4)"
          />
        </div>
        <div className="field">
          <label htmlFor="pool-championship-format">Championship format</label>
          <select
            id="pool-championship-format"
            value={format}
            onChange={(event) => setFormat(event.target.value as ChampionshipFormat)}
          >
            <option value="none">None (pools only)</option>
            <option value="single-elimination">Single elimination</option>
            <option value="round-robin">Round robin</option>
          </select>
        </div>
      </div>
      <div className="dialog-actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn btn-ghost sm" onClick={saveRules}>
          Save qualification rules
        </button>
        <button type="button" className="btn btn-primary sm" onClick={qualify} disabled={advanceCount === null}>
          <ListOrdered size={14} /> Qualify entries
        </button>
        <button
          type="button"
          className="btn btn-primary sm"
          onClick={() => setConfirmGenerate(true)}
          disabled={qualified.length < 2 || format === "none"}
        >
          <GitBranch size={14} /> {hasChampionship ? "Regenerate championship" : "Generate championship"}
        </button>
      </div>

      {notice && <div className="rule-note" style={{ marginTop: 12 }}>{notice}</div>}
      <Issues issues={issues} />

      <div className="eyebrow" style={{ marginTop: 16 }}>Pool standings</div>
      <div className="list-stack">
        {standings.map((group) => {
          const boundary = advanceCount !== null ? group.rows[advanceCount - 1] : undefined;
          const next = advanceCount !== null ? group.rows[advanceCount] : undefined;
          const tieBlocked = boundary !== undefined && (boundary.tied || (next !== undefined && next.position === boundary.position));
          return (
            <div className="round-block" key={group.poolId}>
              <div className="spread">
                <b className="display">{group.poolName}</b>
                <span className="chip">
                  {group.completedMatches}/{group.totalMatches} resolved
                </span>
              </div>
              <div className="list-stack" style={{ marginTop: 6 }}>
                {group.rows.map((row) => (
                  <div className="list-row static" key={row.entryId}>
                    <span className="mono" style={{ fontWeight: 800, color: "var(--faint)", width: 22 }}>
                      {row.tied ? `T${row.position ?? "-"}` : row.position ?? "-"}
                    </span>
                    <span className="list-main">
                      <b>{row.entryName}</b>
                      <span className="muted">
                        {row.wins}W–{row.losses}L · differential {row.differential >= 0 ? "+" : ""}{row.differential} · {row.pointsFor} points
                      </span>
                    </span>
                    {qualified.includes(row.entryId) && <span className="chip lime">Qualified</span>}
                    {row.tied && <span className="chip coral">Tied</span>}
                  </div>
                ))}
              </div>
              {tieBlocked && (
                <div className="rule-note" style={{ marginTop: 8 }}>
                  <b>The final advancing place is tied.</b> The PRD forbids an automatic tiebreak or auto-qualifying
                  a tied team. The host must resolve it explicitly.
                  <div className="dialog-actions" style={{ justifyContent: "flex-start", marginTop: 8 }}>
                    <button type="button" className="btn btn-ghost sm" onClick={() => openTie(group)}>
                      Resolve advancing entries
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {qualified.length > 0 && (
        <>
          <div className="eyebrow" style={{ marginTop: 16 }}>Qualified entries</div>
          <div className="module-chips">
            {qualified.map((entryId) => (
              <span className="chip lime" key={entryId}>{entryById.get(entryId)?.name ?? entryId}</span>
            ))}
          </div>
        </>
      )}

      {hasChampionship && (
        <>
          <div className="eyebrow" style={{ marginTop: 16 }}>Championship fixtures</div>
          <div className="list-stack">
            {championshipReferences.map((reference) => {
              const match = reference.matchId === null ? null : matchById.get(reference.matchId);
              const a = reference.sideEntryIds?.A ?? null;
              const b = reference.sideEntryIds?.B ?? null;
              return (
                <div className="list-row settings-row" key={reference.id}>
                  <span className="list-main">
                    <b>
                      {a ? entryById.get(a)?.name ?? a : "Pending"} vs {b ? entryById.get(b)?.name ?? b : "Pending"}
                    </b>
                    <span className="muted">
                      {reference.bracketLabel ?? `Round ${reference.round}`}
                      {match ? ` · ${match.status.replace(/-/g, " ")}` : ""}
                      {match && match.games.length > 0
                        ? ` · ${match.games.map((game) => `${game.scoreA}–${game.scoreB}`).join(", ")}`
                        : ""}
                    </span>
                  </span>
                  {match?.status === "scheduled" ? (
                    <button type="button" className="btn btn-primary sm" onClick={() => setResultMatchId(match.id)}>
                      Record result
                    </button>
                  ) : (
                    <span className="chip">{match?.status.replace(/-/g, " ") ?? "pending source"}</span>
                  )}
                </div>
              );
            })}
          </div>
          {championshipHasResults && (
            <p className="muted module-note">
              Championship results are preserved. Regeneration is blocked while any championship match has a result.
            </p>
          )}
        </>
      )}

      {tieGroup && (
        <Dialog
          open
          onClose={() => setTiePoolId(null)}
          eyebrow={tieGroup.poolName}
          title="Resolve the tied advancing place"
        >
          <p className="dialog-text">
            Choose exactly {advanceCount} entr{advanceCount === 1 ? "y" : "ies"} from the tied-or-better rows. This is a
            host decision, recorded with your reason; no sporting tiebreak is inferred.
          </p>
          <div className="radio-list">
            {tieGroup.rows
              .filter((row) => (row.position ?? Number.POSITIVE_INFINITY) <= (tieGroup.rows[(advanceCount ?? 1) - 1]?.position ?? 0))
              .map((row) => (
                <label key={row.entryId}>
                  <input
                    type="checkbox"
                    checked={tieSelection.includes(row.entryId)}
                    onChange={(event) =>
                      setTieSelection((current) =>
                        event.target.checked
                          ? [...current, row.entryId]
                          : current.filter((entryId) => entryId !== row.entryId),
                      )
                    }
                  />
                  {row.entryName}
                  <span className="muted" style={{ fontWeight: 600 }}>
                    · {row.wins}W–{row.losses}L · diff {row.differential >= 0 ? "+" : ""}{row.differential}
                  </span>
                </label>
              ))}
          </div>
          <div className="field">
            <label htmlFor="tie-reason">Reason</label>
            <input id="tie-reason" value={tieReason} onChange={(event) => setTieReason(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="tie-actor">Administrator (optional)</label>
            <input id="tie-actor" value={tieActor} onChange={(event) => setTieActor(event.target.value)} />
          </div>
          <Issues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setTiePoolId(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={saveTie}>
              Record resolution
            </button>
          </div>
        </Dialog>
      )}

      {confirmGenerate && (
        <Dialog
          open
          onClose={() => setConfirmGenerate(false)}
          eyebrow="Championship"
          title={hasChampionship ? "Regenerate the championship stage?" : "Generate the championship stage?"}
          ariaDescribedBy={messageId}
        >
          <p id={messageId} className="dialog-text">
            {qualified.length} qualified entr{qualified.length === 1 ? "y" : "ies"} will enter a {format.replace("-", " ")} championship.
            {hasChampionship
              ? " The current unstarted championship fixtures are removed and a tournament snapshot is saved first."
              : ""}
          </p>
          <Issues issues={issues} />
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmGenerate(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={generate}>
              <Trophy size={14} /> {hasChampionship ? "Regenerate" : "Generate"}
            </button>
          </div>
        </Dialog>
      )}

      {resultMatch && (
        <MatchResultDialog match={resultMatch} runCommand={runCommand} onClose={() => setResultMatchId(null)} />
      )}
    </section>
  );
}
