/**
 * `pnpm db:setup:production` on the production path: a FRESH database migrated with the
 * generated migrations (drizzle/) plus the raw SQL triggers, exactly like `pnpm db:migrate`,
 * then the production setup driven by SETUP_* variables (the fictional Example Co). Asserts the
 * database holds the configuration, exactly the configured accounts (the Owner and one more
 * Super Admin), and zero rows in every other table of the Drizzle schema; that a second run
 * changes nothing; that missing variables are refused before anything is written; that it
 * refuses a database with demo data unless --force-reset (and never deletes); and that Google
 * sign-in for both addresses maps to them.
 */
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { ensureTestKeys } from "../helpers/db";

let adminUrl: URL;
let url: URL;
let name: string;
let prod: typeof import("@/platform/seed/production");
let allTables: string[];

const ENV = {
  SETUP_ORG_NAME: "Example Co",
  SETUP_ORG_LEGAL_NAME: "Example Co LLC",
  SETUP_ORG_DOMAIN: "example.com",
  SETUP_OWNER_EMAIL: "morgan@example.com",
  SETUP_OWNER_NAME: "Morgan Hale",
  SETUP_OWNER_TITLE: "Founder",
  SETUP_SUPERADMIN_EMAILS: "Rohan Mehta <rohan@example.com>",
  SETUP_TIME_ZONES: "America/New_York, Europe/London",
};

