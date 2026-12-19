/**
 * Pure cash-book maths (FINX-02..09): currency to USD, transfer effective rates, receivable
 * aging, retainer periods, bank statement parsing and matching, runway. No DB, no clock: callers
 * pass `asOf`. Money stays in integer minor units throughout.
 */
import { CURRENCIES, isCurrency, money, ratio, type Currency, type Money } from "@/platform/money";

// ------------------------------------------------------------------ rates

function parseRate(rate: string): { num: bigint; den: bigint } {
  const t = rate.trim();
  if (!/^\d{1,9}(\.\d{1,10})?$/.test(t)) throw new Error("Invalid rate");
  const [w, f = ""] = t.split(".");
  const num = BigInt(w + f);
  const den = 10n ** BigInt(f.length);
  if (num === 0n) throw new Error("Rate must be positive");
  return { num, den };
}

export function isPerUsdRate(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    parseRate(value);
    return true;
  } catch {
    return false;
  }
}

function divRound(n: bigint, d: bigint): bigint {
  // half-even
  const sign = (n < 0n) !== (d < 0n) ? -1n : 1n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  let q = an / ad;
  const r = an % ad;
  const twice = r * 2n;
  if (twice > ad || (twice === ad && q % 2n === 1n)) q += 1n;
  return q * sign;
}

/**
 * Value of `m` in the reporting currency `base` (the organisation's base currency, default USD) at
 * `perUsd` (units of m's currency per 1 unit of `base`, e.g. "278.70" PKR per USD). The base
 * currency converts to itself at any rate. (The name predates configurable base currencies.)
 */
export function toUsd(m: Money, perUsd: string, base: Currency = "USD"): Money {
  if (m.currency === base) return m;
  const { num, den } = parseRate(perUsd);
  const fromExp = BigInt(CURRENCIES[m.currency].exponent);
  const usdExp = BigInt(CURRENCIES[base].exponent);
  // usd = amount / rate = amountMinor/10^fromExp * den/num, in USD minor units.
  const n = BigInt(m.amount) * den * 10n ** usdExp;
  const d = num * 10n ** fromExp;
  return money(divRound(n, d), base);
}

/** Effective rate of a transfer: units received per 1 unit sent, fees included (FINX-06). */
export function effectiveRate(sent: Money, fees: Money, received: Money): string {
  if (sent.currency !== fees.currency) throw new Error("Fees are in the sending currency");
  return ratio(received, money(sent.amount + fees.amount, sent.currency), 6);
}

// ------------------------------------------------------------------ dates

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** Same day-of-month `months` later, clamped to the month's last day. */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

/** ["2026-06", …, "2026-11"]: `count` months ending at `endMonth` (YYYY-MM). */
export function monthRange(endMonth: string, count: number): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) out.push(addMonths(`${endMonth}-01`, -i).slice(0, 7));
  return out;
}

// ------------------------------------------------------------------ receivables (FINX-03)

export const AGING_BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export const AGING_LABEL: Record<AgingBucket, string> = {
  current: "Not due yet",
  "1-30": "1 to 30 days late",
  "31-60": "31 to 60 days late",
  "61-90": "61 to 90 days late",
  "90+": "More than 90 days late",
};

export function agingBucket(dueOn: string, asOf: string): AgingBucket {
  const late = daysBetween(dueOn, asOf);
  if (late <= 0) return "current";
  if (late <= 30) return "1-30";
  if (late <= 60) return "31-60";
  if (late <= 90) return "61-90";
  return "90+";
}

export interface InvoiceBalanceInput {
  amountMinor: number;
  paidMinor: number;
  writtenOffMinor: number;
}

export function invoiceBalance(i: InvoiceBalanceInput): number {
  return Math.max(0, i.amountMinor - i.paidMinor - i.writtenOffMinor);
}

export type InvoiceState = "draft" | "open" | "partly_paid" | "overdue" | "paid" | "written_off" | "void";

