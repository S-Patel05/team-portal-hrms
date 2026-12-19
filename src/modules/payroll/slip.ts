/**
 * Salary slip snapshot contract (pure, client-safe types). A snapshot freezes EVERY value
 * the slip prints — company block, employee identity, lines, rates, YTD, signatory — so a
 * slip never changes when live data changes (PITFALLS C4). Its SHA-256 (canonical JSON) is
 * stored with the slip and printed as a short verification code.
 */
import type { SlipShowFlags } from "./schema";

export const SLIP_TEMPLATE_VERSION = "slip-v1";

export interface SlipLine {
  code: string;
  label: string;
  /** Minor units of the slip currency. */
  amount: number;
}

export interface SlipSnapshot {
  v: 1;
  templateVersion: string;
  title: string;
  company: { name: string; legalName: string; email: string; phone: string; address: string; website: string };
  payslipNo: string;
  revision: number;
  supersedes: { payslipNo: string; reason: string } | null;
  period: { month: string; label: string; from: string; to: string };
  payDate: string;
  employee: {
    code: string;
    name: string;
    designation: string;
    department: string;
    dateOfJoining: string;
    workLocation: string;
    employmentType: string;
    paymentMode: string;
    bankName: string | null;
    accountMasked: string | null;
  };
  /** The slip currency (the run's base currency). Slips issued before regional settings say "USD". */
  currency: string;
  earnings: SlipLine[];
  deductions: SlipLine[];
  totals: { gross: number; deductions: number; net: number };
  netInWords: string;
  /**
   * The payout transfer, for reference (key kept from the first release, when payouts were PKR).
   * `currency` is the payout currency; absent on older slips, which were all PKR.
   */
  pkr: { amount: number; currency?: string; rate: string; transferredOn: string; reference: string; rail: string } | null;
  /**
   * Corrected slips only: net-pay change (slip currency) against the net the transfer above was
   * made for. The difference is settled separately; the printed transfer stays the ORIGINAL one.
   */
  settlement?: { usdDifference: number; originalNet: number } | null;
  attendance: { workingDays: number; lopDaysTenths: number; paidDaysTenths: number; leaveBalanceTenths: number | null };
  lopFormula: string | null;
  /** Documented proration rule when pay changed, started or ended inside the period (PITFALLS C4). */
  payNote?: string | null;
  ytd: { year: number; gross: number; deductions: number; net: number; tax: number };
  footerNote: string;
  signatory: { name: string; title: string; signatureImage: string | null; stampImage: string | null };
  show: SlipShowFlags;
  issuedAt: string;
}

export const DEFAULT_SHOW: SlipShowFlags = {
  zeroLines: false,
  attendance: true,
  ytd: true,
  pkrReference: true,
  bankDetails: true,
  signature: true,
};

export const DEFAULT_FOOTER_NOTE =
  "This payslip is an official record of compensation for the pay period stated above and may be used as proof of income and employment. Amounts are stated in the slip currency; any transfer in another currency is shown for reference only, as transferred. Verify this document with the payslip number and verification code below.";

export const RAIL_LABELS: Record<string, string> = {
  bank_transfer: "Bank transfer",
  instant: "Instant payment",
  wire: "Wire transfer",
  money_transfer: "Money transfer service",
  cash: "Cash",
  cheque: "Cheque",
  other: "Other",
};

export const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  full_time: "Full Time",
  part_time: "Part Time",
  contract: "Contract",
  intern: "Intern",
};

export const WORK_LOCATION_LABELS: Record<string, string> = { remote: "Remote", office: "Office", hybrid: "Hybrid" };

export const PAYMENT_MODE_LABELS: Record<string, string> = {
  bank_transfer: "Bank Transfer",
  wise: "Wise",
  cash: "Cash",
  cheque: "Cheque",
  other: "Other",
};

/** "2026-11-01" → "November 2026". */
export function periodLabel(periodMonth: string): string {
  const [y, m] = periodMonth.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "2026-01-01" → "01-Jan-2026" (the sample's date style). */
export function slipDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const mon = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  return `${String(d).padStart(2, "0")}-${mon}-${y}`;
}

/** Last day of the month for "YYYY-MM-01". */
export function monthEnd(periodMonth: string): string {
  const [y, m] = periodMonth.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

/** Normalize "2026-11" / "2026-11-15" → "2026-11-01". */
export function toPeriodMonth(value: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(value);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error(`Invalid month "${value}"`);
  return `${m[1]}-${m[2]}-01`;
}
