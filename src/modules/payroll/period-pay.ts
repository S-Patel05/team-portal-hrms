import "server-only";
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { DbOrTx } from "@/platform/db/client";
import { asCurrency, money, type Money } from "@/platform/money";
import { addDaysToDate, countWorkingDays, eachDate, localDate } from "@/platform/time";
import { employees, employeeWorkSchedules } from "@/modules/org/schema";
import { compensationLines, compensationRecords, payLineTypes } from "./schema";
import { prorateSegments, type LopBasis } from "./calc";
import { getCompany } from "./internal";
import { holidayDates } from "./integrations";
import { monthEnd } from "./slip";

/**
 * The last day someone is paid for: their scheduled last working date, or (once deactivated
 * without one) the date they were deactivated in their own work zone. Null while employment continues.
 */
export function lastPaidDay(e: { status: string; deactivatedAt: Date | null; lastWorkingDate: string | null; timezone: string }): string | null {
  return e.lastWorkingDate ?? (e.status !== "active" && e.deactivatedAt ? localDate(e.deactivatedAt, e.timezone) : null);
}

/**
 * The pay rules printed on a slip (PITFALLS C4): joining or leaving inside the period, and
 * pay that changed mid-period. Derived from employment dates and compensation history, never
 * from free-text notes.
 */
