import "server-only";

/**
 * Module "attendance" service (Actor-first DAL). Every exported function takes `actor`
 * first and authorizes with `authorize()/can()`; list queries use `whereScoped()`.
 * Owner: ATTENDANCE.
 *
 * Public queries for other modules: `hoursForDay(actor, employeeId, date)` (EOD prefill),
 * `getMyDay(actor)` (dashboards), `getAttendanceSummary(actor, employeeId, from, to)`
 * (payroll review warnings).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { assertWritable, authorize, can, scopedEmployeeIds, whereScoped } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { audit } from "@/platform/audit";
import { createApprovalRequest, cancelApprovalRequest, decideApproval, defaultApprovalChain } from "@/platform/approvals";
import { approvalRequests, approvalSteps } from "@/platform/approvals/schema";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { addDaysToDate, formatDate, isValidTimeZone, localDate, localTime, monthRange, todayIn, zonedInstant, type IsoDate } from "@/platform/time";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import { applyAttendanceTransition } from "@/modules/presence/service";
import {
  attendanceBreaks,
  attendanceCorrections,
  attendanceEvents,
  attendanceSessions,
  shiftAssignments,
  shiftTemplates,
  type AttendanceSession,
  type AttendanceSource,
  type BreakKind,
  type ShiftTemplate,
  type WorkMode,
} from "./schema";
import {
  breaksFor,
  clockContext,
  closeIncomplete,
  findOverlappingPendingCorrection,
  findOverlappingSession,
  flagsForClosed,
  lockEmployee,
  openSessionFor,
  publishAttendance,
  refreshDayFlags,
  shiftForEmployeeOn,
  shiftsForEmployeesOn,
  templateById,
  toRule,
} from "./internal";
import { CORRECTION_APPROVAL_TYPE } from "./correction-apply";
import {
  breakMinutesWithin,
  buildTimesheet,
  isShiftDay,
  decimalHours,
  formatMinutes,
  openSessionState,
  toCsv,
  upcomingShiftMove,
  weekRange,
  windowFor,
  workDateForClockIn,
  workedMinutes,
  type TimesheetSession,
} from "./rules";
import { orgTimezone, orgToday } from "@/modules/settings/region";

// ------------------------------------------------------------------ helpers

async function employeeBasics(conn: DbOrTx, employeeId: string) {
  const [e] = await conn
    .select({ id: employees.id, name: employees.displayName, timezone: employees.timezone, workLocation: employees.workLocation, status: employees.status })
    .from(employees)
    .where(eq(employees.id, employeeId));
  if (!e) throw new NotFoundError("Employee not found.");
  return e;
}

function defaultModeFor(workLocation: string | null | undefined): WorkMode {
  return workLocation === "office" ? "office" : "remote";
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export interface ClockResult {
  session: AttendanceSession;
  /** Clock-in while already clocked in: the existing session is returned (idempotent). */
  alreadyOpen?: boolean;
  /** Clock-out while not clocked in, right after a clock-out (double click). */
  alreadyClosed?: boolean;
  /** The open session was too old to close with "now"; it was closed as incomplete. */
  closedIncomplete?: AttendanceSession | null;
}

// ------------------------------------------------------------------ clock in / out (ATT-01)

/**
 * Clock in. Idempotent: a second click (or another tab) returns the open session. A stale
 * open session (past the missing clock-out threshold) is closed as incomplete first — its
 * end time is never invented (D3).
 */
export async function clockIn(actor: Actor, input: { mode?: WorkMode | null; source: AttendanceSource }, now: Date = new Date()): Promise<ClockResult> {
  assertWritable(actor);
  authorize(actor, "attendance.self");
  const me = await employeeBasics(db, actor.employeeId);
  try {
    return await db.transaction(async (tx) => {
      await lockEmployee(tx, actor.employeeId);
      let closedIncomplete: AttendanceSession | null = null;
      const open = await openSessionFor(tx, actor.employeeId);
      if (open) {
        if (openSessionState(open, now) !== "flag") return { session: open, alreadyOpen: true };
        closedIncomplete = await closeIncomplete(tx, open, now, actor.employeeId, me.timezone);
      }
      const mode = input.mode ?? (await lastMode(tx, actor.employeeId)) ?? defaultModeFor(me.workLocation);
      const ctx = await clockContext(tx, actor.employeeId, me.timezone, now);
      // Off-shift work (after the closest shift ended, e.g. an evening US call) is never
      // late and carries no shift window: its forgotten clock-out is measured from when
      // it opened (D3), so it is not closed as incomplete minutes after it starts.
      const flags = flagsForClosed(ctx.rule, { workDate: ctx.workDate, clockInAt: now, flags: ctx.offShift ? { offShift: true } : {} }, null);
      const window = ctx.offShift ? null : ctx.window;
      const [inserted] = await tx
        .insert(attendanceSessions)
        .values({
          employeeId: actor.employeeId,
          workDate: ctx.workDate,
          shiftTemplateId: ctx.template?.id ?? null,
          timezone: ctx.timezone,
          shiftStartAt: window?.start ?? null,
          shiftEndAt: window?.end ?? null,
          clockInAt: now,
          workMode: mode,
          status: "open",
          flags,
          source: input.source,
        })
        .returning();
      // A second session on the same work date (split day) is never "late".
      const day = await refreshDayFlags(tx, actor.employeeId, ctx.workDate);
      const session = day.find((d) => d.id === inserted.id) ?? inserted;
      await tx.insert(attendanceEvents).values({ employeeId: actor.employeeId, sessionId: session.id, kind: "clock_in", at: now, workMode: mode, source: input.source, actorEmployeeId: actor.employeeId });
      await applyAttendanceTransition(tx, actor.employeeId, me.timezone, { kind: "clock_in" }, actor.employeeId, now);
      await publishAttendance(tx, actor.employeeId, session.id);
      return { session, alreadyOpen: false, closedIncomplete };
    });
  } catch (err) {
    // Belt and braces: the partial unique index refused a second open session.
    if (isUniqueViolation(err)) {
      const open = await openSessionFor(db, actor.employeeId);
      if (open) return { session: open, alreadyOpen: true };
    }
    throw err;
  }
}

async function lastMode(conn: DbOrTx, employeeId: string): Promise<WorkMode | null> {
  const [s] = await conn
    .select({ mode: attendanceSessions.workMode })
    .from(attendanceSessions)
    .where(eq(attendanceSessions.employeeId, employeeId))
    .orderBy(desc(attendanceSessions.clockInAt))
    .limit(1);
  return s?.mode ?? null;
}

/**
 * Clock out. Ends an open break first, computes break and worked minutes, and flags an
 * early departure. If the session is already past the missing clock-out threshold it is
 * closed as incomplete instead (the person then requests a correction with the real time).
 */
