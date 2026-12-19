import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError, NotFoundError } from "@/platform/errors";
import { asCurrency, money, type Currency } from "@/platform/money";
import { newId } from "@/platform/ids";
import { createFileUrl, storeFile } from "@/platform/storage";
import { booksToday } from "./books-zone";
import { clients, projects } from "@/modules/clients/schema";
import { proposals } from "@/modules/proposals/schema";
import { employees } from "@/modules/org/schema";
import { listDisbursementTotalsForLedger, listRemittancesForLedger } from "@/modules/payroll/ledger-feed";
import { expenseCategories, expenses, financeSettings, vendors } from "./schema";
import { finAccounts, finCategories, finStatementLines, finTransactionHistory, finTransactions } from "./ledger-schema";
import { getFinanceSettingsRow } from "./service";
import {
  ensureCategory,
  ensureSystemCategories,
  latestRate,
  parseAmount,
  parseCurrency,
  rateFor,
  recordHistory,
  requireDate,
  requireFinanceManage,
  requireFinanceView,
  trimRate,
  reportingCurrency,
  usdOf,
} from "./ledger-core";
import { effectiveRate as effRate, toUsd } from "./ledger-math";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";
import { fmtMoneyCode } from "@/platform/money/display";

export const ATTACHMENT_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

// ============================================================ lookups

export interface Option {
  id: string;
  name: string;
  hint?: string | null;
}

export interface LedgerLookups {
  accounts: (Option & { currency: Currency; kind: string; archived: boolean })[];
  incomeCategories: Option[];
  expenseCategories: Option[];
  clients: Option[];
  projects: (Option & { clientId: string })[];
  vendors: Option[];
  proposals: (Option & { projectId: string; clientId: string })[];
}

export async function getLedgerLookups(actor: Actor): Promise<LedgerLookups> {
  requireFinanceView(actor);
  await ensureSystemCategories();
  const [accts, cats, cls, prjs, vens, props] = await Promise.all([
    db.select().from(finAccounts).orderBy(asc(finAccounts.name)),
    db.select().from(finCategories).where(isNull(finCategories.archivedAt)).orderBy(asc(finCategories.name)),
    db.select({ id: clients.id, name: clients.name }).from(clients).where(isNull(clients.archivedAt)).orderBy(asc(clients.name)),
    db.select({ id: projects.id, name: projects.name, clientId: projects.clientId, code: projects.code }).from(projects).where(isNull(projects.archivedAt)).orderBy(asc(projects.name)),
    db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(isNull(vendors.archivedAt)).orderBy(asc(vendors.name)),
    db
      .select({ id: proposals.id, name: proposals.title, projectId: proposals.projectId, clientId: projects.clientId, status: proposals.status })
      .from(proposals)
      .innerJoin(projects, eq(projects.id, proposals.projectId))
      .orderBy(asc(proposals.title)),
  ]);
  return {
    accounts: accts.map((a) => ({ id: a.id, name: a.name, currency: a.currency as Currency, kind: a.kind, archived: Boolean(a.archivedAt), hint: a.currency })),
    incomeCategories: cats.filter((c) => c.kind === "income").map((c) => ({ id: c.id, name: c.name })),
    expenseCategories: cats.filter((c) => c.kind === "expense").map((c) => ({ id: c.id, name: c.name })),
    clients: cls,
    projects: prjs.map((p) => ({ id: p.id, name: p.name, clientId: p.clientId, hint: p.code })),
    vendors: vens,
    // Milestones bill against accepted proposals; others are listed with their status as a hint.
    proposals: props.map((p) => ({ id: p.id, name: p.name, projectId: p.projectId, clientId: p.clientId, hint: p.status })),
  };
}

// ============================================================ accounts (FINX-02)

export interface AccountRow {
  id: string;
  name: string;
  kind: "bank" | "wallet" | "card" | "cash";
  currency: Currency;
  institution: string | null;
  country: string | null;
  last4: string | null;
  openingBalance: number;
  openingDate: string;
  balance: number;
  /** Balance in USD at the latest known rate (null when no rate is known yet). */
  balanceUsd: number | null;
  rate: string | null;
  inThisMonth: number;
  outThisMonth: number;
  lastActivity: string | null;
  reconciledThrough: string | null;
  unmatchedLines: number;
  notes: string | null;
  archived: boolean;
  isPayrollUsd: boolean;
  isPayrollPkr: boolean;
}

export async function listAccounts(actor: Actor, opts: { includeArchived?: boolean; asOf?: string } = {}): Promise<AccountRow[]> {
  requireFinanceView(actor);
  await syncLedgerSources(db);
  const asOf = opts.asOf ?? (await booksToday());
  const monthStart = `${asOf.slice(0, 7)}-01`;
  const rows = await db
    .select({
      a: finAccounts,
      balance: sql<string>`coalesce((select sum(case when t.direction = 'in' then t.amount_minor else -t.amount_minor end) from fin_transactions t where t.account_id = fin_accounts.id and t.deleted_at is null and t.occurred_on <= ${asOf}), 0)::text`,
      inMonth: sql<string>`coalesce((select sum(t.amount_minor) from fin_transactions t where t.account_id = fin_accounts.id and t.deleted_at is null and t.direction = 'in' and t.occurred_on between ${monthStart} and ${asOf}), 0)::text`,
      outMonth: sql<string>`coalesce((select sum(t.amount_minor) from fin_transactions t where t.account_id = fin_accounts.id and t.deleted_at is null and t.direction = 'out' and t.occurred_on between ${monthStart} and ${asOf}), 0)::text`,
      last: sql<string | null>`(select max(t.occurred_on)::text from fin_transactions t where t.account_id = fin_accounts.id and t.deleted_at is null)`,
      unmatched: sql<number>`(select count(*)::int from fin_statement_lines l where l.account_id = fin_accounts.id and l.status = 'unmatched')`,
    })
    .from(finAccounts)
    .where(opts.includeArchived ? undefined : isNull(finAccounts.archivedAt))
    .orderBy(asc(finAccounts.archivedAt), asc(finAccounts.currency), asc(finAccounts.name));
  const settings = await getFinanceSettingsRow();
  const rates = new Map<string, string | null>();
  const rc = await reportingCurrency();
  for (const r of rows) if (!rates.has(r.a.currency)) rates.set(r.a.currency, await latestRate(db, r.a.currency as Currency, asOf));
  return rows.map(({ a, balance, inMonth, outMonth, last, unmatched }) => {
    const bal = a.openingBalanceMinor + Number(balance);
    const rate = rates.get(a.currency) ?? null;
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      currency: a.currency as Currency,
      institution: a.institution,
      country: a.country,
      last4: a.last4,
      openingBalance: a.openingBalanceMinor,
      openingDate: a.openingDate,
      balance: bal,
      balanceUsd: rate ? usdOf(money(bal, a.currency as Currency), rate, rc).amount : null,
      rate,
      inThisMonth: Number(inMonth),
      outThisMonth: Number(outMonth),
      lastActivity: last,
      reconciledThrough: a.reconciledThrough,
      unmatchedLines: unmatched,
      notes: a.notes,
      archived: Boolean(a.archivedAt),
      isPayrollUsd: settings.payrollUsdAccountId === a.id,
      isPayrollPkr: settings.payrollPkrAccountId === a.id,
    };
  });
}

