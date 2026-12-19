/**
 * Pure payroll math (no DB, no I/O). Every amount goes through the Money helper on integer
 * minor units; rates are decimal strings derived by the system (PITFALLS C1–C3).
 *
 * Two currencies, both company settings frozen on each run: the BASE currency net pay is set in,
 * and the PAYOUT currency salaries are paid out in (the same currency when payroll is not
 * cross-border; then the rate is simply received ÷ converted, about 1).
 *
 * Documented business rules:
 * - Net pay in the base currency is sacred: it is set by the payroll run, never by the transfer.
 * - Effective rate (one per run) = payout received ÷ (base sent − sender fees), 6 dp, half-even.
 * - Whole-unit payout currencies (rupees, pesos …) are paid in WHOLE units:
 *   expected payout = round_half_up(net × rate, 1 unit); others to the minor unit.
 * - The difference between the payout at the rate on the run total and the sum of rounded
 *   per-employee amounts is an explicit "rounding remainder" row, never absorbed by a person.
 * - Fees are a company cost shown in reconciliation, not an employee deduction.
 * - LOP deduction = fixed monthly earnings × LOP days ÷ basis days (working days by default),
 *   computed with largest-remainder allocation so it never loses or invents a cent.
 */
import {
  add,
  allocate,
  convert,
  isWholeUnitCurrency,
  isZero,
  money,
  multiply,
  ratio,
  subtract,
  sum,
  zero,
  type Currency,
  type Money,
} from "@/platform/money";

export const RATE_SCALE = 6;

export type LineKind = "earning" | "deduction";

export interface CalcLine {
  kind: LineKind;
  amount: Money;
}

export interface ItemTotals {
  gross: Money;
  deductions: Money;
  net: Money;
}

/** Gross = Σ earnings, deductions = Σ deductions, net = gross − deductions (in the run's base currency). */
export function itemTotals(lines: readonly CalcLine[], currency: Currency = "USD"): ItemTotals {
  const gross = sum(lines.filter((l) => l.kind === "earning").map((l) => l.amount), currency);
  const deductions = sum(lines.filter((l) => l.kind === "deduction").map((l) => l.amount), currency);
  return { gross, deductions, net: subtract(gross, deductions) };
}

export type LopBasis = "working_days" | "calendar_30";

/**
 * Unpaid-leave deduction for `lopTenths` tenths of a day against `base` (fixed monthly
 * earnings). Capped at the full base. Exact: allocate(base, [lop, rest])[0].
 */
export function lopDeduction(base: Money, lopTenths: number, workingDays: number, basis: LopBasis = "working_days"): Money {
  if (!Number.isInteger(lopTenths) || lopTenths < 0) throw new Error("LOP days must be a non-negative number of tenths");
  if (lopTenths === 0 || isZero(base)) return zero(base.currency);
  const basisTenths = (basis === "calendar_30" ? 30 : workingDays) * 10;
  if (basisTenths <= 0) throw new Error("The pay period has no working days");
  if (lopTenths >= basisTenths) return base;
  return allocate(base, [lopTenths, basisTenths - lopTenths])[0];
}

export interface PaySegment<L extends { lineTypeId: string; amount: Money }> {
  /** Days (working days, or calendar days for calendar_30) this rate was in force. */
  weight: number;
  /** The full monthly lines of the compensation record in force for the segment. */
  lines: readonly L[];
}

/**
 * Pay that changed inside a period (PITFALLS C4): each line is paid pro rata for the days
 * each rate was in force, Σ(monthly amount × days) ÷ days in the period, rounded half-up to
 * the cent ONCE per line (so an unchanged line keeps its exact amount). Line order and
 * metadata follow the latest segment; a line missing from a segment counts as zero there.
 */
export function prorateSegments<L extends { lineTypeId: string; amount: Money }>(segments: readonly PaySegment<L>[], totalWeight: number): L[] {
  if (segments.length === 0) return [];
  const last = segments[segments.length - 1];
  if (segments.length === 1 || totalWeight <= 0) return [...last.lines];
  const meta = new Map<string, L>();
  for (const s of segments) for (const l of s.lines) meta.set(l.lineTypeId, l);
  const out: L[] = [];
  for (const [id, l] of meta) {
    let numerator = 0;
    for (const s of segments) {
      const line = s.lines.find((x) => x.lineTypeId === id);
      if (line) numerator += line.amount.amount * s.weight;
    }
    if (!Number.isSafeInteger(numerator) || numerator < 0) throw new Error("Proration overflow");
    const minor = Math.floor((2 * numerator + totalWeight) / (2 * totalWeight));
    out.push({ ...l, amount: money(minor, l.amount.currency) });
  }
  const order = new Map(last.lines.map((l, i) => [l.lineTypeId, i]));
  return out.sort((a, b) => (order.get(a.lineTypeId) ?? 1e6) - (order.get(b.lineTypeId) ?? 1e6));
}

