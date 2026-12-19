/**
 * Pure attendance rules (no DB, CLIENT-SAFE). Every time decision lives here so it can be
 * tested exhaustively: work-date attribution across midnight and US DST (PITFALLS D1/D2),
 * late/early flags, missing clock-out policy (D3), worked/break minutes, timesheet
 * roll-ups, the overlap between the office zones, and CSV escaping. Owner: ATTENDANCE.
 */
import {
  addDaysToDate,
  eachDate,
  isoWeekday,
  localDate,
  localTime,
  shiftWindow,
  zonedInstant,
  type IsoDate,
  type ShiftWindow,
} from "@/platform/time";

export interface ShiftRule {
  id?: string;
  name?: string;
  timezone: string;
  startLocal: string;
  endLocal: string;
  workDays: readonly number[];
  graceLateMinutes: number;
  graceEarlyMinutes: number;
  breakMinutes?: number;
}

const MIN = 60_000;

export function windowFor(shift: ShiftRule, workDate: IsoDate): ShiftWindow {
  return shiftWindow(workDate, { timezone: shift.timezone, start: shift.startLocal, end: shift.endLocal });
}

/** Is `workDate` (a date in the shift's anchor zone) one of the shift's working days? */
export function isShiftDay(shift: ShiftRule, workDate: IsoDate): boolean {
  return shift.workDays.includes(isoWeekday(workDate));
}

/**
 * How long after a shift ends a punch is still attributed to that shift's work date.
 * Beyond it the punch is off-shift work on the shift zone's calendar date: a PK day-shift
 * person joining a call in another office's hours at 22:30, or someone on the other office's hours clocking in mid-morning.
 */
export const OFF_SHIFT_REATTRIBUTE_MINUTES = 4 * 60;

/**
 * Work date for a clock-in instant (D1). The shift occurrence (previous, same or next
 * anchor-local day) whose window is closest to the instant wins; an instant inside a
 * window has distance 0. So a 02:00 punch on a 21:00–06:00 shift (same zone) is credited to
 * the previous day, and an 18:40 Asia/Karachi punch on a 09:00–17:00 America/New_York shift is
 * credited to that New York date regardless of US DST. A punch more than
 * OFF_SHIFT_REATTRIBUTE_MINUTES after the closest window ended is not credited to that
 * (finished) occurrence: it lands on the calendar date in the shift's zone. Without a
 * shift: the local calendar date in the employee's own zone.
 */
export function workDateForClockIn(instant: Date, shift: ShiftRule | null, employeeTz: string): IsoDate {
  return clockInAttribution(instant, shift, employeeTz).workDate;
}

/**
 * `workDateForClockIn` plus whether the punch is off-shift: the closest shift occurrence
 * had already ended (an evening call after a day shift, a PK-morning punch on a US-hours
 * shift). Off-shift sessions are never late and use the open-time clock-out policy.
 */
export function clockInAttribution(instant: Date, shift: ShiftRule | null, employeeTz: string): { workDate: IsoDate; offShift: boolean } {
  if (!shift) return { workDate: localDate(instant, employeeTz), offShift: false };
  const local = localDate(instant, shift.timezone);
  const candidates = [addDaysToDate(local, -1), local, addDaysToDate(local, 1)];
  const t = instant.getTime();
  let best = local;
  let bestWindow: ShiftWindow | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const d of candidates) {
    const w = windowFor(shift, d);
    const distance = t < w.start.getTime() ? w.start.getTime() - t : t > w.end.getTime() ? t - w.end.getTime() : 0;
    // Strictly smaller wins; on a tie the later occurrence (closer upcoming start) wins.
    if (distance < bestDistance || (distance === bestDistance && distance > 0 && t < w.start.getTime())) {
      best = d;
      bestWindow = w;
      bestDistance = distance;
    }
  }
  const pastEnd = bestWindow ? t - bestWindow.end.getTime() : Number.NEGATIVE_INFINITY;
  if (pastEnd > OFF_SHIFT_REATTRIBUTE_MINUTES * MIN) return { workDate: local, offShift: true };
  return { workDate: best, offShift: pastEnd >= 0 };
}