export interface AccountInput {
  id?: string | null;
  name: string;
  kind: string;
  currency: string;
  institution?: string | null;
  country?: string | null;
  last4?: string | null;
  openingBalance: string;
  openingDate: string;
  notes?: string | null;
}

export async function saveAccount(actor: Actor, input: AccountInput) {
  requireFinanceManage(actor);
  const name = input.name?.trim();
  const fieldErrors: Record<string, string[]> = {};
  if (!name) fieldErrors.name = ["Name the account"];
  if (!["bank", "wallet", "card", "cash"].includes(input.kind)) fieldErrors.kind = ["Choose a type"];
  const last4 = input.last4?.trim() || null;
  if (last4 && !/^\d{4}$/.test(last4)) fieldErrors.last4 = ["Only the last four digits, never the full number"];
  if (Object.keys(fieldErrors).length) throw new DomainError("Please check the highlighted fields.", fieldErrors);
  const currency = parseCurrency(input.currency);
  const openingDate = requireDate(input.openingDate, "openingDate");
  let opening = 0;
  const raw = (input.openingBalance ?? "").replace(/,/g, "").trim();
  if (raw) {
    try {
      const neg = raw.startsWith("-");
      opening = parseAmount(neg ? raw.slice(1) : raw, currency, "openingBalance").amount * (neg ? -1 : 1);
    } catch (e) {
      if (!/^-?0+(\.0+)?$/.test(raw)) throw e;
    }
  }
  const values = {
    name: name!,
    kind: input.kind as "bank",
    currency,
    institution: input.institution?.trim() || null,
    country: input.country?.trim() || null,
    last4,
    openingBalanceMinor: opening,
    openingDate,
    notes: input.notes?.trim() || null,
  };
  try {
    if (input.id) {
      const [existing] = await db.select().from(finAccounts).where(eq(finAccounts.id, input.id));
      if (!existing) throw new NotFoundError("Account not found.");
      if (existing.currency !== currency) {
        const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(finTransactions).where(eq(finTransactions.accountId, input.id));
        if (n > 0) throw new DomainError("This account already has transactions, so its currency cannot change.", { currency: ["Locked"] });
      }
      await db.update(finAccounts).set(values).where(eq(finAccounts.id, input.id));
      await audit(actor, "finance.account.update", { type: "fin_account", id: input.id }, { currency });
      return { id: input.id };
    }
    const [row] = await db.insert(finAccounts).values({ ...values, createdBy: actor.employeeId }).returning({ id: finAccounts.id });
    await audit(actor, "finance.account.create", { type: "fin_account", id: row.id }, { currency, kind: values.kind });
    return { id: row.id };
  } catch (err) {
    if ((err as { cause?: { code?: string } })?.cause?.code === "23505") throw new ConflictError(`An account named "${name}" already exists.`);
    throw err;
  }
}

export async function setAccountArchived(actor: Actor, id: string, archived: boolean) {
  requireFinanceManage(actor);
  const [row] = await db.update(finAccounts).set({ archivedAt: archived ? new Date() : null }).where(eq(finAccounts.id, id)).returning({ id: finAccounts.id });
  if (!row) throw new NotFoundError("Account not found.");
  await audit(actor, archived ? "finance.account.archive" : "finance.account.restore", { type: "fin_account", id });
}

export async function setPayrollAccounts(actor: Actor, input: { usdAccountId: string | null; pkrAccountId: string | null }) {
  requireFinanceManage(actor);
  // usdAccountId: the account the base currency is sent from; pkrAccountId: the account salaries are paid from.
  const region = await loadRegion();
  for (const [id, cur, field] of [
    [input.usdAccountId, region.baseCurrency, "usdAccountId"],
    [input.pkrAccountId, payoutCurrencyOf(region), "pkrAccountId"],
  ] as const) {
    if (!id) continue;
    const [a] = await db.select().from(finAccounts).where(eq(finAccounts.id, id));
    if (!a || a.currency !== cur) throw new DomainError(`Choose a ${cur} account.`, { [field]: [`Must be a ${cur} account`] });
  }
  await getFinanceSettingsRow();
  await db.update(financeSettings).set({ payrollUsdAccountId: input.usdAccountId, payrollPkrAccountId: input.pkrAccountId, updatedBy: actor.employeeId }).where(eq(financeSettings.id, "finance"));
  await audit(actor, "finance.settings.payroll_accounts", { type: "finance_settings", id: "finance" }, {});
}

// ============================================================ categories (FINX-07)

export interface FinCategoryRow {
  id: string;
  name: string;
  kind: "income" | "expense";
  description: string | null;
  system: boolean;
  monthlyBudgetUsd: number | null;
  archived: boolean;
}

export async function listFinCategories(actor: Actor): Promise<FinCategoryRow[]> {
  requireFinanceView(actor);
  await ensureSystemCategories();
  const rows = await db.select().from(finCategories).orderBy(asc(finCategories.kind), asc(finCategories.name));
  return rows.map((c) => ({ id: c.id, name: c.name, kind: c.kind, description: c.description, system: c.system, monthlyBudgetUsd: c.monthlyBudgetUsdMinor, archived: Boolean(c.archivedAt) }));
}

