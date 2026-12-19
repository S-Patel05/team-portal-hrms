import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can, scopedEmployeeIds, whereScoped, type Actor } from "@/platform/authz";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { cancelApprovalRequest, createApprovalRequest, decideApproval } from "@/platform/approvals";
import { approvalRequests, approvalSteps } from "@/platform/approvals/schema";
import { storeFile, IMAGE_TYPES, DOCUMENT_TYPES } from "@/platform/storage";
import { newId } from "@/platform/ids";
import { addDaysToDate, todayIn } from "@/platform/time";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import { calendarsForEmployees, holidayMapForCalendar } from "@/modules/holidays/service";
import { holidayCalendars } from "@/modules/holidays/schema";
import { LEAVE_APPROVAL_TYPE } from "./approvals";
import { runLeaveAccruals } from "./accrual-runner";
import {
  applyApprovedCancel,
  applyPendingCancel,
  companyWorkWeek,
  expandForEmployee,
  getLeaveSettings,
  leaveApprovalSteps,
  leaveYearCheck,
  perYearUnits,
  policyFor,
  requestPeriodLabel,
  reserveForRequest,
  type LeaveRequestRow,
  type PolicyRow,
} from "./internal";
import { availableUnits, balancesFor, balancesForMany, lockEmployeeLeave, postEntry, type BalanceBreakdown } from "./ledger";
import { daysBetween, daysClash, type ExcludedDay } from "./lib/days";
import { formatUnits } from "./lib/units";
import {
  leaveLedger,
  leavePolicies,
  leaveRequests,
  leaveSettings,
  leaveTypes,
  type AccrualMethod,
  type ApprovalRouting,
  type DayPortion,
  type LeaveDay,
  type LeaveStatus,
} from "./schema";
import { orgTimezone, orgToday } from "@/modules/settings/region";

/**
 * Module "leave" service (Actor-first DAL). Owner: LEAVE.
 * Every exported function takes `actor` first and authorizes with `can()/authorize()`;
 * list queries use `whereScoped()`. Mutations call `assertWritable()` (view-as is read-only)
 * and audit inside their transaction.
 */

// ================================================================== types

export interface LeaveTypeWithPolicy {
  id: string;
  code: string;
  name: string;
  description: string | null;
  paid: boolean;
  color: string;
  sortOrder: number;
  active: boolean;
  policy: PolicyRow | null;
}

export interface BalanceCard {
  leaveTypeId: string;
  code: string;
  name: string;
  color: string;
  paid: boolean;
  unlimited: boolean;
  annualUnits: number;
  accrualMethod: AccrualMethod;
  balance: BalanceBreakdown;
}

export interface RequestInput {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startPortion: DayPortion;
  endPortion: DayPortion;
  reason?: string | null;
}

export interface PolicyCheck {
  level: "error" | "warning";
  message: string;
  field?: string;
}

export interface LeavePreview {
  ok: boolean;
  days: LeaveDay[];
  excluded: ExcludedDay[];
  units: number;
  calendarDays: number;
  checks: PolicyCheck[];
  balanceBefore: number | null;
  balanceAfter: number | null;
  unlimited: boolean;
  attachmentRequired: boolean;
}

export interface PolicyInput {
  accrualMethod: AccrualMethod;
  annualUnits: number;
  unlimited: boolean;
  carryOverCapUnits: number;
  carryOverExpiryMonths: number | null;
  halfDayAllowed: boolean;
  minNoticeDays: number;
  maxBackdateDays: number;
  maxConsecutiveUnits: number | null;
  requiresAttachment: boolean;
  attachmentAfterUnits: number | null;
  prorateJoiners: boolean;
  note?: string | null;
}

// ================================================================== helpers

function currentYear(actor: Actor) {
  return Number(todayIn(actor.timezone).slice(0, 4));
}

function canSeeEmployeeLeave(actor: Actor, employeeId: string) {
  return employeeId === actor.employeeId || can(actor, "leave.manage", { employeeId }) || can(actor, "leave.approve", { employeeId });
}

async function employeeTimezone(employeeId: string) {
  const [e] = await db.select({ tz: employees.timezone }).from(employees).where(eq(employees.id, employeeId));
  return e?.tz ?? (await orgTimezone());
}

function validatePolicyInput(p: PolicyInput) {
  const errors: Record<string, string[]> = {};
  const nonNeg = (k: keyof PolicyInput, v: number | null) => {
    if (v !== null && (!Number.isInteger(v) || v < 0)) errors[k] = ["Must be zero or more"];
  };
  nonNeg("annualUnits", p.annualUnits);
  nonNeg("carryOverCapUnits", p.carryOverCapUnits);
  nonNeg("minNoticeDays", p.minNoticeDays);
  nonNeg("maxBackdateDays", p.maxBackdateDays);
  nonNeg("maxConsecutiveUnits", p.maxConsecutiveUnits);
  nonNeg("attachmentAfterUnits", p.attachmentAfterUnits);
  if (p.annualUnits > 730) errors.annualUnits = ["At most 365 days a year"];
  if (p.carryOverExpiryMonths !== null && (p.carryOverExpiryMonths < 1 || p.carryOverExpiryMonths > 11)) errors.carryOverExpiryMonths = ["Between 1 and 11 months"];
  if (!p.unlimited && p.accrualMethod !== "none" && p.annualUnits === 0) errors.annualUnits = ["Set an entitlement, or choose no accrual"];
  if (p.maxConsecutiveUnits !== null && p.maxConsecutiveUnits === 0) errors.maxConsecutiveUnits = ["Leave empty for no limit"];
  if (Object.keys(errors).length) throw new DomainError("Please check the highlighted policy fields.", errors);
}

function attachmentNeeded(policy: PolicyRow, units: number) {
  if (!policy.requiresAttachment) return false;
  return policy.attachmentAfterUnits === null || units > policy.attachmentAfterUnits;
}

// ================================================================== leave types & policies

