import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import nodemailer, { type Transporter } from "nodemailer";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee as makeAnyEmployee } from "../helpers/fixtures";

/**
 * Everyone this file mails lives on the reserved `example.test` domain, and only that domain is
 * allowlisted. Never allowlist the seeded people's domain (`@example.com`): outside
 * this test, worker cron reminders would then mail every seeded colleague (the guard ignores
 * that entry anyway). Locally, prefer exact addresses in EMAIL_DEV_ALLOWLIST.
 */
const makeEmployee = (opts: Parameters<typeof makeAnyEmployee>[0] = {}) => makeAnyEmployee({ emailDomain: "example.test", ...opts });

/**
 * Notification email job end to end against Postgres, with a JSON transport instead of SMTP
 * (no network). Fake credentials only.
 */
const EMAIL_RETRY_LIMIT_FOR_TEST = 5;
let t: TestDb;
beforeAll(async () => {
  process.env.EMAIL_DRIVER = "smtp";
  process.env.SMTP_USER = "sender@example.com";
  process.env.SMTP_PASS = "fake fake fake fake";
  // Tests run with NODE_ENV=test: the non-production guard only lets allowlisted recipients
  // through (email-dev-guard.db.test.ts covers the guard itself). Transports here are fakes.
  process.env.EMAIL_DEV_ALLOWLIST = "@example.test";
  t = await createTestDb();
});
afterAll(async () => {
  delete process.env.EMAIL_DRIVER;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.EMAIL_DEV_ALLOWLIST;
  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();
  await t?.drop();
});
/**
 * Every test starts with a guard transport: a code path that reaches SMTP without installing
 * its own transport fails here instead of opening a real connection to smtp.gmail.com.
 */
let guard: { sendMail: ReturnType<typeof vi.fn>; verify: ReturnType<typeof vi.fn>; close: () => void };
beforeEach(async () => {
  const { setSmtpTransportForTesting } = await import("@/platform/email");
  const refuse = async () => {
    throw new Error("test reached the SMTP transport without installing one");
  };
  guard = { sendMail: vi.fn(refuse), verify: vi.fn(refuse), close: () => undefined };
  setSmtpTransportForTesting(guard as unknown as Transporter);
});
afterEach(async () => {
  const { setSmtpTransportForTesting, closeEmailCircuit } = await import("@/platform/email");
  setSmtpTransportForTesting(null);
  closeEmailCircuit();
});

function failingTransport(err: Record<string, unknown> & { message: string }) {
  const sendMail = vi.fn(async () => {
    throw Object.assign(new Error(err.message), err);
  });
  return { sendMail, close: () => undefined };
}

async function jsonTransport() {
  const { setSmtpTransportForTesting } = await import("@/platform/email");
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const spy = vi.spyOn(transport, "sendMail");
  setSmtpTransportForTesting(transport as unknown as Transporter);
  return spy;
}

async function jobsFor(id: string) {
  const { db } = await import("@/platform/db/client");
  const { outbox } = await import("@/platform/outbox/schema");
  const rows = await db.select().from(outbox).where(eq(outbox.name, "notifications.send-email"));
  return rows.filter((r) => (r.payload as { notificationId?: string }).notificationId === id);
}

async function scheduled(type = "tasks.assigned", category = "assignments") {
  const { db } = await import("@/platform/db/client");
  const { employees } = await import("@/modules/org/schema");
  const { notifications } = await import("@/platform/notifications/schema");
  const emp = await makeEmployee();
  await db.update(employees).set({ quietHoursStart: null, quietHoursEnd: null }).where(eq(employees.id, emp.id));
  const [n] = await db
    .insert(notifications)
    .values({ recipientId: emp.id, type, category, title: "Finish the spec", body: "Due Friday.", href: "/tasks/1", emailStatus: "scheduled", emailScheduledFor: new Date() })
    .returning();
  return { emp, n };
}

async function statusOf(id: string) {
  const { db } = await import("@/platform/db/client");
  const { notifications } = await import("@/platform/notifications/schema");
  const [row] = await db.select({ s: notifications.emailStatus, at: notifications.emailedAt }).from(notifications).where(eq(notifications.id, id));
  return row;
}

