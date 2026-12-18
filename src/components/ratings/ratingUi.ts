import type { RatingApplicationKind } from "../../domain/types";
import type { LedgerEntryState } from "../../domain/projections/ratingLedger";

export const KIND_LABEL: Record<RatingApplicationKind, string> = {
  "initial-assessment": "Initial assessment",
  match: "Match rating",
  reversal: "Reversal",
  replay: "Replay",
};

export const STATE_LABEL: Record<LedgerEntryState, string> = {
  active: "Active",
  reversed: "Reversed",
  reversal: "Reversal",
};

export function formatTimestamp(iso: string | null): string {
  if (!iso) return "Not recorded";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString();
}

export function signed(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(3)}`;
}
