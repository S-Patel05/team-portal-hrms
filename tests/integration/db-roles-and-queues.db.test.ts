/**
 * PROP-04 role split and pg-boss queue configuration against Postgres:
 *  - `pnpm db:roles` creates an app role that cannot touch schema `pricing` and a pricing
 *    role that can; the production start-up guard refuses the owner and accepts the app role;
 *  - queues get their configured policy (so singletonKey dedupes) and option changes in code
 *    reach an existing queue.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { createTestDb, type TestDb } from "../helpers/db";

let t: TestDb;
const suffix = randomBytes(3).toString("hex");
const roles = { app: `kwt_app_${suffix}`, pricing: `kwt_pricing_${suffix}` };
const passwords = { app: `app-${randomBytes(12).toString("hex")}`, pricing: `pr-${randomBytes(12).toString("hex")}` };

function urlAs(role: string, password: string) {
  const u = new URL(t.url);
  u.username = role;
  u.password = password;
  return u.toString();
}

beforeAll(async () => {
  t = await createTestDb();
  const { applyRoles } = await import("../../scripts/db-roles");
  await applyRoles(t.url, { app: roles.app, pricing: roles.pricing, appPassword: passwords.app, pricingPassword: passwords.pricing });
});

afterAll(async () => {
  await t?.drop();
  const admin = new URL(t.url);
  admin.pathname = "/postgres";
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  for (const r of [roles.app, roles.pricing]) await c.query(`DROP ROLE IF EXISTS ${r}`).catch(() => undefined);
  await c.end();
});

describe("database role split (PROP-04)", () => {
  it("the app role reads public tables but cannot see pricing, nor rewrite the audit log", async () => {
    const app = new Client({ connectionString: urlAs(roles.app, passwords.app) });
    await app.connect();
    try {
      await app.query("SELECT count(*) FROM employees");
      await expect(app.query("SELECT count(*) FROM pricing.tier_prices")).rejects.toThrow(/permission denied/);
      await expect(app.query("UPDATE audit_log SET action = action")).rejects.toThrow(/permission denied/);
      const { assertPricingIsolated } = await import("@/platform/db/roles");
      await expect(assertPricingIsolated(app)).resolves.toBeUndefined();
    } finally {
      await app.end();
    }
  });

  it("the pricing role can read pricing", async () => {
    const pricing = new Client({ connectionString: urlAs(roles.pricing, passwords.pricing) });
    await pricing.connect();
    try {
      await pricing.query("SELECT count(*) FROM pricing.tier_prices");
    } finally {
      await pricing.end();
    }
  });

  it("the start-up guard refuses a main pool that can use the pricing schema (the owner)", async () => {
    const owner = new Client({ connectionString: t.url });
    await owner.connect();
    try {
      const { assertPricingIsolated } = await import("@/platform/db/roles");
      await expect(assertPricingIsolated(owner)).rejects.toThrow(/can read the pricing schema/);
    } finally {
      await owner.end();
    }
  });

  it("is idempotent and refuses short passwords", async () => {
    const { applyRoles } = await import("../../scripts/db-roles");
    await applyRoles(t.url, { app: roles.app, pricing: roles.pricing, appPassword: passwords.app, pricingPassword: passwords.pricing });
    await expect(applyRoles(t.url, { app: roles.app, pricing: roles.pricing, appPassword: "short", pricingPassword: passwords.pricing })).rejects.toThrow(/16 characters/);
  });
});

describe("pg-boss queue configuration", () => {
  it("applies the policy (singletonKey dedupes) and updates options of an existing queue", async () => {
    const { PgBoss } = await import("pg-boss");
    const { ensureQueue } = await import("@/platform/jobs/boss");
    const boss = new PgBoss({ connectionString: t.url, schema: "pgboss", supervise: false, schedule: false });
    await boss.start();
    try {
      await boss.createQueue("t.legacy", { retryLimit: 3 });
      await ensureQueue(boss, "t.legacy", { policy: "short", retryLimit: 9, retryDelay: 30, retryBackoff: true, expireInSeconds: 120 });
      const q = await boss.getQueue("t.legacy");
      expect(q?.policy).toBe("short");
      expect(q?.retryLimit).toBe(9);
      const a = await boss.send("t.legacy", {}, { singletonKey: "evt-1:sub" });
      const b = await boss.send("t.legacy", {}, { singletonKey: "evt-1:sub" });
      expect(a).toBeTruthy();
      expect(b).toBeNull();

      // A queue with pending work keeps its policy (warned), but options still update.
      await boss.createQueue("t.busy", { retryLimit: 1 });
      await boss.send("t.busy", {});
      await ensureQueue(boss, "t.busy", { policy: "exclusive", retryLimit: 4, retryDelay: 10, retryBackoff: true });
      const busy = await boss.getQueue("t.busy");
      expect(busy?.policy).toBe("standard");
      expect(busy?.retryLimit).toBe(4);
    } finally {
      await boss.stop({ graceful: false, timeout: 1_000 });
    }
  });
});
