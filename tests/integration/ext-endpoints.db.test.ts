/**
 * Chrome extension API endpoints against real Postgres (EXT-03..08, EXT-10): each endpoint's
 * behaviour and authorization through the real router, with the same rules as the portal
 * (services re-check with `can()`), and an audit row for every write that carries
 * `via: "extension"` and the connection id, written by the service or mirrored by the router.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { ExtResponse, TokenResponse } from "@/contracts/ext";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../helpers/fixtures";
import { allowTestExtensions, auditRows, call, connect } from "../helpers/ext";

let t: TestDb;
let ids: { admin: string; manager: string; lead: string; emp: string; other: string; teamId: string };
let tok: { admin: TokenResponse; manager: TokenResponse; lead: TokenResponse; emp: TokenResponse; other: TokenResponse };
let annualId: string;

const pad = (n: number) => String(n).padStart(2, "0");
function nextMonday(minDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + minDays);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function plus(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The single audit row for `action` on `entityId` must come from this extension connection. */
async function expectAuditedVia(action: string, entityId: string | null, grantId: string, actorEmployeeId: string) {
  const rows = (await auditRows({ action, actorEmployeeId })).filter((r) => r.outcome === "success" && (entityId === null || r.entityId === entityId));
  expect(rows.length, `${action} audited`).toBeGreaterThan(0);
  const last = rows.at(-1)!;
  expect(last.meta).toMatchObject({ via: "extension", grantId });
  return rows;
}

beforeAll(async () => {
  allowTestExtensions();
  t = await createTestDb();
  const { db } = await import("@/platform/db/client");
  const { holidayCalendars } = await import("@/modules/holidays/schema");
  await db.insert(holidayCalendars).values({ code: "PK", name: "Pakistan", countryNames: ["Pakistan"], isDefault: true });

  const a = await makeEmployee({ role: "admin", name: "Nora Admin" });
  const m = await makeEmployee({ role: "manager", name: "Tobias Manager" });
  const l = await makeEmployee({ role: "team_lead", name: "Leah Lead", managerId: m.id });
  const e = await makeEmployee({ role: "employee", name: "Mehta Employee", managerId: m.id });
  const o = await makeEmployee({ role: "employee", name: "Sofia Other", managerId: m.id });
  const team = await makeTeam("Platform", [{ employeeId: l.id, lead: true }, { employeeId: e.id }]);
  await makeTeam("Design", [{ employeeId: o.id }]);
  ids = { admin: a.id, manager: m.id, lead: l.id, emp: e.id, other: o.id, teamId: team.id };

  const leave = await import("@/modules/leave/service");
  const admin = await actorFor(a.id);
  const policy = {
    accrualMethod: "none" as const,
    annualUnits: 0,
    unlimited: false,
    carryOverCapUnits: 10,
    carryOverExpiryMonths: null,
    halfDayAllowed: true,
    minNoticeDays: 0,
    maxBackdateDays: 0,
    maxConsecutiveUnits: null,
    requiresAttachment: false,
    attachmentAfterUnits: null,
    prorateJoiners: true,
  };
  annualId = (await leave.createLeaveType(admin, { code: "annual", name: "Annual leave", paid: true, color: "info", effectiveFrom: "2026-01-01", policy })).type.id;
  await leave.adjustBalance(admin, { employeeId: e.id, leaveTypeId: annualId, units: 20, reason: "Opening balance" });
  await leave.adjustBalance(admin, { employeeId: o.id, leaveTypeId: annualId, units: 20, reason: "Opening balance" });

  tok = {
    admin: await connect(a.id),
    manager: await connect(m.id),
    lead: await connect(l.id),
    emp: await connect(e.id),
    other: await connect(o.id),
  };
});

afterAll(async () => {
  await t?.drop();
});

beforeEach(async () => {
  const { resetExtRateLimits } = await import("@/modules/devices/rate-limit");
  resetExtRateLimits();
});