/** One effective rate per run: payout received ÷ (base sent − sender fees). Never typed. */
export function effectiveRate(received: Money, sent: Money, senderFees: Money): string {
  if (sent.currency !== senderFees.currency) throw new Error("effectiveRate needs the amount sent and the sender fees in the same currency");
  const converted = subtract(sent, senderFees);
  if (converted.amount <= 0) throw new Error(`${sent.currency} sent must exceed the sender fees`);
  if (received.amount <= 0) throw new Error(`${received.currency} received must be positive`);
  return ratio(received, converted, RATE_SCALE);
}

/**
 * Round a payout amount the way banks transfer it: whole units (half-up) for whole-unit
 * currencies such as PKR or INR, unchanged (already minor units) for the others.
 */
export function roundForPayout(m: Money): Money {
  if (!isWholeUnitCurrency(m.currency)) return m;
  return multiply(convert(m, "0.01", m.currency, "half-up"), 100);
}

/** Expected payout for a net base-currency amount at the run rate, rounded as transferred. */
export function expectedPayout(net: Money, rate: string, payoutCurrency: Currency): Money {
  return roundForPayout(convert(net, rate, payoutCurrency, "half-up"));
}

/** The rate a disbursement actually implies (display only). */
export function impliedRate(pkrPaid: Money, usdNet: Money): string {
  if (usdNet.amount === 0) return "0";
  return ratio(pkrPaid, usdNet, RATE_SCALE);
}

/** Deviation of `actual` from `expected` rate in basis points (absolute, rounded down). */
export function rateDeviationBps(expected: string, actual: string): number {
  const e = Number(expected);
  const a = Number(actual);
  if (!Number.isFinite(e) || e <= 0 || !Number.isFinite(a)) return 0;
  return Math.floor((Math.abs(a - e) / e) * 10_000);
}

export interface ReconInput {
  /** Σ net pay (base currency) of every item in the run. */
  runNet: Money;
  /** Per-item net pay (for the rounded expected amounts). */
  itemNets: readonly Money[];
  /** Base currency sent by the funder, and the sender's fees. */
  sent: Money;
  senderFees: Money;
  /** Payout currency credited to the disbursing account, and receiving-bank charges already netted. */
  received: Money;
  receivingFees: Money;
  rate: string;
  /** Payout currency carried over from the previous reconciled run (the disbursing manager's float). */
  openingBalance: Money;
  /** Disbursements actually made (active, not voided). */
  disbursements: readonly { expected: Money; paid: Money; fees: Money }[];
}

export interface ReconLine {
  key:
    | "run_net_usd"
    | "usd_sent"
    | "usd_fees"
    | "usd_converted"
    | "usd_surplus"
    | "opening_balance"
    | "pkr_received"
    | "pkr_receiving_fees"
    | "pkr_at_rate"
    | "funding_surplus"
    | "expected_rounded"
    | "rounding_remainder"
    | "disbursed"
    | "fx_variance"
    | "transfer_fees"
    | "closing_balance";
  label: string;
  amount: Money;
  hint?: string;
}

export interface ReconResult {
  lines: ReconLine[];
  closingBalance: Money;
  roundingRemainder: Money;
  fxVariance: Money;
  fundingSurplus: Money;
  /** Sanity identity: closing == opening + surplus + remainder − variance − fees (always true). */
  identityHolds: boolean;
}

/**
 * Three-way reconciliation (PAY-06): base sent ↔ payout received ↔ Σ disbursed, with every
 * difference broken into named rows. The closing balance is what the disbursing manager
 * should hold; reconciliation is signed off only when the stated balance equals it. Line keys
 * are stable identifiers frozen into sign-off snapshots ("usd_*" = the base side, "pkr_*" = the
 * payout side, kept from the first release); labels name the run's real currencies.
 */