export async function saveFinCategory(actor: Actor, input: { id?: string | null; name: string; kind: string; description?: string | null; monthlyBudget?: string | null; archived?: boolean }) {
  requireFinanceManage(actor);
  const name = input.name?.trim();
  if (!name) throw new DomainError("Please check the highlighted fields.", { name: ["Name the category"] });
  if (input.kind !== "income" && input.kind !== "expense") throw new DomainError("Please check the highlighted fields.", { kind: ["Choose money in or money out"] });
  const budgetRaw = input.monthlyBudget?.replace(/,/g, "").trim();
  const budget = budgetRaw ? parseAmount(budgetRaw, await reportingCurrency(), "monthlyBudget").amount : null;
  try {
    if (input.id) {
      const [existing] = await db.select().from(finCategories).where(eq(finCategories.id, input.id));
      if (!existing) throw new NotFoundError("Category not found.");
      if (existing.system && (existing.name !== name || input.archived)) throw new DomainError("This category is used by payroll or invoices, so it keeps its name and stays active.");
      await db
        .update(finCategories)
        .set({ name, kind: existing.system ? existing.kind : input.kind, description: input.description?.trim() || null, monthlyBudgetUsdMinor: budget, archivedAt: input.archived ? (existing.archivedAt ?? new Date()) : null })
        .where(eq(finCategories.id, input.id));
      await audit(actor, "finance.category.update", { type: "fin_category", id: input.id }, { budget });
      return { id: input.id };
    }
    const [row] = await db.insert(finCategories).values({ name, kind: input.kind, description: input.description?.trim() || null, monthlyBudgetUsdMinor: budget }).returning({ id: finCategories.id });
    await audit(actor, "finance.category.create", { type: "fin_category", id: row.id }, { kind: input.kind });
    return { id: row.id };
  } catch (err) {
    if ((err as { cause?: { code?: string } })?.cause?.code === "23505") throw new ConflictError(`A category named "${name}" already exists.`);
    throw err;
  }
}

// ============================================================ transactions (FINX-05/07)

export { SOURCE_LABEL } from "./ledger-labels";

export interface TxnRow {
  id: string;
  accountId: string;
  accountName: string;
  direction: "in" | "out";
  kind: "income" | "expense" | "transfer" | "adjustment";
  amount: number;
  currency: Currency;
  usdAmount: number;
  fxRate: string;
  occurredOn: string;
  description: string;
  counterparty: string | null;
  categoryId: string | null;
  categoryName: string | null;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  vendorId: string | null;
  invoiceId: string | null;
  billId: string | null;
  transferGroupId: string | null;
  source: string;
  sourceId: string | null;
  hasAttachment: boolean;
  notes: string | null;
  reconciled: boolean;
  deleted: boolean;
  createdByName: string | null;
}

export interface TxnFilters {
  accountId?: string | null;
  from?: string | null;
  to?: string | null;
  kind?: "income" | "expense" | "transfer" | null;
  categoryId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  q?: string | null;
  deleted?: boolean;
  limit?: number;
}

export async function listTransactions(actor: Actor, f: TxnFilters = {}): Promise<{ rows: TxnRow[]; total: number; inUsd: number; outUsd: number }> {
  requireFinanceView(actor);
  await syncLedgerSources(db);
  const where: SQL[] = [f.deleted ? isNotNull(finTransactions.deletedAt) : isNull(finTransactions.deletedAt)];
  if (f.accountId) where.push(eq(finTransactions.accountId, f.accountId));
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) where.push(gte(finTransactions.occurredOn, f.from));
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) where.push(lte(finTransactions.occurredOn, f.to));
  if (f.kind) where.push(eq(finTransactions.kind, f.kind));
  if (f.categoryId) where.push(eq(finTransactions.categoryId, f.categoryId));
  if (f.clientId) where.push(eq(finTransactions.clientId, f.clientId));
  if (f.projectId) where.push(eq(finTransactions.projectId, f.projectId));
  if (f.q?.trim()) {
    const like = `%${f.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(finTransactions.description, like), ilike(finTransactions.counterparty, like), ilike(finTransactions.notes, like))!);
  }
  const cond = and(...where);
  const [totals] = await db
    .select({
      n: sql<number>`count(*)::int`,
      inUsd: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'in' and ${finTransactions.kind} <> 'transfer' then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
      outUsd: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'out' and ${finTransactions.kind} <> 'transfer' then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
    })
    .from(finTransactions)
    .where(cond);
  const rows = await db
    .select({
      t: finTransactions,
      accountName: finAccounts.name,
      categoryName: finCategories.name,
      clientName: clients.name,
      projectName: projects.name,
      createdByName: employees.displayName,
    })
    .from(finTransactions)
    .innerJoin(finAccounts, eq(finAccounts.id, finTransactions.accountId))
    .leftJoin(finCategories, eq(finCategories.id, finTransactions.categoryId))
    .leftJoin(clients, eq(clients.id, finTransactions.clientId))
    .leftJoin(projects, eq(projects.id, finTransactions.projectId))
    .leftJoin(employees, eq(employees.id, finTransactions.createdBy))
    .where(cond)
    .orderBy(desc(finTransactions.occurredOn), desc(finTransactions.createdAt))
    .limit(Math.min(f.limit ?? 300, 1000));
  return { rows: rows.map(toTxnRow), total: totals.n, inUsd: Number(totals.inUsd), outUsd: Number(totals.outUsd) };
}

function toTxnRow(r: { t: typeof finTransactions.$inferSelect; accountName: string; categoryName: string | null; clientName: string | null; projectName: string | null; createdByName: string | null }): TxnRow {
  const t = r.t;
  return {
    id: t.id,
    accountId: t.accountId,
    accountName: r.accountName,
    direction: t.direction,
    kind: t.kind,
    amount: t.amountMinor,
    currency: t.currency as Currency,
    usdAmount: t.usdAmountMinor,
    fxRate: trimRate(t.fxRate),
    occurredOn: t.occurredOn,
    description: t.description,
    counterparty: t.counterparty,
    categoryId: t.categoryId,
    categoryName: r.categoryName,
    clientId: t.clientId,
    clientName: r.clientName,
    projectId: t.projectId,
    projectName: r.projectName,
    vendorId: t.vendorId,
    invoiceId: t.invoiceId,
    billId: t.billId,
    transferGroupId: t.transferGroupId,
    source: t.source,
    sourceId: t.sourceId,
    hasAttachment: Boolean(t.attachmentFileId),
    notes: t.notes,
    reconciled: Boolean(t.reconciledAt),
    deleted: Boolean(t.deletedAt),
    createdByName: r.createdByName,
  };
}

export interface TxnHistoryRow {
  id: string;
  action: string;
  at: string;
  by: string | null;
  changes: { field: string; before: string; after: string }[];
}

const FIELD_LABEL: Record<string, string> = {
  amount: "Amount",
  occurredOn: "Date",
  description: "Description",
  counterparty: "Paid to or from",
  categoryId: "Category",
  clientId: "Client",
  projectId: "Project",
  notes: "Notes",
  accountId: "Account",
  fxRate: "Rate",
};

export async function getTransactionHistory(actor: Actor, id: string): Promise<TxnHistoryRow[]> {
  requireFinanceView(actor);
  const rows = await db
    .select({ h: finTransactionHistory, by: employees.displayName })
    .from(finTransactionHistory)
    .leftJoin(employees, eq(employees.id, finTransactionHistory.changedBy))
    .where(eq(finTransactionHistory.transactionId, id))
    .orderBy(asc(finTransactionHistory.createdAt));
  const names = new Map<string, string>();
  const ids = new Set<string>();
  for (const { h } of rows) for (const s of [h.before, h.after] as Record<string, unknown>[]) if (s) for (const k of ["categoryId", "clientId", "projectId", "accountId"]) if (typeof s[k] === "string") ids.add(s[k] as string);
  if (ids.size) {
    const list = [...ids];
    const [c, cl, p, a] = await Promise.all([
      db.select({ id: finCategories.id, name: finCategories.name }).from(finCategories).where(inArray(finCategories.id, list)),
      db.select({ id: clients.id, name: clients.name }).from(clients).where(inArray(clients.id, list)),
      db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, list)),
      db.select({ id: finAccounts.id, name: finAccounts.name }).from(finAccounts).where(inArray(finAccounts.id, list)),
    ]);
    for (const r of [...c, ...cl, ...p, ...a]) names.set(r.id, r.name);
  }
  const show = (k: string, v: unknown): string => {
    if (v === null || v === undefined || v === "") return "none";
    if (k === "amount" && typeof v === "object") {
      const m = v as { amount: number; currency: Currency };
      return `${m.currency} ${(m.amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
    }
    if (typeof v === "string" && names.has(v)) return names.get(v)!;
    return String(v);
  };
  return rows.map(({ h, by }) => {
    const before = (h.before ?? {}) as Record<string, unknown>;
    const after = (h.after ?? {}) as Record<string, unknown>;
    const changes =
      h.action === "updated" || h.action === "synced"
        ? Object.keys(FIELD_LABEL)
            .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
            .map((k) => ({ field: FIELD_LABEL[k], before: show(k, before[k]), after: show(k, after[k]) }))
        : [];
    return { id: h.id, action: h.action, at: h.createdAt.toISOString(), by, changes };
  });
}