/**
 * Is a session (or a clock-in, when `clockOut` is null) entirely outside the shift window
 * of its work date? Such off-shift work (an evening call after a day shift, a morning
 * errand before a US-hours shift) is never judged late or early, and its forgotten
 * clock-out is measured from when it opened, not from a shift end that already passed.
 */
export function isOffShift(window: Pick<ShiftWindow, "start" | "end">, clockIn: Date, clockOut: Date | null): boolean {
  if (clockIn.getTime() >= window.end.getTime()) return true;
  return clockOut !== null && clockOut.getTime() <= window.start.getTime();
}

/** Minutes of breaks inside [from, to] (open breaks count up to `to`). */
export function breakMinutesWithin(breaks: readonly { startedAt: Date; endedAt: Date | null }[], from: Date, to: Date): number {
  let ms = 0;
  for (const b of breaks) {
    const s = Math.max(b.startedAt.getTime(), from.getTime());
    const e = Math.min((b.endedAt ?? to).getTime(), to.getTime());
    if (e > s) ms += e - s;
  }
  return Math.floor(ms / MIN);
}

/** Worked minutes = elapsed − breaks, never negative. */
export function workedMinutes(clockIn: Date, clockOut: Date, breakMinutes: number): number {
  return Math.max(0, Math.floor((clockOut.getTime() - clockIn.getTime()) / MIN) - breakMinutes);
}

export interface FlagResult {
  lateMinutes?: number;
  earlyMinutes?: number;
  offDay?: boolean;
  offShift?: boolean;
}

/**
 * Late arrival / early departure against the shift instance of the work date (ATT-04).
 * Grace minutes are a threshold: 9 minutes late with a 10-minute grace is not late, 12
 * minutes late is reported as 12. Days that are not shift days are flagged `offDay` and
 * never late/early; sessions entirely outside the window are flagged `offShift` and never
 * late/early either. Per-session only: on a split day `normalizeDayFlags` keeps late on the
 * first on-shift session and early on the last.
 */
export function computeFlags(shift: ShiftRule | null, workDate: IsoDate, clockIn: Date, clockOut: Date | null): FlagResult {
  if (!shift) return {};
  if (!isShiftDay(shift, workDate)) return { offDay: true };
  const w = windowFor(shift, workDate);
  if (isOffShift(w, clockIn, clockOut)) return { offShift: true };
  const out: FlagResult = {};
  const late = Math.floor((clockIn.getTime() - w.start.getTime()) / MIN);
  if (late > shift.graceLateMinutes) out.lateMinutes = late;
  if (clockOut) {
    const early = Math.floor((w.end.getTime() - clockOut.getTime()) / MIN);
    if (early > shift.graceEarlyMinutes) out.earlyMinutes = early;
  }
  return out;
}

/** A session judged against the shift window (not off-day / off-shift work). */
export function isOnShift(flags: Pick<FlagResult, "offDay" | "offShift">): boolean {
  return !flags.offDay && !flags.offShift;
}

/**
 * Day-level late/early on a split day (clock out for an errand, clock back in): late is
 * judged on the FIRST on-shift session of the work date and early on the LAST one, so
 * 09:00–13:00 + 14:00–18:00 is neither late nor early. `sessions` are the counted
 * sessions of one work date with their per-session flags; the result is index-aligned.
 */
export function normalizeDayFlags<F extends FlagResult>(sessions: readonly { clockInAt: Date; flags: F }[]): F[] {
  const order = sessions.map((s, i) => ({ s, i })).sort((a, b) => a.s.clockInAt.getTime() - b.s.clockInAt.getTime());
  const onShift = order.filter(({ s }) => isOnShift(s.flags)).map(({ i }) => i);
  const first = onShift[0];
  const last = onShift[onShift.length - 1];
  return sessions.map((s, i) => {
    const { lateMinutes, earlyMinutes, ...rest } = s.flags;
    const out = { ...rest } as F;
    if (i === first && lateMinutes !== undefined) out.lateMinutes = lateMinutes;
    if (i === last && earlyMinutes !== undefined) out.earlyMinutes = earlyMinutes;
    return out;
  });
}

