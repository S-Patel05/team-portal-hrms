import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { defaultApprovalChain, employeesWithPermission, type ResolvedStep } from "@/platform/approvals/resolvers";
import { employees } from "@/modules/org/schema";
import { DomainError } from "@/platform/errors";
import { publishEvent } from "@/platform/outbox";
import { publish, channels } from "@/platform/realtime/publish";
import { companySettings } from "@/modules/settings/schema";
import { holidayMapForEmployee } from "@/modules/holidays/service";
import { expandLeaveDays, unitsByYear, type DayExpansion, type DayExpansionInput } from "./lib/days";
import { firstNegativeYear, headroomInYear, planAccruals, projectOpenYears, versionOn, type PolicyVersion } from "./lib/accrual";
import { lastClosedYear, lockEmployeeLeave, postEntry, requestNetByYear, sumsByYear } from "./ledger";
import { leavePolicies, leaveRequests, leaveSettings, leaveTypes, type ApprovalRouting, type LeaveDay } from "./schema";
import { orgToday } from "@/modules/settings/region";

/**
 * Leave internals shared by the service, the approval hooks and jobs (no actor checks
 * here; callers authorize). Owner: LEAVE.
 */

export type LeaveTypeRow = typeof leaveTypes.$inferSelect;
export type PolicyRow = typeof leavePolicies.$inferSelect;
export type LeaveRequestRow = typeof leaveRequests.$inferSelect;
export type LeaveSettingsRow = typeof leaveSettings.$inferSelect;

export const DEFAULT_WORK_WEEK = [1, 2, 3, 4, 5];

export async function companyWorkWeek(conn: DbOrTx = db): Promise<number[]> {
  const [row] = await conn.select({ workWeek: companySettings.workWeek }).from(companySettings).limit(1);
  return row?.workWeek?.length ? row.workWeek : DEFAULT_WORK_WEEK;
}

export async function getLeaveSettings(conn: DbOrTx = db): Promise<LeaveSettingsRow> {
  const [row] = await conn.select().from(leaveSettings).where(eq(leaveSettings.id, "leave"));
  if (row) return row;
  const [created] = await conn.insert(leaveSettings).values({ id: "leave" }).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await conn.select().from(leaveSettings).where(eq(leaveSettings.id, "leave"));
  return again;
}

export function toPolicyVersion(p: PolicyRow): PolicyVersion {
  return {
    id: p.id,
    leaveTypeId: p.leaveTypeId,
    effectiveFrom: p.effectiveFrom,
    effectiveTo: p.effectiveTo,
    accrualMethod: p.accrualMethod,
    annualUnits: p.annualUnits,
    unlimited: p.unlimited,
    carryOverCapUnits: p.carryOverCapUnits,
    carryOverExpiryMonths: p.carryOverExpiryMonths,
    prorateJoiners: p.prorateJoiners,
  };
}

export async function policyVersions(leaveTypeIds: readonly string[] | null, conn: DbOrTx = db): Promise<PolicyRow[]> {
  return conn
    .select()
    .from(leavePolicies)
    .where(leaveTypeIds ? inArray(leavePolicies.leaveTypeId, [...leaveTypeIds]) : undefined)
    .orderBy(asc(leavePolicies.leaveTypeId), asc(leavePolicies.version));
}

/** The policy version for a type in force on `date` (falls back to the current open version). */
export async function policyFor(leaveTypeId: string, date: string, conn: DbOrTx = db): Promise<PolicyRow | null> {
  const versions = await policyVersions([leaveTypeId], conn);
  return (
    versions.find((v) => v.effectiveFrom <= date && (v.effectiveTo === null || v.effectiveTo >= date)) ??
    versions.find((v) => v.effectiveTo === null) ??
    null
  );
}

export interface LeaveYearCheck {
  /** First open year (from the request's first year) that would end below zero, or null. */
  negative: { year: number; balance: number } | null;
  /** First leave year the request falls in (after closed years roll forward). */
  year: number;
  /** Units still bookable in `year` before this request (per-year, carry cap aware). */
  headroom: number;
  /** Projected carry cap into `year` from the previous (still open) year, if any. */
  capIntoYear: number | null;
}

/**
 * Per-leave-year balance check (review fix; rule 8 in lib/accrual). `taking` is units per
 * year the request takes (positive numbers) that are NOT yet in the ledger; pass an empty
 * map when its postings already are (approval). Years that are already closed roll
 * forward to the next open year, exactly as `postEntry` dates them. For a leave year after
 * the current one, the accruals the engine will post for it up to the request's last day
 * are counted (deterministic, keyed per period) even though they are not posted yet.
 */