export async function listLeaveTypes(actor: Actor, opts: { includeInactive?: boolean } = {}): Promise<LeaveTypeWithPolicy[]> {
  authorize(actor, "leave.self");
  const includeInactive = opts.includeInactive && can(actor, "leave.manage");
  const types = await db
    .select()
    .from(leaveTypes)
    .where(includeInactive ? undefined : eq(leaveTypes.active, true))
    .orderBy(asc(leaveTypes.sortOrder), asc(leaveTypes.name));
  const open = await db.select().from(leavePolicies).where(isNull(leavePolicies.effectiveTo));
  const byType = new Map(open.map((p) => [p.leaveTypeId, p]));
  return types.map((t) => ({ ...t, policy: byType.get(t.id) ?? null }));
}

export async function listPolicyHistory(actor: Actor, leaveTypeId: string) {
  authorize(actor, "leave.manage");
  return db
    .select({ policy: leavePolicies, createdByName: employees.displayName })
    .from(leavePolicies)
    .leftJoin(employees, eq(employees.id, leavePolicies.createdBy))
    .where(eq(leavePolicies.leaveTypeId, leaveTypeId))
    .orderBy(desc(leavePolicies.version));
}

export async function createLeaveType(
  actor: Actor,
  input: { code: string; name: string; description?: string | null; paid: boolean; color: string; effectiveFrom: string; policy: PolicyInput },
) {
  authorize(actor, "leave.manage");
  assertWritable(actor);
  const code = input.code.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{1,30}$/.test(code)) throw new DomainError("Use a short lowercase code (letters, numbers, dashes).", { code: ["Invalid code"] });
  if (!input.name.trim()) throw new DomainError("Give the leave type a name.", { name: ["Required"] });
  validatePolicyInput(input.policy);
  return db.transaction(async (tx) => {
    const [exists] = await tx.select({ id: leaveTypes.id }).from(leaveTypes).where(eq(leaveTypes.code, code));
    if (exists) throw new ConflictError(`A leave type with code “${code}” already exists.`);
    const [max] = await tx.select({ m: sql<number>`coalesce(max(${leaveTypes.sortOrder}), 0)` }).from(leaveTypes);
    const [type] = await tx
      .insert(leaveTypes)
      .values({ code, name: input.name.trim(), description: input.description?.trim() || null, paid: input.paid, color: input.color, sortOrder: Number(max?.m ?? 0) + 10 })
      .returning();
    const [policy] = await tx
      .insert(leavePolicies)
      .values({ ...input.policy, note: input.policy.note?.trim() || null, leaveTypeId: type.id, version: 1, effectiveFrom: input.effectiveFrom, createdBy: actor.employeeId })
      .returning();
    await audit(actor, "leave.type.create", { type: "leave_type", id: type.id }, { code, policyId: policy.id }, { tx });
    return { type, policy };
  });
}

export async function updateLeaveType(
  actor: Actor,
  id: string,
  input: { name: string; description?: string | null; paid: boolean; color: string; active: boolean; sortOrder?: number },
) {
  authorize(actor, "leave.manage");
  assertWritable(actor);
  if (!input.name.trim()) throw new DomainError("Give the leave type a name.", { name: ["Required"] });
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(leaveTypes).where(eq(leaveTypes.id, id));
    if (!before) throw new NotFoundError("Leave type not found.");
    const [after] = await tx
      .update(leaveTypes)
      .set({ name: input.name.trim(), description: input.description?.trim() || null, paid: input.paid, color: input.color, active: input.active, sortOrder: input.sortOrder ?? before.sortOrder })
      .where(eq(leaveTypes.id, id))
      .returning();
    const fields = (["name", "description", "paid", "color", "active", "sortOrder"] as const).filter((k) => before[k] !== after[k]);
    await audit(actor, "leave.type.update", { type: "leave_type", id }, { fields }, { tx });
    return after;
  });
}

/**
 * Change a leave type's policy. Creates a NEW VERSION effective from `effectiveFrom` and
 * closes the previous one the day before, so accruals already posted are untouched.
 * The current version can be replaced in place only when it starts on the same date and
 * nothing references it yet.
 */
