/**
 * Postgres test helper: creates a throwaway database on the project's server (port 5433,
 * from TEST_DATABASE_URL / DATABASE_URL host), pushes the full Drizzle schema + raw SQL
 * triggers, and points the app's `db` client at it. Call BEFORE dynamically importing any
 * module that touches the database:
 *
 *   let t: TestDb;
 *   beforeAll(async () => { t = await createTestDb(); svc = await import("@/modules/x/service"); });
 *   afterAll(() => t.drop());
 */
import { randomBytes, generateKeyPairSync } from "node:crypto";
import { Client } from "pg";

export interface TestDb {
  url: string;
  name: string;
  drop: () => Promise<void>;
}

function serverUrl(): URL {
  const base = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgres://kw:kw@localhost:5433/kw_main";
  const u = new URL(base);
  if (["localhost", "127.0.0.1"].includes(u.hostname) && u.port === "5432") {
    throw new Error("Tests refuse to use localhost:5432 (not this project's server). Use 5433.");
  }
  return u;
}

/** Ensure envelope keys exist for the test process (public + private). */
export function ensureTestKeys() {
  if (process.env.VAULT_PUBLIC_KEYS && process.env.VAULT_PRIVATE_KEYS) return;
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  process.env.VAULT_KEY_ID = "test1";
  process.env.VAULT_PUBLIC_KEYS = JSON.stringify({ test1: Buffer.from(publicKey).toString("base64") });
  process.env.VAULT_PRIVATE_KEYS = JSON.stringify({ test1: Buffer.from(privateKey).toString("base64") });
}

export async function createTestDb(): Promise<TestDb> {
  const server = serverUrl();
  const name = `kw_test_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
  const admin = new URL(server.toString());
  admin.pathname = "/postgres";
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`CREATE DATABASE "${name}"`);
  await c.end();

  const url = new URL(server.toString());
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();
  process.env.PRICING_DATABASE_URL = url.toString();
  ensureTestKeys();

  // Push schema with drizzle-kit's programmatic API, then raw SQL (triggers).
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { Pool } = await import("pg");
  const { pushSchema } = await import("drizzle-kit/api");
  const schema = await import("@/platform/db/schema");
  const pricing = await import("@/modules/pricing/schema");
  const pool = new Pool({ connectionString: url.toString() });
  await pool.query("CREATE SCHEMA IF NOT EXISTS pricing");
  const pushDb = drizzle(pool);
  const { apply } = await pushSchema({ ...schema, ...pricing } as Record<string, unknown>, pushDb as never, ["public", "pricing"]);
  await apply();
  const { allSqlStatements } = await import("@/platform/db/sql-registry");
  for (const s of allSqlStatements) await pool.query(s.sql);
  await pool.end();

  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();

  return {
    url: url.toString(),
    name,
    async drop() {
      try {
        const { closeDb } = await import("@/platform/db/client");
        await closeDb();
      } catch {
        /* not opened */
      }
      const d = new Client({ connectionString: admin.toString() });
      await d.connect();
      await d.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [name]);
      await d.query(`DROP DATABASE IF EXISTS "${name}"`);
      await d.end();
    },
  };
}
