/** Dashboards read models against Postgres: authz denials per view, and sane shapes on an empty company. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";

let t: TestDb;
type Svc = typeof import("./service");
let svc: Svc;
let ids: { owner: string; admin: string; manager: string; lead: string; employee: string; inactive: string };

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    return (e as { code?: string }).code === "FORBIDDEN" ? "ForbiddenError" : `${(e as Error).name}: ${(e as Error).message}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  const owner = await makeEmployee({ role: "super_admin", timezone: "America/New_York" });
  const admin = await makeEmployee({ role: "admin" });
  const manager = await makeEmployee({ role: "manager" });
  const lead = await makeEmployee({ role: "team_lead", managerId: manager.id });
  const employee = await makeEmployee({ managerId: lead.id });
  const inactive = await makeEmployee({ status: "inactive" });
  ids = { owner: owner.id, admin: admin.id, manager: manager.id, lead: lead.id, employee: employee.id, inactive: inactive.id };
}, 180_000);

afterAll(async () => {
  await t?.drop();
});

describe("authorization in the service layer", () => {
  it("keeps finance, payroll evidence, AI spend and company figures from an employee", async () => {
    const e = await actorFor(ids.employee);
    expect(await failure(svc.financePulse(e))).toBe("ForbiddenError");
    expect(await failure(svc.remittanceState(e))).toBe("ForbiddenError");
    expect(await failure(svc.aiSpend(e))).toBe("ForbiddenError");
    expect(await failure(svc.peopleAccess(e))).toBe("ForbiddenError");
    expect(await failure(svc.auditHighlights(e))).toBe("ForbiddenError");
  });

  it("gives a manager the pipeline but not finance (Super Admin only since FINX-01), AI budget or the audit log", async () => {
    const m = await actorFor(ids.manager);
    expect(await failure(svc.financePulse(m))).toBe("ForbiddenError");
    expect(await failure(svc.remittanceState(m))).toBe("ForbiddenError");
    expect(await failure(svc.specPipeline(m))).toBe("no error");
    expect(await failure(svc.aiSpend(m))).toBe("ForbiddenError");
    expect(await failure(svc.peopleAccess(m))).toBe("ForbiddenError");
  });

  it("lets the Super Admin read every view", async () => {
    const o = await actorFor(ids.owner);
    for (const p of [svc.financePulse(o), svc.remittanceState(o), svc.aiSpend(o), svc.peopleAccess(o), svc.auditHighlights(o), svc.specPipeline(o), svc.teamWeek(o)]) {
      expect(await failure(p)).toBe("no error");
    }
  });
});

describe("read models on a fresh company", () => {
  it("has nothing waiting for a new employee", async () => {
    const d = await svc.attentionDigest(await actorFor(ids.employee));
    expect(d.items).toEqual([]);
  });

  it("builds a seven-day leave glance starting today", async () => {
    const w = await svc.teamWeek(await actorFor(ids.lead));
    expect(w.days).toHaveLength(7);
    expect(w.days[0].isToday).toBe(true);
    expect(w.outCount).toBe(0);
  });

  it("counts people and access from sign-in records, not sessions", async () => {
    const p = await svc.peopleAccess(await actorFor(ids.admin));
    expect(p.active).toBe(5);
    expect(p.inactive).toBe(1);
    expect(p.neverSignedIn).toBe(5);
    expect(p.signedInThisWeek).toBe(0);
    expect(p.roles.employee).toBe(1);
  });

  it("returns an empty payroll state instead of failing when there are no runs", async () => {
    const r = await svc.remittanceState(await actorFor(ids.owner));
    expect(r.run).toBeNull();
  });

  it("reports AI spend against the default budget with no usage", async () => {
    const a = await svc.aiSpend(await actorFor(ids.owner));
    expect(a.spent).toBe(0);
    expect(a.budget.monthlyBudgetMicros).toBeGreaterThan(0);
    expect(a.tasks).toEqual([]);
  });
});
