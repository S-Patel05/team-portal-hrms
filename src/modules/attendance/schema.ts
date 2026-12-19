/**
 * Module "attendance" — owner: ATTENDANCE.
 *
 * Data model (PITFALLS D1–D3):
 *  - `attendance_events` is the append-only ledger (clock_in, break_start, break_end,
 *    clock_out, mode_change, correction_applied, session_closed_incomplete). Enforced by a
 *    DB trigger. Instants are server timestamps (timestamptz, UTC).
 *  - `attendance_sessions` is the projection the UI reads. `work_date` is assigned BY THE
 *    SHIFT (shift start's local date in the shift's anchor zone), never from UTC. At most
 *    one open session per employee (partial unique index). Clock-in instant is immutable;
 *    clock-out is immutable once set (trigger). A correction never edits a session: it
 *    creates a new session (`supersedes_id`) and marks the original `superseded`.
 *  - Shift templates are anchored to an IANA zone and assigned with effective dates.
 *
 * Use RELATIVE imports (drizzle-kit loads this file).
 */
import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

export const workModeEnum = pgEnum("attendance_work_mode", ["office", "remote"]);
export const attendanceEventKindEnum = pgEnum("attendance_event_kind", [
  "clock_in",
  "clock_out",
  "break_start",
  "break_end",
  "mode_change",
  "correction_applied",
  "session_closed_incomplete",
]);
/** Where a clock event came from. "extension" = the Chrome extension (EXT-03); the audit row carries the connection. */
export const attendanceSourceEnum = pgEnum("attendance_source", ["dashboard", "header", "palette", "attendance_page", "correction", "system", "extension"]);
export const attendanceSessionStatusEnum = pgEnum("attendance_session_status", ["open", "closed", "incomplete", "superseded"]);
export const breakKindEnum = pgEnum("attendance_break_kind", ["break", "lunch", "prayer"]);
export const correctionStatusEnum = pgEnum("attendance_correction_status", ["pending", "approved", "rejected", "cancelled"]);

/** Late / early / missing flags computed against the shift instance for the work date. */
export type SessionFlags = {
  lateMinutes?: number;
  earlyMinutes?: number;
  /** Session was left open past the shift (no clock-out). Needs a correction. */
  missingClockOut?: boolean;
  /** When the "still clocked in" reminder was sent. */
  remindedAt?: string;
  /** When the session was flagged as missing a clock-out. */
  flaggedAt?: string;
  /** Worked on a non-working day of the shift. */
  offDay?: boolean;
  /** Worked entirely outside the shift window (e.g. an evening call after a day shift). */
  offShift?: boolean;
};

export const shiftTemplates = pgTable(
  "shift_templates",
  {
    id: pk(),
    name: text("name").notNull(),
    description: text("description"),
    /** IANA anchor zone, e.g. America/New_York for a shift on New York hours worked from another country. */
    timezone: text("timezone").notNull(),
    /** Local start/end "HH:mm" in the anchor zone. end <= start means the shift crosses midnight. */
    startLocal: text("start_local").notNull(),
    endLocal: text("end_local").notNull(),
    /** ISO weekdays (1 = Monday) of the anchor zone on which the shift runs. */
    workDays: jsonb("work_days").$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
    /** Expected unpaid break minutes (informational; actual breaks are recorded). */
    breakMinutes: integer("break_minutes").notNull().default(60),
    graceLateMinutes: integer("grace_late_minutes").notNull().default(10),
    graceEarlyMinutes: integer("grace_early_minutes").notNull().default(10),
    /** Applied to employees without an assignment. Exactly one default (partial unique index). */
    isDefault: boolean("is_default").notNull().default(false),
    archivedAt: tstz("archived_at"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("shift_templates_name_uq").on(t.name).where(sql`${t.archivedAt} IS NULL`),
    uniqueIndex("shift_templates_one_default_uq").on(t.isDefault).where(sql`${t.isDefault} AND ${t.archivedAt} IS NULL`),
  ],
);

export const shiftAssignments = pgTable(
  "shift_assignments",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    shiftTemplateId: uuid("shift_template_id")
      .notNull()
      .references(() => shiftTemplates.id, { onDelete: "restrict" }),
    /** Inclusive local dates (work dates). `effective_to` null = open-ended. */
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
    note: text("note"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("shift_assignments_employee_idx").on(t.employeeId, t.effectiveFrom)],
);

export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Business day credited by the shift (anchor zone), not the UTC/calendar date. */
    workDate: date("work_date", { mode: "string" }).notNull(),
    shiftTemplateId: uuid("shift_template_id").references(() => shiftTemplates.id, { onDelete: "set null" }),
    /** Zone the work date was computed in (shift anchor or employee zone). */
    timezone: text("timezone").notNull(),
    /** Snapshot of the shift window for this work date (so later template edits do not rewrite history). */
    shiftStartAt: tstz("shift_start_at"),
    shiftEndAt: tstz("shift_end_at"),
    clockInAt: tstz("clock_in_at").notNull(),
    clockOutAt: tstz("clock_out_at"),
    workMode: workModeEnum("work_mode").notNull(),
    status: attendanceSessionStatusEnum("status").notNull().default("open"),
    breakMinutes: integer("break_minutes").notNull().default(0),
    workedMinutes: integer("worked_minutes").notNull().default(0),
    flags: jsonb("flags").$type<SessionFlags>().notNull().default({}),
    source: attendanceSourceEnum("source").notNull(),
    /** Set on a corrected session: the original it replaces. */
    supersedesId: uuid("supersedes_id"),
    /** Set on the original when a correction is approved. */
    supersededById: uuid("superseded_by_id"),
    correctionId: uuid("correction_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("attendance_one_open_session_uq").on(t.employeeId).where(sql`${t.status} = 'open'`),
    index("attendance_sessions_employee_date_idx").on(t.employeeId, t.workDate),
    index("attendance_sessions_date_idx").on(t.workDate),
  ],
);