// Runs first: "Verify connection" has a global 15-second cooldown, and the job tests below
// record a verify of their own.
describe("Email card service", () => {
  it("reports status, verifies without sending, and sends a test only to the admin", async () => {
    const { setSmtpTransportForTesting } = await import("@/platform/email");
    const { getEmailStatus, sendTestEmail, verifyEmailConnection } = await import("@/modules/settings/email");
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const verify = vi.fn(async () => true as const);
    Object.assign(transport, { verify });
    const send = vi.spyOn(transport, "sendMail");
    setSmtpTransportForTesting(transport as unknown as Transporter);
    const admin = await actorFor((await makeEmployee({ role: "super_admin" })).id);

    const v = await verifyEmailConnection(admin);
    expect(v.ok).toBe(true);
    expect(send).not.toHaveBeenCalled();
    // Each verify is a real sign-in: a second one right away is refused (any admin).
    await expect(verifyEmailConnection(admin)).rejects.toThrow(/just checked/);
    expect(verify).toHaveBeenCalledTimes(1);

    const r = await sendTestEmail(admin);
    expect(r.ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    const info = (await send.mock.results[0]!.value) as { message: string };
    expect((JSON.parse(info.message) as { to: { address: string }[] }).to.map((x) => x.address)).toEqual([admin.email]);
    await expect(sendTestEmail(admin)).rejects.toThrow(/just sent/);

    const s = await getEmailStatus(admin);
    expect(s.driver).toBe("smtp");
    expect(s.from).toBe("Team Portal <sender@example.com>");
    expect(s.lastVerify?.ok).toBe(true);
    expect(s.lastTest?.ok).toBe(true);
    expect(JSON.stringify(s)).not.toContain("fake");
  });

  it("holds the test-email cooldown for simultaneous clicks", async () => {
    const { sendTestEmail } = await import("@/modules/settings/email");
    const send = await jsonTransport();
    const admin = await actorFor((await makeEmployee({ role: "super_admin" })).id);
    const results = await Promise.allSettled([sendTestEmail(admin), sendTestEmail(admin), sendTestEmail(admin)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("re-queues failed and stuck emails for delivery", async () => {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const { requeueFailedEmails, getEmailStatus } = await import("@/modules/settings/email");
    const failed = await scheduled();
    const stuck = await scheduled();
    const inFlight = await scheduled();
    await db.update(notifications).set({ emailStatus: "failed" }).where(eq(notifications.id, failed.n.id));
    await db.update(notifications).set({ emailStatus: "sending", emailScheduledFor: new Date(Date.now() - 20 * 60_000) }).where(eq(notifications.id, stuck.n.id));
    await db.update(notifications).set({ emailStatus: "sending", emailScheduledFor: new Date() }).where(eq(notifications.id, inFlight.n.id));
    const admin = await actorFor((await makeEmployee({ role: "super_admin" })).id);
    expect((await getEmailStatus(admin)).retryable).toBeGreaterThanOrEqual(2);

    const r = await requeueFailedEmails(admin);
    expect(r.requeued).toBeGreaterThanOrEqual(2);
    expect((await statusOf(failed.n.id)).s).toBe("scheduled");
    expect((await statusOf(stuck.n.id)).s).toBe("scheduled");
    expect((await statusOf(inFlight.n.id)).s).toBe("sending");
    expect(await jobsFor(failed.n.id)).toHaveLength(1);
    expect(await jobsFor(stuck.n.id)).toHaveLength(1);
    expect(await jobsFor(inFlight.n.id)).toHaveLength(0);

    const emp = await actorFor((await makeEmployee()).id);
    await expect(requeueFailedEmails(emp)).rejects.toThrow();
  });

  it("refuses non-admins and view-as", async () => {
    const { sendTestEmail, getEmailStatus } = await import("@/modules/settings/email");
    const emp = await actorFor((await makeEmployee()).id);
    await expect(getEmailStatus(emp)).rejects.toThrow();
    const admin = await actorFor((await makeEmployee({ role: "super_admin" })).id);
    await expect(sendTestEmail({ ...admin, readOnly: true })).rejects.toThrow();
  });
});

describe("notifications.send-email job", () => {
  it("sends a branded email and marks the row sent", async () => {
    const { setSmtpTransportForTesting } = await import("@/platform/email");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const spy = vi.spyOn(transport, "sendMail");
    setSmtpTransportForTesting(transport as unknown as Transporter);
    const { emp, n } = await scheduled();
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect((await statusOf(n.id)).s).toBe("sent");
    const info = (await spy.mock.results[0]!.value) as { message: string };
    const json = JSON.parse(info.message) as { subject: string; to: { address: string }[]; html: string; text: string };
    expect(json.subject).toBe("Finish the spec");
    expect(json.to[0]!.address).toBe(emp.workEmail);
    expect(json.html).toContain("Open the action item");
    expect(json.text).toContain("/tasks/1");
  });

  it("respects a category muted after scheduling", async () => {
    const { db } = await import("@/platform/db/client");
    const { notificationPreferences } = await import("@/platform/notifications/schema");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const { emp, n } = await scheduled();
    await db.insert(notificationPreferences).values({ employeeId: emp.id, category: "assignments", email: false });
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect((await statusOf(n.id)).s).toBe("muted");
    expect(guard.sendMail).not.toHaveBeenCalled();
  });

  it("marks the email skipped when the recipient is no longer active", async () => {
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const { emp, n } = await scheduled();
    await db.update(employees).set({ status: "inactive" }).where(eq(employees.id, emp.id));
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect((await statusOf(n.id)).s).toBe("skipped");
    expect(guard.sendMail).not.toHaveBeenCalled();
  });

  it("re-defers into the recipient's quiet hours window end", async () => {
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const { outbox } = await import("@/platform/outbox/schema");
    const { localTime } = await import("@/platform/time");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const { emp, n } = await scheduled();
    const start = localTime(new Date(Date.now() - 60 * 60_000), emp.timezone);
    const end = localTime(new Date(Date.now() + 2 * 60 * 60_000), emp.timezone);
    await db.update(employees).set({ quietHoursStart: start, quietHoursEnd: end }).where(eq(employees.id, emp.id));
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect((await statusOf(n.id)).s).toBe("scheduled");
    const rows = await db.select().from(outbox).where(eq(outbox.name, "notifications.send-email"));
    const mine = rows.find((r) => (r.payload as { notificationId?: string }).notificationId === n.id);
    expect(mine).toBeDefined();
    expect(mine!.availableAt.getTime()).toBeGreaterThan(Date.now() + 60 * 60_000);
    expect(guard.sendMail).not.toHaveBeenCalled();
  });

  it("sends once when two jobs for the same notification run together", async () => {
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const spy = await jsonTransport();
    const { n } = await scheduled();
    await Promise.all([deliverNotificationEmail(n.id, { retryCount: 0 }), deliverNotificationEmail(n.id, { retryCount: 0 })]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await statusOf(n.id)).s).toBe("sent");
    await deliverNotificationEmail(n.id, { retryCount: 1 });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("never re-sends a row another job has claimed (send in flight or outcome not recorded)", async () => {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const { n } = await scheduled();
    await db.update(notifications).set({ emailStatus: "sending" }).where(eq(notifications.id, n.id));
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect(guard.sendMail).not.toHaveBeenCalled();
    expect((await statusOf(n.id)).s).toBe("sending");
  });

  it("marks permanent message failures failed and audits them without secrets", async () => {
    const { db } = await import("@/platform/db/client");
    const { auditLog } = await import("@/platform/audit/schema");
    const { setSmtpTransportForTesting } = await import("@/platform/email");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    setSmtpTransportForTesting(
      failingTransport({ message: "Recipient fakefake rejected", code: "EENVELOPE", responseCode: 550, response: "550 5.1.1 The email account does not exist" }) as unknown as Transporter,
    );
    const { n } = await scheduled();
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect((await statusOf(n.id)).s).toBe("failed");
    const [a] = await db.select().from(auditLog).where(and(eq(auditLog.action, "email.delivery.failed"), eq(auditLog.entityId, n.id)));
    expect(a?.outcome).toBe("failure");
    expect(a?.meta).toMatchObject({ code: "invalid_recipient", kind: "permanent" });
    expect(JSON.stringify(a?.meta)).not.toContain("fakefake");
  });

  it("pauses delivery on bad credentials: keeps emails queued and stops signing in", async () => {
    const { db } = await import("@/platform/db/client");
    const { auditLog } = await import("@/platform/audit/schema");
    const { audit } = await import("@/platform/audit");
    const { setSmtpTransportForTesting } = await import("@/platform/email");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const bad = failingTransport({ message: "Invalid login: fakefakefakefake", code: "EAUTH", responseCode: 535, response: "535-5.7.8 BadCredentials" });
    setSmtpTransportForTesting(bad as unknown as Transporter);
    const first = await scheduled();
    const second = await scheduled();
    const before = Date.now();

    await deliverNotificationEmail(first.n.id, { retryCount: 0 });
    expect((await statusOf(first.n.id)).s).toBe("scheduled");
    const deferred = await jobsFor(first.n.id);
    expect(deferred).toHaveLength(1);
    expect(deferred[0]!.availableAt.getTime()).toBeGreaterThanOrEqual(before + 29 * 60_000);
    const pauses = await db.select().from(auditLog).where(eq(auditLog.action, "email.delivery.paused"));
    const pause = pauses.find((p) => (p.meta as { code?: string }).code === "auth_failed");
    expect(pause?.outcome).toBe("failure");
    expect(JSON.stringify(pause?.meta)).not.toContain("fakefake");

    // Circuit open: the next email is re-queued without another sign-in attempt.
    await deliverNotificationEmail(second.n.id, { retryCount: 0 });
    expect(bad.sendMail).toHaveBeenCalledTimes(1);
    expect((await statusOf(second.n.id)).s).toBe("scheduled");
    expect(await jobsFor(second.n.id)).toHaveLength(1);
    const [failedAudit] = await db.select().from(auditLog).where(and(eq(auditLog.action, "email.delivery.failed"), eq(auditLog.entityId, first.n.id)));
    expect(failedAudit).toBeUndefined();

    // A successful "Verify connection" (recorded in the audit log by the web app) lifts the pause.
    await audit(null, "settings.email.verify", { type: "email_transport" }, { driver: "smtp" }, { outcome: "success" });
    const ok = await jsonTransport();
    await deliverNotificationEmail(second.n.id, { retryCount: 0 });
    expect(ok).toHaveBeenCalledTimes(1);
    expect((await statusOf(second.n.id)).s).toBe("sent");
  });

  it("pauses (does not fail) on the daily sending limit", async () => {
    const { setSmtpTransportForTesting } = await import("@/platform/email");
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    setSmtpTransportForTesting(
      failingTransport({ message: "Daily limit", code: "EMESSAGE", responseCode: 550, response: "550 5.4.5 Daily user sending limit exceeded" }) as unknown as Transporter,
    );
    const { n } = await scheduled();
    await deliverNotificationEmail(n.id, { retryCount: EMAIL_RETRY_LIMIT_FOR_TEST });
    expect((await statusOf(n.id)).s).toBe("scheduled");
    expect(await jobsFor(n.id)).toHaveLength(1);
  });

  it("rethrows transient failures for pg-boss to retry, then fails on the last attempt", async () => {
    const { setSmtpTransportForTesting } = await import("@/platform/email");
    const { deliverNotificationEmail, EMAIL_RETRY_LIMIT } = await import("@/platform/notifications/jobs");
    setSmtpTransportForTesting(failingTransport({ message: "Connection timeout", code: "ETIMEDOUT" }) as unknown as Transporter);
    const { n } = await scheduled();
    await expect(deliverNotificationEmail(n.id, { retryCount: 0 })).rejects.toMatchObject({ code: "timeout", kind: "transient" });
    expect((await statusOf(n.id)).s).toBe("scheduled");
    await deliverNotificationEmail(n.id, { retryCount: EMAIL_RETRY_LIMIT });
    expect((await statusOf(n.id)).s).toBe("failed");
  });
});