export async function clockOut(actor: Actor, input: { source: AttendanceSource }, now: Date = new Date()): Promise<ClockResult> {
  assertWritable(actor);
  authorize(actor, "attendance.self");
  const me = await employeeBasics(db, actor.employeeId);
  return db.transaction(async (tx) => {
    await lockEmployee(tx, actor.employeeId);
    const open = await openSessionFor(tx, actor.employeeId);
    if (!open) {
      const [last] = await tx
        .select()
        .from(attendanceSessions)
        .where(and(eq(attendanceSessions.employeeId, actor.employeeId), eq(attendanceSessions.status, "closed")))
        .orderBy(desc(attendanceSessions.clockOutAt))
        .limit(1);
      if (last?.clockOutAt && now.getTime() - last.clockOutAt.getTime() < 2 * 60_000) return { session: last, alreadyClosed: true };
      throw new DomainError("You’re not clocked in.");
    }
    if (openSessionState(open, now) === "flag") {
      const closed = await closeIncomplete(tx, open, now, actor.employeeId, me.timezone);
      return { session: closed, closedIncomplete: closed };
    }
    const openBreaks = await tx
      .update(attendanceBreaks)
      .set({ endedAt: now })
      .where(and(eq(attendanceBreaks.sessionId, open.id), isNull(attendanceBreaks.endedAt)))
      .returning();
    for (const b of openBreaks) {
      await tx.insert(attendanceEvents).values({ employeeId: actor.employeeId, sessionId: open.id, kind: "break_end", at: now, breakKind: b.kind, source: input.source, actorEmployeeId: actor.employeeId, meta: { reason: "clocked out" } });
    }
    const breaks = await breaksFor(tx, [open.id]);
    const breakMinutes = breakMinutesWithin(breaks, open.clockInAt, now);
    const template = await templateById(tx, open.shiftTemplateId);
    const flags = flagsForClosed(template ? toRule(template) : null, open, now);
    const [closed] = await tx
      .update(attendanceSessions)
      .set({ clockOutAt: now, status: "closed", breakMinutes, workedMinutes: workedMinutes(open.clockInAt, now, breakMinutes), flags })
      .where(eq(attendanceSessions.id, open.id))
      .returning();
    // Early departure is judged on the day's last on-shift session (split days).
    const day = await refreshDayFlags(tx, actor.employeeId, open.workDate);
    const session = day.find((d) => d.id === closed.id) ?? closed;
    await tx.insert(attendanceEvents).values({ employeeId: actor.employeeId, sessionId: open.id, kind: "clock_out", at: now, workMode: open.workMode, source: input.source, actorEmployeeId: actor.employeeId });
    await applyAttendanceTransition(tx, actor.employeeId, me.timezone, { kind: "clock_out" }, actor.employeeId, now);
    await publishAttendance(tx, actor.employeeId, open.id);
    return { session };
  });
}

// ------------------------------------------------------------------ breaks & mode (ATT-01/02)

export async function startBreak(actor: Actor, input: { kind: BreakKind; source: AttendanceSource }, now: Date = new Date()) {
  assertWritable(actor);
  authorize(actor, "attendance.self");
  const me = await employeeBasics(db, actor.employeeId);
  return db.transaction(async (tx) => {
    await lockEmployee(tx, actor.employeeId);
    const open = await openSessionFor(tx, actor.employeeId);
    if (!open) throw new DomainError("Clock in before starting a break.");
    const [existing] = await tx.select().from(attendanceBreaks).where(and(eq(attendanceBreaks.sessionId, open.id), isNull(attendanceBreaks.endedAt)));
    if (existing) {
      if (existing.kind === input.kind) return { break: existing, alreadyOnBreak: true };
      throw new ConflictError("You’re already on a break. End it first.");
    }
    const [row] = await tx.insert(attendanceBreaks).values({ sessionId: open.id, employeeId: actor.employeeId, kind: input.kind, startedAt: now }).returning();
    await tx.insert(attendanceEvents).values({ employeeId: actor.employeeId, sessionId: open.id, kind: "break_start", at: now, breakKind: input.kind, source: input.source, actorEmployeeId: actor.employeeId });
    await applyAttendanceTransition(tx, actor.employeeId, me.timezone, { kind: "break_start", breakKind: input.kind }, actor.employeeId, now);
    await publishAttendance(tx, actor.employeeId, open.id);
    return { break: row, alreadyOnBreak: false };
  });
}

export async function endBreak(actor: Actor, input: { source: AttendanceSource }, now: Date = new Date()) {
  assertWritable(actor);
  authorize(actor, "attendance.self");
  const me = await employeeBasics(db, actor.employeeId);
  return db.transaction(async (tx) => {
    await lockEmployee(tx, actor.employeeId);
    const open = await openSessionFor(tx, actor.employeeId);
    if (!open) throw new DomainError("You’re not clocked in.");
    const [b] = await tx
      .update(attendanceBreaks)
      .set({ endedAt: now })
      .where(and(eq(attendanceBreaks.sessionId, open.id), isNull(attendanceBreaks.endedAt)))
      .returning();
    if (!b) throw new DomainError("You’re not on a break.");
    await tx.insert(attendanceEvents).values({ employeeId: actor.employeeId, sessionId: open.id, kind: "break_end", at: now, breakKind: b.kind, source: input.source, actorEmployeeId: actor.employeeId });
    await applyAttendanceTransition(tx, actor.employeeId, me.timezone, { kind: "break_end", breakStartedAt: b.startedAt }, actor.employeeId, now);
    await publishAttendance(tx, actor.employeeId, open.id);
    return { break: b, minutes: Math.floor((now.getTime() - b.startedAt.getTime()) / 60_000) };
  });
}

export async function setWorkMode(actor: Actor, input: { mode: WorkMode; source: AttendanceSource }, now: Date = new Date()) {
  assertWritable(actor);
  authorize(actor, "attendance.self");
  return db.transaction(async (tx) => {
    await lockEmployee(tx, actor.employeeId);
    const open = await openSessionFor(tx, actor.employeeId);
    if (!open) throw new DomainError("Clock in first; your work mode is set per session.");
    if (open.workMode === input.mode) return open;
    const [s] = await tx.update(attendanceSessions).set({ workMode: input.mode }).where(eq(attendanceSessions.id, open.id)).returning();
    await tx.insert(attendanceEvents).values({ employeeId: actor.employeeId, sessionId: open.id, kind: "mode_change", at: now, workMode: input.mode, source: input.source, actorEmployeeId: actor.employeeId, meta: { from: open.workMode } });
    await publishAttendance(tx, actor.employeeId, open.id);
    return s;
  });
}

// ------------------------------------------------------------------ my day (dashboard, header)

export interface MyDay {
  now: Date;
  timezone: string;
  workDate: IsoDate;
  open: (AttendanceSession & { openBreak: { kind: BreakKind; startedAt: Date } | null; breakMinutesSoFar: number }) | null;
  sessionsToday: AttendanceSession[];
  workedMinutesToday: number;
  breakMinutesToday: number;
  shift: (Pick<ShiftTemplate, "id" | "name" | "timezone" | "startLocal" | "endLocal" | "workDays" | "graceLateMinutes"> & { start: Date; end: Date; isShiftDay: boolean }) | null;
  shiftMove: { date: IsoDate; from: string; to: string; deltaMinutes: number } | null;
  defaultMode: WorkMode;
  needsAttention: { incomplete: number; pendingCorrections: number };
}

/** Everything the clock controls and the "Today" widget need, in 5 small indexed queries. */
export async function getMyDay(actor: Actor, now: Date = new Date()): Promise<MyDay> {
  authorize(actor, "attendance.self");
  const me = await employeeBasics(db, actor.employeeId);
  const open = await openSessionFor(db, actor.employeeId);
  const ctx = open
    ? { workDate: open.workDate, template: await templateById(db, open.shiftTemplateId) }
    : await clockContext(db, actor.employeeId, me.timezone, now);
  const template = ctx.template;
  const rule = template ? toRule(template) : null;
  const workDate = ctx.workDate;

  const [sessionsToday, openBreaks, incomplete, pending, mode] = await Promise.all([
    db
      .select()
      .from(attendanceSessions)
      .where(and(eq(attendanceSessions.employeeId, actor.employeeId), eq(attendanceSessions.workDate, workDate), ne(attendanceSessions.status, "superseded")))
      .orderBy(asc(attendanceSessions.clockInAt)),
    open ? breaksFor(db, [open.id]) : Promise.resolve([]),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.employeeId, actor.employeeId),
          eq(attendanceSessions.status, "incomplete"),
          gte(attendanceSessions.workDate, addDaysToDate(workDate, -45)),
          sql`not exists (select 1 from attendance_corrections c where c.session_id = ${attendanceSessions.id} and c.status = 'pending')`,
        ),
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(attendanceCorrections)
      .where(and(eq(attendanceCorrections.employeeId, actor.employeeId), eq(attendanceCorrections.status, "pending"))),
    lastMode(db, actor.employeeId),
  ]);

  let worked = 0;
  let breakTotal = 0;
  for (const s of sessionsToday) {
    if (s.status === "open") {
      const b = breakMinutesWithin(openBreaks, s.clockInAt, now);
      worked += workedMinutes(s.clockInAt, now, b);
      breakTotal += b;
    } else {
      worked += s.workedMinutes;
      breakTotal += s.breakMinutes;
    }
  }
  const openBreak = openBreaks.find((b) => !b.endedAt) ?? null;
  const w = rule ? windowFor(rule, workDate) : null;
  return {
    now,
    timezone: me.timezone,
    workDate,
    open: open
      ? { ...open, openBreak: openBreak ? { kind: openBreak.kind, startedAt: openBreak.startedAt } : null, breakMinutesSoFar: breakMinutesWithin(openBreaks, open.clockInAt, now) }
      : null,
    sessionsToday,
    workedMinutesToday: worked,
    breakMinutesToday: breakTotal,
    shift:
      template && w && rule
        ? {
            id: template.id,
            name: template.name,
            timezone: template.timezone,
            startLocal: template.startLocal,
            endLocal: template.endLocal,
            workDays: template.workDays,
            graceLateMinutes: template.graceLateMinutes,
            start: w.start,
            end: w.end,
            isShiftDay: isShiftDay(rule, workDate),
          }
        : null,
    shiftMove: rule ? upcomingShiftMove(rule, me.timezone, now) : null,
    defaultMode: open?.workMode ?? mode ?? defaultModeFor(me.workLocation),
    needsAttention: { incomplete: incomplete[0]?.n ?? 0, pendingCorrections: pending[0]?.n ?? 0 },
  };
}

