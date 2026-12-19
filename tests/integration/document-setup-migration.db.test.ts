/**
 * Migration 0010 (client document setup) on the production path: an EMPTY database migrated with the generated
 * migrations (drizzle/) plus the raw SQL triggers, then the full seed (`pnpm db:seed` = runSeeds):
 *  - the seed has one example of each type: the Proposal (Proposal · 3 versions · Priced) and the Brief
 *    (Brief · Single version · No pricing);
 *  - rows that existed before the migration take the column defaults, which describe them exactly
 *    (doc_kind 'proposal', versions_mode 'multiple', include_pricing true, naming_preset 'custom');
 *  - the check constraints refuse values outside the setup.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { ensureTestKeys } from "../helpers/db";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);

let adminUrl: URL;
let url: URL;
let name: string;

beforeAll(async () => {
  const base = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgres://kw:kw@localhost:5433/kw_main");
  if (["localhost", "127.0.0.1"].includes(base.hostname) && base.port === "5432") throw new Error("Tests refuse to use localhost:5432.");
  name = `kw_test_mig_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
  adminUrl = new URL(base.toString());
  adminUrl.pathname = "/postgres";
  const c = new Client({ connectionString: adminUrl.toString() });
  await c.connect();
  await c.query(`CREATE DATABASE "${name}"`);
  await c.end();
  url = new URL(base.toString());
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();
  process.env.PRICING_DATABASE_URL = url.toString();
  process.env.AI_PROVIDER = "fake";
  process.env.CHROME_PATH = CHROME;
  ensureTestKeys();
  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();

  // the production path (scripts/db-migrate.ts): generated migrations, then the raw SQL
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

async function q<T = Record<string, unknown>>(sqlText: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  try {
    return (await c.query(sqlText, params)).rows as T[];
  } finally {
    await c.end();
  }
}

describe("migration 0010 from an empty database", () => {
  it("adds the setup columns with defaults and checks", async () => {
    const cols = await q<{ column_name: string; column_default: string; is_nullable: string }>(
      `select column_name, column_default, is_nullable from information_schema.columns where table_name = 'proposals' and column_name in ('doc_kind','versions_mode','include_pricing','naming_preset') order by column_name`,
    );
    expect(cols.map((c) => c.column_name)).toEqual(["doc_kind", "include_pricing", "naming_preset", "versions_mode"]);
    expect(cols.every((c) => c.is_nullable === "NO")).toBe(true);
    const defaults = Object.fromEntries(cols.map((c) => [c.column_name, c.column_default]));
    expect(defaults.doc_kind).toMatch(/'proposal'/);
    expect(defaults.versions_mode).toMatch(/'multiple'/);
    expect(defaults.include_pricing).toBe("true");
    expect(defaults.naming_preset).toMatch(/'custom'/);
    const checks = await q<{ conname: string }>(`select conname from pg_constraint where conrelid = 'proposals'::regclass and contype = 'c' order by conname`);
    expect(checks.map((c) => c.conname)).toEqual(expect.arrayContaining(["proposals_doc_kind_ck", "proposals_naming_preset_ck", "proposals_versions_mode_ck"]));
  });
});

describe.runIf(hasChrome)("then the full seed", () => {
  it("seeds one Brief (single, no pricing) and the Proposal (3 versions, priced)", { timeout: 600_000 }, async () => {
    const { db } = await import("@/platform/db/client");
    const { runSeeds, seedContext } = await import("@/platform/seed/run");
    await runSeeds(seedContext(db));
    const rows = await q<{ title: string; reference: string; doc_kind: string; versions_mode: string; include_pricing: boolean; naming_preset: string; n: number }>(
      `select p.title, p.reference, p.doc_kind, p.versions_mode, p.include_pricing, p.naming_preset, (select count(*)::int from proposal_tiers t where t.proposal_id = p.id) as n from proposals p order by p.reference`,
    );
    const { SAMPLE_BRIEF_TITLE, SAMPLE_PROPOSAL_TITLE } = await import("@/modules/proposals/seed");
    const brief = rows.find((r) => r.title === SAMPLE_BRIEF_TITLE);
    const proposal = rows.find((r) => r.title === SAMPLE_PROPOSAL_TITLE);
    expect(brief).toMatchObject({ doc_kind: "brief", versions_mode: "single", include_pricing: false, n: 1 });
    expect(brief?.reference).toMatch(/-B1$/);
    expect(proposal).toMatchObject({ doc_kind: "proposal", versions_mode: "multiple", include_pricing: true, naming_preset: "custom", n: 3 });
    expect(proposal?.reference).toMatch(/-P1$/);
    // idempotent: a second run adds nothing
    await runSeeds(seedContext(db));
    expect((await q(`select id from proposals`)).length).toBe(rows.length);
  });

  it("rows that existed before 0010 take defaults that describe them (Proposal · multiple · priced · custom)", async () => {
    // Re-run 0010's statements over the seeded rows as if they predated it.
    await q(`alter table proposals drop constraint proposals_doc_kind_ck, drop constraint proposals_versions_mode_ck, drop constraint proposals_naming_preset_ck`);
    await q(`alter table proposals drop column doc_kind, drop column versions_mode, drop column include_pricing, drop column naming_preset`);
    const migration = readFileSync(path.resolve(process.cwd(), "drizzle/0010_document_setup.sql"), "utf8");
    for (const stmt of migration.split("--> statement-breakpoint").map((s) => s.replace(/^--.*$/gm, "").trim()).filter(Boolean)) await q(stmt);
    const rows = await q<{ doc_kind: string; versions_mode: string; include_pricing: boolean; naming_preset: string }>(`select doc_kind, versions_mode, include_pricing, naming_preset from proposals`);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r).toEqual({ doc_kind: "proposal", versions_mode: "multiple", include_pricing: true, naming_preset: "custom" });
    await expect(q(`update proposals set doc_kind = 'memo'`)).rejects.toThrow(/proposals_doc_kind_ck/);
    await expect(q(`update proposals set naming_preset = 'gold'`)).rejects.toThrow(/proposals_naming_preset_ck/);
  });
});
