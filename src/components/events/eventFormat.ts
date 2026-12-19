import type {
  Event,
  EventAttendanceStatus,
  EventRegistrationStatus,
} from "../../domain/types";

export const EVENT_STATUS_LABEL: Record<Event["status"], string> = {
  planned: "Planned",
  active: "Active",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const EVENT_REGISTRATION_LABEL: Record<EventRegistrationStatus, string> = {
  confirmed: "Confirmed",
  waitlisted: "Waitlisted",
  offered: "Promotion offer",
  cancelled: "Cancelled",
  withdrawn: "Withdrawn",
};

export const EVENT_ATTENDANCE_LABEL: Record<EventAttendanceStatus, string> = {
  "not-recorded": "Not recorded",
  "checked-in": "Checked in",
  late: "Late",
  "no-show": "No-show",
  withdrawn: "Withdrawn",
};

export function formatEventDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

export function eventDateParts(date: string): { day: string; month: string } {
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
