/**
 * Company time zones end to end (throwaway Postgres, port 5433): a new company has none (UTC), the
 * admin saves an ordered list with a default and labels, the saved list drives the region, invalid
 * lists are refused, and the 0026 data migration turns the old primary/secondary pair into a list.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let svc: typeof import("./service");
let db: typeof import("@/platform/db/client").db;
let admin: Actor;
let employee: Actor;

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  db = (await import("@/platform/db/client")).db;
  const a = await makeEmployee({ role: "super_admin", name: "Morgan Hale", timezone: "Europe/London" });
  const e = await makeEmployee({ role: "employee", name: "Ravi M", timezone: "Asia/Kolkata" });
  [admin, employee] = await Promise.all([actorFor(a.id), actorFor(e.id)]);
});

afterAll(async () => {
  await t?.drop();
});

async function formInput(timeZones: unknown) {
  const s = await svc.loadCompanySettings();
  return {
    name: s.name,
    legalName: s.legalName,
    tagline: s.tagline ?? "",
    contact: s.contact,
    workWeek: s.workWeek,
    timeZones,
    baseCurrency: s.baseCurrency,
    payoutCurrency: s.payoutCurrency ?? "",
    workspaceDomain: s.workspaceDomain,
    fiscalYearStartMonth: s.fiscalYearStartMonth,
    selfEditableFields: s.selfEditableFields,
    defaultWorkStart: s.defaultWorkStart,
    defaultWorkEnd: s.defaultWorkEnd,
    defaultQuietStart: s.defaultQuietStart,
    defaultQuietEnd: s.defaultQuietEnd,
  };
}

describe("company time zones", () => {
  it("assumes none on a new company: the region counts days in UTC", async () => {
    const { toRegion, zonesChosen } = await import("@/platform/region");
    const region = toRegion(await svc.loadCompanySettings());
    expect(region.timeZones).toEqual([]);
    expect(region.defaultTimezone).toBe("UTC");
    expect(zonesChosen(region)).toBe(false);
  });

  it("refuses an empty list, two defaults and unknown zones", async () => {
    const empty = svc.companySettingsSchema.safeParse(await formInput([]));
    expect(empty.success).toBe(false);
    expect(empty.error?.issues.map((i) => [i.path.join("."), i.message])).toContainEqual(["timeZones", "Add at least one time zone"]);
    const two = svc.companySettingsSchema.safeParse(
      await formInput([
        { id: "Europe/London", label: null, clock: true, isDefault: true },
        { id: "Asia/Kolkata", label: null, clock: true, isDefault: true },
      ]),
    );
    expect(two.error?.issues.map((i) => i.message)).toContain("Mark exactly one time zone as the company default");
    const bad = svc.companySettingsSchema.safeParse(await formInput([{ id: "Mars/Base", label: null, clock: true, isDefault: true }]));
    expect(bad.success).toBe(false);
  });

  it("saves the ordered list, with labels and the clock flags, and audits the change", async () => {
    const input = svc.companySettingsSchema.parse(
      await formInput([
        { id: "Asia/Kolkata", label: "  Delivery  ", clock: true, isDefault: false },
        { id: "Europe/London", label: "London office", clock: true, isDefault: true },
        { id: "America/Chicago", label: "", clock: false, isDefault: false },
      ]),
    );
    await svc.updateCompanySettings(admin, input);
    const saved = await svc.loadCompanySettings();
    expect(saved.timeZones).toEqual([
      { id: "Asia/Kolkata", label: "Delivery", clock: true, isDefault: false },
      { id: "Europe/London", label: "London office", clock: true, isDefault: true },
      { id: "America/Chicago", label: null, clock: false, isDefault: false },
    ]);
    const { toRegion, clockZones, officeZones } = await import("@/platform/region");
    const region = toRegion(saved);
    expect(region.defaultTimezone).toBe("Europe/London");
    expect(officeZones(region)).toEqual(["Asia/Kolkata", "Europe/London", "America/Chicago"]);
    expect(clockZones("America/Denver", region)).toEqual(["America/Denver", "Asia/Kolkata", "Europe/London"]);
    const profile = await svc.getCompanyProfile(employee);
    expect(profile.defaultTimezone).toBe("Europe/London");

    const { auditLog } = await import("@/platform/audit/schema");
    const rows = await db.select({ meta: auditLog.meta }).from(auditLog).where(and(eq(auditLog.action, "settings.update"), eq(auditLog.actorEmployeeId, admin.employeeId)));
    expect(rows.some((r) => (r.meta.fields as string[]).includes("timeZones"))).toBe(true);
  });

  it("lets only settings managers save", async () => {
    const input = svc.companySettingsSchema.parse(await formInput([{ id: "UTC", label: null, clock: true, isDefault: true }]));
    await expect(svc.updateCompanySettings(employee, input)).rejects.toThrow();
    expect((await svc.loadCompanySettings()).timeZones.map((z) => z.id)).toEqual(["Asia/Kolkata", "Europe/London", "America/Chicago"]);
  });

  it("keeps each person's own work zone, independent of the company default", async () => {
    const { employees } = await import("@/modules/org/schema");
    const [ravi] = await db.select({ tz: employees.timezone }).from(employees).where(eq(employees.id, employee.employeeId));
    expect(ravi!.tz).toBe("Asia/Kolkata");
    const { workDateForClockIn } = await import("@/modules/attendance/rules");
    // 20:00Z on 31 Dec: still New Year's Eve in London (the default), already 1 Jan in Kolkata.
    expect(workDateForClockIn(new Date("2026-12-31T20:00:00Z"), null, ravi!.tz)).toBe("2027-01-01");
  });

  it("migrates the old primary + secondary pair into the list (0026)", async () => {
    const sql = readFileSync(path.join(process.cwd(), "drizzle/0026_org_time_zones.sql"), "utf8")
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.startsWith("--") || s.startsWith("UPDATE"))
      .join("\n")
      .replaceAll('"company_settings"', '"legacy_company_settings"');
    const { pool } = await import("@/platform/db/client");
    await pool.query(`create table legacy_company_settings (id text primary key, primary_timezone text not null, secondary_timezone text, time_zones jsonb not null default '[]'::jsonb)`);
    await pool.query(`insert into legacy_company_settings (id, primary_timezone, secondary_timezone) values ('two', 'Asia/Karachi', 'America/New_York'), ('one', 'Europe/London', null), ('same', 'UTC', 'UTC')`);
    await pool.query(sql);
    const { rows } = await pool.query<{ id: string; time_zones: unknown }>(`select id, time_zones from legacy_company_settings order by id`);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.time_zones]))).toEqual({
      one: [{ id: "Europe/London", label: null, clock: true, isDefault: true }],
      same: [{ id: "UTC", label: null, clock: true, isDefault: true }],
      two: [
        { id: "Asia/Karachi", label: null, clock: true, isDefault: true },
        { id: "America/New_York", label: null, clock: true, isDefault: false },
      ],
    });
  });
});
