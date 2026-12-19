/**
 * Module "leave" — owner: LEAVE.
 *
 * Units: every quantity of leave is an INTEGER number of HALF-DAY units (1 day = 2).
 * Balances are never stored: they are SUM(units) over the append-only `leave_ledger`
 * (PITFALLS E1). Policies are versioned and effective-dated (PITFALLS E2); ledger rows
 * reference the policy version that produced them.
 * Re-exported from `src/platform/db/schema.ts`.
 */
import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

export const ACCRUAL_METHODS = ["monthly", "yearly", "none"] as const;
export type AccrualMethod = (typeof ACCRUAL_METHODS)[number];

export const leaveTypes = pgTable("leave_types", {
  id: pk(),
  /** Stable code used in ledgers and integrations: "annual", "sick", "casual", "unpaid". */
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  /** Paid leave does not reduce pay; unpaid leave feeds payroll loss-of-pay. */
  paid: boolean("paid").notNull().default(true),
  /** Calendar swatch token: "signal" | "info" | "success" | "warning" | "neutral". */
  color: text("color").notNull().default("info"),
  sortOrder: integer("sort_order").notNull().default(100),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One row per policy VERSION. Editing a policy closes the current version
 * (`effective_to`) and opens a new one, so changes only affect future accruals.
 */
export const leavePolicies = pgTable(
  "leave_policies",
  {
    id: pk(),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
    accrualMethod: text("accrual_method").$type<AccrualMethod>().notNull(),
    /** Yearly entitlement in half-day units (14 days = 28). Ignored when accrual is "none". */
    annualUnits: integer("annual_units").notNull().default(0),
    /** No balance limit (unpaid leave). Requests are still recorded in the ledger. */
    unlimited: boolean("unlimited").notNull().default(false),
    /** Max half-day units carried into the next year; 0 = everything lapses. */
    carryOverCapUnits: integer("carry_over_cap_units").notNull().default(0),
    /** Carried-over units not used within N months of the new year expire (null = never). */
    carryOverExpiryMonths: integer("carry_over_expiry_months"),
    halfDayAllowed: boolean("half_day_allowed").notNull().default(true),
    /** Calendar days of notice required before the first day of leave. */
    minNoticeDays: integer("min_notice_days").notNull().default(0),
    /** How many days in the past a request may start (sick leave reported after the fact). */
    maxBackdateDays: integer("max_backdate_days").notNull().default(0),
    /** Longest single request in half-day units (null = no limit). */
    maxConsecutiveUnits: integer("max_consecutive_units"),
    requiresAttachment: boolean("requires_attachment").notNull().default(false),
    /** Attachment needed only when a request is longer than this many half-day units (null = always when required). */
    attachmentAfterUnits: integer("attachment_after_units"),
    /** Pro-rate the first year for employees joining mid-year (joined after the 15th = next month). */
    prorateJoiners: boolean("prorate_joiners").notNull().default(true),
    note: text("note"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("leave_policies_type_version_uq").on(t.leaveTypeId, t.version),
    uniqueIndex("leave_policies_one_open_uq").on(t.leaveTypeId).where(sql`${t.effectiveTo} IS NULL`),
  ],
);

export type DayPortion = "full" | "first_half" | "second_half";
export type LeaveDay = { date: string; units: 1 | 2; portion: DayPortion };
export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => leavePolicies.id, { onDelete: "restrict" }),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    /** Single day: full | first_half | second_half. Multi-day: full | second_half (starts after lunch). */
    startPortion: text("start_portion").$type<DayPortion>().notNull().default("full"),
    /** Multi-day: full | first_half (returns after lunch). Equals startPortion for a single day. */
    endPortion: text("end_portion").$type<DayPortion>().notNull().default("full"),
    /** Half-day units counted (frozen at approval; calendar changes post explicit adjustments). */
    units: integer("units").notNull(),
    /** Working days covered, computed server-side (weekends and holidays excluded). */
    days: jsonb("days").$type<LeaveDay[]>().notNull(),
    reason: text("reason"),
    attachmentFileId: uuid("attachment_file_id"),
    status: text("status").$type<LeaveStatus>().notNull().default("pending"),
    approvalRequestId: uuid("approval_request_id"),
    submittedAt: tstz("submitted_at").notNull().defaultNow(),
    decidedAt: tstz("decided_at"),
    decidedBy: uuid("decided_by").references(() => employees.id, { onDelete: "set null" }),
    decisionComment: text("decision_comment"),
    cancelledAt: tstz("cancelled_at"),
    cancelledBy: uuid("cancelled_by").references(() => employees.id, { onDelete: "set null" }),
    cancelReason: text("cancel_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("leave_requests_employee_idx").on(t.employeeId, t.startDate),
    index("leave_requests_dates_idx").on(t.startDate, t.endDate),
    index("leave_requests_status_idx").on(t.status),
  ],
);

export const LEDGER_KINDS = [
  "accrual", // monthly / yearly entitlement
  "reserve", // hold on submit (negative)
  "release", // hold released on approve / reject / cancel (positive)
  "consume", // approved leave (negative)
  "reversal", // approved leave cancelled (positive)
  "adjustment", // manual, with reason
  "calendar_adjustment", // holiday calendar changed after approval
  "year_end_close", // closing the previous year's balance (negative)
  "carry_over", // carried into the new year, capped (positive)
  "carry_over_expire", // carried units unused by the expiry date (negative)
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** Append-only (DB trigger). Balance = SUM(units). Corrections are new rows. */
export const leaveLedger = pgTable(
  "leave_ledger",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    kind: text("kind").$type<LedgerKind>().notNull(),
    /** Signed half-day units. */
    units: integer("units").notNull(),
    effectiveDate: date("effective_date", { mode: "string" }).notNull(),
    /** Accrual period key: "2026-11" (monthly) or "2026" (yearly / year end). */
    period: text("period"),
    requestId: uuid("request_id").references(() => leaveRequests.id, { onDelete: "restrict" }),
    policyId: uuid("policy_id").references(() => leavePolicies.id, { onDelete: "restrict" }),
    /** Makes every posting re-runnable: "accrual:2026-11:<emp>:<type>". */
    idempotencyKey: text("idempotency_key").notNull().unique(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("leave_ledger_balance_idx").on(t.employeeId, t.leaveTypeId),
    index("leave_ledger_request_idx").on(t.requestId),
  ],
);

export type ApprovalRouting = "lead_then_manager" | "manager_only" | "lead_only";

/** Singleton leave settings (id = 'leave'). */
export const leaveSettings = pgTable("leave_settings", {
  id: text("id").primaryKey().default("leave"),
  approvalRouting: text("approval_routing").$type<ApprovalRouting>().notNull().default("lead_then_manager"),
  /** Pending this many days at one step: remind approvers and add the next level. 0 = off. */
  escalateAfterDays: integer("escalate_after_days").notNull().default(3),
  /** Show leave types of colleagues on the team calendar (otherwise just "Out"). */
  showTypeToTeam: boolean("show_type_to_team").notNull().default(false),
  updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
