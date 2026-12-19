/**
 * Module "payroll" — owner: PAYROLL.
 *
 * Money is integer minor units (`moneyMinor`) paired with a currency. FX rates are
 * `numeric(20,10)` (strings in JS), always DERIVED by the system, never typed (PITFALLS C1/C2).
 * Day counts (LOP, leave balance) are stored as integer TENTHS of a day (15 = 1.5 days).
 *
 * Immutability (see triggers.ts):
 * - compensation records + lines: append-only (effective-dated history, PAY-01).
 * - run items + lines: writable only while the run is `draft` (frozen at review/approval).
 * - remittances / disbursements: never deleted; frozen once `locked_at` is set (at reconcile).
 * - salary slips: never updated or deleted, except the one-time render fields (PAY-07/08).
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, currency, moneyMinor, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

export const payLineKindEnum = pgEnum("pay_line_kind", ["earning", "deduction"]);

export const payrollRunStatusEnum = pgEnum("payroll_run_status", [
  "draft",
  "in_review",
  "approved",
  "funded",
  "disbursing",
  "reconciled",
  "published",
  "closed",
]);

export const compensationReasonEnum = pgEnum("compensation_reason", ["initial", "raise", "promotion", "adjustment", "correction"]);

export const disbursementRailEnum = pgEnum("disbursement_rail", ["bank_transfer", "instant", "wire", "money_transfer", "cash", "cheque", "other"]);

export const lineSourceEnum = pgEnum("pay_line_source", ["compensation", "lop", "manual"]);

export const lopSourceEnum = pgEnum("lop_source", ["leave", "manual", "none"]);

export const ackKindEnum = pgEnum("disbursement_ack_kind", ["received", "discrepancy"]);

/** Earning / deduction catalogue (10 earnings + 7 deductions seeded from the user's slip). */
export const payLineTypes = pgTable(
  "pay_line_types",
  {
    id: pk(),
    /** Stable machine code: "basic", "house_rent", "income_tax", "lop" … */
    code: text("code").notNull().unique(),
    label: text("label").notNull(),
    kind: payLineKindEnum("kind").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    taxable: boolean("taxable").notNull().default(false),
    /** Recurring lines come from the compensation structure; others are entered per run. */
    recurring: boolean("recurring").notNull().default(true),
    /** Part of the fixed monthly pay used as the LOP proration base. */
    lopBase: boolean("lop_base").notNull().default(false),
    /** System lines cannot be archived (basic, lop). */
    system: boolean("system").notNull().default(false),
    description: text("description"),
    archivedAt: tstz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("pay_line_types_kind_idx").on(t.kind, t.sortOrder)],
);

/** Effective-dated USD compensation (append-only; a change is a NEW record). */
export const compensationRecords = pgTable(
  "compensation_records",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    currency: currency("currency").notNull().default("USD"),
    reason: compensationReasonEnum("reason").notNull().default("initial"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("compensation_records_emp_idx").on(t.employeeId, t.effectiveFrom)],
);

export const compensationLines = pgTable(
  "compensation_lines",
  {
    id: pk(),
    recordId: uuid("record_id")
      .notNull()
      .references(() => compensationRecords.id, { onDelete: "restrict" }),
    lineTypeId: uuid("line_type_id")
      .notNull()
      .references(() => payLineTypes.id, { onDelete: "restrict" }),
    amountMinor: moneyMinor("amount_minor").notNull(),
    currency: currency("currency").notNull().default("USD"),
  },
  (t) => [uniqueIndex("compensation_lines_uq").on(t.recordId, t.lineTypeId)],
);

/** One run per pay period (first day of the month). */
export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: pk(),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    status: payrollRunStatusEnum("status").notNull().default("draft"),
    payDate: date("pay_date", { mode: "string" }).notNull(),
    /** Base currency net pay is set in (the company base currency when the run was created). */
    currency: currency("currency").notNull().default("USD"),
    workingDays: integer("working_days").notNull(),
    notes: text("notes"),
    preparedBy: uuid("prepared_by")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    preparedAt: tstz("prepared_at").notNull().defaultNow(),
    submittedAt: tstz("submitted_at"),
    approvalRequestId: uuid("approval_request_id"),
    approvedBy: uuid("approved_by").references(() => employees.id, { onDelete: "set null" }),
    approvedAt: tstz("approved_at"),
    approvalComment: text("approval_comment"),
    fundedAt: tstz("funded_at"),
    disbursingAt: tstz("disbursing_at"),
    reconciledBy: uuid("reconciled_by").references(() => employees.id, { onDelete: "set null" }),
    reconciledAt: tstz("reconciled_at"),
    publishedBy: uuid("published_by").references(() => employees.id, { onDelete: "set null" }),
    publishedAt: tstz("published_at"),
    closedBy: uuid("closed_by").references(() => employees.id, { onDelete: "set null" }),
    closedAt: tstz("closed_at"),
    /** Currency salaries are paid out in (= base when payroll is not cross-border). Frozen per run. */
    payoutCurrency: currency("payout_currency").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("payroll_runs_period_uq").on(t.periodMonth), index("payroll_runs_status_idx").on(t.status)],
);