export async function leaveYearCheck(
  conn: DbOrTx,
  employeeId: string,
  leaveTypeId: string,
  taking: ReadonlyMap<number, number>,
  requestYears: readonly number[],
  until: string,
): Promise<LeaveYearCheck> {
  const versions = (await policyVersions([leaveTypeId], conn)).map(toPolicyVersion);
  const closed = await lastClosedYear(conn, employeeId, leaveTypeId);
  const sums = await sumsByYear(conn, employeeId, leaveTypeId);
  const roll = (y: number) => (closed !== null && y <= closed ? closed + 1 : y);
  const extra = new Map<number, number>();
  const currentYear = Number((await orgToday()).slice(0, 4));
  if (Number(until.slice(0, 4)) > currentYear) {
    const [emp] = await conn.select({ joined: employees.dateOfJoining }).from(employees).where(eq(employees.id, employeeId));
    if (emp) {
      const posted = await sumsByYear(conn, employeeId, leaveTypeId, ["accrual"]);
      const planned = new Map<number, number>();
      for (const p of planAccruals(versions, emp.joined, until)) {
        const y = Number(p.effectiveDate.slice(0, 4));
        if (y > currentYear) planned.set(y, (planned.get(y) ?? 0) + p.units);
      }
      for (const [y, units] of planned) {
        const missing = units - (posted.get(y) ?? 0);
        if (missing > 0) sums.set(y, (sums.get(y) ?? 0) + missing);
      }
    }
  }
  for (const [y, units] of taking) extra.set(roll(y), (extra.get(roll(y)) ?? 0) - units);
  const capFor = (y: number) => {
    const v = versionOn(versions, `${y}-01-01`) ?? versionOn(versions, `${y - 1}-12-31`);
    return v && !v.unlimited ? v.carryOverCapUnits : null;
  };
  const year = Math.min(...requestYears.map(roll));
  const projection = projectOpenYears(sums, closed, capFor, extra);
  const capIntoYear = projection.has(year - 1) && sums.size > 0 ? capFor(year) : null;
  return {
    negative: firstNegativeYear(projection, year),
    year,
    headroom: headroomInYear(sums, closed, capFor, year),
    capIntoYear,
  };
}

/** Server-side working-day expansion with the employee's work week and holiday calendar. */
export async function expandForEmployee(employeeId: string, input: DayExpansionInput, conn: DbOrTx = db): Promise<DayExpansion & { holidays: Map<string, string> }> {
  const valid = /^\d{4}-\d{2}-\d{2}$/;
  // Sequential on purpose: `conn` may be a transaction.
  const workWeek = await companyWorkWeek(conn);
  const holidays =
    valid.test(input.startDate) && valid.test(input.endDate) && input.endDate >= input.startDate
      ? await holidayMapForEmployee(employeeId, input.startDate, input.endDate, conn)
      : new Map<string, string>();
  return { ...expandLeaveDays(input, { workWeek, holidays }), holidays };
}

export function requestPeriodLabel(r: { startDate: string; endDate: string; startPortion: string; endPortion: string }): string {
  const f = (d: string, withYear = false) =>
    new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  if (r.startDate === r.endDate) {
    const half = r.startPortion === "first_half" ? " (first half)" : r.startPortion === "second_half" ? " (second half)" : "";
    return `${f(r.startDate, true)}${half}`;
  }
  const sameYear = r.startDate.slice(0, 4) === r.endDate.slice(0, 4);
  return `${f(r.startDate, !sameYear)} – ${f(r.endDate, true)}`;
}

async function postPerYear(
  tx: DbOrTx,
  req: LeaveRequestRow,
  kind: "reserve" | "release" | "consume" | "reversal",
  perYear: Map<number, number>,
  createdBy: string | null,
  note?: string,
) {
  for (const [year, units] of perYear) {
    if (units === 0) continue;
    const firstDay = req.days.find((d) => d.date.startsWith(String(year)))?.date ?? `${year}-01-01`;
    await postEntry(tx, {
      employeeId: req.employeeId,
      leaveTypeId: req.leaveTypeId,
      kind,
      units,
      effectiveDate: firstDay < req.startDate ? req.startDate : firstDay,
      idempotencyKey: `${kind}:${req.id}:${year}`,
      requestId: req.id,
      policyId: req.policyId,
      createdBy,
      note: note ?? null,
    });
  }
}

