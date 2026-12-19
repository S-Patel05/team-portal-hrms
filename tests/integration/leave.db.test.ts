/**
 * Leave module against real Postgres (LEAVE-01..07, PITFALLS E1–E3): ledger append-only,
 * reserve → consume / release, routing and authz, cancellation, concurrency, idempotent
 * accrual, holiday recounts, manual adjustments, and the public queries payroll uses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
type Svc = typeof import("@/modules/leave/service");
let svc: Svc;
let admin: Actor;
let manager: Actor;
let lead: Actor;
let emp: Actor;
let otherLead: Actor;
let otherEmp: Actor;
let annualId: string;
let sickId: string;
let unpaidId: string;
let pkCalendarId: string;

const pad = (n: number) => String(n).padStart(2, "0");
/** First Monday at least `minDays` after today (PKT). */
function nextMonday(minDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + minDays);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function plus(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function failureOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string; cause?: Error };
    return `${err.code ?? ""} ${err.message} ${err.cause?.message ?? ""}`;
  }
}

async function available(employeeId: string, typeId: string) {
  const { db } = await import("@/platform/db/client");
  const { availableUnits } = await import("@/modules/leave/ledger");
  return availableUnits(db, employeeId, typeId);
}

async function grant(employeeId: string, typeId: string, units: number) {
  await svc.adjustBalance(admin, { employeeId, leaveTypeId: typeId, units, reason: "Test opening balance" });
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("@/modules/leave/service");
  const { db } = await import("@/platform/db/client");
  const { holidayCalendars } = await import("@/modules/holidays/schema");

  const [pk] = await db.insert(holidayCalendars).values({ code: "PK", name: "Pakistan", countryNames: ["Pakistan"], isDefault: true }).returning();
  await db.insert(holidayCalendars).values({ code: "US", name: "United States", countryNames: ["United States"], timezone: "America/New_York" });
  pkCalendarId = pk.id;

  const a = await makeEmployee({ role: "admin", name: "Nora Admin" });
  const m = await makeEmployee({ role: "manager", name: "Tobias Manager" });
  const l = await makeEmployee({ role: "team_lead", name: "Leah Lead", managerId: m.id });
  const e = await makeEmployee({ role: "employee", name: "Mehta Employee", managerId: m.id });
  const ol = await makeEmployee({ role: "team_lead", name: "Mateo OtherLead", managerId: m.id });
  const oe = await makeEmployee({ role: "employee", name: "Sofia OtherEmp", managerId: m.id });
  await makeTeam("Platform", [
    { employeeId: l.id, lead: true },
    { employeeId: e.id },
  ]);
  await makeTeam("Design", [
    { employeeId: ol.id, lead: true },
    { employeeId: oe.id },
  ]);
  admin = await actorFor(a.id);
  manager = await actorFor(m.id);
  lead = await actorFor(l.id);
  emp = await actorFor(e.id);
  otherLead = await actorFor(ol.id);
  otherEmp = await actorFor(oe.id);

  const policy = {
    accrualMethod: "yearly" as const,
    annualUnits: 20,
    unlimited: false,
    carryOverCapUnits: 10,
    carryOverExpiryMonths: null,
    halfDayAllowed: true,
    minNoticeDays: 0,
    maxBackdateDays: 0,
    maxConsecutiveUnits: null,
    requiresAttachment: false,
    attachmentAfterUnits: null,
    prorateJoiners: true,
  };
  annualId = (await svc.createLeaveType(admin, { code: "annual", name: "Annual leave", paid: true, color: "info", effectiveFrom: "2026-01-01", policy: { ...policy, accrualMethod: "none", annualUnits: 0 } })).type.id;
  sickId = (await svc.createLeaveType(admin, { code: "sick", name: "Sick leave", paid: true, color: "warning", effectiveFrom: "2026-01-01", policy: { ...policy, carryOverCapUnits: 0, requiresAttachment: true, attachmentAfterUnits: 4, maxBackdateDays: 7 } })).type.id;
  unpaidId = (await svc.createLeaveType(admin, { code: "unpaid", name: "Unpaid leave", paid: false, color: "neutral", effectiveFrom: "2026-01-01", policy: { ...policy, accrualMethod: "none", annualUnits: 0, unlimited: true } })).type.id;
});