export interface TxnInput {
  accountId: string;
  /** income = money in, expense = money out, adjustment = either (direction required). */
  kind: "income" | "expense";
  amount: string;
  occurredOn: string;
  description: string;
  counterparty?: string | null;
  categoryId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  vendorId?: string | null;
  fxRate?: string | null;
  notes?: string | null;
  /** Ask before saving a likely double entry (same account, direction and amount within 2 days). Forms set it; imports and tests do not. */
  warnIfDuplicate?: boolean;
}

/** Field key a form reads to offer "Save anyway" (the form resends with confirmDuplicate=1). */
export const DUPLICATE_FIELD = "confirmDuplicate";

async function validateTags(conn: DbOrTx, input: { categoryId?: string | null; clientId?: string | null; projectId?: string | null }, kind: "income" | "expense") {
  if (input.categoryId) {
    const [c] = await conn.select().from(finCategories).where(eq(finCategories.id, input.categoryId));
    if (!c || c.archivedAt) throw new DomainError("Please check the highlighted fields.", { categoryId: ["Choose an active category"] });
    if (c.kind !== kind) throw new DomainError("Please check the highlighted fields.", { categoryId: [kind === "income" ? "Choose a money-in category" : "Choose a money-out category"] });
  }
  if (input.projectId) {
    const [p] = await conn.select().from(projects).where(eq(projects.id, input.projectId));
    if (!p) throw new DomainError("Please check the highlighted fields.", { projectId: ["Unknown project"] });
    if (input.clientId && p.clientId !== input.clientId) throw new DomainError("Please check the highlighted fields.", { projectId: ["This project belongs to another client"] });
    return { clientId: input.clientId || p.clientId, projectId: p.id };
  }
  if (input.clientId) {
    const [c] = await conn.select().from(clients).where(eq(clients.id, input.clientId));
    if (!c) throw new DomainError("Please check the highlighted fields.", { clientId: ["Unknown client"] });
  }
  return { clientId: input.clientId || null, projectId: null };
}

async function activeAccount(conn: DbOrTx, id: string, field = "accountId") {
  const [a] = await conn.select().from(finAccounts).where(eq(finAccounts.id, id));
  if (!a) throw new DomainError("Please check the highlighted fields.", { [field]: ["Choose an account"] });
  if (a.archivedAt) throw new DomainError("This account is archived. Restore it first or choose another.", { [field]: ["Archived"] });
  return a;
}

/** Record money in or out by hand (FINX-05/07). */
export async function recordTransaction(actor: Actor, input: TxnInput, attachment: { filename: string; body: Buffer } | null = null) {
  requireFinanceManage(actor);
  if (!input.accountId) throw new DomainError("Please check the highlighted fields.", { accountId: ["Choose an account"] });
  const description = input.description?.trim();
  if (!description) throw new DomainError("Please check the highlighted fields.", { description: ["Describe it in a few words"] });
  const occurredOn = requireDate(input.occurredOn, "occurredOn");
  if (input.kind !== "income" && input.kind !== "expense") throw new DomainError("Choose money in or money out.");
  return db.transaction(async (tx) => {
    const account = await activeAccount(tx, input.accountId);
    const currency = account.currency as Currency;
    const amount = parseAmount(input.amount, currency);
    const rate = await rateFor(tx, currency, occurredOn, input.fxRate);
    const tags = await validateTags(tx, input, input.kind);
    if (input.warnIfDuplicate) {
      const [twin] = await tx
        .select({ description: finTransactions.description, occurredOn: finTransactions.occurredOn })
        .from(finTransactions)
        .where(
          and(
            eq(finTransactions.accountId, account.id),
            eq(finTransactions.direction, input.kind === "income" ? "in" : "out"),
            eq(finTransactions.amountMinor, amount.amount),
            isNull(finTransactions.deletedAt),
            sql`${finTransactions.occurredOn} between (${occurredOn}::date - 2) and (${occurredOn}::date + 2)`,
          ),
        )
        .limit(1);
      if (twin) {
        throw new DomainError(`This looks like one already recorded: “${twin.description}” for ${currency} ${(amount.amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} on ${twin.occurredOn}. Save anyway?`, {
          [DUPLICATE_FIELD]: ["Possible double entry"],
        });
      }
    }
    const [row] = await tx
      .insert(finTransactions)
      .values({
        accountId: account.id,
        direction: input.kind === "income" ? "in" : "out",
        kind: input.kind,
        amountMinor: amount.amount,
        currency,
        usdAmountMinor: usdOf(amount, rate, await reportingCurrency()).amount,
        fxRate: rate,
        occurredOn,
        description,
        counterparty: input.counterparty?.trim() || null,
        categoryId: input.categoryId || null,
        clientId: tags.clientId,
        projectId: tags.projectId,
        vendorId: input.vendorId || null,
        notes: input.notes?.trim() || null,
        createdBy: actor.employeeId,
        updatedBy: actor.employeeId,
      })
      .returning();
    if (attachment) {
      const file = await storeFile(actor, { ownerKind: "finance.attachment", ownerId: row.id, filename: attachment.filename, body: attachment.body, allowedTypes: ATTACHMENT_TYPES, maxBytes: 10 * 1024 * 1024, immutable: true, tx });
      await tx.update(finTransactions).set({ attachmentFileId: file.id }).where(eq(finTransactions.id, row.id));
    }
    await recordHistory(tx, actor.employeeId, row.id, "created", null, row);
    await audit(actor, `finance.transaction.create`, { type: "fin_transaction", id: row.id }, { kind: input.kind, currency }, { tx });
    return { id: row.id };
  });
}

