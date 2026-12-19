import type { ID, TournamentFormat, TournamentStage } from "../types";
import { firstRoundPairings } from "./formats";

/**
 * Pure, deterministic bracket blueprints (Addendum P-6, DE-1, C-1).
 *
 * A blueprint describes every bracket node in source-reference order. Nodes
 * are materialized only when both slots can be resolved, so a stored
 * `TournamentMatchReference` never points at a match that does not exist.
 * Byes are explicit blueprint nodes that advance an entrant without a match.
 */

export type BracketSlotPlan =
  | { kind: "entrant"; entryId: ID }
  | { kind: "winner-of"; nodeKey: string }
  | { kind: "loser-of"; nodeKey: string }
  | { kind: "empty" };

export interface BracketNodePlan {
  key: string;
  stage: TournamentStage;
  round: number;
  /** Position within the round, 0-based. */
  position: number;
  slotA: BracketSlotPlan;
  slotB: BracketSlotPlan;
  label: string;
  /** Extra materialization guard for conditional nodes. */
  condition?: "grand-final-reset";
}

export function bracketNodeKey(stage: TournamentStage, round: number, position: number): string {
  return `${stage}:${round}:${position}`;
}

interface PathSlot {
  key: string | null;
  winner: BracketSlotPlan;
  loser: BracketSlotPlan;
}

interface WinnersPath {
  nodes: BracketNodePlan[];
  rounds: PathSlot[][];
}

const EMPTY: BracketSlotPlan = { kind: "empty" };

/**
 * Winners-bracket tree. Seeds are the persisted strongest-first order.
 * Bracket size is the next power of two; byes go to the highest seeds through
 * the canonical slot order and never become played matches.
 */
function buildWinnersPath(
  orderedEntryIds: readonly ID[],
  stage: TournamentStage = "winners",
  labelPrefix = "Winners",
): WinnersPath {
  const nodes: BracketNodePlan[] = [];
  const rounds: PathSlot[][] = [];
  const pairings = firstRoundPairings(orderedEntryIds);
  const first: PathSlot[] = [];
  pairings.forEach((pairing, index) => {
    const a = pairing.slotA.entryId;
    const b = pairing.slotB.entryId;
    const key = bracketNodeKey(stage, 1, index);
    if (a !== null && b !== null) {
      nodes.push({
        key,
        stage,
        round: 1,
        position: index,
        slotA: { kind: "entrant", entryId: a },
        slotB: { kind: "entrant", entryId: b },
        label: `${labelPrefix} round 1`,
      });
      first.push({ key, winner: { kind: "winner-of", nodeKey: key }, loser: { kind: "loser-of", nodeKey: key } });
    } else if (a !== null || b !== null) {
      const entryId = (a ?? b)!;
      nodes.push({
        key,
        stage,
        round: 1,
        position: index,
        slotA: { kind: "entrant", entryId },
        slotB: EMPTY,
        label: `${labelPrefix} round 1 bye`,
      });
      first.push({ key, winner: { kind: "entrant", entryId }, loser: EMPTY });
    } else {
      first.push({ key: null, winner: EMPTY, loser: EMPTY });
    }
  });
  rounds.push(first);

  let round = 2;
  while (rounds[rounds.length - 1].length > 1) {
    const previous = rounds[rounds.length - 1];
    const current: PathSlot[] = [];
    for (let index = 0; index < previous.length; index += 2) {
      const left = previous[index];
      const right = previous[index + 1] ?? { key: null, winner: EMPTY, loser: EMPTY };
      const position = index / 2;
      if (left.winner.kind === "empty" && right.winner.kind === "empty") {
        current.push({ key: null, winner: EMPTY, loser: EMPTY });
        continue;
      }
      const key = bracketNodeKey(stage, round, position);
      if (left.winner.kind === "empty" || right.winner.kind === "empty") {
        const other = left.winner.kind === "empty" ? right.winner : left.winner;
        if (other.kind === "entrant") {
          nodes.push({
            key,
            stage,
            round,
            position,
            slotA: other,
            slotB: EMPTY,
            label: `${labelPrefix} round ${round} bye`,
          });
          current.push({ key, winner: other, loser: EMPTY });
          continue;
        }
      }
      nodes.push({
        key,
        stage,
        round,
        position,
        slotA: left.winner,
        slotB: right.winner,
        label: `${labelPrefix} round ${round}`,
      });
      current.push({ key, winner: { kind: "winner-of", nodeKey: key }, loser: { kind: "loser-of", nodeKey: key } });
    }
    rounds.push(current);
    round += 1;
  }
  return { nodes, rounds };
}

/** Single-elimination blueprint (also used for the consolation path). */
export function planSingleElimination(
  orderedEntryIds: readonly ID[],
  stage: TournamentStage = "winners",
  labelPrefix = "Winners",
): BracketNodePlan[] {
  if (orderedEntryIds.length < 2) return [];
  return buildWinnersPath(orderedEntryIds, stage, labelPrefix).nodes;
}

