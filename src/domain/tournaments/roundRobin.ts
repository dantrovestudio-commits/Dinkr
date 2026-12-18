/**
 * Deterministic round-robin fixtures using the circle method (PRD §10.5).
 *
 * Every entrant plays every other entrant exactly once, each round contains
 * each entrant at most once, and an odd roster gets exactly one BYE per round
 * (and one BYE per entrant across the tournament). The BYE is explicit and is
 * never turned into a fake match.
 */

export interface RoundRobinRound<T> {
  round: number;
  matches: Array<[T, T]>;
  bye: T | null;
}

export function buildRoundRobinRounds<T>(entries: readonly T[]): RoundRobinRound<T>[] {
  if (entries.length < 2) return [];

  const rotation: Array<T | null> = [...entries];
  if (rotation.length % 2 === 1) rotation.push(null);
  const size = rotation.length;
  const rounds: RoundRobinRound<T>[] = [];

  for (let roundIndex = 0; roundIndex < size - 1; roundIndex += 1) {
    const matches: Array<[T, T]> = [];
    let bye: T | null = null;
    for (let position = 0; position < size / 2; position += 1) {
      const first = rotation[position];
      const second = rotation[size - 1 - position];
      if (first === null && second === null) continue;
      if (first === null) bye = second;
      else if (second === null) bye = first;
      else matches.push([first, second]);
    }
    rounds.push({ round: roundIndex + 1, matches, bye });

    // Keep the first position fixed; rotate the rest clockwise.
    const fixed = rotation[0];
    const rest = rotation.slice(1);
    rest.unshift(rest.pop()!);
    rotation.splice(0, rotation.length, fixed, ...rest);
  }

  return rounds;
}
