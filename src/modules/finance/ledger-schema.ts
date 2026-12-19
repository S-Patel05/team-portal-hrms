/**
 * Module "finance" — the company cash book (FINX-02..10). Super Admins only (FINX-01).
 *
 * Every money movement is one row in `fin_transactions` against one account, in that account's
 * currency (integer minor units), with its USD value fixed at the rate used at entry (reports sum
 * stored values; they never recompute from a current rate). Transfers are two rows sharing a
 * `transfer_group_id`. Rows that come from elsewhere (expenses, payroll remittances and
 * disbursements, invoice and bill payments) carry `source` + `source_id`, unique per side, so the
 * sync that posts them is idempotent. Deletes are soft (`deleted_at`) with undo; every change is
 * kept in `fin_transaction_history`.
 */
import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, numeric, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, currency, moneyMinor, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { clients, projects } from "../clients/schema";
import { vendors } from "./schema";

export const finAccountKindEnum = pgEnum("fin_account_kind", ["bank", "wallet", "card", "cash"]);
export const finCategoryKindEnum = pgEnum("fin_category_kind", ["income", "expense"]);
export const finDirectionEnum = pgEnum("fin_direction", ["in", "out"]);
export const finTxnKindEnum = pgEnum("fin_txn_kind", ["income", "expense", "transfer", "adjustment"]);
export const finTxnSourceEnum = pgEnum("fin_txn_source", [
  "manual",
  "expense",
  "invoice_payment",
  "bill_payment",
  "payroll_remittance",
  "payroll_remittance_fee",
  "payroll_disbursement",
  "statement",
]);
export const finInvoiceKindEnum = pgEnum("fin_invoice_kind", ["one_off", "milestone", "retainer"]);
export const finInvoiceStatusEnum = pgEnum("fin_invoice_status", ["draft", "open", "paid", "written_off", "void"]);
export const finRetainerCadenceEnum = pgEnum("fin_retainer_cadence", ["monthly", "quarterly", "annual"]);
export const finRetainerStatusEnum = pgEnum("fin_retainer_status", ["active", "paused", "ended"]);
export const finBillStatusEnum = pgEnum("fin_bill_status", ["open", "paid", "void"]);
export const finStatementLineStatusEnum = pgEnum("fin_statement_line_status", ["unmatched", "matched", "ignored", "created"]);

export const finAccounts = pgTable(
  "fin_accounts",
  {
    id: pk(),
    name: text("name").notNull(),
    kind: finAccountKindEnum("kind").notNull(),
    currency: currency("currency").notNull(),
    institution: text("institution"),
    country: text("country"),
    /** Last four digits only; full account numbers are never stored here. */
    last4: text("last4"),
    openingBalanceMinor: moneyMinor("opening_balance_minor").notNull().default(0),
    openingDate: date("opening_date", { mode: "string" }).notNull(),
    /** Statement balance confirmed through this date (FINX-08). */
    reconciledThrough: date("reconciled_through", { mode: "string" }),
    reconciledBalanceMinor: moneyMinor("reconciled_balance_minor"),
    notes: text("notes"),
    archivedAt: tstz("archived_at"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("fin_accounts_name_uq").on(t.name)],
);

/** Chart of accounts: income and expense categories (FINX-07). */
export const finCategories = pgTable(
  "fin_categories",
  {
    id: pk(),
    name: text("name").notNull(),
    kind: finCategoryKindEnum("kind").notNull(),
    description: text("description"),
    /** Payroll, transfer fees and the like: created and used by the system, never archived. */
    system: boolean("system").notNull().default(false),
    /** Standing monthly budget in USD minor units (FINX-09 budgets vs actual); null = no budget. */
    monthlyBudgetUsdMinor: moneyMinor("monthly_budget_usd_minor"),
    archivedAt: tstz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("fin_categories_kind_name_uq").on(t.kind, t.name)],
);

export const finRetainers = pgTable(
  "fin_retainers",
  {
    id: pk(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    amountMinor: moneyMinor("amount_minor").notNull(),
    currency: currency("currency").notNull(),
    cadence: finRetainerCadenceEnum("cadence").notNull(),
    startOn: date("start_on", { mode: "string" }).notNull(),
    endOn: date("end_on", { mode: "string" }),
    /** Days after the invoice date that payment is due. */
    paymentTermsDays: integer("payment_terms_days").notNull().default(15),
    /** Alert Super Admins this many days before `end_on`. */
    renewalNoticeDays: integer("renewal_notice_days").notNull().default(30),
    status: finRetainerStatusEnum("status").notNull().default("active"),
    renewalAlertedFor: date("renewal_alerted_for", { mode: "string" }),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("fin_retainers_client_idx").on(t.clientId)],
);

export const finInvoices = pgTable(
  "fin_invoices",
  {
    id: pk(),
    /** INV-2026-0001 */
    number: text("number").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** The accepted proposal a milestone invoice bills against (proposals live in the main schema). */
    proposalId: uuid("proposal_id"),
    retainerId: uuid("retainer_id").references(() => finRetainers.id, { onDelete: "set null" }),
    /** First day of the retainer period this invoice bills (idempotency with retainer_id). */
    periodStart: date("period_start", { mode: "string" }),
    kind: finInvoiceKindEnum("kind").notNull(),
    title: text("title").notNull(),
    currency: currency("currency").notNull(),
    amountMinor: moneyMinor("amount_minor").notNull(),
    issuedOn: date("issued_on", { mode: "string" }).notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    status: finInvoiceStatusEnum("status").notNull().default("open"),
    writtenOffMinor: moneyMinor("written_off_minor").notNull().default(0),
    writeOffReason: text("write_off_reason"),
    lastReminderOn: date("last_reminder_on", { mode: "string" }),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("fin_invoices_number_uq").on(t.number),
    uniqueIndex("fin_invoices_retainer_period_uq").on(t.retainerId, t.periodStart).where(sql`${t.retainerId} IS NOT NULL`),
    index("fin_invoices_client_idx").on(t.clientId),
    index("fin_invoices_due_idx").on(t.dueOn),
  ],
);

export const finBills = pgTable(
  "fin_bills",
  {
    id: pk(),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "restrict" }),
    payee: text("payee").notNull(),
    description: text("description").notNull(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => finCategories.id, { onDelete: "restrict" }),
    currency: currency("currency").notNull(),
    amountMinor: moneyMinor("amount_minor").notNull(),
    billDate: date("bill_date", { mode: "string" }).notNull(),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    status: finBillStatusEnum("status").notNull().default("open"),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    attachmentFileId: uuid("attachment_file_id"),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("fin_bills_due_idx").on(t.dueOn)],
);