/** Hold the requested units (negative reserve) when a request is submitted. */
export async function reserveForRequest(tx: DbOrTx, req: LeaveRequestRow, createdBy: string | null) {
  const perYear = new Map([...unitsByYear(req.days)].map(([y, v]) => [y, -v.units]));
  await postPerYear(tx, req, "reserve", perYear, createdBy);
}

/** Release whatever is still held for a request (idempotent). */
export async function releaseReserve(tx: DbOrTx, req: LeaveRequestRow, createdBy: string | null, note?: string) {
  const held = await requestNetByYear(tx, req.id, ["reserve", "release"]);
  const perYear = new Map([...held].map(([y, v]) => [y, -v.units]));
  await postPerYear(tx, req, "release", perYear, createdBy, note);
}

/**
 * Approve: recount the days with today's calendar (holidays may have been confirmed or
 * moved since submission), release the hold, consume the recounted units and freeze them
 * on the request. Refuses if the balance would go negative.
 */
export async function applyApproval(tx: DbOrTx, requestId: string, approverId: string | null, comment: string | null) {
  const [peek] = await tx.select({ employeeId: leaveRequests.employeeId }).from(leaveRequests).where(eq(leaveRequests.id, requestId));
  if (!peek) throw new DomainError("This leave request no longer exists.");
  await lockEmployeeLeave(tx, peek.employeeId);
  const [req] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, requestId)).for("update");
  if (req.status !== "pending") throw new DomainError(`This leave request is already ${req.status}.`);

  const recount = await expandForEmployee(req.employeeId, req, tx);
  if (!recount.ok) throw new DomainError(`This request can’t be approved as submitted: ${recount.error} Ask the requester to cancel and resubmit.`);
  const [policy] = await tx.select().from(leavePolicies).where(eq(leavePolicies.id, req.policyId));
  const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.id, req.leaveTypeId));

  const updated: LeaveRequestRow = { ...req, days: recount.days, units: recount.units };
  await releaseReserve(tx, req, approverId, "Hold released on approval");
  const consume = new Map([...unitsByYear(recount.days)].map(([y, v]) => [y, -v.units]));
  await postPerYear(tx, updated, "consume", consume, approverId);

  if (!policy?.unlimited) {
    // Per leave year, under the lock: days in a later year can only use what carries over.
    const years = [...new Set(recount.days.map((d) => Number(d.date.slice(0, 4))))];
    const check = await leaveYearCheck(tx, req.employeeId, req.leaveTypeId, new Map(), years.length ? years : [Number(req.startDate.slice(0, 4))], req.endDate);
    if (check.negative) {
      throw new DomainError(
        `Approving would leave ${type?.name ?? "this leave type"} for ${check.negative.year} below zero (${check.negative.balance / 2} days). Reject it or ask an admin to adjust the balance first.`,
      );
    }
  }

  await tx
    .update(leaveRequests)
    .set({ status: "approved", days: recount.days, units: recount.units, decidedAt: new Date(), decidedBy: approverId, decisionComment: comment })
    .where(eq(leaveRequests.id, req.id));
  await publishEvent(tx, "leave.approved", {
    requestId: req.id,
    employeeId: req.employeeId,
    leaveTypeCode: type?.code ?? null,
    startDate: req.startDate,
    endDate: req.endDate,
    dates: recount.days.map((d) => d.date),
    // Per-day portions so presence shows "On leave" only while the person is actually off:
    // a half first/last day of a multi-day request stays a half day (PRES-03).
    days: recount.days.map((d) => ({ date: d.date, portion: d.portion })),
    label: type?.name ?? null,
    halfDay: recount.days.length === 1 && recount.days[0]?.units === 1,
    approverId,
  });
  await publish(tx, channels.approvals, { type: "leave.updated", id: req.id });
  return { ...updated, status: "approved" as const };
}

export async function applyRejection(tx: DbOrTx, requestId: string, approverId: string | null, comment: string | null) {
  const [peek] = await tx.select({ employeeId: leaveRequests.employeeId }).from(leaveRequests).where(eq(leaveRequests.id, requestId));
  if (!peek) return;
  await lockEmployeeLeave(tx, peek.employeeId);
  const [req] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, requestId)).for("update");
  if (req.status !== "pending") return;
  await releaseReserve(tx, req, approverId, "Hold released on rejection");
  await tx.update(leaveRequests).set({ status: "rejected", decidedAt: new Date(), decidedBy: approverId, decisionComment: comment }).where(eq(leaveRequests.id, req.id));
  await publishEvent(tx, "leave.rejected", { requestId: req.id, employeeId: req.employeeId });
}

