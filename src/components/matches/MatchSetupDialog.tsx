import { useState, type FormEvent } from "react";
import { Play } from "lucide-react";
import { createCommandContext } from "../../app/commandContext";
import type { RunCommand } from "../../app/executeCommand";
import type { CommandIssue } from "../../domain/commands/result";
import { createAndStartMatch } from "../../domain/commands/matches";
import type { ClubDatabase, MatchFormat, ScoringConfig, SideId } from "../../domain/types";
import Dialog from "../Dialog";
import { Issues } from "./matchUi";
import { issuesFrom } from "./matchOutcome";

function playerOptions(db: ClubDatabase, exclude: string[]) {
  return db.players
    .filter((player) => player.status === "active" && !exclude.includes(player.id))
    .slice()
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/**
 * Creates and starts one match atomically through a single composite command.
 * Target score, best-of and win-by-two are required choices: PRD §18.3 leaves
 * their defaults undecided, so nothing is pre-filled.
 */
export default function MatchSetupDialog({
  db,
  runCommand,
  onClose,
  onOpenMatch,
}: {
  db: ClubDatabase;
  runCommand: RunCommand;
  onClose: () => void;
  onOpenMatch: (matchId: string) => void;
}) {
  const [format, setFormat] = useState<MatchFormat>("doubles");
  const [a1, setA1] = useState("");
  const [a2, setA2] = useState("");
  const [b1, setB1] = useState("");
  const [b2, setB2] = useState("");
  const [target, setTarget] = useState("");
  const [bestOf, setBestOf] = useState("");
  const [winByTwo, setWinByTwo] = useState<"" | "yes" | "no">("");
  const [firstServer, setFirstServer] = useState<SideId>("A");
  const [issues, setIssues] = useState<CommandIssue[]>([]);

  const activePlayers = db.players.filter((player) => player.status === "active");
  const needed = format === "doubles" ? 4 : 2;
  const hasEnoughPlayers = activePlayers.length >= needed;
  const sideA = format === "doubles" ? [a1, a2] : [a1];
  const sideB = format === "doubles" ? [b1, b2] : [b1];
  const allChosen = [...sideA, ...sideB].every(Boolean);

  const select = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    exclude: string[],
  ) => (
    <div className="field" style={{ marginTop: 10 }}>
      <label>{label}</label>
      <select value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>
        <option value="">Choose player</option>
        {playerOptions(db, exclude).map((player) => (
          <option key={player.id} value={player.id}>
            {player.fullName} · {player.rating.toFixed(2)}
          </option>
        ))}
      </select>
    </div>
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const local: CommandIssue[] = [];
    if (!allChosen) local.push({ path: "players", message: "Choose every player for both sides." });
    if (!target.trim()) local.push({ path: "scoring.targetScore", message: "Enter the target score." });
    if (!bestOf.trim()) local.push({ path: "scoring.bestOf", message: "Enter the best-of setting." });
    if (winByTwo === "") local.push({ path: "scoring.winByTwo", message: "Choose whether games must be won by two." });
    if (local.length > 0) {
      setIssues(local);
      return;
    }
    const scoring: ScoringConfig = {
      mode: "side-out",
      targetScore: Number(target),
      winByTwo: winByTwo === "yes",
      bestOf: Number(bestOf),
    };
    const outcome = runCommand((current) =>
      createAndStartMatch(
        current,
        { format, sideA, sideB, scoring, firstServer },
        createCommandContext(),
      ),
    );
    if (outcome.status === "saved") {
      onOpenMatch(outcome.value);
      onClose();
      return;
    }
    setIssues(issuesFrom(outcome));
  };

  return (
    <Dialog open onClose={onClose} eyebrow="New match" title="Record a match">
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label>Format</label>
          <div className="seg" role="tablist" aria-label="Match format">
            <button type="button" className={format === "doubles" ? "active" : ""} onClick={() => setFormat("doubles")}>
              Doubles
            </button>
            <button type="button" className={format === "singles" ? "active" : ""} onClick={() => setFormat("singles")}>
              Singles
            </button>
          </div>
        </div>

        {!hasEnoughPlayers ? (
          <p className="dialog-text">
            This match needs {needed} active players. Add or reactivate players in the Players module first.
          </p>
        ) : (
          <>
            <div className="field-grid">
              <div>
                <div className="eyebrow" style={{ marginTop: 14 }}>Side A</div>
                {select("Side A player 1", a1, setA1, [a2, b1, b2])}
                {format === "doubles" && select("Side A player 2", a2, setA2, [a1, b1, b2])}
              </div>
              <div>
                <div className="eyebrow" style={{ marginTop: 14 }}>Side B</div>
                {select("Side B player 1", b1, setB1, [a1, a2, b2])}
                {format === "doubles" && select("Side B player 2", b2, setB2, [a1, a2, b1])}
              </div>
            </div>

            <div className="field-grid">
              <div className="field">
                <label htmlFor="match-target">Target score</label>
                <input id="match-target" type="number" min={1} step={1} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="Required" />
              </div>
              <div className="field">
                <label htmlFor="match-best-of">Best of</label>
                <input id="match-best-of" type="number" min={1} step={2} value={bestOf} onChange={(e) => setBestOf(e.target.value)} placeholder="Odd number" />
              </div>
            </div>

            <div className="field-grid">
              <div className="field">
                <label htmlFor="match-win-by-two">Win by two</label>
                <select id="match-win-by-two" value={winByTwo} onChange={(e) => setWinByTwo(e.target.value as typeof winByTwo)}>
                  <option value="">Choose…</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="match-first-server">First serve</label>
                <select id="match-first-server" value={firstServer} onChange={(e) => setFirstServer(e.target.value as SideId)}>
                  <option value="A">Side A</option>
                  <option value="B">Side B</option>
                </select>
              </div>
            </div>
          </>
        )}

        <p className="muted module-note">
          Traditional side-out scoring only. No rating is calculated or applied in this milestone.
        </p>
        <Issues issues={issues} />
        <div className="dialog-actions">
          <span className="dialog-spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!hasEnoughPlayers}>
            <Play size={15} /> Start match
          </button>
        </div>
      </form>
    </Dialog>
  );
}