/** One line per employee in a run (USD). Frozen once the run leaves `draft`. */
export const payrollItems = pgTable(
  "payroll_items",
  {
    id: pk(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    compensationRecordId: uuid("compensation_record_id").references(() => compensationRecords.id, { onDelete: "restrict" }),
    currency: currency("currency").notNull().default("USD"),
    grossMinor: moneyMinor("gross_minor").notNull().default(0),
    deductionsMinor: moneyMinor("deductions_minor").notNull().default(0),
    netMinor: moneyMinor("net_minor").notNull().default(0),
    workingDays: integer("working_days").notNull(),
    /** Tenths of a day. */
    lopDaysTenths: integer("lop_days_tenths").notNull().default(0),
    lopSource: lopSourceEnum("lop_source").notNull().default("none"),
    leaveBalanceTenths: integer("leave_balance_tenths"),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("payroll_items_run_emp_uq").on(t.runId, t.employeeId), index("payroll_items_emp_idx").on(t.employeeId)],
);

export const payrollItemLines = pgTable(
  "payroll_item_lines",
  {
    id: pk(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => payrollItems.id, { onDelete: "restrict" }),
    lineTypeId: uuid("line_type_id")
      .notNull()
      .references(() => payLineTypes.id, { onDelete: "restrict" }),
    kind: payLineKindEnum("kind").notNull(),
    amountMinor: moneyMinor("amount_minor").notNull(),
    currency: currency("currency").notNull().default("USD"),
    source: lineSourceEnum("source").notNull().default("compensation"),
    note: text("note"),
  },
  (t) => [uniqueIndex("payroll_item_lines_uq").on(t.itemId, t.lineTypeId)],
);

/**
 * L1: the owner's lump-sum USD remittance to the PK manager. `effective_rate` is DERIVED:
 * PKR received ÷ (USD sent − sender fees). Bank-quoted and reference rates are labelled
 * notes only and never drive any amount.
 */
export const remittances = pgTable(
  "remittances",
  {
    id: pk(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "restrict" }),
    sentOn: date("sent_on", { mode: "string" }).notNull(),
    usdSentMinor: moneyMinor("usd_sent_minor").notNull(),
    usdFeesMinor: moneyMinor("usd_fees_minor").notNull().default(0),
    receivedOn: date("received_on", { mode: "string" }).notNull(),
    /** Credited to the disbursing account (after receiving-bank charges). */
    pkrReceivedMinor: moneyMinor("pkr_received_minor").notNull(),
    /** Receiving-bank charges already netted from the credit (for the record). */
    pkrFeesMinor: moneyMinor("pkr_fees_minor").notNull().default(0),
    effectiveRate: numeric("effective_rate", { precision: 20, scale: 10 }).notNull(),
    bankReference: text("bank_reference").notNull(),
    purposeCode: text("purpose_code"),
    prcNumber: text("prc_number"),
    bankQuotedRate: numeric("bank_quoted_rate", { precision: 20, scale: 10 }),
    referenceRate: numeric("reference_rate", { precision: 20, scale: 10 }),
    senderLabel: text("sender_label"),
    recipientLabel: text("recipient_label"),
    proofFileId: uuid("proof_file_id").notNull(),
    notes: text("notes"),
    recordedBy: uuid("recorded_by").references(() => employees.id, { onDelete: "set null" }),
    lockedAt: tstz("locked_at"),
    voidedAt: tstz("voided_at"),
    voidedBy: uuid("voided_by").references(() => employees.id, { onDelete: "set null" }),
    voidReason: text("void_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("remittances_run_active_uq").on(t.runId).where(sql`${t.voidedAt} IS NULL`),
  ],
);

/** L2: per-employee PKR disbursement with proof (one active per item). */
export const disbursements = pgTable(
  "disbursements",
  {
    id: pk(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "restrict" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => payrollItems.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    remittanceId: uuid("remittance_id")
      .notNull()
      .references(() => remittances.id, { onDelete: "restrict" }),
    usdNetMinor: moneyMinor("usd_net_minor").notNull(),
    /** What the run rate says should be paid (rounded as transferred). */
    expectedPkrMinor: moneyMinor("expected_pkr_minor").notNull(),
    /** What was actually transferred. */
    pkrAmountMinor: moneyMinor("pkr_amount_minor").notNull(),
    /** Derived: pkr_amount ÷ usd_net (display only). */
    rateUsed: numeric("rate_used", { precision: 20, scale: 10 }).notNull(),
    feesMinor: moneyMinor("fees_minor").notNull().default(0),
    transferredOn: date("transferred_on", { mode: "string" }).notNull(),
    rail: disbursementRailEnum("rail").notNull(),
    reference: text("reference").notNull(),
    proofFileId: uuid("proof_file_id").notNull(),
    /** Required when the amount differs from the expected amount. */
    varianceNote: text("variance_note"),
    duplicateProofReason: text("duplicate_proof_reason"),
    recordedBy: uuid("recorded_by").references(() => employees.id, { onDelete: "set null" }),
    lockedAt: tstz("locked_at"),
    voidedAt: tstz("voided_at"),
    voidedBy: uuid("voided_by").references(() => employees.id, { onDelete: "set null" }),
    voidReason: text("void_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("disbursements_item_active_uq").on(t.itemId).where(sql`${t.voidedAt} IS NULL`),
    index("disbursements_run_idx").on(t.runId),
    index("disbursements_emp_idx").on(t.employeeId),
  ],
);

/** Reconciliation sign-off (PAY-06): stated closing balance must tie out to the derived one. */
export const payrollReconciliations = pgTable("payroll_reconciliations", {
  id: pk(),
  runId: uuid("run_id")
    .notNull()
    .unique()
    .references(() => payrollRuns.id, { onDelete: "restrict" }),
  openingBalanceMinor: moneyMinor("opening_balance_minor").notNull(),
  closingBalanceMinor: moneyMinor("closing_balance_minor").notNull(),
  statedClosingBalanceMinor: moneyMinor("stated_closing_balance_minor").notNull(),
  /** The payout currency the float is held in (set from the run). */
  currency: currency("currency").notNull(),
  /** Frozen reconciliation lines (labels + amounts) at sign-off. */
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  notes: text("notes"),
  reconciledBy: uuid("reconciled_by").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

/** Immutable salary slips rendered once from a snapshot (PAY-07/08). */
export const salarySlips = pgTable(
  "salary_slips",
  {
    id: pk(),
    runId: uuid("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "restrict" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => payrollItems.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    periodMonth: date("period_month", { mode: "string" }).notNull(),
    /** EMP-002-202611, revisions EMP-002-202611-R1. */
    payslipNo: text("payslip_no").notNull().unique(),
    revision: integer("revision").notNull().default(0),
    supersedesId: uuid("supersedes_id"),
    correctionReason: text("correction_reason"),
    netMinor: moneyMinor("net_minor").notNull(),
    grossMinor: moneyMinor("gross_minor").notNull(),
    deductionsMinor: moneyMinor("deductions_minor").notNull(),
    taxMinor: moneyMinor("tax_minor").notNull().default(0),
    currency: currency("currency").notNull().default("USD"),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    snapshotSha256: text("snapshot_sha256").notNull(),
    verifyCode: text("verify_code").notNull(),
    templateVersion: text("template_version").notNull(),
    issuedBy: uuid("issued_by").references(() => employees.id, { onDelete: "set null" }),
    issuedAt: tstz("issued_at").notNull().defaultNow(),
    pdfFileId: uuid("pdf_file_id"),
    pdfSha256: text("pdf_sha256"),
    renderedAt: tstz("rendered_at"),
    renderError: text("render_error"),
    renderAttempts: integer("render_attempts").notNull().default(0),
    notifiedAt: tstz("notified_at"),
  },
  (t) => [
    uniqueIndex("salary_slips_item_rev_uq").on(t.itemId, t.revision),
    index("salary_slips_emp_idx").on(t.employeeId, t.periodMonth),
    index("salary_slips_run_idx").on(t.runId),
  ],
);

/** Employee confirmation loop (PAY-10, PITFALLS C5). */
export const disbursementAcks = pgTable(
  "disbursement_acks",
  {
    id: pk(),
    disbursementId: uuid("disbursement_id")
      .notNull()
      .references(() => disbursements.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    kind: ackKindEnum("kind").notNull(),
    /** PKR the employee says they received. */
    statedPkrMinor: moneyMinor("stated_pkr_minor"),
    message: text("message"),
    resolvedAt: tstz("resolved_at"),
    resolvedBy: uuid("resolved_by").references(() => employees.id, { onDelete: "set null" }),
    resolution: text("resolution"),
    createdAt: createdAt(),
  },
  (t) => [index("disbursement_acks_disb_idx").on(t.disbursementId)],
);

export type SlipShowFlags = {
  zeroLines: boolean;
  attendance: boolean;
  ytd: boolean;
  pkrReference: boolean;
  bankDetails: boolean;
  signature: boolean;
};

/** Slip layout + payroll policy (singleton id = 'payroll'). PAY-11. */
export const payrollSettings = pgTable("payroll_settings", {
  id: text("id").primaryKey().default("payroll"),
  slipTitle: text("slip_title").notNull().default("Salary Slip"),
  footerNote: text("footer_note").notNull(),
  signatoryName: text("signatory_name").notNull(),
  signatoryTitle: text("signatory_title").notNull(),
  signatureFileId: uuid("signature_file_id"),
  stampFileId: uuid("stamp_file_id"),
  show: jsonb("show").$type<SlipShowFlags>().notNull(),
  /** "working_days" (default) or "calendar_30". */
  lopBasis: text("lop_basis").$type<"working_days" | "calendar_30">().notNull().default("working_days"),
  /** Warn when a disbursement's rate deviates from the run rate by more than this (basis points). */
  rateDeviationBps: integer("rate_deviation_bps").notNull().default(100),
  /** Opening PKR float held by the disbursing manager before the first reconciled run. */
  openingFloatMinor: moneyMinor("opening_float_minor").notNull().default(0),
  updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
