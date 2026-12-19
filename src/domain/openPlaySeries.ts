import type { LocalDate, OpenPlaySeries, RecurrencePattern } from "./types";

/**
 * Pure local-calendar recurrence calculation (Addendum §18.12, RC-1).
 *
 * Dates are local calendar dates (`YYYY-MM-DD`), never UTC instants, so a
 * series anchored on a weekday stays on that weekday across daylight-saving
 * changes. The caller supplies "today" so generation is deterministic.
 */

export const SERIES_HORIZON_DAYS = 56;

export interface DateParts {
  year: number;
  month: number; // 1-12
  day: number;
}

export function parseLocalDate(value: LocalDate): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(year, month - 1, day);
  if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return null;
  return { year, month, day };
}

export function formatLocalDate(parts: DateParts): LocalDate {
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function addCalendarDays(date: LocalDate, days: number): LocalDate {
  const parts = parseLocalDate(date);
  if (!parts) throw new Error(`Invalid local date "${date}".`);
  const shifted = new Date(parts.year, parts.month - 1, parts.day + days);
  return formatLocalDate({
    year: shifted.getFullYear(),
    month: shifted.getMonth() + 1,
    day: shifted.getDate(),
  });
}

/** 0 = Sunday … 6 = Saturday for a local calendar date. */
export function weekdayOf(date: LocalDate): number {
  const parts = parseLocalDate(date);
  if (!parts) throw new Error(`Invalid local date "${date}".`);
  return new Date(parts.year, parts.month - 1, parts.day).getDay();
}

export function compareLocalDates(a: LocalDate, b: LocalDate): number {
  return a.localeCompare(b);
}

/** Days from `from` to `to`, positive when `to` is later. */
export function calendarDayDifference(from: LocalDate, to: LocalDate): number {
  const a = parseLocalDate(from);
  const b = parseLocalDate(to);
  if (!a || !b) throw new Error("Invalid local date.");
  const ms = new Date(b.year, b.month - 1, b.day).getTime() - new Date(a.year, a.month - 1, a.day).getTime();
  return Math.round(ms / 86_400_000);
}

/** True when the local date is a recurrence date for the series. */
export function isOccurrenceDate(
  series: Pick<OpenPlaySeries, "pattern" | "anchorDate" | "weekdays">,
  date: LocalDate,
): boolean {
  if (compareLocalDates(date, series.anchorDate) < 0) return false;
  const weekday = weekdayOf(date);
  switch (series.pattern) {
    case "daily":
      return true;
    case "weekly":
      return weekday === weekdayOf(series.anchorDate);
    case "selected-weekdays":
      return series.weekdays.includes(weekday);
    case "every-two-weeks":
      return weekday === weekdayOf(series.anchorDate) && calendarDayDifference(series.anchorDate, date) % 14 === 0;
    case "monthly": {
      const anchor = parseLocalDate(series.anchorDate);
      const candidate = parseLocalDate(date);
      if (!anchor || !candidate) return false;
      return candidate.day === Math.min(anchor.day, daysInMonth(candidate.year, candidate.month));
    }
    default:
      return false;
  }
}

/**
 * Recurrence dates inside the rolling window `[fromDate, fromDate + horizon]`.
 * The caller filters out occurrences that already started before "now".
 */
export function occurrenceDatesInWindow(
  series: Pick<OpenPlaySeries, "pattern" | "anchorDate" | "weekdays">,
  fromDate: LocalDate,
  horizonDays: number = SERIES_HORIZON_DAYS,
): LocalDate[] {
  const dates: LocalDate[] = [];
  for (let offset = 0; offset <= horizonDays; offset += 1) {
    const date = addCalendarDays(fromDate, offset);
    if (isOccurrenceDate(series, date)) dates.push(date);
  }
  return dates;
}

/** Idempotency key: one occurrence per series, local date and start time. */
export function occurrenceKey(seriesId: string, date: LocalDate, startTime: string): string {
  return `${seriesId}|${date}|${startTime}`;
}

export const RECURRENCE_PATTERNS: readonly RecurrencePattern[] = [
  "daily",
  "weekly",
  "selected-weekdays",
  "every-two-weeks",
  "monthly",
];

export function recurrenceLabel(pattern: RecurrencePattern): string {
  switch (pattern) {
    case "daily":
      return "Daily";
    case "weekly":
      return "Weekly";
    case "selected-weekdays":
      return "Selected weekdays";
    case "every-two-weeks":
      return "Every two weeks";
    case "monthly":
      return "Monthly";
    default:
      return pattern;
  }
}

/** Local date of an instant in the device's timezone. */
export function localDateOf(iso: string): LocalDate {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) throw new Error(`Invalid timestamp "${iso}".`);
  return formatLocalDate({
    year: instant.getFullYear(),
    month: instant.getMonth() + 1,
    day: instant.getDate(),
  });
}