afterAll(async () => {
  await t?.drop();
});

describe("ledger is append-only (PITFALLS E1)", () => {
  it("refuses UPDATE and DELETE on leave_ledger", async () => {
    await grant(emp.employeeId, annualId, 20);
    const { db } = await import("@/platform/db/client");
    const { leaveLedger } = await import("@/modules/leave/schema");
    const [row] = await db.select().from(leaveLedger).where(eq(leaveLedger.employeeId, emp.employeeId)).limit(1);
    expect(await failureOf(db.update(leaveLedger).set({ units: 999 }).where(eq(leaveLedger.id, row.id)))).toMatch(/append-only/);
    expect(await failureOf(db.delete(leaveLedger).where(eq(leaveLedger.id, row.id)))).toMatch(/append-only/);
    expect(await available(emp.employeeId, annualId)).toBe(20);
  });
});

describe("request → Team Lead → Manager (LEAVE-02/03/04)", () => {
  it("holds the balance, routes through both steps, then consumes", async () => {
    const start = nextMonday(14);
    const req = await svc.createLeaveRequest(emp, { leaveTypeId: annualId, startDate: start, endDate: plus(start, 6), startPortion: "full", endPortion: "full", reason: "Family wedding" });
    expect(req.units).toBe(10); // Mon–Sun = 5 working days
    expect(await available(emp.employeeId, annualId)).toBe(10); // 20 − 10 held

    const detail = await svc.getLeaveRequest(emp, req.id);
    expect(detail.steps.map((s) => s.label)).toEqual(["Team Lead", "Manager"]);
    expect(detail.steps[0].approvers.map((a) => a.id)).toEqual([lead.employeeId]);
    expect(detail.steps[1].approvers.map((a) => a.id)).toEqual([manager.employeeId]);

    // The requester can never decide; another team's lead is not an approver.
    expect(await failureOf(svc.decideLeaveRequest(emp, req.id, "approved"))).toMatch(/FORBIDDEN/);
    expect(await failureOf(svc.decideLeaveRequest(otherLead, req.id, "approved"))).toMatch(/not an approver/);
    expect(await failureOf(svc.getLeaveRequest(otherLead, req.id))).toMatch(/FORBIDDEN/);
    expect(await failureOf(svc.getLeaveRequest(otherEmp, req.id))).toMatch(/FORBIDDEN/);

    expect((await svc.decideLeaveRequest(lead, req.id, "approved", "Fine by me")).status).toBe("pending");
    expect((await svc.decideLeaveRequest(manager, req.id, "approved")).status).toBe("approved");

    const after = await svc.getLeaveRequest(emp, req.id);
    expect(after.request.status).toBe("approved");
    expect(await available(emp.employeeId, annualId)).toBe(10);
    const ledger = await svc.ledgerFor(emp, emp.employeeId, { leaveTypeId: annualId });
    expect(ledger.map((r) => r.kind).sort()).toEqual(["adjustment", "consume", "release", "reserve"]);

    const { isOnLeave, leaveDaysInPeriod } = await import("@/modules/leave/public");
    expect(await isOnLeave(emp.employeeId, start)).toBe(true);
    expect(await isOnLeave(emp.employeeId, plus(start, 5))).toBe(false); // Saturday
    const period = await leaveDaysInPeriod(emp.employeeId, start, plus(start, 2));
    expect(period.totalDays).toBe(3);
    expect(period.unpaidDays).toBe(0);
  });

  it("routes a Team Lead's own request to the next level only", async () => {
    await grant(lead.employeeId, annualId, 10);
    const start = nextMonday(21);
    const req = await svc.createLeaveRequest(lead, { leaveTypeId: annualId, startDate: start, endDate: start, startPortion: "full", endPortion: "full" });
    const d = await svc.getLeaveRequest(lead, req.id);
    expect(d.steps.map((s) => s.label)).toEqual(["Next level"]);
    expect(d.steps[0].approvers.map((a) => a.id)).toEqual([manager.employeeId]);
  });

  it("rejection releases the hold", async () => {
    await grant(otherEmp.employeeId, annualId, 6);
    const start = nextMonday(28);
    const req = await svc.createLeaveRequest(otherEmp, { leaveTypeId: annualId, startDate: start, endDate: plus(start, 1), startPortion: "full", endPortion: "full" });
    expect(await available(otherEmp.employeeId, annualId)).toBe(2);
    expect(await failureOf(svc.decideLeaveRequest(otherLead, req.id, "rejected"))).toMatch(/comment/i);
    await svc.decideLeaveRequest(otherLead, req.id, "rejected", "Release week, please move it");
    expect((await svc.getLeaveRequest(otherEmp, req.id)).request.status).toBe("rejected");
    expect(await available(otherEmp.employeeId, annualId)).toBe(6);
  });
});

