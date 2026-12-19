import "server-only";

/**
 * Attendance public read API for other modules (no actor: shift hours are not sensitive and
 * every caller authorizes its own page first). Owner: ATTENDANCE.
 *
 * `shiftHoursFor` is the single source of truth for a person's working hours: the shift
 * template assigned in attendance (or the company default), anchored to its IANA zone. The
 * same template drives clock-in work dates, late/early flags, EOD timing and Working now,
 * so the directory and profiles must show it rather than a separate free-form schedule.
 */
import { db } from "@/platform/db/client";
import { type IsoDate } from "@/platform/time";
import { shiftsForEmployeesOn } from "./internal";
import { orgToday } from "@/modules/settings/region";

export interface ShiftHours {
  name: string;
  /** IANA anchor zone of the shift (e.g. America/New_York for staff abroad working New York hours). */
  timezone: string;
  /** "HH:mm" in the anchor zone; end <= start means the shift crosses midnight. */
  start: string;
  end: string;
  /** ISO weekdays (1 = Mon … 7 = Sun) in the anchor zone. */
  days: number[];
}

/** Shift hours per employee on `date` (default: today in the company's primary zone). Employees with no shift (and no company default) are absent. */
export async function shiftHoursFor(employeeIds: readonly string[], dateIn?: IsoDate): Promise<Map<string, ShiftHours>> {
  const date = dateIn ?? (await orgToday());
  const out = new Map<string, ShiftHours>();
  if (employeeIds.length === 0) return out;
  const shifts = await shiftsForEmployeesOn(db, employeeIds, date);
  for (const [id, t] of shifts) {
    if (t) out.set(id, { name: t.name, timezone: t.timezone, start: t.startLocal, end: t.endLocal, days: [...t.workDays] });
  }
  return out;
}