export const MISSING_CLOCKOUT = {
  /** Remind "you're still clocked in" this long after the shift ends. */
  remindAfterShiftEndMinutes: 30,
  /** Flag as missing clock-out (needs correction) this long after the shift ends. */
  flagAfterShiftEndMinutes: 4 * 60,
  /** Without a shift: remind / flag after this much open time. */
  remindAfterOpenMinutes: 10 * 60,
  flagAfterOpenMinutes: 16 * 60,
} as const;

export type OpenSessionState = "ok" | "remind" | "flag";

/**
 * Forgotten clock-out policy (D3): never invent an end time. After the shift ends (+30m)
 * remind; after +4h (or 16h open without a shift) flag the session as missing a
 * clock-out. A flagged session is closed as "incomplete" when the person next clocks in.
 * A session that opened at or after its shift end (off-shift work, or a legacy row whose
 * snapshot is an already-finished window) uses the open-time policy instead, so it can
 * never be reminded or flagged sooner than if it had no shift at all.
 */
export function openSessionState(session: { clockInAt: Date; shiftEndAt: Date | null }, now: Date): OpenSessionState {
  const open = (now.getTime() - session.clockInAt.getTime()) / MIN;
  if (session.shiftEndAt && session.clockInAt.getTime() < session.shiftEndAt.getTime()) {
    const past = (now.getTime() - session.shiftEndAt.getTime()) / MIN;
    if (past >= MISSING_CLOCKOUT.flagAfterShiftEndMinutes) return "flag";
    if (past >= MISSING_CLOCKOUT.remindAfterShiftEndMinutes) return "remind";
    // A punch long before a (far) shift start still has an upper bound on open time.
    if (open >= MISSING_CLOCKOUT.flagAfterOpenMinutes + 4 * 60) return "flag";
    return "ok";
  }
  if (open >= MISSING_CLOCKOUT.flagAfterOpenMinutes) return "flag";
  if (open >= MISSING_CLOCKOUT.remindAfterOpenMinutes) return "remind";
  return "ok";
}

/**
 * Upcoming change of a shift's start time as seen from another zone (D2): "your shift
 * moves by 1 hour on 14 Mar". Returns the first work date within `days` whose start time
 * in `viewerTz` differs from today's, or null. Shifts in the viewer's own zone never move.
 */
export function upcomingShiftMove(
  shift: ShiftRule,
  viewerTz: string,
  now: Date,
  days = 14,
): { date: IsoDate; from: string; to: string; deltaMinutes: number } | null {
  if (shift.timezone === viewerTz) return null;
  const today = localDate(now, shift.timezone);
  const base = windowFor(shift, today).start;
  const baseLocal = localTime(base, viewerTz);
  for (let i = 1; i <= days; i++) {
    const d = addDaysToDate(today, i);
    const start = windowFor(shift, d).start;
    const t = localTime(start, viewerTz);
    if (t !== baseLocal) {
      const [bh, bm] = baseLocal.split(":").map(Number);
      const [th, tm] = t.split(":").map(Number);
      let delta = th * 60 + tm - (bh * 60 + bm);
      if (delta > 720) delta -= 1440;
      if (delta < -720) delta += 1440;
      return { date: d, from: baseLocal, to: t, deltaMinutes: delta };
    }
  }
  return null;
}

// ------------------------------------------------------------------ timesheets (ATT-06)

export interface TimesheetSession {
  id: string;
  workDate: IsoDate;
  clockInAt: Date;
  clockOutAt: Date | null;
  status: "open" | "closed" | "incomplete" | "superseded";
  workedMinutes: number;
  breakMinutes: number;
  flags: { lateMinutes?: number; earlyMinutes?: number; missingClockOut?: boolean; offDay?: boolean; offShift?: boolean };
  /** Live break minutes of an open session (its stored breakMinutes stays 0 until clock-out). */
  liveBreakMinutes?: number;
}

