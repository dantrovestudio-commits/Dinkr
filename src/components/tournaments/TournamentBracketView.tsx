import type { ClubDatabase, ID, TournamentStage } from "../../domain/types";

/**
 * Read-only bracket visualization: one column per round, one node per stored
 * reference, fed only by canonical references and matches. It never invents a
 * participant or a result; pending nodes are shown as pending.
 */

const STAGE_LABEL: Partial<Record<TournamentStage, string>> = {
  championship: "Championship",
  winners: "Winners bracket",
  losers: "Losers bracket",
  final: "Grand Final",
  "grand-final-reset": "Grand Final Reset",
  consolation: "Consolation",
};

const STAGE_RANK: Partial<Record<TournamentStage, number>> = {
  championship: 0,
  winners: 1,
  losers: 2,
  final: 3,
  "grand-final-reset": 4,
  consolation: 5,
};

export default function TournamentBracketView({
  db,
  tournamentId,
}: {
  db: ClubDatabase;
  tournamentId: ID;
}) {
  const matchById = new Map(db.matches.map((match) => [match.id, match]));
  const entryById = new Map(db.tournamentEntries.map((entry) => [entry.id, entry]));
  const references = db.tournamentMatchReferences
    .filter(
      (reference) =>
        reference.tournamentId === tournamentId && STAGE_LABEL[reference.stage] !== undefined,
    )
    .sort(
      (a, b) =>
        (STAGE_RANK[a.stage] ?? 99) - (STAGE_RANK[b.stage] ?? 99) ||
        a.round - b.round ||
        (a.position ?? 0) - (b.position ?? 0),
    );
  if (references.length === 0) return null;

  const stages = [...new Set(references.map((reference) => reference.stage))];
  const nameOf = (reference: (typeof references)[number], side: "A" | "B"): string => {
    const entryId = reference.sideEntryIds?.[side] ?? null;
    if (entryId) return entryById.get(entryId)?.name ?? entryId;
    const slot = side === "A" ? reference.slotA : reference.slotB;
    if (slot.type === "entrant") return entryById.get(slot.entryId)?.name ?? slot.entryId;
    if (slot.type === "winner-of") return "Winner of a pending match";
    if (slot.type === "loser-of") return "Loser of a pending match";
    if (slot.type === "seed") return `Seed ${slot.seed}`;
    if (reference.byeEntryId && side === (reference.slotA.type === "empty" ? "A" : "B")) {
      return "Bye";
    }
    return "Empty slot";
  };

  return (
    <section className="card" aria-label="Bracket visualization">
      <div className="card-head spread">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Visualization</div>
          <h3 className="display card-title">Bracket map</h3>
        </div>
        <span className="chip">Read-only</span>
      </div>
      <div className="bracket-scroll">
        {stages.map((stage) => {
          const stageReferences = references.filter((reference) => reference.stage === stage);
          const rounds = [...new Set(stageReferences.map((reference) => reference.round))].sort((a, b) => a - b);
          return (
            <div className="bracket-stage" key={stage}>
              <div className="bracket-stage-title">{STAGE_LABEL[stage]}</div>
              <div className="bracket-rounds">
                {rounds.map((round) => (
                  <div className="bracket-round" key={`${stage}-${round}`}>
                    <div className="bracket-round-title">Round {round}</div>
                    {stageReferences
                      .filter((reference) => reference.round === round)
                      .map((reference) => {
                        const match = reference.matchId === null ? null : matchById.get(reference.matchId) ?? null;
                        let scoreA = 0;
                        let scoreB = 0;
                        for (const game of match?.games ?? []) {
                          scoreA += game.scoreA;
                          scoreB += game.scoreB;
                        }
                        const winnerSide = match?.winner ?? null;
                        return (
                          <div
                            className={`bracket-node ${match === null ? "pending" : ""}`}
                            key={reference.id}
                          >
                            <div className={`bracket-side ${winnerSide === "A" ? "winner" : ""}`}>
                              <span>{nameOf(reference, "A")}</span>
                              {match && <b>{scoreA}</b>}
                            </div>
                            <div className={`bracket-side ${winnerSide === "B" ? "winner" : ""}`}>
                              <span>{nameOf(reference, "B")}</span>
                              {match && <b>{scoreB}</b>}
                            </div>
                            <div className="bracket-node-meta">
                              <span>{reference.bracketLabel ?? `${stage} round ${round}`}</span>
                              <span>{match ? match.status.replace(/-/g, " ") : reference.byeEntryId ? "bye" : "pending"}</span>
                              {match?.resultKind !== undefined && match.resultKind !== "played" && (
                                <span>{match.resultKind}</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
