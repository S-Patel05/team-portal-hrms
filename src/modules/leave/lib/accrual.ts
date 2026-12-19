/**
 * Accrual and year-end rules (pure; PITFALLS E2). Documented decisions, each covered by a
 * worked-example test in `accrual.test.ts`:
 *
 * 1. Leave year = calendar year (1 Jan – 31 Dec), dates in the company's primary zone (company settings).
 * 2. Monthly accrual is credited in advance on the 1st of each month. To stay in whole
 *    half-day units without drift, the amount credited for month m is
 *    floor(A·m/12) − floor(A·(m−1)/12), where A is the yearly entitlement in half-days.
 *    Twelve months therefore always add up to exactly A (14 days → 28 units:
 *    2,2,3,2,2,3,2,2,3,2,2,3).
 * 3. Yearly accrual credits the full entitlement on 1 January.
 * 4. Joiners: a month counts if the employee joined on or before the 15th; otherwise
 *    accrual starts the following month. With `prorateJoiners`, a yearly policy credits
 *    floor(A·12/12) − floor(A·(m₀−1)/12) on the first eligible month m₀ (the sum of the
 *    monthly amounts they would have earned for the rest of the year). Without it, the
 *    full entitlement is credited in the first eligible month.
 * 5. The same rule applies to a policy (or a new policy version) that starts mid-year:
 *    changes affect future accruals only.
 * 6. Year end (run on/after 1 Jan of Y+1): the balance dated within Y is closed with a
 *    `year_end_close` entry, and min(max(balance, 0), cap) is credited as `carry_over`.
 * 7. Carried-over days are used first (FIFO). If the policy sets an expiry of N months,
 *    whatever carried-over amount is still unused on the 1st of month N+1 expires. Only
 *    leave taken for days in that year counts as using carried days.
 * 8. Balance checks are per leave year: days in a later year can only use what will carry
 *    over (min(balance, cap)) plus what is already posted for that year
 *    (`projectOpenYears`), so booking January in December cannot bypass the cap.
 * 9. A year is closed only once no request with days in it is still pending: the close
 *    then settles every decision inside the year it belongs to.
 */
import type { AccrualMethod } from "../schema";

export interface PolicyVersion {
  id: string;
  leaveTypeId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  accrualMethod: AccrualMethod;
  annualUnits: number;
  unlimited: boolean;
  carryOverCapUnits: number;
  carryOverExpiryMonths: number | null;
  prorateJoiners: boolean;
}