/** What people see: the stored status refined by balance and due date. */
export function invoiceState(i: InvoiceBalanceInput & { status: string; dueOn: string }, asOf: string): InvoiceState {
  if (i.status === "void" || i.status === "draft") return i.status;
  const balance = invoiceBalance(i);
  if (balance === 0) return i.writtenOffMinor > 0 && i.paidMinor === 0 ? "written_off" : "paid";
  if (i.status === "written_off") return "written_off";
  if (i.dueOn < asOf) return "overdue";
  return i.paidMinor > 0 ? "partly_paid" : "open";
}

/** Totals per aging bucket for open balances, one currency. */
export function agingTotals(rows: readonly (InvoiceBalanceInput & { dueOn: string; status: string })[], asOf: string): Record<AgingBucket, number> {
  const out = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucket, number>;
  for (const r of rows) {
    if (r.status === "void" || r.status === "draft") continue;
    const bal = invoiceBalance(r);
    if (bal > 0) out[agingBucket(r.dueOn, asOf)] += bal;
  }
  return out;
}

// ------------------------------------------------------------------ retainers (FINX-04)

export type Cadence = "monthly" | "quarterly" | "annual";
export const CADENCE_MONTHS: Record<Cadence, number> = { monthly: 1, quarterly: 3, annual: 12 };
export const CADENCE_LABEL: Record<Cadence, string> = { monthly: "Every month", quarterly: "Every quarter", annual: "Every year" };

/**
 * Period start dates due for invoicing on or before `asOf` (FINX-04): from `startOn`, every
 * cadence step, never past `endOn`. Generation is idempotent on (retainer, period start).
 */
export function retainerPeriodsDue(r: { startOn: string; endOn: string | null; cadence: Cadence }, asOf: string, limit = 60): string[] {
  const out: string[] = [];
  for (let i = 0; i < limit; i++) {
    const start = addMonths(r.startOn, i * CADENCE_MONTHS[r.cadence]);
    if (start > asOf) break;
    if (r.endOn && start > r.endOn) break;
    out.push(start);
  }
  return out;
}

export function nextRetainerPeriod(r: { startOn: string; endOn: string | null; cadence: Cadence }, asOf: string): string | null {
  for (let i = 0; i < 600; i++) {
    const start = addMonths(r.startOn, i * CADENCE_MONTHS[r.cadence]);
    if (r.endOn && start > r.endOn) return null;
    if (start > asOf) return start;
  }
  return null;
}

/** Monthly recurring revenue of one retainer, in its own currency's minor units. */
export function monthlyValue(amountMinor: number, cadence: Cadence): number {
  return Math.round(amountMinor / CADENCE_MONTHS[cadence]);
}

// ------------------------------------------------------------------ bank statements (FINX-08)

export interface StatementLine {
  postedOn: string;
  description: string;
  /** Signed minor units: in positive, out negative. */
  amountMinor: number;
  reference: string | null;
}

export interface ParsedStatement {
  lines: StatementLine[];
  errors: { row: number; message: string }[];
}

/** RFC 4180-ish CSV rows (quoted fields, doubled quotes, CRLF). */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const HEADERS = {
  date: ["date", "posted", "posting date", "transaction date", "value date", "txn date", "booking date"],
  description: ["description", "details", "narration", "particulars", "memo", "payee", "transaction details", "name"],
  amount: ["amount", "amount (usd)", "amount (pkr)", "net amount"],
  debit: ["debit", "withdrawal", "withdrawals", "money out", "paid out", "dr"],
  credit: ["credit", "deposit", "deposits", "money in", "paid in", "cr"],
  reference: ["reference", "ref", "cheque no", "check number", "transaction id", "id"],
};

function findHeader(header: string[], names: string[]): number {
  const norm = header.map((h) => h.trim().toLowerCase());
  return norm.findIndex((h) => names.includes(h));
}

