import { and, eq, inArray, sql } from "drizzle-orm";
import type { SeedContext, SeedModule } from "@/platform/seed-types";
import { todayIn } from "@/platform/time";
import { createApprovalRequest, decideApproval } from "@/platform/approvals";
import { approvalSteps } from "@/platform/approvals/schema";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { employees } from "@/modules/org/schema";
import { runLeaveAccruals } from "./accrual-runner";
import { LEAVE_APPROVAL_TYPE } from "./approvals";
import { expandForEmployee, getLeaveSettings, leaveApprovalSteps, policyFor, requestPeriodLabel, reserveForRequest } from "./internal";
import { postEntry } from "./ledger";
import { formatUnits } from "./lib/units";
import { leavePolicies, leaveRequests, leaveTypes, type AccrualMethod, type DayPortion } from "./schema";

/**
 * Module "leave" idempotent seed. Owner: LEAVE.
 * Default company policy (editable in Settings › Leave policies — company policy, not
 * legal advice): annual 14 days (monthly accrual, carry up to 5 days, used by 31 Mar),
 * sick 8, casual 6, bereavement 3, unpaid (no limit). Then opening balances carried from
 * 2025, accruals to date, and a realistic set of requests run through the real approval
 * kernel (pending, approved, rejected, cancelled; unpaid leave for payroll LOP).
 */

const NOTE = "Company policy, editable by Admin. Not legal advice.";

type SeedType = {
  code: string;
  name: string;
  description: string;
  paid: boolean;
  color: string;
  sortOrder: number;
  policy: {
    accrualMethod: AccrualMethod;
    annualUnits: number;
    unlimited?: boolean;
    carryOverCapUnits?: number;
    carryOverExpiryMonths?: number | null;
    halfDayAllowed?: boolean;
    minNoticeDays?: number;
    maxBackdateDays?: number;
    maxConsecutiveUnits?: number | null;
    requiresAttachment?: boolean;
    attachmentAfterUnits?: number | null;
    prorateJoiners?: boolean;
  };
};

export const DEFAULT_LEAVE_TYPES: SeedType[] = [
  {
    code: "annual",
    name: "Annual leave",
    description: "Planned time off. Accrues monthly; up to 5 unused days carry into the next year and must be used by 31 March.",
    paid: true,
    color: "info",
    sortOrder: 10,
    policy: { accrualMethod: "monthly", annualUnits: 28, carryOverCapUnits: 10, carryOverExpiryMonths: 3, minNoticeDays: 3 },
  },
  {
    code: "sick",
    name: "Sick leave",
    description: "When you are unwell. Can be recorded up to 7 days after the fact; a medical certificate is needed for more than 2 days.",
    paid: true,
    color: "warning",
    sortOrder: 20,
    policy: { accrualMethod: "yearly", annualUnits: 16, maxBackdateDays: 7, requiresAttachment: true, attachmentAfterUnits: 4 },
  },
  {
    code: "casual",
    name: "Casual leave",
    description: "Short notice personal matters, up to 2 days at a time.",
    paid: true,
    color: "success",
    sortOrder: 30,
    policy: { accrualMethod: "yearly", annualUnits: 12, maxBackdateDays: 2, maxConsecutiveUnits: 4 },
  },
  {
    code: "bereavement",
    name: "Bereavement leave",
    description: "Time away after the loss of a close family member.",
    paid: true,
    color: "neutral",
    sortOrder: 40,
    policy: { accrualMethod: "yearly", annualUnits: 6, halfDayAllowed: false, maxBackdateDays: 7, prorateJoiners: false },
  },
  {
    code: "unpaid",
    name: "Unpaid leave",
    description: "Leave without pay once paid leave is used up. Payroll proposes a loss-of-pay deduction for approved days.",
    paid: false,
    color: "neutral",
    sortOrder: 50,
    policy: { accrualMethod: "none", annualUnits: 0, unlimited: true, minNoticeDays: 3, maxConsecutiveUnits: 60 },
  },
];