/** Worked minutes credited to an employee's work date (EOD prefill). */
export async function hoursForDay(actor: Actor, employeeId: string, date: IsoDate, now: Date = new Date()): Promise<{ workedMinutes: number; sessions: number }> {
  if (employeeId === actor.employeeId) authorize(actor, "attendance.self");
  else authorize(actor, "attendance.team.read", { employeeId });
  const rows = await db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.employeeId, employeeId), eq(attendanceSessions.workDate, date), ne(attendanceSessions.status, "superseded")));
  const open = rows.filter((r) => r.status === "open");
  const breaks = await breaksFor(db, open.map((o) => o.id));
  let total = 0;
  for (const r of rows) {
    if (r.status === "open") total += workedMinutes(r.clockInAt, now, breakMinutesWithin(breaks.filter((b) => b.sessionId === r.id), r.clockInAt, now));
    else total += r.workedMinutes;
  }
  return { workedMinutes: total, sessions: rows.length };
}

// ------------------------------------------------------------------ timesheets (ATT-06)

export type TimesheetPeriod = "day" | "week" | "month";

export function periodRange(period: TimesheetPeriod, anchor: IsoDate): { from: IsoDate; to: IsoDate } {
  if (period === "day") return { from: anchor, to: anchor };
  if (period === "month") return monthRange(anchor);
  return weekRange(anchor);
}

const MAX_RANGE_DAYS = 93;

function assertRange(from: IsoDate, to: IsoDate) {
  if (to < from) throw new DomainError("The end date must be on or after the start date.");
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > MAX_RANGE_DAYS) throw new DomainError("Pick a range of three months or less.");
}

export interface TimesheetSessionRow extends TimesheetSession {
  workMode: WorkMode;
  source: AttendanceSource;
  timezone: string;
  supersedesId: string | null;
  supersededById: string | null;
  correctionId: string | null;
  pendingCorrectionId: string | null;
}

async function loadSessions(conn: DbOrTx, employeeIds: readonly string[], from: IsoDate, to: IsoDate) {
  if (employeeIds.length === 0) return [];
  return conn
    .select()
    .from(attendanceSessions)
    .where(and(inArray(attendanceSessions.employeeId, [...employeeIds]), gte(attendanceSessions.workDate, from), lte(attendanceSessions.workDate, to)))
    .orderBy(asc(attendanceSessions.clockInAt));
}

/**
 * Live break minutes per OPEN session (finished and running breaks so far). An open
 * session's stored breakMinutes stays 0 until clock-out, so every view that shows running
 * worked time must use this (ATT-02: break time is never worked time).
 */
async function liveBreakMinutesFor(conn: DbOrTx, rows: readonly AttendanceSession[], now: Date): Promise<Map<string, number>> {
  const open = rows.filter((r) => r.status === "open");
  const out = new Map<string, number>();
  if (open.length === 0) return out;
  const breaks = await breaksFor(conn, open.map((r) => r.id));
  for (const r of open) out.set(r.id, breakMinutesWithin(breaks.filter((b) => b.sessionId === r.id), r.clockInAt, now));
  return out;
}

function toTimesheetRow(s: AttendanceSession, pending: Map<string, string>, live?: Map<string, number>): TimesheetSessionRow {
  return {
    liveBreakMinutes: live?.get(s.id),
    id: s.id,
    workDate: s.workDate,
    clockInAt: s.clockInAt,
    clockOutAt: s.clockOutAt,
    status: s.status,
    workedMinutes: s.workedMinutes,
    breakMinutes: s.breakMinutes,
    flags: s.flags,
    workMode: s.workMode,
    source: s.source,
    timezone: s.timezone,
    supersedesId: s.supersedesId,
    supersededById: s.supersededById,
    correctionId: s.correctionId,
    pendingCorrectionId: pending.get(s.id) ?? null,
  };
}

/**
 * Dates that are not expected work days for each employee: public/company holidays on
 * their calendar and approved full-day leave (so timesheets do not count them as absent).
 */
async function excludedDatesFor(employeeIds: readonly string[], from: IsoDate, to: IsoDate): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(employeeIds.map((id) => [id, new Set<string>()]));
  if (employeeIds.length === 0) return out;
  const { calendarsForEmployees, holidayMapForCalendar } = await import("@/modules/holidays/service");
  const { leaveDaysInPeriod } = await import("@/modules/leave/public");
  const calendars = await calendarsForEmployees(employeeIds);
  const byCalendar = new Map<string, Set<string>>();
  for (const cal of new Set([...calendars.values()].map((c) => c.id))) {
    byCalendar.set(cal, new Set((await holidayMapForCalendar(cal, from, to)).keys()));
  }
  for (const id of employeeIds) {
    const set = out.get(id)!;
    const cal = calendars.get(id);
    if (cal) for (const d of byCalendar.get(cal.id) ?? []) set.add(d);
    const leave = await leaveDaysInPeriod(id, from, to);
    for (const d of leave.days) if (d.units === 2) set.add(d.date);
  }
  return out;
}

/** One person's timesheet (own, or a team member's for holders of attendance.team.read). */
export async function getTimesheet(actor: Actor, input: { employeeId?: string; from: IsoDate; to: IsoDate }, now: Date = new Date()) {
  const employeeId = input.employeeId ?? actor.employeeId;
  if (employeeId === actor.employeeId) authorize(actor, "attendance.self");
  else {
    if (!can(actor, "attendance.team.read", { employeeId })) {
      await audit(actor, "attendance.timesheet.view", { type: "employee", id: employeeId }, {}, { outcome: "denied" });
      throw new ForbiddenError("You can only view timesheets for your team.");
    }
  }
  assertRange(input.from, input.to);
  const emp = await employeeBasics(db, employeeId);
  const [rows, pendingRows] = await Promise.all([
    loadSessions(db, [employeeId], input.from, input.to),
    db
      .select({ id: attendanceCorrections.id, sessionId: attendanceCorrections.sessionId })
      .from(attendanceCorrections)
      .where(and(eq(attendanceCorrections.employeeId, employeeId), eq(attendanceCorrections.status, "pending"))),
  ]);
  const pending = new Map(pendingRows.filter((p) => p.sessionId).map((p) => [p.sessionId!, p.id]));
  const shift = await shiftForEmployeeOn(db, employeeId, input.to);
  const rule = shift ? toRule(shift) : null;
  const live = await liveBreakMinutesFor(db, rows, now);
  const sessions = rows.map((s) => toTimesheetRow(s, pending, live));
  const excluded = (await excludedDatesFor([employeeId], input.from, input.to)).get(employeeId);
  const sheet = buildTimesheet(sessions, input.from, input.to, {
    shift: rule,
    today: todayIn(rule?.timezone ?? emp.timezone, now),
    liveNow: now,
    excludedDates: excluded,
  });
  if (employeeId !== actor.employeeId) {
    await audit(actor, "attendance.timesheet.view", { type: "employee", id: employeeId }, { from: input.from, to: input.to });
  }
  return {
    employee: emp,
    shift: shift ? { id: shift.id, name: shift.name, timezone: shift.timezone, startLocal: shift.startLocal, endLocal: shift.endLocal, workDays: shift.workDays } : null,
    from: input.from,
    to: input.to,
    days: sheet.days.map((d) => ({ ...d, sessions: d.sessions as TimesheetSessionRow[] })),
    totals: sheet.totals,
    pendingCorrections: pendingRows.length,
  };
}

