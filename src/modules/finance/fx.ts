/**
 * Expense currency conversion (pure). Every expense stores its original amount plus its value in
 * the company's two book currencies (company settings: the base currency and the payout currency,
 * the same one when payroll is not cross-border) at the rate used at entry (PITFALLS C6). Rates
 * are payout units per 1 base unit. The stored columns keep their first-release names
 * (`usd_amount_minor` = base, `pkr_amount_minor` = payout).
 */
import { convert, money, ratio, toMajorString, type Currency, type Money } from "@/platform/money";

/** The two currencies expenses are booked in. */
export interface BookCurrencies {
  base: Currency;
  payout: Currency;
}

/** Base units per 1 payout unit with 12 decimals, derived exactly from a payout-per-base rate. */
export function inverseRate(payoutPerBase: string, pair: BookCurrencies): string {
  const oneMillion = money(100_000_000, pair.base);
  const payoutForMillion = convert(oneMillion, payoutPerBase, pair.payout, "half-even");
  if (payoutForMillion.amount <= 0) throw new Error("Rate must be positive");
  return ratio(oneMillion, payoutForMillion, 12);
}

export interface Converted {
  /** Value in the base currency. */
  usd: Money;
  /** Value in the payout currency. */
  pkr: Money;
}

/** Original amount (in either book currency) → its value in both, at `payoutPerBase`. */
export function convertExpense(amount: Money, payoutPerBase: string, pair: BookCurrencies): Converted {
  if (pair.base === pair.payout) return { usd: amount, pkr: amount };
  if (amount.currency === pair.base) return { usd: amount, pkr: convert(amount, payoutPerBase, pair.payout, "half-even") };
  return { usd: convert(amount, inverseRate(payoutPerBase, pair), pair.base, "half-even"), pkr: amount };
}

export function isRate(value: string): boolean {
  return /^\d{1,6}(\.\d{1,10})?$/.test(value.trim()) && Number(value) > 0;
}

/** The currencies an expense can be entered in: the book currencies, without duplicates. */
export function expenseCurrencies(pair: BookCurrencies): Currency[] {
  return pair.base === pair.payout ? [pair.base] : [pair.base, pair.payout];
}

// ------------------------------------------------------------------ CSV / XLSX safety

const DANGEROUS = /^[=+\-@\t\r|%]/;

/**
 * Neutralize spreadsheet formula injection in a free-text cell (OWASP CSV injection): text
 * starting with = + - @ tab CR | % is prefixed with a single quote so Excel/Sheets treat it
 * as text. Numbers we generate ourselves are passed separately and never prefixed.
 */
export function neutralizeFormula(value: string): string {
  return DANGEROUS.test(value) ? `'${value}` : value;
}

export type ExportCell = { kind: "text"; value: string | null } | { kind: "number"; value: number | null } | { kind: "date"; value: string | null };

export const text = (value: string | null | undefined): ExportCell => ({ kind: "text", value: value ?? null });
export const num = (value: number | null | undefined): ExportCell => ({ kind: "number", value: value ?? null });
export const day = (value: string | null | undefined): ExportCell => ({ kind: "date", value: value ?? null });

function csvEscape(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with formula neutralization on every text cell (header included). */
export function toCsv(header: string[], rows: ExportCell[][]): string {
  const lines = [header.map((h) => csvEscape(neutralizeFormula(h))).join(",")];
  for (const r of rows) {
    lines.push(
      r
        .map((c) => {
          if (c.value === null) return "";
          if (c.kind === "number") return Number.isFinite(c.value) ? String(c.value) : "";
          if (c.kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(c.value) ? c.value : csvEscape(neutralizeFormula(c.value));
          return csvEscape(neutralizeFormula(c.value));
        })
        .join(","),
    );
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** Major-unit number for exports (every supported currency has 2 decimals; display only). */
export function major(minor: number): number {
  return Number(toMajorString(money(minor, "USD")));
}