export interface TimesheetDay<S extends TimesheetSession = TimesheetSession> {
  date: IsoDate;
  sessions: S[];
  workedMinutes: number;
  breakMinutes: number;
  late: boolean;
  early: boolean;
  missingClockOut: boolean;
  isShiftDay: boolean;
  /** Shift day in the past with no session at all. */
  absent: boolean;
}

export interface TimesheetTotals {
  workedMinutes: number;
  breakMinutes: number;
  daysWorked: number;
  lateCount: number;
  earlyCount: number;
  missingCount: number;
  absentCount: number;
  expectedMinutes: number;
}

/** A session that counts toward totals (superseded originals are shown, never counted). */
export function countsTowardTotals(s: Pick<TimesheetSession, "status">): boolean {
  return s.status !== "superseded";
}

/**
 * Roll sessions up per work date for [from, to]. `liveNow` adds the running time of an
 * open session. `today` (in the shift zone) stops future days from being marked absent.
 */
export function buildTimesheet(
  sessions: readonly TimesheetSession[],
  from: IsoDate,
  to: IsoDate,
  opts: { shift: ShiftRule | null; today: IsoDate; liveNow?: Date; openBreakMinutes?: number; excludedDates?: ReadonlySet<string> },
): { days: TimesheetDay[]; totals: TimesheetTotals } {
  const byDate = new Map<string, TimesheetSession[]>();
  for (const s of sessions) {
    if (s.workDate < from || s.workDate > to) continue;
    byDate.set(s.workDate, [...(byDate.get(s.workDate) ?? []), s]);
  }
  const expectedPerDay = opts.shift ? Math.max(0, windowFor(opts.shift, from).durationMinutes - (opts.shift.breakMinutes ?? 0)) : 8 * 60;
  const days: TimesheetDay[] = [];
  const totals: TimesheetTotals = { workedMinutes: 0, breakMinutes: 0, daysWorked: 0, lateCount: 0, earlyCount: 0, missingCount: 0, absentCount: 0, expectedMinutes: 0 };
  for (const date of eachDate(from, to)) {
    const list = (byDate.get(date) ?? []).sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
    const counted = list.filter(countsTowardTotals);
    let worked = 0;
    let breaks = 0;
    for (const s of counted) {
      if (s.status === "open" && opts.liveNow) {
        const b = s.liveBreakMinutes ?? s.breakMinutes + (opts.openBreakMinutes ?? 0);
        worked += workedMinutes(s.clockInAt, opts.liveNow, b);
        breaks += b;
      } else {
        worked += s.workedMinutes;
        breaks += s.breakMinutes;
      }
    }
    const dayFlags = normalizeDayFlags(counted);
    const shiftDay = opts.shift ? isShiftDay(opts.shift, date) && !opts.excludedDates?.has(date) : !opts.excludedDates?.has(date) && isoWeekday(date) <= 5;
    const day: TimesheetDay = {
      date,
      sessions: list,
      workedMinutes: worked,
      breakMinutes: breaks,
      late: dayFlags.some((f) => (f.lateMinutes ?? 0) > 0),
      early: dayFlags.some((f) => (f.earlyMinutes ?? 0) > 0),
      missingClockOut: counted.some((s) => s.flags.missingClockOut || s.status === "incomplete"),
      isShiftDay: shiftDay,
      absent: shiftDay && counted.length === 0 && date < opts.today,
    };
    days.push(day);
    totals.workedMinutes += worked;
    totals.breakMinutes += breaks;
    if (counted.length > 0) totals.daysWorked += 1;
    if (day.late) totals.lateCount += 1;
    if (day.early) totals.earlyCount += 1;
    if (day.missingClockOut) totals.missingCount += 1;
    if (day.absent) totals.absentCount += 1;
    if (shiftDay && (date < opts.today || (date === opts.today && counted.length > 0))) totals.expectedMinutes += expectedPerDay;
  }
  return { days, totals };
}