export async function payRuleNote(conn: DbOrTx, employeeId: string, periodMonth: string, basis: LopBasis): Promise<string | null> {
  const to = monthEnd(periodMonth);
  const [e] = await conn
    .select({ dateOfJoining: employees.dateOfJoining, status: employees.status, deactivatedAt: employees.deactivatedAt, timezone: employees.timezone, lastWorkingDate: employeeWorkSchedules.lastWorkingDate })
    .from(employees)
    .leftJoin(employeeWorkSchedules, eq(employeeWorkSchedules.employeeId, employees.id))
    .where(eq(employees.id, employeeId));
  if (!e) return null;
  const unit = basis === "calendar_30" ? "calendar days" : "working days";
  const lastDay = lastPaidDay(e);
  const cal = await workingCalendar(conn, periodMonth, to);
  const comp = (await compensationForPeriod(conn, [employeeId], periodMonth, to, cal, basis)).get(employeeId);
  const parts = [
    e.dateOfJoining > periodMonth && e.dateOfJoining <= to ? `Joined ${e.dateOfJoining}: the ${unit} before joining are unpaid and counted as LOP days.` : null,
    lastDay && lastDay >= periodMonth && lastDay < to ? `Last working day ${lastDay}: the ${unit} after it are unpaid and counted as LOP days.` : null,
    prorationNote(comp?.changes ?? [], basis),
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

/**
 * Pay for a whole period from effective-dated compensation (PAY-01/02, PITFALLS C4): the
 * working calendar, the LOP / proration day basis, and the mid-period proration rule. Shared
 * by run drafting (service.ts) and slip snapshots (slips.ts).
 */

export interface CompensationLineDTO {
  lineTypeId: string;
  code: string;
  label: string;
  kind: "earning" | "deduction";
  amount: Money;
}

export async function recordsWithLines(conn: DbOrTx, recordIds: string[]) {
  if (recordIds.length === 0) return new Map<string, CompensationLineDTO[]>();
  const rows = await conn
    .select({
      recordId: compensationLines.recordId,
      lineTypeId: compensationLines.lineTypeId,
      amountMinor: compensationLines.amountMinor,
      currency: compensationLines.currency,
      code: payLineTypes.code,
      label: payLineTypes.label,
      kind: payLineTypes.kind,
      sortOrder: payLineTypes.sortOrder,
    })
    .from(compensationLines)
    .innerJoin(payLineTypes, eq(payLineTypes.id, compensationLines.lineTypeId))
    .where(inArray(compensationLines.recordId, recordIds))
    .orderBy(asc(payLineTypes.kind), asc(payLineTypes.sortOrder));
  const map = new Map<string, CompensationLineDTO[]>();
  for (const r of rows) {
    const list = map.get(r.recordId) ?? [];
    list.push({ lineTypeId: r.lineTypeId, code: r.code, label: r.label, kind: r.kind, amount: money(r.amountMinor, asCurrency(r.currency)) });
    map.set(r.recordId, list);
  }
  return map;
}

export async function workingCalendar(conn: DbOrTx, from: string, to: string) {
  const company = await getCompany(conn);
  const holidays = await holidayDates(from, to);
  const workWeek = (company.workWeek as number[]) ?? [1, 2, 3, 4, 5];
  return { workWeek, holidays, workingDays: countWorkingDays(from, to, { workWeek, holidays }) };
}

export interface PeriodComp {
  /** The record in force at the END of the period (latest). */
  recordId: string;
  /** Lines for the period: the monthly amounts, prorated when pay changed mid-period. */
  lines: CompensationLineDTO[];
  /** Dates inside the period where a new compensation record took effect. */
  changes: string[];
}

/** Days counted for LOP / proration under the configured basis (calendar days for calendar_30). */
export function basisDays(from: string, to: string, cal: { workWeek: number[]; holidays: string[] }, basis: LopBasis): number {
  if (to < from) return 0;
  return basis === "calendar_30" ? eachDate(from, to).length : countWorkingDays(from, to, cal);
}

/**
 * Compensation for a whole period per employee (PAY-02, PITFALLS C4). When a new record takes
 * effect inside the period (a raise on the 20th), each rate is paid for the days it was in
 * force: working days by default, calendar days under the calendar_30 basis. Days before the
 * first record use the earliest record (joiners are handled by LOP from their joining date).
 */
export async function compensationForPeriod(
  conn: DbOrTx,
  employeeIds: string[],
  from: string,
  to: string,
  cal: { workWeek: number[]; holidays: string[] },
  basis: LopBasis,
): Promise<Map<string, PeriodComp>> {
  const out = new Map<string, PeriodComp>();
  if (employeeIds.length === 0) return out;
  const recs = await conn
    .select({ id: compensationRecords.id, employeeId: compensationRecords.employeeId, effectiveFrom: compensationRecords.effectiveFrom })
    .from(compensationRecords)
    .where(and(inArray(compensationRecords.employeeId, employeeIds), lte(compensationRecords.effectiveFrom, to)))
    .orderBy(asc(compensationRecords.employeeId), asc(compensationRecords.effectiveFrom), asc(compensationRecords.createdAt));
  // Per employee: effective date → the record created last for that date (same-day supersede).
  const byEmp = new Map<string, Map<string, string>>();
  for (const r of recs) {
    const m = byEmp.get(r.employeeId) ?? new Map<string, string>();
    m.set(r.effectiveFrom, r.id);
    byEmp.set(r.employeeId, m);
  }
  const lines = await recordsWithLines(conn, [...new Set([...byEmp.values()].flatMap((m) => [...m.values()]))]);
  const totalWeight = basisDays(from, to, cal, basis);
  for (const [employeeId, dated] of byEmp) {
    const dates = [...dated.keys()].sort();
    const inForce = (d: string) => {
      const eff = dates.filter((x) => x <= d).pop();
      return eff ? dated.get(eff)! : null;
    };
    const changes = dates.filter((d) => d > from && d <= to);
    const starts = [from, ...changes];
    const firstInPeriod = dated.get(dates.find((d) => d >= from) ?? dates[dates.length - 1])!;
    const segments = starts.map((s, i) => {
      const end = i + 1 < starts.length ? addDaysToDate(starts[i + 1], -1) : to;
      const recordId = inForce(s) ?? firstInPeriod;
      return { recordId, weight: basisDays(s, end, cal, basis), lines: lines.get(recordId) ?? [] };
    });
    const latest = segments[segments.length - 1].recordId;
    // Segments that use the same record collapse to that record's exact amounts.
    const distinct = new Set(segments.map((s) => s.recordId));
    out.set(employeeId, {
      recordId: latest,
      lines: distinct.size === 1 ? (lines.get(latest) ?? []) : prorateSegments(segments, totalWeight),
      changes: distinct.size === 1 ? [] : changes,
    });
  }
  return out;
}

/** Printed on the slip and stored on the item: how pay was split when it changed mid-period. */
export function prorationNote(changes: string[], basis: LopBasis): string | null {
  if (changes.length === 0) return null;
  const unit = basis === "calendar_30" ? "calendar days" : "working days";
  return `Pay changed on ${changes.join(", ")}: each rate is paid for the ${unit} it was in force (monthly amount × days at that rate ÷ ${unit} in the period).`;
}