export const attendanceBreaks = pgTable(
  "attendance_breaks",
  {
    id: pk(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    kind: breakKindEnum("kind").notNull().default("break"),
    startedAt: tstz("started_at").notNull(),
    endedAt: tstz("ended_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("attendance_one_open_break_uq").on(t.sessionId).where(sql`${t.endedAt} IS NULL`),
    index("attendance_breaks_session_idx").on(t.sessionId),
  ],
);

/** Append-only attendance ledger (DB trigger blocks UPDATE/DELETE). */
export const attendanceEvents = pgTable(
  "attendance_events",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => attendanceSessions.id, { onDelete: "set null" }),
    kind: attendanceEventKindEnum("kind").notNull(),
    at: tstz("at").notNull(),
    workMode: workModeEnum("work_mode"),
    breakKind: breakKindEnum("break_kind"),
    source: attendanceSourceEnum("source").notNull(),
    /** Who recorded it (the employee, or the approver for corrections). */
    actorEmployeeId: uuid("actor_employee_id"),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("attendance_events_employee_at_idx").on(t.employeeId, t.at), index("attendance_events_session_idx").on(t.sessionId)],
);

export type CorrectionSnapshot = {
  workDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  breakMinutes: number;
  workMode: "office" | "remote";
  status?: string;
};

export const attendanceCorrections = pgTable(
  "attendance_corrections",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Session being corrected; null = adding a session that was never recorded. */
    sessionId: uuid("session_id").references(() => attendanceSessions.id, { onDelete: "set null" }),
    workDate: date("work_date", { mode: "string" }).notNull(),
    requestedClockInAt: tstz("requested_clock_in_at").notNull(),
    requestedClockOutAt: tstz("requested_clock_out_at").notNull(),
    requestedBreakMinutes: integer("requested_break_minutes").notNull().default(0),
    requestedWorkMode: workModeEnum("requested_work_mode").notNull(),
    /** Shift context resolved when the request was made (used for the corrected session). */
    shiftTemplateId: uuid("shift_template_id").references(() => shiftTemplates.id, { onDelete: "set null" }),
    timezone: text("timezone").notNull(),
    shiftStartAt: tstz("shift_start_at"),
    shiftEndAt: tstz("shift_end_at"),
    reason: text("reason").notNull(),
    /** What the session looked like when the request was made. */
    original: jsonb("original").$type<CorrectionSnapshot | null>(),
    status: correctionStatusEnum("status").notNull().default("pending"),
    approvalRequestId: uuid("approval_request_id"),
    decidedBy: uuid("decided_by"),
    decidedAt: tstz("decided_at"),
    decisionComment: text("decision_comment"),
    resultingSessionId: uuid("resulting_session_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("attendance_corrections_employee_idx").on(t.employeeId, t.createdAt),
    uniqueIndex("attendance_corrections_one_pending_per_session_uq").on(t.sessionId).where(sql`${t.status} = 'pending' AND ${t.sessionId} IS NOT NULL`),
  ],
);

export type ShiftTemplate = typeof shiftTemplates.$inferSelect;
export type ShiftAssignment = typeof shiftAssignments.$inferSelect;
export type AttendanceSession = typeof attendanceSessions.$inferSelect;
export type AttendanceBreak = typeof attendanceBreaks.$inferSelect;
export type AttendanceEvent = typeof attendanceEvents.$inferSelect;
export type AttendanceCorrection = typeof attendanceCorrections.$inferSelect;
export type WorkMode = (typeof workModeEnum.enumValues)[number];
export type BreakKind = (typeof breakKindEnum.enumValues)[number];
export type AttendanceSource = (typeof attendanceSourceEnum.enumValues)[number];
