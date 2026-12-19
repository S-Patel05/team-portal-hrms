/** Client-safe display helpers for payroll/finance screens. */
import { formatMoney, toMajorString, type Money, type MoneyDTO } from "@/platform/money";
import { fmtMoneyCode } from "@/platform/money/display";
import { formatDate } from "@/platform/time/format";

/** "2026-11-30" → "Nov 30, 2026" (house style; date-only values are calendar dates, never shifted by zone). */
export function isoDateLabel(iso: string | null | undefined, opts: { year?: boolean } = {}): string {
  if (!iso) return "—";
  return formatDate(iso, opts.year === false ? "dayMonth" : "short");
}

/** "2026-11-30" → "Mon, Nov 30" (a pay date people read in a sentence). */
export function isoWeekdayLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  return formatDate(iso, "weekday");
}

/** "2026-11" or "2026-11-01" → "Nov 2026" / "November 2026". */
export function monthLabel(value: string, style: "short" | "long" = "short"): string {
  const [y, m] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: style, year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "November 2026" → "November". */
export function monthOnly(periodLabel: string): string {
  return periodLabel.split(" ")[0] ?? periodLabel;
}

export function money2(m: Money | MoneyDTO, display: "symbol" | "code" | "none" = "symbol"): string {
  return formatMoney(m, { display });
}

/** Money with its code, whole units for whole-unit currencies: "INR 281,567" (DIRECTION-V3 §10: money always carries its code). */
export function moneyCode(m: Money | MoneyDTO): string {
  return fmtMoneyCode(m);
}

/** USD with its code: "USD 1,250.00". */
export function dollars(m: Money | MoneyDTO): string {
  return fmtMoneyCode(m);
}

/** Amount for an input field: 1000.5 → "1000.50". */
export function inputAmount(m: Money | MoneyDTO | null | undefined): string {
  return m ? toMajorString(m) : "";
}

export function tenthsLabel(t: number | null | undefined): string {
  if (t === null || t === undefined) return "—";
  return `${Math.floor(t / 10)}.${t % 10}`;
}

/** "1 person" / "18 people". */
export function peopleCount(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

/**
 * A run's state as a plain adjective (DIRECTION-V3 §4.4, §10): no internal words ("Funded",
 * "Disbursing", "Reconciled") on screen. Tones follow the six-tone vocabulary: waiting on a person
 * is golden, a step under way is blue, done is green, closed is grey.
 */
export const RUN_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  in_review: "Waiting for approval",
  approved: "Approved",
  funded: "Money arrived",
  disbursing: "Paying people",
  reconciled: "Ready to publish",
  published: "Slips sent",
  closed: "Closed",
};

export const RUN_STATUS_TONE: Record<string, "neutral" | "info" | "success" | "warning" | "signal" | "muted"> = {
  draft: "neutral",
  in_review: "warning",
  approved: "info",
  funded: "info",
  disbursing: "info",
  reconciled: "info",
  published: "success",
  closed: "muted",
};

/**
 * Payroll rows carry "Legal name (Work name)" when the two differ. Screens show the work name with the
 * face and "Name on slip: {legal}" beneath it (SURFACE-GUIDE §11; legal names on payroll screens only).
 */
export function splitPayrollName(name: string): { work: string; legal: string } {
  const m = /^(.*) \((.*)\)$/.exec(name);
  return m ? { work: m[2], legal: m[1] } : { work: name, legal: name };
}
