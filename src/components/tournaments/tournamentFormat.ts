import type { Tournament, TournamentEntryMode, TournamentFormat } from "../../domain/types";

export const TOURNAMENT_STATUS_LABEL: Record<Tournament["status"], string> = {
  draft: "Draft",
  "in-progress": "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const TOURNAMENT_FORMAT_LABEL: Record<TournamentFormat, string> = {
  "round-robin": "Round robin",
  swiss: "Swiss",
  "pool-play": "Pool play",
  "single-elimination": "Single elimination",
  "double-elimination": "Double elimination",
  consolation: "Consolation",
};

export const ENTRY_MODE_LABEL: Record<TournamentEntryMode, string> = {
  singles: "Singles entries",
  "fixed-doubles": "Fixed doubles teams",
};

export function formatTournamentDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

export function tournamentDateParts(date: string): { day: string; month: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return { day: "–", month: "" };
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(parsed.getTime())) return { day: "–", month: "" };
  return {
    day: String(parsed.getDate()),
    month: parsed.toLocaleDateString(undefined, { month: "short" }).toUpperCase(),
  };
}

export function formatTimestamp(iso: string | null): string {
  if (!iso) return "Not recorded";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
}
