/**
 * Escalation guards (PITFALLS A6, RBAC-03, AUTH-03/05) against Postgres:
 *  - an Admin cannot take over anyone's sign-in (alternate email, work email) unless they
 *    outrank them AND already hold all of their access; the person and every Super Admin
 *    are told when an alternate sign-in is added;
 *  - an Admin cannot strip, deny, grant or deactivate a peer Admin;
 *  - an Admin without pricing.view cannot hand it out by role (Manager) or by removing a
 *    Super Admin's deny;
 *  - a work-email change ends live sessions and clears the old Google binding;
 *  - a revoked-then-re-approved alternate signs in again; revoking sessions ends view-as.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let db: typeof import("@/platform/db/client").db;
let org: typeof import("@/modules/org/service");
let identity: typeof import("@/modules/identity/service");
let idSchema: typeof import("@/modules/identity/schema");
let orgSchema: typeof import("@/modules/org/schema");
let notifSchema: typeof import("@/platform/notifications/schema");
let authzSchema: typeof import("@/platform/authz/schema");
let gate: typeof import("@/platform/auth/gate");

let morgan: Actor; // Owner, Super Admin
let nora: Actor; // Admin (no pricing.view)
let ids: { morgan: string; ravi: string; nora: string; aisha: string; tobias: string; lead: string; emp: string; lucas: string };

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

async function addSession(userId: string, createdAt = new Date()) {
  const { newId } = await import("@/platform/ids");
  const id = newId();
  await db.insert(idSchema.sessions).values({ id, token: `tok-${id}`, userId, expiresAt: new Date(Date.now() + 86_400_000), createdAt });
  return id;
}

async function sessionsOf(userId: string) {
  return db.select({ id: idSchema.sessions.id }).from(idSchema.sessions).where(eq(idSchema.sessions.userId, userId));
}

async function fresh(id: string) {
  return actorFor(id);
}

async function recordFor(actor: Actor, employeeId: string) {
  const rec = (await org.getEmployeeRecord(actor, employeeId)).employee;
  return {
    firstName: rec.firstName,
    lastName: rec.lastName,
    workEmail: rec.workEmail,
    designation: rec.designation,
    department: rec.department,
    employmentType: rec.employmentType,
    workLocation: rec.workLocation,
    dateOfJoining: rec.dateOfJoining,
    timezone: rec.timezone,
  };
}

beforeAll(async () => {
  t = await createTestDb();
  db = (await import("@/platform/db/client")).db;
  org = await import("@/modules/org/service");
  identity = await import("@/modules/identity/service");
  idSchema = await import("@/modules/identity/schema");
  orgSchema = await import("@/modules/org/schema");
  notifSchema = await import("@/platform/notifications/schema");
  authzSchema = await import("@/platform/authz/schema");
  gate = await import("@/platform/auth/gate");
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings();
  const m = await makeEmployee({ role: "super_admin", name: "Morgan Hale" });
  const e = await makeEmployee({ role: "super_admin", name: "Rohan Mehta" });
  const s = await makeEmployee({ role: "admin", name: "Nora Castillo" });
  const h = await makeEmployee({ role: "admin", name: "Aisha Qureshi" });
  const b = await makeEmployee({ role: "manager", name: "Tobias Brandt" });
  const l = await makeEmployee({ role: "team_lead", name: "Leah Alvarez" });
  const emp = await makeEmployee({ role: "employee", name: "Ines Adeyemi" });
  const o = await makeEmployee({ role: "employee", name: "Lucas Moreau" });
  ids = { morgan: m.id, ravi: e.id, nora: s.id, aisha: h.id, tobias: b.id, lead: l.id, emp: emp.id, lucas: o.id };
  const owner = await import("@/platform/authz/owner");
  await owner.recordOwnerIfUnset(db, m.id);
  [morgan, nora] = await Promise.all([actorFor(m.id), actorFor(s.id)]);
});
afterAll(async () => {
  await t?.drop();
});

describe("alternate sign-in emails (AUTH-03 takeover guard)", () => {
  it("an Admin cannot allowlist an email for a Manager who holds pricing.view", async () => {
    expect(nora.permissions.has("pricing.view")).toBe(false);
    const tobias = await fresh(ids.tobias);
    expect(tobias.permissions.has("pricing.view")).toBe(true);
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.tobias, email: "nora.personal.probe@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
    const rows = await db.select().from(orgSchema.allowedEmails).where(eq(orgSchema.allowedEmails.employeeId, ids.tobias));
    expect(rows).toHaveLength(0);
    // And the gate does not admit it.
    const decision = await gate.evaluateGoogleSignIn(
      { sub: "attacker-sub", email: "nora.personal.probe@gmail.com", emailVerified: true, hd: null },
      "example.com",
      identity.gateLookups,
    );
    expect(decision).toEqual({ ok: false, reason: "not_allowlisted" });
  });

  it("an Admin cannot allowlist an email for a peer Admin, nor for themself", async () => {
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.aisha, email: "aisha.probe@gmail.com" }))).toMatch(/FORBIDDEN/);
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.nora, email: "nora.backdoor@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
  });

  it("an Admin cannot allowlist for an Employee who was granted access the Admin lacks", async () => {
    await org.grantEmployeePermission(morgan, { employeeId: ids.lucas, permission: "pricing.view", reason: "Pricing review cover" });
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.lucas, email: "lucas.probe@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
  });

  it("an Admin cannot allowlist for a Team Lead or an Employee either (sign-in identity is Super-Admin-only)", async () => {
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.lead, email: "nora.second@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.emp, email: "nora.third@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
  });

  it("a Super Admin may allowlist for a Team Lead; the person and every Super Admin are notified", async () => {
    const row = await org.allowlistEmail(morgan, { employeeId: ids.lead, email: "Leah.Personal@gmail.com" });
    expect(row.email).toBe(gate.normalizeEmail("leah.personal@gmail.com"));
    const notes = await db.select().from(notifSchema.notifications).where(eq(notifSchema.notifications.type, "system.access_changed"));
    const toLead = notes.filter((n) => n.recipientId === ids.lead);
    expect(toLead.some((n) => /personal Google account/.test(n.title))).toBe(true);
    // Every OTHER Super Admin is told (the adder is not notified of their own change).
    expect(notes.some((n) => n.recipientId === ids.ravi && /Alternate sign-in added for Leah Alvarez/.test(n.title))).toBe(true);
    // Email is scheduled (mandatory, actionable type).
    expect(toLead.every((n) => n.emailStatus !== "none")).toBe(true);
  });

  it("a Super Admin can allowlist for a Manager", async () => {
    const row = await org.allowlistEmail(morgan, { employeeId: ids.tobias, email: "tobias.home@gmail.com" });
    expect(row.employeeId).toBe(ids.tobias);
  });

  it("an Admin cannot revoke a peer Admin's alternate (it would sign them out everywhere)", async () => {
    const row = await org.allowlistEmail(morgan, { employeeId: ids.aisha, email: "aisha.home@gmail.com" });
    expect(await failure(org.revokeAllowlistedEmail(nora, row.id))).toMatch(/FORBIDDEN/);
    await org.revokeAllowlistedEmail(morgan, row.id);
  });

  it("revoke → re-add → sign-in with the same Google account is admitted and rebinds", async () => {
    const email = "ines.home@gmail.com";
    const first = await org.allowlistEmail(morgan, { employeeId: ids.emp, email });
    const claims = { sub: "google-sub-ines", email, emailVerified: true, hd: null };
    const d1 = await gate.evaluateGoogleSignIn(claims, "example.com", identity.gateLookups);
    expect(d1).toMatchObject({ ok: true, kind: "alternate", bindSub: true, allowedEmailId: first.id });
    if (!d1.ok || d1.kind !== "alternate") throw new Error("unreachable");
    await identity.bindGoogleIdentity(d1, claims.sub);
    await org.revokeAllowlistedEmail(morgan, first.id);
    expect(await gate.evaluateGoogleSignIn(claims, "example.com", identity.gateLookups)).toEqual({ ok: false, reason: "allowlist_revoked" });
    const again = await org.allowlistEmail(morgan, { employeeId: ids.emp, email });
    const d2 = await gate.evaluateGoogleSignIn(claims, "example.com", identity.gateLookups);
    expect(d2).toMatchObject({ ok: true, kind: "alternate", bindSub: true, allowedEmailId: again.id });
    if (!d2.ok || d2.kind !== "alternate") throw new Error("unreachable");
    await identity.bindGoogleIdentity(d2, claims.sub);
    const d3 = await gate.evaluateGoogleSignIn(claims, "example.com", identity.gateLookups);
    expect(d3).toMatchObject({ ok: true, kind: "alternate", allowedEmailId: again.id, bindSub: false });
  });
});

describe("rank guard: Admin acting on a peer Admin", () => {
  it("deny, grant and override removal on a peer Admin are refused, as is deactivation", async () => {
    expect(await failure(org.denyEmployeePermission(nora, { employeeId: ids.aisha, permission: "roles.manage", reason: "probe" }))).toMatch(/FORBIDDEN/);
    expect(await failure(org.denyEmployeePermission(nora, { employeeId: ids.aisha, permission: "people.manage", reason: "probe" }))).toMatch(/FORBIDDEN/);
    expect(await failure(org.grantEmployeePermission(nora, { employeeId: ids.aisha, permission: "audit.read", reason: "probe" }))).toMatch(/FORBIDDEN/);
    const aisha = await fresh(ids.aisha);
    expect(aisha.permissions.has("roles.manage")).toBe(true);
    expect(aisha.permissions.has("people.manage")).toBe(true);
    expect(await failure(org.deactivatePerson(nora, ids.aisha, "probe the guard"))).toMatch(/FORBIDDEN/);
    const [row] = await db.select({ status: orgSchema.employees.status }).from(orgSchema.employees).where(eq(orgSchema.employees.id, ids.aisha));
    expect(row.status).toBe("active");
    // A Super Admin's override on a peer Admin cannot be removed by Nora either.
    const deny = await org.denyEmployeePermission(morgan, { employeeId: ids.aisha, permission: "audit.read", reason: "Audit split" });
    expect(await failure(org.removeOverride(nora, deny.id))).toMatch(/FORBIDDEN/);
    await org.removeOverride(morgan, deny.id);
  });

  it("an Admin still manages people ranked below them", async () => {
    await org.denyEmployeePermission(nora, { employeeId: ids.lead, permission: "tasks.assign", reason: "Not leading a team this quarter" });
    expect((await fresh(ids.lead)).permissions.has("tasks.assign")).toBe(false);
  });
});

describe("RBAC-03: pricing.view cannot be handed out by other routes", () => {
  it("an Admin cannot make anyone a Manager (role or creation), a Super Admin can", async () => {
    expect(await failure(org.changeEmployeeRole(nora, { employeeId: ids.emp, role: "manager" }))).toMatch(/FORBIDDEN.*pricing\.view/);
    expect((await fresh(ids.emp)).permissions.has("pricing.view")).toBe(false);
    expect(
      await failure(
        org.createEmployee(nora, {
          firstName: "Mateo",
          lastName: "Sato",
          workEmail: "mateo.sato@example.com",
          designation: "Delivery Manager",
          department: "Technical Delivery",
          employmentType: "full_time",
          workLocation: "remote",
          dateOfJoining: "2026-11-01",
          timezone: "Asia/Karachi",
          role: "manager",
        } as never),
      ),
    ).toMatch(/FORBIDDEN.*pricing\.view/);
    // Team Lead is within an Admin's own access.
    await org.changeEmployeeRole(nora, { employeeId: ids.lucas, role: "team_lead", reason: "Leads the QA pod" });
    await org.changeEmployeeRole(morgan, { employeeId: ids.lucas, role: "manager", reason: "Delivery manager" });
    expect((await fresh(ids.lucas)).permissions.has("pricing.view")).toBe(true);
  });

  it("an Admin cannot remove a Super Admin's pricing.view deny on a Manager", async () => {
    const deny = await org.denyEmployeePermission(morgan, { employeeId: ids.tobias, permission: "pricing.view", reason: "Pricing restricted" });
    expect((await fresh(ids.tobias)).permissions.has("pricing.view")).toBe(false);
    expect(await failure(org.removeOverride(nora, deny.id))).toMatch(/FORBIDDEN/);
    expect((await fresh(ids.tobias)).permissions.has("pricing.view")).toBe(false);
    // Nor replace it by granting (she does not hold pricing.view anyway).
    expect(await failure(org.grantEmployeePermission(nora, { employeeId: ids.tobias, permission: "pricing.view", reason: "probe" }))).toMatch(/FORBIDDEN/);
    await org.removeOverride(morgan, deny.id);
    expect((await fresh(ids.tobias)).permissions.has("pricing.view")).toBe(true);
  });

  it("an Admin cannot replace a Super Admin's deny of a permission the Admin holds", async () => {
    const deny = await org.denyEmployeePermission(morgan, { employeeId: ids.lead, permission: "eod.team.read", reason: "Moved to delivery" });
    expect(await failure(org.grantEmployeePermission(nora, { employeeId: ids.lead, permission: "eod.team.read", reason: "probe" }))).toMatch(/FORBIDDEN.*Super Admin/);
    expect(await failure(org.removeOverride(nora, deny.id))).toMatch(/FORBIDDEN.*Super Admin/);
  });
});

describe("work-email change (AUTH-05)", () => {
  it("an Admin cannot change anyone's work email (their sign-in account)", async () => {
    const rec = await recordFor(morgan, ids.tobias);
    expect(await failure(org.updateEmployee(nora, ids.tobias, { ...rec, workEmail: "tobias.new@example.com" }))).toMatch(/FORBIDDEN/);
    const emp = await recordFor(morgan, ids.emp);
    expect(await failure(org.updateEmployee(nora, ids.emp, { ...emp, workEmail: "ines.admin@example.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
  });

  it("ends existing sessions and clears the old primary Google binding so the new account binds", async () => {
    const [emp] = await db.select().from(orgSchema.employees).where(eq(orgSchema.employees.id, ids.emp));
    const userId = emp.userId!;
    await db.insert(idSchema.accounts).values({ providerId: "google", accountId: "sub-ines-old", userId });
    await addSession(userId);
    expect((await sessionsOf(userId)).length).toBeGreaterThan(0);
    const rec = await recordFor(morgan, ids.emp);
    const res = await org.updateEmployee(morgan, ids.emp, { ...rec, workEmail: "ines.h@example.com" });
    expect(res.changed).toContain("workEmail");
    expect(await sessionsOf(userId)).toHaveLength(0);
    const accounts = await db.select({ sub: idSchema.accounts.accountId }).from(idSchema.accounts).where(eq(idSchema.accounts.userId, userId));
    // Old primary binding gone; the alternate (ines.home@gmail.com) binding is kept.
    expect(accounts.map((a) => a.sub)).toEqual(["google-sub-ines"]);
    const decision = await gate.evaluateGoogleSignIn(
      { sub: "sub-ines-new", email: "ines.h@example.com", emailVerified: true, hd: "example.com" },
      "example.com",
      identity.gateLookups,
    );
    expect(decision).toMatchObject({ ok: true, kind: "primary", employeeId: ids.emp, bindSub: true });
    const { auditLog } = await import("@/platform/audit/schema");
    const [entry] = await db.select().from(auditLog).where(and(eq(auditLog.action, "employee.update"), eq(auditLog.entityId, ids.emp)));
    expect(entry.meta).toMatchObject({ sessionsRevoked: 1, googleBindingsCleared: 1 });
  });
});

describe("revokeAllSessions ends open view-as rows", () => {
  it("closes the impersonation in the audit trail", async () => {
    const [m] = await db.select({ userId: orgSchema.employees.userId }).from(orgSchema.employees).where(eq(orgSchema.employees.id, ids.morgan));
    const sessionId = await addSession(m.userId!);
    const morganWithSession = await actorFor(ids.morgan, sessionId);
    await org.beginViewAs(morganWithSession, ids.tobias, "Checking the payroll view");
    const revoked = await db.transaction((tx) => identity.revokeAllSessions(tx, m.userId!));
    expect(revoked).toBe(1);
    const open = await db.select().from(authzSchema.viewAsSessions).where(and(eq(authzSchema.viewAsSessions.sessionId, sessionId), isNull(authzSchema.viewAsSessions.endedAt)));
    expect(open).toHaveLength(0);
  });
});
