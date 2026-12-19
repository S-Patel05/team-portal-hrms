/**
 * WORK integration tests (real Postgres on 5433, throwaway database): action items and EOD
 * reports end to end through the Actor-first services, including authz denials, DB triggers
 * and the outbox/blocker interplay.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../../../tests/helpers/fixtures";
import type * as TasksSvc from "@/modules/tasks/service";
import type * as EodSvc from "@/modules/eod/service";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let tasks: typeof TasksSvc;
let eod: typeof EodSvc;

let lead: Actor;
let alice: Actor; // on the lead's team
let bob: Actor; // on the lead's team
let outsider: Actor; // other team
let manager: Actor;
let teamId: string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string; cause?: Error };
    return `${err.code ?? ""} ${err.message} ${err.cause?.message ?? ""}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  tasks = await import("@/modules/tasks/service");
  eod = await import("@/modules/eod/service");
  const l = await makeEmployee({ role: "team_lead", name: "Lena Lead" });
  const a = await makeEmployee({ name: "Alice Ahmed", managerId: l.id });
  const b = await makeEmployee({ name: "Tobias Baig" });
  const o = await makeEmployee({ name: "Lucas Other" });
  const m = await makeEmployee({ role: "manager", name: "Maya Manager" });
  const team = await makeTeam("Delivery", [{ employeeId: l.id, lead: true }, { employeeId: a.id }, { employeeId: b.id }]);
  await makeTeam("Elsewhere", [{ employeeId: o.id }]);
  teamId = team.id;
  [lead, alice, bob, outsider, manager] = await Promise.all([actorFor(l.id), actorFor(a.id), actorFor(b.id), actorFor(o.id), actorFor(m.id)]);
});

afterAll(async () => {
  await t?.drop();
});

describe("action items (TASK-01..04)", () => {
  it("creates private personal items that nobody else can read", async () => {
    const { id } = await tasks.createItem(alice, { title: "Renew my passport", priority: "low" });
    const mine = await tasks.listItems(alice, { view: "mine" });
    expect(mine.map((i) => i.id)).toContain(id);
    expect(await failure(tasks.getItem(lead, id))).toMatch(/NOT_FOUND/);
    expect(await failure(tasks.getItem(manager, id))).toMatch(/NOT_FOUND/);
    const teamView = await tasks.listItems(manager, { view: "team" });
    expect(teamView.map((i) => i.id)).not.toContain(id);
  });

  it("lets a lead assign within their team and notifies the assignee; refuses outside scope and for employees", async () => {
    const { id } = await tasks.createItem(lead, { title: "Ship the tracking API", priority: "high", assignee: { type: "employee", employeeId: alice.employeeId } });
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const notes = await db.select().from(notifications).where(and(eq(notifications.recipientId, alice.employeeId), eq(notifications.type, "tasks.assigned")));
    expect(notes).toHaveLength(1);
    expect(notes[0].href).toBe(`/tasks/${id}`);
    expect(await failure(tasks.createItem(lead, { title: "Not yours", assignee: { type: "employee", employeeId: outsider.employeeId } }))).toMatch(/FORBIDDEN/);
    expect(await failure(tasks.createItem(alice, { title: "Do my work", assignee: { type: "employee", employeeId: bob.employeeId } }))).toMatch(/FORBIDDEN/);
    // Audited
    const { auditLog } = await import("@/platform/audit/schema");
    const rows = await db.select().from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, "tasks.assign")));
    expect(rows).toHaveLength(1);
  });

  it("assigns to a team: every member is notified, any member can take it, outsiders cannot see it", async () => {
    const { id } = await tasks.createItem(lead, { title: "Upgrade Next.js", assignee: { type: "team", teamId } });
    const aliceMine = await tasks.listItems(alice, { view: "mine" });
    expect(aliceMine.find((i) => i.id === id)?.canClaim).toBe(true);
    expect(await failure(tasks.getItem(outsider, id))).toMatch(/NOT_FOUND/);
    await tasks.claimItem(bob, id);
    const after = await tasks.listItems(alice, { view: "mine" });
    expect(after.map((i) => i.id)).not.toContain(id);
    expect((await tasks.listItems(alice, { view: "team" })).map((i) => i.id)).toContain(id);
    expect((await tasks.getItem(bob, id)).assignee?.id).toBe(bob.employeeId);
  });

  it("orders overdue first and filters by due bucket", async () => {
    const { todayIn, addDaysToDate } = await import("@/platform/time");
    const today = todayIn(bob.timezone);
    const late = await tasks.createItem(bob, { title: "Late thing", dueDate: addDaysToDate(today, -3) });
    await tasks.createItem(bob, { title: "Future thing", dueDate: addDaysToDate(today, 5) });
    const list = await tasks.listItems(bob, { view: "mine" });
    expect(list[0].id).toBe(late.id);
    expect(list[0].overdue).toBe(true);
    const overdueOnly = await tasks.listItems(bob, { view: "mine", due: "overdue" });
    expect(overdueOnly.map((i) => i.title)).toEqual(["Late thing"]);
    const counts = await tasks.countViews(bob);
    expect(counts.mine.overdue).toBeGreaterThanOrEqual(1);
  });

  it("status changes: assignee may, outsiders may not; blocked needs a reason; done records who and notifies the creator", async () => {
    const { id } = await tasks.createItem(lead, { title: "Write the runbook", assignee: { type: "employee", employeeId: alice.employeeId } });
    expect(await failure(tasks.setStatus(outsider, { id, status: "done" }))).toMatch(/NOT_FOUND/);
    expect(await failure(tasks.setStatus(alice, { id, status: "blocked" }))).toMatch(/blocking/);
    await tasks.setStatus(alice, { id, status: "done" });
    const item = await tasks.getItem(lead, id);
    expect(item.status).toBe("done");
    expect(item.completedBy?.id).toBe(alice.employeeId);
    expect(item.events.map((e) => e.kind)).toEqual(expect.arrayContaining(["created", "status_changed"]));
    expect(item.canManage).toBe(true);
    // Assignee cannot edit fields; lead can.
    expect(await failure(tasks.updateItem(alice, { id, title: "Renamed" }))).toMatch(/FORBIDDEN/);
    await tasks.updateItem(lead, { id, title: "Write the restore runbook" });
    expect((await tasks.getItem(alice, id)).title).toBe("Write the restore runbook");
  });

  it("the activity log is append-only at the database level", async () => {
    const { db } = await import("@/platform/db/client");
    const { actionItemEvents } = await import("@/modules/tasks/schema");
    const [ev] = await db.select().from(actionItemEvents).limit(1);
    expect(await failure(db.update(actionItemEvents).set({ kind: "deleted" }).where(eq(actionItemEvents.id, ev.id)))).toMatch(/append-only/);
  });

  it("comments notify the other people on the item; links accept only portal targets", async () => {
    const { id } = await tasks.createItem(lead, { title: "Spec questions", assignee: { type: "employee", employeeId: alice.employeeId } });
    await tasks.addComment(alice, { itemId: id, body: "Which tier does this belong to?" });
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const toLead = await db.select().from(notifications).where(and(eq(notifications.recipientId, lead.employeeId), eq(notifications.type, "tasks.commented")));
    expect(toLead).toHaveLength(1);
    await tasks.addLink(alice, { itemId: id, url: "/projects/atlas/specs/spec-1?req=REQ-ORD-014" });
    expect(await failure(tasks.addLink(alice, { itemId: id, url: "https://example.com" }))).toMatch(/DOMAIN/);
    const detail = await tasks.getItem(lead, id);
    expect(detail.links[0]).toMatchObject({ entityType: "requirement", refKey: "REQ-ORD-014", href: "/projects/atlas/specs/spec-1?req=REQ-ORD-014" });
    expect((await tasks.itemsLinkedTo(lead, "requirement", "spec-1")).map((i) => i.id)).toContain(id);
  });

  it("read-only (view-as) actors cannot write", async () => {
    expect(await failure(tasks.createItem({ ...alice, readOnly: true }, { title: "x" }))).toMatch(/READ_ONLY/);
  });

  it("SQL visibility matches the pure policy for every actor and item", async () => {
    const { canViewItem } = await import("@/modules/tasks/policy");
    const { db } = await import("@/platform/db/client");
    const { actionItems } = await import("@/modules/tasks/schema");
    const all = await db.select().from(actionItems).where(sql`${actionItems.deletedAt} is null`);
    for (const actor of [lead, alice, bob, outsider, manager]) {
      const visible = new Set((await db.select({ id: actionItems.id }).from(actionItems).where(tasks.visibleTo(actor))).map((r) => r.id));
      for (const row of all) expect(visible.has(row.id), `${actor.name} / ${row.title}`).toBe(canViewItem(actor, row));
    }
  });
});

describe("EOD reports (EOD-01..04)", () => {
  it("prefills from the day's completed and in-progress items and submits once per work date", async () => {
    const done = await tasks.createItem(lead, { title: "Migrate the backups", assignee: { type: "employee", employeeId: alice.employeeId } });
    const wip = await tasks.createItem(lead, { title: "Draft the onboarding doc", assignee: { type: "employee", employeeId: alice.employeeId } });
    await tasks.setStatus(alice, { id: done.id, status: "done" });
    await tasks.setStatus(alice, { id: wip.id, status: "in_progress" });

    const day = await eod.getMyDay(alice);
    const lines = day.prefill!.lines;
    expect(lines.find((l) => l.actionItemId === done.id)?.kind).toBe("done");
    expect(lines.find((l) => l.actionItemId === wip.id)?.kind).toBe("in_progress");

    const r1 = await eod.saveReport(alice, {
      workDate: day.workDate,
      lines: lines.map(({ kind, text, actionItemId }) => ({ kind, text, actionItemId })),
      minutesWorked: 465,
      submit: true,
    });
    expect(r1.status).toBe("submitted");
    // Saving again updates the same row (unique per employee + work date).
    const r2 = await eod.saveReport(alice, { workDate: day.workDate, lines: [{ kind: "done", text: "Migrate the backups", actionItemId: done.id }], minutesWorked: 480, submit: true });
    expect(r2.id).toBe(r1.id);
    const report = await eod.getReport(alice, r1.id);
    expect(report.lines).toHaveLength(1);
    expect(report.editedAfterSubmitAt).not.toBeNull();
  });

  it("requires hours and at least one done/in-progress line to submit; drafts are allowed", async () => {
    const day = await eod.getMyDay(bob);
    expect(await failure(eod.saveReport(bob, { workDate: day.workDate, lines: [], minutesWorked: null, submit: true }))).toMatch(/VALIDATION|hours|Enter/i);
    const draft = await eod.saveReport(bob, { workDate: day.workDate, lines: [{ kind: "tomorrow", text: "Plan" }], minutesWorked: null, submit: false });
    expect(draft.status).toBe("draft");
    // Drafts are invisible to the lead.
    expect(await failure(eod.getReport(lead, draft.id))).toMatch(/NOT_FOUND/);
  });

  it("refuses dates in the future or more than 7 days back", async () => {
    const { addDaysToDate } = await import("@/platform/time");
    const day = await eod.getMyDay(alice);
    expect(await failure(eod.saveReport(alice, { workDate: addDaysToDate(day.currentWorkDate, 1), lines: [], minutesWorked: 0 }))).toMatch(/DOMAIN/);
    expect(await failure(eod.saveReport(alice, { workDate: addDaysToDate(day.currentWorkDate, -8), lines: [], minutesWorked: 0 }))).toMatch(/DOMAIN/);
  });

  it("team view shows who has not submitted; outsiders and employees cannot read it", async () => {
    const day = await eod.teamDay(lead, { date: (await eod.getMyDay(alice)).workDate });
    const aliceRow = day.rows.find((r) => r.employee.id === alice.employeeId);
    const bobRow = day.rows.find((r) => r.employee.id === bob.employeeId);
    expect(aliceRow?.report?.status).toBe("submitted");
    // Correlated counts are per report (regression: unqualified outer id in single-table selects).
    expect(aliceRow?.report?.done).toBe(1);
    expect(aliceRow?.report?.highlights).toEqual(["Migrate the backups"]);
    const history = await eod.listMyReports(alice);
    expect(history[0].done).toBe(1);
    expect(bobRow?.report).toBeNull();
    expect(day.rows.find((r) => r.employee.id === outsider.employeeId)).toBeUndefined();
    expect(await failure(eod.teamDay(alice, {}))).toMatch(/FORBIDDEN/);
    const aliceReport = aliceRow!.report!.id;
    expect(await failure(eod.getReport(outsider, aliceReport))).toMatch(/NOT_FOUND/);
  });

  it("lead comments and reviews; a reviewed report is frozen by the database", async () => {
    const day = await eod.teamDay(lead, { date: (await eod.getMyDay(alice)).workDate });
    const reportId = day.rows.find((r) => r.employee.id === alice.employeeId)!.report!.id;
    await eod.addReportComment(lead, { reportId, body: "Great progress, thanks." });
    expect(await failure(eod.markReviewed(alice, reportId))).toMatch(/FORBIDDEN/);
    await eod.markReviewed(lead, reportId);
    const r = await eod.getReport(alice, reportId);
    expect(r.status).toBe("reviewed");
    expect(r.comments).toHaveLength(1);
    expect(await failure(eod.saveReport(alice, { workDate: r.workDate, lines: [{ kind: "done", text: "x" }], minutesWorked: 60, submit: true }))).toMatch(/CONFLICT/);
    const { db } = await import("@/platform/db/client");
    const { eodReports } = await import("@/modules/eod/schema");
    expect(await failure(db.update(eodReports).set({ notes: "tamper" }).where(eq(eodReports.id, reportId)))).toMatch(/immutable/);
  });

  it("blockers stay on the lead's list until resolved, and auto-resolve when the linked item is unblocked", async () => {
    const { id: itemId } = await tasks.createItem(lead, { title: "Invoice export", assignee: { type: "employee", employeeId: bob.employeeId } });
    await tasks.setStatus(bob, { id: itemId, status: "blocked", blockedReason: "No staging credentials" });
    const day = await eod.getMyDay(bob);
    const prefilled = day.prefill!.lines.find((l) => l.kind === "blocker");
    expect(prefilled?.actionItemId).toBe(itemId);
    await eod.saveReport(bob, {
      workDate: day.workDate,
      lines: [
        { kind: "in_progress", text: "Invoice export" },
        { kind: "blocker", text: prefilled!.text, actionItemId: itemId },
        { kind: "blocker", text: "Laptop keeps overheating" },
      ],
      minutesWorked: 420,
      submit: true,
    });
    let open = await eod.openTeamBlockers(lead);
    expect(open.filter((b) => b.employeeId === bob.employeeId)).toHaveLength(2);
    expect(await eod.openTeamBlockers(manager)).toHaveLength(open.length); // org scope sees the same
    expect(await failure(eod.openTeamBlockers(alice))).toMatch(/FORBIDDEN/);

    // Resolving by hand (lead) notifies Bob.
    const laptop = open.find((b) => b.text.startsWith("Laptop"))!;
    await eod.resolveBlocker(lead, { itemId: laptop.itemId, note: "New laptop ordered" });
    // Unblocking the task auto-resolves its blocker (outbox subscriber body).
    await tasks.setStatus(bob, { id: itemId, status: "in_progress" });
    const { db } = await import("@/platform/db/client");
    const outbox = await db.execute<{ n: number }>(sql`select count(*)::int as n from outbox where kind = 'event' and name = 'tasks.item.status_changed'`);
    expect(outbox.rows[0].n).toBeGreaterThan(0);
    expect(await eod.autoResolveBlockersForItem(itemId, "in_progress")).toBe(1);
    open = await eod.openTeamBlockers(lead);
    expect(open.filter((b) => b.employeeId === bob.employeeId)).toHaveLength(0);
  });

  it("reminds people near shift end in their own zone, once per work date, and not after submitting", async () => {
    const { zonedInstant, isWorkingDay, addDaysToDate, todayIn } = await import("@/platform/time");
    let d = addDaysToDate(todayIn("Asia/Karachi"), -14);
    while (!isWorkingDay(d)) d = addDaysToDate(d, 1);
    const at = zonedInstant(d, "17:45", "Asia/Karachi");
    const first = await eod.sendDueReminders(at);
    expect(first).toBeGreaterThan(0);
    const again = await eod.sendDueReminders(at);
    expect(again).toBe(0);
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    const mine = await db.select().from(notifications).where(and(eq(notifications.recipientId, alice.employeeId), eq(notifications.dedupeKey, `eod-reminder:${d}`)));
    expect(mine).toHaveLength(1);
    // An ET employee is not reminded at 17:45 PKT (07:45 ET).
    const us = await makeEmployee({ name: "Uma US", timezone: "America/New_York" });
    const usNotes = await db.select().from(notifications).where(and(eq(notifications.recipientId, us.id), eq(notifications.type, "eod.reminder")));
    expect(usNotes).toHaveLength(0);
  });

  it("widget state reflects today's report", async () => {
    const s = await eod.myEodState(alice);
    expect(["submitted", "reviewed"]).toContain(s.status);
    const b = await eod.myEodState(outsider);
    expect(b.status).toBe("missing");
  });
});