export async function updatePolicy(actor: Actor, leaveTypeId: string, input: PolicyInput & { effectiveFrom: string }) {
  authorize(actor, "leave.manage");
  assertWritable(actor);
  validatePolicyInput(input);
  const { effectiveFrom, ...fields } = input;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`kw-leave-policy:${leaveTypeId}`}, 0))`);
    const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.id, leaveTypeId));
    if (!type) throw new NotFoundError("Leave type not found.");
    const [current] = await tx.select().from(leavePolicies).where(and(eq(leavePolicies.leaveTypeId, leaveTypeId), isNull(leavePolicies.effectiveTo)));
    const values = { ...fields, note: fields.note?.trim() || null };
    if (current && effectiveFrom < current.effectiveFrom) {
      throw new DomainError(`The new version must start on or after ${current.effectiveFrom}, when the current version started.`, { effectiveFrom: ["Too early"] });
    }
    if (current && effectiveFrom === current.effectiveFrom) {
      const [ref] = await tx
        .select({ n: sql<number>`count(*)` })
        .from(leaveLedger)
        .where(eq(leaveLedger.policyId, current.id));
      const [reqRef] = await tx.select({ n: sql<number>`count(*)` }).from(leaveRequests).where(eq(leaveRequests.policyId, current.id));
      if (Number(ref?.n ?? 0) + Number(reqRef?.n ?? 0) > 0) {
        throw new DomainError("This version is already in use. Choose a later effective date to create a new version.", { effectiveFrom: ["Already in use"] });
      }
      const [row] = await tx.update(leavePolicies).set({ ...values, createdBy: actor.employeeId }).where(eq(leavePolicies.id, current.id)).returning();
      await audit(actor, "leave.policy.update", { type: "leave_policy", id: row.id }, { leaveType: type.code, version: row.version, inPlace: true }, { tx });
      return row;
    }
    if (current) await tx.update(leavePolicies).set({ effectiveTo: addDaysToDate(effectiveFrom, -1) }).where(eq(leavePolicies.id, current.id));
    const [maxV] = await tx.select({ v: sql<number>`coalesce(max(${leavePolicies.version}), 0)` }).from(leavePolicies).where(eq(leavePolicies.leaveTypeId, leaveTypeId));
    const [row] = await tx
      .insert(leavePolicies)
      .values({ ...values, leaveTypeId, version: Number(maxV?.v ?? 0) + 1, effectiveFrom, createdBy: actor.employeeId })
      .returning();
    await audit(actor, "leave.policy.version", { type: "leave_policy", id: row.id }, { leaveType: type.code, version: row.version, effectiveFrom }, { tx });
    return row;
  });
}

export async function getSettings(actor: Actor) {
  authorize(actor, "leave.self");
  return getLeaveSettings();
}

export async function updateSettings(actor: Actor, input: { approvalRouting: ApprovalRouting; escalateAfterDays: number; showTypeToTeam: boolean }) {
  authorize(actor, "leave.manage");
  assertWritable(actor);
  if (!Number.isInteger(input.escalateAfterDays) || input.escalateAfterDays < 0 || input.escalateAfterDays > 30) {
    throw new DomainError("Escalation must be between 0 and 30 days.", { escalateAfterDays: ["0–30"] });
  }
  await getLeaveSettings();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(leaveSettings)
      .set({ ...input, updatedBy: actor.employeeId })
      .where(eq(leaveSettings.id, "leave"))
      .returning();
    await audit(actor, "leave.settings.update", { type: "leave_settings", id: "leave" }, { ...input }, { tx });
    return row;
  });
}

// ================================================================== balances & ledger

export async function balanceCardsFor(actor: Actor, employeeId: string = actor.employeeId): Promise<BalanceCard[]> {
  if (employeeId === actor.employeeId) authorize(actor, "leave.self");
  else if (!canSeeEmployeeLeave(actor, employeeId)) throw new ForbiddenError("You cannot view this person’s leave.");
  const [types, balances] = await Promise.all([listLeaveTypes(actor), balancesFor(employeeId, currentYear(actor))]);
  return types
    .filter((t) => t.policy)
    .map((t) => ({
      leaveTypeId: t.id,
      code: t.code,
      name: t.name,
      color: t.color,
      paid: t.paid,
      unlimited: t.policy!.unlimited,
      annualUnits: t.policy!.annualUnits,
      accrualMethod: t.policy!.accrualMethod,
      balance: balances.get(t.id) ?? { leaveTypeId: t.id, available: 0, pending: 0, used: 0, accrued: 0, carriedIn: 0, adjusted: 0 },
    }));
}

/** Org-wide (or team-scoped) balance overview for admins and approvers. */
export async function balanceOverview(actor: Actor) {
  if (!can(actor, "leave.manage") && !can(actor, "leave.approve")) throw new ForbiddenError();
  const perm = can(actor, "leave.manage") ? "leave.manage" : "leave.approve";
  const people = await db
    .select({ id: employees.id, name: employees.displayName, code: employees.employeeCode, designation: employees.designation, photoFileId: employees.photoFileId })
    .from(employees)
    .where(and(eq(employees.status, "active"), whereScoped(actor, perm, employees.id)))
    .orderBy(asc(employees.displayName));
  const types = (await listLeaveTypes(actor)).filter((t) => t.policy);
  const balances = await balancesForMany(
    people.map((p) => p.id),
    currentYear(actor),
  );
  return {
    types: types.map((t) => ({ id: t.id, code: t.code, name: t.name, unlimited: t.policy!.unlimited })),
    rows: people.map((p) => ({
      ...p,
      image: p.photoFileId ? `/api/files/${p.photoFileId}/avatar` : null,
      balances: Object.fromEntries(types.map((t) => [t.id, balances.get(p.id)?.get(t.id) ?? null])),
    })),
  };
}

export async function ledgerFor(actor: Actor, employeeId: string, opts: { leaveTypeId?: string; limit?: number } = {}) {
  if (employeeId === actor.employeeId) authorize(actor, "leave.self");
  else if (!canSeeEmployeeLeave(actor, employeeId)) throw new ForbiddenError("You cannot view this person’s leave.");
  const rows = await db
    .select({
      id: leaveLedger.id,
      kind: leaveLedger.kind,
      units: leaveLedger.units,
      effectiveDate: leaveLedger.effectiveDate,
      period: leaveLedger.period,
      requestId: leaveLedger.requestId,
      note: leaveLedger.note,
      createdAt: leaveLedger.createdAt,
      leaveTypeId: leaveLedger.leaveTypeId,
      leaveTypeName: leaveTypes.name,
      createdByName: employees.displayName,
    })
    .from(leaveLedger)
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveLedger.leaveTypeId))
    .leftJoin(employees, eq(employees.id, leaveLedger.createdBy))
    .where(and(eq(leaveLedger.employeeId, employeeId), opts.leaveTypeId ? eq(leaveLedger.leaveTypeId, opts.leaveTypeId) : undefined))
    .orderBy(asc(leaveLedger.effectiveDate), asc(leaveLedger.createdAt))
    .limit(opts.limit ?? 1000);
  // Running balance per type, newest first for display.
  const running = new Map<string, number>();
  const withRunning = rows.map((r) => {
    const next = (running.get(r.leaveTypeId) ?? 0) + r.units;
    running.set(r.leaveTypeId, next);
    return { ...r, balanceAfter: next };
  });
  return withRunning.reverse();
}

export type LedgerRow = Awaited<ReturnType<typeof ledgerFor>>[number];

/** LEAVE-07: manual adjustment with a reason, recorded in the ledger and the audit log. */
export async function adjustBalance(actor: Actor, input: { employeeId: string; leaveTypeId: string; units: number; reason: string; effectiveDate?: string }) {
  authorize(actor, "leave.manage", { employeeId: input.employeeId });
  assertWritable(actor);
  const reason = input.reason.trim();
  if (reason.length < 5) throw new DomainError("Explain the adjustment (at least a few words).", { reason: ["Required"] });
  if (!Number.isInteger(input.units) || input.units === 0) throw new DomainError("Enter a non-zero amount in half-day steps.", { units: ["Invalid amount"] });
  if (Math.abs(input.units) > 120) throw new DomainError("Adjustments are limited to 60 days at a time.", { units: ["Too large"] });
  const tz = await employeeTimezone(input.employeeId);
  const effectiveDate = input.effectiveDate ?? todayIn(tz);
  return db.transaction(async (tx) => {
    await lockEmployeeLeave(tx, input.employeeId);
    const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.id, input.leaveTypeId));
    if (!type) throw new NotFoundError("Leave type not found.");
    const [emp] = await tx.select({ id: employees.id, name: employees.displayName }).from(employees).where(eq(employees.id, input.employeeId));
    if (!emp) throw new NotFoundError("Employee not found.");
    const policy = await policyFor(type.id, effectiveDate, tx);
    const before = await availableUnits(tx, input.employeeId, type.id);
    if (!policy?.unlimited && before + input.units < 0) {
      throw new DomainError(`That would take ${emp.name}’s ${type.name} below zero (available: ${formatUnits(before)}).`, { units: ["Below zero"] });
    }
    const id = newId();
    await postEntry(tx, {
      employeeId: input.employeeId,
      leaveTypeId: type.id,
      kind: "adjustment",
      units: input.units,
      effectiveDate,
      idempotencyKey: `adjust:${id}`,
      policyId: policy?.id ?? null,
      note: reason,
      createdBy: actor.employeeId,
    });
    await audit(actor, "leave.balance.adjust", { type: "employee", id: input.employeeId }, { leaveType: type.code, units: input.units, reason }, { tx });
    await notify(
      {
        to: [input.employeeId],
        type: "leave.balance.adjusted",
        title: `Your ${type.name.toLowerCase()} balance was adjusted by ${formatUnits(input.units, { signed: true })}`,
        body: reason,
        href: "/leave/ledger",
        actorId: actor.employeeId,
      },
      tx,
    );
    return { balanceBefore: before, balanceAfter: before + input.units };
  });
}

/** Run the idempotent accrual engine now (admins; the worker also runs it daily). */
export async function runAccrualsNow(actor: Actor) {
  authorize(actor, "leave.manage");
  assertWritable(actor);
  const result = await runLeaveAccruals(await orgToday(), { createdBy: actor.employeeId });
  await audit(actor, "leave.accrual.run", { type: "leave_accrual" }, { ...result });
  return result;
}

// ================================================================== requests

async function evaluate(actor: Actor, employeeId: string, input: RequestInput, opts: { excludeRequestId?: string } = {}) {
  const [type] = await db.select().from(leaveTypes).where(eq(leaveTypes.id, input.leaveTypeId));
  if (!type || !type.active) throw new DomainError("Choose a leave type.", { leaveTypeId: ["Required"] });
  const policy = await policyFor(type.id, /^\d{4}-\d{2}-\d{2}$/.test(input.startDate) ? input.startDate : todayIn(actor.timezone));
  if (!policy) throw new DomainError(`${type.name} has no policy yet. Ask an admin to set one up.`);
  const expansion = await expandForEmployee(employeeId, input);
  const checks: PolicyCheck[] = [];
  const preview: LeavePreview = {
    ok: false,
    days: [],
    excluded: [],
    units: 0,
    calendarDays: 0,
    checks,
    balanceBefore: null,
    balanceAfter: null,
    unlimited: policy.unlimited,
    attachmentRequired: false,
  };
  if (!expansion.ok) {
    checks.push({ level: "error", message: expansion.error, field: expansion.field });
    return { type, policy, preview };
  }
  Object.assign(preview, { days: expansion.days, excluded: expansion.excluded, units: expansion.units, calendarDays: expansion.calendarDays });

  const tz = await employeeTimezone(employeeId);
  const today = todayIn(tz);
  const hasHalf = expansion.days.some((d) => d.portion !== "full");
  if (hasHalf && !policy.halfDayAllowed) checks.push({ level: "error", message: `${type.name} can only be taken in full days.`, field: "startPortion" });
  if (input.startDate < today) {
    const back = daysBetween(input.startDate, today);
    if (back > policy.maxBackdateDays) {
      checks.push({
        level: "error",
        message: policy.maxBackdateDays === 0 ? `${type.name} can’t start in the past.` : `${type.name} can be recorded at most ${policy.maxBackdateDays} days after the fact.`,
        field: "startDate",
      });
    }
  } else if (policy.minNoticeDays > 0) {
    const notice = daysBetween(today, input.startDate);
    if (notice < policy.minNoticeDays) {
      checks.push({ level: "error", message: `${type.name} needs ${policy.minNoticeDays} days’ notice; the earliest start is ${addDaysToDate(today, policy.minNoticeDays)}.`, field: "startDate" });
    }
  }
  if (policy.maxConsecutiveUnits !== null && expansion.units > policy.maxConsecutiveUnits) {
    checks.push({ level: "error", message: `${type.name} is limited to ${formatUnits(policy.maxConsecutiveUnits)} per request.`, field: "endDate" });
  }
  preview.attachmentRequired = attachmentNeeded(policy, expansion.units);

  // Overlaps with the employee's own pending or approved leave.
  const overlapping = await db
    .select({ id: leaveRequests.id, days: leaveRequests.days, startDate: leaveRequests.startDate, endDate: leaveRequests.endDate, status: leaveRequests.status })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, employeeId),
        inArray(leaveRequests.status, ["pending", "approved"]),
        lte(leaveRequests.startDate, input.endDate),
        gte(leaveRequests.endDate, input.startDate),
        opts.excludeRequestId ? ne(leaveRequests.id, opts.excludeRequestId) : undefined,
      ),
    );
  for (const o of overlapping) {
    const clash = daysClash(o.days, expansion.days);
    if (clash) {
      checks.push({ level: "error", message: `You already have ${o.status} leave on ${clash} (${requestPeriodLabel({ ...o, startPortion: "full", endPortion: "full" })}).`, field: "startDate" });
      break;
    }
  }

  if (!policy.unlimited) {
    // Per leave year (carry-over cap aware): January cannot be booked against December's
    // balance beyond what will actually carry over.
    const taking = perYearUnits(expansion.days);
    const check = await leaveYearCheck(db, employeeId, type.id, taking, [...taking.keys()], input.endDate);
    const before = check.headroom;
    preview.balanceBefore = before;
    preview.balanceAfter = before - expansion.units;
    if (check.negative || preview.balanceAfter < 0) {
      const laterYear = check.year > Number(today.slice(0, 4));
      checks.push({
        level: "error",
        message:
          laterYear && check.capIntoYear !== null
            ? `Not enough ${type.name.toLowerCase()} for ${check.year} yet: only ${formatUnits(check.capIntoYear)} can carry over from ${check.year - 1}, so you can book ${formatUnits(Math.max(before, 0))} in ${check.year} now and this needs ${formatUnits(expansion.units)}.`
            : `Not enough ${type.name.toLowerCase()}: you have ${formatUnits(Math.max(before, 0))} available and this needs ${formatUnits(expansion.units)}.`,
        field: "endDate",
      });
    }
  }
  if (expansion.excluded.some((e) => e.reason === "holiday")) {
    const names = [...new Set(expansion.excluded.filter((e) => e.reason === "holiday").map((e) => e.name))].join(", ");
    checks.push({ level: "warning", message: `Not counted: ${names}. Provisional holiday dates may move; approved leave is recounted only if an admin applies the change.` });
  }
  preview.ok = !checks.some((c) => c.level === "error");
  return { type, policy, preview };
}

/** Live preview for the request form (server-side day counting). */
export async function previewLeave(actor: Actor, input: RequestInput): Promise<LeavePreview> {
  authorize(actor, "leave.self");
  return (await evaluate(actor, actor.employeeId, input)).preview;
}

/** LEAVE-03/04: submit a request; holds the balance and opens an approval routed Team Lead → Manager. */
export async function createLeaveRequest(actor: Actor, input: RequestInput, attachment?: { filename: string; body: Buffer } | null) {
  authorize(actor, "leave.self");
  assertWritable(actor);
  const reason = input.reason?.trim() || null;
  if (reason && reason.length > 1000) throw new DomainError("Keep the reason under 1,000 characters.", { reason: ["Too long"] });
  const settings = await getLeaveSettings();

  return db.transaction(async (tx) => {
    await lockEmployeeLeave(tx, actor.employeeId);
    // Evaluate under the lock so concurrent submissions cannot both pass the balance check.
    const { type, policy, preview } = await evaluate(actor, actor.employeeId, input);
    const firstError = preview.checks.find((c) => c.level === "error");
    if (firstError) throw new DomainError(firstError.message, firstError.field ? { [firstError.field]: [firstError.message] } : undefined);
    if (preview.attachmentRequired && !attachment) {
      throw new DomainError(`Attach a supporting document (for example a medical certificate) for ${type.name.toLowerCase()} of this length.`, { attachment: ["Required"] });
    }
    const id = newId();
    let attachmentFileId: string | null = null;
    if (attachment) {
      const file = await storeFile(actor, {
        ownerKind: "leave.attachment",
        ownerId: id,
        filename: attachment.filename,
        body: attachment.body,
        allowedTypes: [...DOCUMENT_TYPES, ...IMAGE_TYPES],
        maxBytes: 10 * 1024 * 1024,
        tx,
      });
      attachmentFileId = file.id;
    }
    const [req] = await tx
      .insert(leaveRequests)
      .values({
        id,
        employeeId: actor.employeeId,
        leaveTypeId: type.id,
        policyId: policy.id,
        startDate: input.startDate,
        endDate: input.endDate,
        startPortion: input.startPortion,
        endPortion: input.startDate === input.endDate ? input.startPortion : input.endPortion,
        units: preview.units,
        days: preview.days,
        reason,
        attachmentFileId,
      })
      .returning();
    await reserveForRequest(tx, req, actor.employeeId);
    const steps = await leaveApprovalSteps(actor.employeeId, settings.approvalRouting, tx);
    const period = requestPeriodLabel(req);
    const approval = await createApprovalRequest(tx, {
      type: LEAVE_APPROVAL_TYPE,
      subjectType: "leave_request",
      subjectId: req.id,
      requesterId: actor.employeeId,
      title: `${type.name}: ${actor.name}, ${period}`,
      summary: `${formatUnits(req.units)}${reason ? ` · ${reason.slice(0, 140)}` : ""}`,
      href: `/leave/requests/${req.id}`,
      data: { leaveTypeCode: type.code, units: req.units, startDate: req.startDate, endDate: req.endDate },
      steps,
    });
    await tx.update(leaveRequests).set({ approvalRequestId: approval.id }).where(eq(leaveRequests.id, req.id));
    await audit(actor, "leave.request.create", { type: "leave_request", id: req.id }, { leaveType: type.code, startDate: req.startDate, endDate: req.endDate, units: req.units }, { tx });
    return { ...req, approvalRequestId: approval.id };
  });
}

/** LEAVE-05: cancel a pending or future approved request (admins: any, with a reason). */
export async function cancelLeaveRequest(actor: Actor, requestId: string, reasonRaw?: string | null) {
  assertWritable(actor);
  const reason = reasonRaw?.trim() || null;
  return db.transaction(async (tx) => {
    const [peek] = await tx.select({ employeeId: leaveRequests.employeeId }).from(leaveRequests).where(eq(leaveRequests.id, requestId));
    if (!peek) throw new NotFoundError("Leave request not found.");
    await lockEmployeeLeave(tx, peek.employeeId);
    const [req] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, requestId)).for("update");
    const isOwner = req.employeeId === actor.employeeId;
    const isAdmin = can(actor, "leave.manage", { employeeId: req.employeeId });
    if (!isOwner && !isAdmin) {
      await audit(actor, "leave.request.cancel", { type: "leave_request", id: req.id }, {}, { tx, outcome: "denied" });
      throw new ForbiddenError("Only the requester or a leave admin can cancel this request.");
    }
    if (req.status !== "pending" && req.status !== "approved") throw new ConflictError(`This request is already ${req.status}.`);
    const tz = await employeeTimezone(req.employeeId);
    const today = todayIn(tz);
    if (req.status === "approved" && req.startDate <= today && !isAdmin) {
      throw new DomainError("This leave has already started. Ask a leave admin to cancel or adjust it.");
    }
    if (!isOwner && !reason) throw new DomainError("Give a reason when cancelling someone else’s leave.", { reason: ["Required"] });

    const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.id, req.leaveTypeId));
    const [emp] = await tx.select({ name: employees.displayName }).from(employees).where(eq(employees.id, req.employeeId));
    if (req.status === "pending") {
      if (req.approvalRequestId) await cancelApprovalRequest(tx, isOwner ? actor : null, req.approvalRequestId);
      // The kernel's onCancelled hook releases the hold; make sure it happened (idempotent).
      await applyPendingCancel(tx, req.id, actor.employeeId, reason);
      await tx.update(leaveRequests).set({ cancelledBy: actor.employeeId, cancelReason: reason }).where(eq(leaveRequests.id, req.id));
    } else {
      await applyApprovedCancel(tx, req, actor.employeeId, reason);
      // Tell whoever approved it, plus the requester when an admin cancelled.
      const deciders = req.approvalRequestId
        ? (await tx.select({ by: approvalSteps.decidedBy }).from(approvalSteps).where(eq(approvalSteps.requestId, req.approvalRequestId))).map((s) => s.by).filter((x): x is string => !!x)
        : [];
      await notify(
        {
          to: [...deciders, ...(isOwner ? [] : [req.employeeId])],
          type: "leave.request.cancelled",
          title: `${isOwner ? emp?.name : actor.name} cancelled approved ${type?.name.toLowerCase() ?? "leave"} (${requestPeriodLabel(req)})`,
          body: reason ?? undefined,
          href: `/leave/requests/${req.id}`,
          entity: { type: "leave_request", id: req.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    await audit(actor, "leave.request.cancel", { type: "leave_request", id: req.id }, { wasStatus: req.status, onBehalf: !isOwner, reason }, { tx });
    return { id: req.id, status: "cancelled" as LeaveStatus };
  });
}

/** Approver acts from the leave page (delegates to the approvals kernel). */
export async function decideLeaveRequest(actor: Actor, requestId: string, decision: "approved" | "rejected", comment?: string | null) {
  authorize(actor, "leave.approve");
  const [req] = await db.select({ approvalRequestId: leaveRequests.approvalRequestId, employeeId: leaveRequests.employeeId }).from(leaveRequests).where(eq(leaveRequests.id, requestId));
  if (!req?.approvalRequestId) throw new NotFoundError("Leave request not found.");
  return decideApproval(actor, { requestId: req.approvalRequestId, decision, comment });
}

const requestColumns = {
  id: leaveRequests.id,
  employeeId: leaveRequests.employeeId,
  employeeName: employees.displayName,
  employeeCode: employees.employeeCode,
  photoFileId: employees.photoFileId,
  leaveTypeId: leaveRequests.leaveTypeId,
  leaveTypeName: leaveTypes.name,
  leaveTypeCode: leaveTypes.code,
  leaveTypeColor: leaveTypes.color,
  paid: leaveTypes.paid,
  startDate: leaveRequests.startDate,
  endDate: leaveRequests.endDate,
  startPortion: leaveRequests.startPortion,
  endPortion: leaveRequests.endPortion,
  units: leaveRequests.units,
  status: leaveRequests.status,
  reason: leaveRequests.reason,
  submittedAt: leaveRequests.submittedAt,
  decidedAt: leaveRequests.decidedAt,
  approvalRequestId: leaveRequests.approvalRequestId,
  hasAttachment: sql<boolean>`${leaveRequests.attachmentFileId} is not null`,
};

export async function listMyRequests(actor: Actor, opts: { year?: number } = {}) {
  authorize(actor, "leave.self");
  const year = opts.year ?? currentYear(actor);
  return db
    .select(requestColumns)
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
    .where(
      and(
        eq(leaveRequests.employeeId, actor.employeeId),
        or(lte(leaveRequests.startDate, `${year}-12-31`), eq(leaveRequests.status, "pending")),
        or(gte(leaveRequests.endDate, `${year}-01-01`), eq(leaveRequests.status, "pending")),
      ),
    )
    .orderBy(desc(leaveRequests.startDate));
}

export type LeaveRequestListItem = Awaited<ReturnType<typeof listMyRequests>>[number];

/** Requests of people the actor approves for (team scope for leads, org for managers/admins). */
export async function listTeamRequests(actor: Actor, opts: { status?: LeaveStatus | "upcoming"; limit?: number } = {}) {
  if (!can(actor, "leave.approve") && !can(actor, "leave.manage")) throw new ForbiddenError();
  const perm = can(actor, "leave.manage") ? "leave.manage" : "leave.approve";
  const today = todayIn(actor.timezone);
  return db
    .select(requestColumns)
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
    .where(
      and(
        whereScoped(actor, perm, leaveRequests.employeeId),
        ne(leaveRequests.employeeId, actor.employeeId),
        opts.status === "upcoming"
          ? and(eq(leaveRequests.status, "approved"), gte(leaveRequests.endDate, today))
          : opts.status
            ? eq(leaveRequests.status, opts.status)
            : undefined,
      ),
    )
    .orderBy(opts.status === "upcoming" ? asc(leaveRequests.startDate) : desc(leaveRequests.submittedAt))
    .limit(opts.limit ?? 200);
}

export async function getLeaveRequest(actor: Actor, requestId: string) {
  const [row] = await db
    .select({ ...requestColumns, days: leaveRequests.days, attachmentFileId: leaveRequests.attachmentFileId, decisionComment: leaveRequests.decisionComment, cancelReason: leaveRequests.cancelReason, cancelledAt: leaveRequests.cancelledAt, employeeTimezone: employees.timezone })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
    .where(eq(leaveRequests.id, requestId));
  if (!row) throw new NotFoundError("Leave request not found.");

  const steps = row.approvalRequestId
    ? await db.select().from(approvalSteps).where(eq(approvalSteps.requestId, row.approvalRequestId)).orderBy(asc(approvalSteps.stepIndex))
    : [];
  const isApprover = steps.some((s) => s.approverIds.includes(actor.employeeId));
  if (!canSeeEmployeeLeave(actor, row.employeeId) && !isApprover) {
    await audit(actor, "leave.request.read", { type: "leave_request", id: requestId }, {}, { outcome: "denied" });
    throw new ForbiddenError("You cannot view this leave request.");
  }
  const peopleIds = [...new Set(steps.flatMap((s) => [...s.approverIds, s.decidedBy, s.decidedOnBehalfOf]).filter((x): x is string => !!x))];
  const people = peopleIds.length ? await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, peopleIds)) : [];
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const [approval] = row.approvalRequestId ? await db.select({ status: approvalRequests.status, currentStep: approvalRequests.currentStep }).from(approvalRequests).where(eq(approvalRequests.id, row.approvalRequestId)) : [];
  const current = steps.find((s) => s.status === "pending");
  const today = todayIn(row.employeeTimezone);
  const isOwner = row.employeeId === actor.employeeId;
  const isAdmin = can(actor, "leave.manage", { employeeId: row.employeeId });
  return {
    request: row,
    steps: steps.map((s) => ({
      id: s.id,
      index: s.stepIndex,
      label: s.label,
      status: s.status,
      approvers: s.approverIds.map((id) => ({ id, name: nameOf.get(id) ?? "Former employee" })),
      decidedByName: s.decidedBy ? (nameOf.get(s.decidedBy) ?? null) : null,
      onBehalfOfName: s.decidedOnBehalfOf ? (nameOf.get(s.decidedOnBehalfOf) ?? null) : null,
      comment: s.comment,
      decidedAt: s.decidedAt,
    })),
    approvalStatus: approval?.status ?? null,
    permissions: {
      canCancel: !actor.readOnly && ((isOwner && (row.status === "pending" || (row.status === "approved" && row.startDate > today))) || (isAdmin && (row.status === "pending" || row.status === "approved"))),
      canDecide: !actor.readOnly && row.status === "pending" && !isOwner && !!current && current.approverIds.includes(actor.employeeId),
      isOwner,
      isAdmin,
    },
  };
}

export type LeaveRequestDetail = Awaited<ReturnType<typeof getLeaveRequest>>;

// ================================================================== team calendar

export interface CalendarPerson {
  id: string;
  name: string;
  code: string;
  designation: string;
  image: string | null;
  calendarCode: string | null;
  isSelf: boolean;
}

export interface CalendarLeave {
  requestId: string | null;
  employeeId: string;
  status: "approved" | "pending";
  /** Null when the viewer may not see the type ("Out"). */
  typeName: string | null;
  color: string | null;
  days: LeaveDay[];
}

/**
 * LEAVE-06: team leave calendar for a month. Everyone sees the members of their own teams;
 * approvers see their approval scope; admins see everyone. Colleagues' leave types are
 * hidden unless the viewer approves for them or settings allow it (sick leave is private).
 */
export async function teamCalendar(actor: Actor, opts: { month: string; teamId?: string | null }) {
  authorize(actor, "leave.self");
  if (!/^\d{4}-\d{2}$/.test(opts.month)) throw new DomainError("Invalid month.");
  const from = `${opts.month}-01`;
  const [y, m] = opts.month.split("-").map(Number);
  const to = `${opts.month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const settings = await getLeaveSettings();

  // Visible people.
  const myTeamIds = [...actor.teamIds];
  const teamMembers = myTeamIds.length
    ? (await db.select({ id: teamMemberships.employeeId }).from(teamMemberships).where(and(inArray(teamMemberships.teamId, myTeamIds), isNull(teamMemberships.leftAt)))).map((r) => r.id)
    : [];
  const approveScope = scopedEmployeeIds(actor, "leave.approve");
  const manageScope = scopedEmployeeIds(actor, "leave.manage");
  const orgWide = approveScope === "all" || manageScope === "all";
  const visible = new Set<string>([actor.employeeId, ...teamMembers, ...(Array.isArray(approveScope) ? approveScope : [])]);

  let filterIds: string[] | null = null;
  if (opts.teamId) {
    filterIds = (await db.select({ id: teamMemberships.employeeId }).from(teamMemberships).where(and(eq(teamMemberships.teamId, opts.teamId), isNull(teamMemberships.leftAt)))).map((r) => r.id);
  }
  const people = await db
    .select({ id: employees.id, name: employees.displayName, code: employees.employeeCode, designation: employees.designation, photoFileId: employees.photoFileId })
    .from(employees)
    .where(
      and(
        eq(employees.status, "active"),
        orgWide ? undefined : inArray(employees.id, [...visible]),
        filterIds ? inArray(employees.id, filterIds.length ? filterIds : [actor.employeeId]) : undefined,
      ),
    )
    .orderBy(asc(employees.displayName));
  const ids = people.map((p) => p.id);
  const calendars = await calendarsForEmployees(ids);

  const rows = ids.length
    ? await db
        .select({
          id: leaveRequests.id,
          employeeId: leaveRequests.employeeId,
          status: leaveRequests.status,
          days: leaveRequests.days,
          typeName: leaveTypes.name,
          color: leaveTypes.color,
        })
        .from(leaveRequests)
        .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
        .where(and(inArray(leaveRequests.employeeId, ids), inArray(leaveRequests.status, ["approved", "pending"]), lte(leaveRequests.startDate, to), gte(leaveRequests.endDate, from)))
    : [];
  const leaves: CalendarLeave[] = rows.map((r) => {
    const privileged = r.employeeId === actor.employeeId || can(actor, "leave.approve", { employeeId: r.employeeId }) || can(actor, "leave.manage", { employeeId: r.employeeId });
    const showType = privileged || settings.showTypeToTeam;
    return {
      requestId: privileged ? r.id : null,
      employeeId: r.employeeId,
      status: r.status as "approved" | "pending",
      typeName: showType ? r.typeName : null,
      color: showType ? r.color : null,
      days: r.days.filter((d) => d.date >= from && d.date <= to),
    };
  });

  // Holidays for the calendars in view (always show PK and US).
  const allCalendars = await db.select().from(holidayCalendars).orderBy(asc(holidayCalendars.code));
  const holidaysByCalendar: Record<string, { date: string; name: string }[]> = {};
  for (const cal of allCalendars) {
    const map = await holidayMapForCalendar(cal.id, from, to);
    holidaysByCalendar[cal.code] = [...map].map(([date, name]) => ({ date, name }));
  }
  const provisional = await db.execute<{ date: string; name: string; code: string }>(sql`
    select h.date::text as date, h.name, c.code from holidays h join holiday_calendars c on c.id = h.calendar_id
    where h.provisional and h.date between ${from} and ${to}
  `);

  const teamOptions = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(and(isNull(teams.archivedAt), orgWide ? undefined : myTeamIds.length || actor.ledTeamIds.length ? inArray(teams.id, [...new Set([...myTeamIds, ...actor.ledTeamIds])]) : sql`false`))
    .orderBy(asc(teams.name));

  return {
    month: opts.month,
    from,
    to,
    workWeek: await companyWorkWeek(),
    people: people.map<CalendarPerson>((p) => ({
      id: p.id,
      name: p.name,
      code: p.code,
      designation: p.designation,
      image: p.photoFileId ? `/api/files/${p.photoFileId}/avatar` : null,
      calendarCode: calendars.get(p.id)?.code ?? null,
      isSelf: p.id === actor.employeeId,
    })),
    leaves,
    calendars: allCalendars.map((c) => ({ code: c.code, name: c.name })),
    holidays: holidaysByCalendar,
    provisional: provisional.rows.map((r) => ({ date: r.date, name: r.name, code: r.code })),
    teams: teamOptions,
  };
}