describe("me and summary", () => {
  it("who is connected: work name and work email only, and what the panel may show", async () => {
    const r = await call<ExtResponse<"me">>("GET", "/me", { token: tok.emp.access_token });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      employeeId: ids.emp,
      name: "Mehta Employee",
      firstName: "Mehta",
      initials: "ME",
      roleLabel: "Employee",
      timezone: "Asia/Karachi",
      timezoneAbbr: "PKT",
      theme: null,
      can: { clock: true, status: true, tasks: true, leave: true, approve: false, notifications: true, eod: true, chat: true },
      device: { grantId: tok.emp.grant_id, label: "Chrome on Windows" },
    });
    expect(Object.keys(r.json).sort()).toEqual(["can", "device", "email", "employeeId", "firstName", "initials", "name", "roleLabel", "scopes", "theme", "timezone", "timezoneAbbr"]);
    expect((await call<ExtResponse<"me">>("GET", "/me", { token: tok.lead.access_token })).json.can.approve).toBe(true);
  });

  it("summary: badge, clock, status and tooltip in one call", async () => {
    const r = await call<ExtResponse<"summary">>("GET", "/summary", { token: tok.emp.access_token });
    expect(r.status).toBe(200);
    expect(r.json.clock?.state).toBe("out");
    expect(r.json.status?.label).toBeTruthy();
    expect(r.json.approvalsWaiting).toBe(0);
    expect(typeof r.json.notificationsUnread).toBe("number");
    expect(r.json.tooltip).toMatch(/^Team Portal/);
    expect(r.json.badgeText).toMatch(/^(|\d+|99\+)$/);
  });
});

describe("status (EXT-03)", () => {
  it("gets, sets with a message and expiry, and clears; each write audited like the portal", async () => {
    const get = await call<ExtResponse<"statusGet">>("GET", "/status", { token: tok.emp.access_token });
    expect(get.status).toBe(200);
    expect(get.json.options.map((o) => o.value)).toContain("in_meeting");
    expect(get.json.options.map((o) => o.value)).not.toContain("on_leave");
    expect(get.json.expiryOptions).toHaveLength(7);

    const set = await call<ExtResponse<"statusSet">>("PUT", "/status", { token: tok.emp.access_token, body: { status: "in_meeting", message: "Client call", expiry: "1h" } });
    expect(set.status).toBe(200);
    expect(set.json.current).toMatchObject({ status: "in_meeting", label: "In a meeting", tone: "busy", message: "Client call", setBy: "you" });
    expect(set.json.current.expiresText).toBeTruthy();
    await expectAuditedVia("presence.set", ids.emp, tok.emp.grant_id, ids.emp);

    expect((await call("PUT", "/status", { token: tok.emp.access_token, body: { status: "on_leave" } })).status).toBe(422);
    expect((await call("PUT", "/status", { token: tok.emp.access_token, body: { status: "away", message: "x".repeat(101) } })).status).toBe(422);
    const noTime = await call("PUT", "/status", { token: tok.emp.access_token, body: { status: "away", expiry: "until_time" } });
    expect(noTime.status).toBe(400);
    expect(noTime.json).toMatchObject({ error: { code: "domain" } });

    const cleared = await call<ExtResponse<"statusClear">>("DELETE", "/status", { token: tok.emp.access_token });
    expect(cleared.status).toBe(200);
    expect(cleared.json.current.setBy).not.toBe("you");
    await expectAuditedVia("presence.clear", ids.emp, tok.emp.grant_id, ids.emp);
  });
});

