/**
 * Working-day expansion of a leave request (CLIENT-SAFE, pure). The server is the source
 * of truth (it re-runs this with the employee's work week and holiday calendar); the
 * client uses the same function only for an instant preview.
 *
 * Rules (PITFALLS E3):
 * - Weekends (per the company work week) and the employee's public holidays are excluded.
 * - A single-day request may be a half day (first or second half).
 * - A multi-day request may start after lunch (`second_half`) and/or end before lunch
 *   (`first_half`); a half portion on a non-working day is rejected.
 * - A request that covers no working day is rejected.
 */
import type { DayPortion, LeaveDay } from "../schema";

export interface DayExpansionInput {
  startDate: string;
  endDate: string;
  startPortion: DayPortion;
  endPortion: DayPortion;
}

export interface DayCalendar {
  /** ISO weekdays that are working days (1 = Monday). */
  workWeek: readonly number[];
  /** Holiday date → name. */
  holidays: ReadonlyMap<string, string>;
}

export type ExcludedDay = { date: string; reason: "weekend" | "holiday"; name?: string };

export type DayExpansion =
  | { ok: true; days: LeaveDay[]; excluded: ExcludedDay[]; units: number; calendarDays: number }
  | { ok: false; error: string; field?: "startDate" | "endDate" | "startPortion" | "endPortion" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parse(d: string): Date {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function isoWeekdayOf(date: string): number {
  const wd = parse(date).getUTCDay();
  return wd === 0 ? 7 : wd;
}

export function addDays(date: string, n: number): string {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000);
}

export const MAX_REQUEST_CALENDAR_DAYS = 120;

export function expandLeaveDays(input: DayExpansionInput, cal: DayCalendar): DayExpansion {
  const { startDate, endDate } = input;
  if (!DATE_RE.test(startDate) || Number.isNaN(parse(startDate).getTime())) return { ok: false, error: "Choose a start date.", field: "startDate" };
  if (!DATE_RE.test(endDate) || Number.isNaN(parse(endDate).getTime())) return { ok: false, error: "Choose an end date.", field: "endDate" };
  if (endDate < startDate) return { ok: false, error: "The end date is before the start date.", field: "endDate" };
  const calendarDays = daysBetween(startDate, endDate) + 1;
  if (calendarDays > MAX_REQUEST_CALENDAR_DAYS) return { ok: false, error: `A single request can cover at most ${MAX_REQUEST_CALENDAR_DAYS} calendar days.`, field: "endDate" };

  const single = startDate === endDate;
  if (single) {
    if (input.startPortion !== input.endPortion) return { ok: false, error: "A single-day request has one portion.", field: "startPortion" };
  } else {
    if (input.startPortion === "first_half") return { ok: false, error: "A multi-day request can only start in the second half of its first day.", field: "startPortion" };
    if (input.endPortion === "second_half") return { ok: false, error: "A multi-day request can only end after the first half of its last day.", field: "endPortion" };
  }

  const days: LeaveDay[] = [];
  const excluded: ExcludedDay[] = [];
  for (const date of datesBetween(startDate, endDate)) {
    const holiday = cal.holidays.get(date);
    const weekend = !cal.workWeek.includes(isoWeekdayOf(date));
    let portion: DayPortion = "full";
    if (single) portion = input.startPortion;
    else if (date === startDate) portion = input.startPortion;
    else if (date === endDate) portion = input.endPortion;

    if (weekend || holiday) {
      if (portion !== "full") {
        const what = holiday ? `${holiday} (a holiday)` : "a weekend";
        return { ok: false, error: `A half day can’t fall on ${what}.`, field: date === startDate ? "startPortion" : "endPortion" };
      }
      excluded.push(holiday ? { date, reason: "holiday", name: holiday } : { date, reason: "weekend" });
      continue;
    }
    days.push({ date, units: portion === "full" ? 2 : 1, portion });
  }
  if (days.length === 0) return { ok: false, error: "These dates contain no working days, so no leave is needed.", field: "endDate" };
  const units = days.reduce((s, d) => s + d.units, 0);
  return { ok: true, days, excluded, units, calendarDays };
}

/** Split a set of leave days by calendar year (for year-scoped ledger postings). */
export function unitsByYear(days: readonly LeaveDay[]): Map<number, { units: number; firstDate: string }> {
  const out = new Map<number, { units: number; firstDate: string }>();
  for (const d of days) {
    const y = Number(d.date.slice(0, 4));
    const cur = out.get(y);
    if (cur) cur.units += d.units;
    else out.set(y, { units: d.units, firstDate: d.date });
  }
  return out;
}

/** Units of the given days that fall within [from, to]. */
export function unitsWithin(days: readonly LeaveDay[], from: string, to: string): number {
  return days.filter((d) => d.date >= from && d.date <= to).reduce((s, d) => s + d.units, 0);
}

/** Do two inclusive date ranges overlap? */
export function rangesOverlap(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

/**
 * Do two requests clash on any day? Half days on the same date clash only if they take
 * the same half (a morning and an afternoon half day may coexist).
 */
export function daysClash(a: readonly LeaveDay[], b: readonly LeaveDay[]): string | null {
  const byDate = new Map(a.map((d) => [d.date, d]));
  for (const d of b) {
    const o = byDate.get(d.date);
    if (!o) continue;
    if (o.portion === "full" || d.portion === "full" || o.portion === d.portion) return d.date;
  }
  return null;
}