/**
 * Edit a transaction. Hand-recorded rows can change everything; rows posted from elsewhere
 * (payroll, expenses, invoices, bills) keep their amount, account and date there and only take
 * category, client, project and notes here. Every edit is kept in history (FINX-07).
 */
export async function updateTransaction(actor: Actor, id: string, input: Partial<TxnInput>) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(finTransactions).where(eq(finTransactions.id, id)).for("update");
    if (!before || before.deletedAt) throw new NotFoundError("Transaction not found.");
    const manual = before.source === "manual" || before.source === "statement";
    const kind = before.kind === "income" || before.direction === "in" ? "income" : "expense";
    const patch: Partial<typeof finTransactions.$inferInsert> = { updatedBy: actor.employeeId };
    if (before.kind !== "transfer") {
      const tags = await validateTags(tx, { categoryId: input.categoryId ?? before.categoryId, clientId: input.clientId === undefined ? before.clientId : input.clientId, projectId: input.projectId === undefined ? before.projectId : input.projectId }, kind);
      patch.categoryId = input.categoryId === undefined ? before.categoryId : input.categoryId || null;
      patch.clientId = tags.clientId;
      patch.projectId = tags.projectId;
    }
    if (input.notes !== undefined) patch.notes = input.notes?.trim() || null;
    if (manual && before.kind !== "transfer") {
      if (input.description !== undefined) {
        const d = input.description.trim();
        if (!d) throw new DomainError("Please check the highlighted fields.", { description: ["Describe it in a few words"] });
        patch.description = d;
      }
      if (input.counterparty !== undefined) patch.counterparty = input.counterparty?.trim() || null;
      const occurredOn = input.occurredOn ? requireDate(input.occurredOn, "occurredOn") : before.occurredOn;
      const account = input.accountId && input.accountId !== before.accountId ? await activeAccount(tx, input.accountId) : null;
      const currency = (account?.currency ?? before.currency) as Currency;
      if (input.amount !== undefined || account || input.occurredOn || input.fxRate) {
        const amount = input.amount !== undefined ? parseAmount(input.amount, currency) : money(before.amountMinor, currency);
        const rate = await rateFor(tx, currency, occurredOn, input.fxRate || (currency === before.currency ? trimRate(before.fxRate) : null));
        Object.assign(patch, { amountMinor: amount.amount, currency, usdAmountMinor: usdOf(amount, rate, await reportingCurrency()).amount, fxRate: rate, occurredOn, accountId: account?.id ?? before.accountId });
      }
    } else if (input.amount !== undefined || input.accountId !== undefined || input.occurredOn !== undefined) {
      // Silently ignoring would mislead; say where the amount lives.
      const where = before.source.startsWith("payroll") ? "the payroll run" : before.source === "expense" ? "Expenses" : before.invoiceId ? "the invoice" : before.billId ? "the bill" : "its source";
      if (before.kind === "transfer") throw new DomainError("Transfers are changed by deleting and recording them again.");
      if (input.amount !== undefined && input.amount !== "") throw new DomainError(`This amount comes from ${where}. Change it there.`);
    }
    const [after] = await tx.update(finTransactions).set(patch).where(eq(finTransactions.id, id)).returning();
    await recordHistory(tx, actor.employeeId, id, "updated", before, after);
    await audit(actor, "finance.transaction.update", { type: "fin_transaction", id }, {}, { tx });
    return { id };
  });
}

/** Soft delete (with undo). A transfer is deleted as a pair; a payment reopens its invoice or bill. */
export async function deleteTransaction(actor: Actor, id: string) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(finTransactions).where(eq(finTransactions.id, id)).for("update");
    if (!row || row.deletedAt) throw new NotFoundError("Transaction not found.");
    if (row.source.startsWith("payroll") || row.source === "expense") {
      throw new DomainError(row.source === "expense" ? "This came from Expenses. Change or reject the expense there." : "This came from payroll. Payroll records are changed on the payroll run.");
    }
    const ids = row.transferGroupId ? (await tx.select({ id: finTransactions.id }).from(finTransactions).where(and(eq(finTransactions.transferGroupId, row.transferGroupId), isNull(finTransactions.deletedAt)))).map((r) => r.id) : [id];
    for (const tid of ids) {
      const [before] = await tx.select().from(finTransactions).where(eq(finTransactions.id, tid));
      const [after] = await tx.update(finTransactions).set({ deletedAt: new Date(), deletedBy: actor.employeeId }).where(eq(finTransactions.id, tid)).returning();
      await recordHistory(tx, actor.employeeId, tid, "deleted", before, after);
    }
    const { refreshInvoiceStatus, refreshBillStatus } = await import("./receivables");
    if (row.invoiceId) await refreshInvoiceStatus(tx, row.invoiceId);
    if (row.billId) await refreshBillStatus(tx, row.billId);
    await tx.update(finStatementLines).set({ status: "unmatched", transactionId: null }).where(inArray(finStatementLines.transactionId, ids));
    await audit(actor, "finance.transaction.delete", { type: "fin_transaction", id }, { rows: ids.length }, { tx });
    return { ids };
  });
}