beforeAll(async () => {
  const base = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgres://kw:kw@localhost:5433/kw_main");
  if (["localhost", "127.0.0.1"].includes(base.hostname) && base.port === "5432") throw new Error("Tests refuse to use localhost:5432.");
  name = `kw_test_prod_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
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
  ensureTestKeys();
  const { resetEnvCache } = await import("@/platform/env");
  resetEnvCache();

  // The production path (scripts/db-migrate.ts): generated migrations, then the raw SQL.
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const { migrate } = await import("drizzle-orm/node-postgres/migrator");
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url.toString() });
  await pool.query("CREATE SCHEMA IF NOT EXISTS pricing");
  await migrate(drizzle(pool), { migrationsFolder: path.resolve(process.cwd(), "drizzle") });
  const { allSqlStatements } = await import("@/platform/db/sql-registry");
  for (const s of allSqlStatements) await pool.query(s.sql);
  await pool.end();

  // Every table of the Drizzle schema (public + pricing).
  const schema = await import("@/platform/db/schema");
  const pricing = await import("@/modules/pricing/schema");
  const set = new Set<string>();
  for (const v of Object.values({ ...schema, ...pricing })) {
    if (!is(v, PgTable)) continue;
    const cfg = getTableConfig(v);
    set.add(cfg.schema ? `${cfg.schema}.${cfg.name}` : cfg.name);
  }
  allTables = [...set].sort();

  prod = await import("@/platform/seed/production");
  const { db } = await import("@/platform/db/client");
  await prod.setupProduction(db, { env: ENV, now: new Date("2026-11-26T12:00:00Z") });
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

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  try {
    for (const t of allTables) {
      const ident = t.includes(".") ? t.split(".").map((p) => `"${p}"`).join(".") : `"${t}"`;
      out[t] = Number((await c.query(`select count(*)::int as n from ${ident}`)).rows[0].n);
    }
  } finally {
    await c.end();
  }
  return out;
}

describe("db:setup:production on a fresh migrated database", () => {
  const plan = () => prod.parseProductionSetupEnv(ENV, new Date("2026-11-26T12:00:00Z"));

  it("enumerates the whole schema", () => {
    expect(allTables.length).toBeGreaterThan(150);
    for (const t of prod.PRODUCTION_CONFIG_TABLES) expect(allTables).toContain(t);
    for (const t of Object.keys(prod.productionPeopleRows(plan()))) expect(allTables).toContain(t);
  });

  it("creates the configuration, exactly the configured accounts, and nothing else", async () => {
    const n = await counts();
    const config = new Set<string>(prod.PRODUCTION_CONFIG_TABLES);
    const peopleRows = prod.productionPeopleRows(plan());
    for (const t of prod.PRODUCTION_CONFIG_TABLES) expect(n[t], `${t} should hold configuration`).toBeGreaterThan(0);
    for (const [t, expected] of Object.entries(peopleRows)) expect(n[t], t).toBe(expected);
    const transactional = allTables.filter((t) => !config.has(t) && !(t in peopleRows));
    const nonEmpty = transactional.filter((t) => n[t] !== 0).map((t) => `${t}=${n[t]}`);
    expect(nonEmpty).toEqual([]);
    // Spot-check that the transactional side really covers the demo data.
    for (const t of ["audit_log", "notifications", "outbox", "teams", "team_memberships", "action_items", "eod_reports", "leave_requests", "leave_ledger", "attendance_sessions", "shift_assignments", "payroll_runs", "salary_slips", "compensation_records", "remittances", "expenses", "vendors", "fin_accounts", "fin_invoices", "fin_retainers", "clients", "projects", "spec_documents", "proposals", "pricing.tier_prices", "chat_messages", "my_todos", "my_notes", "demos", "share_links", "brand_kits", "files", "sessions", "accounts", "sign_in_attempts", "allowed_emails"]) {
      expect(transactional).toContain(t);
    }
  });

  it("records the first account as the Owner and both as Super Admins with the right names", async () => {
    const rows = await q<{ code: string; first: string; last: string; work: string | null; display: string; email: string; role: string; tz: string; designation: string; department: string; joined: string; manager: string | null; user_email: string; needs_review: boolean }>(
      `select e.employee_code as code, e.first_name as first, e.last_name as last, e.work_name as work, e.display_name as display, e.work_email as email, e.role, e.timezone as tz,
              e.designation, e.department, e.date_of_joining::text as joined, m.employee_code as manager, u.email as user_email, e.legal_name_needs_review as needs_review
         from employees e join users u on u.id = e.user_id left join employees m on m.id = e.reporting_manager_id order by e.employee_code`,
    );
    expect(rows).toEqual([
      { code: "EMP-001", first: "Morgan", last: "Hale", work: null, display: "Morgan Hale", email: "morgan@example.com", role: "super_admin", tz: "America/New_York", designation: "Founder", department: "Leadership", joined: "2026-11-26", manager: null, user_email: "morgan@example.com", needs_review: false },
      { code: "EMP-002", first: "Rohan", last: "Mehta", work: null, display: "Rohan Mehta", email: "rohan@example.com", role: "super_admin", tz: "America/New_York", designation: "Administrator", department: "Leadership", joined: "2026-11-26", manager: "EMP-001", user_email: "rohan@example.com", needs_review: false },
    ]);
    const [s] = await q<{ owner: string; consumed: string[]; contact: Record<string, string>; logo: string | null; name: string; legal_name: string; domain: string; zones: unknown }>(
      `select o.employee_code as owner, c.bootstrap_consumed_emails as consumed, c.contact, c.logo_file_id as logo, c.name, c.legal_name, c.workspace_domain as domain, c.time_zones as zones
         from company_settings c join employees o on o.id = c.owner_employee_id`,
    );
    expect(s.owner).toBe("EMP-001");
    expect(s).toMatchObject({ name: "Example Co", legal_name: "Example Co LLC", domain: "example.com", logo: null });
    expect(s.zones).toEqual([
      { id: "America/New_York", label: null, clock: true, isDefault: true },
      { id: "Europe/London", label: null, clock: true, isDefault: false },
    ]);
    expect(s.contact).toEqual({ email: "", phone: "", address: "", website: "example.com" });
    expect([...s.consumed].sort()).toEqual(["morgan@example.com", "rohan@example.com"]);
    // The default payroll signatory is the Owner, by legal name.
    const [pay] = await q<{ signatory_name: string }>(`select signatory_name from payroll_settings`);
    expect(pay.signatory_name).toBe("Morgan Hale");
  });

  it("sets up the reference data modules need", async () => {
    const [{ n: lines }] = await q<{ n: number }>(`select count(*)::int as n from pay_line_types`);
    expect(lines).toBe(7);
    const cals = await q<{ code: string; is_default: boolean; years: string[] }>(
      `select c.code, c.is_default, array_agg(distinct extract(year from h.date)::text order by extract(year from h.date)::text) as years from holiday_calendars c join holidays h on h.calendar_id = c.id group by c.code, c.is_default order by c.code`,
    );
    expect(cals).toEqual([{ code: "US", is_default: true, years: ["2026", "2027"] }]);
    const policies = await q<{ code: string; note: string; effective_from: string }>(`select t.code, p.note, p.effective_from::text from leave_policies p join leave_types t on t.id = p.leave_type_id order by t.sort_order`);
    expect(policies.map((p) => p.code)).toEqual(["annual", "sick", "casual", "bereavement", "unpaid"]);
    const { needsLaunchReview } = await import("@/modules/leave/review");
    expect(policies.every((p) => needsLaunchReview(p.note) && p.effective_from === "2026-01-01")).toBe(true);
    // One default shift in the company zone; nobody needs an assignment.
    const shifts = await q<{ name: string; tz: string; is_default: boolean }>(`select name, timezone as tz, is_default from shift_templates`);
    expect(shifts).toEqual([{ name: "Standard day", tz: "America/New_York", is_default: true }]);
    const fin = await q<{ kind: string; n: number }>(`select kind, count(*)::int as n from fin_categories group by kind order by kind`);
    expect(fin.find((f) => f.kind === "income")!.n).toBeGreaterThanOrEqual(4);
    expect(fin.find((f) => f.kind === "expense")!.n).toBeGreaterThanOrEqual(10);
  });

  it("is idempotent: a second run changes no row count", async () => {
    const before = await counts();
    const { db } = await import("@/platform/db/client");
    const res = await prod.setupProduction(db, { env: ENV, now: new Date("2026-11-26T13:00:00Z") });
    expect(res.people.map((p) => p.created)).toEqual([false, false]);
    expect(res.warnings).toEqual([]);
    expect(await counts()).toEqual(before);
  });

  it("refuses missing or invalid configuration before writing anything", async () => {
    const before = await counts();
    const { db } = await import("@/platform/db/client");
    await expect(prod.setupProduction(db, { env: {} })).rejects.toBeInstanceOf(prod.ProductionSetupConfigError);
    await expect(prod.setupProduction(db, { env: { ...ENV, SETUP_HOLIDAY_CALENDARS: "XX" } })).rejects.toThrow(/unknown calendar XX/);
    expect(await counts()).toEqual(before);
  });

  it("maps Google sign-in for both addresses to their records (gate, real lookups)", async () => {
    const { evaluateGoogleSignIn, parseBootstrapEmails } = await import("@/platform/auth/gate");
    const { gateLookups } = await import("@/modules/identity/service");
    const people = await q<{ id: string; user_id: string; email: string }>(`select id, user_id, work_email as email from employees`);
    // With and without the bootstrap list still configured: existing records are admitted, never re-provisioned.
    for (const options of [{}, { bootstrapSuperAdminEmails: parseBootstrapEmails("morgan@example.com,rohan@example.com") }]) {
      for (const p of people) {
        const decision = await evaluateGoogleSignIn({ sub: `google-${p.email}`, email: p.email.toUpperCase(), emailVerified: true, hd: "example.com" }, "example.com", gateLookups, options);
        expect(decision).toMatchObject({ ok: true, kind: "primary", employeeId: p.id, userId: p.user_id, bindSub: true, canonicalEmail: p.email });
      }
    }
    // Nobody else gets in: the demo roster does not exist here.
    expect(await evaluateGoogleSignIn({ sub: "g-ivy", email: "ivy@example.com", emailVerified: true, hd: "example.com" }, "example.com", gateLookups)).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await evaluateGoogleSignIn({ sub: "g-morgan", email: "morgan@example.com", emailVerified: true, hd: null }, "example.com", gateLookups)).toEqual({ ok: false, reason: "hd_mismatch" });
  });

  it("refuses a database with demo data or other people unless --force-reset, and never deletes", async () => {
    const { db } = await import("@/platform/db/client");
    await q(`insert into team_types (id, name, slug) values (gen_random_uuid(), 'Pods', 'pods') on conflict do nothing`);
    await q(`insert into teams (id, name, slug, team_type_id) select gen_random_uuid(), 'Atlas Pod', 'atlas-pod', id from team_types where slug = 'pods'`);
    await q(
      `insert into employees (id, employee_code, first_name, last_name, display_name, work_email, designation, department, date_of_joining) values (gen_random_uuid(), 'EMP-007', 'Ines', 'Adeyemi', 'Ivy A', 'ivy@example.com', 'Frontend Engineer', 'Technical Delivery', '2025-02-17')`,
    );
    const markers = await prod.findDemoMarkers(db, plan());
    expect(markers.join(" | ")).toMatch(/1 other person besides the configured accounts \(EMP-007\), 1 from the demo roster/);
    expect(markers.join(" | ")).toMatch(/demo teams: atlas-pod/);
    await expect(prod.setupProduction(db, { env: ENV })).rejects.toBeInstanceOf(prod.ProductionSetupRefused);

    const before = await counts();
    const res = await prod.setupProduction(db, { env: ENV, forceReset: true, now: new Date("2026-11-26T14:00:00Z") });
    expect(res.warnings[0]).toMatch(/--force-reset: continuing next to existing data/);
    expect(await counts()).toEqual(before);
    const [{ n }] = await q<{ n: number }>(`select count(*)::int as n from employees`);
    expect(n).toBe(3);
  });
});
