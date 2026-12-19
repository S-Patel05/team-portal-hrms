/**
 * EOD expectations against real Postgres (review fixes, EOD-02/03): public holidays on the
 * person's own calendar are not working days (no Missing rows, no reminders, no missed-day
 * nags), the default team view judges each person on their OWN current work date, and
 * Super Admins who work on a team are expected to report (only the Owner is not).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

const PKT = "Asia/Karachi";

let t: TestDb;
let eod: typeof import("./service");
let time: typeof import("@/platform/time");
let lead: Actor;
let pk: Actor;
let us: Actor;
let ravi: Actor;
let ownerId: string;
let calendarId: string;

beforeAll(async () => {
  t = await createTestDb();
  eod = await import("./service");
  time = await import("@/platform/time");
  const { db } = await import("@/platform/db/client");
  const { holidayCalendars, holidays } = await import("@/modules/holidays/schema");
  const { companySettings } = await import("@/modules/settings/schema");
  const [cal] = await db.insert(holidayCalendars).values({ code: "PK", name: "Pakistan", countryNames: ["Pakistan"], isDefault: true }).returning();
  calendarId = cal.id;
  await db.insert(holidays).values({ calendarId, date: "2026-11-09", name: "Sato Day", kind: "public" });

  const l = await makeEmployee({ role: "team_lead", name: "Leah Fischer" });
  const a = await makeEmployee({ name: "Ivy A", managerId: l.id });
  const b = await makeEmployee({ name: "Sam T", timezone: "America/New_York", managerId: l.id });
  const e = await makeEmployee({ role: "super_admin", name: "Ravi M", managerId: l.id });
  const o = await makeEmployee({ role: "super_admin", name: "Morgan Hale" });
  await makeTeam("Platform", [{ employeeId: l.id, lead: true }, { employeeId: a.id }, { employeeId: b.id }, { employeeId: e.id }, { employeeId: o.id }]);
  ownerId = o.id;
  await db
    .insert(companySettings)
    .values({ id: "company", name: "Example Co", legalName: "Example Co LLC", contact: {} as never, ownerEmployeeId: o.id })
    .onConflictDoUpdate({ target: companySettings.id, set: { ownerEmployeeId: o.id } });
  [lead, pk, us, ravi] = await Promise.all([actorFor(l.id), actorFor(a.id), actorFor(b.id), actorFor(e.id)]);
});

afterAll(async () => {
  await t?.drop();
});

describe("public holidays (EOD-02/03)", () => {
  it("shows nobody as Missing on a public holiday and labels the holiday", async () => {
    const day = await eod.teamDay(lead, { date: "2026-11-09" });
    expect(day.summary.missing).toBe(0);
    const ivy = day.rows.find((r) => r.employee.id === pk.employeeId)!;
    expect(ivy.expected).toBe(false);
    expect(ivy.holiday).toBe("Sato Day");
    // A normal working day still expects reports.
    const tue = await eod.teamDay(lead, { date: "2026-11-10" });
    expect(tue.rows.find((r) => r.employee.id === pk.employeeId)?.expected).toBe(true);
  });

  it("sends no EOD reminder on a public holiday, and does on the next working day", async () => {
    const { db } = await import("@/platform/db/client");
    const { notifications } = await import("@/platform/notifications/schema");
    await eod.sendDueReminders(time.zonedInstant("2026-11-09", "17:45", PKT));
    const onHoliday = await db.select().from(notifications).where(and(eq(notifications.recipientId, pk.employeeId), eq(notifications.dedupeKey, "eod-reminder:2026-11-09")));
    expect(onHoliday).toHaveLength(0);
    await eod.sendDueReminders(time.zonedInstant("2026-11-10", "17:45", PKT));
    const nextDay = await db.select().from(notifications).where(and(eq(notifications.recipientId, pk.employeeId), eq(notifications.dedupeKey, "eod-reminder:2026-11-10")));
    expect(nextDay).toHaveLength(1);
  });

  it("does not list a holiday among the person's missed EODs", async () => {
    const { db } = await import("@/platform/db/client");
    const { holidayCalendars, holidays, employeeHolidayCalendars } = await import("@/modules/holidays/schema");
    const { addDaysToDate, isWorkingDay } = time;
    // Own person and calendar, so the holiday does not touch the other tests' dates.
    const h = await makeEmployee({ name: "Aisha K", managerId: lead.employeeId });
    const aisha = await actorFor(h.id);
    const [own] = await db.insert(holidayCalendars).values({ code: "PK2", name: "Pakistan (test)", countryNames: [] }).returning();
    await db.insert(employeeHolidayCalendars).values({ employeeId: h.id, calendarId: own.id });
    const cur = (await eod.myEodState(aisha)).workDate;
    const weekdays: string[] = [];
    for (let d = addDaysToDate(cur, -1); weekdays.length < 3; d = addDaysToDate(d, -1)) if (isWorkingDay(d)) weekdays.push(d);
    const [closer, middle, further] = weekdays;
    await db.insert(holidays).values({ calendarId: own.id, date: closer, name: "Test holiday", kind: "public" });
    // A first report on `further` makes later gaps count as missed.
    await eod.saveReport(aisha, { workDate: further, lines: [{ kind: "done", text: "Timesheet export review" }], minutesWorked: 420, submit: true });
    const s = await eod.myEodState(aisha);
    expect(s.missingRecent).not.toContain(closer);
    expect(s.missingRecent).toContain(middle);
  });
});

describe("default team view uses each person's own work date (EOD-03)", () => {
  it("does not mark a PK day-shift person Missing in the morning, and shows a US-hours person's open report date", async () => {
    // Tue 24 Nov 2026, 10:17 PKT = 00:17 EST: the US-hours person is still on Mon 23 Nov.
    const now = time.zonedInstant("2026-11-24", "10:17", PKT);
    const day = await eod.teamDay(lead, {}, now);
    expect(day.mode).toBe("today");
    expect(day.date).toBe("2026-11-24");
    const ivy = day.rows.find((r) => r.employee.id === pk.employeeId)!;
    expect(ivy.workDate).toBe("2026-11-24");
    expect(ivy.expected).toBe(false);
    expect(ivy.dueFrom?.toISOString()).toBe(time.zonedInstant("2026-11-24", "17:30", PKT).toISOString());
    const sam = day.rows.find((r) => r.employee.id === us.employeeId)!;
    expect(sam.workDate).toBe("2026-11-23");
    expect(sam.expected).toBe(true);
    expect(day.summary.missing).toBe(day.rows.filter((r) => r.expected && !r.report).length);
    expect(day.summary.notDueYet).toBeGreaterThanOrEqual(1);
  });
});

describe("who is expected to report", () => {
  it("includes a Super Admin who works on the team and excludes only the Owner", async () => {
    const day = await eod.teamDay(lead, { date: "2026-11-10" });
    const ids = day.rows.map((r) => r.employee.id);
    expect(ids).toContain(ravi.employeeId);
    expect(ids).not.toContain(ownerId);
  });
});
