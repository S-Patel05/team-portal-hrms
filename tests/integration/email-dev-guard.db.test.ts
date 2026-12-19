/**
 * Non-production email guard end to end against Postgres: the Settings "Send test email to
 * me" button and the notification email job both go through `deliverEmail`, so outside
 * production they only deliver with EMAIL_DRIVER=smtp AND an allowlisted recipient;
 * everything else ends up `logged`. Production is unaffected. Fake transports and
 * credentials only (no network).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import nodemailer, { type Transporter } from "nodemailer";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";

const KEYS = ["EMAIL_DRIVER", "SMTP_USER", "SMTP_PASS", "EMAIL_DEV_ALLOWLIST", "RESEND_API_KEY", "APP_URL"] as const;
/** A real deployment's APP_URL. Production cases need one: a localhost APP_URL keeps the guard on. */
const DEPLOYED = { APP_URL: "https://portal.example.test" };
let t: TestDb;
let send: ReturnType<typeof vi.fn>;

async function setEnv(vars: Partial<Record<(typeof KEYS)[number] | "NODE_ENV", string>>) {
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (k === "NODE_ENV") vi.stubEnv("NODE_ENV", v);
    else process.env[k] = v;
  }
  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();
}

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  for (const k of KEYS) delete process.env[k];
  vi.unstubAllEnvs();
  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();
  await t?.drop();
});
beforeEach(async () => {
  const { setSmtpTransportForTesting } = await import("@/platform/email");
  const transport = nodemailer.createTransport({ jsonTransport: true });
  send = vi.fn(transport.sendMail.bind(transport)) as unknown as ReturnType<typeof vi.fn>;
  Object.assign(transport, { sendMail: send });
  setSmtpTransportForTesting(transport as unknown as Transporter);
});
afterEach(async () => {
  const { setSmtpTransportForTesting, closeEmailCircuit } = await import("@/platform/email");
  setSmtpTransportForTesting(null);
  closeEmailCircuit();
  vi.unstubAllEnvs();
});

/** A fresh admin; the test-email cooldown is per admin, so each case uses its own. */
async function freshAdmin() {
  return actorFor((await makeEmployee({ role: "super_admin" })).id);
}

async function lastTestAudit(employeeId: string) {
  const { db } = await import("@/platform/db/client");
  const { auditLog } = await import("@/platform/audit/schema");
  const [row] = await db
    .select({ outcome: auditLog.outcome, meta: auditLog.meta })
    .from(auditLog)
    .where(and(eq(auditLog.action, "settings.email.test"), eq(auditLog.actorEmployeeId, employeeId)))
    .orderBy(desc(auditLog.occurredAt))
    .limit(1);
  return row;
}

const CREDS = { SMTP_USER: "sender@example.com", SMTP_PASS: "fake fake fake fake" };

describe("Settings → Send test email to me respects the non-production guard", () => {
  it("auto with real-looking credentials only logs in development, and the card says dev mode", async () => {
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "auto", ...CREDS });
    const { sendTestEmail, getEmailStatus } = await import("@/modules/settings/email");
    const admin = await freshAdmin();
    const r = await sendTestEmail(admin);
    expect(r).toMatchObject({ ok: false, mode: "logged" });
    expect(r.reason).toMatch(/Development mode/);
    expect(send).not.toHaveBeenCalled();
    expect((await lastTestAudit(admin.employeeId))?.outcome).toBe("failure");

    const s = await getEmailStatus(admin);
    expect(s.driver).toBe("log");
    expect(s.devMode).toEqual({ reason: "non_production", allowlistSize: 0, allowedDomains: [], ignoredDomains: [], youAllowlisted: false, autoSuppressed: "smtp" });
  });

  it("EMAIL_DRIVER=smtp but the admin is not allowlisted: logged, not sent", async () => {
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "smtp", EMAIL_DEV_ALLOWLIST: "someone.else@example.com", ...CREDS });
    const { sendTestEmail, getEmailStatus } = await import("@/modules/settings/email");
    const admin = await freshAdmin();
    const r = await sendTestEmail(admin);
    expect(r).toMatchObject({ ok: false, mode: "logged" });
    expect(r.reason).toContain("EMAIL_DEV_ALLOWLIST");
    expect(send).not.toHaveBeenCalled();
    expect((await getEmailStatus(admin)).devMode).toMatchObject({ allowlistSize: 1, youAllowlisted: false, autoSuppressed: null });
  });

  it("EMAIL_DRIVER=smtp and the admin is allowlisted: sent to the admin only", async () => {
    const admin = await freshAdmin();
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "smtp", EMAIL_DEV_ALLOWLIST: admin.email.toUpperCase(), ...CREDS });
    const { sendTestEmail, getEmailStatus } = await import("@/modules/settings/email");
    const r = await sendTestEmail(admin);
    expect(r).toMatchObject({ ok: true, mode: "sent" });
    expect(send).toHaveBeenCalledTimes(1);
    expect((await getEmailStatus(admin)).devMode?.youAllowlisted).toBe(true);
  });

  it("production is unaffected: auto picks SMTP, no allowlist needed, no dev mode on the card", async () => {
    await setEnv({ NODE_ENV: "production", EMAIL_DRIVER: "auto", ...DEPLOYED, ...CREDS });
    const { sendTestEmail, getEmailStatus } = await import("@/modules/settings/email");
    const admin = await freshAdmin();
    const r = await sendTestEmail(admin);
    expect(r).toMatchObject({ ok: true, mode: "sent" });
    expect(send).toHaveBeenCalledTimes(1);
    const s = await getEmailStatus(admin);
    expect(s.driver).toBe("smtp");
    expect(s.devMode).toBeNull();
  });

  it("a production build with a localhost APP_URL is still guarded (developer machine)", async () => {
    await setEnv({ NODE_ENV: "production", EMAIL_DRIVER: "auto", APP_URL: "http://localhost:3000", ...CREDS });
    const { sendTestEmail, getEmailStatus } = await import("@/modules/settings/email");
    const admin = await freshAdmin();
    const r = await sendTestEmail(admin);
    expect(r).toMatchObject({ ok: false, mode: "logged" });
    expect(send).not.toHaveBeenCalled();
    const s = await getEmailStatus(admin);
    expect(s.driver).toBe("log");
    expect(s.devMode).toMatchObject({ reason: "local_app_url", autoSuppressed: "smtp" });
  });

  it("an @domain entry for the seeded people's domain is ignored and listed on the card", async () => {
    const admin = await freshAdmin();
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "smtp", EMAIL_DEV_ALLOWLIST: "@example.com, @example.test", ...CREDS });
    const { sendTestEmail, getEmailStatus } = await import("@/modules/settings/email");
    const r = await sendTestEmail(admin);
    expect(r).toMatchObject({ ok: false, mode: "logged" });
    expect(send).not.toHaveBeenCalled();
    expect((await getEmailStatus(admin)).devMode).toMatchObject({
      allowlistSize: 1,
      allowedDomains: ["@example.test"],
      ignoredDomains: ["@example.com"],
      youAllowlisted: false,
    });
  });
});