/** Pending request withdrawn (via the approvals kernel or an admin). Idempotent. */
export async function applyPendingCancel(tx: DbOrTx, requestId: string, cancelledBy: string | null, reason: string | null) {
  const [peek] = await tx.select({ employeeId: leaveRequests.employeeId }).from(leaveRequests).where(eq(leaveRequests.id, requestId));
  if (!peek) return;
  await lockEmployeeLeave(tx, peek.employeeId);
  const [req] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, requestId)).for("update");
  if (req.status !== "pending") return;
  await releaseReserve(tx, req, cancelledBy, "Hold released on cancellation");
  await tx.update(leaveRequests).set({ status: "cancelled", cancelledAt: new Date(), cancelledBy, cancelReason: reason }).where(eq(leaveRequests.id, req.id));
  await publishEvent(tx, "leave.cancelled", { requestId: req.id, employeeId: req.employeeId, wasApproved: false, dates: req.days.map((d) => d.date) });
}

/** Approved request cancelled: reverse everything it currently consumes. */
export async function applyApprovedCancel(tx: DbOrTx, req: LeaveRequestRow, cancelledBy: string | null, reason: string | null) {
  const net = await requestNetByYear(tx, req.id, ["consume", "reversal", "calendar_adjustment"]);
  for (const [year, v] of net) {
    if (v.units === 0) continue;
    await postEntry(tx, {
      employeeId: req.employeeId,
      leaveTypeId: req.leaveTypeId,
      kind: "reversal",
      units: -v.units,
      effectiveDate: req.days.find((d) => d.date.startsWith(String(year)))?.date ?? req.startDate,
      idempotencyKey: `reversal:${req.id}:${year}`,
      requestId: req.id,
      policyId: req.policyId,
      createdBy: cancelledBy,
      note: reason,
    });
  }
  await tx.update(leaveRequests).set({ status: "cancelled", cancelledAt: new Date(), cancelledBy, cancelReason: reason }).where(eq(leaveRequests.id, req.id));
  await publishEvent(tx, "leave.cancelled", { requestId: req.id, employeeId: req.employeeId, wasApproved: true, dates: req.days.map((d) => d.date) });
}

/** Units of `days` per year. */
export function perYearUnits(days: readonly LeaveDay[]): Map<number, number> {
  return new Map([...unitsByYear(days)].map(([y, v]) => [y, v.units]));
}

export async function activeLeaveTypes(conn: DbOrTx = db): Promise<LeaveTypeRow[]> {
  return conn.select().from(leaveTypes).where(and(eq(leaveTypes.active, true))).orderBy(asc(leaveTypes.sortOrder), asc(leaveTypes.name));
}

/** First manager up the reporting line who approves leave org-wide (skipping team leads). */
async function nearestOrgApprover(requesterId: string, orgApprovers: ReadonlySet<string>, conn: DbOrTx): Promise<string | null> {
  const seen = new Set<string>([requesterId]);
  let current = requesterId;
  for (let depth = 0; depth < 10; depth++) {
    const [row] = await conn.select({ m: employees.reportingManagerId }).from(employees).where(eq(employees.id, current));
    const next = row?.m ?? null;
    if (!next || seen.has(next)) return null;
    if (orgApprovers.has(next)) return next;
    seen.add(next);
    current = next;
  }
  return null;
}

/**
 * LEAVE-04 routing. Starts from the kernel's default chain (Team Lead -> Manager; leads and
 * managers go straight to the next level) and makes the manager step precise: the nearest
 * manager up the reporting line who approves leave org-wide, rather than every org approver.
 * `routing` (leave settings) can drop either step.
 */
export async function leaveApprovalSteps(requesterId: string, routing: ApprovalRouting, conn: DbOrTx = db): Promise<ResolvedStep[]> {
  const chain = await defaultApprovalChain(requesterId, "leave.approve", conn);
  const orgApprovers = new Set(await employeesWithPermission("leave.approve", conn, { excludeId: requesterId }));
  const nearest = await nearestOrgApprover(requesterId, orgApprovers, conn);
  const steps = chain.map((s) => (s.label !== "Team Lead" && nearest && s.approverIds.length > 1 && s.approverIds.includes(nearest) ? { ...s, approverIds: [nearest] } : s));
  if (routing === "manager_only") {
    const withoutLead = steps.filter((s) => s.label !== "Team Lead");
    return withoutLead.length ? withoutLead : steps;
  }
  if (routing === "lead_only") return steps.slice(0, 1);
  return steps;
}