export interface TeamTimesheetRow {
  employeeId: string;
  name: string;
  code: string;
  designation: string;
  timezone: string;
  shiftName: string | null;
  workedMinutes: number;
  expectedMinutes: number;
  daysWorked: number;
  lateCount: number;
  earlyCount: number;
  missingCount: number;
  absentCount: number;
  remoteDays: number;
  officeDays: number;
  pendingCorrections: number;
}

/** Employees the actor may read attendance for (optionally one team), active only. */
async function scopedEmployees(actor: Actor, teamId?: string | null) {
  authorize(actor, "attendance.team.read");
  const conds = [eq(employees.status, "active"), whereScoped(actor, "attendance.team.read", employees.id)];
  if (teamId) {
    conds.push(
      inArray(
        employees.id,
        db.select({ id: teamMemberships.employeeId }).from(teamMemberships).where(and(eq(teamMemberships.teamId, teamId), isNull(teamMemberships.leftAt))),
      ),
    );
  }
  return db
    .select({ id: employees.id, name: employees.displayName, code: employees.employeeCode, designation: employees.designation, timezone: employees.timezone })
    .from(employees)
    .where(and(...conds))
    .orderBy(asc(employees.displayName));
}

/** Team timesheet summary (ATT-06) for everyone in the actor's attendance scope. */
export async function getTeamTimesheet(actor: Actor, input: { from: IsoDate; to: IsoDate; teamId?: string | null }, now: Date = new Date()): Promise<TeamTimesheetRow[]> {
  assertRange(input.from, input.to);
  const people = await scopedEmployees(actor, input.teamId);
  const ids = people.map((p) => p.id);
  const [rows, shifts, excludedBy, pendingRows] = await Promise.all([
    loadSessions(db, ids, input.from, input.to),
    shiftsForEmployeesOn(db, ids, input.to),
    excludedDatesFor(ids, input.from, input.to),
    ids.length
      ? db
          .select({ employeeId: attendanceCorrections.employeeId, n: sql<number>`count(*)::int` })
          .from(attendanceCorrections)
          .where(and(inArray(attendanceCorrections.employeeId, ids), eq(attendanceCorrections.status, "pending")))
          .groupBy(attendanceCorrections.employeeId)
      : Promise.resolve([]),
  ]);
  const noPending = new Map<string, string>();
  const live = await liveBreakMinutesFor(db, rows, now);
  return people.map((p) => {
    const shift = shifts.get(p.id) ?? null;
    const rule = shift ? toRule(shift) : null;
    const mine = rows.filter((r) => r.employeeId === p.id);
    const sheet = buildTimesheet(mine.map((s) => toTimesheetRow(s, noPending, live)), input.from, input.to, {
      shift: rule,
      today: todayIn(rule?.timezone ?? p.timezone, now),
      liveNow: now,
      excludedDates: excludedBy.get(p.id),
    });
    const counted = mine.filter((s) => s.status !== "superseded");
    const daysBy = (m: WorkMode) => new Set(counted.filter((s) => s.workMode === m).map((s) => s.workDate)).size;
    return {
      employeeId: p.id,
      name: p.name,
      code: p.code,
      designation: p.designation,
      timezone: p.timezone,
      shiftName: shift?.name ?? null,
      workedMinutes: sheet.totals.workedMinutes,
      expectedMinutes: sheet.totals.expectedMinutes,
      daysWorked: sheet.totals.daysWorked,
      lateCount: sheet.totals.lateCount,
      earlyCount: sheet.totals.earlyCount,
      missingCount: sheet.totals.missingCount,
      absentCount: sheet.totals.absentCount,
      remoteDays: daysBy("remote"),
      officeDays: daysBy("office"),
      pendingCorrections: pendingRows.find((r) => r.employeeId === p.id)?.n ?? 0,
    };
  });
}

/** Teams the actor can filter the team timesheet by. */
export async function listScopedTeams(actor: Actor) {
  authorize(actor, "attendance.team.read");
  const scope = scopedEmployeeIds(actor, "attendance.team.read");
  const rows = await db
    .selectDistinct({ id: teams.id, name: teams.name })
    .from(teams)
    .innerJoin(teamMemberships, and(eq(teamMemberships.teamId, teams.id), isNull(teamMemberships.leftAt)))
    .where(and(isNull(teams.archivedAt), scope === "all" ? undefined : inArray(teamMemberships.employeeId, scope.length ? scope : ["00000000-0000-0000-0000-000000000000"])))
    .orderBy(asc(teams.name));
  return rows;
}

/**
 * CSV export of the team timesheet (ATT-06). `detail` = one row per session (originals
 * marked superseded), `summary` = one row per person. Audited as an export.
 */
export async function exportTeamTimesheetCsv(
  actor: Actor,
  input: { from: IsoDate; to: IsoDate; teamId?: string | null; detail?: boolean },
  now: Date = new Date(),
): Promise<{ filename: string; csv: string; rows: number }> {
  assertRange(input.from, input.to);
  const people = await scopedEmployees(actor, input.teamId);
  let csv: string;
  let count: number;
  if (input.detail) {
    const rows = await loadSessions(db, people.map((p) => p.id), input.from, input.to);
    const live = await liveBreakMinutesFor(db, rows, now);
    const byId = new Map(people.map((p) => [p.id, p]));
    const out = rows.map((s) => {
      const p = byId.get(s.employeeId)!;
      const tz = p.timezone;
      return [
        p.code,
        p.name,
        s.workDate,
        s.timezone,
        `${localDate(s.clockInAt, tz)} ${localTime(s.clockInAt, tz)}`,
        s.clockOutAt ? `${localDate(s.clockOutAt, tz)} ${localTime(s.clockOutAt, tz)}` : "",
        tz,
        s.workMode,
        live.get(s.id) ?? s.breakMinutes,
        s.status === "open" ? "" : s.workedMinutes,
        s.status === "open" ? "" : decimalHours(s.workedMinutes),
        s.flags.lateMinutes ?? "",
        s.flags.earlyMinutes ?? "",
        s.flags.missingClockOut || s.status === "incomplete" ? "yes" : "",
        s.status,
        s.source === "correction" ? "correction" : "recorded",
        s.supersedesId ?? "",
      ];
    });
    csv = toCsv(
      ["Employee code", "Name", "Work date", "Shift zone", "Clock in (local)", "Clock out (local)", "Local zone", "Mode", "Break min", "Worked min", "Worked hours", "Late min", "Early min", "Missing clock-out", "Status", "Origin", "Supersedes session"],
      out,
    );
    count = out.length;
  } else {
    const rows = await getTeamTimesheet(actor, input, now);
    const out = rows.map((r) => [
      r.code,
      r.name,
      r.designation,
      r.shiftName ?? "",
      r.daysWorked,
      decimalHours(r.workedMinutes),
      decimalHours(r.expectedMinutes),
      r.lateCount,
      r.earlyCount,
      r.missingCount,
      r.absentCount,
      r.officeDays,
      r.remoteDays,
      r.pendingCorrections,
    ]);
    csv = toCsv(["Employee code", "Name", "Designation", "Shift", "Days worked", "Worked hours", "Expected hours", "Late days", "Early days", "Missing clock-outs", "Absent days", "Office days", "Remote days", "Pending corrections"], out);
    count = out.length;
  }
  await audit(actor, "attendance.timesheet.export", { type: "timesheet" }, { from: input.from, to: input.to, teamId: input.teamId ?? null, detail: Boolean(input.detail), rows: count });
  return { filename: `timesheet-${input.from}_to_${input.to}${input.detail ? "-detail" : ""}.csv`, csv, rows: count };
}