export type TeamCalendarData = Awaited<ReturnType<typeof teamCalendar>>;

// ================================================================== calendar-change impact (PITFALLS E3)

/**
 * Approved leave whose working-day count changed because the holiday calendar changed
 * after approval. Nothing is rewritten silently: an admin applies each adjustment.
 */
export async function calendarImpact(actor: Actor) {
  authorize(actor, "leave.manage");
  const yearStart = `${currentYear(actor)}-01-01`;
  const rows = await db
    .select({ request: leaveRequests, employeeName: employees.displayName, typeName: leaveTypes.name })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
    .where(and(inArray(leaveRequests.status, ["approved", "pending"]), gte(leaveRequests.endDate, yearStart)));
  const out: {
    requestId: string;
    employeeName: string;
    typeName: string;
    status: string;
    period: string;
    frozenUnits: number;
    recountedUnits: number | null;
    added: string[];
    removed: string[];
    error: string | null;
  }[] = [];
  for (const r of rows) {
    const recount = await expandForEmployee(r.request.employeeId, r.request);
    const oldDates = new Set(r.request.days.map((d) => `${d.date}:${d.units}`));
    const newDays = recount.ok ? recount.days : [];
    const newDates = new Set(newDays.map((d) => `${d.date}:${d.units}`));
    const changed = !recount.ok || recount.units !== r.request.units || [...oldDates].some((d) => !newDates.has(d)) || [...newDates].some((d) => !oldDates.has(d));
    if (!changed) continue;
    out.push({
      requestId: r.request.id,
      employeeName: r.employeeName,
      typeName: r.typeName,
      status: r.request.status,
      period: requestPeriodLabel(r.request),
      frozenUnits: r.request.units,
      recountedUnits: recount.ok ? recount.units : null,
      added: newDays.filter((d) => !oldDates.has(`${d.date}:${d.units}`)).map((d) => d.date),
      removed: r.request.days.filter((d) => !newDates.has(`${d.date}:${d.units}`)).map((d) => d.date),
      error: recount.ok ? null : recount.error,
    });
  }
  return out;
}