describe("notification email job respects the non-production guard", () => {
  async function scheduledFor(workEmail?: string) {
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const { notifications } = await import("@/platform/notifications/schema");
    const emp = await makeEmployee();
    await db
      .update(employees)
      .set({ quietHoursStart: null, quietHoursEnd: null, ...(workEmail ? { workEmail } : {}) })
      .where(eq(employees.id, emp.id));
    const [n] = await db
      .insert(notifications)
      .values({ recipientId: emp.id, type: "tasks.assigned", category: "assignments", title: "Finish the spec", emailStatus: "scheduled", emailScheduledFor: new Date() })
      .returning();
    return n!;
  }
  async function statusOf(id: string) {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const [row] = await db.select({ s: notifications.emailStatus }).from(notifications).where(eq(notifications.id, id));
    return row?.s;
  }

  it("a seeded-style real address is logged, never sent, in development", async () => {
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "smtp", EMAIL_DEV_ALLOWLIST: "@example.test", ...CREDS });
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const n = await scheduledFor(`morgan.${Date.now().toString(36)}@example.com`);
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect(await statusOf(n.id)).toBe("logged");
    expect(send).not.toHaveBeenCalled();
  });

  it("an allowlisted recipient is delivered in development with EMAIL_DRIVER=smtp", async () => {
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "smtp", EMAIL_DEV_ALLOWLIST: "@example.test", ...CREDS });
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const n = await scheduledFor(`dev.${Date.now().toString(36)}@example.test`);
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect(await statusOf(n.id)).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("production delivers without an allowlist", async () => {
    await setEnv({ NODE_ENV: "production", EMAIL_DRIVER: "auto", ...DEPLOYED, ...CREDS });
    const { deliverNotificationEmail } = await import("@/platform/notifications/jobs");
    const n = await scheduledFor();
    await deliverNotificationEmail(n.id, { retryCount: 0 });
    expect(await statusOf(n.id)).toBe("sent");
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("notify() applies the guard when the notification is created", () => {
  async function recipient(workEmail?: string) {
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const emp = await makeEmployee();
    await db
      .update(employees)
      .set({ quietHoursStart: null, quietHoursEnd: null, ...(workEmail ? { workEmail } : {}) })
      .where(eq(employees.id, emp.id));
    return { ...emp, workEmail: workEmail ?? emp.workEmail };
  }
  async function notifyOne(recipientId: string) {
    const { db } = await import("@/platform/db/client");
    const { notify } = await import("@/platform/notifications");
    const { notifications } = await import("@/platform/notifications/schema");
    const { outbox } = await import("@/platform/outbox/schema");
    await notify({ to: [recipientId], type: "approval.requested", title: "Approval needed: guard" });
    const [n] = await db.select().from(notifications).where(eq(notifications.recipientId, recipientId));
    const jobs = (await db.select().from(outbox).where(eq(outbox.name, "notifications.send-email"))).filter(
      (r) => (r.payload as { notificationId?: string }).notificationId === n!.id,
    );
    return { status: n!.emailStatus, jobs: jobs.length };
  }

  it("development with auto: stored as logged, no email job for any worker to pick up", async () => {
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "auto", ...CREDS });
    const r = await recipient();
    expect(await notifyOne(r.id)).toEqual({ status: "logged", jobs: 0 });
  });

  it("development with smtp: a seeded-domain recipient under an ignored @domain entry is logged, no job", async () => {
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "smtp", EMAIL_DEV_ALLOWLIST: "@example.com", ...CREDS });
    const r = await recipient(`colleague.${Date.now().toString(36)}@example.com`);
    expect(await notifyOne(r.id)).toEqual({ status: "logged", jobs: 0 });
  });

  it("development with smtp and an allowlisted exact address: scheduled with one job", async () => {
    const r = await recipient(`dev.${Date.now().toString(36)}@example.com`);
    await setEnv({ NODE_ENV: "development", EMAIL_DRIVER: "smtp", EMAIL_DEV_ALLOWLIST: r.workEmail, ...CREDS });
    expect(await notifyOne(r.id)).toEqual({ status: "scheduled", jobs: 1 });
  });

  it("production schedules as before", async () => {
    await setEnv({ NODE_ENV: "production", EMAIL_DRIVER: "auto", ...DEPLOYED, ...CREDS });
    const r = await recipient();
    expect(await notifyOne(r.id)).toEqual({ status: "scheduled", jobs: 1 });
  });
});