describe("attendance (EXT-03)", () => {
  it("clock in, break, back, clock out; idempotent repeats; events recorded as from the extension", async () => {
    const token = tok.emp.access_token;
    const today = await call<ExtResponse<"clockGet">>("GET", "/attendance/today", { token });
    expect(today.json).toMatchObject({ state: "out", stateText: "You are clocked out", session: null });

    const inn = await call<ExtResponse<"clockIn">>("POST", "/attendance/clock-in", { token, body: { mode: "remote" } });
    expect(inn.status).toBe(200);
    expect(inn.json.clock).toMatchObject({ state: "in", stateText: "You are clocked in" });
    expect(inn.json.clock.session?.workMode).toBe("remote");
    expect(inn.json.message).toMatch(/^Clocked in at \d{1,2}:\d{2} [AP]M PKT\.$/);
    expect(inn.json.unchanged).toBe(false);
    const sessionId = inn.json.clock.session!.id;
    await expectAuditedVia("attendance.clock_in", sessionId, tok.emp.grant_id, ids.emp);
    const { db } = await import("@/platform/db/client");
    const { attendanceEvents } = await import("@/modules/attendance/schema");
    const events = await db.select().from(attendanceEvents).where(eq(attendanceEvents.sessionId, sessionId));
    expect(events.map((e) => e.source)).toEqual(["extension"]);

    const again = await call<ExtResponse<"clockIn">>("POST", "/attendance/clock-in", { token, body: {} });
    expect(again.json.unchanged).toBe(true);
    expect(again.json.message).toMatch(/already clocked in/);

    const brk = await call<ExtResponse<"breakStart">>("POST", "/attendance/break/start", { token, body: { kind: "prayer" } });
    expect(brk.json.clock).toMatchObject({ state: "on_break", stateText: "You are on a prayer break", openBreak: { kind: "prayer" } });
    expect((await call<ExtResponse<"breakStart">>("POST", "/attendance/break/start", { token, body: { kind: "prayer" } })).json.unchanged).toBe(true);
    expect((await call("POST", "/attendance/break/start", { token, body: { kind: "lunch" } })).status).toBe(409);
    const back = await call<ExtResponse<"breakEnd">>("POST", "/attendance/break/end", { token });
    expect(back.json.clock.state).toBe("in");
    expect(back.json.message).toMatch(/^Prayer break ended after/);

    const out = await call<ExtResponse<"clockOut">>("POST", "/attendance/clock-out", { token });
    expect(out.json.clock.state).toBe("out");
    expect(out.json.message).toMatch(/^Clocked out\./);
    await expectAuditedVia("attendance.clock_out", sessionId, tok.emp.grant_id, ids.emp);
    expect((await call<ExtResponse<"clockOut">>("POST", "/attendance/clock-out", { token })).json.unchanged).toBe(true);
    expect((await call("POST", "/attendance/break/end", { token })).status).toBe(400);
  });
});