export async function restoreTransaction(actor: Actor, id: string) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(finTransactions).where(eq(finTransactions.id, id)).for("update");
    if (!row || !row.deletedAt) throw new NotFoundError("Nothing to restore.");
    const ids = row.transferGroupId ? (await tx.select({ id: finTransactions.id }).from(finTransactions).where(eq(finTransactions.transferGroupId, row.transferGroupId))).map((r) => r.id) : [id];
    for (const tid of ids) {
      const [before] = await tx.select().from(finTransactions).where(eq(finTransactions.id, tid));
      if (!before.deletedAt) continue;
      const [after] = await tx.update(finTransactions).set({ deletedAt: null, deletedBy: null }).where(eq(finTransactions.id, tid)).returning();
      await recordHistory(tx, actor.employeeId, tid, "restored", before, after);
    }
    const { refreshInvoiceStatus, refreshBillStatus } = await import("./receivables");
    if (row.invoiceId) await refreshInvoiceStatus(tx, row.invoiceId);
    if (row.billId) await refreshBillStatus(tx, row.billId);
    await audit(actor, "finance.transaction.restore", { type: "fin_transaction", id }, { rows: ids.length }, { tx });
    return { ids };
  });
}

export async function getAttachmentUrl(actor: Actor, id: string) {
  requireFinanceView(actor);
  const [row] = await db.select({ fileId: finTransactions.attachmentFileId }).from(finTransactions).where(eq(finTransactions.id, id));
  if (!row?.fileId) throw new NotFoundError("No attachment on this transaction.");
  return createFileUrl(actor, row.fileId);
}

export async function attachToTransaction(actor: Actor, id: string, attachment: { filename: string; body: Buffer }) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(finTransactions).where(eq(finTransactions.id, id)).for("update");
    if (!row || row.deletedAt) throw new NotFoundError("Transaction not found.");
    if (row.attachmentFileId) throw new ConflictError("A file is already attached. Attachments are evidence and cannot be replaced.");
    const file = await storeFile(actor, { ownerKind: "finance.attachment", ownerId: row.id, filename: attachment.filename, body: attachment.body, allowedTypes: ATTACHMENT_TYPES, maxBytes: 10 * 1024 * 1024, immutable: true, tx });
    await tx.update(finTransactions).set({ attachmentFileId: file.id }).where(eq(finTransactions.id, id));
    await audit(actor, "finance.transaction.attach", { type: "fin_transaction", id }, { fileId: file.id }, { tx });
    return { fileId: file.id };
  });
}

// ============================================================ transfers (FINX-06)

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  sent: string;
  fee?: string | null;
  received?: string | null;
  sentOn: string;
  receivedOn?: string | null;
  description?: string | null;
  notes?: string | null;
}

/**
 * Move money between two company accounts. Across currencies the received amount is typed
 * from the bank's confirmation and the effective rate is derived (received ÷ (sent + fee)),
 * never typed. A fee becomes its own money-out line under "Bank & transfer fees".
 */
export async function recordTransfer(actor: Actor, input: TransferInput) {
  requireFinanceManage(actor);
  if (!input.fromAccountId || !input.toAccountId) throw new DomainError("Please check the highlighted fields.", { ...(input.fromAccountId ? {} : { fromAccountId: ["Choose an account"] }), ...(input.toAccountId ? {} : { toAccountId: ["Choose an account"] }) });
  if (input.fromAccountId === input.toAccountId) throw new DomainError("Please check the highlighted fields.", { toAccountId: ["Choose a different account"] });
  const sentOn = requireDate(input.sentOn, "sentOn");
  const receivedOn = input.receivedOn ? requireDate(input.receivedOn, "receivedOn") : sentOn;
  if (receivedOn < sentOn) throw new DomainError("Please check the highlighted fields.", { receivedOn: ["Cannot arrive before it was sent"] });
  return db.transaction(async (tx) => {
    const from = await activeAccount(tx, input.fromAccountId, "fromAccountId");
    const to = await activeAccount(tx, input.toAccountId, "toAccountId");
    const fc = from.currency as Currency;
    const tc = to.currency as Currency;
    const sent = parseAmount(input.sent, fc, "sent");
    const fee = input.fee?.replace(/,/g, "").trim() && !/^0+(\.0+)?$/.test(input.fee.replace(/,/g, "").trim()) ? parseAmount(input.fee, fc, "fee") : money(0, fc);
    const received = fc === tc && !input.received?.trim() ? sent : parseAmount(input.received ?? "", tc, "received");
    const fromRate = await rateFor(tx, fc, sentOn);
    const usd = usdOf(sent, fromRate, await reportingCurrency());
    const toRate = tc === usd.currency ? "1" : usd.amount > 0 ? trimRate(effRate(usd, money(0, usd.currency), received)) : await rateFor(tx, tc, receivedOn);
    const group = newId();
    const description = input.description?.trim() || `Transfer from ${from.name} to ${to.name}`;
    const notes = input.notes?.trim() || null;
    const base = { kind: "transfer" as const, transferGroupId: group, notes, createdBy: actor.employeeId, updatedBy: actor.employeeId, description };
    const [out] = await tx.insert(finTransactions).values({ ...base, accountId: from.id, direction: "out", amountMinor: sent.amount, currency: fc, usdAmountMinor: usd.amount, fxRate: fromRate, occurredOn: sentOn, feeMinor: fee.amount, counterparty: to.name }).returning();
    const [inn] = await tx.insert(finTransactions).values({ ...base, accountId: to.id, direction: "in", amountMinor: received.amount, currency: tc, usdAmountMinor: usd.amount, fxRate: toRate, occurredOn: receivedOn, counterparty: from.name }).returning();
    await recordHistory(tx, actor.employeeId, out.id, "created", null, out);
    await recordHistory(tx, actor.employeeId, inn.id, "created", null, inn);
    if (fee.amount > 0) {
      const feeCat = await ensureCategory(tx, "expense", "Bank & transfer fees", { system: true });
      const [f] = await tx
        .insert(finTransactions)
        .values({ ...base, kind: "expense", accountId: from.id, direction: "out", amountMinor: fee.amount, currency: fc, usdAmountMinor: usdOf(fee, fromRate, await reportingCurrency()).amount, fxRate: fromRate, occurredOn: sentOn, categoryId: feeCat, description: `Transfer fee: ${description}`, counterparty: from.institution ?? from.name })
        .returning();
      await recordHistory(tx, actor.employeeId, f.id, "created", null, f);
    }
    await audit(actor, "finance.transfer.create", { type: "fin_transfer", id: group }, { from: fc, to: tc }, { tx });
    const rate = fc !== tc ? effRate(sent, fee, received) : null;
    return { groupId: group, effectiveRate: rate };
  });
}

export interface TransferRow {
  groupId: string;
  sentOn: string;
  receivedOn: string;
  description: string;
  fromName: string;
  toName: string;
  sent: number;
  sentCurrency: Currency;
  fee: number;
  received: number;
  receivedCurrency: Currency;
  effectiveRate: string | null;
  source: string;
}

