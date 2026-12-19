import "server-only";

/**
 * Module "presence" service (Actor-first DAL). Owner: ATTENDANCE.
 *
 * Public API for other modules:
 *  - `getPresenceMap(actor, employeeIds)` — effective presence for directory / team views.
 *  - `markOnLeave(conn, input)` / `clearLeave(conn, ref)` — the hook LEAVE calls (inside its
 *    approval transaction) so presence shows "On leave" (PRES-03). The same contract is
 *    also accepted as outbox events `leave.approved` / `leave.cancelled` (see jobs.ts).
 *  - `applyAttendanceTransition(tx, …)` — used by attendance on clock in/out and breaks.
 * Every change is appended to `presence_events` and broadcast on the realtime `presence`
 * channel (ids only), so other users see it within seconds (PRES-04).
 */
import { and, eq, gte, inArray, isNull, like, lte, or, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { authorize, assertWritable, can } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { DomainError } from "@/platform/errors";
import { enqueueJob } from "@/platform/outbox";
import { publish, channels } from "@/platform/realtime/publish";
import { addDaysToDate, localDate, zonedInstant } from "@/platform/time";
import { employees } from "@/modules/org/schema";
import { attendanceBreaks, attendanceSessions } from "@/modules/attendance/schema";
import { presenceCurrent, presenceEvents, presenceLeaveWindows, type PresenceSource, type PresenceStatus } from "./schema";
import {
  breakKindToStatus,
  effectivePresence,
  isSettableStatus,
  resolveExpiry,
  type AttendanceFacts,
  type EffectivePresence,
  type ExpiryPreset,
  type PresenceDTO,
  type LeaveFact,
  type StoredPresence,
} from "./statuses";
import { orgTimezone } from "@/modules/settings/region";

export const PRESENCE_EXPIRE_JOB = "presence.expire";

export interface PresenceView extends EffectivePresence {
  employeeId: string;
  timezone: string;
}

export type { PresenceDTO };

export function toPresenceDTO(p: PresenceView): PresenceDTO {
  return {
    employeeId: p.employeeId,
    status: p.status,
    message: p.message,
    expiresAt: p.expiresAt ? p.expiresAt.toISOString() : null,
    source: p.source,
    since: p.since ? p.since.toISOString() : null,
    timezone: p.timezone,
  };
}

// ------------------------------------------------------------------ reads

/**
 * Effective presence for a set of employees at `now` (no authorization; callers check).
 * Batched: 4 indexed queries regardless of how many people are asked for.
 */
export async function computePresence(conn: DbOrTx, employeeIds: readonly string[], now: Date = new Date()): Promise<Map<string, PresenceView>> {
  const ids = [...new Set(employeeIds)];
  const out = new Map<string, PresenceView>();
  if (ids.length === 0) return out;

  const since24h = new Date(now.getTime() - 36 * 3_600_000);
  // Sequential on purpose: `conn` may be a transaction (one client, no parallel queries).
  const people = await conn.select({ id: employees.id, timezone: employees.timezone }).from(employees).where(inArray(employees.id, ids));
  const stored = await conn.select().from(presenceCurrent).where(inArray(presenceCurrent.employeeId, ids));
  const open = await conn
      .select({
        employeeId: attendanceSessions.employeeId,
        clockInAt: attendanceSessions.clockInAt,
        breakKind: attendanceBreaks.kind,
        breakStartedAt: attendanceBreaks.startedAt,
      })
      .from(attendanceSessions)
      .leftJoin(attendanceBreaks, and(eq(attendanceBreaks.sessionId, attendanceSessions.id), isNull(attendanceBreaks.endedAt)))
      .where(and(inArray(attendanceSessions.employeeId, ids), eq(attendanceSessions.status, "open")));
  const recentClosed = await conn
      .select({ employeeId: attendanceSessions.employeeId, clockOutAt: attendanceSessions.clockOutAt, updatedAt: attendanceSessions.updatedAt, flags: attendanceSessions.flags })
      .from(attendanceSessions)
      .where(
        and(
          inArray(attendanceSessions.employeeId, ids),
          inArray(attendanceSessions.status, ["closed", "incomplete"]),
          or(gte(attendanceSessions.clockOutAt, since24h), and(isNull(attendanceSessions.clockOutAt), gte(attendanceSessions.updatedAt, since24h))),
        ),
      );
  const leaves = await conn
      .select()
      .from(presenceLeaveWindows)
      .where(
        and(
          inArray(presenceLeaveWindows.employeeId, ids),
          isNull(presenceLeaveWindows.cancelledAt),
          lte(presenceLeaveWindows.fromDate, addDaysToDate(localDate(now, "UTC"), 1)),
          gte(presenceLeaveWindows.toDate, addDaysToDate(localDate(now, "UTC"), -1)),
        ),
      );

  const storedBy = new Map(stored.map((s) => [s.employeeId, s]));
  const openBy = new Map(open.map((o) => [o.employeeId, o]));
  for (const p of people) {
    const today = localDate(now, p.timezone);
    const o = openBy.get(p.id);
    const lastOut = recentClosed
      .filter((r) => r.employeeId === p.id)
      .map((r) => r.clockOutAt ?? (r.flags.flaggedAt ? new Date(r.flags.flaggedAt) : r.updatedAt))
      .filter((d) => localDate(d, p.timezone) === today)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const attendance: AttendanceFacts = {
      open: Boolean(o),
      breakKind: o?.breakKind ?? null,
      clockedOutToday: Boolean(lastOut),
      since: o ? (o.breakStartedAt ?? o.clockInAt) : (lastOut ?? null),
    };
    const leave = leaves.find((l) => l.employeeId === p.id && l.fromDate <= today && l.toDate >= today);
    const leaveFact: LeaveFact | null = leave
      ? { label: leave.label, halfDay: leave.halfDay, startsAt: zonedInstant(leave.fromDate, "00:00", p.timezone) }
      : null;
    const s = storedBy.get(p.id);
    const storedFact: StoredPresence | null = s
      ? { status: s.status, message: s.message, expiresAt: s.expiresAt, source: s.source, setAt: s.setAt }
      : null;
    out.set(p.id, { employeeId: p.id, timezone: p.timezone, ...effectivePresence({ stored: storedFact, attendance, leave: leaveFact, now }) });
  }
  return out;
}

/**
 * Presence of colleagues for directory / team views (PRES-04). Anyone who can read the
 * people directory can see presence (it is self-declared, not monitoring).
 */
export async function getPresenceMap(actor: Actor, employeeIds: readonly string[]): Promise<Map<string, PresenceView>> {
  const others = employeeIds.filter((id) => id !== actor.employeeId);
  if (others.length > 0) authorize(actor, "people.read");
  else authorize(actor, "presence.self");
  if (employeeIds.length > 500) throw new DomainError("Ask for at most 500 people at a time.");
  return computePresence(db, employeeIds);
}

/**
 * `getPresenceMap` for any number of people: asks in chunks of 500 and merges, so a board
 * over a large org (e.g. "Everyone" for a Super Admin) degrades instead of failing.
 */
export async function getPresenceMapAll(actor: Actor, employeeIds: readonly string[]): Promise<Map<string, PresenceView>> {
  const ids = [...new Set(employeeIds)];
  const out = new Map<string, PresenceView>();
  for (let i = 0; i < ids.length; i += 500) {
    for (const [k, v] of await getPresenceMap(actor, ids.slice(i, i + 500))) out.set(k, v);
  }
  return out;
}

export async function getMyPresence(actor: Actor): Promise<PresenceView> {
  authorize(actor, "presence.self");
  const map = await computePresence(db, [actor.employeeId]);
  const mine = map.get(actor.employeeId);
  if (!mine) throw new DomainError("Your employee record was not found.");
  return mine;
}

// ------------------------------------------------------------------ writes

async function writePresence(
  conn: DbOrTx,
  input: {
    employeeId: string;
    status: PresenceStatus;
    message: string | null;
    expiresAt: Date | null;
    source: PresenceSource;
    actorEmployeeId: string | null;
    reason?: string;
    at?: Date;
  },
) {
  const at = input.at ?? new Date();
  await conn
    .insert(presenceCurrent)
    .values({ employeeId: input.employeeId, status: input.status, message: input.message, expiresAt: input.expiresAt, source: input.source, setAt: at })
    .onConflictDoUpdate({
      target: presenceCurrent.employeeId,
      set: { status: input.status, message: input.message, expiresAt: input.expiresAt, source: input.source, setAt: at },
    });
  await conn.insert(presenceEvents).values({
    employeeId: input.employeeId,
    status: input.status,
    message: input.message,
    expiresAt: input.expiresAt,
    source: input.source,
    actorEmployeeId: input.actorEmployeeId,
    reason: input.reason ?? null,
    at,
  });
  await publishPresence(conn, input.employeeId);
}

export async function publishPresence(conn: DbOrTx, employeeId: string) {
  await publish(conn, channels.presence, { type: "presence.changed", employeeId });
}

export interface SetStatusInput {
  status: string;
  message?: string | null;
  expiry: ExpiryPreset;
  untilTime?: string | null;
}

/** PRES-01/02: set a status with an optional message and expiry. */
export async function setStatus(actor: Actor, input: SetStatusInput, now: Date = new Date()): Promise<PresenceView> {
  assertWritable(actor);
  authorize(actor, "presence.self");
  if (!isSettableStatus(input.status)) throw new DomainError("Choose one of the listed statuses.", { status: ["Not a status you can set"] });
  const message = input.message?.trim().replace(/\s+/g, " ") || null;
  if (message && message.length > 100) throw new DomainError("Keep the message under 100 characters.", { message: ["Too long"] });
  let expiresAt: Date | null;
  try {
    expiresAt = resolveExpiry(input.expiry, now, actor.timezone, input.untilTime);
  } catch (e) {
    throw new DomainError((e as Error).message, { untilTime: [(e as Error).message] });
  }
  await db.transaction(async (tx) => {
    await writePresence(tx, {
      employeeId: actor.employeeId,
      status: input.status as PresenceStatus,
      message,
      expiresAt,
      source: "manual",
      actorEmployeeId: actor.employeeId,
      at: now,
    });
    if (expiresAt) {
      await enqueueJob(tx, PRESENCE_EXPIRE_JOB, { employeeId: actor.employeeId }, { startAfter: expiresAt, singletonKey: `presence-expire:${actor.employeeId}:${expiresAt.getTime()}` });
    }
  });
  return getMyPresence(actor);
}

/** Clear a manual status: presence goes back to what attendance / leave says. */
export async function clearStatus(actor: Actor): Promise<PresenceView> {
  assertWritable(actor);
  authorize(actor, "presence.self");
  await db.transaction(async (tx) => {
    await revertToDerived(tx, actor.employeeId, actor.employeeId, "cleared");
  });
  return getMyPresence(actor);
}

/** Replace the stored status with the derived one (ignoring the stored manual status). */
async function revertToDerived(conn: DbOrTx, employeeId: string, actorEmployeeId: string | null, reason: string, now: Date = new Date()) {
  await conn.update(presenceCurrent).set({ source: "system", expiresAt: null }).where(eq(presenceCurrent.employeeId, employeeId));
  const derived = (await computePresence(conn, [employeeId], now)).get(employeeId);
  if (!derived) return;
  await writePresence(conn, { employeeId, status: derived.status, message: derived.message, expiresAt: null, source: derived.source === "manual" ? "system" : derived.source, actorEmployeeId, reason, at: now });
}

export type AttendanceTransition =
  | { kind: "clock_in" }
  | { kind: "clock_out" }
  | { kind: "incomplete" }
  | { kind: "break_start"; breakKind: "break" | "lunch" | "prayer" }
  | { kind: "break_end"; breakStartedAt: Date };

/**
 * PRES-03 automatic transitions, called inside attendance's transaction:
 *  - clock out → Off for the day (overrides any manual status);
 *  - break start → On break / Lunch / Prayer break (overrides manual);
 *  - break end → Available, unless a manual status was set during the break;
 *  - clock in → Available, unless an unexpired manual status was set earlier today.
 */
export async function applyAttendanceTransition(tx: DbOrTx, employeeId: string, timezone: string, t: AttendanceTransition, actorEmployeeId: string | null, now: Date = new Date()) {
  const [current] = await tx.select().from(presenceCurrent).where(eq(presenceCurrent.employeeId, employeeId));
  const manualActive = current && current.source === "manual" && (!current.expiresAt || current.expiresAt > now);
  switch (t.kind) {
    case "clock_out":
      return writePresence(tx, { employeeId, status: "off", message: null, expiresAt: null, source: "attendance", actorEmployeeId, reason: "clocked out", at: now });
    case "incomplete":
      return writePresence(tx, { employeeId, status: "off", message: null, expiresAt: null, source: "system", actorEmployeeId, reason: "session closed without clock-out", at: now });
    case "break_start":
      return writePresence(tx, { employeeId, status: breakKindToStatus(t.breakKind), message: null, expiresAt: null, source: "attendance", actorEmployeeId, reason: "break started", at: now });
    case "break_end":
      if (manualActive && current.setAt > t.breakStartedAt) return publishPresence(tx, employeeId);
      return writePresence(tx, { employeeId, status: "available", message: null, expiresAt: null, source: "attendance", actorEmployeeId, reason: "break ended", at: now });
    case "clock_in": {
      const todayStart = zonedInstant(localDate(now, timezone), "00:00", timezone);
      if (manualActive && current.setAt >= todayStart) return publishPresence(tx, employeeId);
      return writePresence(tx, { employeeId, status: "available", message: null, expiresAt: null, source: "attendance", actorEmployeeId, reason: "clocked in", at: now });
    }
  }
}

// ------------------------------------------------------------------ leave hook (PRES-03)

export interface LeaveWindowInput {
  employeeId: string;
  /** Inclusive local dates (employee's zone). */
  fromDate: string;
  toDate: string;
  halfDay?: boolean;
  label?: string | null;
  refType?: string;
  refId: string;
  /** Approver (for history). */
  actorEmployeeId?: string | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Called by LEAVE when a request is approved (pass its transaction so presence commits
 * with the approval). Idempotent per (refType, refId). If the leave covers today the
 * change is recorded and broadcast immediately.
 */
export async function markOnLeave(conn: DbOrTx, input: LeaveWindowInput, now: Date = new Date()) {
  if (!ISO.test(input.fromDate) || !ISO.test(input.toDate) || input.toDate < input.fromDate) throw new DomainError("Leave dates are invalid.");
  const refType = input.refType ?? "leave_request";
  const [existing] = await conn
    .select({ id: presenceLeaveWindows.id })
    .from(presenceLeaveWindows)
    .where(and(eq(presenceLeaveWindows.refType, refType), eq(presenceLeaveWindows.refId, input.refId), isNull(presenceLeaveWindows.cancelledAt)));
  if (existing) {
    await conn
      .update(presenceLeaveWindows)
      .set({ fromDate: input.fromDate, toDate: input.toDate, halfDay: input.halfDay ?? false, label: input.label ?? null })
      .where(eq(presenceLeaveWindows.id, existing.id));
  } else {
    await conn.insert(presenceLeaveWindows).values({
      employeeId: input.employeeId,
      fromDate: input.fromDate,
      toDate: input.toDate,
      halfDay: input.halfDay ?? false,
      label: input.label ?? null,
      refType,
      refId: input.refId,
    });
  }
  const [emp] = await conn.select({ tz: employees.timezone }).from(employees).where(eq(employees.id, input.employeeId));
  const today = localDate(now, emp?.tz ?? (await orgTimezone()));
  if (input.fromDate <= today && input.toDate >= today && !input.halfDay) {
    await conn.insert(presenceEvents).values({
      employeeId: input.employeeId,
      status: "on_leave",
      message: input.label ?? null,
      source: "leave",
      actorEmployeeId: input.actorEmployeeId ?? null,
      reason: "leave approved",
      at: now,
    });
  }
  await publishPresence(conn, input.employeeId);
}

/** Called by LEAVE when approved leave is cancelled or revoked. Idempotent. Also clears the request's half-day windows (`<refId>#start` / `#end`). */
export async function clearLeave(conn: DbOrTx, ref: { refType?: string; refId: string }) {
  const rows = await conn
    .update(presenceLeaveWindows)
    .set({ cancelledAt: new Date() })
    .where(
      and(
        eq(presenceLeaveWindows.refType, ref.refType ?? "leave_request"),
        or(eq(presenceLeaveWindows.refId, ref.refId), like(presenceLeaveWindows.refId, `${ref.refId.replace(/[\\%_]/g, "\\$&")}#%`)),
        isNull(presenceLeaveWindows.cancelledAt),
      ),
    )
    .returning({ employeeId: presenceLeaveWindows.employeeId });
  for (const r of rows) await publishPresence(conn, r.employeeId);
  return rows.length;
}

// ------------------------------------------------------------------ jobs

/**
 * Persist reverts of expired manual statuses and broadcast them (PRES-02). Reads are
 * already correct without this; it exists so history and realtime reflect the revert.
 */
export async function expireStatuses(now: Date = new Date(), onlyEmployeeId?: string): Promise<number> {
  const expired = await db
    .select({ employeeId: presenceCurrent.employeeId })
    .from(presenceCurrent)
    .where(
      and(
        eq(presenceCurrent.source, "manual"),
        lte(presenceCurrent.expiresAt, now),
        onlyEmployeeId ? eq(presenceCurrent.employeeId, onlyEmployeeId) : undefined,
      ),
    );
  for (const e of expired) {
    await db.transaction(async (tx) => {
      // Re-check under lock: the person may have set a new status meanwhile.
      const [row] = await tx.select().from(presenceCurrent).where(eq(presenceCurrent.employeeId, e.employeeId)).for("update");
      if (!row || row.source !== "manual" || !row.expiresAt || row.expiresAt > now) return;
      await revertToDerived(tx, e.employeeId, null, "expired", now);
    });
  }
  return expired.length;
}

/** History for the person's own status panel. */
export async function listMyPresenceHistory(actor: Actor, limit = 20) {
  authorize(actor, "presence.self");
  return db
    .select()
    .from(presenceEvents)
    .where(eq(presenceEvents.employeeId, actor.employeeId))
    .orderBy(sql`${presenceEvents.at} desc`)
    .limit(Math.min(limit, 100));
}

/** True if the actor may see `employeeId`'s presence. */
export function canSeePresence(actor: Actor, employeeId: string): boolean {
  return employeeId === actor.employeeId ? can(actor, "presence.self") : can(actor, "people.read");
}