export function reconcile(input: ReconInput): ReconResult {
  const base = input.runNet.currency;
  const payout = input.received.currency;
  const converted = subtract(input.sent, input.senderFees);
  const surplusBase = subtract(converted, input.runNet);
  const atRate = convert(input.runNet, input.rate, payout, "half-up");
  const fundingSurplus = subtract(input.received, atRate);
  const expectedRounded = sum(
    input.itemNets.map((n) => expectedPayout(n, input.rate, payout)),
    payout,
  );
  const roundingRemainder = subtract(atRate, expectedRounded);
  const disbursed = sum(input.disbursements.map((d) => d.paid), payout);
  const expectedOfDisbursed = sum(input.disbursements.map((d) => d.expected), payout);
  const fxVariance = subtract(disbursed, expectedOfDisbursed);
  const transferFees = sum(input.disbursements.map((d) => d.fees), payout);
  const closing = subtract(subtract(add(input.openingBalance, input.received), disbursed), transferFees);

  // Not-yet-disbursed expected amounts are still held (they are part of the closing float).
  const identity = subtract(
    add(add(add(input.openingBalance, fundingSurplus), roundingRemainder), expectedRounded),
    add(add(fxVariance, transferFees), expectedOfDisbursed),
  );
  const whole = isWholeUnitCurrency(payout) ? " (whole units)" : "";

  const lines: ReconLine[] = [
    { key: "run_net_usd", label: `Net payroll (${base})`, amount: input.runNet, hint: "Σ net pay of every employee in the run" },
    { key: "usd_sent", label: `${base} sent by the owner`, amount: input.sent },
    { key: "usd_fees", label: `Sender fees (${base}, company cost)`, amount: input.senderFees },
    { key: "usd_converted", label: `${base} converted`, amount: converted, hint: `${base} sent − sender fees` },
    { key: "usd_surplus", label: `${base} funded beyond net payroll`, amount: surplusBase, hint: `Carried into the ${payout} float at the run rate` },
    { key: "opening_balance", label: `Opening ${payout} float`, amount: input.openingBalance, hint: "Closing balance of the previous reconciled run" },
    { key: "pkr_received", label: `${payout} received (credited)`, amount: input.received },
    { key: "pkr_receiving_fees", label: "Receiving-bank charges (already netted)", amount: input.receivingFees },
    { key: "pkr_at_rate", label: "Net payroll at the run rate", amount: atRate, hint: `Net ${base} × ${input.rate}` },
    { key: "funding_surplus", label: "Funding surplus / (shortfall)", amount: fundingSurplus, hint: `${payout} received − net payroll at the run rate` },
    { key: "expected_rounded", label: `Expected disbursements${whole}`, amount: expectedRounded },
    { key: "rounding_remainder", label: "Rounding remainder", amount: roundingRemainder, hint: "Kept in the float; never added to anyone's pay" },
    { key: "disbursed", label: "Disbursed to employees", amount: disbursed },
    { key: "fx_variance", label: "FX variance (paid − expected)", amount: fxVariance, hint: "Each non-zero variance carries a written explanation" },
    { key: "transfer_fees", label: `Transfer fees paid (${payout}, company cost)`, amount: transferFees },
    { key: "closing_balance", label: `Closing ${payout} float (carry-over)`, amount: closing, hint: "Opening + received − disbursed − transfer fees" },
  ];

  return {
    lines,
    closingBalance: closing,
    roundingRemainder,
    fxVariance,
    fundingSurplus,
    identityHolds: identity.amount === closing.amount,
  };
}

/** "EMP-002-202611", revisions "EMP-002-202611-R1". */
export function payslipNumber(employeeCode: string, periodMonth: string, revision = 0): string {
  const yyyymm = periodMonth.slice(0, 7).replace("-", "");
  return `${employeeCode}-${yyyymm}${revision > 0 ? `-R${revision}` : ""}`;
}

/** Short, human-checkable verification code from the snapshot hash: "7F3A-91C2-0B". */
export function verifyCodeFromHash(sha256Hex: string): string {
  const s = sha256Hex.slice(0, 10).toUpperCase();
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 10)}`;
}

/** Tenths of a day → "1.5". */
export function formatDays(tenths: number | null | undefined): string {
  if (tenths === null || tenths === undefined) return "—";
  const neg = tenths < 0;
  const abs = Math.abs(tenths);
  return `${neg ? "-" : ""}${Math.floor(abs / 10)}.${abs % 10}`;
}

/** "1.5" → 15 (rejects more than one decimal place or negatives). */
export function parseDays(value: string | number): number {
  const s = String(value).trim();
  const m = /^(\d{1,3})(?:\.(\d))?$/.exec(s);
  if (!m) throw new Error(`Invalid day count "${value}" (use halves or tenths, e.g. 1.5)`);
  return Number(m[1]) * 10 + Number(m[2] ?? 0);
}

/** Deterministic JSON (sorted keys) for hashing snapshots. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
    .join(",")}}`;
}


/** Expected next state after each lifecycle command. */
export const RUN_FLOW = ["draft", "in_review", "approved", "funded", "disbursing", "reconciled", "published", "closed"] as const;
export type RunStatus = (typeof RUN_FLOW)[number];

export function statusIndex(s: RunStatus): number {
  return RUN_FLOW.indexOf(s);
}