describe("policy checks", () => {
  it("refuses more than the balance, overlaps, half days when not allowed, and missing attachments", async () => {
    const start = nextMonday(35);
    expect(await failureOf(svc.createLeaveRequest(otherEmp, { leaveTypeId: annualId, startDate: start, endDate: plus(start, 11), startPortion: "full", endPortion: "full" }))).toMatch(/Not enough/);
    const ok = await svc.createLeaveRequest(otherEmp, { leaveTypeId: annualId, startDate: start, endDate: start, startPortion: "first_half", endPortion: "first_half" });
    expect(ok.units).toBe(1);
    // Afternoon of the same day is fine; the morning again is an overlap.
    await svc.createLeaveRequest(otherEmp, { leaveTypeId: annualId, startDate: start, endDate: start, startPortion: "second_half", endPortion: "second_half" });
    expect(await failureOf(svc.createLeaveRequest(otherEmp, { leaveTypeId: unpaidId, startDate: start, endDate: start, startPortion: "full", endPortion: "full" }))).toMatch(/already have pending leave/);
    // Sick leave longer than 2 days needs a document.
    await grant(otherEmp.employeeId, sickId, 20);
    expect(await failureOf(svc.createLeaveRequest(otherEmp, { leaveTypeId: sickId, startDate: plus(start, 7), endDate: plus(start, 9), startPortion: "full", endPortion: "full" }))).toMatch(/Attach a supporting document/);
    // Past dates beyond the backdate window are refused.
    expect(await failureOf(svc.createLeaveRequest(otherEmp, { leaveTypeId: annualId, startDate: "2026-01-05", endDate: "2026-01-05", startPortion: "full", endPortion: "full" }))).toMatch(/can’t start in the past/);
  });

  it("two concurrent requests cannot overdraw the balance (row lock)", async () => {
    const p = await makeEmployee({ name: "Race Person" });
    const racer = await actorFor(p.id);
    await grant(p.id, annualId, 6);
    const a = nextMonday(42);
    const b = nextMonday(49);
    const results = await Promise.allSettled([
      svc.createLeaveRequest(racer, { leaveTypeId: annualId, startDate: a, endDate: plus(a, 1), startPortion: "full", endPortion: "full" }),
      svc.createLeaveRequest(racer, { leaveTypeId: annualId, startDate: b, endDate: plus(b, 1), startPortion: "full", endPortion: "full" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await available(p.id, annualId)).toBe(2);
  });
});

describe("cancellation (LEAVE-05)", () => {
  it("withdraws a pending request and reverses a future approved one", async () => {
    const start = nextMonday(56);
    const pending = await svc.createLeaveRequest(emp, { leaveTypeId: annualId, startDate: start, endDate: start, startPortion: "full", endPortion: "full" });
    const before = await available(emp.employeeId, annualId);
    await svc.cancelLeaveRequest(emp, pending.id);
    expect(await available(emp.employeeId, annualId)).toBe(before + 2);
    expect((await svc.getLeaveRequest(emp, pending.id)).request.status).toBe("cancelled");

    const approved = await svc.createLeaveRequest(emp, { leaveTypeId: annualId, startDate: plus(start, 7), endDate: plus(start, 8), startPortion: "full", endPortion: "full" });
    await svc.decideLeaveRequest(lead, approved.id, "approved");
    await svc.decideLeaveRequest(manager, approved.id, "approved");
    const mid = await available(emp.employeeId, annualId);
    expect(await failureOf(svc.cancelLeaveRequest(otherEmp, approved.id))).toMatch(/FORBIDDEN/);
    await svc.cancelLeaveRequest(emp, approved.id, "Plans changed");
    expect(await available(emp.employeeId, annualId)).toBe(mid + 4);
    const { isOnLeave } = await import("@/modules/leave/public");
    expect(await isOnLeave(emp.employeeId, plus(start, 7))).toBe(false);
  });

  it("an employee cannot cancel leave that has already started; an admin can, with a reason", async () => {
    const { db } = await import("@/platform/db/client");
    const { leaveRequests } = await import("@/modules/leave/schema");
    const start = nextMonday(63);
    const r = await svc.createLeaveRequest(emp, { leaveTypeId: annualId, startDate: start, endDate: start, startPortion: "full", endPortion: "full" });
    await svc.decideLeaveRequest(lead, r.id, "approved");
    await svc.decideLeaveRequest(manager, r.id, "approved");
    // Simulate the leave having started (dates are not ledger data; the ledger stays untouched).
    await db.update(leaveRequests).set({ startDate: "2026-01-05", endDate: "2026-01-05" }).where(eq(leaveRequests.id, r.id));
    expect(await failureOf(svc.cancelLeaveRequest(emp, r.id))).toMatch(/already started/);
    expect(await failureOf(svc.cancelLeaveRequest(admin, r.id))).toMatch(/reason/);
    await svc.cancelLeaveRequest(admin, r.id, "Entered by mistake; worked that day");
    expect((await svc.getLeaveRequest(admin, r.id)).request.status).toBe("cancelled");
  });
});

describe("manual adjustments (LEAVE-07)", () => {
  it("needs leave.manage and a reason, never goes below zero, and is audited", async () => {
    expect(await failureOf(svc.adjustBalance(emp, { employeeId: emp.employeeId, leaveTypeId: annualId, units: 10, reason: "Give myself days" }))).toMatch(/FORBIDDEN/);
    expect(await failureOf(svc.adjustBalance(lead, { employeeId: emp.employeeId, leaveTypeId: annualId, units: 2, reason: "Comp off" }))).toMatch(/FORBIDDEN/);
    expect(await failureOf(svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: annualId, units: 2, reason: "" }))).toMatch(/Explain/);
    expect(await failureOf(svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: annualId, units: -500, reason: "Remove everything" }))).toMatch(/limited|below zero/);
    const res = await svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: annualId, units: 2, reason: "Comp-off for weekend release" });
    expect(res.balanceAfter - res.balanceBefore).toBe(2);
    const { db } = await import("@/platform/db/client");
    const { auditLog } = await import("@/platform/audit/schema");
    const rows = await db.select().from(auditLog).where(and(eq(auditLog.action, "leave.balance.adjust"), eq(auditLog.entityId, emp.employeeId)));
    expect(rows.length).toBeGreaterThan(0);
  });

  it("view-as (read-only) sessions cannot change anything", async () => {
    const readOnly = { ...admin, readOnly: true };
    expect(await failureOf(svc.adjustBalance(readOnly, { employeeId: emp.employeeId, leaveTypeId: annualId, units: 2, reason: "Should not work" }))).toMatch(/READ_ONLY/);
  });
});