/** Opening 2026 balances carried over from 2025 (half-day units), by employee code. */
const OPENING_ANNUAL: Record<string, number> = {
  "EMP-005": 10,
  "EMP-003": 8,
  "EMP-004": 10,
  "EMP-006": 6,
  "EMP-007": 4,
  "EMP-008": 7,
  "EMP-009": 3,
  "EMP-010": 2,
  "EMP-011": 5,
};

type SeedRequest = {
  emp: string;
  type: string;
  start: string;
  end: string;
  startPortion?: DayPortion;
  endPortion?: DayPortion;
  reason: string;
  outcome: "pending" | "approved" | "rejected" | "cancelled";
  comment?: string;
};

const REQUESTS: SeedRequest[] = [
  { emp: "EMP-004", type: "annual", start: "2026-02-09", end: "2026-02-11", reason: "Family wedding in Jaipur", outcome: "approved" },
  { emp: "EMP-007", type: "annual", start: "2026-03-16", end: "2026-03-19", reason: "Festival travel to Ahmedabad, back after the holidays", outcome: "approved" },
  { emp: "EMP-008", type: "sick", start: "2026-04-14", end: "2026-04-14", reason: "Fever", outcome: "approved" },
  { emp: "EMP-002", type: "annual", start: "2026-08-17", end: "2026-08-21", reason: "Trip to Goa with family", outcome: "approved", comment: "Enjoy. Please hand over the Atlas API tickets to Dev." },
  { emp: "EMP-002", type: "sick", start: "2026-10-06", end: "2026-10-06", reason: "Dental procedure", outcome: "approved" },
  { emp: "EMP-013", type: "unpaid", start: "2026-10-19", end: "2026-10-20", reason: "Personal matter after annual leave ran out", outcome: "approved" },
  { emp: "EMP-010", type: "casual", start: "2026-11-13", end: "2026-11-13", reason: "Bank and ID-document errands", outcome: "rejected", comment: "Release week for Atlas; please pick another day." },
  { emp: "EMP-010", type: "annual", start: "2026-12-14", end: "2026-12-15", reason: "Visiting parents", outcome: "cancelled" },
  { emp: "EMP-011", type: "annual", start: "2026-11-23", end: "2026-11-25", reason: "Sister’s mehndi and barat", outcome: "approved" },
  { emp: "EMP-012", type: "annual", start: "2026-11-23", end: "2026-11-25", reason: "Thanksgiving week with family", outcome: "approved" },
  { emp: "EMP-006", type: "casual", start: "2026-11-24", end: "2026-11-24", startPortion: "first_half", endPortion: "first_half", reason: "Parent–teacher meeting", outcome: "approved" },
  { emp: "EMP-009", type: "annual", start: "2026-12-01", end: "2026-12-03", reason: "Short break before year-end design reviews", outcome: "approved" },
  { emp: "EMP-007", type: "annual", start: "2026-12-21", end: "2026-12-24", reason: "Year-end holiday", outcome: "approved" },
  { emp: "EMP-008", type: "sick", start: "2026-11-23", end: "2026-11-23", reason: "Migraine, couldn’t work", outcome: "pending" },
  { emp: "EMP-002", type: "annual", start: "2026-12-28", end: "2026-12-31", reason: "Year-end time off", outcome: "pending" },
  { emp: "EMP-004", type: "annual", start: "2027-01-04", end: "2027-01-08", reason: "Winter break in Murree", outcome: "pending" },
];