/** Compact attendance summary for another module (e.g. payroll warnings). */
export async function getAttendanceSummary(actor: Actor, employeeId: string, from: IsoDate, to: IsoDate) {
  const sheet = await getTimesheet(actor, { employeeId, from, to });
  return { ...sheet.totals, pendingCorrections: sheet.pendingCorrections, workedHours: formatMinutes(sheet.totals.workedMinutes) };
}

// ------------------------------------------------------------------ corrections (ATT-05)

export interface CorrectionInput {
  /** Session to correct; omit to add a session that was never recorded. */
  sessionId?: string | null;
  /** Local date (employee's zone) of the clock-in. */
  date: IsoDate;
  clockIn: string; // HH:mm local
  clockOut: string; // HH:mm local; <= clockIn means the next day
  breakMinutes: number;
  workMode: WorkMode;
  reason: string;
}

export async function requestCorrection(actor: Actor, input: CorrectionInput, now: Date = new Date()) {
  assertWritable(actor);
  authorize(actor, "attendance.self");
  const me = await employeeBasics(db, actor.employeeId);
  const tz = isValidTimeZone(me.timezone) ? me.timezone : await orgTimezone();
  const reason = input.reason.trim();
  if (reason.length < 5) throw new DomainError("Tell your approver what happened (at least a few words).", { reason: ["Add a reason"] });
  if (reason.length > 500) throw new DomainError("Keep the reason under 500 characters.", { reason: ["Too long"] });
  const clockInAt = zonedInstant(input.date, input.clockIn, tz);
  let clockOutAt = zonedInstant(input.date, input.clockOut, tz);
  if (clockOutAt <= clockInAt) clockOutAt = zonedInstant(addDaysToDate(input.date, 1), input.clockOut, tz);
  const durationMin = (clockOutAt.getTime() - clockInAt.getTime()) / 60_000;
  if (durationMin > 16 * 60) throw new DomainError("A session can be at most 16 hours. Split it into two requests.", { clockOut: ["Too long"] });
  if (clockOutAt > now) throw new DomainError("The corrected clock-out can’t be in the future.", { clockOut: ["In the future"] });
  if (clockInAt < new Date(now.getTime() - 62 * 86_400_000)) throw new DomainError("Corrections are limited to the last 60 days. Ask your manager for older changes.", { date: ["Too old"] });
  if (!Number.isInteger(input.breakMinutes) || input.breakMinutes < 0 || input.breakMinutes >= durationMin) {
    throw new DomainError("Break minutes must be less than the session length.", { breakMinutes: ["Invalid"] });
  }

  return db.transaction(async (tx) => {
    await lockEmployee(tx, actor.employeeId);
    let original: AttendanceSession | null = null;
    if (input.sessionId) {
      const [s] = await tx.select().from(attendanceSessions).where(eq(attendanceSessions.id, input.sessionId));
      if (!s || s.employeeId !== actor.employeeId) throw new NotFoundError("Session not found.");
      if (s.status === "open") throw new DomainError("Clock out first; open sessions can’t be corrected.");
      if (s.status === "superseded") throw new DomainError("That session was already corrected. Correct the newer one instead.");
      original = s;
      const [dup] = await tx
        .select({ id: attendanceCorrections.id })
        .from(attendanceCorrections)
        .where(and(eq(attendanceCorrections.sessionId, s.id), eq(attendanceCorrections.status, "pending")));
      if (dup) throw new ConflictError("There’s already a pending correction for this session.");
    }
    const ctx = await clockContext(tx, actor.employeeId, tz, clockInAt);
    // No overlap with other sessions that still count, nor with another pending request
    // (two tabs or a resubmission would otherwise both be approved and count twice).
    if (await findOverlappingSession(tx, actor.employeeId, clockInAt, clockOutAt, original?.id ?? null)) {
      throw new DomainError("Those times overlap another recorded session.", { clockIn: ["Overlaps another session"] });
    }
    if (await findOverlappingPendingCorrection(tx, actor.employeeId, clockInAt, clockOutAt)) {
      throw new DomainError("Those times overlap a correction you already requested. Cancel that one first, or wait for its decision.", { clockIn: ["Overlaps a pending correction"] });
    }

    const [c] = await tx
      .insert(attendanceCorrections)
      .values({
        employeeId: actor.employeeId,
        sessionId: original?.id ?? null,
        workDate: ctx.workDate,
        requestedClockInAt: clockInAt,
        requestedClockOutAt: clockOutAt,
        requestedBreakMinutes: input.breakMinutes,
        requestedWorkMode: input.workMode,
        shiftTemplateId: ctx.template?.id ?? null,
        timezone: ctx.timezone,
        shiftStartAt: ctx.window?.start ?? null,
        shiftEndAt: ctx.window?.end ?? null,
        reason,
        original: original
          ? {
              workDate: original.workDate,
              clockInAt: original.clockInAt.toISOString(),
              clockOutAt: original.clockOutAt?.toISOString() ?? null,
              breakMinutes: original.breakMinutes,
              workMode: original.workMode,
              status: original.status,
            }
          : null,
      })
      .returning();
    const steps = await defaultApprovalChain(actor.employeeId, "attendance.team.approve", tx);
    const fmt = (d: Date) => localTime(d, tz);
    const summary = original
      ? `${fmt(original.clockInAt)}–${original.clockOutAt ? fmt(original.clockOutAt) : "no clock-out"} → ${fmt(clockInAt)}–${fmt(clockOutAt)} · ${reason}`
      : `Add ${fmt(clockInAt)}–${fmt(clockOutAt)} · ${reason}`;
    const req = await createApprovalRequest(tx, {
      type: CORRECTION_APPROVAL_TYPE,
      subjectType: "attendance_correction",
      subjectId: c.id,
      requesterId: actor.employeeId,
      title: `Attendance correction · ${actor.name} · ${formatDate(ctx.workDate)}`,
      summary: summary.slice(0, 280),
      href: `/attendance/corrections/${c.id}`,
      data: { workDate: ctx.workDate, sessionId: original?.id ?? null },
      steps,
    });
    const [updated] = await tx.update(attendanceCorrections).set({ approvalRequestId: req.id }).where(eq(attendanceCorrections.id, c.id)).returning();
    await audit(actor, "attendance.correction.request", { type: "attendance_correction", id: c.id }, { sessionId: original?.id ?? null, workDate: ctx.workDate }, { tx });
    await publishAttendance(tx, actor.employeeId, original?.id ?? null);
    return updated;
  });
}

export async function cancelCorrection(actor: Actor, correctionId: string) {
  assertWritable(actor);
  authorize(actor, "attendance.self");
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(attendanceCorrections).where(eq(attendanceCorrections.id, correctionId)).for("update");
    if (!c || c.employeeId !== actor.employeeId) throw new NotFoundError("Correction not found.");
    if (c.status !== "pending") throw new ConflictError("Only pending corrections can be withdrawn.");
    if (c.approvalRequestId) await cancelApprovalRequest(tx, actor, c.approvalRequestId);
    else await tx.update(attendanceCorrections).set({ status: "cancelled", decidedAt: new Date() }).where(eq(attendanceCorrections.id, c.id));
    await audit(actor, "attendance.correction.cancel", { type: "attendance_correction", id: c.id }, {}, { tx });
    await publishAttendance(tx, actor.employeeId, c.sessionId);
  });
}