export interface AccrualPosting {
  period: string; // "2026-11" (monthly) or "2026" (yearly)
  effectiveDate: string; // first day of the period month
  units: number;
  policyId: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function cumulativeUnits(annualUnits: number, month: number): number {
  return Math.floor((annualUnits * month) / 12);
}

export function monthlyPortion(annualUnits: number, month: number): number {
  return cumulativeUnits(annualUnits, month) - cumulativeUnits(annualUnits, month - 1);
}

/** First month (1-12) of `year` the employee is eligible for, or null if not in that year. */
export function firstEligibleMonth(startDate: string, year: number): number | null {
  const y = Number(startDate.slice(0, 4));
  const m = Number(startDate.slice(5, 7));
  const d = Number(startDate.slice(8, 10));
  if (y < year) return 1;
  if (y > year) return null;
  if (d <= 15) return m;
  return m === 12 ? null : m + 1;
}

/** The policy version in force on a date. */
export function versionOn(versions: readonly PolicyVersion[], date: string): PolicyVersion | null {
  return versions.find((v) => v.effectiveFrom <= date && (v.effectiveTo === null || v.effectiveTo >= date)) ?? null;
}

/**
 * Every accrual posting an employee should have for one leave type, up to and including
 * the month containing `asOf`. Postings are keyed by period so the job is idempotent.
 */
export function planAccruals(versions: readonly PolicyVersion[], joinDate: string, asOf: string): AccrualPosting[] {
  if (versions.length === 0) return [];
  const sorted = [...versions].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  const firstYear = Math.max(Number(sorted[0].effectiveFrom.slice(0, 4)), Number(joinDate.slice(0, 4)));
  const asOfYear = Number(asOf.slice(0, 4));
  const asOfMonth = Number(asOf.slice(5, 7));
  const out: AccrualPosting[] = [];

  for (let year = firstYear; year <= asOfYear; year++) {
    const lastMonth = year === asOfYear ? asOfMonth : 12;
    const joinMonth = firstEligibleMonth(joinDate, year);
    if (joinMonth === null) continue;

    let creditedThisYear = 0;
    let yearlyDone = false;
    for (let month = 1; month <= lastMonth; month++) {
      const first = `${year}-${pad(month)}-01`;
      const v = versionOn(sorted, first) ?? versionOn(sorted, `${year}-${pad(month)}-15`);
      if (!v || v.unlimited || v.annualUnits <= 0 || v.accrualMethod === "none") continue;
      const policyStartMonth = firstEligibleMonth(v.effectiveFrom, year);
      const eligibleFrom = Math.max(joinMonth, policyStartMonth ?? 13);
      if (month < eligibleFrom) continue;

      if (v.accrualMethod === "monthly") {
        // A yearly credit already covered this whole year (method switched mid-year).
        if (yearlyDone) continue;
        const units = monthlyPortion(v.annualUnits, month);
        if (units > 0) {
          out.push({ period: `${year}-${pad(month)}`, effectiveDate: first, units, policyId: v.id });
          creditedThisYear += units;
        }
      } else if (!yearlyDone) {
        // Yearly: one credit in the first eligible month of the year, less anything a
        // monthly version already credited this year.
        yearlyDone = true;
        const full = eligibleFrom === 1 || !v.prorateJoiners ? v.annualUnits : v.annualUnits - cumulativeUnits(v.annualUnits, eligibleFrom - 1);
        const units = Math.max(full - creditedThisYear, 0);
        if (units > 0) out.push({ period: `${year}`, effectiveDate: first, units, policyId: v.id });
      }
    }
  }
  return out;
}

/** Year-end close and carry (rule 6). Returns the two postings' units (close ≤ 0, carry ≥ 0). */
export function yearEndCarry(balanceAtYearEnd: number, capUnits: number): { close: number; carry: number } {
  const carry = Math.min(Math.max(balanceAtYearEnd, 0), Math.max(capUnits, 0));
  return { close: -balanceAtYearEnd, carry };
}

/** Carried-over units that expire (rule 7): carried minus what was used before expiry, never below 0. */
export function carryOverExpiry(carriedIn: number, usedBeforeExpiry: number, balanceAtExpiry: number): number {
  const unused = Math.max(carriedIn - Math.max(usedBeforeExpiry, 0), 0);
  return Math.min(unused, Math.max(balanceAtExpiry, 0));
}

/** The date carried-over units expire for `year` (1st of month expiryMonths+1), or null. */
export function carryExpiryDate(year: number, expiryMonths: number | null): string | null {
  if (expiryMonths === null || expiryMonths <= 0 || expiryMonths >= 12) return null;
  return `${year}-${pad(expiryMonths + 1)}-01`;
}

/**
 * Leave-year projection (rule 8, review fix). The ledger is one all-time sum, but a year's
 * leftover is capped when that year closes (rule 6). So days booked in a later year can
 * only use what will actually carry over: min(balance at the end of the earlier year, cap)
 * plus whatever is already posted in that later year. `sumsByYear` is SUM(units) grouped
 * by the year of the effective date; `lastClosedYear` is the last year with a posted close
 * (entries up to it sum to what is left after the close); `capFor(Y)` is the carry cap
 * applied when closing Y-1 into Y (null = no close, e.g. unlimited). `extra` adds
 * not-yet-posted units per year (a request being evaluated). Returns the projected
 * balance at the end of every open year, oldest first.
 */
export function projectOpenYears(
  sumsByYear: ReadonlyMap<number, number>,
  lastClosedYear: number | null,
  capFor: (year: number) => number | null,
  extra: ReadonlyMap<number, number> = new Map(),
): Map<number, number> {
  const years = [...new Set([...sumsByYear.keys(), ...extra.keys()])].sort((a, b) => a - b);
  const out = new Map<number, number>();
  if (years.length === 0) return out;
  let running = 0;
  for (const y of years) if (lastClosedYear !== null && y <= lastClosedYear) running += (sumsByYear.get(y) ?? 0) + (extra.get(y) ?? 0);
  const first = lastClosedYear !== null ? lastClosedYear + 1 : years[0];
  const last = years[years.length - 1];
  for (let y = first; y <= last; y++) {
    running += (sumsByYear.get(y) ?? 0) + (extra.get(y) ?? 0);
    out.set(y, running);
    if (y < last) {
      const cap = capFor(y + 1);
      if (cap !== null) running = Math.min(Math.max(running, 0), Math.max(cap, 0));
    }
  }
  return out;
}

/** The first open year at or after `fromYear` whose projected balance is below zero, or null. */
export function firstNegativeYear(projection: ReadonlyMap<number, number>, fromYear: number): { year: number; balance: number } | null {
  for (const [year, balance] of [...projection].sort((a, b) => a[0] - b[0])) {
    if (year >= fromYear && balance < 0) return { year, balance };
  }
  return null;
}

/**
 * Most units that can still be booked in `year` without any open year (from `year` on)
 * going below zero, given the projection inputs. Whole half-day units.
 */
export function headroomInYear(
  sumsByYear: ReadonlyMap<number, number>,
  lastClosedYear: number | null,
  capFor: (year: number) => number | null,
  year: number,
  extra: ReadonlyMap<number, number> = new Map(),
): number {
  const ok = (x: number) => {
    const e = new Map(extra);
    e.set(year, (e.get(year) ?? 0) - x);
    return firstNegativeYear(projectOpenYears(sumsByYear, lastClosedYear, capFor, e), year) === null;
  };
  if (!ok(0)) return 0;
  let lo = 0;
  let hi = 1;
  while (ok(hi) && hi < 1 << 20) {
    lo = hi;
    hi *= 2;
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
