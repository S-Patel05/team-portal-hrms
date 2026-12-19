/**
 * Owner and Super Admin rules against Postgres (BUILD-CONTRACT §10): Morgan is the Owner,
 * Ravi is a Super Admin. Enforced in the service layer and audited.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let db: typeof import("@/platform/db/client").db;
let people: typeof import("./service");
let owner: typeof import("@/platform/authz/owner");
let schema: typeof import("./schema");
let morgan: Actor;
let ravi: Actor;
let nora: Actor;
let ids: { morgan: string; ravi: string; nora: string; emp: string };

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

async function roleOf(id: string) {
  const [r] = await db.select({ role: schema.employees.role, status: schema.employees.status }).from(schema.employees).where(eq(schema.employees.id, id));
  return r;
}

beforeAll(async () => {
  t = await createTestDb();
  db = (await import("@/platform/db/client")).db;
  people = await import("./service");
  owner = await import("@/platform/authz/owner");
  schema = await import("./schema");
  const m = await makeEmployee({ role: "super_admin", name: "Morgan Hale", timezone: "America/New_York" });
  const e = await makeEmployee({ role: "super_admin", name: "Rohan Mehta" });
  await db.update(schema.employees).set({ workName: "Ravi M", displayName: "Ravi M" }).where(eq(schema.employees.id, e.id));
  const s = await makeEmployee({ role: "admin", name: "Nora Castillo" });
  const emp = await makeEmployee({ role: "employee", name: "Ines Adeyemi" });
  ids = { morgan: m.id, ravi: e.id, nora: s.id, emp: emp.id };
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings(); // creates the singleton row
  expect(await owner.recordOwnerIfUnset(db, m.id)).toBe(true);
  [morgan, ravi, nora] = await Promise.all([actorFor(m.id), actorFor(e.id), actorFor(s.id)]);
});
afterAll(async () => {
  await t?.drop();
});

describe("Owner and Super Admin rules", () => {
  it("Ravi (Super Admin) cannot demote, deactivate, edit or change the access of Morgan (Owner)", async () => {
    expect(await failure(people.changeEmployeeRole(ravi, { employeeId: ids.morgan, role: "admin" }))).toMatch(/FORBIDDEN.*Owner/);
    expect(await failure(people.deactivatePerson(ravi, ids.morgan, "Testing the guard"))).toMatch(/FORBIDDEN.*Owner/);
    expect(await failure(people.denyEmployeePermission(ravi, { employeeId: ids.morgan, permission: "pricing.view", reason: "Testing the guard" }))).toMatch(/FORBIDDEN/);
    const rec = (await people.getEmployeeRecord(ravi, ids.morgan)).employee;
    const record = {
      firstName: rec.firstName,
      lastName: rec.lastName,
      workEmail: rec.workEmail,
      designation: "CEO",
      department: rec.department,
      employmentType: rec.employmentType,
      workLocation: rec.workLocation,
      dateOfJoining: rec.dateOfJoining,
      timezone: rec.timezone,
    };
    expect(await failure(people.updateEmployee(ravi, ids.morgan, record))).toMatch(/FORBIDDEN.*Owner/);
    expect(await roleOf(ids.morgan)).toEqual({ role: "super_admin", status: "active" });
    // The Owner may edit their own record, but not demote themself.
    expect((await people.updateEmployee(morgan, ids.morgan, record)).changed).toEqual(["designation"]);
    expect(await failure(people.changeEmployeeRole(morgan, { employeeId: ids.morgan, role: "admin" }))).toMatch(/FORBIDDEN.*transfer/i);
    const denied = await db.select().from((await import("@/platform/audit/schema")).auditLog).where(eq((await import("@/platform/audit/schema")).auditLog.action, "owner_rules.denied"));
    expect(denied.length).toBeGreaterThanOrEqual(3);
    expect(denied.every((d) => d.outcome === "denied")).toBe(true);
  });

  it("Ravi can grant Super Admin, but cannot revoke another Super Admin", async () => {
    await people.changeEmployeeRole(ravi, { employeeId: ids.emp, role: "super_admin", reason: "Covering operations" });
    expect((await roleOf(ids.emp)).role).toBe("super_admin");
    expect(await failure(people.changeEmployeeRole(ravi, { employeeId: ids.emp, role: "employee" }))).toMatch(/FORBIDDEN.*Only the Owner/);
    expect(await failure(people.deactivatePerson(ravi, ids.emp, "Testing the guard"))).toMatch(/FORBIDDEN.*Only the Owner/);
    expect(await failure(people.grantEmployeePermission(ravi, { employeeId: ids.emp, permission: "pricing.share_external", reason: "Testing the guard" }))).toMatch(/FORBIDDEN/);
    expect(await failure(people.changeEmployeeRole(ravi, { employeeId: ids.ravi, role: "admin" }))).toMatch(/FORBIDDEN.*Only the Owner/);
    // An Admin cannot touch Super Admins at all.
    expect(await failure(people.changeEmployeeRole(nora, { employeeId: ids.emp, role: "employee" }))).toMatch(/FORBIDDEN/);
  });

  it("Morgan (Owner) can demote and restore Ravi; every role change is audited", async () => {
    await people.changeEmployeeRole(morgan, { employeeId: ids.ravi, role: "admin", reason: "Testing" });
    expect((await roleOf(ids.ravi)).role).toBe("admin");
    await people.changeEmployeeRole(morgan, { employeeId: ids.ravi, role: "super_admin", reason: "Restored" });
    await people.changeEmployeeRole(morgan, { employeeId: ids.emp, role: "employee", reason: "Cover ended" });
    const { auditLog } = await import("@/platform/audit/schema");
    const changes = await db.select().from(auditLog).where(and(eq(auditLog.action, "role.change"), eq(auditLog.entityId, ids.ravi)));
    expect(changes.map((c) => (c.meta as { to: string }).to)).toEqual(expect.arrayContaining(["admin", "super_admin"]));
    expect(changes.every((c) => c.sensitivity === "sensitive")).toBe(true);
  });

  it("only the Owner transfers ownership, to an active Super Admin, with typed confirmation", async () => {
    ravi = await actorFor(ids.ravi);
    const raviCode = (await db.select({ c: schema.employees.employeeCode }).from(schema.employees).where(eq(schema.employees.id, ids.ravi)))[0].c;
    const noraCode = (await db.select({ c: schema.employees.employeeCode }).from(schema.employees).where(eq(schema.employees.id, ids.nora)))[0].c;
    expect(await failure(people.transferCompanyOwnership(ravi, { toEmployeeId: ids.ravi, confirmCode: raviCode }))).toMatch(/FORBIDDEN.*Only the Owner/);
    expect(await failure(people.transferCompanyOwnership(morgan, { toEmployeeId: ids.nora, confirmCode: noraCode }))).toMatch(/active Super Admin/);
    expect(await failure(people.transferCompanyOwnership(morgan, { toEmployeeId: ids.ravi, confirmCode: "EMP-999" }))).toMatch(/to confirm/);
    expect(await owner.getOwnerEmployeeId()).toBe(ids.morgan);

    await people.transferCompanyOwnership(morgan, { toEmployeeId: ids.ravi, confirmCode: raviCode.toLowerCase(), reason: "Handover test" });
    expect(await owner.getOwnerEmployeeId()).toBe(ids.ravi);
    // Roles flip with ownership: Morgan can no longer demote Ravi; Ravi (now Owner) could demote Morgan.
    expect(await failure(people.changeEmployeeRole(morgan, { employeeId: ids.ravi, role: "admin" }))).toMatch(/FORBIDDEN.*Owner/);
    expect(owner.ownerRuleViolation(ravi, { id: ids.morgan, role: "super_admin" }, "demote", ids.ravi)).toBeNull();
    const { auditLog } = await import("@/platform/audit/schema");
    expect(await db.select().from(auditLog).where(eq(auditLog.action, "owner.transfer"))).toHaveLength(1);

    // Give it back for the signatory check.
    const morganCode = (await db.select({ c: schema.employees.employeeCode }).from(schema.employees).where(eq(schema.employees.id, ids.morgan)))[0].c;
    await people.transferCompanyOwnership(ravi, { toEmployeeId: ids.morgan, confirmCode: morganCode });
    expect(await owner.getOwnerEmployeeId()).toBe(ids.morgan);
  });

  it("the default authorized signatory is the Owner's legal name and title", async () => {
    const sig = await owner.ownerSignatory();
    expect(sig).toMatchObject({ employeeId: ids.morgan, name: "Morgan Hale", title: expect.stringMatching(/^CEO, /) });
  });
});

describe("work name vs legal name in the People service", () => {
  it("keeps displayName derived from the work name and lists legal names to the People team only", async () => {
    const created = await people.createEmployee(nora, {
      firstName: "Aisha",
      lastName: "Bello",
      workName: "Hannah B",
      workEmail: "hannah@example.com",
      designation: "Business Analyst",
      department: "Client Delivery",
      employmentType: "full_time",
      workLocation: "remote",
      dateOfJoining: "2026-12-01",
      timezone: "Asia/Karachi",
      startOnboarding: false,
    });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, created.id));
    expect(row).toMatchObject({ firstName: "Aisha", lastName: "Bello", workName: "Hannah B", displayName: "Hannah B" });
    const { users } = await import("@/modules/identity/schema");
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, row.userId!));
    expect(u.name).toBe("Hannah B");

    const list = await people.listPeople(nora);
    expect(list.find((p) => p.id === created.id)).toMatchObject({ name: "Hannah B", legalName: "Aisha Bello", workName: "Hannah B" });

    // Search: legal names match only for authorized actors.
    const colleague = await actorFor((await makeEmployee({ role: "employee", name: "Daniel Kim" })).id);
    expect(await people.searchEmployees(colleague, "Aisha Bello")).toHaveLength(0);
    expect((await people.searchEmployees(colleague, "Hannah")).map((r) => r.id)).toContain(created.id);
    expect((await people.searchEmployees(nora, "Aisha Bello")).map((r) => r.id)).toContain(created.id);

    // Clearing the work name falls back to the legal name everywhere.
    const rec = (await people.getEmployeeRecord(nora, created.id)).employee;
    expect(rec.legalName).toBe("Aisha Bello");
    await people.updateEmployee(nora, created.id, {
      firstName: rec.firstName,
      lastName: rec.lastName,
      workName: null,
      workEmail: rec.workEmail,
      designation: rec.designation,
      department: rec.department,
      employmentType: rec.employmentType,
      workLocation: rec.workLocation,
      dateOfJoining: rec.dateOfJoining,
      timezone: rec.timezone,
    });
    const [after] = await db.select().from(schema.employees).where(eq(schema.employees.id, created.id));
    expect(after).toMatchObject({ workName: null, displayName: "Aisha Bello" });
    const [u2] = await db.select({ name: users.name }).from(users).where(eq(users.id, row.userId!));
    expect(u2.name).toBe("Aisha Bello");
  });

  it("an approved legal-name change re-derives the display name and clears the verify flag", async () => {
    const e = await makeEmployee({ role: "employee", name: "Diego Santos" });
    await db.update(schema.employees).set({ workName: "Sam T", displayName: "Sam T", legalNameNeedsReview: true }).where(eq(schema.employees.id, e.id));
    const { applyProfileChange } = await import("./service");
    await db.transaction((tx) => applyProfileChange(tx, e.id, { lastName: "Santos Ali" }, nora));
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
    expect(row).toMatchObject({ lastName: "Santos Ali", displayName: "Sam T", legalNameNeedsReview: false });
    await db.transaction((tx) => applyProfileChange(tx, e.id, { workName: null }, nora));
    const [row2] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
    expect(row2.displayName).toBe("Diego Santos Ali");
  });
});

describe("review fixes: sign-in identity, ownership claims, reactivation (§10)", () => {
  const baseRecord = async (actor: Actor, id: string) => {
    const rec = (await people.getEmployeeRecord(actor, id)).employee;
    return {
      firstName: rec.firstName,
      lastName: rec.lastName,
      workName: rec.workName,
      workEmail: rec.workEmail,
      designation: rec.designation,
      department: rec.department,
      employmentType: rec.employmentType,
      workLocation: rec.workLocation,
      dateOfJoining: rec.dateOfJoining,
      timezone: rec.timezone,
    };
  };

  it("an Admin or a non-Owner Super Admin cannot add or revoke alternate sign-in emails of the Owner or a Super Admin", async () => {
    ravi = await actorFor(ids.ravi);
    const identity = await import("@/modules/identity/service");
    // Admin → Owner, Admin → Super Admin, non-Owner Super Admin → Owner: all refused.
    expect(await failure(people.allowlistEmail(nora, { employeeId: ids.morgan, email: "attacker.personal@gmail.com" }))).toMatch(/FORBIDDEN/);
    expect(await failure(people.allowlistEmail(nora, { employeeId: ids.ravi, email: "attacker.personal@gmail.com" }))).toMatch(/FORBIDDEN/);
    expect(await failure(people.allowlistEmail(ravi, { employeeId: ids.morgan, email: "attacker.personal@gmail.com" }))).toMatch(/FORBIDDEN.*Owner/);
    // The attacker's Google account therefore cannot sign in as the Owner.
    const d = await identity.admitGoogleSignIn({ sub: "g-attacker", email: "attacker.personal@gmail.com", emailVerified: true, hd: null }, { workspaceDomain: "example.com" });
    expect(d).toEqual({ ok: false, reason: "not_allowlisted" });

    // The Owner may add one for themself and for a Super Admin; the Admin still manages ordinary people.
    const own = await people.allowlistEmail(morgan, { employeeId: ids.morgan, email: "morgan.travel@gmail.com" });
    const ravisAlt = await people.allowlistEmail(morgan, { employeeId: ids.ravi, email: "ravi.home@gmail.com" });
    // Only a Super Admin allowlists for anyone else (re-review): the Admin is refused even for an Employee.
    expect(await failure(people.allowlistEmail(nora, { employeeId: ids.emp, email: "ines.home@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
    await people.allowlistEmail(morgan, { employeeId: ids.emp, email: "ines.home@gmail.com" });
    // Revoking is the same access change: refused for non-Owners on the Owner / a Super Admin.
    expect(await failure(people.revokeAllowlistedEmail(nora, own.id))).toMatch(/FORBIDDEN/);
    expect(await failure(people.revokeAllowlistedEmail(ravi, own.id))).toMatch(/FORBIDDEN.*Owner/);
    expect(await failure(people.revokeAllowlistedEmail(nora, ravisAlt.id))).toMatch(/FORBIDDEN/);
    await people.revokeAllowlistedEmail(morgan, ravisAlt.id);
    await people.revokeAllowlistedEmail(morgan, own.id);
  });

  it("a non-Owner Super Admin cannot change another Super Admin's work email (sign-in identity)", async () => {
    const x = await makeEmployee({ role: "super_admin", name: "Xavier Super" });
    const rec = await baseRecord(morgan, x.id);
    expect(await failure(people.updateEmployee(ravi, x.id, { ...rec, workEmail: "someone.else@example.com" }))).toMatch(/FORBIDDEN.*Owner/);
    // Other edits stay open to any Super Admin; the Owner may change the sign-in identity.
    expect((await people.updateEmployee(ravi, x.id, { ...rec, designation: "Operations Lead" })).changed).toEqual(["designation"]);
    expect((await people.updateEmployee(morgan, x.id, { ...rec, designation: "Operations Lead", workEmail: "xavier.s@example.com" })).changed).toContain("workEmail");
  });

  it("only the Owner reactivates or restores a Super Admin the Owner deactivated", async () => {
    const x = await makeEmployee({ role: "super_admin", name: "Yara Super" });
    await people.deactivatePerson(morgan, x.id, "Leave of absence");
    expect(await failure(people.reactivatePerson(ravi, x.id))).toMatch(/FORBIDDEN.*Only the Owner/);
    await people.archivePerson(morgan, x.id, "Left the company");
    expect(await failure(people.restorePerson(ravi, x.id))).toMatch(/FORBIDDEN.*Only the Owner/);
    await people.restorePerson(morgan, x.id);
    await people.reactivatePerson(morgan, x.id);
    expect(await roleOf(x.id)).toEqual({ role: "super_admin", status: "active" });
  });

  it("with no Owner recorded nobody can claim ownership in the app; only the server command records one", async () => {
    const { companySettings } = await import("@/modules/settings/schema");
    await db.update(companySettings).set({ ownerEmployeeId: null });
    const raviCode = (await db.select({ c: schema.employees.employeeCode }).from(schema.employees).where(eq(schema.employees.id, ids.ravi)))[0].c;
    const morganCode = (await db.select({ c: schema.employees.employeeCode }).from(schema.employees).where(eq(schema.employees.id, ids.morgan)))[0].c;
    expect(await failure(people.transferCompanyOwnership(ravi, { toEmployeeId: ids.ravi, confirmCode: raviCode }))).toMatch(/FORBIDDEN.*No Owner/);
    expect(await failure(people.transferCompanyOwnership(ravi, { toEmployeeId: ids.morgan, confirmCode: morganCode }))).toMatch(/FORBIDDEN.*No Owner/);
    expect(await owner.getOwnerEmployeeId()).toBeNull();
    const [m] = await db.select({ email: schema.employees.workEmail }).from(schema.employees).where(eq(schema.employees.id, ids.morgan));
    expect(await failure(owner.recordOwnerFromCli(`nobody-${Date.now()}@example.com`))).toMatch(/No employee/);
    expect((await owner.recordOwnerFromCli(m.email.toUpperCase())).employeeId).toBe(ids.morgan);
    expect(await failure(owner.recordOwnerFromCli(m.email))).toMatch(/already recorded/);
    expect(await owner.getOwnerEmployeeId()).toBe(ids.morgan);
  });

  it("correcting a flagged placeholder legal name keeps the known name as the work name", async () => {
    // A bootstrapped-style record: Google profile name "Ravi M" became the placeholder legal name.
    const e = await makeEmployee({ role: "employee", name: "Ravi M" });
    await db.update(schema.employees).set({ workName: null, legalNameNeedsReview: true }).where(eq(schema.employees.id, e.id));
    const rec = await baseRecord(nora, e.id);
    // The People form sends workName null when the field is blank.
    await people.updateEmployee(nora, e.id, { ...rec, firstName: "Rohan", lastName: "Mehta", workName: null });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
    expect(row).toMatchObject({ firstName: "Rohan", lastName: "Mehta", workName: "Ravi M", displayName: "Ravi M", legalNameNeedsReview: false });
    // Once verified, clearing the work name is an explicit choice and is honoured.
    await people.updateEmployee(nora, e.id, { ...rec, firstName: "Rohan", lastName: "Mehta", workName: null });
    const [row2] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
    expect(row2.displayName).toBe("Rohan Mehta");
  });

  it("a self- or team-scoped payroll/compensation grant does not reveal legal names company-wide", async () => {
    const { permissionOverrides } = await import("@/platform/authz/schema");
    const { canSeeLegalName } = await import("./legal-name");
    const narrow = await makeEmployee({ role: "employee", name: "Nadia Narrow" });
    await db.insert(permissionOverrides).values({ employeeId: narrow.id, permission: "compensation.view", effect: "grant", scope: "self", reason: "Own compensation only" });
    const a = await actorFor(narrow.id);
    expect(canSeeLegalName(a)).toBe(false);
    expect(canSeeLegalName(a, narrow.id)).toBe(true);
    expect(canSeeLegalName(a, ids.ravi)).toBe(false);
    // Ravi's legal name ("Rohan Mehta") does not match in search for them.
    expect((await people.searchEmployees(a, "Rohan")).map((r) => r.id)).not.toContain(ids.ravi);
    expect((await people.searchEmployees(nora, "Rohan")).map((r) => r.id)).toContain(ids.ravi);
  });
});
