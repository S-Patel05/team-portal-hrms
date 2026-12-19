import "server-only";

/**
 * Read-only bridges into ATTENDANCE and LEAVE for EOD prefill, reminders and the team view.
 * Each lookup degrades to "unknown" on failure instead of breaking the EOD flow.
 *   attendance: worked minutes credited to a work date; the shift assigned on that date
 *   leave:      approved full-day leave on a date
 *   holidays:   the employee's own holiday calendar (the one leave uses for day counting)
 */
import { hoursForDay } from "@/modules/attendance/service";
import { shiftForEmployeeOn } from "@/modules/attendance/internal";
import { isOnLeave } from "@/modules/leave/public";
import { calendarsForEmployees, holidayMapForCalendar } from "@/modules/holidays/service";
import { systemActor } from "@/platform/authz";
import { db } from "@/platform/db/client";
import { logger } from "@/platform/logger";
import type { ShiftDefinition } from "@/platform/time";

/** Minutes worked on a work date according to attendance, or null when unknown. */
export async function attendanceMinutesFor(employeeId: string, workDate: string): Promise<number | null> {
  try {
    const r = await hoursForDay(systemActor(), employeeId, workDate);
    return r.sessions > 0 ? Math.max(0, Math.round(r.workedMinutes)) : null;
  } catch (err) {
    logger.warn({ err, employeeId, workDate }, "attendance minutes lookup failed; EOD prefill continues without hours");
    return null;
  }
}

/** The employee's shift on a date per attendance, or null (caller falls back to a default). */
export async function shiftFromAttendance(employeeId: string, workDate: string): Promise<ShiftDefinition | null> {
  try {
    const t = await shiftForEmployeeOn(db, employeeId, workDate);
    if (!t) return null;
    if (!/^\d{2}:\d{2}$/.test(t.startLocal) || !/^\d{2}:\d{2}$/.test(t.endLocal)) return null;
    return { timezone: t.timezone, start: t.startLocal, end: t.endLocal };
  } catch (err) {
    logger.warn({ err, employeeId }, "attendance shift lookup failed; using default shift");
    return null;
  }
}

/**
 * Non-working holidays (public + company) per employee within [from, to]: employeeId →
 * date → holiday name. Each person's own calendar (PK staff: PK holidays, US staff: US).
 * Degrades to "no holidays" on failure.
 */
export async function holidaysFor(employeeIds: readonly string[], from: string, to: string): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  if (employeeIds.length === 0 || to < from) return out;
  try {
    const cals = await calendarsForEmployees(employeeIds);
    const byCalendar = new Map<string, Map<string, string>>();
    for (const cal of new Set([...cals.values()].map((c) => c.id))) byCalendar.set(cal, await holidayMapForCalendar(cal, from, to));
    for (const id of employeeIds) {
      const cal = cals.get(id);
      out.set(id, cal ? (byCalendar.get(cal.id) ?? new Map()) : new Map());
    }
  } catch (err) {
    logger.warn({ err }, "holiday lookup failed; EOD treats every work-week day as a working day");
  }
  return out;
}

/** True only when the leave module positively says the employee is on (full-day) leave that date. */
export async function onLeave(employeeId: string, date: string): Promise<boolean> {
  try {
    return await isOnLeave(employeeId, date, { fullDayOnly: true });
  } catch (err) {
    logger.warn({ err, employeeId }, "leave lookup failed; assuming not on leave");
    return false;
  }
}
