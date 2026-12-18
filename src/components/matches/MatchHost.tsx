import type { RunCommand } from "../../app/executeCommand";
import type { ClubDatabase } from "../../domain/types";
import LiveMatchView from "./LiveMatchView";

/**
 * Shared host for the authoritative live match view. Dashboard and Open Play
 * both use it so scoring behavior stays in one place (the M4 engine + view).
 */
export default function MatchHost({
  db,
  matchId,
  runCommand,
  onExit,
}: {
  db: ClubDatabase;
  matchId: string;
  runCommand: RunCommand;
  onExit: () => void;
}) {
  return <LiveMatchView db={db} matchId={matchId} runCommand={runCommand} onExit={onExit} />;
}
