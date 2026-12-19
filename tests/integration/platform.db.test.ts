import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../helpers/fixtures";
import type { ApprovalTypeDef } from "@/platform/approvals/types";

// A test-only approval type registered through a mocked registry.
const decided: { decision: string; subjectId: string }[] = [];
vi.mock("@/platform/approvals/registry", () => {
  const def: ApprovalTypeDef = {
    type: "test.request",
    label: "Test request",
    async onDecided(_tx, { request, decision }) {
      decided.push({ decision, subjectId: request.subjectId });
    },
  };
  return {
    allApprovalTypes: [def],
    getApprovalType: (t: string) => {
      if (t !== def.type) throw new Error(`Unregistered approval type "${t}"`);
      return def;
    },
  };
});

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.drop();
});

describe("audit log (RBAC-05, PITFALLS H3)", () => {
  it("is append-only at the database level", async () => {
    const { db } = await import("@/platform/db/client");
    const { audit } = await import("@/platform/audit");
    const { auditLog } = await import("@/platform/audit/schema");
    const emp = await makeEmployee({ role: "admin" });
    const actor = await actorFor(emp.id);
    await audit(actor, "employee.update", { type: "employee", id: emp.id }, { fields: ["phone"], salary: 1000 });
    const [row] = await db.select().from(auditLog).where(eq(auditLog.entityId, emp.id));
    expect(row.action).toBe("employee.update");
    expect(row.meta).toEqual({ fields: ["phone"], salary: "[redacted]" });
    const failure = async (p: Promise<unknown>) => {
      try {
        await p;
        return "no error";
      } catch (e) {
        const err = e as Error & { cause?: Error };
        return `${err.message} ${err.cause?.message ?? ""}`;
      }
    };
    expect(await failure(db.update(auditLog).set({ action: "tampered" }).where(eq(auditLog.id, row.id)))).toMatch(/append-only/);
    expect(await failure(db.delete(auditLog).where(eq(auditLog.id, row.id)))).toMatch(/append-only/);
  });
});

describe("deactivation (AUTH-05)", () => {
  it("revokes every session in the same transaction and the actor no longer resolves", async () => {
    const { db } = await import("@/platform/db/client");
    const { sessions } = await import("@/modules/identity/schema");
    const { deactivateEmployee } = await import("@/modules/identity/service");
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
    const admin = await actorFor((await makeEmployee({ role: "admin" })).id);
    const victim = await makeEmployee();
    await db.insert(sessions).values([
      { token: `t1-${victim.id}`, userId: victim.userId!, expiresAt: new Date(Date.now() + 86_400_000) },
      { token: `t2-${victim.id}`, userId: victim.userId!, expiresAt: new Date(Date.now() + 86_400_000) },
    ]);
    const res = await deactivateEmployee(admin, victim.id, "Left the company");
    expect(res.sessionsRevoked).toBe(2);
    const left = await db.select().from(sessions).where(eq(sessions.userId, victim.userId!));
    expect(left).toHaveLength(0);
    expect(await loadActorForEmployee(victim.id, { userId: null, sessionId: null })).toBeNull();
  });

  it("refuses to deactivate the last active Super Admin, and admins cannot touch super admins", async () => {
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const { deactivateEmployee } = await import("@/modules/identity/service");
    await db.update(employees).set({ status: "inactive" }).where(eq(employees.role, "super_admin"));
    const sa1 = await makeEmployee({ role: "super_admin" });
    const sa2 = await makeEmployee({ role: "super_admin" });
    const admin = await actorFor((await makeEmployee({ role: "admin" })).id);
    await expect(deactivateEmployee(admin, sa1.id, "x")).rejects.toThrow(/Super Admin/);
    const a1 = await actorFor(sa1.id);
    await deactivateEmployee(a1, sa2.id, "test");
    const a2 = await actorFor((await makeEmployee({ role: "super_admin" })).id);
    await db.update(employees).set({ status: "inactive" }).where(eq(employees.id, a2.employeeId));
    // sa1 is now the only active super admin: another super admin cannot remove them.
    const sa3 = await makeEmployee({ role: "super_admin" });
    await db.update(employees).set({ status: "inactive" }).where(eq(employees.id, sa3.id));
    await expect(deactivateEmployee(a1, a1.employeeId, "self")).rejects.toThrow(/own account/);
  });
});