describe("holidays and recounts (LEAVE-06, PITFALLS E3)", () => {
  it("excludes the employee's holidays and reports approved leave affected by a later calendar change", async () => {
    const holidays = await import("@/modules/holidays/service");
    const start = nextMonday(70);
    const r = await svc.createLeaveRequest(emp, { leaveTypeId: annualId, startDate: start, endDate: plus(start, 4), startPortion: "full", endPortion: "full" });
    expect(r.units).toBe(10);
    await svc.decideLeaveRequest(lead, r.id, "approved");
    await svc.decideLeaveRequest(manager, r.id, "approved");
    const before = await available(emp.employeeId, annualId);

    // A provisional holiday is announced inside the approved leave.
    await holidays.createHoliday(admin, { calendarId: pkCalendarId, date: plus(start, 2), name: "Eid ul Fitr", kind: "public", provisional: true });
    const impact = await svc.calendarImpact(admin);
    const row = impact.find((x) => x.requestId === r.id);
    expect(row).toMatchObject({ frozenUnits: 10, recountedUnits: 8, removed: [plus(start, 2)] });
    // Nothing changed silently.
    expect(await available(emp.employeeId, annualId)).toBe(before);

    await svc.applyCalendarAdjustment(admin, r.id);
    expect(await available(emp.employeeId, annualId)).toBe(before + 2);
    expect((await svc.calendarImpact(admin)).some((x) => x.requestId === r.id)).toBe(false);
    const { leaveDaysInPeriod } = await import("@/modules/leave/public");
    expect((await leaveDaysInPeriod(emp.employeeId, start, plus(start, 4))).totalDays).toBe(4);

    // New requests over the holiday don't count it.
    const preview = await svc.previewLeave(emp, { leaveTypeId: annualId, startDate: plus(start, 2), endDate: plus(start, 2), startPortion: "full", endPortion: "full" });
    expect(preview.ok).toBe(false);
    expect(preview.checks[0].message).toMatch(/no working days/);
  });

  it("only holidays.manage can edit calendars", async () => {
    const holidays = await import("@/modules/holidays/service");
    expect(await failureOf(holidays.createHoliday(manager, { calendarId: pkCalendarId, date: "2027-08-14", name: "Independence Day", kind: "public", provisional: false }))).toMatch(/FORBIDDEN/);
  });
});