export const seed: SeedModule | null = {
  name: "leave",
  async run(ctx) {
    const { db } = ctx;
    const admin = ctx.employeeIdByCode.get("EMP-005") ?? null;
    await getLeaveSettings(db);

    // 1) Types + version-1 policies effective 1 Jan 2026.
    for (const t of DEFAULT_LEAVE_TYPES) {
      await db
        .insert(leaveTypes)
        .values({ code: t.code, name: t.name, description: t.description, paid: t.paid, color: t.color, sortOrder: t.sortOrder })
        .onConflictDoNothing({ target: leaveTypes.code });
      const [type] = await db.select().from(leaveTypes).where(eq(leaveTypes.code, t.code));
      const [existing] = await db.select({ id: leavePolicies.id }).from(leavePolicies).where(eq(leavePolicies.leaveTypeId, type.id));
      if (existing) continue;
      await db.insert(leavePolicies).values({
        leaveTypeId: type.id,
        version: 1,
        effectiveFrom: "2026-01-01",
        accrualMethod: t.policy.accrualMethod,
        annualUnits: t.policy.annualUnits,
        unlimited: t.policy.unlimited ?? false,
        carryOverCapUnits: t.policy.carryOverCapUnits ?? 0,
        carryOverExpiryMonths: t.policy.carryOverExpiryMonths ?? null,
        halfDayAllowed: t.policy.halfDayAllowed ?? true,
        minNoticeDays: t.policy.minNoticeDays ?? 0,
        maxBackdateDays: t.policy.maxBackdateDays ?? 0,
        maxConsecutiveUnits: t.policy.maxConsecutiveUnits ?? null,
        requiresAttachment: t.policy.requiresAttachment ?? false,
        attachmentAfterUnits: t.policy.attachmentAfterUnits ?? null,
        prorateJoiners: t.policy.prorateJoiners ?? true,
        note: NOTE,
        createdBy: admin,
      });
    }

    // 2) Opening balances carried over from 2025.
    const [annual] = await db.select().from(leaveTypes).where(eq(leaveTypes.code, "annual"));
    const annualPolicy = await policyFor(annual.id, "2026-01-01", db);
    for (const [code, units] of Object.entries(OPENING_ANNUAL)) {
      const employeeId = ctx.employeeIdByCode.get(code);
      if (!employeeId) continue;
      await db.transaction((tx) =>
        postEntry(tx, {
          employeeId,
          leaveTypeId: annual.id,
          kind: "carry_over",
          units,
          effectiveDate: "2026-01-01",
          period: "2026",
          policyId: annualPolicy?.id ?? null,
          idempotencyKey: `opening:2026:${employeeId}:${annual.id}`,
          note: "Opening balance carried over from 2025 (migrated from the leave spreadsheet)",
          createdBy: admin,
        }),
      );
    }

    // 3) Requests through the real approvals kernel (once), interleaved with the accrual
    //    engine so that Q1 leave is on the ledger before carried-over days expire (1 Apr),
    //    exactly as the daily job would have seen it.
    const today = todayIn("Asia/Kolkata", ctx.now);
    const seededIds = [...ctx.employeeIdByCode.values()];
    const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(leaveRequests).where(inArray(leaveRequests.employeeId, seededIds));
    const alreadySeeded = Number(n) > 0;
    const types = new Map((await db.select().from(leaveTypes)).map((t) => [t.code, t]));
    let created = 0;
    let postings = 0;
    let expiries = 0;
    const phases: { asOf: string; requests: SeedRequest[] }[] = [
      { asOf: "2026-03-31", requests: REQUESTS.filter((r) => r.start < "2026-04-01") },
      { asOf: today, requests: REQUESTS.filter((r) => r.start >= "2026-04-01") },
    ];
    for (const phase of phases) {
      const accruals = await runLeaveAccruals(phase.asOf < today ? phase.asOf : today, { createdBy: null });
      postings += accruals.accruals;
      expiries += accruals.expiries;
      if (alreadySeeded) continue;
      for (const r of phase.requests) {
        if (await seedRequest(ctx, r, types)) created++;
      }
    }
    ctx.log(`leave: ${postings} accrual postings, ${expiries} carry-over expiries`);
    if (alreadySeeded) {
      ctx.log("leave: requests already seeded");
      return;
    }
    ctx.log(`leave: ${created} requests seeded through the approvals kernel`);
  },
};

