import { useId, useState } from "react";
import { GitBranch, Trophy, Zap } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import {
  generateConsolation,
  generateDoubleElimination,
  generateSingleElimination,
} from "../../domain/commands/tournaments";
import type { TournamentDetailView } from "../../domain/projections/tournamentBoard";
import type { ClubDatabase, ID, TournamentMatchReference, TournamentStage } from "../../domain/types";
import Dialog from "../Dialog";
import MatchResultDialog from "./MatchResultDialog";

/**
 * Host panel for elimination brackets (single, double, consolation). It shows
 * explicit byes and pending nodes, records results through the shared match
 * result dialog, and never fabricates a result.
 */

const STAGE_LABEL: Record<string, string> = {
  winners: "Winners bracket",
  losers: "Losers bracket",
  final: "Grand Final",
  "grand-final-reset": "Grand Final Reset",
  consolation: "Consolation",
};

const CHAMPIONSHIP_STAGES: TournamentStage[] = ["winners", "losers", "final", "grand-final-reset"];

export default function EliminationPanel({
  db,
  detail,
  runCommand,
}: {
  db: ClubDatabase;
  detail: TournamentDetailView;
  runCommand: RunCommand;
}) {
  const { tournament } = detail;
  const [issues, setIssues] = useState<CommandIssue[]>([]);
  const [resultMatchId, setResultMatchId] = useState<ID | null>(null);
  const [consolationSelection, setConsolationSelection] = useState<ID[]>([]);
  const [confirm, setConfirm] = useState<"championship" | "consolation" | null>(null);
  const messageId = useId();
  const entryById = new Map(db.tournamentEntries.map((entry) => [entry.id, entry]));
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const references = db.tournamentMatchReferences
    .filter((reference) => reference.tournamentId === tournament.id)
    .filter((reference) => STAGE_LABEL[reference.stage] !== undefined)
    .sort(
      (a, b) =>
        stageRank(a.stage) - stageRank(b.stage) ||
        a.round - b.round ||
        (a.position ?? 0) - (b.position ?? 0),
    );
  const championship = references.filter((reference) => CHAMPIONSHIP_STAGES.includes(reference.stage));
  const consolation = references.filter((reference) => reference.stage === "consolation");
  const isDouble = tournament.tournamentFormat === "double-elimination";
  const generated = championship.length > 0;
  const hasResults = championship.some((reference) => {
    const match = reference.matchId === null ? null : matchById.get(reference.matchId);
    return match !== undefined && match !== null && match.status !== "scheduled";
  });
  const resultMatch = resultMatchId ? (matchById.get(resultMatchId) ?? null) : null;

  const blockedReasons: string[] = [];
  if (tournament.status !== "draft") blockedReasons.push("The bracket can only be generated while the tournament is a draft.");
  if (detail.entryCount < 2) blockedReasons.push("Add at least two active entries.");
  if (hasResults) blockedReasons.push("Existing bracket matches have results; regeneration is blocked.");
  const canGenerate = blockedReasons.length === 0;

  const eliminatedEntries = db.tournamentEntries.filter((entry) => {
    if (entry.tournamentId !== tournament.id) return false;
    if (!["active", "checked-in", "late"].includes(entry.status)) return false;
    let losses = 0;
    for (const reference of championship) {
      if (reference.matchId === null) continue;
      const match = matchById.get(reference.matchId);
      if (!match || match.status !== "completed" || match.winner === null) continue;
      const loserSide = match.winner === "A" ? "B" : "A";
      if (reference.sideEntryIds?.[loserSide] === entry.id) losses += 1;
    }
    return losses >= (isDouble ? 2 : 1);
  });

  const report = (outcome: ReturnType<RunCommand>) => {
    if (outcome.status === "saved" || outcome.status === "unchanged") {
      setIssues([]);
      setConfirm(null);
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

  const generateChampionship = () => {
    report(
      runCommand((current) =>
        isDouble
          ? generateDoubleElimination(current, { tournamentId: tournament.id, replaceExisting: generated }, createCommandContext())
          : generateSingleElimination(current, { tournamentId: tournament.id, replaceExisting: generated }, createCommandContext()),
      ),
    );
  };

  const entryStage: TournamentStage = db.tournamentMatchReferences.some(
    (reference) => reference.tournamentId === tournament.id && reference.stage === "pool",
  )
    ? "pool"
    : isDouble
      ? "losers"
      : "winners";

  const generateConsolationPath = () => {
    report(
      runCommand((current) =>
        generateConsolation(
          current,
          {
            tournamentId: tournament.id,
            entryIds: consolationSelection,
            entryStage,
            replaceExisting: consolation.length > 0,
          },
          createCommandContext(),
        ),
      ),
    );
  };

  const champion = (() => {
    const finalReference =
      references.find((reference) => reference.stage === "grand-final-reset" && reference.matchId !== null) ??
      references.find((reference) => reference.stage === "final" && reference.matchId !== null);
    if (!finalReference || finalReference.matchId === null) return null;
    const match = matchById.get(finalReference.matchId);
    if (!match || match.status !== "completed" || match.winner === null) return null;
    return finalReference.sideEntryIds?.[match.winner] ?? null;
  })();

  return (
    <section className="card" aria-label="Elimination bracket">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Bracket</div>
          <h3 className="display card-title">{isDouble ? "Double elimination" : "Single elimination"}</h3>
        </div>
        <span className={`chip ${generated && !hasResults ? "lime" : ""}`}>
          {generated ? (hasResults ? "In play" : "Generated") : "Not generated"}
        </span>
      </div>

      {champion && (
        <div className="rule-note" style={{ margin: "0 22px 12px" }}>
          <Trophy size={14} /> Champion: <b>{entryById.get(champion)?.name ?? champion}</b>
        </div>
      )}
      {blockedReasons.length > 0 && (
        <div className="rule-note" style={{ margin: "0 22px 12px" }}>
          <b>Generation unavailable:</b> {blockedReasons.join(" ")}
        </div>
      )}

      <div style={{ padding: "0 22px 14px" }}>
        <button
          type="button"
          className="btn btn-primary sm"
          disabled={!canGenerate}
          onClick={() => { setIssues([]); setConfirm("championship"); }}
        >
          <Zap size={14} /> {generated ? "Regenerate bracket" : "Generate bracket"}
        </button>
        <span className="muted" style={{ fontSize: 12.5, marginLeft: 10 }}>
          Deterministic seeding · explicit byes · no played match for a bye
        </span>
      </div>

      {championship.length === 0 ? (
        <div className="empty-block" role="status">
          <span className="empty-ico" aria-hidden><GitBranch size={18} /></span>
          <div style={{ minWidth: 0 }}>
            <b className="display">No bracket generated yet</b>
            <p className="muted">
              The highest seeds receive byes through the canonical slot order. Winners advance automatically
              {isDouble ? "; a second loss eliminates in the losers bracket, and a Grand Final Reset is created when needed." : "."}
            </p>
          </div>
        </div>
      ) : (
        <div className="list-stack">
          {groupReferences(championship).map((group) => (
            <div className="round-block" key={group.key}>
              <div className="spread">
                <b className="display">{group.label}</b>
                <span className="chip">{group.references.length} node(s)</span>
              </div>
              <div className="list-stack" style={{ marginTop: 8 }}>
                {group.references.map((reference) => (
                  <ReferenceRow
                    key={reference.id}
                    db={db}
                    reference={reference}
                    onResult={setResultMatchId}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card-head spread" style={{ marginTop: 18 }}>
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Optional path</div>
          <h3 className="display card-title">Consolation</h3>
        </div>
        <span className="chip">{consolation.length} node(s)</span>
      </div>
      <div style={{ padding: "0 22px 16px" }}>
        {consolation.length > 0 ? (
          <div className="list-stack">
            {consolation.map((reference) => (
              <ReferenceRow key={reference.id} db={db} reference={reference} onResult={setResultMatchId} />
            ))}
          </div>
        ) : eliminatedEntries.length < 2 ? (
          <p className="muted module-note">At least two championship-eliminated entries are needed.</p>
        ) : (
          <>
            <p className="muted module-note" style={{ marginBottom: 8 }}>
              Select eliminated entries. Consolation is single elimination by loss and never affects championship results.
            </p>
            <div className="list-stack" style={{ marginBottom: 10 }}>
              {eliminatedEntries.map((entry) => (
                <label className="list-row static" key={entry.id}>
                  <input
                    type="checkbox"
                    checked={consolationSelection.includes(entry.id)}
                    onChange={(event) =>
                      setConsolationSelection((current) =>
                        event.target.checked ? [...current, entry.id] : current.filter((id) => id !== entry.id),
                      )
                    }
                  />
                  <span className="list-main">
                    <b>{entry.name}</b>
                    <span className="muted">Eliminated from the championship path</span>
                  </span>
                </label>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-primary sm"
              disabled={consolationSelection.length < 2}
              onClick={() => { setIssues([]); setConfirm("consolation"); }}
            >
              Generate consolation
            </button>
          </>
        )}
      </div>

      {resultMatch && (
        <MatchResultDialog match={resultMatch} runCommand={runCommand} onClose={() => setResultMatchId(null)} />
      )}

      {confirm && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          eyebrow="Tournament"
          title={confirm === "championship" ? (generated ? "Replace the bracket?" : "Generate the bracket?") : "Generate the consolation path?"}
          ariaDescribedBy={messageId}
        >
          <p id={messageId} className="dialog-text">
            {confirm === "championship"
              ? `${detail.entryCount} entries will be placed deterministically. ${
                  generated ? "The current scheduled bracket nodes are removed and a tournament snapshot is saved first. " : ""
                }Explicit byes never create a played match.`
              : `${consolationSelection.length} eliminated entries will enter a single-elimination consolation path. Championship results are unaffected.`}
          </p>
          {issues.length > 0 && (
            <div className="dialog-error" role="alert">
              {issues.map((issue, index) => <p key={`${issue.path}-${index}`}>{issue.message}</p>)}
            </div>
          )}
          <div className="dialog-actions">
            <span className="dialog-spacer" />
            <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={confirm === "championship" ? generateChampionship : generateConsolationPath}
            >
              {confirm === "championship" ? "Generate" : "Create consolation"}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function stageRank(stage: TournamentStage): number {
  const rank = ["winners", "losers", "final", "grand-final-reset", "consolation"].indexOf(stage);
  return rank === -1 ? 99 : rank;
}

function groupReferences(references: TournamentMatchReference[]) {
  const groups = new Map<string, { key: string; label: string; references: TournamentMatchReference[] }>();
  for (const reference of references) {
    const key = `${reference.stage}:${reference.round}`;
    const group = groups.get(key) ?? {
      key,
      label: `${STAGE_LABEL[reference.stage] ?? reference.stage} · Round ${reference.round}`,
      references: [],
    };
    group.references.push(reference);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function ReferenceRow({
  db,
  reference,
  onResult,
}: {
  db: ClubDatabase;
  reference: TournamentMatchReference;
  onResult: (matchId: ID) => void;
}) {
  const match = reference.matchId === null ? null : (db.matches.find((candidate) => candidate.id === reference.matchId) ?? null);
  const entryName = (entryId: ID | null | undefined) =>
    entryId ? (db.tournamentEntries.find((entry) => entry.id === entryId)?.name ?? "Unknown entry") : null;
  const sideLabel = (slot: TournamentMatchReference["slotA"]) => {
    if (slot.type === "entrant") return entryName(slot.entryId) ?? "Unknown entry";
    if (slot.type === "empty") return "BYE";
    if (slot.type === "seed") return `Seed ${slot.seed}`;
    const source = db.matches.find((candidate) => candidate.id === slot.matchId);
    const sourceLabel = source ? `${source.sides.A.label} vs ${source.sides.B.label}` : "earlier match";
    return `${slot.type === "winner-of" ? "Winner" : "Loser"} of ${sourceLabel}`;
  };
  const a = reference.sideEntryIds?.A ?? null;
  const b = reference.sideEntryIds?.B ?? null;
  const scoreText = match && match.games.length > 0
    ? match.games.map((game) => `${game.scoreA}–${game.scoreB}`).join(", ")
    : null;
  return (
    <div className="list-row settings-row">
      <span className="list-main">
        <b>
          {a ? entryName(a) : sideLabel(reference.slotA)} vs {b ? entryName(b) : sideLabel(reference.slotB)}
        </b>
        <span className="muted">
          {reference.byeEntryId
            ? `BYE · ${entryName(reference.byeEntryId)} advances without a match`
            : match
              ? `${match.status.replace(/-/g, " ")}${scoreText ? ` · ${scoreText}` : ""}`
              : "Pending source results"}
        </span>
      </span>
      {match?.status === "scheduled" ? (
        <button type="button" className="btn btn-primary sm" onClick={() => onResult(match.id)}>
          Record result
        </button>
      ) : match ? (
        <span className="chip">{match.status.replace(/-/g, " ")}</span>
      ) : (
        <span className="chip">Pending</span>
      )}
    </div>
  );
}
