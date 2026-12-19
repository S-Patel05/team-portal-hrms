/**
 * BOOTSTRAP_SUPER_ADMIN_EMAILS / _EMAIL against a real Postgres (PITFALLS A3, BUILD-CONTRACT
 * §10): first verified Workspace sign-in of exactly a listed address provisions one Super
 * Admin, ONCE EVER; the first listed address becomes the Owner and must sign in first;
 * the Google profile name is the work name and the placeholder legal name is flagged.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { makeEmployee } from "../helpers/fixtures";

const DOMAIN = "example.com";
const RAVI = "ravi@example.com";

let t: TestDb;
let svc: typeof import("@/modules/identity/service");
let db: typeof import("@/platform/db/client").db;
let schema: {
  employees: typeof import("@/modules/org/schema").employees;
  users: typeof import("@/modules/identity/schema").users;
  accounts: typeof import("@/modules/identity/schema").accounts;
  signInAttempts: typeof import("@/modules/identity/schema").signInAttempts;
  auditLog: typeof import("@/platform/audit/schema").auditLog;
  companySettings: typeof import("@/modules/settings/schema").companySettings;
};

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("@/modules/identity/service");
  db = (await import("@/platform/db/client")).db;
  const org = await import("@/modules/org/schema");
  const identity = await import("@/modules/identity/schema");
  const audit = await import("@/platform/audit/schema");
  const settings = await import("@/modules/settings/schema");
  schema = { employees: org.employees, users: identity.users, accounts: identity.accounts, signInAttempts: identity.signInAttempts, auditLog: audit.auditLog, companySettings: settings.companySettings };
});
afterAll(async () => {
  await t?.drop();
});

const claims = (email: string, extra: { sub?: string; hd?: string | null; emailVerified?: boolean } = {}) => ({
  sub: extra.sub ?? "g-ravi",
  email,
  emailVerified: extra.emailVerified ?? true,
  hd: extra.hd === undefined ? DOMAIN : extra.hd,
  givenName: "Ravi",
  familyName: null,
});

async function countWhere(table: "employees" | "users", email: string) {
  const tbl = schema[table];
  const col = table === "employees" ? schema.employees.workEmail : schema.users.email;
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(tbl).where(eq(col, email));
  return r.n;
}

async function bootstrapAudits(employeeId?: string) {
  const rows = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "auth.bootstrap_super_admin"));
  return employeeId ? rows.filter((r) => r.entityId === employeeId) : rows;
}

describe("bootstrap Super Admin: refusals create nothing", () => {
  const opts = { workspaceDomain: DOMAIN, bootstrapSuperAdminEmail: RAVI };

  it("rejects unverified, missing/wrong hd, alternate and near-miss addresses", async () => {
    const cases: [ReturnType<typeof claims>, string][] = [
      [claims(RAVI, { emailVerified: false }), "email_unverified"],
      [claims(RAVI, { hd: null }), "hd_mismatch"],
      [claims(RAVI, { hd: "evil.com" }), "hd_mismatch"],
      [claims("ravi+x@example.com"), "not_provisioned"],
      [claims("r.avi@example.com"), "not_provisioned"],
      [claims("ravi@gmail.com", { hd: null }), "not_allowlisted"],
      [claims("ravi@example.co", { hd: null }), "not_allowlisted"],
    ];
    for (const [c, reason] of cases) {
      expect(await svc.admitGoogleSignIn(c, opts)).toEqual({ ok: false, reason });
    }
    // A non-domain bootstrap address never qualifies.
    expect(await svc.admitGoogleSignIn(claims("boss@gmail.com", { hd: null }), { workspaceDomain: DOMAIN, bootstrapSuperAdminEmail: "boss@gmail.com" })).toEqual({
      ok: false,
      reason: "not_allowlisted",
    });
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.employees);
    const [{ u }] = await db.select({ u: sql<number>`count(*)::int` }).from(schema.users);
    expect(n).toBe(0);
    expect(u).toBe(0);
    expect(await bootstrapAudits()).toHaveLength(0);
  });
});

describe("bootstrap Super Admin: provisioning", () => {
  const opts = { workspaceDomain: DOMAIN, bootstrapSuperAdminEmail: RAVI };

  it("concurrent first sign-ins (any case) provision exactly one Super Admin + user + Google binding", async () => {
    const [a, b] = await Promise.all([
      svc.admitGoogleSignIn(claims(RAVI), opts),
      svc.admitGoogleSignIn(claims("RAVI@Example.com", { hd: "EXAMPLE.COM" }), opts),
    ]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.employeeId).toBe(b.employeeId);
    expect(a.userId).toBe(b.userId);
    expect([a.kind, b.kind].sort()).toEqual(["bootstrap", "primary"]);
    expect(await countWhere("employees", RAVI)).toBe(1);
    expect(await countWhere("users", RAVI)).toBe(1);

    const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.workEmail, RAVI));
    // The Google profile name is the work name; the legal name is a flagged placeholder.
    expect(emp).toMatchObject({ role: "super_admin", status: "active", firstName: "Ravi", lastName: "", workName: "Ravi", displayName: "Ravi", legalNameNeedsReview: true, userId: a.userId });
    // First listed address = the Owner = EMP-001.
    expect(emp.employeeCode).toBe("EMP-001");
    expect(emp.bankAccountEnc).toBeNull();
    const audits = await bootstrapAudits(emp.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorType: "system", entityType: "employee" });
    // The single-address alias is a one-item list: that address is the Owner.
    const [cs] = await db.select({ owner: schema.companySettings.ownerEmployeeId }).from(schema.companySettings);
    expect(cs.owner).toBe(emp.id);

    // Both callbacks bind the same sub at once: one accounts row.
    await Promise.all([svc.bindGoogleIdentity(a, "g-ravi"), svc.bindGoogleIdentity(b, "g-ravi")]);
    const accts = await db.select().from(schema.accounts).where(and(eq(schema.accounts.providerId, "google"), eq(schema.accounts.accountId, "g-ravi")));
    expect(accts).toHaveLength(1);

    await svc.recordSignInAttempt({ claims: claims(RAVI), method: "google", decision: a.kind === "bootstrap" ? a : b });
    const [attempt] = await db.select().from(schema.signInAttempts).where(eq(schema.signInAttempts.reason, "bootstrap"));
    expect(attempt).toMatchObject({ outcome: "allowed", employeeId: emp.id, email: RAVI });
  });

  it("later sign-ins are ordinary: no second provisioning, sub stays bound", async () => {
    const again = await svc.admitGoogleSignIn(claims(RAVI), opts);
    expect(again).toMatchObject({ ok: true, kind: "primary", bindSub: false });
    const other = await svc.admitGoogleSignIn(claims(RAVI, { sub: "g-someone-else" }), opts);
    expect(other).toEqual({ ok: false, reason: "sub_mismatch" });
    expect(await countWhere("employees", RAVI)).toBe(1);
    expect(await bootstrapAudits()).toHaveLength(1);
  });
});

describe("bootstrap Super Admin: never escalates", () => {
  // These cases exercise the single-address (Owner) path, which only applies with no Owner.
  beforeEach(async () => {
    await db.update(schema.companySettings).set({ ownerEmployeeId: null });
  });

  it("an existing employee with a user keeps their role", async () => {
    const mgr = await makeEmployee({ role: "manager" });
    const email = "lead.boot@example.com";
    await db.update(schema.employees).set({ workEmail: email }).where(eq(schema.employees.id, mgr.id));
    const d = await svc.admitGoogleSignIn(claims(email, { sub: "g-lead" }), { workspaceDomain: DOMAIN, bootstrapSuperAdminEmail: email });
    expect(d).toMatchObject({ ok: true, kind: "primary", employeeId: mgr.id, bootstrapRoleKept: "manager" });
    const [row] = await db.select({ role: schema.employees.role }).from(schema.employees).where(eq(schema.employees.id, mgr.id));
    expect(row.role).toBe("manager");
    expect(await bootstrapAudits(mgr.id)).toHaveLength(0);
  });

  it("an existing employee WITHOUT a user gets a user but keeps their role", async () => {
    const email = "partial.boot@example.com";
    const [emp] = await db
      .insert(schema.employees)
      .values({ employeeCode: "B-1", firstName: "Part", lastName: "Ial", displayName: "Part Ial", workEmail: email, designation: "Lead", department: "Ops", dateOfJoining: "2026-01-01", role: "team_lead" })
      .returning();
    const d = await svc.admitGoogleSignIn(claims(email, { sub: "g-partial" }), { workspaceDomain: DOMAIN, bootstrapSuperAdminEmail: email });
    expect(d).toMatchObject({ ok: true, kind: "bootstrap", employeeId: emp.id, bootstrapRoleKept: "team_lead" });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, emp.id));
    expect(row.role).toBe("team_lead");
    expect(row.userId).not.toBeNull();
  });

  it("an inactive employee is refused", async () => {
    const email = "gone.boot@example.com";
    await db
      .insert(schema.employees)
      .values({ employeeCode: "B-2", firstName: "Gone", lastName: "Boot", displayName: "Gone Boot", workEmail: email, designation: "X", department: "Ops", dateOfJoining: "2026-01-01", status: "inactive" });
    const d = await svc.admitGoogleSignIn(claims(email, { sub: "g-gone" }), { workspaceDomain: DOMAIN, bootstrapSuperAdminEmail: email });
    expect(d).toEqual({ ok: false, reason: "account_inactive" });
  });

  it("an orphan user row holding the address is never adopted", async () => {
    const email = "orphan.boot@example.com";
    await db.insert(schema.users).values({ name: "Orphan", email, emailVerified: true });
    const d = await svc.admitGoogleSignIn(claims(email, { sub: "g-orphan" }), { workspaceDomain: DOMAIN, bootstrapSuperAdminEmail: email });
    expect(d).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await countWhere("employees", email)).toBe(0);
  });
});

describe("bootstrap list: first address is the Owner", () => {
  it("the Owner signs in first; each address provisions once; the profile name is the work name", async () => {
    const { parseBootstrapEmails } = await import("@/platform/auth/gate");
    const first = "owner.list@example.com";
    const second = "second.list@example.com";
    const opts = { workspaceDomain: DOMAIN, bootstrapSuperAdminEmails: parseBootstrapEmails(`${first}, ${second}`) };
    await db.update(schema.companySettings).set({ ownerEmployeeId: null, bootstrapConsumedEmails: [] });

    // Second address first: refused (it could otherwise pre-empt or pre-create the Owner).
    const early = await svc.admitGoogleSignIn({ ...claims(second, { sub: "g-second" }), givenName: "Ravi", familyName: "J", fullName: "Ravi M" }, opts);
    expect(early).toEqual({ ok: false, reason: "bootstrap_owner_first" });
    expect(await countWhere("employees", second)).toBe(0);

    const [a1, a2] = await Promise.all([
      svc.admitGoogleSignIn({ ...claims(first, { sub: "g-owner" }), givenName: "Morgan", familyName: "Hale", fullName: "Morgan Hale" }, opts),
      svc.admitGoogleSignIn({ ...claims(first.toUpperCase(), { sub: "g-owner" }), givenName: "Morgan", familyName: "Hale", fullName: "Morgan Hale" }, opts),
    ]);
    expect(a1.ok && a2.ok).toBe(true);
    if (!a1.ok) return;
    expect(await countWhere("employees", first)).toBe(1);
    let [cs] = await db.select({ owner: schema.companySettings.ownerEmployeeId, consumed: schema.companySettings.bootstrapConsumedEmails }).from(schema.companySettings);
    expect(cs.owner).toBe(a1.employeeId);
    expect(cs.consumed).toContain(first);
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, a1.employeeId));
    expect(row).toMatchObject({ firstName: "Morgan", lastName: "Hale", legalNameNeedsReview: true, role: "super_admin" });

    // Now the second address provisions, as a Super Admin (not the Owner), keeping "Ravi M" as the work name.
    const b = await svc.admitGoogleSignIn({ ...claims(second, { sub: "g-second" }), givenName: "Ravi", familyName: "J", fullName: "Ravi M" }, opts);
    expect(b).toMatchObject({ ok: true, kind: "bootstrap" });
    if (!b.ok) return;
    const [ravi] = await db.select().from(schema.employees).where(eq(schema.employees.id, b.employeeId));
    expect(ravi).toMatchObject({ role: "super_admin", workName: "Ravi M", displayName: "Ravi M", firstName: "Ravi", lastName: "J", legalNameNeedsReview: true, timezone: "UTC" }); // the company default zone: UTC until an admin chooses zones
    [cs] = await db.select({ owner: schema.companySettings.ownerEmployeeId, consumed: schema.companySettings.bootstrapConsumedEmails }).from(schema.companySettings);
    expect(cs.owner).toBe(a1.employeeId);
    expect(cs.consumed).toEqual(expect.arrayContaining([first, second]));

    // Replay: the Owner demotes Ravi, an Admin moves his work email, then the listed
    // address signs in again. It is used up: no new Super Admin.
    await db.update(schema.employees).set({ role: "employee", workEmail: "ravi.old.list@example.com" }).where(eq(schema.employees.id, b.employeeId));
    await db.update(schema.users).set({ email: "ravi.old.list@example.com" }).where(eq(schema.users.id, b.userId));
    const again = await svc.admitGoogleSignIn({ ...claims(second, { sub: "g-second-new" }), givenName: "Ravi", fullName: "Ravi M" }, opts);
    expect(again).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await countWhere("employees", second)).toBe(0);
    const supers = await db.select({ id: schema.employees.id }).from(schema.employees).where(and(eq(schema.employees.role, "super_admin"), eq(schema.employees.workEmail, second)));
    expect(supers).toHaveLength(0);
  });

  it("the Owner address never bootstraps a database that already has an Owner", async () => {
    const third = "third.list@example.com";
    const [before] = await db.select({ owner: schema.companySettings.ownerEmployeeId }).from(schema.companySettings);
    expect(before.owner).not.toBeNull();
    const r = await svc.admitGoogleSignIn(claims(third, { sub: "g-third" }), { workspaceDomain: DOMAIN, bootstrapSuperAdminEmails: [third] });
    expect(r).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await countWhere("employees", third)).toBe(0);
    const [after] = await db.select({ owner: schema.companySettings.ownerEmployeeId }).from(schema.companySettings);
    expect(after.owner).toBe(before.owner);
  });

  it("a malformed list provisions nobody", async () => {
    const { parseBootstrapEmails } = await import("@/platform/auth/gate");
    const email = "typo.list@example.com";
    const d = await svc.admitGoogleSignIn(claims(email, { sub: "g-typo" }), { workspaceDomain: DOMAIN, bootstrapSuperAdminEmails: parseBootstrapEmails(`${email},oops`) });
    expect(d).toEqual({ ok: false, reason: "not_provisioned" });
    expect(await countWhere("employees", email)).toBe(0);
  });
});
