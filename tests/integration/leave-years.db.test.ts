/**
 * Leave-year correctness against real Postgres (review fixes, PITFALLS E1/E2):
 *  - next-year leave can only be booked against what will actually carry over;
 *  - a request still pending at year end defers the close, so a later rejection never
 *    lands on top of an already-capped carry;
 *  - December leave approved in January does not count as using carried days.
 * Dates are fixed (2026/2027); policies allow backdating so the tests do not depend on today.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let svc: typeof import("@/modules/leave/service");
let runner: typeof import("@/modules/leave/accrual-runner");
let admin: Actor;
let manager: Actor;
let lead: Actor;

const basePolicy = {
  accrualMethod: "none" as const,
  annualUnits: 0,
  unlimited: false,
  carryOverCapUnits: 10,
  carryOverExpiryMonths: null as number | null,
  halfDayAllowed: true,
  minNoticeDays: 0,
  maxBackdateDays: 3650,
  maxConsecutiveUnits: null,
  requiresAttachment: false,
  attachmentAfterUnits: null,
  prorateJoiners: true,
};

let typeCounter = 0;
async function makeType(over: Partial<typeof basePolicy> = {}) {
  typeCounter += 1;
  const r = await svc.createLeaveType(admin, { code: `yr${typeCounter}`, name: `Year test ${typeCounter}`, paid: true, color: "info", effectiveFrom: "2026-01-01", policy: { ...basePolicy, ...over } });
  return r.type.id;
}

async function person(name: string) {
  const e = await makeEmployee({ name, managerId: manager.employeeId });
  await makeTeam(`Team ${name}`, [{ employeeId: lead.employeeId, lead: true, primary: false }, { employeeId: e.id }]);
  return actorFor(e.id);
}

async function available(employeeId: string, typeId: string) {
  const { db } = await import("@/platform/db/client");
  const { availableUnits } = await import("@/modules/leave/ledger");
  return availableUnits(db, employeeId, typeId);
}

async function kinds(employeeId: string, typeId: string) {
  const { db } = await import("@/platform/db/client");
  const { leaveLedger } = await import("@/modules/leave/schema");
  const rows = await db.select().from(leaveLedger).where(and(eq(leaveLedger.employeeId, employeeId), eq(leaveLedger.leaveTypeId, typeId)));
  return rows.map((r) => `${r.kind} ${r.units}`);
}

async function failureOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    return (e as Error).message;
  }
}

const req = (leaveTypeId: string, startDate: string, endDate: string) => ({ leaveTypeId, startDate, endDate, startPortion: "full" as const, endPortion: "full" as const, reason: "Family trip" });

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("@/modules/leave/service");
  runner = await import("@/modules/leave/accrual-runner");
  const { db } = await import("@/platform/db/client");
  const { holidayCalendars } = await import("@/modules/holidays/schema");
  await db.insert(holidayCalendars).values({ code: "PK", name: "Pakistan", countryNames: ["Pakistan"], isDefault: true });
  const a = await makeEmployee({ role: "admin", name: "Nora Admin" });
  const m = await makeEmployee({ role: "manager", name: "Tobias Manager" });
  const l = await makeEmployee({ role: "team_lead", name: "Leah Lead", managerId: m.id });
  admin = await actorFor(a.id);
  manager = await actorFor(m.id);
  lead = await actorFor(l.id);
});

afterAll(async () => {
  await t?.drop();
});

describe("booking next year's leave (carry-over cap)", () => {
  it("refuses January leave beyond what will carry over, and never goes negative after year end", async () => {
    const typeId = await makeType();
    const emp = await person("December Booker");
    await svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: typeId, units: 20, reason: "Opening balance", effectiveDate: "2026-11-24" });

    // 4–15 Jan 2027 = 10 working days = 20 units; only 10 units can carry into 2027.
    const preview = await svc.previewLeave(emp, req(typeId, "2027-01-04", "2027-01-15"));
    expect(preview.ok).toBe(false);
    expect(preview.balanceBefore).toBe(10);
    expect(preview.checks.find((c) => c.level === "error")?.message).toMatch(/for 2027 yet: only 5 days can carry over from 2026/);
    expect(await failureOf(svc.createLeaveRequest(emp, req(typeId, "2027-01-04", "2027-01-15")))).toMatch(/Not enough/);

    // Up to the cap is fine.
    const jan = await svc.createLeaveRequest(emp, req(typeId, "2027-01-04", "2027-01-08"));
    expect(jan.units).toBe(10);
    // December can still use this year's balance, as long as January stays covered:
    // 20 − 10 (Dec) = 10 carries → January's 10 is still covered.
    const dec = await svc.createLeaveRequest(emp, req(typeId, "2026-12-07", "2026-12-11"));
    expect(dec.units).toBe(10);
    // One more December day would shrink the carry below January's booking.
    const more = await svc.previewLeave(emp, req(typeId, "2026-12-14", "2026-12-14"));
    expect(more.ok).toBe(false);
    expect(more.balanceBefore).toBe(0);

    for (const id of [jan.id, dec.id]) {
      await svc.decideLeaveRequest(lead, id, "approved");
      await svc.decideLeaveRequest(manager, id, "approved");
    }
    await runner.runLeaveAccruals("2027-01-02", { employeeIds: [emp.employeeId] });
    expect(await available(emp.employeeId, typeId)).toBe(0);
    expect(await kinds(emp.employeeId, typeId)).toEqual(expect.arrayContaining(["year_end_close -10", "carry_over 10"]));
  });

  it("allows booking next year's leave against this year's balance within the cap (no regression)", async () => {
    const typeId = await makeType({ carryOverCapUnits: 40 });
    const emp = await person("Within Cap");
    await svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: typeId, units: 20, reason: "Opening balance", effectiveDate: "2026-11-24" });
    const r = await svc.createLeaveRequest(emp, req(typeId, "2027-01-04", "2027-01-15"));
    expect(r.units).toBe(20);
  });
});

describe("year end with a request still pending", () => {
  it("defers the close until the request is decided, so a rejection in January carries only the cap", async () => {
    const typeId = await makeType();
    const emp = await person("Pending Rejected");
    await svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: typeId, units: 20, reason: "Opening balance", effectiveDate: "2026-11-24" });
    const r = await svc.createLeaveRequest(emp, req(typeId, "2026-12-28", "2026-12-31"));
    expect(r.units).toBe(8);

    const first = await runner.runLeaveAccruals("2027-01-02", { employeeIds: [emp.employeeId] });
    expect(first.deferredCloses).toBe(1);
    expect((await kinds(emp.employeeId, typeId)).some((k) => k.startsWith("year_end_close"))).toBe(false);

    await svc.decideLeaveRequest(lead, r.id, "rejected", "Release week, please move it");
    const second = await runner.runLeaveAccruals("2027-01-02", { employeeIds: [emp.employeeId] });
    expect(second.deferredCloses).toBe(0);
    expect(second.yearEnds).toBe(1);
    // 20 unused days in 2026, capped at 10.
    expect(await available(emp.employeeId, typeId)).toBe(10);
  });
});

describe("carry-over expiry", () => {
  it("does not count December leave approved in January as using carried days", async () => {
    const typeId = await makeType({ carryOverExpiryMonths: 3 });
    const emp = await person("Pending Approved");
    await svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: typeId, units: 20, reason: "Opening balance", effectiveDate: "2026-11-24" });
    const r = await svc.createLeaveRequest(emp, req(typeId, "2026-12-28", "2026-12-31"));
    expect((await runner.runLeaveAccruals("2027-01-02", { employeeIds: [emp.employeeId] })).deferredCloses).toBe(1);

    await svc.decideLeaveRequest(lead, r.id, "approved");
    await svc.decideLeaveRequest(manager, r.id, "approved");
    await runner.runLeaveAccruals("2027-01-02", { employeeIds: [emp.employeeId] });
    // 20 − 8 = 12 unused in 2026, capped at 10.
    expect(await available(emp.employeeId, typeId)).toBe(10);

    // None of the 10 carried units were used in 2027 before the 1 April expiry.
    await runner.runLeaveAccruals("2027-04-02", { employeeIds: [emp.employeeId] });
    expect(await available(emp.employeeId, typeId)).toBe(0);
    expect(await kinds(emp.employeeId, typeId)).toEqual(expect.arrayContaining(["carry_over_expire -10"]));
  });
});

describe("escalation of a stale approval", () => {
  it("hands the request to the next level, which decides it once", async () => {
    const typeId = await makeType({ carryOverCapUnits: 40 });
    const emp = await person("Escalated Request");
    await svc.adjustBalance(admin, { employeeId: emp.employeeId, leaveTypeId: typeId, units: 10, reason: "Opening balance", effectiveDate: "2026-11-24" });
    const r = await svc.createLeaveRequest(emp, req(typeId, "2027-02-01", "2027-02-02"));
    const { escalateStaleLeaveApprovals } = await import("@/modules/leave/escalation");
    expect((await escalateStaleLeaveApprovals(new Date(Date.now() + 10 * 86_400_000))).escalated).toBeGreaterThanOrEqual(1);
    // Idempotent for the same step.
    expect((await escalateStaleLeaveApprovals(new Date(Date.now() + 10 * 86_400_000))).escalated).toBe(0);
    const detail = await svc.getLeaveRequest(emp, r.id);
    expect(detail.steps.map((s) => s.status)).toEqual(["skipped", "pending"]);
    const decided = await svc.decideLeaveRequest(manager, r.id, "approved");
    expect(decided.status).toBe("approved");
  });
});
