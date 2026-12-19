/**
 * Module "eod" (end-of-day reports) — owner: WORK. EOD-01..04.
 * Drizzle tables. RELATIVE imports only (drizzle-kit loads this file).
 *
 * - `eod_reports`: one per employee per WORK DATE (the employee's local business date,
 *   or the shift's work date when attendance provides one — never the UTC date).
 *   draft → submitted → reviewed. Once `reviewed_at` is set the row is immutable (trigger).
 * - `eod_items`: Done / In progress / Blockers / Plan for tomorrow lines, optionally linked to
 *   an action item. Blocker lines carry their own resolution so they stay on the team
 *   dashboard until someone resolves them (EOD-04).
 * - `eod_comments`: manager ↔ employee discussion on a report (EOD-03).
 */
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { actionItems } from "../tasks/schema";

export const EOD_STATUSES = ["draft", "submitted", "reviewed"] as const;
export const EOD_ITEM_KINDS = ["done", "in_progress", "blocker", "tomorrow"] as const;
export type EodStatus = (typeof EOD_STATUSES)[number];
export type EodItemKind = (typeof EOD_ITEM_KINDS)[number];

export const eodStatusEnum = pgEnum("eod_status", EOD_STATUSES);
export const eodItemKindEnum = pgEnum("eod_item_kind", EOD_ITEM_KINDS);

export const eodReports = pgTable(
  "eod_reports",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    workDate: date("work_date", { mode: "string" }).notNull(),
    /** IANA zone the work date was computed in (audit trail for DST / travel). */
    timezone: text("timezone").notNull(),
    status: eodStatusEnum("status").notNull().default("draft"),
    /** Total hours reported, in minutes (prefilled from attendance when available). */
    minutesWorked: integer("minutes_worked"),
    /** Attendance minutes at prefill time, kept to show "reported vs clocked". */
    attendanceMinutes: integer("attendance_minutes"),
    notes: text("notes"),
    submittedAt: tstz("submitted_at"),
    /** True when submitted after the work date's grace window. */
    late: boolean("late").notNull().default(false),
    editedAfterSubmitAt: tstz("edited_after_submit_at"),
    reviewedAt: tstz("reviewed_at"),
    reviewedById: uuid("reviewed_by_id").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("eod_reports_employee_date_uq").on(t.employeeId, t.workDate),
    index("eod_reports_date_idx").on(t.workDate, t.status),
    check("eod_reports_minutes_range", sql`${t.minutesWorked} IS NULL OR ${t.minutesWorked} between 0 and 1440`),
  ],
);

export const eodItems = pgTable(
  "eod_items",
  {
    id: pk(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => eodReports.id, { onDelete: "cascade" }),
    kind: eodItemKindEnum("kind").notNull(),
    text: text("text").notNull(),
    actionItemId: uuid("action_item_id").references(() => actionItems.id, { onDelete: "set null" }),
    position: integer("position").notNull().default(0),
    /** Blockers only: resolution (EOD-04). */
    resolvedAt: tstz("resolved_at"),
    resolvedById: uuid("resolved_by_id").references(() => employees.id, { onDelete: "set null" }),
    resolutionNote: text("resolution_note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("eod_items_report_idx").on(t.reportId, t.kind, t.position),
    index("eod_items_open_blockers_idx").on(t.reportId).where(sql`${t.kind} = 'blocker' AND ${t.resolvedAt} IS NULL`),
    index("eod_items_action_item_idx").on(t.actionItemId),
    check("eod_items_text_len", sql`char_length(${t.text}) between 1 and 1000`),
  ],
);

export const eodComments = pgTable(
  "eod_comments",
  {
    id: pk(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => eodReports.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("eod_comments_report_idx").on(t.reportId, t.createdAt), check("eod_comments_len", sql`char_length(${t.body}) between 1 and 4000`)],
);
