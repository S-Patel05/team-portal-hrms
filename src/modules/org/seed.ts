import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { auditLog } from "@/platform/audit/schema";
import { notifications } from "@/platform/notifications/schema";
import { approvalDelegations, approvalRequests, approvalSteps } from "@/platform/approvals/schema";
import { storeFile } from "@/platform/storage";
import { addDaysToDate } from "@/platform/time";
import { provisionUserForEmployee } from "@/modules/identity/service";
import {
  checklistTemplateItems,
  checklistTemplates,
  employeeAssets,
  employeeChecklistItems,
  employeeChecklists,
  employeeDocuments,
  employeeWorkSchedules,
  employees,
  teamMemberships,
} from "./schema";
import { CHECKLIST_OWNER_LABELS, type ChecklistAction, type ChecklistOwner } from "./fields";
import { simplePdf } from "./seed-pdf";

export type TplItem = [title: string, owner: ChecklistOwner, offset: number, action: ChecklistAction, description?: string];

export const ONBOARDING: TplItem[] = [
  ["Send the welcome email and first-week plan", "people_team", -3, "none", "Include start time in their zone, team lead, and the first client they will shadow."],
  ["Create the Google Workspace account", "it", -2, "none"],
  ["Sign the employment contract and NDA", "employee", 0, "none", "Uploaded to their profile under Documents."],
  ["Hand over laptop and accessories", "it", 0, "none", "Record the asset tag on their profile."],
  ["Add to the primary team, Slack and client channels", "manager", 0, "none"],
  ["Add payout details in the portal", "employee", 3, "none", "Profile → Payout. Bank name, account title and IBAN."],
  ["Upload a government ID or passport copy", "employee", 3, "none"],
  ["First 1:1 with the reporting manager", "manager", 2, "none"],
  ["30-day check-in", "manager", 30, "none"],
];

export const OFFBOARDING: TplItem[] = [
  ["Confirm the last working day and notice period", "people_team", -14, "none"],
  ["Write the handover document", "employee", -5, "none", "Open work, credentials they configured, client contacts."],
  ["Transfer projects, action items and share links", "manager", -2, "none", "Reassign anything they own in the engine and revoke their share links."],
  ["Exit conversation", "people_team", -1, "none"],
  ["Flag final settlement for payroll", "people_team", 0, "none", "Unpaid leave, advances and any remaining balance."],
  ["Revoke alternate sign-in emails", "people_team", 0, "revoke_alternate_emails"],
  ["Deactivate portal access", "people_team", 0, "deactivate_account", "Signs them out everywhere and blocks future sign-in."],
];

/** The default onboarding and offboarding checklists (configuration; also `pnpm db:setup:production`). */
export const CHECKLIST_TEMPLATES: { kind: "onboarding" | "offboarding"; name: string; description: string; items: TplItem[] }[] = [
  { kind: "onboarding", name: "Standard onboarding", description: "Everything a new hire needs in their first month.", items: ONBOARDING },
  { kind: "offboarding", name: "Standard offboarding", description: "Hand over work, recover equipment and end access cleanly.", items: OFFBOARDING },
];