/** "1,234.50" / "(1,234.50)" / "-1234.5" / "Rs 1,234" → minor units (2 dp currencies). */
export function parseAmountMinor(raw: string, exponent = 2): number | null {
  let t = raw.trim();
  if (!t) return null;
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1);
  }
  t = t.replace(/[A-Za-z$€£₨,\s]/g, "");
  if (t.endsWith("-")) {
    negative = !negative;
    t = t.slice(0, -1);
  }
  if (t.startsWith("-")) {
    negative = !negative;
    t = t.slice(1);
  }
  if (t.startsWith("+")) t = t.slice(1);
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  if (f.length > exponent) return null;
  const minor = Number(w) * 10 ** exponent + Number(f.padEnd(exponent, "0") || "0");
  if (!Number.isSafeInteger(minor)) return null;
  return negative ? -minor : minor;
}

/** ISO, "25/11/2026" (day first) or "11/25/2026" (month first); two-digit years are 20xx. */
export function parseStatementDate(raw: string, dayFirst: boolean): string | null {
  const t = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return dayFirst ? iso(y, b, a) : iso(y, a, b);
  }
  m = /^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})$/.exec(t);
  if (m) {
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    const mon = months.indexOf(m[2].toLowerCase()) + 1;
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return mon ? iso(y, mon, Number(m[1])) : null;
  }
  return null;
}

function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Parse a bank's CSV export. Needs a date column, a description column and either one signed
 * amount column or separate money-out / money-in columns. Bad rows are reported, not guessed.
 */
export function parseStatementCsv(input: string, opts: { dayFirst: boolean; exponent?: number }): ParsedStatement {
  const rows = parseCsv(input);
  const errors: ParsedStatement["errors"] = [];
  if (rows.length < 2) return { lines: [], errors: [{ row: 1, message: "The file has no rows under its header." }] };
  const [header, ...body] = rows;
  const di = findHeader(header, HEADERS.date);
  const ti = findHeader(header, HEADERS.description);
  const ai = findHeader(header, HEADERS.amount);
  const dbi = findHeader(header, HEADERS.debit);
  const cri = findHeader(header, HEADERS.credit);
  const ri = findHeader(header, HEADERS.reference);
  if (di < 0 || ti < 0 || (ai < 0 && (dbi < 0 || cri < 0))) {
    return { lines: [], errors: [{ row: 1, message: "The header needs Date, Description and either Amount or Debit and Credit columns." }] };
  }
  const lines: StatementLine[] = [];
  body.forEach((r, idx) => {
    const rowNo = idx + 2;
    const postedOn = parseStatementDate(r[di] ?? "", opts.dayFirst);
    if (!postedOn) return void errors.push({ row: rowNo, message: `“${r[di] ?? ""}” is not a date.` });
    let amount: number | null;
    if (ai >= 0) amount = parseAmountMinor(r[ai] ?? "", opts.exponent);
    else {
      const out = parseAmountMinor(r[dbi] ?? "", opts.exponent);
      const inn = parseAmountMinor(r[cri] ?? "", opts.exponent);
      amount = out === null && inn === null ? null : (inn ?? 0) - Math.abs(out ?? 0);
    }
    if (amount === null || amount === 0) return void errors.push({ row: rowNo, message: "No amount on this row." });
    const description = (r[ti] ?? "").trim().slice(0, 300) || "(no description)";
    lines.push({ postedOn, description, amountMinor: amount, reference: ri >= 0 ? (r[ri] ?? "").trim().slice(0, 120) || null : null });
  });
  return { lines, errors };
}

/** Stable identity of a statement line so importing the same file twice adds nothing. */
export function statementFingerprint(l: StatementLine): string {
  return [l.postedOn, l.amountMinor, l.description.toLowerCase().replace(/\s+/g, " ").trim(), (l.reference ?? "").toLowerCase()].join("|");
}

export interface BookEntry {
  id: string;
  occurredOn: string;
  /** Signed: in positive, out negative (account currency). */
  amountMinor: number;
  description: string;
}