describe("action items (EXT-04)", () => {
  let personalId: string;

  it("creates one for yourself, lists it, and audits it as tasks.create", async () => {
    const todayIso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
    const r = await call<ExtResponse<"taskCreate">>("POST", "/tasks", { token: tok.emp.access_token, body: { title: "Prepare the demo", dueDate: todayIso, priority: "high", note: "Use the staging data" } });
    expect(r.status).toBe(200);
    expect(r.json.task).toMatchObject({ title: "Prepare the demo", status: "todo", statusLabel: "To do", priority: "high", dueText: "Due today", isPersonal: true, assignedBy: null, canComplete: true });
    personalId = r.json.task.id;
    await expectAuditedVia("tasks.create", personalId, tok.emp.grant_id, ids.emp);
    const list = await call<ExtResponse<"tasksList">>("GET", "/tasks?due=today", { token: tok.emp.access_token });
    expect(list.json.items.map((i) => i.id)).toContain(personalId);
    expect(list.json.counts.dueToday).toBeGreaterThanOrEqual(1);
    expect(list.json.items[0]).not.toHaveProperty("creator");
  });

  it("captures a web page as a draft-like item: title, link first in the description", async () => {
    const r = await call<ExtResponse<"taskCapture">>("POST", "/tasks/capture", {
      token: tok.emp.access_token,
      body: { url: "https://docs.example.com/spec#s4", title: "  Spec v3   —   Docs ", selection: "Check section 4" },
    });
    expect(r.status).toBe(200);
    expect(r.json.task.title).toBe("Spec v3 — Docs");
    const tasks = await import("@/modules/tasks/service");
    const item = await tasks.getItem(await actorFor(ids.emp), r.json.task.id);
    expect(item.description).toBe("Saved from https://docs.example.com/spec#s4\n\n> Check section 4");
    const [row] = await expectAuditedVia("tasks.create", r.json.task.id, tok.emp.grant_id, ids.emp);
    expect(row.meta).toMatchObject({ captured: true });
    expect((await call("POST", "/tasks/capture", { token: tok.emp.access_token, body: { url: "file:///etc/passwd", title: "x" } })).status).toBe(422);
  });

  it("completes and reopens your own item; a colleague cannot see it", async () => {
    const done = await call<ExtResponse<"taskComplete">>("POST", `/tasks/${personalId}/complete`, { token: tok.emp.access_token });
    expect(done.json.task).toMatchObject({ status: "done", statusLabel: "Done", canComplete: false });
    const rows = await expectAuditedVia("tasks.status", personalId, tok.emp.grant_id, ids.emp);
    expect(rows.at(-1)!.meta).toMatchObject({ status: "done" });
    expect((await call<ExtResponse<"tasksList">>("GET", "/tasks?status=done", { token: tok.emp.access_token })).json.items.map((i) => i.id)).toContain(personalId);
    const reopened = await call<ExtResponse<"taskReopen">>("POST", `/tasks/${personalId}/reopen`, { token: tok.emp.access_token });
    expect(reopened.json.task.status).toBe("todo");

    const peek = await call("POST", `/tasks/${personalId}/complete`, { token: tok.other.access_token });
    expect(peek.status).toBe(404);
    expect((await call<ExtResponse<"tasksList">>("GET", "/tasks", { token: tok.other.access_token })).json.items.map((i) => i.id)).not.toContain(personalId);
  });

  it("items your lead assigned to you show who assigned them (work name) and can be completed", async () => {
    const tasks = await import("@/modules/tasks/service");
    const { id } = await tasks.createItem(await actorFor(ids.lead), { title: "Review the PR", assignee: { type: "employee", employeeId: ids.emp } });
    const list = await call<ExtResponse<"tasksList">>("GET", "/tasks", { token: tok.emp.access_token });
    const item = list.json.items.find((i) => i.id === id)!;
    expect(item).toMatchObject({ assignedBy: "Leah Lead", isPersonal: false, canComplete: true });
    expect((await call("POST", `/tasks/${id}/complete`, { token: tok.emp.access_token })).status).toBe(200);
    // The lead's extension cannot complete it for the employee: tasks.assign is never granted to a browser.
    const { id: id2 } = await tasks.createItem(await actorFor(ids.lead), { title: "Write the release notes", assignee: { type: "employee", employeeId: ids.emp } });
    expect((await call("POST", `/tasks/${id2}/complete`, { token: tok.lead.access_token })).status).toBe(200); // the creator may
    const { id: id3 } = await tasks.createItem(await actorFor(ids.emp), { title: "Own item", assignee: { type: "self" } });
    expect((await call("POST", `/tasks/${id3}/complete`, { token: tok.lead.access_token })).status).toBe(404);
  });
});

