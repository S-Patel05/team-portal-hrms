/**
 * Regression tests for the time-and-leave review of attendance (real Postgres):
 * off-shift clock-ins after the shift ended, live break minutes in team views, split days,
 * and overlapping "add a session" corrections.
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
let schema: typeof import("./schema");
let dbmod: typeof import("@/platform/db/client");

let admin: Actor;
let manager: Actor;
let lead: Actor;
let evening: Actor;
let usHours: Actor;
let lunch: Actor;
let split: Actor;
let fixer: Actor;
let usShiftId: string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error;
    return `${err.name} ${err.message}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  schema = await import("./schema");
  dbmod = await import("@/platform/db/client");
  const a = await makeEmployee({ role: "admin", name: "Nora Castillo" });
  const m = await makeEmployee({ role: "manager", name: "Tobias Brandt" });
  const l = await makeEmployee({ role: "team_lead", name: "Leah Fischer", managerId: m.id });
  const e1 = await makeEmployee({ name: "Evening Caller", managerId: l.id });
  const e2 = await makeEmployee({ name: "Sam T", managerId: l.id });
  const e3 = await makeEmployee({ name: "Lunch Taker", managerId: l.id });
  const e4 = await makeEmployee({ name: "Errand Runner", managerId: l.id });
  const e5 = await makeEmployee({ name: "Night Fixer", managerId: l.id });
  await makeTeam("Platform", [{ employeeId: l.id, lead: true }, ...[e1, e2, e3, e4, e5].map((e) => ({ employeeId: e.id }))]);
  admin = await actorFor(a.id);
  manager = await actorFor(m.id);
  lead = await actorFor(l.id);
  evening = await actorFor(e1.id);
  usHours = await actorFor(e2.id);
  lunch = await actorFor(e3.id);
  split = await actorFor(e4.id);
  fixer = await actorFor(e5.id);
  await svc.createShiftTemplate(admin, { name: "PK day", timezone: PKT, startLocal: "09:00", endLocal: "18:00", workDays: [1, 2, 3, 4, 5], breakMinutes: 60, graceLateMinutes: 10, graceEarlyMinutes: 10 });
  const us = await svc.createShiftTemplate(admin, { name: "US Eastern hours", timezone: "America/New_York", startLocal: "09:00", endLocal: "17:00", workDays: [1, 2, 3, 4, 5], breakMinutes: 30, graceLateMinutes: 10, graceEarlyMinutes: 10 });
  usShiftId = us.id;
});

afterAll(async () => {
  await t?.drop();
});

describe("clock-in after the shift ended (off-shift work)", () => {
  it("keeps a 22:30 PKT session on a PK day shift open, not late, and lets the person clock out", async () => {
    const r = await svc.clockIn(evening, { source: "header" }, pkt("2027-03-25", "22:30"));
    expect(r.session.workDate).toBe("2027-03-25");
    expect(r.session.flags).toEqual({ offShift: true });
    expect(r.session.flags.lateMinutes).toBeUndefined();
    expect(r.session.shiftEndAt).toBeNull();
    expect(await svc.sweepOpenSessions(pkt("2027-03-25", "22:40"))).toEqual({ reminded: 0, flagged: 0 });
    // Still fine hours later (open-time policy: remind after 10h, flag after 16h).
    expect(await svc.sweepOpenSessions(pkt("2027-03-26", "02:30"))).toEqual({ reminded: 0, flagged: 0 });
    const out = await svc.clockOut(evening, { source: "header" }, pkt("2027-03-25", "23:00"));
    expect(out.closedIncomplete).toBeUndefined();
    expect(out.session.status).toBe("closed");
    expect(out.session.workedMinutes).toBe(30);
    expect(out.session.flags).toEqual({ offShift: true });
  });

  it("files a mid-morning PKT clock-in on a US-hours shift under today's New York date and does not auto-close it", async () => {
    await svc.assignShift(admin, { employeeIds: [usHours.employeeId], shiftTemplateId: usShiftId, effectiveFrom: "2026-11-01" });
    // 10:15 PKT on Tue 24 Nov = 00:15 EST on 24 Nov, 7h15m after the 23 Nov shift ended.
    const r = await svc.clockIn(usHours, { source: "dashboard" }, pkt("2026-11-24", "10:15"));
    expect(r.session.workDate).toBe("2026-11-24");
    expect(r.session.flags.lateMinutes).toBeUndefined();
    expect(r.session.flags.offShift).toBe(true);
    expect(await svc.sweepOpenSessions(pkt("2026-11-24", "10:30"))).toEqual({ reminded: 0, flagged: 0 });
    const out = await svc.clockOut(usHours, { source: "dashboard" }, pkt("2026-11-24", "12:15"));
    expect(out.session.status).toBe("closed");
    expect(out.session.flags).toEqual({ offShift: true });
    // The real shift later the same New York day is judged on its own (19:05 PKT = 09:05 EST).
    const shift = await svc.clockIn(usHours, { source: "dashboard" }, pkt("2026-11-24", "19:25"));
    expect(shift.session.workDate).toBe("2026-11-24");
    expect(shift.session.flags).toEqual({ lateMinutes: 25 });
    await svc.clockOut(usHours, { source: "dashboard" }, pkt("2026-11-25", "03:00"));
  });
});

describe("finished breaks inside an open session (ATT-02)", () => {
  it("excludes them from worked time in own timesheet, team timesheet, CSV and Working now", async () => {
    // Mon 5 Apr 2027: clock in 09:00, lunch 13:00–14:00, still clocked in at 15:00.
    await svc.clockIn(lunch, { mode: "office", source: "header" }, pkt("2027-04-05", "09:00"));
    await svc.startBreak(lunch, { kind: "lunch", source: "header" }, pkt("2027-04-05", "13:00"));
    await svc.endBreak(lunch, { source: "header" }, pkt("2027-04-05", "14:00"));
    const now = pkt("2027-04-05", "15:00");
    const own = await svc.getTimesheet(lunch, { from: "2027-04-05", to: "2027-04-05" }, now);
    expect(own.totals.workedMinutes).toBe(300);
    const team = await svc.getTeamTimesheet(lead, { from: "2027-04-05", to: "2027-04-05" }, now);
    expect(team.find((r) => r.employeeId === lunch.employeeId)?.workedMinutes).toBe(300);
    const csv = await svc.exportTeamTimesheetCsv(lead, { from: "2027-04-05", to: "2027-04-05" }, now);
    const row = csv.csv.split("\r\n").find((l) => l.includes("Lunch Taker"))!;
    expect(row.split(",")[5]).toBe("5.00");
    const board = await svc.getWorkingNow(lead, {}, now);
    expect(board.find((r) => r.employeeId === lunch.employeeId)?.workedMinutes).toBe(300);
    // A second break that is still running counts too.
    await svc.startBreak(lunch, { kind: "break", source: "header" }, pkt("2027-04-05", "15:00"));
    const later = pkt("2027-04-05", "15:20");
    expect((await svc.getWorkingNow(lead, {}, later)).find((r) => r.employeeId === lunch.employeeId)?.workedMinutes).toBe(300);
    expect((await svc.getTeamTimesheet(lead, { from: "2027-04-05", to: "2027-04-05" }, later)).find((r) => r.employeeId === lunch.employeeId)?.workedMinutes).toBe(300);
    await svc.clockOut(lunch, { source: "header" }, pkt("2027-04-05", "18:00"));
  });
});

describe("split days (ATT-04)", () => {
  it("does not flag a 09:00–13:00 + 14:00–18:00 day as late or early", async () => {
    await svc.clockIn(split, { source: "header" }, pkt("2027-03-29", "09:00"));
    const first = await svc.clockOut(split, { source: "header" }, pkt("2027-03-29", "13:00"));
    // Alone, the first session is an early departure…
    expect(first.session.flags.earlyMinutes).toBe(300);
    const second = await svc.clockIn(split, { source: "header" }, pkt("2027-03-29", "14:00"));
    // …but a second session the same work date is never late, and clears the early flag.
    expect(second.session.flags.lateMinutes).toBeUndefined();
    await svc.clockOut(split, { source: "header" }, pkt("2027-03-29", "18:00"));
    const { db } = dbmod;
    const rows = await db.select().from(schema.attendanceSessions).where(and(eq(schema.attendanceSessions.employeeId, split.employeeId), eq(schema.attendanceSessions.workDate, "2027-03-29")));
    expect(rows.map((r) => r.flags)).toEqual([{}, {}]);
    const sheet = await svc.getTimesheet(split, { from: "2027-03-29", to: "2027-03-29" }, pkt("2027-03-30", "10:00"));
    expect(sheet.days[0].late).toBe(false);
    expect(sheet.days[0].early).toBe(false);
    expect(sheet.totals.lateCount).toBe(0);
    expect(sheet.totals.earlyCount).toBe(0);
    expect(sheet.totals.workedMinutes).toBe(480);
  });

  it("still flags a real early departure on the last session of a split day", async () => {
    await svc.clockIn(split, { source: "header" }, pkt("2027-03-30", "09:00"));
    await svc.clockOut(split, { source: "header" }, pkt("2027-03-30", "12:00"));
    await svc.clockIn(split, { source: "header" }, pkt("2027-03-30", "13:00"));
    const last = await svc.clockOut(split, { source: "header" }, pkt("2027-03-30", "16:00"));
    expect(last.session.flags.earlyMinutes).toBe(120);
    const sheet = await svc.getTimesheet(split, { from: "2027-03-30", to: "2027-03-30" }, pkt("2027-03-31", "10:00"));
    expect(sheet.totals.earlyCount).toBe(1);
    expect(sheet.totals.lateCount).toBe(0);
  });
});

describe("overlapping 'add a session' corrections (ATT-05)", () => {
  it("refuses a second pending request over the same hours", async () => {
    const now = pkt("2027-03-24", "10:00");
    await svc.requestCorrection(fixer, { date: "2027-03-23", clockIn: "19:00", clockOut: "23:00", breakMinutes: 0, workMode: "remote", reason: "Release call, forgot to clock in" }, now);
    expect(
      await failure(svc.requestCorrection(fixer, { date: "2027-03-23", clockIn: "20:00", clockOut: "23:30", breakMinutes: 0, workMode: "remote", reason: "Resubmitting from another tab" }, now)),
    ).toMatch(/overlap a correction you already requested/);
    // Adjacent hours are fine.
    const adj = await svc.requestCorrection(fixer, { date: "2027-03-23", clockIn: "23:00", clockOut: "23:30", breakMinutes: 0, workMode: "remote", reason: "Wrap-up notes after the call" }, now);
    expect(adj.status).toBe("pending");
  });

  it("re-checks overlap at approval, so the same hours are never counted twice", async () => {
    const now = pkt("2027-03-24", "11:00");
    const c = await svc.requestCorrection(fixer, { date: "2027-03-22", clockIn: "19:00", clockOut: "23:00", breakMinutes: 0, workMode: "remote", reason: "Forgot to clock in for the demo" }, now);
    // Meanwhile the same evening was recorded another way (here: a real clock-in/out).
    await svc.clockIn(fixer, { source: "header" }, pkt("2027-03-22", "20:00"));
    await svc.clockOut(fixer, { source: "header" }, pkt("2027-03-22", "23:30"));
    await svc.decideCorrection(lead, { correctionId: c.id, decision: "approved" });
    expect(await failure(svc.decideCorrection(manager, { correctionId: c.id, decision: "approved" }))).toMatch(/overlap another recorded session/);
    const sheet = await svc.getTimesheet(fixer, { from: "2027-03-22", to: "2027-03-22" }, pkt("2027-03-24", "12:00"));
    expect(sheet.totals.workedMinutes).toBe(210);
  });
});

describe("presence for large boards", () => {
  it("answers for more than 500 people in chunks instead of failing", async () => {
    const presence = await import("@/modules/presence/service");
    const { newId } = await import("@/platform/ids");
    const ids = [lunch.employeeId, ...Array.from({ length: 1100 }, () => newId())];
    expect(await failure(presence.getPresenceMap(lead, ids))).toMatch(/at most 500/);
    const map = await presence.getPresenceMapAll(lead, ids);
    expect(map.has(lunch.employeeId)).toBe(true);
  });
});

describe("presence for multi-day leave with half days (PRES-03)", () => {
  it("keeps a half first day as a half day, so clocking in shows Available", async () => {
    const { leaveWindowsFor } = await import("@/modules/presence/jobs");
    const presence = await import("@/modules/presence/service");
    const windows = leaveWindowsFor("req-half-1", "2026-12-07", "2026-12-09", false, [
      { date: "2026-12-07", portion: "second_half" },
      { date: "2026-12-08", portion: "full" },
      { date: "2026-12-09", portion: "full" },
    ]);
    expect(windows).toEqual([
      { refId: "req-half-1#start", fromDate: "2026-12-07", toDate: "2026-12-07", halfDay: true },
      { refId: "req-half-1", fromDate: "2026-12-08", toDate: "2026-12-09", halfDay: false },
    ]);
    const { db } = dbmod;
    await db.transaction(async (tx) => {
      for (const w of windows) await presence.markOnLeave(tx, { employeeId: split.employeeId, ...w, label: "Annual leave" }, pkt("2026-12-01", "10:00"));
    });
    await svc.clockIn(split, { source: "header" }, pkt("2026-12-07", "09:00"));
    expect((await presence.computePresence(db, [split.employeeId], pkt("2026-12-07", "10:30"))).get(split.employeeId)?.status).toBe("available");
    await svc.clockOut(split, { source: "header" }, pkt("2026-12-07", "13:00"));
    const tue = (await presence.computePresence(db, [split.employeeId], pkt("2026-12-08", "10:30"))).get(split.employeeId);
    expect(tue).toMatchObject({ status: "on_leave", message: "Annual leave" });
    // Cancelling the request clears every window it created.
    expect(await presence.clearLeave(db, { refId: "req-half-1" })).toBe(2);
    expect((await presence.computePresence(db, [split.employeeId], pkt("2026-12-08", "10:30"))).get(split.employeeId)?.status).not.toBe("on_leave");
  });
});