async function seedRequest(ctx: SeedContext, r: SeedRequest, types: Map<string, typeof leaveTypes.$inferSelect>): Promise<boolean> {
  const { db } = ctx;
  const employeeId = ctx.employeeIdByCode.get(r.emp);
  const type = types.get(r.type);
  if (!employeeId || !type) return false;
  const policy = await policyFor(type.id, r.start, db);
  if (!policy) return false;
  const startPortion = r.startPortion ?? "full";
  const endPortion = r.endPortion ?? "full";
  const expansion = await expandForEmployee(employeeId, { startDate: r.start, endDate: r.end, startPortion, endPortion }, db);
  if (!expansion.ok) {
    ctx.log(`leave: skipped ${r.emp} ${r.start}: ${expansion.error}`);
    return false;
  }
  const [emp] = await db.select({ name: employees.displayName }).from(employees).where(eq(employees.id, employeeId));
  const requestId = await db.transaction(async (tx) => {
    const [req] = await tx
      .insert(leaveRequests)
      .values({
        employeeId,
        leaveTypeId: type.id,
        policyId: policy.id,
        startDate: r.start,
        endDate: r.end,
        startPortion,
        endPortion,
        units: expansion.units,
        days: expansion.days,
        reason: r.reason,
        submittedAt: submittedAtFor(r, ctx.now),
      })
      .returning();
    await reserveForRequest(tx, req, employeeId);
    const steps = await leaveApprovalSteps(employeeId, "lead_then_manager", tx);
    const approval = await createApprovalRequest(tx, {
      type: LEAVE_APPROVAL_TYPE,
      subjectType: "leave_request",
      subjectId: req.id,
      requesterId: employeeId,
      title: `${type.name}: ${emp.name}, ${requestPeriodLabel(req)}`,
      summary: `${formatUnits(req.units)} · ${r.reason}`,
      href: `/leave/requests/${req.id}`,
      data: { leaveTypeCode: type.code, units: req.units, startDate: req.startDate, endDate: req.endDate },
      steps,
    });
    await tx.update(leaveRequests).set({ approvalRequestId: approval.id }).where(eq(leaveRequests.id, req.id));
    return { id: req.id, approvalId: approval.id };
  });

  if (r.outcome === "approved" || r.outcome === "rejected") {
    for (let guard = 0; guard < 4; guard++) {
      const [step] = await db
        .select()
        .from(approvalSteps)
        .where(and(eq(approvalSteps.requestId, requestId.approvalId), eq(approvalSteps.status, "pending")));
      if (!step) break;
      const approver = await loadActorForEmployee(step.approverIds[0], { userId: null, sessionId: null });
      if (!approver) break;
      await decideApproval(approver, {
        requestId: requestId.approvalId,
        decision: r.outcome === "rejected" ? "rejected" : "approved",
        comment: r.comment ?? (r.outcome === "rejected" ? "Please pick another day." : null),
      });
      if (r.outcome === "rejected") break;
    }
  } else if (r.outcome === "cancelled") {
    const owner = await loadActorForEmployee(employeeId, { userId: null, sessionId: null });
    if (owner) {
      const { cancelLeaveRequest } = await import("./service");
      await cancelLeaveRequest(owner, requestId.id, "Plans changed");
    }
  }
  return true;
}

/** Realistic submission time: sick leave the day after, other leave two weeks ahead (never in the future). */
function submittedAtFor(r: SeedRequest, now: Date): Date {
  const start = new Date(`${r.start}T05:00:00Z`);
  const t = new Date(start.getTime() + (r.type === "sick" ? 1 : -14) * 86_400_000);
  const latest = new Date(now.getTime() - (r.outcome === "pending" ? 26 : 2) * 3_600_000);
  return t < latest ? t : latest;
}