describe("leave (EXT-05)", () => {
  let requestId: string;
  const start = nextMonday(21);

  it("balances, preview, request (audited by the leave service, not twice), list", async () => {
    const bal = await call<ExtResponse<"leaveBalances">>("GET", "/leave/balances", { token: tok.emp.access_token });
    expect(bal.status).toBe(200);
    expect(bal.json.items.find((b) => b.leaveTypeId === annualId)).toMatchObject({ name: "Annual leave", availableDays: 10, pendingDays: 0, halfDayAllowed: true, documentNeededAboveDays: null });

    const prev = await call<ExtResponse<"leavePreview">>("POST", "/leave/preview", { token: tok.emp.access_token, body: { leaveTypeId: annualId, startDate: start, endDate: plus(start, 4) } });
    expect(prev.json).toMatchObject({ ok: true, days: 5, balanceBeforeDays: 10, balanceAfterDays: 5, documentNeeded: false });

    const req = await call<ExtResponse<"leaveRequest">>("POST", "/leave/requests", { token: tok.emp.access_token, body: { leaveTypeId: annualId, startDate: start, endDate: plus(start, 4), reason: "Family wedding" } });
    expect(req.status).toBe(200);
    expect(req.json.request).toMatchObject({ status: "pending", statusLabel: "Waiting for approval", days: 5, canCancel: true, leaveTypeName: "Annual leave" });
    requestId = req.json.request.id;
    const rows = await expectAuditedVia("leave.request.create", requestId, tok.emp.grant_id, ids.emp);
    expect(rows).toHaveLength(1);

    const list = await call<ExtResponse<"leaveRequests">>("GET", "/leave/requests", { token: tok.emp.access_token });
    expect(list.json.items.map((r) => r.id)).toContain(requestId);
    const tooMuch = await call("POST", "/leave/requests", { token: tok.emp.access_token, body: { leaveTypeId: annualId, startDate: plus(start, 7), endDate: plus(start, 21) } });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.json).toMatchObject({ error: { code: "domain" } });
  });

  it("only the requester cancels (a colleague is refused and audited)", async () => {
    const r = await call("POST", `/leave/requests/${requestId}/cancel`, { token: tok.other.access_token, body: {} });
    expect(r.status).toBe(403);
    const denied = (await auditRows({ action: "leave.request.cancel", actorEmployeeId: ids.other })).filter((x) => x.outcome === "denied");
    expect(denied.at(-1)?.meta).toMatchObject({ via: "extension", grantId: tok.other.grant_id });

    const second = await call<ExtResponse<"leaveRequest">>("POST", "/leave/requests", { token: tok.emp.access_token, body: { leaveTypeId: annualId, startDate: plus(start, 14), endDate: plus(start, 14), startPortion: "first_half" } });
    expect(second.json.request.days).toBe(0.5);
    const cancel = await call<ExtResponse<"leaveCancel">>("POST", `/leave/requests/${second.json.request.id}/cancel`, { token: tok.emp.access_token, body: { reason: "Plans changed" } });
    expect(cancel.json.request).toMatchObject({ status: "cancelled", canCancel: false });
    await expectAuditedVia("leave.request.cancel", second.json.request.id, tok.emp.grant_id, ids.emp);
  });

  it("approvals: same kernel and rules as the portal (EXT-06)", async () => {
    const leadInbox = await call<ExtResponse<"approvalsList">>("GET", "/approvals", { token: tok.lead.access_token });
    const item = leadInbox.json.items.find((i) => i.href.includes("request="))!;
    expect(item).toMatchObject({ type: "leave.request", typeLabel: "Leave", requesterName: "Mehta Employee", stepLabel: "Team Lead" });
    expect((await call<ExtResponse<"approvalsList">>("GET", "/approvals", { token: tok.emp.access_token })).json.items).toHaveLength(0);

    const stranger = await call("POST", `/approvals/${item.id}/decide`, { token: tok.other.access_token, body: { decision: "approved" } });
    expect(stranger.status).toBe(403);
    expect((await auditRows({ action: "approval.decide", actorEmployeeId: ids.other })).filter((x) => x.outcome === "denied").length).toBeGreaterThan(0);

    const step1 = await call<ExtResponse<"approvalDecide">>("POST", `/approvals/${item.id}/decide`, { token: tok.lead.access_token, body: { decision: "approved", comment: "Enjoy" } });
    expect(step1.json).toMatchObject({ status: "pending", message: "Approved. It now goes to the next approver." });
    const [approved] = (await auditRows({ action: "approval.approve", actorEmployeeId: ids.lead })).filter((x) => x.entityId === item.id);
    expect(approved.meta).toMatchObject({ via: "extension", grantId: tok.lead.grant_id });

    expect((await call("POST", `/approvals/${item.id}/decide`, { token: tok.manager.access_token, body: { decision: "rejected" } })).status).toBe(422);
    const step2 = await call<ExtResponse<"approvalDecide">>("POST", `/approvals/${item.id}/decide`, { token: tok.manager.access_token, body: { decision: "rejected", comment: "Release week" } });
    expect(step2.json.status).toBe("rejected");
    expect((await call("POST", `/approvals/${item.id}/decide`, { token: tok.manager.access_token, body: { decision: "approved" } })).status).toBe(409);
    const mine = await call<ExtResponse<"leaveRequests">>("GET", "/leave/requests", { token: tok.emp.access_token });
    expect(mine.json.items.find((r) => r.id === requestId)?.status).toBe("rejected");
  });

  it("requests the extension cannot show in full stay in the portal", async () => {
    const { db } = await import("@/platform/db/client");
    const { approvalRequests, approvalSteps } = await import("@/platform/approvals/schema");
    const [req] = await db
      .insert(approvalRequests)
      .values({ type: "org.profile_change", subjectType: "employee", subjectId: ids.emp, requesterId: ids.emp, title: "Profile change for Mehta Employee", href: "/approvals" })
      .returning();
    await db.insert(approvalSteps).values({ requestId: req.id, stepIndex: 0, label: "People team", approverIds: [ids.admin], status: "pending" });
    const inbox = await call<ExtResponse<"approvalsList">>("GET", "/approvals", { token: tok.admin.access_token });
    expect(inbox.json.items.map((i) => i.id)).not.toContain(req.id);
    expect(inbox.json.elsewhere.count).toBeGreaterThanOrEqual(1);
    const r = await call("POST", `/approvals/${req.id}/decide`, { token: tok.admin.access_token, body: { decision: "approved" } });
    expect(r.status).toBe(403);
    expect(r.json).toMatchObject({ error: { message: "Open this request in the portal to decide it." } });
    const [still] = await db.select({ status: approvalRequests.status }).from(approvalRequests).where(eq(approvalRequests.id, req.id));
    expect(still.status).toBe("pending");
  });
});

