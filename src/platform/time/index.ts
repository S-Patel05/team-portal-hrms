import { TZDate } from "@date-fns/tz";
import { addDays, addMinutes, differenceInMinutes, format as fmt, parseISO } from "date-fns";

/**
 * Time helpers. Instants are `Date` (UTC, `timestamptz`); business days are ISO date
 * strings "YYYY-MM-DD" computed in an explicit IANA zone (`date` columns). Never derive a
 * business day from UTC. Which zones the company works in is org configuration
 * (`@/platform/region`), never a constant here. Zones with DST move their offset twice a year;
 * everything below resolves offsets from the tz database at evaluation time.
 */

export type IsoDate = string; // YYYY-MM-DD
export type HHmm = string; // "09:00"

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function assertIsoDate(d: string): IsoDate {
  if (!DATE_RE.test(d) || Number.isNaN(parseISO(d).getTime())) throw new Error(`Invalid ISO date "${d}"`);
  return d;
}

function parseHHmm(t: HHmm): { h: number; m: number } {
  const match = TIME_RE.exec(t);
  if (!match) throw new Error(`Invalid time "${t}" (expected HH:mm)`);
  return { h: Number(match[1]), m: Number(match[2]) };
}

/** The wall-clock view of an instant in a zone. */
export function inZone(instant: Date | number, tz: string): TZDate {
  return new TZDate(typeof instant === "number" ? instant : instant.getTime(), tz);
}

/** Local calendar date ("YYYY-MM-DD") of an instant in a zone. */
export function localDate(instant: Date | number, tz: string): IsoDate {
  return fmt(inZone(instant, tz), "yyyy-MM-dd");
}

/** Local wall time "HH:mm" of an instant in a zone. */
export function localTime(instant: Date | number, tz: string): HHmm {
  return fmt(inZone(instant, tz), "HH:mm");
}

export function todayIn(tz: string, now: Date = new Date()): IsoDate {
  return localDate(now, tz);
}

/** Instant for a wall-clock date + time in a zone (DST-correct). */
export function zonedInstant(date: IsoDate, time: HHmm, tz: string): Date {
  assertIsoDate(date);
  const { h, m } = parseHHmm(time);
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(new TZDate(y, mo - 1, d, h, m, 0, 0, tz).getTime());
}

export function addDaysToDate(date: IsoDate, days: number): IsoDate {
  return fmt(addDays(parseISO(assertIsoDate(date)), days), "yyyy-MM-dd");
}

/** ISO weekday 1 (Mon) .. 7 (Sun) of a calendar date. */
export function isoWeekday(date: IsoDate): number {
  const day = parseISO(assertIsoDate(date)).getDay();
  return day === 0 ? 7 : day;
}

export function formatInZone(instant: Date | number, tz: string, pattern = "d MMM yyyy, h:mm a"): string {
  return fmt(inZone(instant, tz), pattern);
}

/**
 * Common names for zones whose en-US short name is only a GMT offset ("GMT+5"). Zones with a
 * DST switch are left to Intl (EST/EDT, GMT/BST …), which knows which half of the year it is.
 */
const FIXED_ABBREVIATIONS: Record<string, string> = {
  "Asia/Karachi": "PKT",
  "Asia/Kolkata": "IST",
  "Asia/Calcutta": "IST",
  "Asia/Dhaka": "BST",
  "Asia/Manila": "PHT",
  "Asia/Singapore": "SGT",
  "Asia/Dubai": "GST",
  "Asia/Tokyo": "JST",
  "Africa/Lagos": "WAT",
  "Africa/Nairobi": "EAT",
  "Africa/Johannesburg": "SAST",
};

/** Short zone label, e.g. "EST"/"EDT", "IST", "PKT". */
export function zoneAbbreviation(tz: string, at: Date = new Date()): string {
  const fixed = FIXED_ABBREVIATIONS[tz];
  if (fixed) return fixed;
  const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? tz;
}

/** UTC offset in minutes of a zone at an instant (e.g. +330 for Asia/Kolkata, -240/-300 for America/New_York). */
export function zoneOffsetMinutes(tz: string, at: Date = new Date()): number {
  return -inZone(at, tz).getTimezoneOffset();
}

// ---------------------------------------------------------------- shifts / work dates

export interface ShiftDefinition {
  /** IANA anchor zone of the shift. */
  timezone: string;
  /** Local start time "HH:mm" in the anchor zone. */
  start: HHmm;
  /** Local end time; if <= start the shift crosses midnight. */
  end: HHmm;
}

export interface ShiftWindow {
  workDate: IsoDate;
  start: Date;
  end: Date;
  crossesMidnight: boolean;
  durationMinutes: number;
}

