import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit, auditRead } from "@/platform/audit";
import { assertWritable, authorize, can, hasAny } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { cancelApprovalRequest, createApprovalRequest, employeesWithPermission } from "@/platform/approvals";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { fromMajor, isCurrency, money, toMajorString, type Currency, type Money } from "@/platform/money";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { createFileUrl, storeFile } from "@/platform/storage";
import { booksToday } from "./books-zone";
import { employees, teamMemberships, teams } from "@/modules/org/schema";
import { payrollNameSql } from "@/modules/org/legal-name";
import {
  disbursements,
  payrollItems,
  payrollRuns,
  remittances,
  salarySlips,
} from "@/modules/payroll/schema";
import { expenseCategories, expenses, financeSettings, recurringExpenses, vendors, type expensePaymentMethodEnum } from "./schema";
import { monthEnd } from "@/modules/payroll/slip";
import { rateDeviationBps } from "@/modules/payroll/calc";
import { getPayrollSettingsRow } from "@/modules/payroll/internal";
import { convertExpense, day, expenseCurrencies, isRate, major, num, text, toCsv, type BookCurrencies, type ExportCell } from "./fx";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";

/** The company's book currencies (company settings). */
async function bookCurrencies(): Promise<BookCurrencies> {
  const region = await loadRegion();
  return { base: region.baseCurrency, payout: payoutCurrencyOf(region) };
}

/**
 * A payroll item's amount as the employee's slips state it (FIN-04/05): the latest slip
 * revision once published (corrections never touch payroll_items), else the run item.
 */
function slipAmountSql(column: "grossMinor" | "deductionsMinor" | "netMinor") {
  const itemCol = payrollItems[column];
  const slipCol = salarySlips[column];
  return sql<string>`coalesce((select ${slipCol} from ${salarySlips} where ${salarySlips.itemId} = ${payrollItems.id} order by ${salarySlips.revision} desc limit 1), ${itemCol})`;
}

export const EXPENSE_APPROVAL_TYPE = "finance.expense";
export const RECEIPT_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

export type PaymentMethod = (typeof expensePaymentMethodEnum.enumValues)[number];

/**
 * Finance is company-wide (like payroll's `canPayroll`): finance.view, finance.manage and
 * expenses.* count ONLY at org scope. `ORG_ONLY_PERMISSIONS` makes `can()`, `authorize()` and
 * `hasAny()` treat a narrower (team/self) grant as not held, so every check in this module
 * refuses it; the Access API refuses to create one.
 */
function canSeeFinance(actor: Actor) {
  return hasAny(actor, ["finance.view", "expenses.manage", "expenses.approve"]);
}

function requireFinanceReader(actor: Actor) {
  if (!canSeeFinance(actor)) throw new ForbiddenError("Finance is limited to finance staff.");
}

function normalizeRate(rate: string): string {
  const [w, f = ""] = rate.split(".");
  return `${w}.${f.slice(0, 6).padEnd(6, "0")}`;
}

// ============================================================ settings, categories, vendors (FIN-02)

export async function getFinanceSettingsRow(conn: DbOrTx = db) {
  const [row] = await conn.select().from(financeSettings).where(eq(financeSettings.id, "finance"));
  if (row) return row;
  await conn.insert(financeSettings).values({ id: "finance" }).onConflictDoNothing();
  const [again] = await conn.select().from(financeSettings).where(eq(financeSettings.id, "finance"));
  return again;
}

export async function getFinanceSettings(actor: Actor) {
  requireFinanceReader(actor);
  const s = await getFinanceSettingsRow();
  return { approvalThreshold: money(s.approvalThresholdUsdMinor, (await bookCurrencies()).base), updatedAt: s.updatedAt };
}

export async function updateFinanceSettings(actor: Actor, input: { approvalThreshold: string }) {
  assertWritable(actor);
  authorize(actor, "finance.manage");
  let t: Money;
  try {
    t = fromMajor(input.approvalThreshold, (await bookCurrencies()).base);
    if (t.amount < 0) throw new Error("neg");
  } catch {
    throw new DomainError("Enter an amount like 500.", { approvalThreshold: ["Invalid amount"] });
  }
  await getFinanceSettingsRow();
  await db.update(financeSettings).set({ approvalThresholdUsdMinor: t.amount, updatedBy: actor.employeeId }).where(eq(financeSettings.id, "finance"));
  await audit(actor, "finance.settings.update", { type: "finance_settings", id: "finance" }, { fields: ["approvalThreshold"] });
}

export async function listCategories(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  requireFinanceReader(actor);
  const rows = await db
    .select({
      id: expenseCategories.id,
      name: expenseCategories.name,
      description: expenseCategories.description,
      archivedAt: expenseCategories.archivedAt,
      count: sql<number>`(select count(*)::int from expenses e where e.category_id = ${expenseCategories.id})`,
    })
    .from(expenseCategories)
    .orderBy(asc(expenseCategories.name));
  return rows.filter((r) => opts.includeArchived || !r.archivedAt).map((r) => ({ ...r, archived: Boolean(r.archivedAt) }));
}

export async function saveCategory(actor: Actor, input: { id?: string | null; name: string; description?: string | null; archived?: boolean }) {
  assertWritable(actor);
  authorize(actor, "finance.manage");
  const name = input.name.trim();
  if (!name) throw new DomainError("Name the category.", { name: ["Required"] });
  const values = { name, description: input.description?.trim() || null, archivedAt: input.archived ? new Date() : null };
  try {
    if (input.id) {
      await db.update(expenseCategories).set(values).where(eq(expenseCategories.id, input.id));
      await audit(actor, "finance.category.update", { type: "expense_category", id: input.id });
      return { id: input.id };
    }
    const [row] = await db.insert(expenseCategories).values(values).returning();
    await audit(actor, "finance.category.create", { type: "expense_category", id: row.id });
    return { id: row.id };
  } catch (err) {
    if ((err as { cause?: { code?: string } })?.cause?.code === "23505") throw new ConflictError(`A category named "${name}" already exists.`);
    throw err;
  }
}