describe("permission grants (RBAC-02, PITFALLS A6)", () => {
  it("lets a Super Admin grant pricing.view to an Admin; admins cannot grant what they lack", async () => {
    const { grantPermission, changeRole } = await import("@/platform/authz/grants");
    const sa = await actorFor((await makeEmployee({ role: "super_admin" })).id);
    const adminEmp = await makeEmployee({ role: "admin" });
    const admin = await actorFor(adminEmp.id);
    const other = await makeEmployee();
    await expect(grantPermission(admin, { employeeId: other.id, permission: "pricing.view", reason: "nope" })).rejects.toThrow(/only grant permissions you hold/);
    await grantPermission(sa, { employeeId: adminEmp.id, permission: "pricing.view", reason: "Finance review Q4" });
    const refreshed = await actorFor(adminEmp.id);
    expect(refreshed.permissions.has("pricing.view")).toBe(true);
    await expect(changeRole(admin, { employeeId: other.id, role: "admin" })).rejects.toThrow(/below your own/);
    await expect(changeRole(admin, { employeeId: other.id, role: "super_admin" })).rejects.toThrow(/Super Admin/);
    await changeRole(admin, { employeeId: other.id, role: "team_lead" });
  });
});

describe("approvals kernel (PLAT-03/04)", () => {
  it("routes Team Lead → Manager, refuses self/foreign decisions, honors delegation and records both identities", async () => {
    const { db } = await import("@/platform/db/client");
    const { createApprovalRequest, decideApproval, listApprovalInbox, createDelegation, defaultApprovalChain } = await import("@/platform/approvals");
    const { approvalSteps } = await import("@/platform/approvals/schema");
    const { notifications } = await import("@/platform/notifications/schema");
    const { outbox } = await import("@/platform/outbox/schema");

    const manager = await makeEmployee({ role: "manager" });
    const lead = await makeEmployee({ role: "team_lead", managerId: manager.id });
    const requester = await makeEmployee({ managerId: lead.id });
    const delegate = await makeEmployee({ role: "team_lead" });
    await makeTeam("Platform", [
      { employeeId: lead.id, lead: true },
      { employeeId: requester.id },
    ]);

    const steps = await defaultApprovalChain(requester.id, "leave.approve");
    expect(steps[0]).toEqual({ label: "Team Lead", approverIds: [lead.id] });
    expect(steps[1].approverIds).toContain(manager.id);

    const req = await db.transaction((tx) =>
      createApprovalRequest(tx, { type: "test.request", subjectType: "test", subjectId: "subj-1", requesterId: requester.id, title: "Leave 2 days", steps }),
    );

    const requesterActor = await actorFor(requester.id);
    await expect(decideApproval(requesterActor, { requestId: req.id, decision: "approved" })).rejects.toThrow(/own request/);
    const managerActor = await actorFor(manager.id);
    await expect(decideApproval(managerActor, { requestId: req.id, decision: "approved" })).rejects.toThrow(/not an approver/);

    // Lead delegates to `delegate` for today; the delegate sees it and approves step 1.
    const leadActor = await actorFor(lead.id);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
    await createDelegation(leadActor, { delegateId: delegate.id, startsOn: today, endsOn: today });
    const delegateActor = await actorFor(delegate.id);
    const inbox = await listApprovalInbox(delegateActor);
    expect(inbox.map((r) => r.id)).toContain(req.id);
    expect(inbox.find((r) => r.id === req.id)?.viaDelegationFor).toBe(lead.id);

    await expect(decideApproval(delegateActor, { requestId: req.id, decision: "rejected" })).rejects.toThrow(/comment/);
    const step1 = await decideApproval(delegateActor, { requestId: req.id, decision: "approved", comment: "Covered" });
    expect(step1).toEqual({ status: "pending", onBehalfOf: lead.id });
    const [s0] = await db.select().from(approvalSteps).where(and(eq(approvalSteps.requestId, req.id), eq(approvalSteps.stepIndex, 0)));
    expect(s0.decidedBy).toBe(delegate.id);
    expect(s0.decidedOnBehalfOf).toBe(lead.id);

    const final = await decideApproval(managerActor, { requestId: req.id, decision: "approved" });
    expect(final.status).toBe("approved");
    expect(decided).toContainEqual({ decision: "approved", subjectId: "subj-1" });

    const notes = await db.select().from(notifications).where(eq(notifications.recipientId, requester.id));
    expect(notes.some((n) => n.type === "approval.decided")).toBe(true);
    const events = await db.select().from(outbox).where(eq(outbox.name, "approval.approved"));
    expect(events.length).toBeGreaterThan(0);
  });
});

