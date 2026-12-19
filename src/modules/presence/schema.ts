/**
 * Module "presence" — owner: ATTENDANCE.
 *
 *  - `presence_current`: one row per employee, the last explicit or automatic status.
 *    Readers never trust it blindly: the effective status is computed at read time
 *    (expired manual status → derived from attendance / leave), so correctness does not
 *    depend on a cron job. The expiry job only persists the revert and pushes realtime.
 *  - `presence_events`: append-only history of every change (manual or automatic).
 *  - `presence_leave_windows`: approved leave mirrored here by LEAVE (via the exported
 *    hook `markOnLeave` / the `leave.approved` event), so presence shows "On leave"
 *    without reading another module's tables.
 *
 * Use RELATIVE imports (drizzle-kit loads this file).
 */
import { sql } from "drizzle-orm";
import { boolean, date, index, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

/** Settable statuses (PRES-01) + automatic-only ones (`on_leave`, `offline`). */
export const presenceStatusEnum = pgEnum("presence_status", [
  "available",
  "away",
  "in_meeting",
  "on_break",
  "lunch",
  "prayer",
  "focus",
  "off",
  "on_leave",
  "offline",
]);
export const presenceSourceEnum = pgEnum("presence_source", ["manual", "attendance", "leave", "system"]);

export const presenceCurrent = pgTable("presence_current", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  status: presenceStatusEnum("status").notNull(),
  message: text("message"),
  /** Manual statuses may expire ("for 30 min", "until 3 PM", "until tomorrow"). */
  expiresAt: tstz("expires_at"),
  source: presenceSourceEnum("source").notNull(),
  setAt: tstz("set_at").notNull().defaultNow(),
  updatedAt: updatedAt(),
});

/** Append-only status history (DB trigger). */
export const presenceEvents = pgTable(
  "presence_events",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    status: presenceStatusEnum("status").notNull(),
    message: text("message"),
    expiresAt: tstz("expires_at"),
    source: presenceSourceEnum("source").notNull(),
    /** Who caused it (the employee, an approver for leave, or null for the system). */
    actorEmployeeId: uuid("actor_employee_id"),
    reason: text("reason"),
    at: tstz("at").notNull().defaultNow(),
  },
  (t) => [index("presence_events_employee_at_idx").on(t.employeeId, t.at)],
);

export const presenceLeaveWindows = pgTable(
  "presence_leave_windows",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** Inclusive local dates in the employee's timezone. */
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    halfDay: boolean("half_day").notNull().default(false),
    /** Leave type label for the status message ("Annual leave"). */
    label: text("label"),
    /** Opaque reference to the source record (e.g. leave request id). Unique while active. */
    refType: text("ref_type").notNull().default("leave_request"),
    refId: text("ref_id").notNull(),
    cancelledAt: tstz("cancelled_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("presence_leave_windows_employee_idx").on(t.employeeId, t.fromDate, t.toDate),
    uniqueIndex("presence_leave_windows_ref_uq").on(t.refType, t.refId).where(sql`${t.cancelledAt} IS NULL`),
  ],
);

export type PresenceStatus = (typeof presenceStatusEnum.enumValues)[number];
export type PresenceSource = (typeof presenceSourceEnum.enumValues)[number];
export type PresenceCurrentRow = typeof presenceCurrent.$inferSelect;
