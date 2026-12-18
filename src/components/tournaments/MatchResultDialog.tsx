import { useState, type FormEvent } from "react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { recordMatchResult } from "../../domain/commands/matches";
import type { Match } from "../../domain/types";
import Dialog from "../Dialog";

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

interface GameInput {
  scoreA: string;
  scoreB: string;
}

/**
 * Records a final result for a scheduled tournament match. Scores are
 * validated against the match's own stored scoring configuration; the command
 * enforces legality and protection of existing results.
 */
export default function MatchResultDialog({
  match,
  runCommand,
  onClose,
}: {
  match: Match;
  runCommand: RunCommand;
  onClose: () => void;
}) {
  const [games, setGames] = useState<GameInput[]>([{ scoreA: "", scoreB: "" }]);
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const setGame = (index: number, patch: Partial<GameInput>) => {
    setGames((current) => current.map((game, i) => (i === index ? { ...game, ...patch } : game)));
  };

  const submit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    const outcome = runCommand((current) =>
      recordMatchResult(
        current,
        {
          matchId: match.id,
          games: games.map((game) => ({ scoreA: Number(game.scoreA), scoreB: Number(game.scoreB) })),
        },
        createCommandContext(),
      ),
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
  };

  return (
    <Dialog open onClose={onClose} eyebrow="Match result" title={`${match.sides.A.label} vs ${match.sides.B.label}`}>
      <form onSubmit={submit} noValidate>
        <dl className="kv-list">
          <div><dt>Target score</dt><dd>{match.scoring.targetScore}</dd></div>
          <div><dt>Win by two</dt><dd>{match.scoring.winByTwo ? "Yes" : "No"}</dd></div>
          <div><dt>Best of</dt><dd>{match.scoring.bestOf}</dd></div>
        </dl>

        {games.map((game, index) => (
          <div className="field-grid" key={index}>
            <div className="field">
              <label htmlFor={`game-a-${index}`}>{match.sides.A.label}</label>
              <input
                id={`game-a-${index}`}
                type="number"
                min={0}
                step={1}
                value={game.scoreA}
                onChange={(event) => setGame(index, { scoreA: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`game-b-${index}`}>{match.sides.B.label}</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  id={`game-b-${index}`}
                  type="number"
                  min={0}
                  step={1}
                  value={game.scoreB}
                  onChange={(event) => setGame(index, { scoreB: event.target.value })}
                  style={{ flex: 1 }}
                />
                {games.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost sm"
                    onClick={() => setGames((current) => current.filter((_, i) => i !== index))}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
            <span className="muted" style={{ gridColumn: "1 / -1", fontSize: 12.5, fontWeight: 700 }}>
              Game {index + 1}
            </span>
          </div>
        ))}

        {games.length < match.scoring.bestOf && (
          <button
            type="button"
            className="btn btn-ghost sm"
            onClick={() => setGames((current) => [...current, { scoreA: "", scoreB: "" }])}
          >
            Add game
          </button>
        )}

        <p className="muted module-note">
          Enter the final score of each played game. Only a scheduled match can receive its first result; correction
          policy is not approved (§18.9). No rating is applied.
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save result</button>
        </div>
      </form>
    </Dialog>
  );
}