/** [code, start, end, days, note] — local working hours for the India and US teams. */
const SCHEDULES: [string, string, string, number[], string | null][] = [
  ["EMP-001", "09:00", "17:00", [1, 2, 3, 4, 5], "US Eastern office hours"],
  ["EMP-002", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-003", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-004", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-005", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-006", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-007", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-008", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-009", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-010", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-011", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-012", "09:00", "17:30", [1, 2, 3, 4, 5], "US Eastern office hours"],
  ["EMP-013", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
  ["EMP-014", "09:00", "18:00", [1, 2, 3, 4, 5], "India office hours (IST)"],
];

/** [code, name, tag, serial, issuedOn] */
const ASSETS: [string, string, string, string, string][] = [
  ["EMP-004", "MacBook Pro 14 (M4 Pro)", "EX-LT-004", "SN-DEMO-0001", "2025-11-03"],
  ["EMP-002", "MacBook Pro 16 (M4 Max)", "EX-LT-011", "SN-DEMO-0002", "2026-01-01"],
  ["EMP-002", "Dell UltraSharp U2723QE monitor", "EX-MN-007", "SN-DEMO-0003", "2026-01-01"],
  ["EMP-007", "MacBook Air 15 (M3)", "EX-LT-007", "SN-DEMO-0004", "2025-02-17"],
  ["EMP-008", "ThinkPad X1 Carbon Gen 12", "EX-LT-008", "SN-DEMO-0005", "2025-04-07"],
  ["EMP-009", "MacBook Pro 14 (M3 Pro)", "EX-LT-009", "SN-DEMO-0006", "2025-06-02"],
  ["EMP-010", "ThinkPad T14s Gen 5", "EX-LT-010", "SN-DEMO-0007", "2025-08-11"],
  ["EMP-011", "MacBook Air 13 (M3)", "EX-LT-012", "SN-DEMO-0008", "2025-09-01"],
  ["EMP-012", "Dell Latitude 7450", "EX-LT-015", "SN-DEMO-0009", "2026-03-02"],
  ["EMP-012", "YubiKey 5C NFC", "EX-SK-003", "SN-DEMO-0010", "2026-03-02"],
  ["EMP-013", "MacBook Pro 14 (M4)", "EX-LT-016", "SN-DEMO-0011", "2026-05-18"],
];

async function seedTemplate(ctx: Parameters<SeedModule["run"]>[0], kind: "onboarding" | "offboarding", name: string, description: string, items: TplItem[]) {
  const { db } = ctx;
  const [existing] = await db.select().from(checklistTemplates).where(and(eq(checklistTemplates.name, name), eq(checklistTemplates.kind, kind)));
  if (existing) return existing.id;
  const [tpl] = await db.insert(checklistTemplates).values({ kind, name, description, isDefault: true }).returning();
  await db.insert(checklistTemplateItems).values(
    items.map(([title, owner, offset, action, desc], i) => ({ templateId: tpl.id, title, owner, dueOffsetDays: offset, action, description: desc ?? null, sortOrder: (i + 1) * 10 })),
  );
  return tpl.id;
}

async function seedChecklist(
  ctx: Parameters<SeedModule["run"]>[0],
  opts: { employeeCode: string; kind: "onboarding" | "offboarding"; templateId: string; items: TplItem[]; anchor: string; doneThrough: number; startedBy: string; extra?: { title: string; owner: ChecklistOwner; action: ChecklistAction; assetTag?: string }[] },
) {
  const { db } = ctx;
  // Never date anything after the seed itself (the audit log is append-only and newest-first).
  const notAfterNow = (d: Date) => (d.getTime() > ctx.now.getTime() ? new Date(ctx.now.getTime() - 60_000) : d);
  const employeeId = ctx.employeeIdByCode.get(opts.employeeCode);
  if (!employeeId) return;
  const [exists] = await db.select({ id: employeeChecklists.id }).from(employeeChecklists).where(and(eq(employeeChecklists.employeeId, employeeId), eq(employeeChecklists.kind, opts.kind)));
  if (exists) return;
  const [emp] = await db.select().from(employees).where(eq(employees.id, employeeId));
  const ananya = ctx.employeeIdByCode.get("EMP-005")!;
  const rohan = ctx.employeeIdByCode.get("EMP-003")!;
  const owner = (o: ChecklistOwner) => (o === "employee" ? employeeId : o === "manager" ? (emp.reportingManagerId ?? ananya) : o === "it" ? rohan : ananya);
  const [c] = await db
    .insert(employeeChecklists)
    .values({
      employeeId,
      kind: opts.kind,
      templateId: opts.templateId,
      title: `${opts.kind === "onboarding" ? "Onboarding" : "Offboarding"}: ${emp.displayName}`,
      anchorDate: opts.anchor,
      startedBy: opts.startedBy,
      startedAt: notAfterNow(new Date(`${addDaysToDate(opts.anchor, opts.kind === "onboarding" ? -10 : -20)}T09:00:00Z`)),
    })
    .returning();
  const rows: (typeof employeeChecklistItems.$inferInsert)[] = opts.items.map(([title, o, offset, action, desc], i) => {
    const due = addDaysToDate(opts.anchor, offset);
    const done = i < opts.doneThrough;
    return {
      checklistId: c.id,
      title,
      description: desc ?? null,
      ownerId: owner(o),
      ownerLabel: CHECKLIST_OWNER_LABELS[o],
      dueDate: due,
      action,
      sortOrder: (i + 1) * 10,
      completedAt: done ? notAfterNow(new Date(`${due}T12:00:00Z`)) : null,
      completedBy: done ? owner(o) : null,
    };
  });
  for (const [j, x] of (opts.extra ?? []).entries()) {
    const [asset] = x.assetTag ? await db.select({ id: employeeAssets.id }).from(employeeAssets).where(eq(employeeAssets.assetTag, x.assetTag)) : [];
    rows.splice(rows.length - 1, 0, {
      checklistId: c.id,
      title: x.title,
      ownerId: owner(x.owner),
      ownerLabel: CHECKLIST_OWNER_LABELS[x.owner],
      dueDate: opts.anchor,
      action: x.action,
      assetId: asset?.id ?? null,
      sortOrder: 900 + j,
    });
  }
  await db.insert(employeeChecklistItems).values(rows);
  await db.insert(auditLog).values({
    actorType: "user",
    actorEmployeeId: opts.startedBy,
    actorName: "Ananya Desai",
    action: `checklist.${opts.kind}.start`,
    entityType: "employee",
    entityId: employeeId,
    meta: { checklistId: c.id, items: rows.length, source: "seed" },
    occurredAt: c.startedAt,
  });
}

export const seed: SeedModule = {
  name: "org (PEOPLE)",
  async run(ctx) {
    const { db } = ctx;
    const code = (c: string) => ctx.employeeIdByCode.get(c)!;

    // A new joiner starting next week (drives the open onboarding checklist).
    if (!ctx.employeeIdByCode.has("EMP-014")) {
      const [row] = await db
        .insert(employees)
        .values({
          employeeCode: "EMP-014",
          firstName: "Riya",
          lastName: "Patel",
          displayName: "Riya Patel",
          workEmail: "riya.patel@example.com",
          designation: "QA Automation Engineer",
          department: "Technical Delivery",
          employmentType: "full_time",
          workLocation: "remote",
          city: "Gandhinagar",
          country: "India",
          dateOfJoining: "2026-12-01",
          timezone: "Asia/Kolkata",
          role: "employee",
          reportingManagerId: code("EMP-004"),
          paymentMode: "other",
          payCurrency: "INR",
          quietHoursStart: "21:00",
          quietHoursEnd: "08:00",
        })
        .onConflictDoNothing()
        .returning();
      if (row) {
        await provisionUserForEmployee(db, { id: row.id, workEmail: row.workEmail, displayName: row.displayName, userId: null });
        ctx.employeeIdByCode.set("EMP-014", row.id);
        ctx.employeeIdByEmail.set(row.workEmail, row.id);
        const team = ctx.teamIdBySlug.get("platform-engineering");
        if (team) await db.insert(teamMemberships).values({ teamId: team, employeeId: row.id, isPrimary: true });
        // Same welcome the base seed gives everyone it creates (sent here, once, so a second
        // `pnpm db:seed` does not add one).
        await db.insert(notifications).values({
          recipientId: row.id,
          type: "system.notice",
          category: "system",
          title: "Welcome to the portal",
          body: "Your workday, leave, salary records and the requirements engine now live in one place. Press ⌘K to jump anywhere.",
          href: "/dashboard",
          actorId: ctx.employeeIdByCode.get("EMP-005") ?? null,
          dedupeKey: "welcome",
        });
      } else {
        const [e] = await db.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, "EMP-014"));
        if (e) ctx.employeeIdByCode.set("EMP-014", e.id);
      }
    }

    // Profile fields the base seed leaves empty (realistic contact data).
    const details: [string, Partial<typeof employees.$inferInsert>][] = [
      ["EMP-002", { pronouns: "he/him", bio: "Full-stack engineer on client builds. Coordinates the India engineering team." }],
      ["EMP-004", { pronouns: "she/her", bio: "Runs delivery for Platform Engineering and the Atlas pod." }],
      ["EMP-005", { pronouns: "she/her", bio: "People, onboarding and operations for the India team." }],
      ["EMP-003", { bio: "Runs India operations: hiring logistics, vendors and office coordination." }],
      ["EMP-009", { pronouns: "she/her" }],
      ["EMP-012", { phone: "+1 201 555 0143", pronouns: "he/him", bio: "Client success for US accounts." }],
    ];
    for (const [c, patch] of details) {
      const eid = ctx.employeeIdByCode.get(c);
      if (!eid) continue;
      // Only untouched records (no bio yet), and only when something would change, so a re-seed writes nothing.
      const differs = Object.entries(patch).map(([k, v]) => sql`${employees[k as keyof typeof patch & keyof typeof employees.$inferSelect] as never} IS DISTINCT FROM ${v}`);
      await db.update(employees).set(patch).where(and(eq(employees.id, eid), isNull(employees.bio), or(...differs)));
    }

    // Work schedules
    for (const [c, start, end, days, note] of SCHEDULES) {
      const eid = ctx.employeeIdByCode.get(c);
      if (!eid) continue;
      await db.insert(employeeWorkSchedules).values({ employeeId: eid, startTime: start, endTime: end, workDays: days, note }).onConflictDoNothing();
    }
    await db
      .insert(employeeWorkSchedules)
      .values({ employeeId: code("EMP-012"), startTime: "09:00", endTime: "17:30", workDays: [1, 2, 3, 4, 5], lastWorkingDate: "2026-12-31" })
      .onConflictDoUpdate({
        target: employeeWorkSchedules.employeeId,
        set: { lastWorkingDate: "2026-12-31" },
        setWhere: sql`${employeeWorkSchedules.lastWorkingDate} IS DISTINCT FROM '2026-12-31'`,
      });

    // Assets
    const ananya = code("EMP-005");
    for (const [c, name, tag, serial, issued] of ASSETS) {
      const eid = ctx.employeeIdByCode.get(c);
      if (!eid) continue;
      const [hit] = await db.select({ id: employeeAssets.id }).from(employeeAssets).where(eq(employeeAssets.assetTag, tag));
      if (!hit) await db.insert(employeeAssets).values({ employeeId: eid, name, assetTag: tag, serialNumber: serial, issuedOn: issued, issuedBy: ananya });
    }

    // Checklist templates
    const [on, off] = CHECKLIST_TEMPLATES;
    const onboardingTpl = await seedTemplate(ctx, on.kind, on.name, on.description, on.items);
    const offboardingTpl = await seedTemplate(ctx, off.kind, off.name, off.description, off.items);

    await seedChecklist(ctx, { employeeCode: "EMP-014", kind: "onboarding", templateId: onboardingTpl, items: ONBOARDING, anchor: "2026-12-01", doneThrough: 2, startedBy: ananya });
    await seedChecklist(ctx, { employeeCode: "EMP-013", kind: "onboarding", templateId: onboardingTpl, items: ONBOARDING, anchor: "2026-05-18", doneThrough: ONBOARDING.length, startedBy: ananya });
    await db
      .update(employeeChecklists)
      .set({ status: "completed", completedAt: new Date("2026-06-18T12:00:00Z") })
      .where(and(eq(employeeChecklists.employeeId, code("EMP-013")), eq(employeeChecklists.kind, "onboarding"), eq(employeeChecklists.status, "open")));
    await seedChecklist(ctx, {
      employeeCode: "EMP-012",
      kind: "offboarding",
      templateId: offboardingTpl,
      items: OFFBOARDING,
      anchor: "2026-12-31",
      doneThrough: 1,
      startedBy: ananya,
      extra: [
        { title: "Collect Dell Latitude 7450 (EX-LT-015)", owner: "people_team", action: "asset_return", assetTag: "EX-LT-015" },
        { title: "Collect YubiKey 5C NFC (EX-SK-003)", owner: "people_team", action: "asset_return", assetTag: "EX-SK-003" },
      ],
    });

    // Documents (real PDFs in private storage)
    const docs: [string, "contract" | "nda" | "offer_letter" | "id", string, string[]][] = [
      // HR documents carry the LEGAL name (BUILD-CONTRACT §9).
      ["EMP-002", "contract", "Employment contract — Arjun Mehta", ["Example Co", "Employee: Arjun Mehta (EMP-002)", "Work name: Arjun Mehta", "Designation: Senior Full-Stack Engineer", "Start date: 1 January 2026", "Engagement: full time, remote, Ahmedabad, India", "Compensation: as set out in Schedule A (confidential)."]],
      ["EMP-002", "nda", "Mutual NDA — Arjun Mehta", ["Example Co", "Mutual non-disclosure agreement", "Covers client systems, source code and specifications.", "Signed 1 January 2026."]],
      ["EMP-013", "offer_letter", "Offer letter — Aditya Nair", ["Example Co", "Offer of employment: DevOps Engineer", "Start date: 18 May 2026", "Reporting to: Priya Shah, Engineering Lead"]],
      ["EMP-012", "contract", "Contractor agreement — Lucas Moreau", ["Example Co", "Independent contractor agreement", "Term: 2 March 2026 to 31 December 2026", "Scope: client success for US accounts."]],
      ["EMP-014", "offer_letter", "Offer letter — Riya Patel", ["Example Co", "Offer of employment: QA Automation Engineer", "Start date: 1 December 2026", "Reporting to: Priya Shah, Engineering Lead"]],
    ];
    for (const [c, kind, title, lines] of docs) {
      const eid = ctx.employeeIdByCode.get(c);
      if (!eid) continue;
      const [hit] = await db.select({ id: employeeDocuments.id }).from(employeeDocuments).where(and(eq(employeeDocuments.employeeId, eid), eq(employeeDocuments.title, title)));
      if (hit) continue;
      const file = await storeFile(null, { ownerKind: "employee.document", ownerId: eid, filename: `${title.replace(/[^\w]+/g, "-").replace(/-+$/, "")}.pdf`, body: simplePdf(title, lines) });
      await db.insert(employeeDocuments).values({ employeeId: eid, fileId: file.id, kind, title, uploadedBy: ananya });
    }

    // Pending profile-change requests for the People team's inbox (PLAT-03 demo data).
    const approvers = [ananya, code("EMP-001")];
    const requests: [string, string, Record<string, string>, Record<string, string | null>, string][] = [
      ["EMP-009", "Profile change for Neha Kapoor", { lastName: "Kapoor Shah" }, { lastName: "Kapoor" }, "Legal last-name update submitted for HR review."],
      ["EMP-010", "Profile change for Kunal Joshi", { dateOfBirth: "1998-03-21" }, { dateOfBirth: null }, "Adding my date of birth for the benefits form."],
    ];
    for (const [c, title, changes, previous, reason] of requests) {
      const eid = ctx.employeeIdByCode.get(c);
      if (!eid) continue;
      const [hit] = await db.select({ id: approvalRequests.id }).from(approvalRequests).where(and(eq(approvalRequests.type, "org.profile_change"), eq(approvalRequests.subjectId, eid)));
      if (hit) continue;
      const [req] = await db
        .insert(approvalRequests)
        .values({
          type: "org.profile_change",
          subjectType: "employee",
          subjectId: eid,
          requesterId: eid,
          title,
          summary: Object.keys(changes).join(", ").replace("lastName", "Legal last name").replace("workName", "Work name").replace("dateOfBirth", "Date of birth"),
          href: "/approvals",
          data: { changes, previous, reason },
        })
        .returning();
      await db.insert(approvalSteps).values({ requestId: req.id, stepIndex: 0, label: "People team", approverIds: approvers, status: "pending" });
    }

    // An upcoming delegation (PLAT-04 demo): Rohan hands approvals to Priya over the holidays.
    const rohan = code("EMP-003");
    const [deleg] = await db.select({ id: approvalDelegations.id }).from(approvalDelegations).where(eq(approvalDelegations.delegatorId, rohan));
    if (!deleg) {
      await db.insert(approvalDelegations).values({ delegatorId: rohan, delegateId: code("EMP-004"), startsOn: "2026-12-22", endsOn: "2027-01-02", reason: "Annual leave over the holidays" });
    }
    ctx.log("org: schedules, assets, documents, checklists, profile-change requests, delegation");
  },
};
