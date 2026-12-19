/**
 * Base seed coherence (BUILD-CONTRACT §9, §10): one Rohan Mehta (EMP-002), working as
 * "Ravi M" with ravi@, Super Admin; Morgan (EMP-001) is the Owner; Nora is EMP-005.
 * Idempotent, and listed for dev login under the work name.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import type { SeedContext } from "@/platform/seed-types";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => {
  await t?.drop();
});

describe("base seed: people, names and the Owner", () => {
  it("creates exactly one Rohan Mehta as EMP-002 / Ravi M / ravi@ / super_admin, and Morgan as Owner", async () => {
    const { db } = await import("@/platform/db/client");
    const { seedBase } = await import("@/platform/seed/base");
    const { employees } = await import("@/modules/org/schema");
    const { users } = await import("@/modules/identity/schema");
    const { companySettings } = await import("@/modules/settings/schema");
    const { listDevLoginEmployees } = await import("@/modules/identity/service");
    const ctx = (): SeedContext => ({ db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined });

    await seedBase(db, ctx());
    await seedBase(db, ctx()); // idempotent

    const mehta = await db.select().from(employees).where(and(eq(employees.firstName, "Rohan"), eq(employees.lastName, "Mehta")));
    expect(mehta).toHaveLength(1);
    expect(mehta[0]).toMatchObject({
      employeeCode: "EMP-002",
      workEmail: "ravi@example.com",
      workName: "Ravi M",
      displayName: "Ravi M",
      role: "super_admin",
      status: "active",
      designation: "Senior Full-Stack Engineer",
      department: "Technical Delivery",
      timezone: "Asia/Karachi",
      dateOfJoining: "2026-01-01",
      employmentType: "full_time",
      workLocation: "remote",
      paymentMode: "bank_transfer",
      payCurrency: "USD",
      bankName: "Riverstone Bank",
      bankAccountTitle: "Rohan Mehta",
      legalNameNeedsReview: false,
    });
    const [morgan] = await db.select().from(employees).where(eq(employees.employeeCode, "EMP-001"));
    expect(morgan).toMatchObject({ firstName: "Morgan", lastName: "Hale", role: "super_admin", workName: null, displayName: "Morgan Hale" });
    expect(mehta[0].reportingManagerId).toBe(morgan.id);

    // No duplicate person: no separate "Ravi", no old rohan.mehta@ address.
    expect(await db.select({ id: employees.id }).from(employees).where(eq(employees.workEmail, "rohan.mehta@example.com"))).toHaveLength(0);
    expect(await db.select({ id: employees.id }).from(employees).where(eq(employees.firstName, "Ravi"))).toHaveLength(0);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(employees).where(eq(employees.workEmail, "ravi@example.com"));
    expect(n).toBe(1);

    const [nora] = await db.select().from(employees).where(eq(employees.employeeCode, "EMP-005"));
    expect(nora).toMatchObject({ firstName: "Nora", lastName: "Castillo", role: "admin" });

    const [cs] = await db.select({ owner: companySettings.ownerEmployeeId }).from(companySettings);
    expect(cs.owner).toBe(morgan.id);

    // The Better Auth user (email display name) carries the WORK name.
    const [u] = await db.select().from(users).where(eq(users.email, "ravi@example.com"));
    expect(u.name).toBe("Ravi M");
    expect(mehta[0].userId).toBe(u.id);

    const devList = await listDevLoginEmployees();
    expect(devList.find((e) => e.email === "ravi@example.com")).toMatchObject({ role: "super_admin", code: "EMP-002", name: "Ravi M" });
    expect(JSON.stringify(devList)).not.toContain("Rohan");
  });
});

describe("base seed: stale roster and the work-name migration", () => {
  it("refuses to top up a database seeded with an older roster", async () => {
    const { db } = await import("@/platform/db/client");
    const { seedBase } = await import("@/platform/seed/base");
    const { employees } = await import("@/modules/org/schema");
    const ctx = (): SeedContext => ({ db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined });
    // The old roster had a separate "Ravi" Super Admin at ravi@ (EMP-015) and EMP-002 = Nora.
    const [ravi] = await db.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, "EMP-002"));
    await db.update(employees).set({ workEmail: "nora.castillo.old@example.com" }).where(eq(employees.id, ravi.id));
    await expect(seedBase(db, ctx())).rejects.toThrow(/roster changed.*pnpm db:reset/i);
    await db.update(employees).set({ workEmail: "ravi@example.com" }).where(eq(employees.id, ravi.id));
    await expect(seedBase(db, ctx())).resolves.toBeUndefined();
  });

  it("migration 0002 copies a custom display name (pseudonym) into work_name", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const migration = readFileSync(path.resolve(process.cwd(), "drizzle/0002_people_names_owner.sql"), "utf8");
    const update = migration
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .find((s) => /UPDATE "employees" SET "work_name"/.test(s));
    expect(update).toBeTruthy();
    const base = { designation: "Engineer", department: "Technical Delivery", dateOfJoining: "2026-01-01" };
    const [pseudo] = await db
      .insert(employees)
      .values({ ...base, employeeCode: "MIG-1", firstName: "Diego", lastName: "Santos", displayName: "Sam T", workEmail: "mig1@example.com" })
      .returning({ id: employees.id });
    const [plain] = await db
      .insert(employees)
      .values({ ...base, employeeCode: "MIG-2", firstName: "Aisha", lastName: "Khan", displayName: "aisha  khan", workEmail: "mig2@example.com" })
      .returning({ id: employees.id });
    const [kept] = await db
      .insert(employees)
      .values({ ...base, employeeCode: "MIG-3", firstName: "Ali", lastName: "Raza", workName: "Al R", displayName: "Al R", workEmail: "mig3@example.com" })
      .returning({ id: employees.id });
    await db.execute(update!);
    const rows = await db.select({ id: employees.id, workName: employees.workName }).from(employees);
    const wn = (id: string) => rows.find((r) => r.id === id)?.workName;
    expect(wn(pseudo.id)).toBe("Sam T");
    expect(wn(kept.id)).toBe("Al R");
    // Display name equal to the legal name (case/space-insensitive): no work name invented.
    expect(wn(plain.id) ?? null).toBe(null);
  });
});