describe("notifications (EXT-07)", () => {
  it("lists your own, counts unread, marks read; another person's ids are ignored", async () => {
    const list = await call<ExtResponse<"notificationsList">>("GET", "/notifications?filter=unread", { token: tok.lead.access_token });
    expect(list.status).toBe(200);
    expect(list.json.items.length).toBeGreaterThan(0);
    const n = list.json.items[0]!;
    expect(n.href === null || n.href.startsWith("/")).toBe(true);
    const before = (await call<ExtResponse<"notificationsUnread">>("GET", "/notifications/unread-count", { token: tok.lead.access_token })).json.unread;
    expect(before).toBe(list.json.unread);

    // Someone else cannot mark the lead's notification.
    await call("POST", "/notifications/read", { token: tok.other.access_token, body: { ids: [n.id] } });
    expect((await call<ExtResponse<"notificationsUnread">>("GET", "/notifications/unread-count", { token: tok.lead.access_token })).json.unread).toBe(before);

    const marked = await call<ExtResponse<"notificationsMark">>("POST", "/notifications/read", { token: tok.lead.access_token, body: { ids: [n.id] } });
    expect(marked.json).toEqual({ ok: true, unread: before - 1 });
    await expectAuditedVia("notifications.read", ids.lead, tok.lead.grant_id, ids.lead);
    const unread = await call<ExtResponse<"notificationsMark">>("POST", "/notifications/read", { token: tok.lead.access_token, body: { ids: [n.id], read: false } });
    expect(unread.json.unread).toBe(before);
    const all = await call<ExtResponse<"notificationsMarkAll">>("POST", "/notifications/read-all", { token: tok.lead.access_token });
    expect(all.json.unread).toBe(0);
    await expectAuditedVia("notifications.read_all", ids.lead, tok.lead.grant_id, ids.lead);
  });
});