export async function listVendors(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  requireFinanceReader(actor);
  const rows = await db
    .select({
      id: vendors.id,
      name: vendors.name,
      website: vendors.website,
      notes: vendors.notes,
      archivedAt: vendors.archivedAt,
      count: sql<number>`(select count(*)::int from expenses e where e.vendor_id = ${vendors.id})`,
    })
    .from(vendors)
    .orderBy(asc(vendors.name));
  return rows.filter((r) => opts.includeArchived || !r.archivedAt).map((r) => ({ ...r, archived: Boolean(r.archivedAt) }));
}

export async function saveVendor(actor: Actor, input: { id?: string | null; name: string; website?: string | null; notes?: string | null; archived?: boolean }) {
  assertWritable(actor);
  if (!can(actor, "finance.manage") && !can(actor, "expenses.manage")) throw new ForbiddenError("You cannot manage vendors.");
  const name = input.name.trim();
  if (!name) throw new DomainError("Name the vendor.", { name: ["Required"] });
  const website = input.website?.trim() || null;
  if (website && !/^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(website)) throw new DomainError("Enter a website like example.com.", { website: ["Invalid"] });
  const values = { name, website, notes: input.notes?.trim() || null, archivedAt: input.archived ? new Date() : null };
  try {
    if (input.id) {
      if (!can(actor, "finance.manage")) throw new ForbiddenError("Only finance managers can edit vendors.");
      await db.update(vendors).set(values).where(eq(vendors.id, input.id));
      await audit(actor, "finance.vendor.update", { type: "vendor", id: input.id });
      return { id: input.id };
    }
    const [row] = await db.insert(vendors).values(values).returning();
    await audit(actor, "finance.vendor.create", { type: "vendor", id: row.id });
    return { id: row.id };
  } catch (err) {
    if ((err as { cause?: { code?: string } })?.cause?.code === "23505") throw new ConflictError(`A vendor named "${name}" already exists.`);
    throw err;
  }
}

/** Latest payroll effective rate on/before `date` (falls back to the latest overall). */
export async function defaultFxRate(conn: DbOrTx, date: string): Promise<string | null> {
  const [onOrBefore] = await conn
    .select({ rate: remittances.effectiveRate })
    .from(remittances)
    .where(and(isNull(remittances.voidedAt), lte(remittances.receivedOn, date)))
    .orderBy(desc(remittances.receivedOn))
    .limit(1);
  if (onOrBefore) return normalizeRate(onOrBefore.rate);
  const [latest] = await conn.select({ rate: remittances.effectiveRate }).from(remittances).where(isNull(remittances.voidedAt)).orderBy(desc(remittances.receivedOn)).limit(1);
  return latest ? normalizeRate(latest.rate) : null;
}

export async function suggestRate(actor: Actor, date: string) {
  requireFinanceReader(actor);
  return defaultFxRate(db, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : (await booksToday()));
}

// ============================================================ expenses (FIN-01/03)

export interface ExpenseInput {
  description: string;
  categoryId: string;
  vendorId?: string | null;
  incurredOn: string;
  amount: string;
  currency: string;
  paymentMethod: PaymentMethod;
  teamId?: string | null;
  fxRate?: string | null;
  notes?: string | null;
}

interface ParsedExpense {
  description: string;
  categoryId: string;
  vendorId: string | null;
  incurredOn: string;
  amount: Money;
  usd: Money;
  pkr: Money;
  fxRate: string;
  fxRateSource: "payroll_run" | "manual" | "same_currency";
  paymentMethod: PaymentMethod;
  teamId: string | null;
  notes: string | null;
  /**
   * USD value the approval threshold is checked against (FIN-03): never lower than the value
   * at the system reference rate, so typing a rate cannot shrink an expense below it.
   */
  thresholdUsd: Money;
  /** Why the typed rate alone forces approval (it departs from the payroll rate, or cannot be checked). */
  rateConcern: string | null;
}

/** Does the expense need the approval inbox (FIN-03)? Reasons go into the approval summary. */
function approvalNeed(p: ParsedExpense, thresholdUsdMinor: number): { needed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (p.thresholdUsd.amount > thresholdUsdMinor) reasons.push("above the approval threshold");
  if (p.rateConcern) reasons.push(p.rateConcern);
  return { needed: reasons.length > 0, reasons };
}

