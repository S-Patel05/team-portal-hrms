import "server-only";

/**
 * Attendance internals shared by the service, the correction handler, jobs and the seed.
 * No authorization here: callers (service functions) authorize first. Owner: ATTENDANCE.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { DbOrTx } from "@/platform/db/client";
import { localDate, type IsoDate, type ShiftWindow } from "@/platform/time";
import { publish, channels } from "@/platform/realtime/publish";
import { applyAttendanceTransition } from "@/modules/presence/service";
import {
  attendanceBreaks,
  attendanceCorrections,
  attendanceEvents,
  attendanceSessions,
  shiftAssignments,
  shiftTemplates,
  type AttendanceSession,
  type ShiftTemplate,
} from "./schema";
import { clockInAttribution, computeFlags, normalizeDayFlags, windowFor, type ShiftRule } from "./rules";

export function toRule(t: ShiftTemplate): ShiftRule {
  return {
    id: t.id,
    name: t.name,
    timezone: t.timezone,
    startLocal: t.startLocal,
    endLocal: t.endLocal,
    workDays: t.workDays,
    graceLateMinutes: t.graceLateMinutes,
    graceEarlyMinutes: t.graceEarlyMinutes,
    breakMinutes: t.breakMinutes,
  };
}

/** Per-employee advisory lock for the rest of the transaction (serializes double clicks / tabs). */
export async function lockEmployee(tx: DbOrTx, employeeId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"attendance:" + employeeId}))`);
}

export async function defaultShift(conn: DbOrTx): Promise<ShiftTemplate | null> {
  const [t] = await conn.select().from(shiftTemplates).where(and(eq(shiftTemplates.isDefault, true), isNull(shiftTemplates.archivedAt))).limit(1);
  return t ?? null;
}

/** The shift template assigned to an employee on a work date (assignment, else the company default). */
export async function shiftForEmployeeOn(conn: DbOrTx, employeeId: string, date: IsoDate): Promise<ShiftTemplate | null> {
  const [row] = await conn
    .select({ template: shiftTemplates })
    .from(shiftAssignments)
    .innerJoin(shiftTemplates, eq(shiftTemplates.id, shiftAssignments.shiftTemplateId))
    .where(
      and(
        eq(shiftAssignments.employeeId, employeeId),
        lte(shiftAssignments.effectiveFrom, date),
        or(isNull(shiftAssignments.effectiveTo), gte(shiftAssignments.effectiveTo, date)),
      ),
    )
    .orderBy(desc(shiftAssignments.effectiveFrom), desc(shiftAssignments.createdAt))
    .limit(1);
  return row?.template ?? (await defaultShift(conn));
}

/** Shifts for many employees on one date (batched; for team views). */
export async function shiftsForEmployeesOn(conn: DbOrTx, employeeIds: readonly string[], date: IsoDate): Promise<Map<string, ShiftTemplate | null>> {
  const out = new Map<string, ShiftTemplate | null>();
  if (employeeIds.length === 0) return out;
  const rows = await conn
    .select({ employeeId: shiftAssignments.employeeId, from: shiftAssignments.effectiveFrom, createdAt: shiftAssignments.createdAt, template: shiftTemplates })
    .from(shiftAssignments)
    .innerJoin(shiftTemplates, eq(shiftTemplates.id, shiftAssignments.shiftTemplateId))
    .where(
      and(
        inArray(shiftAssignments.employeeId, [...employeeIds]),
        lte(shiftAssignments.effectiveFrom, date),
        or(isNull(shiftAssignments.effectiveTo), gte(shiftAssignments.effectiveTo, date)),
      ),
    )
    .orderBy(desc(shiftAssignments.effectiveFrom), desc(shiftAssignments.createdAt));
  const fallback = await defaultShift(conn);
  for (const id of employeeIds) out.set(id, rows.find((r) => r.employeeId === id)?.template ?? fallback);
  return out;
}

export interface ClockContext {
  template: ShiftTemplate | null;
  rule: ShiftRule | null;
  workDate: IsoDate;
  timezone: string;
  window: ShiftWindow | null;
  /** The punch falls after the closest shift occurrence ended (off-shift work). */
  offShift: boolean;
}

/**
 * Resolve the shift and work date for a clock-in instant (D1/D2). The assignment is looked
 * up for the employee's local date, the work date is derived from that shift, and if the
 * work date falls under a different assignment the lookup is repeated once.
 */
export async function clockContext(conn: DbOrTx, employeeId: string, employeeTz: string, instant: Date): Promise<ClockContext> {
  const local = localDate(instant, employeeTz);
  let template = await shiftForEmployeeOn(conn, employeeId, local);
  let rule = template ? toRule(template) : null;
  let attribution = clockInAttribution(instant, rule, employeeTz);
  if (template && attribution.workDate !== local) {
    const other = await shiftForEmployeeOn(conn, employeeId, attribution.workDate);
    if (other && other.id !== template.id) {
      template = other;
      rule = toRule(other);
      attribution = clockInAttribution(instant, rule, employeeTz);
    }
  }
  const workDate = attribution.workDate;
  return {
    template,
    rule,
    workDate,
    timezone: template?.timezone ?? employeeTz,
    window: rule ? windowFor(rule, workDate) : null,
    offShift: attribution.offShift,
  };
}

export async function templateById(conn: DbOrTx, id: string | null): Promise<ShiftTemplate | null> {
  if (!id) return null;
  const [t] = await conn.select().from(shiftTemplates).where(eq(shiftTemplates.id, id));
  return t ?? null;
}

export async function openSessionFor(conn: DbOrTx, employeeId: string): Promise<AttendanceSession | null> {
  const [s] = await conn.select().from(attendanceSessions).where(and(eq(attendanceSessions.employeeId, employeeId), eq(attendanceSessions.status, "open")));
  return s ?? null;
}

export async function breaksFor(conn: DbOrTx, sessionIds: readonly string[]) {
  if (sessionIds.length === 0) return [];
  return conn.select().from(attendanceBreaks).where(inArray(attendanceBreaks.sessionId, [...sessionIds])).orderBy(asc(attendanceBreaks.startedAt));
}

export async function publishAttendance(conn: DbOrTx, employeeId: string, sessionId: string | null) {
  await publish(conn, channels.employee(employeeId), { type: "attendance.changed", sessionId });
  await publish(conn, channels.org, { type: "attendance.changed", employeeId });
}

/**
 * Close an open session WITHOUT inventing a clock-out (D3): status `incomplete`, flagged
 * `missingClockOut`. Any open break is ended at the shift end (or now) only to stop it
 * accruing; the session still needs a correction for its real end time.
 */
export async function closeIncomplete(tx: DbOrTx, session: AttendanceSession, now: Date, actorEmployeeId: string | null, timezone: string) {
  const endBreaksAt = session.shiftEndAt && session.shiftEndAt < now && session.shiftEndAt > session.clockInAt ? session.shiftEndAt : now;
  const open = await tx
    .update(attendanceBreaks)
    .set({ endedAt: endBreaksAt })
    .where(and(eq(attendanceBreaks.sessionId, session.id), isNull(attendanceBreaks.endedAt)))
    .returning();
  const flags = { ...session.flags, missingClockOut: true, flaggedAt: session.flags.flaggedAt ?? now.toISOString() };
  await tx.update(attendanceSessions).set({ status: "incomplete", flags }).where(eq(attendanceSessions.id, session.id));
  for (const b of open) {
    await tx.insert(attendanceEvents).values({ employeeId: session.employeeId, sessionId: session.id, kind: "break_end", at: endBreaksAt, breakKind: b.kind, source: "system", actorEmployeeId, meta: { reason: "session closed without clock-out" } });
  }
  await tx.insert(attendanceEvents).values({
    employeeId: session.employeeId,
    sessionId: session.id,
    kind: "session_closed_incomplete",
    at: now,
    source: "system",
    actorEmployeeId,
    meta: { reason: "missing clock-out" },
  });
  await applyAttendanceTransition(tx, session.employeeId, timezone, { kind: "incomplete" }, actorEmployeeId, now);
  await publishAttendance(tx, session.employeeId, session.id);
  return { ...session, status: "incomplete" as const, flags };
}

/**
 * A counted (non-superseded) session of the employee that overlaps [from, to), ignoring
 * `excludeSessionId` (the original a correction replaces). Used when a correction is
 * requested AND again when it is approved, so the same hours can never count twice.
 */
export async function findOverlappingSession(
  tx: DbOrTx,
  employeeId: string,
  from: Date,
  to: Date,
  excludeSessionId: string | null,
): Promise<{ id: string } | null> {
  const [row] = await tx
    .select({ id: attendanceSessions.id })
    .from(attendanceSessions)
    .where(
      and(
        eq(attendanceSessions.employeeId, employeeId),
        ne(attendanceSessions.status, "superseded"),
        excludeSessionId ? ne(attendanceSessions.id, excludeSessionId) : undefined,
        sql`${attendanceSessions.clockInAt} < ${to}`,
        or(isNull(attendanceSessions.clockOutAt), sql`${attendanceSessions.clockOutAt} > ${from}`),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Another PENDING correction of the employee whose requested window overlaps [from, to). */
export async function findOverlappingPendingCorrection(tx: DbOrTx, employeeId: string, from: Date, to: Date): Promise<{ id: string } | null> {
  const [row] = await tx
    .select({ id: attendanceCorrections.id })
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.employeeId, employeeId),
        eq(attendanceCorrections.status, "pending"),
        sql`${attendanceCorrections.requestedClockInAt} < ${to}`,
        sql`${attendanceCorrections.requestedClockOutAt} > ${from}`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Recompute late/early flags for a closed session (keeps reminder/missing markers). */
export function flagsForClosed(rule: ShiftRule | null, session: Pick<AttendanceSession, "workDate" | "clockInAt" | "flags">, clockOut: Date | null) {
  const { lateMinutes: _l, earlyMinutes: _e, offDay: _o, offShift, ...rest } = session.flags;
  const computed = computeFlags(rule, session.workDate, session.clockInAt, clockOut);
  // An open session attributed off-shift at clock-in stays off-shift until it closes.
  if (!clockOut && offShift) return { ...rest, offShift: true, ...(computed.offDay ? { offDay: true } : {}) };
  return { ...rest, ...computed };
}

function sameFlags(a: AttendanceSession["flags"], b: AttendanceSession["flags"]): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof AttendanceSession["flags"]>;
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

/**
 * Re-derive late/early flags for every counted session of one work date (split days):
 * late stays only on the first on-shift session and early only on the last, so clocking
 * out for an errand and back in is neither late nor early. Flags are derived data (the
 * clock facts are never touched); rows are updated only when their flags change. Returns
 * the sessions of the day as stored afterwards. Call under `lockEmployee`.
 */
export async function refreshDayFlags(tx: DbOrTx, employeeId: string, workDate: IsoDate): Promise<AttendanceSession[]> {
  const rows = await tx
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.employeeId, employeeId), eq(attendanceSessions.workDate, workDate), ne(attendanceSessions.status, "superseded")))
    .orderBy(asc(attendanceSessions.clockInAt));
  if (rows.length === 0) return rows;
  const rules = new Map<string, ShiftRule | null>();
  for (const r of rows) {
    const key = r.shiftTemplateId ?? "";
    if (!rules.has(key)) {
      const t = await templateById(tx, r.shiftTemplateId);
      rules.set(key, t ? toRule(t) : null);
    }
  }
  const raw = rows.map((r) => ({ clockInAt: r.clockInAt, flags: flagsForClosed(rules.get(r.shiftTemplateId ?? "") ?? null, r, r.clockOutAt) }));
  const normalized = normalizeDayFlags(raw);
  const out: AttendanceSession[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const flags = normalized[i];
    if (sameFlags(r.flags, flags)) {
      out.push(r);
      continue;
    }
    const [u] = await tx.update(attendanceSessions).set({ flags }).where(eq(attendanceSessions.id, r.id)).returning();
    out.push(u);
  }
  return out;
}