/** ISO week (Mon–Sun) containing `date`. */
export function weekRange(date: IsoDate): { from: IsoDate; to: IsoDate } {
  const from = addDaysToDate(date, -(isoWeekday(date) - 1));
  return { from, to: addDaysToDate(from, 6) };
}

/** Group days into ISO weeks with subtotals (for the monthly view). */
export function weeklySubtotals(days: readonly TimesheetDay[]): { from: IsoDate; to: IsoDate; workedMinutes: number; daysWorked: number }[] {
  const out = new Map<string, { from: IsoDate; to: IsoDate; workedMinutes: number; daysWorked: number }>();
  for (const d of days) {
    const w = weekRange(d.date);
    const row = out.get(w.from) ?? { ...w, workedMinutes: 0, daysWorked: 0 };
    row.workedMinutes += d.workedMinutes;
    if (d.sessions.some(countsTowardTotals)) row.daysWorked += 1;
    out.set(w.from, row);
  }
  return [...out.values()];
}

export function formatMinutes(total: number): string {
  const sign = total < 0 ? "-" : "";
  const m = Math.abs(Math.round(total));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${sign}${r}m`;
  return `${sign}${h}h ${String(r).padStart(2, "0")}m`;
}

/** Decimal hours with two places (for CSV / payroll review). */
export function decimalHours(minutes: number): string {
  return (Math.round((minutes / 60) * 100) / 100).toFixed(2);
}

// ------------------------------------------------------------------ overlap (ATT-07)

export interface ZoneHours {
  timezone: string;
  start: string;
  end: string;
  label: string;
}

/**
 * Company business hours per office zone (company settings: primary and optional secondary
 * zone, default working hours), used by the overlap view. Labels are the zones' cities.
 */
export function officeHours(zones: readonly string[], start = "09:00", end = "17:00"): ZoneHours[] {
  return zones.map((timezone) => ({ timezone, start, end, label: timezone.split("/").pop()?.replace(/_/g, " ") || timezone }));
}

/**
 * Overlap between two zones' working windows around `date` (b's calendar date; a's
 * window may fall on the same, next or previous local date). Everything is resolved from
 * the tz database at evaluation time, so US DST is handled without hard-coded offsets.
 * E.g. against 09:00–17:00 America/New_York hours: a 09:00–17:00 America/New_York shift
 * overlaps 8 h; a 09:00–18:00 Asia/Karachi day shift overlaps 0 h in both EST and EDT.
 */
export function businessOverlap(date: IsoDate, a: ZoneHours, b: ZoneHours) {
  // a's day that overlaps b's `date` may be the same date, the next or the previous (zones ahead or behind).
  const bStart = zonedInstant(date, b.start, b.timezone);
  const bEnd = zonedInstant(date, b.end, b.timezone);
  let best = { start: bStart, end: bStart, minutes: 0 };
  for (const d of [date, addDaysToDate(date, 1), addDaysToDate(date, -1)]) {
    const aStart = zonedInstant(d, a.start, a.timezone);
    const aEnd = zonedInstant(d, a.end, a.timezone);
    const s = Math.max(aStart.getTime(), bStart.getTime());
    const e = Math.min(aEnd.getTime(), bEnd.getTime());
    if (e - s > best.minutes * MIN) best = { start: new Date(s), end: new Date(e), minutes: Math.round((e - s) / MIN) };
  }
  return best;
}

/** Is `instant` inside a zone's business hours on its local date (and a weekday)? */
export function withinBusinessHours(instant: Date, hours: ZoneHours): boolean {
  const d = localDate(instant, hours.timezone);
  if (isoWeekday(d) > 5) return false;
  const t = localTime(instant, hours.timezone);
  return t >= hours.start && t < hours.end;
}

// ------------------------------------------------------------------ CSV (ATT-06 export)

/**
 * RFC 4180 field escaping plus spreadsheet-formula neutralisation: a field starting with
 * = + - @ (or tab/CR) is prefixed with an apostrophe so Excel/Sheets do not execute it.
 */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [header, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}