async function parseExpense(conn: DbOrTx, input: ExpenseInput): Promise<ParsedExpense> {
  const fieldErrors: Record<string, string[]> = {};
  const description = input.description?.trim();
  if (!description) fieldErrors.description = ["Describe the expense"];
  if (!input.categoryId) fieldErrors.categoryId = ["Choose a category"];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.incurredOn ?? "")) fieldErrors.incurredOn = ["Pick a date"];
  else if (input.incurredOn > (await booksToday())) fieldErrors.incurredOn = ["Expenses cannot be in the future"];
  const pair = await bookCurrencies();
  const allowed = expenseCurrencies(pair);
  if (!allowed.includes(input.currency as Currency)) fieldErrors.currency = [`Choose ${allowed.join(" or ")}`];
  let amount: Money | null = null;
  if (isCurrency(input.currency)) {
    try {
      amount = fromMajor(input.amount, input.currency as Currency);
      if (amount.amount <= 0) throw new Error("zero");
    } catch {
      fieldErrors.amount = ["Enter an amount greater than zero"];
    }
  }
  if (Object.keys(fieldErrors).length) throw new DomainError("Please check the highlighted fields.", fieldErrors);
  const [cat] = await conn.select().from(expenseCategories).where(eq(expenseCategories.id, input.categoryId));
  if (!cat || cat.archivedAt) throw new DomainError("Choose an active category.", { categoryId: ["Unknown category"] });
  if (input.vendorId) {
    const [v] = await conn.select().from(vendors).where(eq(vendors.id, input.vendorId));
    if (!v) throw new DomainError("Choose a known vendor.", { vendorId: ["Unknown vendor"] });
  }
  if (input.teamId) {
    const [t] = await conn.select().from(teams).where(eq(teams.id, input.teamId));
    if (!t) throw new DomainError("Choose a known team.", { teamId: ["Unknown team"] });
  }
  const typed = input.fxRate?.trim();
  // The system reference rate: the payroll effective rate on/before the expense date.
  const reference = await defaultFxRate(conn, input.incurredOn);
  let fxRate: string;
  let fxRateSource: ParsedExpense["fxRateSource"];
  if (pair.base === pair.payout) {
    // One book currency: nothing to convert.
    fxRate = "1";
    fxRateSource = "same_currency";
  } else if (typed) {
    if (!isRate(typed)) throw new DomainError(`Rates are ${pair.payout} per 1 ${pair.base}, like 280.15.`, { fxRate: ["Invalid rate"] });
    fxRate = typed;
    fxRateSource = "manual";
  } else {
    if (!reference) throw new DomainError(`No payroll rate is on record yet. Enter the ${pair.payout} per ${pair.base} rate used.`, { fxRate: ["Required"] });
    fxRate = reference;
    fxRateSource = "payroll_run";
  }
  const converted = convertExpense(amount!, fxRate, pair);
  // A typed rate can only make the threshold check stricter, never looser (FIN-03).
  let thresholdUsd = converted.usd;
  let rateConcern: string | null = null;
  if (fxRateSource === "manual") {
    if (reference) {
      const atReference = convertExpense(amount!, reference, pair).usd;
      if (atReference.amount > thresholdUsd.amount) thresholdUsd = atReference;
      const { rateDeviationBps: maxBps } = await getPayrollSettingsRow(conn);
      const deviation = rateDeviationBps(reference, fxRate);
      if (deviation > maxBps) rateConcern = `the typed rate differs from the payroll rate (${reference}) by ${(deviation / 100).toFixed(2)}%`;
    } else if (amount!.currency !== pair.base) {
      rateConcern = "there is no payroll rate on record to check the typed rate against";
    }
  }
  return {
    description: description!,
    categoryId: input.categoryId,
    vendorId: input.vendorId || null,
    incurredOn: input.incurredOn,
    amount: amount!,
    usd: converted.usd,
    pkr: converted.pkr,
    fxRate,
    fxRateSource,
    paymentMethod: input.paymentMethod,
    teamId: input.teamId || null,
    notes: input.notes?.trim() || null,
    thresholdUsd,
    rateConcern,
  };
}

async function routeForApproval(tx: DbOrTx, actor: Actor, expenseId: string, p: ParsedExpense, reasons: string[]) {
  const approvers = await employeesWithPermission("expenses.approve", tx, { excludeId: actor.employeeId });
  const req = await createApprovalRequest(tx, {
    type: EXPENSE_APPROVAL_TYPE,
    subjectType: "expense",
    subjectId: expenseId,
    requesterId: actor.employeeId,
    title: `Expense: ${p.description}`,
    summary: `${p.amount.currency} expense on ${p.incurredOn}${reasons.length ? `: needs approval because ${reasons.join(" and ")}` : ""}`,
    href: `/finance/expenses?expense=${expenseId}`,
    data: { expenseId, reasons },
    steps: [{ label: "Finance approver", approverIds: approvers }],
  });
  await tx.update(expenses).set({ status: "pending_approval", approvalRequestId: req.id }).where(eq(expenses.id, expenseId));
  return req.id;
}

/** Record an expense; above the threshold it waits in the approval inbox (FIN-03). */
export async function createExpense(actor: Actor, input: ExpenseInput, receipt: { filename: string; body: Buffer } | null, opts: { recurringId?: string; recurringPeriod?: string; conn?: DbOrTx } = {}) {
  assertWritable(actor);
  authorize(actor, "expenses.manage");
  const run = async (tx: DbOrTx) => {
    const p = await parseExpense(tx, input);
    const settings = await getFinanceSettingsRow(tx);
    const need = approvalNeed(p, settings.approvalThresholdUsdMinor);
    const needsApproval = need.needed;
    const [row] = await tx
      .insert(expenses)
      .values({
        description: p.description,
        categoryId: p.categoryId,
        vendorId: p.vendorId,
        incurredOn: p.incurredOn,
        amountMinor: p.amount.amount,
        currency: p.amount.currency,
        usdAmountMinor: p.usd.amount,
        pkrAmountMinor: p.pkr.amount,
        fxRate: p.fxRate,
        fxRateSource: p.fxRateSource,
        paymentMethod: p.paymentMethod,
        teamId: p.teamId,
        notes: p.notes,
        status: "recorded",
        recurringId: opts.recurringId ?? null,
        recurringPeriod: opts.recurringPeriod ?? null,
        createdBy: actor.kind === "user" ? actor.employeeId : null,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return null;
    if (receipt) {
      const file = await storeFile(actor, { ownerKind: "finance.receipt", ownerId: row.id, filename: receipt.filename, body: receipt.body, allowedTypes: RECEIPT_TYPES, maxBytes: 10 * 1024 * 1024, immutable: true, tx });
      await tx.update(expenses).set({ receiptFileId: file.id }).where(eq(expenses.id, row.id));
    }
    let approvalRequestId: string | null = null;
    if (needsApproval) approvalRequestId = await routeForApproval(tx, actor, row.id, p, need.reasons);
    await audit(actor, "finance.expense.create", { type: "expense", id: row.id }, { needsApproval, currency: p.amount.currency, recurring: Boolean(opts.recurringId) }, { tx });
    return { id: row.id, status: needsApproval ? ("pending_approval" as const) : ("recorded" as const), approvalRequestId };
  };
  return opts.conn ? run(opts.conn) : db.transaction(run);
}

/** Edit a recorded or rejected expense (re-routed for approval if now above the threshold). */
export async function updateExpense(actor: Actor, id: string, input: ExpenseInput) {
  assertWritable(actor);
  authorize(actor, "expenses.manage");
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(expenses).where(eq(expenses.id, id)).for("update");
    if (!row) throw new NotFoundError("Expense not found.");
    if (row.status === "pending_approval") throw new ConflictError("This expense is waiting for approval. Withdraw it before editing.");
    if (row.status === "approved") throw new ConflictError("Approved expenses are final. Record a correcting entry instead.");
    const p = await parseExpense(tx, input);
    const settings = await getFinanceSettingsRow(tx);
    await tx
      .update(expenses)
      .set({
        description: p.description,
        categoryId: p.categoryId,
        vendorId: p.vendorId,
        incurredOn: p.incurredOn,
        amountMinor: p.amount.amount,
        currency: p.amount.currency,
        usdAmountMinor: p.usd.amount,
        pkrAmountMinor: p.pkr.amount,
        fxRate: p.fxRate,
        fxRateSource: p.fxRateSource,
        paymentMethod: p.paymentMethod,
        teamId: p.teamId,
        notes: p.notes,
        status: "recorded",
        approvalRequestId: null,
        decidedAt: null,
        decidedBy: null,
        decisionComment: null,
      })
      .where(eq(expenses.id, id));
    const need = approvalNeed(p, settings.approvalThresholdUsdMinor);
    const needsApproval = need.needed;
    if (needsApproval) await routeForApproval(tx, actor, id, p, need.reasons);
    await audit(actor, "finance.expense.update", { type: "expense", id }, { needsApproval, fields: Object.keys(input) }, { tx });
    return { status: needsApproval ? "pending_approval" : "recorded" };
  });
}

