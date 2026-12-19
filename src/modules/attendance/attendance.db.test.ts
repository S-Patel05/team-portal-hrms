/**
 * Attendance + presence against a real Postgres (throwaway kw_test_* database on 5433).
 * Covers ATT-01..07 and PRES-01..03 service behaviour, DB-level immutability, and authz.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../../../tests/helpers/fixtures";
import { zonedInstant } from "@/platform/time";
import type { Actor } from "@/platform/authz/actor";

const PKT = "Asia/Karachi";
const pkt = (d: string, t: string) => zonedInstant(d, t, PKT);

let t: TestDb;
let svc: typeof import("./service");
let presence: typeof import("@/modules/presence/service");
let schema: typeof import("./schema");
let pschema: typeof import("@/modules/presence/schema");
let dbmod: typeof import("@/platform/db/client");

let admin: Actor;
let lead: Actor;
let manager: Actor;
let mehta: Actor;
let ines: Actor;
let outsider: Actor;
let dayShiftId: string;
let usShiftId: string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { cause?: Error; code?: string };
    return `${err.name}:${(err as { code?: string }).code ?? ""} ${err.message} ${err.cause?.message ?? ""}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  presence = await import("@/modules/presence/service");
  schema = await import("./schema");
  pschema = await import("@/modules/presence/schema");
  dbmod = await import("@/platform/db/client");

  const a = await makeEmployee({ role: "admin", name: "Nora Castillo" });
  const m = await makeEmployee({ role: "manager", name: "Tobias Brandt" });
  const l = await makeEmployee({ role: "team_lead", name: "Leah Fischer", managerId: m.id });
  const u = await makeEmployee({ role: "employee", name: "Rohan Mehta", managerId: l.id });
  const z = await makeEmployee({ role: "employee", name: "Ines Adeyemi", managerId: l.id });
  const o = await makeEmployee({ role: "employee", name: "Lucas Moreau", timezone: "America/New_York", managerId: m.id });
  await makeTeam("Platform", [
    { employeeId: l.id, lead: true },
    { employeeId: u.id },
    { employeeId: z.id },
  ]);
  admin = await actorFor(a.id);
  manager = await actorFor(m.id);
  lead = await actorFor(l.id);
  mehta = await actorFor(u.id);
  ines = await actorFor(z.id);
  outsider = await actorFor(o.id);

  const day = await svc.createShiftTemplate(admin, { name: "Lahore day", timezone: PKT, startLocal: "09:00", endLocal: "18:00", workDays: [1, 2, 3, 4, 5], breakMinutes: 60, graceLateMinutes: 10, graceEarlyMinutes: 10 });
  const us = await svc.createShiftTemplate(admin, { name: "US overlap", timezone: "America/New_York", startLocal: "09:00", endLocal: "17:00", workDays: [1, 2, 3, 4, 5], breakMinutes: 30, graceLateMinutes: 10, graceEarlyMinutes: 10 });
  dayShiftId = day.id;
  usShiftId = us.id;
  expect(day.isDefault).toBe(true);
  expect(us.isDefault).toBe(false);
});

afterAll(async () => {
  await t?.drop();
});

describe("clock in / out, breaks and presence (ATT-01, ATT-02, PRES-03)", () => {
  it("is one click, idempotent on double click, and attributes the shift's work date", async () => {
    const at = pkt("2026-11-23", "09:14");
    const [a, b] = await Promise.all([
      svc.clockIn(mehta, { mode: "office", source: "header" }, at),
      svc.clockIn(mehta, { mode: "office", source: "dashboard" }, new Date(at.getTime() + 300)),
    ]);
    expect(a.session.id).toBe(b.session.id);
    expect([a.alreadyOpen, b.alreadyOpen].filter(Boolean)).toHaveLength(1);
    expect(a.session.workDate).toBe("2026-11-23");
    expect(a.session.flags).toEqual({ lateMinutes: 14 });
    expect(a.session.shiftTemplateId).toBe(dayShiftId);
    const { db } = dbmod;
    const open = await db.select().from(schema.attendanceSessions).where(and(eq(schema.attendanceSessions.employeeId, mehta.employeeId), eq(schema.attendanceSessions.status, "open")));
    expect(open).toHaveLength(1);
    const p = await presence.computePresence(db, [mehta.employeeId], new Date(at.getTime() + 1000));
    expect(p.get(mehta.employeeId)?.status).toBe("available");
  });

  it("moves presence to Prayer break and back, then Off for the day on clock-out; breaks are excluded", async () => {
    const { db } = dbmod;
    await svc.startBreak(mehta, { kind: "prayer", source: "palette" }, pkt("2026-11-23", "13:00"));
    expect((await presence.computePresence(db, [mehta.employeeId], pkt("2026-11-23", "13:05"))).get(mehta.employeeId)?.status).toBe("prayer");
    expect(await failure(svc.startBreak(mehta, { kind: "lunch", source: "palette" }, pkt("2026-11-23", "13:06")))).toMatch(/already on a break/);
    const ended = await svc.endBreak(mehta, { source: "palette" }, pkt("2026-11-23", "13:20"));
    expect(ended.minutes).toBe(20);
    expect((await presence.computePresence(db, [mehta.employeeId], pkt("2026-11-23", "13:21"))).get(mehta.employeeId)?.status).toBe("available");
    await svc.startBreak(mehta, { kind: "lunch", source: "attendance_page" }, pkt("2026-11-23", "14:00"));
    // Clock-out ends the open lunch at the clock-out instant.
    const out = await svc.clockOut(mehta, { source: "header" }, pkt("2026-11-23", "17:40"));
    expect(out.session.status).toBe("closed");
    expect(out.session.breakMinutes).toBe(20 + 220);
    // Either concurrent click may win the clock-in (the second is 300 ms later), so whole
    // worked minutes can floor to one less.
    const expectedWorked = 17 * 60 + 40 - (9 * 60 + 14) - 240;
    expect([expectedWorked - 1, expectedWorked]).toContain(out.session.workedMinutes);
    expect(out.session.flags).toEqual({ lateMinutes: 14, earlyMinutes: 20 });
    const p = (await presence.computePresence(db, [mehta.employeeId], pkt("2026-11-23", "17:41"))).get(mehta.employeeId);
    expect(p?.status).toBe("off");
    const kinds = (await db.select().from(schema.attendanceEvents).where(eq(schema.attendanceEvents.employeeId, mehta.employeeId))).map((e) => e.kind);
    expect(kinds).toEqual(["clock_in", "break_start", "break_end", "break_start", "break_end", "clock_out"]);
    const second = await svc.clockOut(mehta, { source: "header" }, pkt("2026-11-23", "17:41"));
    expect(second.alreadyClosed).toBe(true);
    expect(await failure(svc.clockOut(mehta, { source: "header" }, pkt("2026-11-23", "18:30")))).toMatch(/not clocked in/);
  });

  it("refuses to clock in during read-only view-as", async () => {
    expect(await failure(svc.clockIn({ ...mehta, readOnly: true }, { source: "header" }))).toMatch(/READ_ONLY/);
  });

  it("credits a PKT evening on a US-anchored shift to the New York date, DST-correct", async () => {
    await svc.assignShift(admin, { employeeIds: [ines.employeeId], shiftTemplateId: usShiftId, effectiveFrom: "2027-03-01" });
    // Mon 15 Mar 2027 (EDT): shift starts 18:00 PKT. 19:05 PKT is 65 minutes late.
    const r = await svc.clockIn(ines, { mode: "remote", source: "header" }, pkt("2027-03-15", "19:05"));
    expect(r.session.workDate).toBe("2027-03-15");
    expect(r.session.shiftTemplateId).toBe(usShiftId);
    expect(r.session.flags.lateMinutes).toBe(65);
    const out = await svc.clockOut(ines, { source: "header" }, pkt("2027-03-16", "02:00"));
    expect(out.session.workDate).toBe("2027-03-15");
    expect(out.session.flags.earlyMinutes).toBeUndefined();
  });
});

describe("append-only ledger and immutable sessions (PITFALLS D3)", () => {
  it("blocks UPDATE/DELETE of events and edits of recorded session facts", async () => {
    const { db } = dbmod;
    const [ev] = await db.select().from(schema.attendanceEvents).limit(1);
    expect(await failure(db.update(schema.attendanceEvents).set({ at: new Date() }).where(eq(schema.attendanceEvents.id, ev.id)))).toMatch(/append-only/);
    expect(await failure(db.delete(schema.attendanceEvents).where(eq(schema.attendanceEvents.id, ev.id)))).toMatch(/append-only/);
    const [s] = await db.select().from(schema.attendanceSessions).where(eq(schema.attendanceSessions.employeeId, mehta.employeeId));
    expect(await failure(db.update(schema.attendanceSessions).set({ clockInAt: new Date() }).where(eq(schema.attendanceSessions.id, s.id)))).toMatch(/immutable/);
    expect(await failure(db.update(schema.attendanceSessions).set({ clockOutAt: new Date() }).where(eq(schema.attendanceSessions.id, s.id)))).toMatch(/immutable/);
    expect(await failure(db.update(schema.attendanceSessions).set({ status: "open" }).where(eq(schema.attendanceSessions.id, s.id)))).toMatch(/reopened/);
    expect(await failure(db.delete(schema.attendanceSessions).where(eq(schema.attendanceSessions.id, s.id)))).toMatch(/never deleted/);
  });
});

describe("missing clock-out, reminders and corrections (ATT-04, ATT-05)", () => {
  let incompleteId: string;

  it("reminds after the shift and closes as incomplete after +4h, without inventing an end time", async () => {
    const { db } = dbmod;
    const { notifications } = await import("@/platform/notifications/schema");
    await svc.clockIn(mehta, { mode: "remote", source: "header" }, pkt("2026-11-24", "08:58"));
    expect(await svc.sweepOpenSessions(pkt("2026-11-24", "18:10"))).toEqual({ reminded: 0, flagged: 0 });
    expect(await svc.sweepOpenSessions(pkt("2026-11-24", "18:45"))).toEqual({ reminded: 1, flagged: 0 });
    expect(await svc.sweepOpenSessions(pkt("2026-11-24", "18:55"))).toEqual({ reminded: 0, flagged: 0 });
    expect(await svc.sweepOpenSessions(pkt("2026-11-24", "22:30"))).toEqual({ reminded: 0, flagged: 1 });
    const [s] = await db.select().from(schema.attendanceSessions).where(and(eq(schema.attendanceSessions.employeeId, mehta.employeeId), eq(schema.attendanceSessions.workDate, "2026-11-24")));
    expect(s.status).toBe("incomplete");
    expect(s.clockOutAt).toBeNull();
    expect(s.flags.missingClockOut).toBe(true);
    incompleteId = s.id;
    const mine = await db.select().from(notifications).where(eq(notifications.recipientId, mehta.employeeId));
    expect(mine.map((n) => n.type).sort()).toEqual(["attendance.clockout.missing", "attendance.clockout.reminder"]);
    // The next clock-in works normally.
    const next = await svc.clockIn(mehta, { source: "header" }, pkt("2026-11-25", "09:01"));
    expect(next.alreadyOpen).toBe(false);
    await svc.clockOut(mehta, { source: "header" }, pkt("2026-11-25", "18:02"));
  });

  it("routes a correction to the team lead; approval creates a new session and keeps the original", async () => {
    const { db } = dbmod;
    const c = await svc.requestCorrection(
      mehta,
      { sessionId: incompleteId, date: "2026-11-24", clockIn: "08:58", clockOut: "18:05", breakMinutes: 45, workMode: "remote", reason: "Forgot to clock out after the Atlas release call." },
      pkt("2026-11-26", "10:00"),
    );
    expect(c.status).toBe("pending");
    expect(c.workDate).toBe("2026-11-24");
    expect(await failure(svc.requestCorrection(mehta, { sessionId: incompleteId, date: "2026-11-24", clockIn: "09:00", clockOut: "18:00", breakMinutes: 0, workMode: "remote", reason: "Second try at the same thing" }, pkt("2026-11-26", "10:01")))).toMatch(/already a pending correction/);

    // Not an approver / own request.
    expect(await failure(svc.decideCorrection(ines, { correctionId: c.id, decision: "approved" }))).toMatch(/not an approver/);
    expect(await failure(svc.decideCorrection(mehta, { correctionId: c.id, decision: "approved" }))).toMatch(/not an approver|own request/);

    const detail = await svc.getCorrection(lead, c.id);
    expect(detail.canDecide).toBe(true);
    expect(detail.steps.map((s) => s.label)).toEqual(["Team Lead", "Manager"]);
    expect((await svc.listTeamPendingCorrections(lead)).map((x) => x.id)).toContain(c.id);
    expect((await svc.listTeamPendingCorrections(manager)).map((x) => x.id)).not.toContain(c.id);
    const step1 = await svc.decideCorrection(lead, { correctionId: c.id, decision: "approved", comment: "Confirmed in standup" });
    expect(step1.status).toBe("pending");
    expect((await svc.listTeamPendingCorrections(lead)).map((x) => x.id)).not.toContain(c.id);
    expect((await svc.listTeamPendingCorrections(manager)).map((x) => x.id)).toContain(c.id);
    const step2 = await svc.decideCorrection(manager, { correctionId: c.id, decision: "approved" });
    expect(step2.status).toBe("approved");

    const [orig] = await db.select().from(schema.attendanceSessions).where(eq(schema.attendanceSessions.id, incompleteId));
    expect(orig.status).toBe("superseded");
    expect(orig.clockOutAt).toBeNull();
    const [fixed] = await db.select().from(schema.attendanceSessions).where(eq(schema.attendanceSessions.supersedesId, incompleteId));
    expect(fixed.source).toBe("correction");
    expect(fixed.workedMinutes).toBe(9 * 60 + 7 - 45);
    expect(orig.supersededById).toBe(fixed.id);

    const sheet = await svc.getTimesheet(mehta, { from: "2026-11-23", to: "2026-11-29" }, pkt("2026-11-30", "10:00"));
    const day = sheet.days.find((d) => d.date === "2026-11-24")!;
    expect(day.sessions.map((s) => s.status).sort()).toEqual(["closed", "superseded"]);
    expect(day.workedMinutes).toBe(fixed.workedMinutes);
    expect(day.missingClockOut).toBe(false);
  });

  it("adds a never-recorded day, rejects overlaps, and requires a rejection comment", async () => {
    expect(
      await failure(svc.requestCorrection(mehta, { date: "2026-11-25", clockIn: "10:00", clockOut: "12:00", breakMinutes: 0, workMode: "office", reason: "Overlapping on purpose" }, pkt("2026-11-26", "10:00"))),
    ).toMatch(/overlap/);
    expect(
      await failure(svc.requestCorrection(mehta, { date: "2026-11-27", clockIn: "09:00", clockOut: "18:00", breakMinutes: 0, workMode: "office", reason: "Future day" }, pkt("2026-11-26", "10:00"))),
    ).toMatch(/future/);
    const c = await svc.requestCorrection(mehta, { date: "2026-11-26", clockIn: "21:00", clockOut: "01:30", breakMinutes: 15, workMode: "remote", reason: "Late deploy for Atlas, phone died" }, pkt("2026-11-27", "09:00"));
    expect(c.workDate).toBe("2026-11-26");
    expect(c.requestedClockOutAt.getTime() - c.requestedClockInAt.getTime()).toBe(4.5 * 3_600_000);
    expect(await failure(svc.decideCorrection(lead, { correctionId: c.id, decision: "rejected" }))).toMatch(/comment/i);
    const r = await svc.decideCorrection(lead, { correctionId: c.id, decision: "rejected", comment: "Deploy was moved to Friday; please check the date." });
    expect(r.status).toBe("rejected");
    const mine = await svc.listMyCorrections(mehta);
    expect(mine.find((x) => x.id === c.id)?.status).toBe("rejected");
  });

  it("lets the requester withdraw a pending correction", async () => {
    const c = await svc.requestCorrection(mehta, { date: "2026-11-20", clockIn: "09:00", clockOut: "17:00", breakMinutes: 30, workMode: "office", reason: "Was in the office, badge reader down" }, pkt("2026-11-27", "09:00"));
    expect(await failure(svc.cancelCorrection(ines, c.id))).toMatch(/not found/i);
    await svc.cancelCorrection(mehta, c.id);
    expect((await svc.listMyCorrections(mehta)).find((x) => x.id === c.id)?.status).toBe("cancelled");
  });
});

describe("timesheets, scope and export (ATT-06, ATT-07)", () => {
  it("lets employees read only their own timesheet (denials audited)", async () => {
    const { db } = dbmod;
    const { auditLog } = await import("@/platform/audit/schema");
    expect(await failure(svc.getTimesheet(ines, { employeeId: mehta.employeeId, from: "2026-11-23", to: "2026-11-29" }))).toMatch(/your team/);
    const denied = await db.select().from(auditLog).where(and(eq(auditLog.action, "attendance.timesheet.view"), eq(auditLog.outcome, "denied")));
    expect(denied.length).toBeGreaterThan(0);
    expect(await failure(svc.getTeamTimesheet(ines, { from: "2026-11-23", to: "2026-11-29" }))).toMatch(/permission/);
  });

  it("scopes a team lead to their team and a manager to the org", async () => {
    const leadRows = await svc.getTeamTimesheet(lead, { from: "2026-11-23", to: "2026-11-29" }, pkt("2026-11-30", "10:00"));
    const ids = leadRows.map((r) => r.employeeId);
    expect(ids).toContain(mehta.employeeId);
    expect(ids).toContain(ines.employeeId);
    expect(ids).not.toContain(outsider.employeeId);
    const u = leadRows.find((r) => r.employeeId === mehta.employeeId)!;
    expect(u.daysWorked).toBe(3);
    expect(u.lateCount).toBe(1);
    expect(await failure(svc.getTimesheet(lead, { employeeId: outsider.employeeId, from: "2026-11-23", to: "2026-11-29" }))).toMatch(/your team/);
    const mgrIds = (await svc.getTeamTimesheet(manager, { from: "2026-11-23", to: "2026-11-29" })).map((r) => r.employeeId);
    expect(mgrIds).toContain(outsider.employeeId);
  });

  it("exports CSV with superseded originals marked, and audits the export", async () => {
    const { db } = dbmod;
    const { auditLog } = await import("@/platform/audit/schema");
    const out = await svc.exportTeamTimesheetCsv(lead, { from: "2026-11-23", to: "2026-11-29", detail: true });
    const lines = out.csv.trim().split("\r\n");
    expect(lines[0]).toMatch(/^Employee code,Name,Work date/);
    expect(out.csv).toMatch(/superseded/);
    expect(out.csv).toMatch(/correction/);
    const summary = await svc.exportTeamTimesheetCsv(lead, { from: "2026-11-23", to: "2026-11-29" });
    expect(summary.rows).toBeGreaterThanOrEqual(3);
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "attendance.timesheet.export"));
    expect(audits).toHaveLength(2);
  });

  it("lists who is working now with live state", async () => {
    const now = pkt("2026-12-01", "11:00");
    await svc.clockIn(ines, { mode: "remote", source: "header" }, pkt("2026-12-01", "10:00")).catch(() => undefined);
    await svc.clockIn(mehta, { mode: "office", source: "header" }, pkt("2026-12-01", "09:03"));
    await svc.startBreak(mehta, { kind: "break", source: "header" }, pkt("2026-12-01", "10:45"));
    const rows = await svc.getWorkingNow(lead, {}, now);
    const u = rows.find((r) => r.employeeId === mehta.employeeId)!;
    expect(u.state).toBe("on_break");
    expect(u.workedMinutes).toBe(117 - 15);
    expect(await failure(svc.getWorkingNow(mehta))).toMatch(/permission/);
    await svc.endBreak(mehta, { source: "header" }, pkt("2026-12-01", "11:00"));
    await svc.clockOut(mehta, { source: "header" }, pkt("2026-12-01", "18:00"));
  });
});

describe("shift templates (ATT-03)", () => {
  it("is admin-only, validates zones, and splits assignments by date", async () => {
    expect(await failure(svc.createShiftTemplate(mehta, { name: "Mine", timezone: PKT, startLocal: "09:00", endLocal: "17:00", workDays: [1], breakMinutes: 0, graceLateMinutes: 0, graceEarlyMinutes: 0 }))).toMatch(/Only admins/);
    expect(await failure(svc.createShiftTemplate(admin, { name: "Bad zone", timezone: "Mars/Olympus", startLocal: "09:00", endLocal: "17:00", workDays: [1], breakMinutes: 0, graceLateMinutes: 0, graceEarlyMinutes: 0 }))).toMatch(/fix the highlighted/);
    const night = await svc.createShiftTemplate(admin, { name: "PKT night", timezone: PKT, startLocal: "21:00", endLocal: "06:00", workDays: [1, 2, 3, 4, 5], breakMinutes: 60, graceLateMinutes: 10, graceEarlyMinutes: 10 });
    await svc.assignShift(admin, { employeeIds: [mehta.employeeId], shiftTemplateId: night.id, effectiveFrom: "2026-12-07" });
    await svc.assignShift(admin, { employeeIds: [mehta.employeeId], shiftTemplateId: usShiftId, effectiveFrom: "2026-12-14" });
    const { db } = dbmod;
    const rows = await db.select().from(schema.shiftAssignments).where(eq(schema.shiftAssignments.employeeId, mehta.employeeId));
    expect(rows.map((r) => [r.shiftTemplateId === night.id ? "night" : "us", r.effectiveFrom, r.effectiveTo]).sort()).toEqual([
      ["night", "2026-12-07", "2026-12-13"],
      ["us", "2026-12-14", null],
    ]);
    // Night shift: a 00:40 punch on Tue 8 Dec belongs to Mon 7 Dec.
    const r = await svc.clockIn(mehta, { source: "header" }, pkt("2026-12-08", "00:40"));
    expect(r.session.workDate).toBe("2026-12-07");
    expect(r.session.flags.lateMinutes).toBe(220);
    await svc.clockOut(mehta, { source: "header" }, pkt("2026-12-08", "06:00"));
    expect(await failure(svc.archiveShiftTemplate(admin, night.id, pkt("2026-12-10", "10:00")))).toMatch(/still assigned/);
    expect(await failure(svc.archiveShiftTemplate(admin, dayShiftId))).toMatch(/default/);
  });
});

describe("presence (PRES-01..03)", () => {
  it("sets a status with message and expiry, then reverts on expiry with history", async () => {
    const { db } = dbmod;
    const now = new Date();
    const p = await presence.setStatus(ines, { status: "focus", message: "Shipping the invoice export", expiry: "30m" }, now);
    expect(p.status).toBe("focus");
    expect(p.message).toBe("Shipping the invoice export");
    expect(await failure(presence.setStatus(ines, { status: "on_leave", expiry: "never" }))).toMatch(/listed statuses/);
    expect(await failure(presence.setStatus(ines, { status: "away", message: "x".repeat(101), expiry: "never" }))).toMatch(/100 characters/);
    const later = new Date(now.getTime() + 31 * 60_000);
    expect(await presence.expireStatuses(later)).toBe(1);
    const after = (await presence.computePresence(db, [ines.employeeId], later)).get(ines.employeeId)!;
    expect(after.status).not.toBe("focus");
    const history = await db.select().from(pschema.presenceEvents).where(eq(pschema.presenceEvents.employeeId, ines.employeeId));
    expect(history.some((h) => h.reason === "expired")).toBe(true);
    expect(await failure(db.delete(pschema.presenceEvents).where(eq(pschema.presenceEvents.employeeId, ines.employeeId)))).toMatch(/append-only/);
  });

  it("shows On leave via the LEAVE hook, idempotently, and clears it on cancel", async () => {
    const { db } = dbmod;
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await db.transaction((tx) => presence.markOnLeave(tx, { employeeId: outsider.employeeId, fromDate: from, toDate: to, label: "Annual leave", refId: "leave-req-1" }));
    await db.transaction((tx) => presence.markOnLeave(tx, { employeeId: outsider.employeeId, fromDate: from, toDate: to, label: "Annual leave", refId: "leave-req-1" }));
    const windows = await db.select().from(pschema.presenceLeaveWindows).where(eq(pschema.presenceLeaveWindows.employeeId, outsider.employeeId));
    expect(windows).toHaveLength(1);
    const map = await presence.getPresenceMap(mehta, [outsider.employeeId]);
    expect(map.get(outsider.employeeId)).toMatchObject({ status: "on_leave", message: "Annual leave" });
    expect(today >= from).toBe(true);
    await presence.clearLeave(db, { refId: "leave-req-1" });
    expect((await presence.getPresenceMap(mehta, [outsider.employeeId])).get(outsider.employeeId)?.status).not.toBe("on_leave");
  });

  it("break start overrides a manual status; clock-in keeps a status set earlier the same day", async () => {
    const { db } = dbmod;
    const now = new Date();
    await presence.setStatus(mehta, { status: "in_meeting", message: "Client call", expiry: "2h" }, now);
    await svc.clockIn(mehta, { source: "header" }, new Date(now.getTime() + 1000));
    expect((await presence.computePresence(db, [mehta.employeeId], new Date(now.getTime() + 2000))).get(mehta.employeeId)?.status).toBe("in_meeting");
    await svc.startBreak(mehta, { kind: "lunch", source: "header" }, new Date(now.getTime() + 3000));
    expect((await presence.computePresence(db, [mehta.employeeId], new Date(now.getTime() + 4000))).get(mehta.employeeId)?.status).toBe("lunch");
    await svc.clockOut(mehta, { source: "header" }, new Date(now.getTime() + 60_000));
    expect((await presence.computePresence(db, [mehta.employeeId], new Date(now.getTime() + 61_000))).get(mehta.employeeId)?.status).toBe("off");
  });
});