/** Approve/reject through the approvals kernel (enforces approver, delegation, comment on reject). */
export async function decideCorrection(actor: Actor, input: { correctionId: string; decision: "approved" | "rejected"; comment?: string | null }) {
  assertWritable(actor);
  const [c] = await db.select().from(attendanceCorrections).where(eq(attendanceCorrections.id, input.correctionId));
  if (!c || !c.approvalRequestId) throw new NotFoundError("Correction not found.");
  if (!can(actor, "attendance.team.approve", { employeeId: c.employeeId })) {
    // Delegates may still be allowed by the kernel; it re-checks the step's approvers.
    const delegated = await isStepApproverOrDelegate(actor, c.approvalRequestId);
    if (!delegated) {
      await audit(actor, "attendance.correction.decide", { type: "attendance_correction", id: c.id }, {}, { outcome: "denied" });
      throw new ForbiddenError("You are not an approver for this correction.");
    }
  }
  return decideApproval(actor, { requestId: c.approvalRequestId, decision: input.decision, comment: input.comment ?? null });
}

async function isStepApproverOrDelegate(actor: Actor, requestId: string): Promise<boolean> {
  const [row] = await db
    .select({ approverIds: approvalSteps.approverIds })
    .from(approvalRequests)
    .innerJoin(approvalSteps, and(eq(approvalSteps.requestId, approvalRequests.id), eq(approvalSteps.stepIndex, approvalRequests.currentStep)))
    .where(eq(approvalRequests.id, requestId));
  if (!row) return false;
  if (row.approverIds.includes(actor.employeeId)) return true;
  const { listApprovalInbox } = await import("@/platform/approvals");
  const inbox = await listApprovalInbox(actor, { types: [CORRECTION_APPROVAL_TYPE] });
  return inbox.some((r) => r.id === requestId);
}

export interface CorrectionDetail {
  correction: typeof attendanceCorrections.$inferSelect;
  employee: { id: string; name: string; timezone: string; designation: string };
  original: AttendanceSession | null;
  resulting: AttendanceSession | null;
  steps: { label: string; status: string; decidedByName: string | null; onBehalfOfName: string | null; comment: string | null; decidedAt: Date | null; approverNames: string[] }[];
  canDecide: boolean;
  canCancel: boolean;
}

/** Correction detail: visible to the requester, its approvers/delegates, and team readers in scope. */
export async function getCorrection(actor: Actor, correctionId: string): Promise<CorrectionDetail> {
  const [c] = await db.select().from(attendanceCorrections).where(eq(attendanceCorrections.id, correctionId));
  if (!c) throw new NotFoundError("Correction not found.");
  const isOwner = c.employeeId === actor.employeeId;
  const steps = c.approvalRequestId
    ? await db.select().from(approvalSteps).where(eq(approvalSteps.requestId, c.approvalRequestId)).orderBy(asc(approvalSteps.stepIndex))
    : [];
  const [req] = c.approvalRequestId ? await db.select().from(approvalRequests).where(eq(approvalRequests.id, c.approvalRequestId)) : [];
  const isApprover = steps.some((s) => s.approverIds.includes(actor.employeeId));
  const currentStep = req ? steps.find((s) => s.stepIndex === req.currentStep) : undefined;
  const canDecideNow = Boolean(req && req.status === "pending" && currentStep?.status === "pending" && !isOwner && (currentStep.approverIds.includes(actor.employeeId) || (await isStepApproverOrDelegate(actor, req.id))));
  if (!isOwner && !isApprover && !canDecideNow && !can(actor, "attendance.team.read", { employeeId: c.employeeId })) {
    throw new NotFoundError("Correction not found.");
  }
  const sessionIds = [c.sessionId, c.resultingSessionId].filter((x): x is string => Boolean(x));
  const sessions = sessionIds.length ? await db.select().from(attendanceSessions).where(inArray(attendanceSessions.id, sessionIds)) : [];
  const nameIds = [...new Set([c.employeeId, ...steps.flatMap((s) => [...s.approverIds, s.decidedBy, s.decidedOnBehalfOf])].filter((x): x is string => Boolean(x)))];
  const people = await db
    .select({ id: employees.id, name: employees.displayName, timezone: employees.timezone, designation: employees.designation })
    .from(employees)
    .where(inArray(employees.id, nameIds));
  const nameOf = (id: string | null) => (id ? (people.find((p) => p.id === id)?.name ?? "Former employee") : null);
  const emp = people.find((p) => p.id === c.employeeId)!;
  return {
    correction: c,
    employee: emp,
    original: sessions.find((s) => s.id === c.sessionId) ?? null,
    resulting: sessions.find((s) => s.id === c.resultingSessionId) ?? null,
    steps: steps.map((s) => ({
      label: s.label,
      status: s.status,
      decidedByName: nameOf(s.decidedBy),
      onBehalfOfName: nameOf(s.decidedOnBehalfOf),
      comment: s.comment,
      decidedAt: s.decidedAt,
      approverNames: s.approverIds.map((id) => nameOf(id) ?? "Unknown"),
    })),
    canDecide: canDecideNow && !actor.readOnly,
    canCancel: isOwner && c.status === "pending" && !actor.readOnly,
  };
}

export async function listMyCorrections(actor: Actor, limit = 20) {
  authorize(actor, "attendance.self");
  return db
    .select()
    .from(attendanceCorrections)
    .where(eq(attendanceCorrections.employeeId, actor.employeeId))
    .orderBy(desc(attendanceCorrections.createdAt))
    .limit(Math.min(limit, 100));
}

/**
 * Corrections whose current approval step is waiting on the actor (directly or through an
 * active delegation), per the approvals kernel's inbox.
 */
export async function listTeamPendingCorrections(actor: Actor) {
  const { listApprovalInbox } = await import("@/platform/approvals");
  const inbox = await listApprovalInbox(actor, { types: [CORRECTION_APPROVAL_TYPE] });
  if (inbox.length === 0) return [];
  return db
    .select({
      id: attendanceCorrections.id,
      employeeId: attendanceCorrections.employeeId,
      name: employees.displayName,
      workDate: attendanceCorrections.workDate,
      reason: attendanceCorrections.reason,
      createdAt: attendanceCorrections.createdAt,
      requestedClockInAt: attendanceCorrections.requestedClockInAt,
      requestedClockOutAt: attendanceCorrections.requestedClockOutAt,
      timezone: employees.timezone,
    })
    .from(attendanceCorrections)
    .innerJoin(employees, eq(employees.id, attendanceCorrections.employeeId))
    .where(and(eq(attendanceCorrections.status, "pending"), inArray(attendanceCorrections.approvalRequestId, inbox.map((r) => r.id))))
    .orderBy(asc(attendanceCorrections.createdAt));
}

/** Recent sessions for the attendance page (with any pending correction). */
export async function listMyRecentSessions(actor: Actor, days = 14, now: Date = new Date()) {
  authorize(actor, "attendance.self");
  const from = addDaysToDate(todayIn(actor.timezone, now), -days);
  const rows = await db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.employeeId, actor.employeeId), gte(attendanceSessions.workDate, from)))
    .orderBy(desc(attendanceSessions.clockInAt));
  const pending = await db
    .select({ id: attendanceCorrections.id, sessionId: attendanceCorrections.sessionId })
    .from(attendanceCorrections)
    .where(and(eq(attendanceCorrections.employeeId, actor.employeeId), eq(attendanceCorrections.status, "pending")));
  const map = new Map(pending.filter((p) => p.sessionId).map((p) => [p.sessionId!, p.id]));
  return rows.map((r) => toTimesheetRow(r, map));
}

// ------------------------------------------------------------------ shift templates (ATT-03)

function assertCanManageShifts(actor: Actor) {
  if (!can(actor, "settings.manage") && !can(actor, "people.manage")) throw new ForbiddenError("Only admins can manage shift templates.");
}

