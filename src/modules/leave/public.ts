import "server-only";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { holidayCalendars } from "@/modules/holidays/schema";
import { holidayMapForCalendar } from "@/modules/holidays/service";
import { leaveLedger, leavePolicies, leaveRequests, leaveTypes, type DayPortion } from "./schema";

/**
 * Public leave queries for OTHER modules' services (payroll loss-of-pay, presence
 * "On leave", attendance missed-clock-in suppression, EOD reminders). They take no actor:
 * the calling service is responsible for its own authorization. Only APPROVED leave
 * counts, using the working days frozen on the request at approval (weekends and public
 * holidays already excluded). Owner: LEAVE.
 *
 *   import { isOnLeave, leaveDaysInPeriod } from "@/modules/leave/public";
 */

export interface LeaveOnDate {
  requestId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  paid: boolean;
  portion: DayPortion;
  /** Half-day units on this date: 2 = full day, 1 = half day. */
  units: 1 | 2;
}

async function approvedOverlapping(employeeIds: readonly string[], from: string, to: string, conn: DbOrTx) {
  if (employeeIds.length === 0) return [];
  return conn
    .select({
      id: leaveRequests.id,
      employeeId: leaveRequests.employeeId,
      days: leaveRequests.days,
      code: leaveTypes.code,
      name: leaveTypes.name,
      paid: leaveTypes.paid,
    })
    .from(leaveRequests)
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
    .where(and(inArray(leaveRequests.employeeId, [...employeeIds]), eq(leaveRequests.status, "approved"), lte(leaveRequests.startDate, to), gte(leaveRequests.endDate, from)));
}

/** Approved leave an employee has on `date` (YYYY-MM-DD), or null. Half days included. */
export async function leaveOnDate(employeeId: string, date: string, conn: DbOrTx = db): Promise<LeaveOnDate | null> {
  const rows = await approvedOverlapping([employeeId], date, date, conn);
  for (const r of rows) {
    const d = r.days.find((x) => x.date === date);
    if (d) return { requestId: r.id, leaveTypeCode: r.code, leaveTypeName: r.name, paid: r.paid, portion: d.portion, units: d.units };
  }
  return null;
}

/**
 * Is the employee on approved leave on `date`? By default a half day counts; pass
 * `{ fullDayOnly: true }` to require a full day (e.g. to suppress a missed clock-in flag).
 */
export async function isOnLeave(employeeId: string, date: string, opts: { fullDayOnly?: boolean; conn?: DbOrTx } = {}): Promise<boolean> {
  const l = await leaveOnDate(employeeId, date, opts.conn ?? db);
  if (!l) return false;
  return opts.fullDayOnly ? l.units === 2 : true;
}

/** Everyone (of `employeeIds`, or all) on approved leave on `date`, keyed by employee id. */
export async function employeesOnLeave(date: string, employeeIds?: readonly string[], conn: DbOrTx = db): Promise<Map<string, LeaveOnDate>> {
  const rows = employeeIds
    ? await approvedOverlapping(employeeIds, date, date, conn)
    : await conn
        .select({ id: leaveRequests.id, employeeId: leaveRequests.employeeId, days: leaveRequests.days, code: leaveTypes.code, name: leaveTypes.name, paid: leaveTypes.paid })
        .from(leaveRequests)
        .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
        .where(and(eq(leaveRequests.status, "approved"), lte(leaveRequests.startDate, date), gte(leaveRequests.endDate, date)));
  const out = new Map<string, LeaveOnDate>();
  for (const r of rows) {
    const d = r.days.find((x) => x.date === date);
    if (!d) continue;
    const prev = out.get(r.employeeId);
    // Two half days (morning + afternoon) on the same date add up to a full day.
    if (prev) out.set(r.employeeId, { ...prev, units: Math.min(prev.units + d.units, 2) as 1 | 2, portion: "full" });
    else out.set(r.employeeId, { requestId: r.id, leaveTypeCode: r.code, leaveTypeName: r.name, paid: r.paid, portion: d.portion, units: d.units });
  }
  return out;
}

export interface LeaveDayDetail {
  date: string;
  units: 1 | 2;
  portion: DayPortion;
  requestId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  paid: boolean;
}

export interface LeavePeriodSummary {
  employeeId: string;
  from: string;
  to: string;
  days: LeaveDayDetail[];
  /** Totals in half-day units and in days (units / 2). */
  totalUnits: number;
  totalDays: number;
  paidUnits: number;
  paidDays: number;
  /** Unpaid (loss-of-pay) leave — payroll proposes a deduction from this, never automatically. */
  unpaidUnits: number;
  unpaidDays: number;
  byType: { leaveTypeCode: string; leaveTypeName: string; paid: boolean; units: number; days: number }[];
}

/**
 * Approved leave working days within [from, to] (inclusive, YYYY-MM-DD). Requests that
 * cross the period boundary are split by day, so a leave spanning two payroll months is
 * attributed correctly to each.
 */