function words(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
}

/**
 * Pair statement lines with recorded transactions (FINX-08): same signed amount, dates within
 * `windowDays`; ties go to the closest date, then the most shared words. Each book entry pairs
 * at most once. Returns lineIndex → bookEntryId.
 */
export function matchStatement(lines: readonly StatementLine[], book: readonly BookEntry[], windowDays = 5): Map<number, string> {
  const used = new Set<string>();
  const out = new Map<number, string>();
  const order = lines.map((_, i) => i).sort((a, b) => lines[a].postedOn.localeCompare(lines[b].postedOn));
  for (const i of order) {
    const l = lines[i];
    const lw = words(l.description + " " + (l.reference ?? ""));
    let best: { id: string; days: number; shared: number } | null = null;
    for (const b of book) {
      if (used.has(b.id) || b.amountMinor !== l.amountMinor) continue;
      const days = Math.abs(daysBetween(b.occurredOn, l.postedOn));
      if (days > windowDays) continue;
      const bw = words(b.description);
      let shared = 0;
      for (const w of lw) if (bw.has(w)) shared++;
      if (!best || days < best.days || (days === best.days && shared > best.shared)) best = { id: b.id, days, shared };
    }
    if (best) {
      used.add(best.id);
      out.set(i, best.id);
    }
  }
  return out;
}

/** An open invoice (money in) or unpaid bill (money out) a statement line could be paying. */
export interface OpenDocument {
  kind: "invoice" | "bill";
  id: string;
  /** What is still owed, minor units, always positive. */
  leftMinor: number;
  currency: Currency;
  /** Invoice date or bill date. */
  issuedOn: string;
  dueOn: string;
  /** Client or payee name plus number/description, for shared-word ranking. */
  words: string;
}

/**
 * Open invoices and unpaid bills a statement line could settle (reconciliation): same currency,
 * the line's amount equals what is still owed (a deposit for an invoice, a withdrawal for a
 * bill), and the line is no more than `windowDays` before the document's date. Paid late is
 * normal, so there is no upper bound; ranking puts the due date within ±`windowDays` and shared
 * words (the client's name on the deposit) first. Best first, at most `limit`.
 */
export function suggestDocuments(line: StatementLine & { currency: Currency }, docs: readonly OpenDocument[], windowDays = 10, limit = 3): OpenDocument[] {
  const want: OpenDocument["kind"] = line.amountMinor > 0 ? "invoice" : "bill";
  const amount = Math.abs(line.amountMinor);
  const lw = words(line.description + " " + (line.reference ?? ""));
  return docs
    .filter((d) => d.kind === want && d.currency === line.currency && d.leftMinor === amount && daysBetween(d.issuedOn, line.postedOn) >= -windowDays)
    .map((d) => {
      const dw = words(d.words);
      let shared = 0;
      for (const w of lw) if (dw.has(w)) shared++;
      const fromDue = Math.abs(daysBetween(d.dueOn, line.postedOn));
      return { d, near: fromDue <= windowDays ? 0 : 1, shared, fromDue };
    })
    .sort((a, b) => b.shared - a.shared || a.near - b.near || a.fromDue - b.fromDue)
    .slice(0, limit)
    .map((x) => x.d);
}

// ------------------------------------------------------------------ reports (FINX-09)

/**
 * Months of cash left: total cash ÷ average monthly net burn (out − in) over the given months.
 * Null when the company is not burning cash on average.
 */
export function runwayMonths(cashUsdMinor: number, monthly: readonly { inUsd: number; outUsd: number }[]): number | null {
  if (!monthly.length) return null;
  const burn = monthly.reduce((a, m) => a + (m.outUsd - m.inUsd), 0) / monthly.length;
  if (burn <= 0) return null;
  return Math.max(0, Math.round((cashUsdMinor / burn) * 10) / 10);
}

export function currencyOrNull(value: unknown): Currency | null {
  return isCurrency(value) ? value : null;
}