/** Consolation is a single-elimination path by loss (C-1). */
export function planConsolation(orderedEntryIds: readonly ID[]): BracketNodePlan[] {
  return planSingleElimination(orderedEntryIds, "consolation", "Consolation");
}

/**
 * Double-elimination blueprint: winners path, losers path, Grand Final and the
 * mandatory conditional Grand Final Reset (DE-1). Losers-bracket drop-ins pair
 * the previous losers winners against the winners-bracket losers in reverse
 * order, the standard cross that avoids immediate rematches.
 */
export function planDoubleElimination(orderedEntryIds: readonly ID[]): BracketNodePlan[] {
  if (orderedEntryIds.length < 2) return [];
  const winners = buildWinnersPath(orderedEntryIds);
  const nodes: BracketNodePlan[] = [...winners.nodes];
  const rounds = winners.rounds;
  const roundCount = rounds.length;

  // Losers round 1: pair the losers of winners round 1.
  let losersPrevious: BracketSlotPlan[] = [];
  const wbFirst = rounds[0];
  for (let index = 0; index < wbFirst.length; index += 2) {
    const slotA = wbFirst[index].loser;
    const slotB = wbFirst[index + 1]?.loser ?? EMPTY;
    const position = index / 2;
    if (slotA.kind === "empty" && slotB.kind === "empty") {
      losersPrevious.push(EMPTY);
      continue;
    }
    const key = bracketNodeKey("losers", 1, position);
    nodes.push({
      key,
      stage: "losers",
      round: 1,
      position,
      slotA,
      slotB,
      label: "Losers round 1",
    });
    losersPrevious.push({ kind: "winner-of", nodeKey: key });
  }

  let losersRound = 2;
  for (let winnersRound = 2; winnersRound <= roundCount; winnersRound += 1) {
    const wbLosers = rounds[winnersRound - 1].map((slot) => slot.loser);
    const count = wbLosers.length;
    const dropped: BracketSlotPlan[] = [];
    for (let index = 0; index < count; index += 1) {
      const slotA = losersPrevious[index] ?? EMPTY;
      const slotB = wbLosers[count - 1 - index] ?? EMPTY;
      if (slotA.kind === "empty" && slotB.kind === "empty") {
        dropped.push(EMPTY);
        continue;
      }
      const key = bracketNodeKey("losers", losersRound, index);
      nodes.push({
        key,
        stage: "losers",
        round: losersRound,
        position: index,
        slotA,
        slotB,
        label: `Losers round ${losersRound}`,
      });
      dropped.push({ kind: "winner-of", nodeKey: key });
    }
    losersPrevious = dropped;
    losersRound += 1;

    if (winnersRound < roundCount) {
      const consolidated: BracketSlotPlan[] = [];
      for (let index = 0; index < losersPrevious.length; index += 2) {
        const slotA = losersPrevious[index];
        const slotB = losersPrevious[index + 1] ?? EMPTY;
        if (slotA.kind === "empty" && slotB.kind === "empty") {
          consolidated.push(EMPTY);
          continue;
        }
        const key = bracketNodeKey("losers", losersRound, index / 2);
        nodes.push({
          key,
          stage: "losers",
          round: losersRound,
          position: index / 2,
          slotA,
          slotB,
          label: `Losers round ${losersRound}`,
        });
        consolidated.push({ kind: "winner-of", nodeKey: key });
      }
      losersPrevious = consolidated;
      losersRound += 1;
    }
  }

  const winnersFinal = rounds[roundCount - 1][0];
  const losersFinalWinner = losersPrevious[0] ?? EMPTY;
  const grandFinalKey = bracketNodeKey("final", 1, 0);
  nodes.push({
    key: grandFinalKey,
    stage: "final",
    round: 1,
    position: 0,
    slotA: winnersFinal.winner,
    slotB: roundCount === 1 ? winnersFinal.loser : losersFinalWinner,
    label: "Grand Final",
  });
  nodes.push({
    key: bracketNodeKey("grand-final-reset", 1, 0),
    stage: "grand-final-reset",
    round: 1,
    position: 0,
    slotA: { kind: "winner-of", nodeKey: grandFinalKey },
    slotB: { kind: "loser-of", nodeKey: grandFinalKey },
    label: "Grand Final Reset",
    condition: "grand-final-reset",
  });
  return nodes;
}

/** Chooses the bracket blueprint for a tournament format. */
export function planTournamentBracket(
  format: TournamentFormat,
  orderedEntryIds: readonly ID[],
): BracketNodePlan[] {
  if (format === "double-elimination") return planDoubleElimination(orderedEntryIds);
  if (format === "consolation") return planConsolation(orderedEntryIds);
  if (format === "single-elimination") return planSingleElimination(orderedEntryIds);
  // Round Robin, Pool Play (until a championship stage is configured) and Swiss
  // are not bracket formats; consolation is added separately when enabled.
  return [];
}
