/**
 * Seeding never causes email: the full seed (`pnpm db:seed` = runSeeds) creates approvals,
 * payroll runs and comments that notify seeded people with real company addresses, so every
 * notification it creates must be stored with email_status 'skipped' and no
 * `notifications.send-email` job may be enqueued.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { makeEmployee } from "../helpers/fixtures";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);

let t: TestDb;
beforeAll(async () => {
  // Real-looking SMTP credentials, as in a developer's .env.local. Nothing may be queued anyway.
  process.env.EMAIL_DRIVER = "smtp";
  process.env.SMTP_USER = "sender@example.com";
  process.env.SMTP_PASS = "fake fake fake fake";
  process.env.AI_PROVIDER = "fake";
  process.env.CHROME_PATH = CHROME;
  t = await createTestDb();
});
afterAll(async () => {
  delete process.env.EMAIL_DRIVER;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();
  await t?.drop();
});

async function emailJobs(): Promise<number> {
  const { db } = await import("@/platform/db/client");
  const { outbox } = await import("@/platform/outbox/schema");
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(outbox).where(eq(outbox.name, "notifications.send-email"));
  return r?.n ?? 0;
}

describe("notify() inside withNotificationEmailsDisabled", () => {
  it("stores the email as skipped and enqueues no job; outside the scope it still schedules", async () => {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const { notify, withNotificationEmailsDisabled } = await import("@/platform/notifications");
    const emp = await makeEmployee();
    const before = await emailJobs();

    await withNotificationEmailsDisabled("test", () => notify({ to: [emp.id], type: "tasks.assigned", title: "Seeded task", email: true }));
    const [seeded] = await db.select().from(notifications).where(eq(notifications.title, "Seeded task"));
    expect(seeded).toMatchObject({ emailStatus: "skipped", emailScheduledFor: null, archivedAt: null });
    expect(await emailJobs()).toBe(before);

    // Outside the scope the development guard still decides: allowlist this one recipient
    // (exact address) so the email is really scheduled.
    const { resetEnvCache } = await import("@/platform/env");
    process.env.EMAIL_DEV_ALLOWLIST = emp.workEmail;
    resetEnvCache();
    try {
      await notify({ to: [emp.id], type: "tasks.assigned", title: "Live task", email: true });
    } finally {
      delete process.env.EMAIL_DEV_ALLOWLIST;
      resetEnvCache();
    }
    const [live] = await db.select().from(notifications).where(eq(notifications.title, "Live task"));
    expect(live?.emailStatus).toBe("scheduled");
    expect(await emailJobs()).toBe(before + 1);

    // Clean up so the full-seed assertions below start from zero.
    const { outbox } = await import("@/platform/outbox/schema");
    await db.delete(outbox).where(eq(outbox.name, "notifications.send-email"));
    await db.delete(notifications).where(inArray(notifications.id, [seeded!.id, live!.id]));
  });
});

describe.runIf(hasChrome)("full seed (pnpm db:seed)", () => {
  it("creates zero scheduled emails and zero email jobs", { timeout: 600_000 }, async () => {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const { runSeeds, seedContext } = await import("@/platform/seed/run");

    await runSeeds(seedContext(db));

    const byStatus = await db
      .select({ status: notifications.emailStatus, n: sql<number>`count(*)::int` })
      .from(notifications)
      .groupBy(notifications.emailStatus);
    const count = (s: string) => byStatus.find((r) => r.status === s)?.n ?? 0;
    // The seed does create notifications that would have emailed (approvals, payroll, comments)...
    expect(count("skipped")).toBeGreaterThan(50);
    // ...but none of them is queued, in flight or delivered.
    for (const s of ["scheduled", "sending", "sent", "logged", "failed"]) expect(count(s), s).toBe(0);
    expect(await emailJobs()).toBe(0);
  });
});