export async function listTransfers(actor: Actor, opts: { limit?: number } = {}): Promise<TransferRow[]> {
  requireFinanceView(actor);
  await syncLedgerSources(db);
  const outs = await db
    .select({ t: finTransactions, name: finAccounts.name })
    .from(finTransactions)
    .innerJoin(finAccounts, eq(finAccounts.id, finTransactions.accountId))
    .where(and(eq(finTransactions.kind, "transfer"), eq(finTransactions.direction, "out"), isNull(finTransactions.deletedAt)))
    .orderBy(desc(finTransactions.occurredOn))
    .limit(opts.limit ?? 50);
  if (!outs.length) return [];
  const groups = outs.map((o) => o.t.transferGroupId!).filter(Boolean);
  const ins = await db
    .select({ t: finTransactions, name: finAccounts.name })
    .from(finTransactions)
    .innerJoin(finAccounts, eq(finAccounts.id, finTransactions.accountId))
    .where(and(inArray(finTransactions.transferGroupId, groups), eq(finTransactions.direction, "in"), isNull(finTransactions.deletedAt)));
  const fees = await db
    .select({ g: finTransactions.transferGroupId, fee: sql<string>`sum(${finTransactions.amountMinor})::text` })
    .from(finTransactions)
    .where(and(inArray(finTransactions.transferGroupId, groups), eq(finTransactions.kind, "expense"), isNull(finTransactions.deletedAt)))
    .groupBy(finTransactions.transferGroupId);
  const inBy = new Map(ins.map((i) => [i.t.transferGroupId!, i]));
  const feeBy = new Map(fees.map((f) => [f.g!, Number(f.fee)]));
  return outs.flatMap((o) => {
    const i = inBy.get(o.t.transferGroupId!);
    if (!i) return [];
    const fee = feeBy.get(o.t.transferGroupId!) ?? o.t.feeMinor;
    const sc = o.t.currency as Currency;
    const rc = i.t.currency as Currency;
    return [
      {
        groupId: o.t.transferGroupId!,
        sentOn: o.t.occurredOn,
        receivedOn: i.t.occurredOn,
        description: o.t.description,
        fromName: o.name,
        toName: i.name,
        sent: o.t.amountMinor,
        sentCurrency: sc,
        fee,
        received: i.t.amountMinor,
        receivedCurrency: rc,
        effectiveRate: sc !== rc ? effRate(money(o.t.amountMinor, sc), money(fee, sc), money(i.t.amountMinor, rc)) : null,
        source: o.t.source,
      },
    ];
  });
}

// ============================================================ sync from expenses and payroll (FINX-05/06)

let lastSync = 0;

/**
 * Post money movements recorded elsewhere into the cash book, idempotently (unique on source +
 * source id + direction): approved/recorded expenses, payroll remittances (a USD→PKR transfer
 * plus its fee) and salaries paid per run. A source that changes is updated (kept in history);
 * one that disappears (rejected expense, voided remittance) is soft-deleted. Called by the
 * daily job and before finance reads (throttled to once every 20 seconds per process).
 */