export function shiftWindow(workDate: IsoDate, shift: ShiftDefinition): ShiftWindow {
  const start = zonedInstant(workDate, shift.start, shift.timezone);
  const crossesMidnight = shift.end <= shift.start;
  const endDate = crossesMidnight ? addDaysToDate(workDate, 1) : workDate;
  const end = zonedInstant(endDate, shift.end, shift.timezone);
  return { workDate, start, end, crossesMidnight, durationMinutes: differenceInMinutes(end, start) };
}

/**
 * The work date an instant belongs to for a shift: the shift occurrence whose window,
 * widened by `earlyMinutes` before start and `lateMinutes` after end, contains the
 * instant. A 21:00–06:00 night shift credits a 02:00 punch to the previous day's work date.
 * Falls back to the most recent occurrence that started before the instant.
 */
export function workDateFor(
  instant: Date,
  shift: ShiftDefinition,
  opts: { earlyMinutes?: number; lateMinutes?: number } = {},
): IsoDate {
  const early = opts.earlyMinutes ?? 240;
  const late = opts.lateMinutes ?? 360;
  const local = localDate(instant, shift.timezone);
  const candidates = [addDaysToDate(local, -1), local, addDaysToDate(local, 1)];
  for (const d of candidates) {
    const w = shiftWindow(d, shift);
    if (instant >= addMinutes(w.start, -early) && instant <= addMinutes(w.end, late)) {
      // Prefer the later occurrence only if the earlier one has fully ended (+late).
      return d;
    }
  }
  const started = candidates.filter((d) => shiftWindow(d, shift).start <= instant);
  return started.length ? started[started.length - 1] : local;
}

/** Calendar-day work date for employees without a shift: local date in their zone. */
export function calendarWorkDate(instant: Date, tz: string): IsoDate {
  return localDate(instant, tz);
}

// ---------------------------------------------------------------- working days

export interface WorkCalendar {
  /** ISO weekdays that are working days (1=Mon .. 7=Sun). Default Mon–Fri. */
  workWeek?: readonly number[];
  /** Holiday dates (YYYY-MM-DD) that are not working days. */
  holidays?: ReadonlySet<string> | readonly string[];
}

export function isWorkingDay(date: IsoDate, cal: WorkCalendar = {}): boolean {
  const week = cal.workWeek ?? [1, 2, 3, 4, 5];
  const holidays = cal.holidays instanceof Set ? cal.holidays : new Set(cal.holidays ?? []);
  return week.includes(isoWeekday(date)) && !holidays.has(date);
}

/** Inclusive list of dates between two ISO dates. */
export function eachDate(from: IsoDate, to: IsoDate): IsoDate[] {
  assertIsoDate(from);
  assertIsoDate(to);
  if (to < from) return [];
  const out: IsoDate[] = [];
  for (let d = from; d <= to; d = addDaysToDate(d, 1)) out.push(d);
  return out;
}

export function workingDaysBetween(from: IsoDate, to: IsoDate, cal: WorkCalendar = {}): IsoDate[] {
  return eachDate(from, to).filter((d) => isWorkingDay(d, cal));
}

export function countWorkingDays(from: IsoDate, to: IsoDate, cal: WorkCalendar = {}): number {
  return workingDaysBetween(from, to, cal).length;
}

/** First and last calendar date of the month containing `date`. */
export function monthRange(date: IsoDate): { from: IsoDate; to: IsoDate } {
  const [y, m] = assertIsoDate(date).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

// ---------------------------------------------------------------- quiet hours

/** True if the instant falls in [start, end) local quiet hours (window may cross midnight). */
export function isInQuietHours(instant: Date, tz: string, start: HHmm, end: HHmm): boolean {
  const t = localTime(instant, tz);
  if (start === end) return false;
  return start < end ? t >= start && t < end : t >= start || t < end;
}

/** Next instant at or after `instant` that is outside quiet hours (returns the input if already outside). */
export function nextOutsideQuietHours(instant: Date, tz: string, start: HHmm, end: HHmm): Date {
  if (!isInQuietHours(instant, tz, start, end)) return instant;
  const today = localDate(instant, tz);
  const candidate = zonedInstant(today, end, tz);
  return candidate > instant ? candidate : zonedInstant(addDaysToDate(today, 1), end, tz);
}

/** Hours of overlap between two local working windows on a date (e.g. two offices). */
export function overlapMinutes(a: { start: Date; end: Date }, b: { start: Date; end: Date }): number {
  const s = Math.max(a.start.getTime(), b.start.getTime());
  const e = Math.min(a.end.getTime(), b.end.getTime());
  return Math.max(0, Math.round((e - s) / 60000));
}
export * from "./format";