export async function withdrawExpense(actor: Actor, id: string) {
  assertWritable(actor);
  authorize(actor, "expenses.manage");
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(expenses).where(eq(expenses.id, id)).for("update");
    if (!row || row.status !== "pending_approval" || !row.approvalRequestId) throw new ConflictError("This expense is not waiting for approval.");
    await cancelApprovalRequest(tx, actor, row.approvalRequestId);
    await tx.update(expenses).set({ status: "rejected", decisionComment: "Withdrawn by the requester", approvalRequestId: null }).where(eq(expenses.id, id));
    await audit(actor, "finance.expense.withdraw", { type: "expense", id }, {}, { tx });
  });
}

export async function attachReceipt(actor: Actor, expenseId: string, receipt: { filename: string; body: Buffer } | null) {
  assertWritable(actor);
  authorize(actor, "expenses.manage");
  if (!receipt) throw new DomainError("Choose a receipt file.", { file: ["Required"] });
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(expenses).where(eq(expenses.id, expenseId)).for("update");
    if (!row) throw new NotFoundError("Expense not found.");
    if (row.receiptFileId) throw new ConflictError("A receipt is already attached. Receipts are evidence and cannot be replaced.");
    const file = await storeFile(actor, { ownerKind: "finance.receipt", ownerId: row.id, filename: receipt.filename, body: receipt.body, allowedTypes: RECEIPT_TYPES, maxBytes: 10 * 1024 * 1024, immutable: true, tx });
    await tx.update(expenses).set({ receiptFileId: file.id }).where(eq(expenses.id, row.id));
    await audit(actor, "finance.expense.receipt", { type: "expense", id: row.id }, { fileId: file.id }, { tx });
    return { fileId: file.id };
  });
}

export async function getReceiptUrl(actor: Actor, expenseId: string) {
  requireFinanceReader(actor);
  const [row] = await db.select({ f: expenses.receiptFileId }).from(expenses).where(eq(expenses.id, expenseId));
  if (!row?.f) throw new NotFoundError("No receipt attached.");
  return createFileUrl(actor, row.f);
}

export interface ExpenseRow {
  id: string;
  description: string;
  categoryId: string;
  categoryName: string;
  vendorId: string | null;
  vendorName: string | null;
  teamId: string | null;
  teamName: string | null;
  incurredOn: string;
  amount: Money;
  usd: Money;
  pkr: Money;
  fxRate: string;
  fxRateSource: string;
  paymentMethod: PaymentMethod;
  status: "pending_approval" | "approved" | "rejected" | "recorded";
  hasReceipt: boolean;
  notes: string | null;
  decisionComment: string | null;
  createdByName: string | null;
  recurring: boolean;
  createdAt: Date;
}

export async function listExpenses(actor: Actor, filters: { from?: string; to?: string } = {}): Promise<ExpenseRow[]> {
  requireFinanceReader(actor);
  const createdBy = employees;
  const rows = await db
    .select({
      e: expenses,
      categoryName: expenseCategories.name,
      vendorName: vendors.name,
      teamName: teams.name,
      createdByName: createdBy.displayName,
    })
    .from(expenses)
    .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
    .leftJoin(vendors, eq(vendors.id, expenses.vendorId))
    .leftJoin(teams, eq(teams.id, expenses.teamId))
    .leftJoin(createdBy, eq(createdBy.id, expenses.createdBy))
    .where(and(filters.from ? gte(expenses.incurredOn, filters.from) : undefined, filters.to ? lte(expenses.incurredOn, filters.to) : undefined))
    .orderBy(desc(expenses.incurredOn), desc(expenses.createdAt));
  const pair = await bookCurrencies();
  return rows.map(({ e, categoryName, vendorName, teamName, createdByName }) => ({
    id: e.id,
    description: e.description,
    categoryId: e.categoryId,
    categoryName,
    vendorId: e.vendorId,
    vendorName,
    teamId: e.teamId,
    teamName,
    incurredOn: e.incurredOn,
    amount: money(e.amountMinor, e.currency as Currency),
    usd: money(e.usdAmountMinor, pair.base),
    pkr: money(e.pkrAmountMinor, pair.payout),
    fxRate: normalizeRate(e.fxRate),
    fxRateSource: e.fxRateSource,
    paymentMethod: e.paymentMethod,
    status: e.status,
    hasReceipt: Boolean(e.receiptFileId),
    notes: e.notes,
    decisionComment: e.decisionComment,
    createdByName,
    recurring: Boolean(e.recurringId),
    createdAt: e.createdAt,
  }));
}