export type CalendarImpactRow = Awaited<ReturnType<typeof calendarImpact>>[number];

/** Apply a recount to an approved request: post the difference and update its frozen days. */
export async function applyCalendarAdjustment(actor: Actor, requestId: string) {
  authorize(actor, "leave.manage");
  assertWritable(actor);
  return db.transaction(async (tx) => {
    const [peek] = await tx.select({ employeeId: leaveRequests.employeeId }).from(leaveRequests).where(eq(leaveRequests.id, requestId));
    if (!peek) throw new NotFoundError("Leave request not found.");
    await lockEmployeeLeave(tx, peek.employeeId);
    const [req] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, requestId)).for("update");
    if (req.status !== "approved") throw new ConflictError("Only approved leave is recounted here; pending requests are recounted when approved.");
    const recount = await expandForEmployee(req.employeeId, req, tx);
    if (!recount.ok) throw new DomainError(`The dates no longer contain working days (${recount.error}). Cancel the request instead.`);
    const before = perYearUnits(req.days);
    const after = perYearUnits(recount.days);
    const years = new Set([...before.keys(), ...after.keys()]);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)` }).from(leaveLedger).where(and(eq(leaveLedger.requestId, req.id), eq(leaveLedger.kind, "calendar_adjustment")));
    for (const year of years) {
      const delta = (before.get(year) ?? 0) - (after.get(year) ?? 0); // positive = units returned
      if (delta === 0) continue;
      await postEntry(tx, {
        employeeId: req.employeeId,
        leaveTypeId: req.leaveTypeId,
        kind: "calendar_adjustment",
        units: delta,
        effectiveDate: recount.days.find((d) => d.date.startsWith(String(year)))?.date ?? req.startDate,
        idempotencyKey: `caladj:${req.id}:${Number(n) + 1}:${year}`,
        requestId: req.id,
        policyId: req.policyId,
        createdBy: actor.employeeId,
        note: `Holiday calendar changed: recounted ${formatUnits(req.units)} → ${formatUnits(recount.units)}`,
      });
    }
    await tx.update(leaveRequests).set({ days: recount.days, units: recount.units }).where(eq(leaveRequests.id, req.id));
    await audit(actor, "leave.request.recount", { type: "leave_request", id: req.id }, { fromUnits: req.units, toUnits: recount.units }, { tx });
    await notify(
      {
        to: [req.employeeId],
        type: "leave.balance.adjusted",
        title: `Your leave ${requestPeriodLabel(req)} was recounted: ${formatUnits(req.units)} → ${formatUnits(recount.units)}`,
        body: "The holiday calendar changed after your leave was approved.",
        href: `/leave/requests/${req.id}`,
        actorId: actor.employeeId,
      },
      tx,
    );
    return { fromUnits: req.units, toUnits: recount.units };
  });
}

// ================================================================== dashboard helpers

/** Approved/pending leave of people visible to the actor, overlapping [from, to]. */
export async function whoIsOut(actor: Actor, opts: { from: string; to: string }) {
  authorize(actor, "leave.self");
  const data = await teamCalendar(actor, { month: opts.from.slice(0, 7) });
  const byId = new Map(data.people.map((p) => [p.id, p]));
  return data.leaves
    .filter((l) => l.status === "approved" && l.days.some((d) => d.date >= opts.from && d.date <= opts.to))
    .map((l) => ({ person: byId.get(l.employeeId)!, typeName: l.typeName, days: l.days.filter((d) => d.date >= opts.from && d.date <= opts.to) }))
    .filter((x) => x.person && !x.person.isSelf);
}

export type { LeaveRequestRow };