export const finTransactions = pgTable(
  "fin_transactions",
  {
    id: pk(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => finAccounts.id, { onDelete: "restrict" }),
    direction: finDirectionEnum("direction").notNull(),
    kind: finTxnKindEnum("kind").notNull(),
    /** Positive, in the account's currency. */
    amountMinor: moneyMinor("amount_minor").notNull(),
    currency: currency("currency").notNull(),
    /** USD value at the rate used at entry. */
    usdAmountMinor: moneyMinor("usd_amount_minor").notNull(),
    /** Units of `currency` per 1 USD at entry ("1" for USD). */
    fxRate: numeric("fx_rate", { precision: 20, scale: 10 }).notNull(),
    occurredOn: date("occurred_on", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    counterparty: text("counterparty"),
    categoryId: uuid("category_id").references(() => finCategories.id, { onDelete: "restrict" }),
    clientId: uuid("client_id").references(() => clients.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "set null" }),
    invoiceId: uuid("invoice_id").references(() => finInvoices.id, { onDelete: "restrict" }),
    billId: uuid("bill_id").references(() => finBills.id, { onDelete: "restrict" }),
    /** Both sides of a transfer share this id. */
    transferGroupId: uuid("transfer_group_id"),
    /** Transfer fee paid on top (in this side's currency); part of the effective rate. */
    feeMinor: moneyMinor("fee_minor").notNull().default(0),
    source: finTxnSourceEnum("source").notNull().default("manual"),
    sourceId: uuid("source_id"),
    attachmentFileId: uuid("attachment_file_id"),
    notes: text("notes"),
    reconciledAt: tstz("reconciled_at"),
    deletedAt: tstz("deleted_at"),
    deletedBy: uuid("deleted_by").references(() => employees.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("fin_txn_account_idx").on(t.accountId, t.occurredOn),
    index("fin_txn_occurred_idx").on(t.occurredOn),
    index("fin_txn_invoice_idx").on(t.invoiceId),
    index("fin_txn_bill_idx").on(t.billId),
    index("fin_txn_transfer_idx").on(t.transferGroupId),
    uniqueIndex("fin_txn_source_uq").on(t.source, t.sourceId, t.direction).where(sql`${t.sourceId} IS NOT NULL`),
  ],
);

/** Every change to a transaction, newest last (FINX-07). */
export const finTransactionHistory = pgTable(
  "fin_transaction_history",
  {
    id: pk(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => finTransactions.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    changedBy: uuid("changed_by").references(() => employees.id, { onDelete: "set null" }),
    before: jsonb("before"),
    after: jsonb("after"),
    createdAt: createdAt(),
  },
  (t) => [index("fin_txn_history_txn_idx").on(t.transactionId)],
);

export const finStatementImports = pgTable("fin_statement_imports", {
  id: pk(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => finAccounts.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  lineCount: integer("line_count").notNull().default(0),
  duplicateCount: integer("duplicate_count").notNull().default(0),
  importedBy: uuid("imported_by").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const finStatementLines = pgTable(
  "fin_statement_lines",
  {
    id: pk(),
    importId: uuid("import_id")
      .notNull()
      .references(() => finStatementImports.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => finAccounts.id, { onDelete: "cascade" }),
    postedOn: date("posted_on", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    /** Signed: money in is positive, money out negative, in the account's currency. */
    amountMinor: moneyMinor("amount_minor").notNull(),
    reference: text("reference"),
    /** Same date + amount + description + reference on the same account = the same line. */
    fingerprint: text("fingerprint").notNull(),
    status: finStatementLineStatusEnum("status").notNull().default("unmatched"),
    transactionId: uuid("transaction_id").references(() => finTransactions.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("fin_statement_lines_fp_uq").on(t.accountId, t.fingerprint), index("fin_statement_lines_account_idx").on(t.accountId, t.postedOn)],
);