export async function listTeamsForFinance(actor: Actor) {
  requireFinanceReader(actor);
  return db.select({ id: teams.id, name: teams.name }).from(teams).where(isNull(teams.archivedAt)).orderBy(asc(teams.name));
}

// ============================================================ recurring expenses (FIN-02)

export interface RecurringInput {
  description: string;
  categoryId: string;
  vendorId?: string | null;
  amount: string;
  currency: string;
  paymentMethod: PaymentMethod;
  teamId?: string | null;
  dayOfMonth: number;
  startMonth: string;
  endMonth?: string | null;
  notes?: string | null;
}

function monthStart(value: string, field: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(value ?? "");
  if (!m) throw new DomainError("Pick a month.", { [field]: ["Required"] });
  return `${m[1]}-${m[2]}-01`;
}

export async function listRecurring(actor: Actor) {
  requireFinanceReader(actor);
  const rows = await db
    .select({ r: recurringExpenses, categoryName: expenseCategories.name, vendorName: vendors.name, teamName: teams.name })
    .from(recurringExpenses)
    .innerJoin(expenseCategories, eq(expenseCategories.id, recurringExpenses.categoryId))
    .leftJoin(vendors, eq(vendors.id, recurringExpenses.vendorId))
    .leftJoin(teams, eq(teams.id, recurringExpenses.teamId))
    .orderBy(asc(recurringExpenses.description));
  const last = await db
    .select({ id: expenses.recurringId, period: sql<string>`max(${expenses.recurringPeriod})` })
    .from(expenses)
    .where(sql`${expenses.recurringId} IS NOT NULL`)
    .groupBy(expenses.recurringId);
  const lastBy = new Map(last.map((l) => [l.id, l.period]));
  return rows.map(({ r, categoryName, vendorName, teamName }) => ({
    id: r.id,
    description: r.description,
    categoryId: r.categoryId,
    categoryName,
    vendorId: r.vendorId,
    vendorName,
    teamId: r.teamId,
    teamName,
    amount: money(r.amountMinor, r.currency as Currency),
    paymentMethod: r.paymentMethod,
    dayOfMonth: r.dayOfMonth,
    startMonth: r.startMonth,
    endMonth: r.endMonth,
    notes: r.notes,
    paused: Boolean(r.pausedAt),
    lastGenerated: lastBy.get(r.id) ?? null,
  }));
}

export async function saveRecurring(actor: Actor, input: RecurringInput & { id?: string | null }) {
  assertWritable(actor);
  authorize(actor, "finance.manage");
  const description = input.description?.trim();
  if (!description) throw new DomainError("Describe the recurring expense.", { description: ["Required"] });
  const allowed = expenseCurrencies(await bookCurrencies());
  if (!allowed.includes(input.currency as Currency)) throw new DomainError(`Choose ${allowed.join(" or ")}.`, { currency: ["Required"] });
  let amount: Money;
  try {
    amount = fromMajor(input.amount, input.currency as Currency);
    if (amount.amount <= 0) throw new Error("zero");
  } catch {
    throw new DomainError("Enter an amount greater than zero.", { amount: ["Invalid"] });
  }
  const dom = Number(input.dayOfMonth);
  if (!Number.isInteger(dom) || dom < 1 || dom > 28) throw new DomainError("Pick a day between 1 and 28.", { dayOfMonth: ["1–28"] });
  const startMonth = monthStart(input.startMonth, "startMonth");
  const endMonth = input.endMonth ? monthStart(input.endMonth, "endMonth") : null;
  if (endMonth && endMonth < startMonth) throw new DomainError("The end month is before the start month.", { endMonth: ["Before start"] });
  const values = {
    description,
    categoryId: input.categoryId,
    vendorId: input.vendorId || null,
    amountMinor: amount.amount,
    currency: amount.currency,
    paymentMethod: input.paymentMethod,
    teamId: input.teamId || null,
    dayOfMonth: dom,
    startMonth,
    endMonth,
    notes: input.notes?.trim() || null,
  };
  if (input.id) {
    await db.update(recurringExpenses).set(values).where(eq(recurringExpenses.id, input.id));
    await audit(actor, "finance.recurring.update", { type: "recurring_expense", id: input.id });
    return { id: input.id };
  }
  const [row] = await db
    .insert(recurringExpenses)
    .values({ ...values, createdBy: actor.employeeId })
    .returning();
  await audit(actor, "finance.recurring.create", { type: "recurring_expense", id: row.id });
  return { id: row.id };
}

export async function setRecurringPaused(actor: Actor, id: string, paused: boolean) {
  assertWritable(actor);
  authorize(actor, "finance.manage");
  await db
    .update(recurringExpenses)
    .set({ pausedAt: paused ? new Date() : null })
    .where(eq(recurringExpenses.id, id));
  await audit(actor, paused ? "finance.recurring.pause" : "finance.recurring.resume", { type: "recurring_expense", id });
}

/**
 * Materialize recurring entries due on or before `asOf` (worker cron; also callable by a
 * finance manager). Idempotent via the unique (recurring_id, recurring_period) index.
 */