export async function syncLedgerSources(conn: DbOrTx = db, opts: { force?: boolean } = {}): Promise<{ posted: number; updated: number; removed: number }> {
  const now = Date.now();
  if (!opts.force && now - lastSync < 20_000) return { posted: 0, updated: 0, removed: 0 };
  lastSync = now;
  const stats = { posted: 0, updated: 0, removed: 0 };
  await ensureSystemCategories(conn);
  const accounts = await conn.select().from(finAccounts).where(isNull(finAccounts.archivedAt)).orderBy(asc(finAccounts.createdAt));
  if (!accounts.length) return stats;
  const settings = await getFinanceSettingsRow(conn);
  const pick = (currency: string, cash: boolean) =>
    accounts.find((a) => a.currency === currency && (cash ? a.kind === "cash" : a.kind !== "cash")) ?? accounts.find((a) => a.currency === currency);

  // ---- expenses
  const posted = await conn.select({ sourceId: finTransactions.sourceId, id: finTransactions.id, deletedAt: finTransactions.deletedAt }).from(finTransactions).where(eq(finTransactions.source, "expense"));
  const postedBy = new Map(posted.map((p) => [p.sourceId!, p]));
  const exps = await conn
    .select({ e: expenses, catName: expenseCategories.name, vendorName: vendors.name })
    .from(expenses)
    .innerJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
    .leftJoin(vendors, eq(vendors.id, expenses.vendorId));
  const live = new Set<string>();
  for (const { e, catName, vendorName } of exps) {
    if (e.status !== "recorded" && e.status !== "approved") continue;
    live.add(e.id);
    const existing = postedBy.get(e.id);
    if (existing && !existing.deletedAt) continue;
    if (existing?.deletedAt) {
      await conn.update(finTransactions).set({ deletedAt: null, deletedBy: null }).where(eq(finTransactions.id, existing.id));
      stats.updated++;
      continue;
    }
    const account = (e.accountId && accounts.find((a) => a.id === e.accountId && a.currency === e.currency)) || pick(e.currency, e.paymentMethod === "cash");
    if (!account) continue;
    const categoryId = await ensureCategory(conn, "expense", catName);
    const [row] = await conn
      .insert(finTransactions)
      .values({
        accountId: account.id,
        direction: "out",
        kind: "expense",
        amountMinor: e.amountMinor,
        currency: e.currency,
        usdAmountMinor: e.usdAmountMinor,
        fxRate: e.currency === (await reportingCurrency()) ? "1" : e.fxRate,
        occurredOn: e.incurredOn,
        description: e.description,
        counterparty: vendorName,
        categoryId,
        vendorId: e.vendorId,
        source: "expense",
        sourceId: e.id,
        attachmentFileId: null,
        notes: e.taxNote ? `Tax: ${e.taxNote}` : null,
        createdBy: e.createdBy,
      })
      .onConflictDoNothing()
      .returning();
    if (row) {
      await recordHistory(conn, null, row.id, "created", null, row);
      stats.posted++;
    }
  }
  for (const p of posted) {
    if (!live.has(p.sourceId!) && !p.deletedAt) {
      await conn.update(finTransactions).set({ deletedAt: new Date() }).where(eq(finTransactions.id, p.id));
      stats.removed++;
    }
  }

  // ---- payroll remittances: base currency out (transfer) + fee + payout currency in (transfer).
  // The settings columns keep their first-release names: payroll_usd_account_id is the sending
  // (base currency) account, payroll_pkr_account_id the paying (payout currency) account.
  const region = await loadRegion();
  const payoutCur = payoutCurrencyOf(region);
  const usdAcct = (settings.payrollUsdAccountId && accounts.find((a) => a.id === settings.payrollUsdAccountId)) || pick(region.baseCurrency, false);
  const pkrAcct = (settings.payrollPkrAccountId && accounts.find((a) => a.id === settings.payrollPkrAccountId)) || pick(payoutCur, false);
  if (usdAcct && pkrAcct) {
    const rems = await listRemittancesForLedger(conn);
    const feeCat = await ensureCategory(conn, "expense", "Bank & transfer fees", { system: true });
    const label = (m: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}T00:00:00Z`));
    const existing = await conn.select({ sourceId: finTransactions.sourceId }).from(finTransactions).where(and(eq(finTransactions.source, "payroll_remittance"), eq(finTransactions.direction, "out")));
    const have = new Set(existing.map((r) => r.sourceId));
    for (const r of rems) {
      if (have.has(r.id)) continue;
      const usd = money(r.usdSentMinor, asCurrency(r.currency));
      const desc = `Payroll remittance for ${label(r.periodMonth)}`;
      const base = { kind: "transfer" as const, transferGroupId: r.id, source: "payroll_remittance" as const, sourceId: r.id, description: desc, notes: `Bank reference ${r.bankReference}` };
      const rows = await conn
        .insert(finTransactions)
        .values([
          { ...base, accountId: usdAcct.id, direction: "out", amountMinor: r.usdSentMinor, currency: usd.currency, usdAmountMinor: usd.amount, fxRate: "1", occurredOn: r.sentOn, feeMinor: r.usdFeesMinor, counterparty: pkrAcct.name },
          { ...base, accountId: pkrAcct.id, direction: "in", amountMinor: r.pkrReceivedMinor, currency: asCurrency(r.payoutCurrency), usdAmountMinor: usd.amount, fxRate: trimRate(r.effectiveRate), occurredOn: r.receivedOn, counterparty: usdAcct.name },
        ])
        .onConflictDoNothing()
        .returning();
      stats.posted += rows.length;
      if (r.usdFeesMinor > 0) {
        await conn
          .insert(finTransactions)
          .values({ kind: "expense", transferGroupId: r.id, source: "payroll_remittance_fee", sourceId: r.id, description: `Wire fee: ${desc}`, accountId: usdAcct.id, direction: "out", amountMinor: r.usdFeesMinor, currency: usd.currency, usdAmountMinor: r.usdFeesMinor, fxRate: "1", occurredOn: r.sentOn, categoryId: feeCat, counterparty: usdAcct.institution ?? usdAcct.name })
          .onConflictDoNothing();
      }
    }
    const liveRem = new Set(rems.map((r) => r.id));
    const stale = await conn
      .select({ id: finTransactions.id, sourceId: finTransactions.sourceId })
      .from(finTransactions)
      .where(and(inArray(finTransactions.source, ["payroll_remittance", "payroll_remittance_fee"]), isNull(finTransactions.deletedAt)));
    for (const s of stale) {
      if (!liveRem.has(s.sourceId!)) {
        await conn.update(finTransactions).set({ deletedAt: new Date() }).where(eq(finTransactions.id, s.id));
        stats.removed++;
      }
    }

    // ---- salaries paid per run (one money-out line per run, payout currency, Payroll)
    const payrollCat = await ensureCategory(conn, "expense", "Payroll", { system: true });
    const totals = await listDisbursementTotalsForLedger(conn);
    const remByRun = new Map(rems.map((r) => [r.runId, r]));
    const current = await conn.select().from(finTransactions).where(eq(finTransactions.source, "payroll_disbursement"));
    const curBy = new Map(current.map((c) => [c.sourceId!, c]));
    for (const t of totals) {
      const amount = money(t.pkrMinor + t.feesMinor, asCurrency(t.payoutCurrency));
      if (amount.amount <= 0) continue;
      const rem = remByRun.get(t.runId);
      const rate = rem ? trimRate(rem.effectiveRate) : ((await latestRate(conn, amount.currency, t.paidOn)) ?? null);
      if (!rate) continue;
      const usd = toUsd(amount, rate, await reportingCurrency());
      const desc = `Salaries paid for ${label(t.periodMonth)} (${t.people} ${t.people === 1 ? "person" : "people"})`;
      const prev = curBy.get(t.runId);
      if (prev) {
        if (prev.amountMinor !== amount.amount || prev.occurredOn !== t.paidOn || prev.deletedAt) {
          const [after] = await conn.update(finTransactions).set({ amountMinor: amount.amount, usdAmountMinor: usd.amount, fxRate: rate, occurredOn: t.paidOn, description: desc, deletedAt: null }).where(eq(finTransactions.id, prev.id)).returning();
          await recordHistory(conn, null, prev.id, "synced", prev, after);
          stats.updated++;
        }
        continue;
      }
      const [row] = await conn
        .insert(finTransactions)
        .values({
          accountId: pkrAcct.id,
          direction: "out",
          kind: "expense",
          amountMinor: amount.amount,
          currency: amount.currency,
          usdAmountMinor: usd.amount,
          fxRate: rate,
          occurredOn: t.paidOn,
          description: desc,
          counterparty: "Team salaries",
          categoryId: payrollCat,
          source: "payroll_disbursement",
          sourceId: t.runId,
          notes: t.feesMinor ? `Includes ${fmtMoneyCode(money(t.feesMinor, amount.currency))} in transfer charges.` : null,
        })
        .onConflictDoNothing()
        .returning();
      if (row) {
        await recordHistory(conn, null, row.id, "created", null, row);
        stats.posted++;
      }
    }
    const liveRuns = new Set(totals.map((t) => t.runId));
    for (const c of current) {
      if (!liveRuns.has(c.sourceId!) && !c.deletedAt) {
        await conn.update(finTransactions).set({ deletedAt: new Date() }).where(eq(finTransactions.id, c.id));
        stats.removed++;
      }
    }
  }
  return stats;
}

/** For tests: forget the throttle so the next read syncs again. */
export function resetSyncThrottle() {
  lastSync = 0;
}

/** Expenses that cannot post because there is no account in their currency yet (a dashboard alert). */
export async function unpostedExpenseCount(conn: DbOrTx = db): Promise<number> {
  const [r] = await conn
    .select({ n: sql<number>`count(*)::int` })
    .from(expenses)
    .where(
      and(
        inArray(expenses.status, ["recorded", "approved"]),
        sql`not exists (select 1 from fin_transactions t where t.source = 'expense' and t.source_id = expenses.id)`,
      ),
    );
  return r.n;
}