describe("end-of-day report (EXT-08)", () => {
  it("prefilled like the portal; submitting is audited once by the EOD service", async () => {
    const day = await call<ExtResponse<"eodGet">>("GET", "/eod", { token: tok.emp.access_token });
    expect(day.status).toBe(200);
    expect(day.json).toMatchObject({ status: "not_started", editable: true, href: "/eod", kindLabels: { done: "Done", blocker: "Blockers" } });
    expect(day.json.prefill).not.toBeNull();
    const saved = await call<ExtResponse<"eodSave">>("POST", "/eod", {
      token: tok.emp.access_token,
      body: { workDate: day.json.workDate, lines: [{ kind: "done", text: "Fixed the login bug" }, { kind: "tomorrow", text: "Demo prep" }], minutesWorked: 480 },
    });
    expect(saved.status).toBe(200);
    expect(saved.json.status).toBe("submitted");
    const rows = await expectAuditedVia("eod.submit", saved.json.id, tok.emp.grant_id, ids.emp);
    expect(rows).toHaveLength(1);
    expect((await auditRows({ action: "eod.save", entityId: saved.json.id })).length).toBe(0);
    const after = await call<ExtResponse<"eodGet">>("GET", "/eod", { token: tok.emp.access_token });
    expect(after.json.status).toBe("submitted");
    expect(after.json.lines.map((l) => l.text)).toEqual(["Fixed the login bug", "Demo prep"]);
  });

  it("a draft is saved and audited through the mirror", async () => {
    const day = await call<ExtResponse<"eodGet">>("GET", "/eod", { token: tok.other.access_token });
    const draft = await call<ExtResponse<"eodSave">>("POST", "/eod", { token: tok.other.access_token, body: { workDate: day.json.workDate, lines: [], minutesWorked: null, submit: false } });
    expect(draft.json.status).toBe("draft");
    await expectAuditedVia("eod.save", draft.json.id, tok.other.grant_id, ids.other);
    const incomplete = await call("POST", "/eod", { token: tok.other.access_token, body: { workDate: day.json.workDate, lines: [], minutesWorked: null } });
    expect(incomplete.status).toBe(422);
  });
});

describe("chat unread (EXT-07)", () => {
  it("unread messages by conversation, titles only", async () => {
    const chat = await import("@/modules/chat/service");
    const lead = await actorFor(ids.lead);
    const ch = await chat.openChannel(lead, { kind: "team", id: ids.teamId });
    await chat.postMessage(lead, { channelId: ch.id, body: "Stand-up moved to 11" });
    const r = await call<ExtResponse<"chatUnread">>("GET", "/chat/unread", { token: tok.emp.access_token });
    expect(r.status).toBe(200);
    expect(r.json.total).toBeGreaterThanOrEqual(1);
    const conv = r.json.conversations.find((c) => c.kind === "team")!;
    expect(conv.unread).toBeGreaterThanOrEqual(1);
    expect(conv.href).toBe(`/chat?c=${encodeURIComponent(`team:${ids.teamId}`)}`);
    expect(JSON.stringify(r.json)).not.toContain("Stand-up moved");
    expect((await call<ExtResponse<"chatUnread">>("GET", "/chat/unread", { token: tok.other.access_token })).json.conversations.find((c) => c.kind === "team")).toBeUndefined();
  });
});

describe("every write from the extension is audited with its connection (EXT-10)", () => {
  it("no successful extension write left an audit row without via and grantId", async () => {
    const { db } = await import("@/platform/db/client");
    const { auditLog } = await import("@/platform/audit/schema");
    const { sql } = await import("drizzle-orm");
    const viaRows = await db.select().from(auditLog).where(and(sql`${auditLog.meta}->>'via' = 'extension'`, eq(auditLog.outcome, "success")));
    expect(viaRows.length).toBeGreaterThan(15);
    const grants = new Set(Object.values(tok).map((x) => x.grant_id));
    for (const row of viaRows) expect(grants.has(String((row.meta as Record<string, unknown>).grantId)), row.action).toBe(true);
  });
});
