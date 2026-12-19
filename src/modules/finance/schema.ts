/**
 * Module "finance" — owner: PAYROLL.
 *
 * Expenses keep the ORIGINAL amount + currency and the converted USD and PKR amounts with
 * the rate used AT ENTRY (PITFALLS C6): reports sum stored values and never recompute from
 * a current rate. Money is integer minor units.
 */
import { sql } from "drizzle-orm";
import { date, index, integer, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, currency, moneyMinor, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees, teams } from "../org/schema";
import { finAccounts } from "./ledger-schema";

export const expenseStatusEnum = pgEnum("expense_status", ["pending_approval", "approved", "rejected", "recorded"]);
export const expensePaymentMethodEnum = pgEnum("expense_payment_method", ["card", "bank_transfer", "cash", "wise", "cheque", "other"]);
export const fxRateSourceEnum = pgEnum("fx_rate_source", ["payroll_run", "manual", "same_currency"]);

export const expenseCategories = pgTable("expense_categories", {
  id: pk(),
  name: text("name").notNull().unique(),
  description: text("description"),
  archivedAt: tstz("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const vendors = pgTable("vendors", {
  id: pk(),
  name: text("name").notNull().unique(),
  website: text("website"),
  notes: text("notes"),
  archivedAt: tstz("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const recurringExpenses = pgTable("recurring_expenses", {
  id: pk(),
  description: text("description").notNull(),
  categoryId: uuid("category_id")
    .notNull()
    .references(() => expenseCategories.id, { onDelete: "restrict" }),
  vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "restrict" }),
  amountMinor: moneyMinor("amount_minor").notNull(),
  currency: currency("currency").notNull(),
  paymentMethod: expensePaymentMethodEnum("payment_method").notNull().default("card"),
  teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
  /** Day of the month the entry is generated for (1–28). */
  dayOfMonth: integer("day_of_month").notNull().default(1),
  /** First and (optional) last month, YYYY-MM-01. */
  startMonth: date("start_month", { mode: "string" }).notNull(),
  endMonth: date("end_month", { mode: "string" }),
  notes: text("notes"),
  pausedAt: tstz("paused_at"),
  createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const expenses = pgTable(
  "expenses",
  {
    id: pk(),
    description: text("description").notNull(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => expenseCategories.id, { onDelete: "restrict" }),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "restrict" }),
    incurredOn: date("incurred_on", { mode: "string" }).notNull(),
    amountMinor: moneyMinor("amount_minor").notNull(),
    currency: currency("currency").notNull(),
    usdAmountMinor: moneyMinor("usd_amount_minor").notNull(),
    pkrAmountMinor: moneyMinor("pkr_amount_minor").notNull(),
    /** PKR per 1 USD used at entry (string decimal). */
    fxRate: numeric("fx_rate", { precision: 20, scale: 10 }).notNull(),
    fxRateSource: fxRateSourceEnum("fx_rate_source").notNull(),
    paymentMethod: expensePaymentMethodEnum("payment_method").notNull(),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    receiptFileId: uuid("receipt_file_id"),
    /** The company account it was paid from (FINX-05); null = the default account for its currency. */
    accountId: uuid("account_id").references(() => finAccounts.id, { onDelete: "set null" }),
    /** Free-text tax note (e.g. "WHT 10% deducted", "GST invoice on file"). */
    taxNote: text("tax_note"),
    notes: text("notes"),
    status: expenseStatusEnum("status").notNull().default("recorded"),
    approvalRequestId: uuid("approval_request_id"),
    decidedBy: uuid("decided_by").references(() => employees.id, { onDelete: "set null" }),
    decidedAt: tstz("decided_at"),
    decisionComment: text("decision_comment"),
    recurringId: uuid("recurring_id").references(() => recurringExpenses.id, { onDelete: "set null" }),
    /** YYYY-MM-01 for recurring entries (idempotency with recurring_id). */
    recurringPeriod: date("recurring_period", { mode: "string" }),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("expenses_incurred_idx").on(t.incurredOn),
    index("expenses_category_idx").on(t.categoryId),
    uniqueIndex("expenses_recurring_period_uq").on(t.recurringId, t.recurringPeriod).where(sql`${t.recurringId} IS NOT NULL`),
  ],
);

/** Finance settings singleton (id = 'finance'). */
export const financeSettings = pgTable("finance_settings", {
  id: text("id").primaryKey().default("finance"),
  /** Expenses whose USD value exceeds this need approval (FIN-03). */
  approvalThresholdUsdMinor: moneyMinor("approval_threshold_usd_minor").notNull().default(50_000),
  /** Accounts payroll posts to (FINX-05/06): the owner sends USD from one, salaries leave the PKR one. */
  payrollUsdAccountId: uuid("payroll_usd_account_id").references(() => finAccounts.id, { onDelete: "set null" }),
  payrollPkrAccountId: uuid("payroll_pkr_account_id").references(() => finAccounts.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export * from "./ledger-schema";