export async function generateRecurringExpenses(actor: Actor, asOfIn?: string): Promise<{ created: number; pendingApproval: number }> {
  const asOf = asOfIn ?? (await booksToday());
  authorize(actor, "expenses.manage");
  const month = `${asOf.slice(0, 7)}-01`;
  const day = Number(asOf.slice(8, 10));
  const templates = await db
    .select()
    .from(recurringExpenses)
    .where(and(isNull(recurringExpenses.pausedAt), lte(recurringExpenses.startMonth, month)));
  let created = 0;
  let pending = 0;
  for (const t of templates) {
    if (t.endMonth && t.endMonth < month) continue;
    if (t.dayOfMonth > day) continue;
    const incurredOn = `${month.slice(0, 8)}${String(t.dayOfMonth).padStart(2, "0")}`;
    // Entries are recorded on behalf of the template's creator (so approvals route to someone else).
    const owner = t.createdBy ? await loadActorForEmployee(t.createdBy, { userId: null, sessionId: null }) : null;
    if (!owner || !can(owner, "expenses.manage")) continue;
    try {
      const res = await createExpense(
        owner,
        {
          description: t.description,
          categoryId: t.categoryId,
          vendorId: t.vendorId,
          incurredOn,
          amount: toMajorString(money(t.amountMinor, t.currency as Currency)),
          currency: t.currency,
          paymentMethod: t.paymentMethod,
          teamId: t.teamId,
          notes: t.notes ? `${t.notes} (recurring)` : "Generated from a recurring expense",
        },
        null,
        { recurringId: t.id, recurringPeriod: month },
      );
      if (res) {
        created++;
        if (res.status === "pending_approval") pending++;
      }
    } catch (err) {
      if (err instanceof DomainError || err instanceof ConflictError) continue;
      throw err;
    }
  }
  if (created > 0) {
    const managers = await employeesWithPermission("finance.manage", db);
    await notify({
      to: managers,
      type: "finance.recurring.generated",
      title: `${created} recurring expense${created === 1 ? "" : "s"} recorded for ${new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}T00:00:00Z`))}`,
      body: pending ? `${pending} need approval because they are above the threshold.` : undefined,
      href: "/finance/expenses",
      dedupeKey: `recurring:${month}:${created}`,
    });
  }
  if (actor.kind === "user") await audit(actor, "finance.recurring.generate", { type: "recurring_expense" }, { created, month });
  return { created, pendingApproval: pending };
}

// ============================================================ dashboard (FIN-04)

export interface MonthBucket {
  month: string; // YYYY-MM
  payrollUsd: number; // minor
  payrollPkr: number;
  feesUsd: number;
  expensesUsd: number;
  expensesPkr: number;
}

function monthKeys(endMonth: string, count: number): string[] {
  const [y, m] = endMonth.split("-").map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export async function getFinanceDashboard(actor: Actor, opts: { months?: number; endMonth?: string } = {}) {
  authorize(actor, "finance.view");
  const count = Math.min(Math.max(opts.months ?? 12, 3), 24);
  const end = opts.endMonth && /^\d{4}-\d{2}$/.test(opts.endMonth) ? opts.endMonth : (await booksToday()).slice(0, 7);
  const keys = monthKeys(end, count);
  const from = `${keys[0]}-01`;
  const lastKey = keys[keys.length - 1];
  const to = monthEnd(`${lastKey}-01`);
  const costStatuses = ["approved", "funded", "disbursing", "reconciled", "published", "closed"] as const;

  const [payrollByMonth, disbByMonth, remRows, expByMonth, expByCategory, expByTeam, payrollByTeam] = await Promise.all([
    db
      .select({ month: sql<string>`to_char(${payrollRuns.periodMonth}, 'YYYY-MM')`, gross: sql<string>`coalesce(sum(${slipAmountSql("grossMinor")}),0)`, net: sql<string>`coalesce(sum(${slipAmountSql("netMinor")}),0)` })
      .from(payrollItems)
      .innerJoin(payrollRuns, eq(payrollRuns.id, payrollItems.runId))
      .where(and(gte(payrollRuns.periodMonth, from), lte(payrollRuns.periodMonth, to), inArray(payrollRuns.status, [...costStatuses])))
      .groupBy(sql`1`),
    db
      .select({ month: sql<string>`to_char(${payrollRuns.periodMonth}, 'YYYY-MM')`, pkr: sql<string>`coalesce(sum(${disbursements.pkrAmountMinor} + ${disbursements.feesMinor}),0)` })
      .from(disbursements)
      .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
      .where(and(isNull(disbursements.voidedAt), gte(payrollRuns.periodMonth, from), lte(payrollRuns.periodMonth, to)))
      .groupBy(sql`1`),
    db
      .select({ r: remittances, periodMonth: payrollRuns.periodMonth, runId: payrollRuns.id })
      .from(remittances)
      .innerJoin(payrollRuns, eq(payrollRuns.id, remittances.runId))
      .where(and(isNull(remittances.voidedAt)))
      .orderBy(asc(payrollRuns.periodMonth)),
    db
      .select({ month: sql<string>`to_char(${expenses.incurredOn}, 'YYYY-MM')`, usd: sql<string>`coalesce(sum(${expenses.usdAmountMinor}),0)`, pkr: sql<string>`coalesce(sum(${expenses.pkrAmountMinor}),0)` })
      .from(expenses)
      .where(and(gte(expenses.incurredOn, from), lte(expenses.incurredOn, to), inArray(expenses.status, ["approved", "recorded"])))
      .groupBy(sql`1`),
    db
      .select({ name: expenseCategories.name, usd: sql<string>`coalesce(sum(${expenses.usdAmountMinor}),0)`, pkr: sql<string>`coalesce(sum(${expenses.pkrAmountMinor}),0)` })
      .from(expenses)
      .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
      .where(and(gte(expenses.incurredOn, from), lte(expenses.incurredOn, to), inArray(expenses.status, ["approved", "recorded"])))
      .groupBy(expenseCategories.name),
    db
      .select({ name: sql<string>`coalesce(${teams.name}, 'Company-wide')`, usd: sql<string>`coalesce(sum(${expenses.usdAmountMinor}),0)`, pkr: sql<string>`coalesce(sum(${expenses.pkrAmountMinor}),0)` })
      .from(expenses)
      .leftJoin(teams, eq(teams.id, expenses.teamId))
      .where(and(gte(expenses.incurredOn, from), lte(expenses.incurredOn, to), inArray(expenses.status, ["approved", "recorded"])))
      .groupBy(sql`1`),
    db
      .select({ name: sql<string>`coalesce(${teams.name}, 'No primary team')`, usd: sql<string>`coalesce(sum(${slipAmountSql("grossMinor")}),0)` })
      .from(payrollItems)
      .innerJoin(payrollRuns, eq(payrollRuns.id, payrollItems.runId))
      .leftJoin(teamMemberships, and(eq(teamMemberships.employeeId, payrollItems.employeeId), eq(teamMemberships.isPrimary, true), isNull(teamMemberships.leftAt)))
      .leftJoin(teams, eq(teams.id, teamMemberships.teamId))
      .where(and(gte(payrollRuns.periodMonth, from), lte(payrollRuns.periodMonth, to), inArray(payrollRuns.status, [...costStatuses])))
      .groupBy(sql`1`),
  ]);

  const feesByMonth = new Map<string, number>();
  for (const { r, periodMonth } of remRows) {
    const k = periodMonth.slice(0, 7);
    feesByMonth.set(k, (feesByMonth.get(k) ?? 0) + r.usdFeesMinor);
  }
  const pm = new Map(payrollByMonth.map((r) => [r.month, Number(r.gross)]));
  const dm = new Map(disbByMonth.map((r) => [r.month, Number(r.pkr)]));
  const em = new Map(expByMonth.map((r) => [r.month, r]));
  const months: MonthBucket[] = keys.map((k) => ({
    month: k,
    payrollUsd: pm.get(k) ?? 0,
    payrollPkr: dm.get(k) ?? 0,
    feesUsd: feesByMonth.get(k) ?? 0,
    expensesUsd: Number(em.get(k)?.usd ?? 0),
    expensesPkr: Number(em.get(k)?.pkr ?? 0),
  }));

  const teamTotals = new Map<string, { payrollUsd: number; expensesUsd: number }>();
  for (const r of payrollByTeam) teamTotals.set(r.name, { payrollUsd: Number(r.usd), expensesUsd: 0 });
  for (const r of expByTeam) {
    const t = teamTotals.get(r.name) ?? { payrollUsd: 0, expensesUsd: 0 };
    t.expensesUsd += Number(r.usd);
    teamTotals.set(r.name, t);
  }

  const fx = remRows
    .filter(({ periodMonth }) => periodMonth >= from && periodMonth <= to)
    .map(({ r, periodMonth, runId }) => ({
      runId,
      month: periodMonth.slice(0, 7),
      sentOn: r.sentOn,
      receivedOn: r.receivedOn,
      usdSent: r.usdSentMinor,
      usdFees: r.usdFeesMinor,
      pkrReceived: r.pkrReceivedMinor,
      pkrFees: r.pkrFeesMinor,
      effectiveRate: normalizeRate(r.effectiveRate),
      bankQuotedRate: r.bankQuotedRate ? normalizeRate(r.bankQuotedRate) : null,
      referenceRate: r.referenceRate ? normalizeRate(r.referenceRate) : null,
      bankReference: r.bankReference,
    }));

  const totals = months.reduce(
    (a, m) => ({
      payrollUsd: a.payrollUsd + m.payrollUsd,
      payrollPkr: a.payrollPkr + m.payrollPkr,
      feesUsd: a.feesUsd + m.feesUsd,
      expensesUsd: a.expensesUsd + m.expensesUsd,
      expensesPkr: a.expensesPkr + m.expensesPkr,
    }),
    { payrollUsd: 0, payrollPkr: 0, feesUsd: 0, expensesUsd: 0, expensesPkr: 0 },
  );
  const [pendingApprovals] = await db.select({ n: sql<number>`count(*)::int` }).from(expenses).where(eq(expenses.status, "pending_approval"));
  await auditRead(actor, "finance.dashboard.read", { type: "finance" }, { months: count, end });
  return {
    /** The reporting currency every *Usd figure is in (the organisation's base currency). */
    currency: (await loadRegion()).baseCurrency,
    range: { from: keys[0], to: lastKey, months: count },
    months,
    totals,
    byCategory: expByCategory.map((r) => ({ name: r.name, usd: Number(r.usd), pkr: Number(r.pkr) })).sort((a, b) => b.usd - a.usd),
    byTeam: [...teamTotals.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.payrollUsd + b.expensesUsd - (a.payrollUsd + a.expensesUsd)),
    fx,
    pendingApprovals: pendingApprovals?.n ?? 0,
  };
}

// ============================================================ exports (FIN-05)

export type ExportDataset = "payroll" | "disbursements" | "expenses";
export type ExportFormat = "csv" | "xlsx";

export interface Table {
  sheet: string;
  header: string[];
  widths: number[];
  rows: ExportCell[][];
}

async function buildTable(actor: Actor, dataset: ExportDataset, from: string, to: string): Promise<Table> {
  if (dataset === "expenses") {
    const rows = await db
      .select({ e: expenses, category: expenseCategories.name, vendor: vendors.name, team: teams.name })
      .from(expenses)
      .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
      .leftJoin(vendors, eq(vendors.id, expenses.vendorId))
      .leftJoin(teams, eq(teams.id, expenses.teamId))
      .where(and(gte(expenses.incurredOn, from), lte(expenses.incurredOn, to)))
      .orderBy(asc(expenses.incurredOn));
    const books = await bookCurrencies();
    return {
      sheet: "Expenses",
      header: ["Date", "Description", "Category", "Vendor", "Team", "Currency", "Amount", books.base, books.payout, `${books.payout} per ${books.base}`, "Rate source", "Payment method", "Status", "Notes"],
      widths: [12, 36, 20, 20, 18, 9, 12, 12, 14, 12, 13, 15, 16, 40],
      rows: rows.map(({ e, category, vendor, team }) => [
        day(e.incurredOn),
        text(e.description),
        text(category),
        text(vendor),
        text(team ?? "Company-wide"),
        text(e.currency),
        num(major(e.amountMinor)),
        num(major(e.usdAmountMinor)),
        num(major(e.pkrAmountMinor)),
        num(Number(normalizeRate(e.fxRate))),
        text(e.fxRateSource.replace("_", " ")),
        text(e.paymentMethod.replace("_", " ")),
        text(e.status.replace("_", " ")),
        text(e.notes),
      ]),
    };
  }
  if (dataset === "disbursements") {
    const rows = await db
      // Payroll exports carry LEGAL names for actors allowed to see them (BUILD-CONTRACT §9).
      .select({ d: disbursements, period: payrollRuns.periodMonth, code: employees.employeeCode, name: payrollNameSql(actor) })
      .from(disbursements)
      .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
      .innerJoin(employees, eq(employees.id, disbursements.employeeId))
      .where(and(isNull(disbursements.voidedAt), gte(payrollRuns.periodMonth, from), lte(payrollRuns.periodMonth, to)))
      .orderBy(asc(payrollRuns.periodMonth), asc(employees.employeeCode));
    const books = await bookCurrencies();
    return {
      sheet: "Disbursements",
      header: ["Period", "Employee ID", "Employee", `Net ${books.base}`, `Expected ${books.payout}`, `Paid ${books.payout}`, "Rate used", `Transfer fees ${books.payout}`, "Transferred on", "Rail", "Reference", "Variance note"],
      widths: [10, 12, 24, 12, 14, 14, 12, 14, 14, 8, 22, 40],
      rows: rows.map(({ d, period, code, name }) => [
        text(period.slice(0, 7)),
        text(code),
        text(name),
        num(major(d.usdNetMinor)),
        num(major(d.expectedPkrMinor)),
        num(major(d.pkrAmountMinor)),
        num(Number(normalizeRate(d.rateUsed))),
        num(major(d.feesMinor)),
        day(d.transferredOn),
        text(d.rail.toUpperCase()),
        text(d.reference),
        text(d.varianceNote),
      ]),
    };
  }
  const rows = await db
    .select({
      period: payrollRuns.periodMonth,
      status: payrollRuns.status,
      code: employees.employeeCode,
      name: payrollNameSql(actor),
      designation: employees.designation,
      department: employees.department,
      // Amounts as the latest slip revision states them, so they always pair with the
      // exported payslip number (a correction issues a revision; payroll_items never change).
      gross: sql<number>`(${slipAmountSql("grossMinor")})::bigint`.mapWith(Number),
      deductions: sql<number>`(${slipAmountSql("deductionsMinor")})::bigint`.mapWith(Number),
      net: sql<number>`(${slipAmountSql("netMinor")})::bigint`.mapWith(Number),
      lop: payrollItems.lopDaysTenths,
      itemId: payrollItems.id,
    })
    .from(payrollItems)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payrollItems.runId))
    .innerJoin(employees, eq(employees.id, payrollItems.employeeId))
    .where(and(gte(payrollRuns.periodMonth, from), lte(payrollRuns.periodMonth, to)))
    .orderBy(asc(payrollRuns.periodMonth), asc(employees.employeeCode));
  const slipNos = rows.length
    ? await db
        .selectDistinctOn([salarySlips.itemId], { itemId: salarySlips.itemId, no: salarySlips.payslipNo })
        .from(salarySlips)
        .where(
          inArray(
            salarySlips.itemId,
            rows.map((r) => r.itemId),
          ),
        )
        .orderBy(salarySlips.itemId, desc(salarySlips.revision))
    : [];
  const slipBy = new Map(slipNos.map((s) => [s.itemId, s.no]));
  const { base } = await bookCurrencies();
  return {
    sheet: "Payroll",
    header: ["Period", "Run status", "Employee ID", "Employee", "Designation", "Department", `Gross ${base}`, `Deductions ${base}`, `Net ${base}`, "LOP days", "Payslip No."],
    widths: [10, 12, 12, 24, 30, 20, 12, 14, 12, 9, 18],
    rows: rows.map((r) => [
      text(r.period.slice(0, 7)),
      text(r.status.replace("_", " ")),
      text(r.code),
      text(r.name),
      text(r.designation),
      text(r.department),
      num(major(r.gross)),
      num(major(r.deductions)),
      num(major(r.net)),
      num(r.lop / 10),
      text(slipBy.get(r.itemId) ?? null),
    ]),
  };
}

export async function toXlsx(t: Table): Promise<Buffer> {
  const { default: writeXlsxFile } = await import("write-excel-file/node");
  const header = t.header.map((h) => ({ value: h, fontWeight: "bold" as const, type: String }));
  const data = [
    header,
    ...t.rows.map((r) =>
      r.map((c) => {
        if (c.value === null) return null;
        if (c.kind === "number") return { value: c.value, type: Number, format: Number.isInteger(c.value) ? "#,##0" : "#,##0.00####" };
        // Text (and ISO dates) are written as inline STRING cells: never parsed as formulas.
        return { value: c.kind === "text" && /^[=+\-@\t\r|%]/.test(c.value) ? `'${c.value}` : c.value, type: String };
      }),
    ),
  ];
  return writeXlsxFile(data, { sheet: t.sheet, columns: t.widths.map((width) => ({ width })), stickyRowsCount: 1 }).toBuffer();
}

/** Build a CSV/XLSX export (no bank details ever), audited (FIN-05). */
export async function buildFinanceExport(actor: Actor, input: { dataset: ExportDataset; format: ExportFormat; from: string; to: string }) {
  authorize(actor, "finance.view");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.from) || !/^\d{4}-\d{2}-\d{2}$/.test(input.to) || input.to < input.from) {
    throw new DomainError("Choose a valid date range.");
  }
  const table = await buildTable(actor, input.dataset, input.from, input.to);
  await audit(actor, "finance.export", { type: "export", id: input.dataset }, { dataset: input.dataset, format: input.format, from: input.from, to: input.to, rows: table.rows.length }, { sensitive: true });
  const filename = `${input.dataset}-${input.from}-to-${input.to}.${input.format}`;
  if (input.format === "csv") return { filename, contentType: "text/csv; charset=utf-8", body: Buffer.from(toCsv(table.header, table.rows), "utf8") };
  return { filename, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: await toXlsx(table) };
}