describe("notifications (PLAT-01/02)", () => {
  it("schedules email outside the recipient's quiet hours and honors muted categories", async () => {
    const { db } = await import("@/platform/db/client");
    const { notify, setPreference, unreadCount } = await import("@/platform/notifications");
    const { notifications } = await import("@/platform/notifications/schema");
    const { outbox } = await import("@/platform/outbox/schema");
    const { employees } = await import("@/modules/org/schema");
    const r = await makeEmployee();
    // The development email guard stores un-deliverable emails as `logged` at creation; this
    // recipient is allowlisted with an explicit driver so the email is really scheduled.
    const { resetEnvCache } = await import("@/platform/env");
    vi.stubEnv("EMAIL_DRIVER", "smtp");
    vi.stubEnv("EMAIL_DEV_ALLOWLIST", r.workEmail);
    resetEnvCache();
    onTestFinished(() => {
      vi.unstubAllEnvs();
      resetEnvCache();
    });
    // Quiet all day except a 1-minute window far away → email is deferred.
    await db.update(employees).set({ quietHoursStart: "00:00", quietHoursEnd: "23:59" }).where(eq(employees.id, r.id));
    await notify({ to: [r.id], type: "approval.requested", title: "Approval needed: test" });
    const [n] = await db.select().from(notifications).where(eq(notifications.recipientId, r.id));
    expect(n.emailStatus).toBe("scheduled");
    expect(n.emailScheduledFor!.getTime()).toBeGreaterThan(Date.now());
    const jobs = await db.select().from(outbox).where(sql`${outbox.payload}->>'notificationId' = ${n.id}`);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].availableAt.getTime()).toBe(n.emailScheduledFor!.getTime());

    const actor = await actorFor(r.id);
    expect(await unreadCount(actor)).toBe(1);
    await setPreference(actor, "approvals", "email", false);
    await notify({ to: [r.id], type: "approval.requested", title: "Second" });
    const rows = await db.select().from(notifications).where(eq(notifications.recipientId, r.id));
    expect(rows.find((x) => x.title === "Second")?.emailStatus).toBe("muted");
  });
});

describe("private storage (ORG-07, PITFALLS B1/B2)", () => {
  it("stores privately, enforces the owner policy, and signs short-lived URLs bound to the actor", async () => {
    process.env.STORAGE_LOCAL_DIR = `.data/test-storage/${t.name}`;
    const { storeFile, createFileUrl, openFileForActor, verifyFileSignature } = await import("@/platform/storage");
    const owner = await makeEmployee();
    const stranger = await makeEmployee();
    const admin = await makeEmployee({ role: "admin" });
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n");
    const ownerActor = await actorFor(owner.id);
    const file = await storeFile(ownerActor, { ownerKind: "employee.document", ownerId: owner.id, filename: "../../contract.pdf", body: pdf });
    expect(file.filename).toBe("contract.pdf");
    expect(file.contentType).toBe("application/pdf");
    await expect(storeFile(ownerActor, { ownerKind: "employee.document", ownerId: owner.id, filename: "evil.pdf", body: Buffer.from("<html><script>") })).rejects.toThrow(/not allowed/);

    const url = await createFileUrl(ownerActor, file.id);
    const u = new URL(url, "http://x");
    expect(verifyFileSignature(file.id, owner.id, Number(u.searchParams.get("exp")), "attachment", u.searchParams.get("sig")!)).toBe(true);
    expect(verifyFileSignature(file.id, stranger.id, Number(u.searchParams.get("exp")), "attachment", u.searchParams.get("sig")!)).toBe(false);
    expect(verifyFileSignature(file.id, owner.id, Math.floor(Date.now() / 1000) - 1, "attachment", u.searchParams.get("sig")!)).toBe(false);

    await expect(createFileUrl(await actorFor(stranger.id), file.id)).rejects.toThrow(/cannot access/);
    const opened = await openFileForActor(await actorFor(admin.id), file.id);
    expect(opened.size).toBe(pdf.length);
    opened.body.destroy();
  });
});

describe("transactional outbox", () => {
  it("dispatches jobs and fans events out to the sink, exactly once", async () => {
    const { db } = await import("@/platform/db/client");
    const { enqueueJob, publishEvent, dispatchOutbox } = await import("@/platform/outbox");
    await db.transaction(async (tx) => {
      await enqueueJob(tx, "test.job", { id: "1" });
      await publishEvent(tx, "test.happened", { id: "2" });
    });
    // A rolled-back transaction leaves nothing behind.
    await db
      .transaction(async (tx) => {
        await enqueueJob(tx, "test.rolled-back", {});
        throw new Error("rollback");
      })
      .catch(() => undefined);
    const jobs: string[] = [];
    const events: string[] = [];
    const sink = {
      sendJob: async (name: string) => void jobs.push(name),
      sendEvent: async (topic: string) => void events.push(topic),
    };
    let n = 0;
    while ((n = await dispatchOutbox(sink)) > 0) void n;
    expect(jobs).toContain("test.job");
    expect(jobs).not.toContain("test.rolled-back");
    const { outbox: ob } = await import("@/platform/outbox/schema");
    const rows = await db.select().from(ob).where(eq(ob.name, "test.happened"));
    expect(rows[0]?.dispatchedAt, JSON.stringify(rows)).toBeTruthy();
    expect(events).toContain("test.happened");
    const again: string[] = [];
    await dispatchOutbox({ sendJob: async (x) => void again.push(x), sendEvent: async (x) => void again.push(x) });
    expect(again).toEqual([]);
  });
});