export function canManageShifts(actor: Actor): boolean {
  return can(actor, "settings.manage") || can(actor, "people.manage");
}

export interface ShiftTemplateInput {
  name: string;
  description?: string | null;
  timezone: string;
  startLocal: string;
  endLocal: string;
  workDays: number[];
  breakMinutes: number;
  graceLateMinutes: number;
  graceEarlyMinutes: number;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function validateTemplate(input: ShiftTemplateInput): ShiftTemplateInput {
  const errors: Record<string, string[]> = {};
  const name = input.name.trim();
  if (name.length < 2 || name.length > 60) errors.name = ["Use 2–60 characters"];
  if (!isValidTimeZone(input.timezone)) errors.timezone = ["Unknown IANA time zone"];
  if (!HHMM.test(input.startLocal)) errors.startLocal = ["Use HH:mm"];
  if (!HHMM.test(input.endLocal)) errors.endLocal = ["Use HH:mm"];
  if (input.startLocal === input.endLocal) errors.endLocal = ["End must differ from start"];
  const days = [...new Set(input.workDays)].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort();
  if (days.length === 0) errors.workDays = ["Pick at least one working day"];
  for (const k of ["breakMinutes", "graceLateMinutes", "graceEarlyMinutes"] as const) {
    if (!Number.isInteger(input[k]) || input[k] < 0 || input[k] > 240) errors[k] = ["0–240 minutes"];
  }
  if (Object.keys(errors).length) throw new DomainError("Please fix the highlighted fields.", errors);
  return { ...input, name, description: input.description?.trim() || null, workDays: days };
}

export async function listShiftTemplates(actor: Actor, opts: { includeArchived?: boolean } = {}, now: Date = new Date()) {
  authorize(actor, "attendance.self");
  const rows = await db
    .select()
    .from(shiftTemplates)
    .where(opts.includeArchived ? undefined : isNull(shiftTemplates.archivedAt))
    .orderBy(desc(shiftTemplates.isDefault), asc(shiftTemplates.name));
  // People on each shift today: explicit current assignments, plus everyone else on the default.
  const today = await orgToday(now);
  const active = await db.select({ id: employees.id }).from(employees).where(eq(employees.status, "active"));
  const current = await shiftsForEmployeesOn(db, active.map((a) => a.id), today);
  const counts = new Map<string, number>();
  for (const t of current.values()) if (t) counts.set(t.id, (counts.get(t.id) ?? 0) + 1);
  return rows.map((t) => ({ ...t, assignedCount: counts.get(t.id) ?? 0 }));
}

export async function createShiftTemplate(actor: Actor, raw: ShiftTemplateInput) {
  assertWritable(actor);
  assertCanManageShifts(actor);
  const input = validateTemplate(raw);
  return db.transaction(async (tx) => {
    const [hasDefault] = await tx.select({ id: shiftTemplates.id }).from(shiftTemplates).where(and(eq(shiftTemplates.isDefault, true), isNull(shiftTemplates.archivedAt)));
    try {
      const [row] = await tx
        .insert(shiftTemplates)
        .values({ ...input, isDefault: !hasDefault, createdBy: actor.employeeId })
        .returning();
      await audit(actor, "attendance.shift.create", { type: "shift_template", id: row.id }, { name: row.name, timezone: row.timezone, start: row.startLocal, end: row.endLocal }, { tx });
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A shift with that name already exists.");
      throw err;
    }
  });
}

/**
 * Edit a template. Past sessions keep the shift window snapshot taken at clock-in, so an
 * edit only affects future sessions.
 */
export async function updateShiftTemplate(actor: Actor, id: string, raw: ShiftTemplateInput) {
  assertWritable(actor);
  assertCanManageShifts(actor);
  const input = validateTemplate(raw);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(shiftTemplates).where(eq(shiftTemplates.id, id)).for("update");
    if (!before || before.archivedAt) throw new NotFoundError("Shift not found.");
    try {
      const [row] = await tx.update(shiftTemplates).set(input).where(eq(shiftTemplates.id, id)).returning();
      const changed = (Object.keys(input) as (keyof ShiftTemplateInput)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(row[k]));
      await audit(actor, "attendance.shift.update", { type: "shift_template", id }, { fields: changed }, { tx });
      return row;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A shift with that name already exists.");
      throw err;
    }
  });
}

export async function setDefaultShiftTemplate(actor: Actor, id: string) {
  assertWritable(actor);
  assertCanManageShifts(actor);
  await db.transaction(async (tx) => {
    const [t] = await tx.select().from(shiftTemplates).where(eq(shiftTemplates.id, id));
    if (!t || t.archivedAt) throw new NotFoundError("Shift not found.");
    await tx.update(shiftTemplates).set({ isDefault: false }).where(eq(shiftTemplates.isDefault, true));
    await tx.update(shiftTemplates).set({ isDefault: true }).where(eq(shiftTemplates.id, id));
    await audit(actor, "attendance.shift.set_default", { type: "shift_template", id }, { name: t.name }, { tx });
  });
}

export async function archiveShiftTemplate(actor: Actor, id: string, now: Date = new Date()) {
  assertWritable(actor);
  assertCanManageShifts(actor);
  await db.transaction(async (tx) => {
    const [t] = await tx.select().from(shiftTemplates).where(eq(shiftTemplates.id, id)).for("update");
    if (!t || t.archivedAt) throw new NotFoundError("Shift not found.");
    if (t.isDefault) throw new DomainError("Make another shift the default before archiving this one.");
    const today = todayIn(t.timezone, now);
    const [active] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(shiftAssignments)
      .where(and(eq(shiftAssignments.shiftTemplateId, id), or(isNull(shiftAssignments.effectiveTo), gte(shiftAssignments.effectiveTo, today))));
    if ((active?.n ?? 0) > 0) throw new DomainError("People are still assigned to this shift. Move them to another shift first.");
    await tx.update(shiftTemplates).set({ archivedAt: now, isDefault: false }).where(eq(shiftTemplates.id, id));
    await audit(actor, "attendance.shift.archive", { type: "shift_template", id }, { name: t.name }, { tx });
  });
}

/** Current assignment per active employee (for the shifts admin page). */
export async function listShiftAssignments(actor: Actor, now: Date = new Date()) {
  assertCanManageShifts(actor);
  const people = await db
    .select({ id: employees.id, name: employees.displayName, code: employees.employeeCode, designation: employees.designation, timezone: employees.timezone })
    .from(employees)
    .where(eq(employees.status, "active"))
    .orderBy(asc(employees.displayName));
  const today = await orgToday(now);
  const rows = await db
    .select()
    .from(shiftAssignments)
    .where(or(isNull(shiftAssignments.effectiveTo), gte(shiftAssignments.effectiveTo, addDaysToDate(today, -1))))
    .orderBy(desc(shiftAssignments.effectiveFrom));
  return people.map((p) => {
    const mine = rows.filter((r) => r.employeeId === p.id);
    const current = mine.find((r) => r.effectiveFrom <= today && (!r.effectiveTo || r.effectiveTo >= today)) ?? null;
    const upcoming = mine.filter((r) => r.effectiveFrom > today).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0] ?? null;
    return { ...p, current, upcoming };
  });
}

/**
 * Assign a shift to employees from a date (inclusive). Any assignment covering that date
 * or later is ended the day before / removed if it had not started, so history stays
 * intact and there is exactly one assignment per work date.
 */