export async function leaveDaysInPeriod(employeeId: string, from: string, to: string, conn: DbOrTx = db): Promise<LeavePeriodSummary> {
  const rows = await approvedOverlapping([employeeId], from, to, conn);
  const days: LeaveDayDetail[] = [];
  for (const r of rows) {
    for (const d of r.days) {
      if (d.date < from || d.date > to) continue;
      days.push({ date: d.date, units: d.units, portion: d.portion, requestId: r.id, leaveTypeCode: r.code, leaveTypeName: r.name, paid: r.paid });
    }
  }
  days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const byTypeMap = new Map<string, LeavePeriodSummary["byType"][number]>();
  for (const d of days) {
    const t = byTypeMap.get(d.leaveTypeCode) ?? { leaveTypeCode: d.leaveTypeCode, leaveTypeName: d.leaveTypeName, paid: d.paid, units: 0, days: 0 };
    t.units += d.units;
    t.days = t.units / 2;
    byTypeMap.set(d.leaveTypeCode, t);
  }
  const totalUnits = days.reduce((s, d) => s + d.units, 0);
  const unpaidUnits = days.filter((d) => !d.paid).reduce((s, d) => s + d.units, 0);
  return {
    employeeId,
    from,
    to,
    days,
    totalUnits,
    totalDays: totalUnits / 2,
    paidUnits: totalUnits - unpaidUnits,
    paidDays: (totalUnits - unpaidUnits) / 2,
    unpaidUnits,
    unpaidDays: unpaidUnits / 2,
    byType: [...byTypeMap.values()],
  };
}

export { isHolidayFor, holidayMapForEmployee } from "@/modules/holidays/service";

// ------------------------------------------------------------------ payroll bridge (PAY-02)

/**
 * Unpaid (loss-of-pay) leave days per employee within [from, to], split by day across
 * period boundaries. Employees with no unpaid leave are returned with 0.
 */
export async function unpaidLeaveDaysByEmployee(from: string, to: string, employeeIds: readonly string[], conn: DbOrTx = db): Promise<Record<string, number>> {
  const out: Record<string, number> = Object.fromEntries(employeeIds.map((id) => [id, 0]));
  const rows = await approvedOverlapping(employeeIds, from, to, conn);
  for (const r of rows) {
    if (r.paid) continue;
    for (const d of r.days) {
      if (d.date < from || d.date > to) continue;
      out[r.employeeId] = (out[r.employeeId] ?? 0) + d.units / 2;
    }
  }
  return out;
}

/**
 * Leave balance (days) printed on the payslip, per employee as of `asOf`: the annual leave
 * ledger sum. If no "annual" type exists, every active, paid leave type whose policy on that
 * date has a balance limit is summed (unlimited types excluded).
 */
export async function leaveBalanceDaysByEmployee(asOf: string, employeeIds: readonly string[], conn: DbOrTx = db): Promise<Record<string, number>> {
  const out: Record<string, number> = Object.fromEntries(employeeIds.map((id) => [id, 0]));
  if (employeeIds.length === 0) return out;
  const paidTypes = await conn.select({ id: leaveTypes.id, code: leaveTypes.code }).from(leaveTypes).where(and(eq(leaveTypes.active, true), eq(leaveTypes.paid, true)));
  const annual = paidTypes.filter((t) => t.code === "annual");
  const types = annual.length > 0 ? annual : paidTypes;
  const counted: string[] = [];
  for (const t of types) {
    const [policy] = await conn
      .select({ unlimited: leavePolicies.unlimited })
      .from(leavePolicies)
      .where(and(eq(leavePolicies.leaveTypeId, t.id), lte(leavePolicies.effectiveFrom, asOf)))
      .orderBy(desc(leavePolicies.effectiveFrom))
      .limit(1);
    if (policy && !policy.unlimited) counted.push(t.id);
  }
  if (counted.length === 0) return out;
  const rows = await conn
    .select({ employeeId: leaveLedger.employeeId, s: sql<string | null>`sum(${leaveLedger.units})` })
    .from(leaveLedger)
    .where(and(inArray(leaveLedger.employeeId, [...employeeIds]), inArray(leaveLedger.leaveTypeId, counted), lte(leaveLedger.effectiveDate, asOf)))
    .groupBy(leaveLedger.employeeId);
  for (const r of rows) out[r.employeeId] = Math.max(0, Number(r.s ?? 0)) / 2;
  return out;
}

/**
 * Company non-working holidays in [from, to] on the payroll working calendar (the default
 * holiday calendar, else the first one). Optional holidays are excluded.
 */
export async function holidayDatesBetween(from: string, to: string, conn: DbOrTx = db): Promise<string[]> {
  const cals = await conn.select({ id: holidayCalendars.id, code: holidayCalendars.code, isDefault: holidayCalendars.isDefault }).from(holidayCalendars);
  const cal = cals.find((c) => c.isDefault) ?? cals[0];
  if (!cal) return [];
  return [...(await holidayMapForCalendar(cal.id, from, to, conn)).keys()];
}
