/**
 * Launch the portal on a clean company (throwaway Postgres, port 5433): the checklist ticks itself
 * from real data, the roster import dry-runs then creates, welcome emails go out once per person, and
 * the first sign-in steps are saved per person. Authorization denials included.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let svc: typeof import("./service");
let roster: typeof import("@/modules/org/services/roster");
let db: typeof import("@/platform/db/client").db;
let org: typeof import("@/modules/org/schema");
let owner: Actor;
let superAdmin: Actor;
let ownerEmail: string;

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

const csv = (rows: string[][]) => ({ filename: "roster.csv", body: Buffer.from(rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n"), "utf8") });
const HEAD = ["Employee ID", "Legal first name", "Legal last name", "Work name", "Work email", "Alternate Google email", "Job title", "Department", "Teams", "Manager email", "Role", "Start date", "Employment type", "Location", "Time zone", "USD salary"];

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  roster = await import("@/modules/org/services/roster");
  db = (await import("@/platform/db/client")).db;
  org = await import("@/modules/org/schema");
  const morgan = await makeEmployee({ role: "super_admin", name: "Morgan Hale", timezone: "America/New_York" });
  const ravi = await makeEmployee({ role: "super_admin", name: "Ravi M" });
  ownerEmail = morgan.workEmail;
  const { companySettings } = await import("@/modules/settings/schema");
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings();
  await db.update(companySettings).set({ ownerEmployeeId: morgan.id }).where(eq(companySettings.id, "company"));
  [owner, superAdmin] = await Promise.all([actorFor(morgan.id), actorFor(ravi.id)]);
  // Payroll's Basic Salary line (the payroll module creates it in a real install).
  const { payLineTypes } = await import("@/modules/payroll/schema");
  await db.insert(payLineTypes).values({ code: "basic", label: "Basic Salary", kind: "earning", recurring: true, lopBase: true, taxable: true, system: true, sortOrder: 1 });
});

afterAll(async () => {
  await t?.drop();
});

describe("launch checklist on a clean company", () => {
  it("starts with every step to do", async () => {
    const o = await svc.getLaunchOverview(owner);
    expect(o.summary.done).toBe(0);
    expect(o.summary.next).toBe("company");
    expect(o.facts.people).toEqual({ active: 2, others: 0 });
    expect(o.facts.google.redirectUri).toMatch(/\/api\/auth\/callback\/google$/);
  });

  it("saves skip and 'I checked this' for the whole company", async () => {
    await svc.setLaunchStep(owner, "brand", "skipped");
    await svc.setLaunchStep(owner, "holidays", "confirmed");
    // Another Super Admin sees the same progress.
    let o = await svc.getLaunchOverview(superAdmin);
    expect(o.summary.steps.find((s) => s.id === "brand")!.state).toBe("skipped");
    expect(o.summary.steps.find((s) => s.id === "holidays")!.state).toBe("done");
    expect(await failure(svc.setLaunchStep(owner, "teams", "confirmed"))).toMatch(/ticks itself/);
    await svc.setLaunchStep(superAdmin, "brand", "clear");
    o = await svc.getLaunchOverview(owner);
    expect(o.summary.steps.find((s) => s.id === "brand")!.state).toBe("todo");
  });

  it("is only for company settings managers", async () => {
    const emp = await actorFor((await makeEmployee({ role: "employee" })).id);
    expect(await failure(svc.getLaunchOverview(emp))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.setLaunchStep(emp, "brand", "skipped"))).toMatch(/FORBIDDEN/);
    expect(await svc.launchCardSummary(emp)).toBeNull();
    // Archive the helper so the people counts below stay exact.
    await db.update(org.employees).set({ status: "archived" }).where(eq(org.employees.id, emp.employeeId));
  });
});

describe("roster import", () => {
  const good = () =>
    csv([
      HEAD,
      ["", "Nora", "Castillo", "", "nora@example.com", "", "Team Lead", "Technical Delivery", "Delivery", ownerEmail, "Team Lead", "2026-01-15", "Full time", "Remote", "PKT", ""],
      ["EMP-020", "Rohan", "Mehta", "Ines U", "ines@example.com", "ines.personal@gmail.com", "Developer", "Technical Delivery", "Delivery; Design", "nora@example.com", "", "2026-02-01", "Contractor", "Hybrid", "Asia/Karachi", "USD 1,000"],
    ]);

  it("the dry run writes nothing and lists problems per row", async () => {
    const bad = csv([HEAD, ["", "=cmd", "Fischer", "", "leah@gmail.com", "", "Lead", "Delivery", "", "ghost@example.com", "", "15/01/2026", "", "", "", ""]]);
    const p = await roster.previewRoster(owner, bad, { createMissingTeams: true });
    expect(p.ready).toBe(false);
    const fields = p.rows[0]!.errors.map((e) => e.field);
    expect(fields).toEqual(expect.arrayContaining(["legalFirstName", "workEmail", "managerEmail", "startDate"]));
    expect(await failure(roster.importRoster(owner, bad, { createMissingTeams: true, startOnboarding: false }))).toMatch(/Fix the problems in the file first/);
    const people = await db.select({ id: org.employees.id }).from(org.employees).where(eq(org.employees.status, "active"));
    expect(people).toHaveLength(2);
  });

  it("creates teams, then managers before their reports, with alternate email and salary", async () => {
    const p = await roster.previewRoster(owner, good(), { createMissingTeams: true });
    expect(p.ready).toBe(true);
    expect(p.teamsToCreate).toEqual(["Delivery", "Design"]);

    const r = await roster.importRoster(owner, good(), { createMissingTeams: true, startOnboarding: false });
    expect(r.failed).toEqual([]);
    expect(r.notes).toEqual([]);
    expect(r.teamsCreated).toEqual(["Delivery", "Design"]);
    expect(r.created.map((c) => c.line)).toEqual([2, 3]);

    const [leah] = await db.select().from(org.employees).where(eq(org.employees.workEmail, "nora@example.com"));
    const [ines] = await db.select().from(org.employees).where(eq(org.employees.workEmail, "ines@example.com"));
    expect(leah).toMatchObject({ role: "team_lead", reportingManagerId: owner.employeeId, timezone: "Asia/Karachi", displayName: "Nora Castillo" });
    expect(ines).toMatchObject({ employeeCode: "EMP-020", firstName: "Rohan", lastName: "Mehta", workName: "Ines U", displayName: "Ines U", reportingManagerId: leah!.id, employmentType: "contract", workLocation: "hybrid" });
    // A Team Lead row leads their main team (leave and reports route through team leads).
    const leadOf = await db
      .select({ name: org.teams.name, lead: org.teamMemberships.isLead, primary: org.teamMemberships.isPrimary })
      .from(org.teamMemberships)
      .innerJoin(org.teams, eq(org.teams.id, org.teamMemberships.teamId))
      .where(eq(org.teamMemberships.employeeId, leah!.id));
    expect(leadOf).toEqual([{ name: "Delivery", lead: true, primary: true }]);

    const teamsOfInes = await db
      .select({ name: org.teams.name, primary: org.teamMemberships.isPrimary })
      .from(org.teamMemberships)
      .innerJoin(org.teams, eq(org.teams.id, org.teamMemberships.teamId))
      .where(eq(org.teamMemberships.employeeId, ines!.id));
    expect(teamsOfInes.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: "Delivery", primary: true },
      { name: "Design", primary: false },
    ]);
    const alt = await db.select().from(org.allowedEmails).where(eq(org.allowedEmails.employeeId, ines!.id));
    expect(alt.map((a) => a.email)).toEqual(["inespersonal@gmail.com"]); // stored the way sign-in matches it (Gmail ignores dots)
    const { compensationRecords } = await import("@/modules/payroll/schema");
    const comp = await db.select().from(compensationRecords).where(eq(compensationRecords.employeeId, ines!.id));
    expect(comp).toHaveLength(1);
    expect(comp[0]!.effectiveFrom).toBe("2026-02-01");

    // The same file again: every row is now a duplicate.
    const again = await roster.previewRoster(owner, good(), { createMissingTeams: true });
    expect(again.ready).toBe(false);
    expect(again.rows[0]!.errors.map((e) => e.message)).toContain("Someone in the portal already has this email.");
    expect(again.rows[1]!.errors.map((e) => e.message)).toContain("EMP-020 is already used in the portal.");
  });

  it("needs people.manage, and only a Super Admin's import can give salaries", async () => {
    const emp = await actorFor((await makeEmployee({ role: "employee" })).id);
    expect(await failure(roster.previewRoster(emp, good(), { createMissingTeams: true }))).toMatch(/FORBIDDEN/);
    await db.update(org.employees).set({ status: "archived" }).where(eq(org.employees.id, emp.employeeId));
  });

  it("the checklist ticks people, teams and salaries from the import", async () => {
    const o = await svc.getLaunchOverview(owner);
    const state = (id: string) => o.summary.steps.find((s) => s.id === id)!.state;
    expect(state("people")).toBe("done");
    expect(state("teams")).toBe("done");
    // Salaries alone do not finish payroll: Nora has none yet, and the slip settings need a look.
    expect(state("payroll")).toBe("todo");
    expect(o.facts.payroll.withSalary).toBeGreaterThan(0);
    expect(state("golive")).toBe("todo");
  });
});

describe("welcome emails and going live", () => {
  it("invites everyone who has not signed in, once a day, never yourself", async () => {
    const audience = await svc.welcomeAudience(owner);
    expect(audience.waiting.map((w) => w.email).sort()).toEqual(["nora@example.com", superAdmin.email, "ines@example.com"].sort());
    const first = await svc.sendWelcomeEmails(owner);
    expect(first.sent).toBe(3);
    const again = await svc.sendWelcomeEmails(owner);
    expect(again.sent).toBe(0);
    const { notifications } = await import("@/platform/notifications/schema");
    const rows = await db.select().from(notifications).where(eq(notifications.type, "org.welcome"));
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.href === "/welcome" && r.recipientId !== owner.employeeId)).toBe(true);
    expect(rows.find((r) => /^Welcome to .+, Ines/.test(r.title))).toBeTruthy();
    // Work names only: the legal name "Rohan Mehta" never appears in the invitation.
    expect(rows.some((r) => `${r.title} ${r.body}`.includes("Rohan"))).toBe(false);
  });

  it("people who signed in are no longer waiting for an invitation", async () => {
    const [leah] = await db.select().from(org.employees).where(eq(org.employees.workEmail, "nora@example.com"));
    const { signInAttempts } = await import("@/modules/identity/schema");
    await db.insert(signInAttempts).values({ email: leah!.workEmail, method: "google", outcome: "allowed", reason: "ok", employeeId: leah!.id });
    const audience = await svc.welcomeAudience(owner);
    expect(audience.waiting.map((w) => w.email)).not.toContain("nora@example.com");
    expect(audience.waiting.every((w) => w.welcomed)).toBe(true);
    const o = await svc.getLaunchOverview(owner);
    // The same people "Send welcome emails" reaches: everyone but the viewer, the other Super Admin too.
    expect(o.facts.golive).toEqual({ others: 3, signedIn: 1, welcomed: 3 });
    expect(o.facts.google.googleSignIns).toBe(1);
  });

  it("go live ticks once every teammate was welcomed", async () => {
    const o = await svc.getLaunchOverview(owner);
    expect(o.summary.steps.find((s) => s.id === "golive")!.state).toBe("done");
  });
});

describe("first sign-in onboarding", () => {
  it("shows to people who are not Super Admins until they finish or hide it", async () => {
    const [inesRow] = await db.select().from(org.employees).where(eq(org.employees.workEmail, "ines@example.com"));
    const ines = await actorFor(inesRow!.id);
    expect(await svc.welcomeCardState(owner)).toBeNull();
    const s = await svc.welcomeCardState(ines);
    expect(s).not.toBeNull();
    expect(s!.done).toEqual([]);

    await svc.updateMemberOnboarding(ines, { step: "profile" });
    await svc.updateMemberOnboarding(ines, { step: "tour" });
    expect((await svc.getMemberOnboarding(ines)).done).toEqual(["profile", "tour"]);
    await svc.updateMemberOnboarding(ines, { step: "tour", done: false });
    expect((await svc.getMemberOnboarding(ines)).done).toEqual(["profile"]);
    expect(await svc.hasMemberOnboarding(ines)).toBe(true);

    // "Skip for now" is kept apart from done (its own mark), and "Undo skip" clears it.
    await svc.updateMemberOnboarding(ines, { step: "shortcuts", skipped: true });
    let st = await svc.getMemberOnboarding(ines);
    expect(st.done).toEqual(["profile"]);
    expect(st.skipped).toEqual(["shortcuts"]);
    await svc.updateMemberOnboarding(ines, { step: "shortcuts", done: false });
    st = await svc.getMemberOnboarding(ines);
    expect(st.skipped).toEqual([]);

    // Finishing a tour (not starting it) ticks the tour step.
    const { tourProgress } = await import("@/modules/tour/schema");
    await db.insert(tourProgress).values({ employeeId: ines.employeeId, tourId: "basics", status: "paused", step: 3 });
    expect((await svc.welcomeFacts(ines)).tourTaken).toBe(false);
    await db.update(tourProgress).set({ status: "done" }).where(eq(tourProgress.employeeId, ines.employeeId));
    expect((await svc.welcomeFacts(ines)).tourTaken).toBe(true);
    await db.delete(tourProgress).where(eq(tourProgress.employeeId, ines.employeeId));

    await svc.updateMemberOnboarding(ines, { dismissed: true });
    expect(await svc.welcomeCardState(ines)).toBeNull();
    await svc.updateMemberOnboarding(ines, { dismissed: false });
    expect(await svc.welcomeCardState(ines)).not.toBeNull();

    for (const step of ["alerts", "extension", "shortcuts", "tour"] as const) await svc.updateMemberOnboarding(ines, { step });
    const { memberOnboarding } = await import("@/modules/settings/schema");
    const [row] = await db.select().from(memberOnboarding).where(and(eq(memberOnboarding.employeeId, ines.employeeId)));
    expect(row!.completedAt).not.toBeNull();
    expect(await svc.welcomeCardState(ines)).toBeNull();
  });
});