export async function assignShift(actor: Actor, input: { employeeIds: string[]; shiftTemplateId: string; effectiveFrom: IsoDate; note?: string | null }) {
  assertWritable(actor);
  assertCanManageShifts(actor);
  if (input.employeeIds.length === 0) throw new DomainError("Pick at least one person.");
  if (input.employeeIds.length > 200) throw new DomainError("Assign at most 200 people at a time.");
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(shiftTemplates).where(eq(shiftTemplates.id, input.shiftTemplateId));
    if (!t || t.archivedAt) throw new NotFoundError("Shift not found.");
    const valid = await tx.select({ id: employees.id }).from(employees).where(and(inArray(employees.id, input.employeeIds), eq(employees.status, "active")));
    if (valid.length !== new Set(input.employeeIds).size) throw new DomainError("Some people are not active employees.");
    const dayBefore = addDaysToDate(input.effectiveFrom, -1);
    for (const { id } of valid) {
      await tx
        .update(shiftAssignments)
        .set({ effectiveTo: dayBefore })
        .where(and(eq(shiftAssignments.employeeId, id), lte(shiftAssignments.effectiveFrom, dayBefore), or(isNull(shiftAssignments.effectiveTo), gte(shiftAssignments.effectiveTo, input.effectiveFrom))));
      await tx.delete(shiftAssignments).where(and(eq(shiftAssignments.employeeId, id), gte(shiftAssignments.effectiveFrom, input.effectiveFrom)));
      await tx.insert(shiftAssignments).values({ employeeId: id, shiftTemplateId: t.id, effectiveFrom: input.effectiveFrom, note: input.note?.trim() || null, createdBy: actor.employeeId });
    }
    await audit(actor, "attendance.shift.assign", { type: "shift_template", id: t.id }, { employeeIds: valid.map((v) => v.id), effectiveFrom: input.effectiveFrom }, { tx });
    return { assigned: valid.length };
  });
}

// ------------------------------------------------------------------ working now (ATT-07)

export interface WorkingNowRow {
  employeeId: string;
  name: string;
  designation: string;
  timezone: string;
  photoFileId: string | null;
  shiftName: string | null;
  shiftTimezone: string | null;
  shiftStart: Date | null;
  shiftEnd: Date | null;
  isShiftDay: boolean;
  state: "working" | "on_break" | "off" | "not_started";
  breakKind: BreakKind | null;
  breakStartedAt: Date | null;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  workMode: WorkMode | null;
  workedMinutes: number;
  lateMinutes: number | null;
}

/**
 * Who is working now across the office zones (ATT-07). Shift windows are resolved for
 * the shift date that is current in each shift's own zone, from the tz database, so the
 * view of a shift anchored to a DST zone, seen from a zone without DST, moves by an hour on the DST changes.
 */
export async function getWorkingNow(actor: Actor, input: { teamId?: string | null } = {}, now: Date = new Date()): Promise<WorkingNowRow[]> {
  const people = await scopedEmployees(actor, input.teamId);
  const ids = people.map((p) => p.id);
  if (ids.length === 0) return [];
  const photos = await db.select({ id: employees.id, photo: employees.photoFileId }).from(employees).where(inArray(employees.id, ids));
  const shifts = await shiftsForEmployeesOn(db, ids, await orgToday(now));
  const recent = await db
    .select()
    .from(attendanceSessions)
    .where(
      and(
        inArray(attendanceSessions.employeeId, ids),
        ne(attendanceSessions.status, "superseded"),
        or(eq(attendanceSessions.status, "open"), gte(attendanceSessions.clockInAt, new Date(now.getTime() - 20 * 3_600_000))),
      ),
    )
    .orderBy(desc(attendanceSessions.clockInAt));
  const openIds = recent.filter((r) => r.status === "open").map((r) => r.id);
  const allOpenBreaks = await breaksFor(db, openIds);
  const openBreaks = allOpenBreaks.filter((b) => !b.endedAt);
  return people.map((p) => {
    const shift = shifts.get(p.id) ?? null;
    const rule = shift ? toRule(shift) : null;
    const wd = rule ? workDateForClockIn(now, rule, p.timezone) : todayIn(p.timezone, now);
    const w = rule ? windowFor(rule, wd) : null;
    const mine = recent.filter((r) => r.employeeId === p.id);
    const open = mine.find((r) => r.status === "open") ?? null;
    const latest = open ?? mine[0] ?? null;
    const sameShift = latest && (latest.workDate === wd || latest.status === "open");
    const br = open ? openBreaks.find((b) => b.sessionId === open.id) ?? null : null;
    let worked = 0;
    for (const s of mine.filter((m) => m.workDate === (open?.workDate ?? wd))) {
      // An open session's stored breakMinutes stays 0 until clock-out: count every break
      // taken so far (finished and running), not only the current one (ATT-02).
      worked +=
        s.status === "open"
          ? workedMinutes(s.clockInAt, now, breakMinutesWithin(allOpenBreaks.filter((b) => b.sessionId === s.id), s.clockInAt, now))
          : s.workedMinutes;
    }
    return {
      employeeId: p.id,
      name: p.name,
      designation: p.designation,
      timezone: p.timezone,
      photoFileId: photos.find((x) => x.id === p.id)?.photo ?? null,
      shiftName: shift?.name ?? null,
      shiftTimezone: shift?.timezone ?? null,
      shiftStart: w?.start ?? null,
      shiftEnd: w?.end ?? null,
      isShiftDay: rule ? isShiftDay(rule, wd) : true,
      state: open ? (br ? "on_break" : "working") : sameShift ? "off" : "not_started",
      breakKind: br?.kind ?? null,
      breakStartedAt: br?.startedAt ?? null,
      clockInAt: sameShift ? (latest?.clockInAt ?? null) : null,
      clockOutAt: sameShift && latest?.status !== "open" ? (latest?.clockOutAt ?? null) : null,
      workMode: open?.workMode ?? null,
      workedMinutes: worked,
      lateMinutes: sameShift ? (latest?.flags.lateMinutes ?? null) : null,
    };
  });
}

// ------------------------------------------------------------------ jobs (ATT-04)

/**
 * Sweep open sessions (worker, every 10 minutes): remind "you're still clocked in" after
 * the shift end (+30m) and flag + close as incomplete after +4h, notifying the employee
 * to request a correction. Never invents a clock-out time.
 */
export async function sweepOpenSessions(now: Date = new Date()): Promise<{ reminded: number; flagged: number }> {
  const { notify } = await import("@/platform/notifications");
  const open = await db
    .select({ session: attendanceSessions, timezone: employees.timezone })
    .from(attendanceSessions)
    .innerJoin(employees, eq(employees.id, attendanceSessions.employeeId))
    .where(eq(attendanceSessions.status, "open"));
  let reminded = 0;
  let flagged = 0;
  for (const { session, timezone } of open) {
    const state = openSessionState(session, now);
    if (state === "ok") continue;
    await db.transaction(async (tx) => {
      await lockEmployee(tx, session.employeeId);
      const [fresh] = await tx.select().from(attendanceSessions).where(eq(attendanceSessions.id, session.id));
      if (!fresh || fresh.status !== "open") return;
      const since = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone }).format(fresh.clockInAt);
      if (state === "remind" && !fresh.flags.remindedAt) {
        await tx.update(attendanceSessions).set({ flags: { ...fresh.flags, remindedAt: now.toISOString() } }).where(eq(attendanceSessions.id, fresh.id));
        await notify(
          {
            to: [fresh.employeeId],
            type: "attendance.clockout.reminder",
            title: "You’re still clocked in",
            body: `You clocked in at ${since}${fresh.shiftEndAt ? " and your shift has ended" : ""}. Clock out if you’re done for the day.`,
            href: "/attendance",
            entity: { type: "attendance_session", id: fresh.id },
            dedupeKey: `attendance-reminder:${fresh.id}`,
          },
          tx,
        );
        reminded++;
      } else if (state === "flag") {
        await closeIncomplete(tx, fresh, now, null, timezone);
        await notify(
          {
            to: [fresh.employeeId],
            type: "attendance.clockout.missing",
            title: `Missing clock-out for ${formatDate(fresh.workDate)}`,
            body: `Your session from ${since} was never clocked out, so it was closed without an end time. Request a correction with the time you actually stopped.`,
            href: `/attendance?correct=${fresh.id}`,
            entity: { type: "attendance_session", id: fresh.id },
            dedupeKey: `attendance-missing:${fresh.id}`,
          },
          tx,
        );
        flagged++;
      }
    });
  }
  return { reminded, flagged };
}
