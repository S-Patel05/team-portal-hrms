/**
 * Reminder time rules (ME-04), pure and CLIENT-SAFE. Every reminder is a series evaluated in the
 * owner's own IANA zone: an anchor date, a wall time and a repeat rule. Occurrences are computed
 * from wall time, never by adding 24 hours, so "every day at 9:00 AM" stays at 9:00 AM in New York
 * across the March and November daylight-saving changes (and zones without daylight saving are unaffected).
 */
import { addDaysToDate, isoWeekday, localDate, localTime, todayIn, zonedInstant, type HHmm, type IsoDate } from "@/platform/time";
import { fmtClock, fmtListDay } from "@/platform/time/display";
import type { LaterChoice, RepeatRule } from "./constants";

export interface Series {
  anchorDate: IsoDate;
  localTime: HHmm;
  repeat: RepeatRule;
  timezone: string;
}

/** "09:00:00" (Postgres `time`) or "9:00" → "09:00". */
export function hhmm(t: string): HHmm {
  const m = /^(\d{1,2}):(\d{2})/.exec(t.trim());
  if (!m) throw new Error(`Invalid time "${t}"`);
  return `${m[1]!.padStart(2, "0")}:${m[2]}`;
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** The anchor's day of month in another month, clamped to that month's last day (31 → 30, 28 or 29). */
function monthlyDate(anchor: IsoDate, year: number, month1: number): IsoDate {
  const day = Number(anchor.slice(8, 10));
  const d = Math.min(day, daysInMonth(year, month1));
  return `${year}-${String(month1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * The instant of a wall-clock time in a zone. A time that does not exist (2:30 AM on the March
 * change in New York) moves forward to the same minutes past the next hour; a time that happens
 * twice (1:30 AM in November) is the first of the two.
 */
export function wallInstant(date: IsoDate, time: HHmm, tz: string): Date {
  const at = zonedInstant(date, time, tz);
  // TZDate resolves gaps already; make sure the wall clock we landed on is not before the asked time.
  if (localDate(at, tz) === date && localTime(at, tz) < time) return new Date(at.getTime() + 3_600_000);
  return at;
}

/** True when the calendar date matches the rule (anchor dates before the series starts never match). */
function dateMatches(s: Series, date: IsoDate): boolean {
  if (date < s.anchorDate) return false;
  switch (s.repeat) {
    case "none":
      return date === s.anchorDate;
    case "daily":
      return true;
    case "weekdays":
      return isoWeekday(date) <= 5;
    case "weekly":
      return isoWeekday(date) === isoWeekday(s.anchorDate);
    case "monthly": {
      const [y, m] = date.split("-").map(Number) as [number, number];
      return monthlyDate(s.anchorDate, y, m) === date;
    }
  }
}

/**
 * The first occurrence of the series strictly after `after` (or at/after it with `inclusive`).
 * Null when a one-off reminder's only occurrence is already past.
 */
export function nextOccurrence(s: Series, after: Date, opts: { inclusive?: boolean } = {}): Date | null {
  const passes = (at: Date) => (opts.inclusive ? at.getTime() >= after.getTime() : at.getTime() > after.getTime());
  if (s.repeat === "none") {
    const at = wallInstant(s.anchorDate, s.localTime, s.timezone);
    return passes(at) ? at : null;
  }
  // Start a day early: "after" in UTC can be the previous local day in the owner's zone.
  const fromLocal = addDaysToDate(localDate(after, s.timezone), -1);
  let date = fromLocal > s.anchorDate ? fromLocal : s.anchorDate;
  // Monthly can skip up to ~31 days per step; 800 days covers every rule with room to spare.
  for (let i = 0; i < 800; i++) {
    if (dateMatches(s, date)) {
      const at = wallInstant(date, s.localTime, s.timezone);
      if (passes(at)) return at;
    }
    date = addDaysToDate(date, 1);
  }
  return null;
}

/** When "Remind me later" fires again, from `now`, in the owner's zone. */
export function laterTarget(choice: LaterChoice, now: Date, tz: string): Date {
  if (choice === "10m") return new Date(now.getTime() + 10 * 60_000);
  if (choice === "1h") return new Date(now.getTime() + 60 * 60_000);
  return wallInstant(addDaysToDate(todayIn(tz, now), 1), "09:00", tz);
}

/** "Today, 3:00 PM" · "Tomorrow, 9:00 AM" · "Fri 27 Nov, 3:00 PM" in the owner's zone. */
export function describeWhen(at: Date, tz: string, now: Date = new Date()): string {
  const today = todayIn(tz, now);
  const day = localDate(at, tz);
  const clock = fmtClock(at, tz);
  if (day === today) return `Today, ${clock}`;
  if (day === addDaysToDate(today, 1)) return `Tomorrow, ${clock}`;
  if (day === addDaysToDate(today, -1)) return `Yesterday, ${clock}`;
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return `${fmtListDay(at, tz)}${sameYear ? "" : ` ${day.slice(0, 4)}`}, ${clock}`;
}

/** "Due today" · "Due tomorrow" · "Due Fri 27 Nov" · "2 days late" for a to-do. */
export function describeDue(dueDate: IsoDate, dueTime: HHmm | null, tz: string, now: Date = new Date()): { text: string; late: boolean } {
  const today = todayIn(tz, now);
  const at = wallInstant(dueDate, dueTime ?? "23:59", tz);
  const clock = dueTime ? `, ${fmtClock(at, tz)}` : "";
  if (dueDate < today) {
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000);
    return { text: days === 1 ? "1 day late" : `${days} days late`, late: true };
  }
  if (dueDate === today) return { text: `Due today${clock}`, late: dueTime ? at.getTime() < now.getTime() : false };
  if (dueDate === addDaysToDate(today, 1)) return { text: `Due tomorrow${clock}`, late: false };
  return { text: `Due ${fmtListDay(at, tz)}${clock}`, late: false };
}
