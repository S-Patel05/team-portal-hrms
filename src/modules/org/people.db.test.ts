/**
 * PEOPLE integration tests on a throwaway Postgres database (port 5433). Covers the
 * authorization denials and the tricky rules for ORG-01..09, RBAC-02/05/06 and PLAT-01..04.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

process.env.STORAGE_LOCAL_DIR = mkdtempSync(path.join(tmpdir(), "kw-people-"));
process.env.KW_PROCESS = "worker"; // the reveal job decrypts; web-side code only encrypts either way

let t: TestDb;
let svc: typeof import("./service");
let db: typeof import("@/platform/db/client").db;
let schema: typeof import("./schema");

let superAdmin: Actor;
let admin: Actor;
let manager: Actor;
let lead: Actor;
let employee: Actor;
let colleague: Actor;

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  db = (await import("@/platform/db/client")).db;
  schema = await import("./schema");
  const sa = await makeEmployee({ role: "super_admin", name: "Sam Super" });
  const ad = await makeEmployee({ role: "admin", name: "Ada Admin", managerId: sa.id });
  const mg = await makeEmployee({ role: "manager", name: "Mo Manager", managerId: sa.id });
  const tl = await makeEmployee({ role: "team_lead", name: "Lia Lead", managerId: mg.id });
  const em = await makeEmployee({ role: "employee", name: "Eli Employee", managerId: tl.id });
  const co = await makeEmployee({ role: "employee", name: "Cy Colleague", managerId: tl.id });
  await makeTeam("Platform", [
    { employeeId: tl.id, lead: true },
    { employeeId: em.id },
    { employeeId: co.id },
  ]);
  [superAdmin, admin, manager, lead, employee, colleague] = await Promise.all([sa, ad, mg, tl, em, co].map((e) => actorFor(e.id)));
  const checklists = await import("./services/checklists");
  const tpl = await checklists.saveTemplate(admin, null, { kind: "onboarding", name: "Default onboarding", isDefault: true });
  await checklists.addTemplateItem(admin, tpl.id, { title: "Sign the contract", owner: "employee", dueOffsetDays: 0, action: "none" });
  await checklists.addTemplateItem(admin, tpl.id, { title: "Laptop handover", owner: "it", dueOffsetDays: 0, action: "none" });
});

afterAll(async () => {
  await t?.drop();
});

const newHire = {
  firstName: "Nadia",
  lastName: "Hassan",
  workEmail: "nadia.hassan@example.com",
  designation: "Product Designer",
  department: "Product Design",
  employmentType: "full_time" as const,
  workLocation: "remote" as const,
  dateOfJoining: "2026-12-07",
  timezone: "Asia/Karachi",
};

describe("employee records (ORG-01)", () => {
  it("creates a provisioned employee with the next code and an onboarding checklist", async () => {
    const res = await svc.createEmployee(admin, newHire);
    expect(res.code).toMatch(/^EMP-\d{3}$/);
    const rec = await svc.getEmployeeRecord(admin, res.id);
    expect(rec.employee.userId).toBeTruthy();
    expect(rec.employee).not.toHaveProperty("bankAccountEnc");
    const lists = await svc.listChecklistsForEmployee(admin, res.id);
    expect(lists).toHaveLength(1);
    expect(lists[0].items.map((i) => i.title)).toEqual(["Sign the contract", "Laptop handover"]);
    expect(lists[0].items[0].ownerId).toBe(res.id);
  });

  it("refuses non-workspace emails, duplicates, and employees without people.manage", async () => {
    expect(await failure(svc.createEmployee(admin, { ...newHire, workEmail: "nadia@gmail.com" }))).toMatch(/DOMAIN/);
    expect(await failure(svc.createEmployee(admin, newHire))).toMatch(/CONFLICT/);
    expect(await failure(svc.createEmployee(employee, { ...newHire, workEmail: "x@example.com" }))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.listPeople(manager))).toMatch(/FORBIDDEN/);
  });

  it("guards role escalation at creation", async () => {
    expect(await failure(svc.createEmployee(admin, { ...newHire, workEmail: "a2@example.com", role: "admin" }))).toMatch(/FORBIDDEN/);
    const ok = await svc.createEmployee(superAdmin, { ...newHire, workEmail: "a3@example.com", role: "admin", startOnboarding: false });
    expect(ok.id).toBeTruthy();
  });

  it("rejects reporting loops and lets only a Super Admin edit a Super Admin", async () => {
    const leadRec = await svc.getEmployeeRecord(admin, lead.employeeId);
    const e = leadRec.employee;
    const base = {
      firstName: e.firstName,
      lastName: e.lastName,
      workEmail: e.workEmail,
      designation: e.designation,
      department: e.department,
      employmentType: e.employmentType,
      workLocation: e.workLocation,
      dateOfJoining: e.dateOfJoining,
      timezone: e.timezone,
    };
    expect(await failure(svc.updateEmployee(admin, lead.employeeId, { ...base, reportingManagerId: employee.employeeId }))).toMatch(/loop/);
    const sa = (await svc.getEmployeeRecord(superAdmin, superAdmin.employeeId)).employee;
    expect(
      await failure(
        svc.updateEmployee(admin, superAdmin.employeeId, {
          firstName: sa.firstName,
          lastName: sa.lastName,
          workEmail: sa.workEmail,
          designation: "CEO",
          department: sa.department,
          employmentType: sa.employmentType,
          workLocation: sa.workLocation,
          dateOfJoining: sa.dateOfJoining,
          timezone: sa.timezone,
        }),
      ),
    ).toMatch(/FORBIDDEN/);
  });
});

describe("self-service profile (ORG-06)", () => {
  it("lets employees edit only self-editable fields and audits the change", async () => {
    const r = await svc.updateOwnProfile(employee, { phone: "+92 300 1112223", pronouns: "they/them" });
    expect(r.changed.sort()).toEqual(["phone", "pronouns"]);
    expect(await failure(svc.updateOwnProfile(employee, { dateOfBirth: "1990-01-01" }))).toMatch(/People team/);
    const { auditLog } = await import("@/platform/audit/schema");
    const rows = await db.select().from(auditLog).where(and(eq(auditLog.action, "profile.update"), eq(auditLog.entityId, employee.employeeId)));
    expect(rows[0].meta).toEqual({ fields: expect.arrayContaining(["phone", "pronouns"]) });
  });

  it("routes other changes through an approval that applies them on approve", async () => {
    const { requestId } = await svc.requestProfileChange(employee, { changes: { lastName: "Employee-Khan" }, reason: "Legal name change" });
    expect(await failure(svc.requestProfileChange(employee, { changes: { city: "Lahore" }, reason: "Moved to Lahore" }))).toMatch(/already/);
    const ui = await import("@/modules/approvals-ui/service");
    const inbox = await ui.getInbox(admin);
    expect(inbox.some((r) => r.id === requestId && r.typeLabel === "Profile change")).toBe(true);
    expect(await failure(ui.decide(colleague, { requestId, decision: "approved" }))).toMatch(/FORBIDDEN/);
    await ui.decide(admin, { requestId, decision: "approved", comment: "Matches CNIC" });
    const [row] = await db.select({ lastName: schema.employees.lastName }).from(schema.employees).where(eq(schema.employees.id, employee.employeeId));
    expect(row.lastName).toBe("Employee-Khan");
  });
});

describe("teams (ORG-02/03)", () => {
  it("keeps exactly one primary team and promotes another when it is removed", async () => {
    const types = await svc.listTeamTypes(manager);
    const type = types[0] ?? (await svc.createTeamType(manager, { name: "Client Pod" }));
    const pod = await svc.createTeam(manager, { name: "Orion Pod", teamTypeId: type.id });
    const m = await svc.addTeamMember(manager, { teamId: pod.id, employeeId: colleague.employeeId, isPrimary: true, isLead: false });
    const tags = (await svc.getEmployeeRecord(admin, colleague.employeeId)).teams;
    expect(tags.filter((x) => x.isPrimary).map((x) => x.name)).toEqual(["Orion Pod"]);
    await svc.removeTeamMember(manager, m.id);
    const after = (await svc.getEmployeeRecord(admin, colleague.employeeId)).teams;
    expect(after.filter((x) => x.isPrimary)).toHaveLength(1);
    expect(after[0].name).toMatch(/Platform/);
    expect(await failure(svc.createTeam(employee, { name: "Rogue", teamTypeId: type.id }))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.addTeamMember(manager, { teamId: pod.id, employeeId: "00000000-0000-7000-8000-00000000abcd" }))).toMatch(/active/);
  });
});

describe("documents (ORG-07)", () => {
  it("lets the employee and the People team open documents through short-lived links only", async () => {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    const { id } = await svc.uploadDocument(admin, employee.employeeId, { kind: "contract", title: "Employment contract" }, { filename: "contract.pdf", body: pdf });
    expect(await failure(svc.uploadDocument(employee, employee.employeeId, { kind: "nda", title: "NDA" }, { filename: "n.pdf", body: pdf }))).toMatch(/FORBIDDEN/);
    expect(await svc.listDocuments(employee, employee.employeeId)).toHaveLength(1);
    expect(await failure(svc.listDocuments(colleague, employee.employeeId))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.documentDownloadUrl(lead, id))).toMatch(/FORBIDDEN/);
    const url = await svc.documentDownloadUrl(employee, id);
    expect(url).toMatch(/^\/api\/files\/[0-9a-f-]+\?exp=\d+&d=attachment&sig=/);
    const exp = Number(new URL(url, "http://x").searchParams.get("exp"));
    expect(exp - Date.now() / 1000).toBeLessThanOrEqual(61);
  });
});

describe("payout details (ORG-09)", () => {
  // FINX-01: disbursing salaries is Super Admin only. The disburser is a Super Admin without people.manage,
  // so they can see the masked payout and request a reveal but not edit it; a Manager now sees nothing.
  let disburser: Actor;
  beforeAll(async () => {
    const d = await makeEmployee({ role: "super_admin", name: "Dee Disburser" });
    const { permissionOverrides } = await import("@/platform/authz/schema");
    await db.insert(permissionOverrides).values({ employeeId: d.id, permission: "people.manage", effect: "revoke", scope: "org", reason: "Payroll only" });
    disburser = await actorFor(d.id);
  });

  it("encrypts, masks, notifies, and limits who can see or edit", async () => {
    await svc.updatePayout(employee, employee.employeeId, { paymentMode: "bank_transfer", bankName: "Riverstone Bank", bankAccountTitle: "Eli Employee", accountNumber: "PK36SCBL0000001123456702" });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, employee.employeeId));
    expect(row.bankAccountLast4).toBe("6702");
    expect(JSON.stringify(row.bankAccountEnc)).not.toContain("SCBL");
    expect(await failure(svc.getPayoutSummary(manager, employee.employeeId))).toMatch(/FORBIDDEN/);
    const summary = await svc.getPayoutSummary(disburser, employee.employeeId); // payroll.disburse
    expect(summary.last4).toBe("6702");
    expect(summary.canEdit).toBe(false);
    expect(await failure(svc.updatePayout(disburser, employee.employeeId, { paymentMode: "wise" }))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.getPayoutSummary(colleague, employee.employeeId))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.getPayoutSummary(lead, employee.employeeId))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.updatePayout(employee, employee.employeeId, { paymentMode: "bank_transfer", bankName: "X", accountNumber: "PK36SCBL0000001123456703" }))).toMatch(/VALIDATION|checksum/);
    const { notifications } = await import("@/platform/notifications/schema");
    const toAdmin = await db.select().from(notifications).where(and(eq(notifications.recipientId, admin.employeeId), eq(notifications.type, "org.payout.changed")));
    expect(toAdmin).toHaveLength(1);
    expect(toAdmin[0].title).not.toMatch(/\d{4}/);
  });

  it("reveals the full number only to the requesting browser, once, with audit", async () => {
    const { createRevealKeyPair, openSealed } = await import("./reveal-crypto");
    const { processPayoutReveal } = await import("./jobs");
    const browser = await createRevealKeyPair();
    expect(await failure(svc.requestPayoutReveal(colleague, employee.employeeId, { reason: "curious", publicKey: browser.publicKey }))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.requestPayoutReveal(admin, employee.employeeId, { reason: "", publicKey: browser.publicKey }))).toMatch(/why/);
    const { requestId } = await svc.requestPayoutReveal(disburser, employee.employeeId, { reason: "November disbursement", publicKey: browser.publicKey });
    expect((await svc.collectPayoutReveal(disburser, requestId)).status).toBe("pending");
    expect(await failure(svc.collectPayoutReveal(admin, requestId))).toMatch(/NOT_FOUND/);
    expect(await processPayoutReveal(requestId)).toBe("ready");
    const first = await svc.collectPayoutReveal(disburser, requestId);
    expect(first.status).toBe("ready");
    const plain = await openSealed((first as { sealed: { epk: string; iv: string; ct: string } }).sealed, browser.privateKey, requestId);
    expect(plain).toBe("PK36SCBL0000001123456702");
    expect((await svc.collectPayoutReveal(disburser, requestId)).status).toBe("consumed");
    const { auditLog } = await import("@/platform/audit/schema");
    const entries = await db.select().from(auditLog).where(eq(auditLog.entityId, employee.employeeId));
    const actions = entries.map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["employee.payout.reveal", "employee.payout.decrypt"]));
    expect(entries.find((e) => e.action === "employee.payout.reveal" && e.outcome === "denied")).toBeTruthy();
  });
});

describe("offboarding (ORG-08)", () => {
  it("adds asset returns and deactivation; only the People team runs system steps", async () => {
    const leaver = await makeEmployee({ role: "employee", name: "Lee Leaver", managerId: lead.employeeId });
    await svc.issueAsset(admin, leaver.id, { name: "MacBook Air", assetTag: "EX-T-1", issuedOn: "2026-01-01" });
    const { checklistId } = await svc.startChecklist(admin, { employeeId: leaver.id, kind: "offboarding", anchorDate: "2026-12-31" });
    const [list] = (await svc.listChecklistsForEmployee(admin, leaver.id)).filter((c) => c.id === checklistId);
    const actions = list.items.map((i) => i.action);
    expect(actions).toEqual(expect.arrayContaining(["asset_return", "deactivate_account"]));
    const deactivate = list.items.find((i) => i.action === "deactivate_account")!;
    const asset = list.items.find((i) => i.action === "asset_return")!;
    expect(await failure(svc.completeChecklistItem(colleague, asset.id))).toMatch(/FORBIDDEN/);
    await svc.completeChecklistItem(admin, asset.id, { condition: "Good" });
    const [a] = await svc.listAssets(admin, leaver.id);
    expect(a.returnedOn).toBeTruthy();
    expect(await failure(svc.startChecklist(admin, { employeeId: leaver.id, kind: "offboarding", anchorDate: "2026-12-31" }))).toMatch(/CONFLICT/);
    const res = await svc.completeChecklistItem(admin, deactivate.id);
    expect(res.checklistCompleted).toBe(true);
    const [emp] = await db.select({ status: schema.employees.status }).from(schema.employees).where(eq(schema.employees.id, leaver.id));
    expect(emp.status).toBe("inactive");
    expect(await failure(svc.reopenChecklistItem(admin, deactivate.id))).toMatch(/can’t be undone/);
  });
});

describe("access (RBAC-02/03/06)", () => {
  it("grants pricing.view to an Admin only explicitly, with audit and a notice", async () => {
    expect(admin.permissions.has("pricing.view")).toBe(false);
    await svc.grantEmployeePermission(superAdmin, { employeeId: admin.employeeId, permission: "pricing.view", reason: "Covering proposals in December" });
    const refreshed = await actorFor(admin.employeeId);
    expect(refreshed.permissions.has("pricing.view")).toBe(true);
    const overview = await svc.listAccessOverview(superAdmin);
    expect(overview.find((p) => p.id === admin.employeeId)?.overrides.map((o) => o.permission)).toContain("pricing.view");
    expect(await failure(svc.listAccessOverview(employee))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.grantEmployeePermission(admin, { employeeId: colleague.employeeId, permission: "pricing.share_external", reason: "nope nope" }))).toMatch(/FORBIDDEN/);
  });

  it("starts view-as only for impersonate holders and requires a reason", async () => {
    expect(await failure(svc.beginViewAs(admin, employee.employeeId, "checking a bug report"))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.beginViewAs(superAdmin, employee.employeeId, "x"))).toMatch(/why/);
  });
});

describe("audit log viewer (RBAC-05)", () => {
  it("is readable by audit.read holders only and filters by entity and action", async () => {
    const audits = await import("@/modules/audit-ui/service");
    expect(await failure(audits.queryAuditLog(manager, {}))).toMatch(/FORBIDDEN/);
    const page = await audits.queryAuditLog(admin, { entityType: "employee", entityId: employee.employeeId, action: "employee.payout.*" });
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.every((r) => r.action.startsWith("employee.payout."))).toBe(true);
    const csv = await audits.exportAuditCsv(admin, { action: "profile.*" });
    expect(csv.csv.split("\r\n")[0]).toMatch(/occurred_at/);
    expect(csv.rows).toBeGreaterThan(0);
  });
});

describe("notifications inbox (PLAT-01/02)", () => {
  it("only touches the actor's own notifications and respects muted categories", async () => {
    const { notify } = await import("@/platform/notifications");
    await notify({ to: [employee.employeeId, colleague.employeeId], type: "org.team.added", title: "You joined Orion Pod" });
    const ui = await import("@/modules/notifications-ui/service");
    const mine = await ui.listNotifications(employee, { filter: "unread" });
    const theirs = await ui.listNotifications(colleague, { filter: "unread" });
    const target = theirs.items.find((n) => n.title === "You joined Orion Pod")!;
    await ui.setArchived(employee, [target.id], true); // someone else's id: no effect
    expect((await ui.listNotifications(colleague, { filter: "unread" })).items.some((n) => n.id === target.id)).toBe(true);
    const myItem = mine.items.find((n) => n.title === "You joined Orion Pod")!;
    await ui.setArchived(employee, [myItem.id], true);
    expect((await ui.listNotifications(employee, { filter: "archived" })).items.map((n) => n.id)).toContain(myItem.id);
    await ui.setCategoryPreference(colleague, { category: "assignments", channel: "inApp", enabled: false });
    await notify({ to: [colleague.employeeId], type: "org.team.added", title: "Muted one" });
    expect((await ui.listNotifications(colleague, {})).items.some((n) => n.title === "Muted one")).toBe(false);
    expect(await failure(ui.setCategoryPreference(colleague, { category: "system", channel: "email", enabled: false }))).toMatch(/can’t be muted/);
  });
});

describe("delegation (PLAT-04)", () => {
  it("lets a delegate decide and records both identities", async () => {
    const ui = await import("@/modules/approvals-ui/service");
    const { todayIn, addDaysToDate } = await import("@/platform/time");
    const today = todayIn("Asia/Karachi");
    expect(await failure(ui.delegate(admin, { delegateId: lead.employeeId, startsOn: "2020-01-01", endsOn: "2020-01-05" }))).toMatch(/already be over/);
    // Profile changes can carry legal names: only delegable to the People team (§9).
    expect(await failure(ui.delegate(admin, { delegateId: lead.employeeId, startsOn: today, endsOn: addDaysToDate(today, 3), types: ["org.profile_change"] }))).toMatch(/People team/);
    await ui.delegate(admin, { delegateId: lead.employeeId, startsOn: addDaysToDate(today, -1), endsOn: addDaysToDate(today, 3) });
    await ui.delegate(superAdmin, { delegateId: lead.employeeId, startsOn: addDaysToDate(today, -1), endsOn: addDaysToDate(today, 3) });
    const { requestId } = await svc.requestProfileChange(colleague, { changes: { city: "Karachi", lastName: "Colleague-Khan" }, reason: "Relocated and married last month" });

    // A delegate without people.manage neither sees it in the inbox nor decides it, and the
    // legal name fields are redacted if they open it.
    expect((await ui.getInbox(lead)).some((r) => r.id === requestId)).toBe(false);
    const hidden = await ui.getRequestDetail(lead, requestId);
    expect(hidden.canDecide).toBe(false);
    const data = hidden.request.data as { changes: Record<string, unknown>; previous: Record<string, unknown> };
    expect(data.changes.lastName).toBe(ui.REDACTED_VALUE);
    expect(data.previous.lastName).toBe(ui.REDACTED_VALUE);
    expect(data.changes.city).toBe("Karachi");
    expect(JSON.stringify(hidden)).not.toContain("Colleague-Khan");
    expect(await failure(ui.decide(lead, { requestId, decision: "approved" }))).toMatch(/People team/);

    // With People-team rights the delegate decides; both identities are recorded.
    const { permissionOverrides } = await import("@/platform/authz/schema");
    await db.insert(permissionOverrides).values({ employeeId: lead.employeeId, permission: "people.manage", effect: "grant", scope: "org", reason: "Covering HR this week" });
    const leadPeople = await actorFor(lead.employeeId);
    const inbox = await ui.getInbox(leadPeople);
    const row = inbox.find((r) => r.id === requestId)!;
    expect(row.viaDelegationForName).toBeTruthy();
    await ui.decide(leadPeople, { requestId, decision: "approved" });
    await db.delete(permissionOverrides).where(eq(permissionOverrides.employeeId, lead.employeeId));
    const detail = await ui.getRequestDetail(lead, requestId);
    expect(detail.steps[0].decidedByName).toBe("Lia Lead");
    expect(detail.steps[0].decidedOnBehalfOfName).toBeTruthy();
    const { auditLog } = await import("@/platform/audit/schema");
    const [entry] = await db.select().from(auditLog).where(and(eq(auditLog.action, "approval.approve"), eq(auditLog.entityId, requestId)));
    expect(entry.actorEmployeeId).toBe(lead.employeeId);
    expect(entry.onBehalfOfEmployeeId).toBeTruthy();
  });
});

describe("people table and working hours (review fixes)", () => {
  it("shows who each person reports to", async () => {
    const rows = await svc.listPeople(admin, { status: "active" });
    const eli = rows.find((r) => r.id === employee.employeeId)!;
    expect(eli.managerName).toBe("Lia Lead");
    expect(rows.find((r) => r.id === lead.employeeId)?.managerName).toBe("Mo Manager");
    // The legal name column still resolves to the person, not the manager (join is qualified).
    expect(eli.legalName).toMatch(/^Eli /);
  });

  it("takes directory and profile working hours from the attendance shift, in its anchor zone", async () => {
    const att = await import("@/modules/attendance/service");
    const us = await att.createShiftTemplate(superAdmin, { name: "US Eastern hours", timezone: "America/New_York", startLocal: "09:00", endLocal: "17:00", workDays: [1, 2, 3, 4, 5], breakMinutes: 30, graceLateMinutes: 10, graceEarlyMinutes: 10 });
    await att.assignShift(superAdmin, { employeeIds: [colleague.employeeId], shiftTemplateId: us.id, effectiveFrom: "2026-01-01" });
    const { entries } = await svc.listDirectory(employee);
    const cy = entries.find((e) => e.id === colleague.employeeId)!;
    expect(cy).toMatchObject({ workStart: "09:00", workEnd: "17:00", workTimezone: "America/New_York", shiftName: "US Eastern hours" });
    const profile = await svc.getDirectoryProfile(employee, colleague.employeeId);
    expect(profile.hours).toMatchObject({ timezone: "America/New_York", start: "09:00", end: "17:00" });
    const record = await svc.getEmployeeRecord(colleague, colleague.employeeId);
    expect(record.hours?.name).toBe("US Eastern hours");
    // The working-hours hint is evaluated in New York time: 10:00 EST is working hours,
    // even though it is 20:00 in Pakistan.
    const { workingNow } = await import("./components/time-and-presence");
    const at = new Date("2026-11-24T15:00:00Z");
    expect(workingNow(at, "Asia/Karachi", { start: cy.workStart, end: cy.workEnd, days: cy.workDays, timezone: cy.workTimezone })).toBe(true);
    expect(workingNow(at, "Asia/Karachi", { start: cy.workStart, end: cy.workEnd, days: cy.workDays })).toBe(false);
  });
});