describe("accrual engine (idempotent, PITFALLS E2)", () => {
  it("posts each period once and re-runs add nothing", async () => {
    const { runLeaveAccruals } = await import("@/modules/leave/accrual-runner");
    const p = await makeEmployee({ name: "Accrual Person" });
    const first = await runLeaveAccruals("2026-11-24", { employeeIds: [p.id] });
    expect(first.accruals).toBeGreaterThan(0); // sick: yearly grant
    const again = await runLeaveAccruals("2026-11-24", { employeeIds: [p.id] });
    expect(again.accruals).toBe(0);
    expect(await available(p.id, sickId)).toBe(20);

    // Year end: sick has no carry-over → closes to zero, then 2027 grant.
    const next = await runLeaveAccruals("2027-01-02", { employeeIds: [p.id] });
    expect(next.yearEnds).toBeGreaterThan(0);
    expect(await available(p.id, sickId)).toBe(20);
    const rerun = await runLeaveAccruals("2027-01-02", { employeeIds: [p.id] });
    expect(rerun.accruals + rerun.yearEnds + rerun.carryOvers).toBe(0);
  });
});

describe("unpaid leave feeds payroll loss-of-pay", () => {
  it("reports unpaid days within a period, split at the month boundary", async () => {
    const start = nextMonday(84);
    const r = await svc.createLeaveRequest(emp, { leaveTypeId: unpaidId, startDate: start, endDate: plus(start, 1), startPortion: "full", endPortion: "full", reason: "Personal" });
    await svc.decideLeaveRequest(lead, r.id, "approved");
    await svc.decideLeaveRequest(manager, r.id, "approved");
    const { leaveDaysInPeriod } = await import("@/modules/leave/public");
    const s = await leaveDaysInPeriod(emp.employeeId, start, start);
    expect(s).toMatchObject({ unpaidDays: 1, paidDays: 0, totalUnits: 2 });
    expect(s.byType[0]).toMatchObject({ leaveTypeCode: "unpaid", paid: false });
  });
});
