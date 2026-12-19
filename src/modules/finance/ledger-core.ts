import "server-only";
import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { assertWritable, authorize } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { DomainError } from "@/platform/errors";
import { fromMajor, isCurrency, money, type Currency, type Money } from "@/platform/money";
import { finCategories, finTransactionHistory, finTransactions } from "./ledger-schema";
import { defaultFxRate } from "./service";
import { isPerUsdRate, toUsd } from "./ledger-math";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";

/**
 * Shared guards and helpers for the cash book. Finance is top management only (FINX-01):
 * reading needs `finance.view`, changing needs `finance.manage`, both held only by Super Admins
 * (`roleMayHold`), and view-as sessions are read-only.
 */
export const FINANCE_ONLY = "Finance is for Super Admins only. Your own pay is under My salary.";

export function requireFinanceView(actor: Actor) {
  authorize(actor, "finance.view", undefined, FINANCE_ONLY);
}

export function requireFinanceManage(actor: Actor) {
  assertWritable(actor);
  authorize(actor, "finance.manage", undefined, FINANCE_ONLY);
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseAmount(raw: string, currency: Currency, field = "amount"): Money {
  try {
    const m = fromMajor((raw ?? "").replace(/,/g, "").trim(), currency);
    if (m.amount <= 0) throw new Error("zero");
    return m;
  } catch {
    throw new DomainError("Please check the highlighted fields.", { [field]: ["Enter an amount greater than zero"] });
  }
}

export function parseCurrency(raw: string, field = "currency"): Currency {
  if (!isCurrency(raw)) throw new DomainError("Please check the highlighted fields.", { [field]: ["Choose a currency"] });
  return raw;
}

export function requireDate(raw: string | null | undefined, field: string, label = "Pick a date"): string {
  if (!raw || !ISO_DATE.test(raw)) throw new DomainError("Please check the highlighted fields.", { [field]: [label] });
  return raw;
}

/**
 * Units of `currency` per 1 unit of the cash book's reporting currency (the organisation's base
 * currency) on `date`: "1" for the base currency; a typed rate when given; for the payroll payout
 * currency (company settings) the payroll effective rate on/before the date; otherwise the latest
 * rate used in the cash book.
 */
export async function rateFor(conn: DbOrTx, currency: Currency, date: string, typed?: string | null): Promise<string> {
  const region = await loadRegion();
  const base = region.baseCurrency;
  if (currency === base) return "1";
  const t = typed?.trim();
  if (t) {
    if (!isPerUsdRate(t)) throw new DomainError(`Rates are units per 1 ${base}, like 278.70.`, { fxRate: ["Invalid rate"] });
    return t;
  }
  if (currency === payoutCurrencyOf(region)) {
    const r = await defaultFxRate(conn, date);
    if (r) return r;
  }
  const [last] = await conn
    .select({ rate: sql<string>`${finTransactions.fxRate}::text` })
    .from(finTransactions)
    .where(and(eq(finTransactions.currency, currency), lte(finTransactions.occurredOn, date), isNull(finTransactions.deletedAt)))
    .orderBy(desc(finTransactions.occurredOn))
    .limit(1);
  if (last) return trimRate(last.rate);
  throw new DomainError(`Enter the ${currency} per 1 ${base} rate for this date.`, { fxRate: ["Required"] });
}

export function trimRate(rate: string): string {
  if (!rate.includes(".")) return rate;
  return rate.replace(/0+$/, "").replace(/\.$/, "");
}

/** Latest known rate per currency (for showing balances in the base currency). Null when none is known. */
export async function latestRate(conn: DbOrTx, currency: Currency, asOf: string): Promise<string | null> {
  try {
    return await rateFor(conn, currency, asOf);
  } catch {
    return null;
  }
}

/** Value of `m` in the reporting (base) currency at `rate` (see `toUsd`). */
export function usdOf(m: Money, rate: string, base: Currency = "USD"): Money {
  return toUsd(m, rate, base);
}

/** The cash book's reporting currency: the organisation's base currency. */
export async function reportingCurrency(): Promise<Currency> {
  return (await loadRegion()).baseCurrency;
}

export const SYSTEM_CATEGORIES: { kind: "income" | "expense"; name: string; description: string }[] = [
  { kind: "income", name: "Retainer revenue", description: "Monthly, quarterly and annual retainers" },
  { kind: "income", name: "Project revenue", description: "One-off project invoices" },
  { kind: "income", name: "Milestone revenue", description: "Milestones billed against accepted proposals" },
  { kind: "income", name: "Other income", description: "Interest, refunds and anything else coming in" },
  { kind: "expense", name: "Payroll", description: "Salaries paid to the team, from payroll runs" },
  { kind: "expense", name: "Bank & transfer fees", description: "Wire, remittance and bank transfer charges" },
];

export const INVOICE_KIND_CATEGORY = { retainer: "Retainer revenue", one_off: "Project revenue", milestone: "Milestone revenue" } as const;

/** The category id for (kind, name), created when missing. Idempotent. */
export async function ensureCategory(conn: DbOrTx, kind: "income" | "expense", name: string, opts: { system?: boolean; description?: string | null } = {}): Promise<string> {
  await conn
    .insert(finCategories)
    .values({ kind, name, system: opts.system ?? false, description: opts.description ?? null })
    .onConflictDoNothing();
  const [row] = await conn.select({ id: finCategories.id }).from(finCategories).where(and(eq(finCategories.kind, kind), eq(finCategories.name, name)));
  return row.id;
}

export async function ensureSystemCategories(conn: DbOrTx = db) {
  for (const c of SYSTEM_CATEGORIES) await ensureCategory(conn, c.kind, c.name, { system: true, description: c.description });
}

type TxnRow = typeof finTransactions.$inferSelect;

/** The fields history keeps (no internal ids beyond what a reader needs). */
export function snapshot(t: TxnRow) {
  return {
    accountId: t.accountId,
    direction: t.direction,
    kind: t.kind,
    amount: money(t.amountMinor, t.currency as Currency),
    usdAmountMinor: t.usdAmountMinor,
    fxRate: t.fxRate,
    occurredOn: t.occurredOn,
    description: t.description,
    counterparty: t.counterparty,
    categoryId: t.categoryId,
    clientId: t.clientId,
    projectId: t.projectId,
    notes: t.notes,
    deleted: Boolean(t.deletedAt),
  };
}

export async function recordHistory(conn: DbOrTx, actorId: string | null, txnId: string, action: string, before: TxnRow | null, after: TxnRow | null) {
  await conn.insert(finTransactionHistory).values({
    transactionId: txnId,
    action,
    changedBy: actorId && actorId !== "00000000-0000-7000-8000-000000000000" ? actorId : null,
    before: before ? snapshot(before) : null,
    after: after ? snapshot(after) : null,
  });
}

/** Signed balance expression: money in adds, money out subtracts. */
export const signedAmount = sql<number>`case when ${finTransactions.direction} = 'in' then ${finTransactions.amountMinor} else -${finTransactions.amountMinor} end`;
