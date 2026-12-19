/**
 * The Chrome extension on the PRODUCTION database path: an empty database built with the generated
 * migrations (drizzle/, as `pnpm db:migrate` does) plus the raw SQL, not with `pushSchema`.
 *
 * `revokeAllSessions` (deactivation, allowlist revoke, sign-in changes, the escalation guard)
 * revokes connected browsers in its transaction. Without a migration for the extension tables it
 * would throw "relation does not exist" and abort deactivation: the person would stay active.
 */
import { randomBytes } from "node:crypto";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { eq } from "drizzle-orm";
import { ensureTestKeys } from "../helpers/db";
import { allowTestExtensions, call, connect, sessionActor } from "../helpers/ext";
import { makeEmployee } from "../helpers/fixtures";

let adminUrl: URL;
let name: string;

beforeAll(async () => {
  allowTestExtensions();
  const base = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgres://kw:kw@localhost:5433/kw_main");
  if (["localhost", "127.0.0.1"].includes(base.hostname) && base.port === "5432") throw new Error("Tests refuse to use localhost:5432.");
  name = `kw_test_extmig_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
  adminUrl = new URL(base.toString());
  adminUrl.pathname = "/postgres";
  const c = new Client({ connectionString: adminUrl.toString() });
  await c.connect();
  await c.query(`CREATE DATABASE "${name}"`);
  await c.end();
  const url = new URL(base.toString());
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();
  process.env.PRICING_DATABASE_URL = url.toString();
  ensureTestKeys();
  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();

  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url.toString() });
  await pool.query("CREATE SCHEMA IF NOT EXISTS pricing");
  await migrate(drizzle(pool), { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  const { allSqlStatements } = await import("@/platform/db/sql-registry");
  for (const s of allSqlStatements) await pool.query(s.sql);
  await pool.end();
}, 240_000);

afterAll(async () => {
  try {
    const { closeDb } = await import("@/platform/db/client");
    await closeDb();
  } catch {
    /* not opened */
  }
  const d = new Client({ connectionString: adminUrl.toString() });
  await d.connect();
  await d.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [name]);
  await d.query(`DROP DATABASE IF EXISTS "${name}"`);
  await d.end();
});

describe("extension tables exist on a migrated database", () => {
  it("deactivation ends the person's sessions AND connected browsers (AUTH-05)", async () => {
    const admin = await makeEmployee({ role: "admin", name: "Nora Castillo" });
    const person = await makeEmployee({ role: "employee", name: "Leaving Person" });
    const tok = await connect(person.id, { device: "Office" });
    expect((await call("GET", "/me", { token: tok.access_token })).status).toBe(200);

    const identity = await import("@/modules/identity/service");
    await identity.deactivateEmployee(await sessionActor(admin.id), person.id, "Last day");

    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const { extensionGrants } = await import("@/modules/devices/schema");
    const [e] = await db.select({ status: employees.status }).from(employees).where(eq(employees.id, person.id));
    expect(e!.status).toBe("inactive");
    const [g] = await db.select().from(extensionGrants).where(eq(extensionGrants.id, tok.grant_id));
    expect(g!.revokeReason).toBe("signed_out_everywhere");
    expect((await call("GET", "/me", { token: tok.access_token })).status).toBe(401);
  });
});
