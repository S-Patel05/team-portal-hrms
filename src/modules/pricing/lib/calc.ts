/**
 * Pricing arithmetic (pure, CLIENT-SAFE within the pricing module). Integer minor units
 * only; quantities are hundredths; milestones are basis points allocated exactly with
 * `allocate` (largest remainder), so milestone amounts always sum to the tier total.
 * Only `src/modules/pricing/**` may import this file (ESLint boundary).
 */
import { allocate, isCoreCurrency, money, type Currency } from "@/platform/money";

export const MAX_UNIT_MINOR = 100_000_000_000; // 1 billion major units
export const MAX_QUANTITY_HUNDREDTHS = 10_000_000; // 100,000 units
export const FULL_BP = 10_000;

export const LINE_UNITS = ["fixed", "person-day", "month", "licence", "item"] as const;
export type LineUnit = (typeof LINE_UNITS)[number];
export const LINE_UNIT_LABEL: Record<LineUnit, string> = {
  fixed: "Fixed fee",
  "person-day": "Per person-day",
  month: "Per month",
  licence: "Per licence",
  item: "Per item",
};

export interface LineInput {
  kind: "fee" | "discount";
  label: string;
  description: string;
  quantityHundredths: number;
  unit: LineUnit;
  unitMinor: number;
}

export interface MilestoneInput {
  label: string;
  trigger: string;
  percentBp: number;
}

/** round(quantity × unit) with half-up rounding on hundredths; discounts are negative. */
export function lineAmount(l: Pick<LineInput, "kind" | "quantityHundredths" | "unitMinor">): number {
  const raw = (BigInt(l.quantityHundredths) * BigInt(l.unitMinor) * 2n + 100n) / 200n;
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new Error("Line amount out of range");
  return l.kind === "discount" ? -n : n;
}

export function tierTotal(lines: readonly Pick<LineInput, "kind" | "quantityHundredths" | "unitMinor">[]): number {
  return lines.reduce((s, l) => s + lineAmount(l), 0);
}

export function milestoneAmounts(totalMinor: number, currency: Currency, bps: readonly number[]): number[] {
  if (bps.length === 0 || bps.every((b) => b === 0)) return bps.map(() => 0);
  return allocate(money(Math.max(0, totalMinor), currency), bps).map((m) => m.amount);
}

export interface PricingIssue {
  field: string;
  message: string;
}

/** Validate a tier price sheet; returns issues (empty = valid). */
export function validateSheet(input: { currency: string; lines: readonly LineInput[]; milestones: readonly MilestoneInput[] }): PricingIssue[] {
  const issues: PricingIssue[] = [];
  if (!isCoreCurrency(input.currency)) issues.push({ field: "currency", message: "Choose a supported currency." });
  if (input.lines.length === 0) issues.push({ field: "lines", message: "Add at least one line item." });
  if (input.lines.length > 40) issues.push({ field: "lines", message: "Keep it to 40 line items or fewer." });
  input.lines.forEach((l, i) => {
    if (!l.label.trim()) issues.push({ field: `lines.${i}.label`, message: "Describe the line item." });
    if (!Number.isInteger(l.quantityHundredths) || l.quantityHundredths <= 0 || l.quantityHundredths > MAX_QUANTITY_HUNDREDTHS)
      issues.push({ field: `lines.${i}.quantity`, message: "Quantity must be more than zero." });
    if (!Number.isInteger(l.unitMinor) || l.unitMinor < 0 || l.unitMinor > MAX_UNIT_MINOR) issues.push({ field: `lines.${i}.unit`, message: "Enter a valid unit price." });
  });
  if (input.lines.length && issues.length === 0 && tierTotal(input.lines) < 0) issues.push({ field: "lines", message: "Discounts cannot exceed the fees." });
  if (input.milestones.length === 0) issues.push({ field: "milestones", message: "Add at least one payment milestone." });
  if (input.milestones.length > 12) issues.push({ field: "milestones", message: "Keep it to 12 milestones or fewer." });
  input.milestones.forEach((m, i) => {
    if (!m.label.trim()) issues.push({ field: `milestones.${i}.label`, message: "Name the milestone." });
    if (!Number.isInteger(m.percentBp) || m.percentBp <= 0 || m.percentBp > FULL_BP) issues.push({ field: `milestones.${i}.percent`, message: "Each milestone needs a share above 0%." });
  });
  const sum = input.milestones.reduce((s, m) => s + (Number.isInteger(m.percentBp) ? m.percentBp : 0), 0);
  if (input.milestones.length && sum !== FULL_BP) issues.push({ field: "milestones", message: `Milestones add up to ${formatBp(sum)}; they must add up to 100%.` });
  return issues;
}

export function formatBp(bp: number): string {
  const v = bp / 100;
  return `${Number.isInteger(v) ? v : v.toFixed(2).replace(/0$/, "")}%`;
}

/** "42.5" → 4250 hundredths; null when invalid. */
export function parseQuantity(s: string): number | null {
  const n = Number(String(s).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

export function formatQuantity(hundredths: number): string {
  const v = hundredths / 100;
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2)));
}

/** "12,500.50" → 1250050 minor units (2-decimal currencies); null when invalid. */
export function parseMajor(s: string): number | null {
  const clean = String(s).replace(/[,\s$]/g, "").replace(/^Rs/i, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, frac = ""] = clean.replace("-", "").split(".");
  const n = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(n)) return null;
  return clean.startsWith("-") ? -n : n;
}

export function minorToMajorInput(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}${whole}${frac ? `.${String(frac).padStart(2, "0")}` : ""}`;
}

/** "33.33" → 3333 bp; null when invalid. */
export function parsePercent(s: string): number | null {
  const n = Number(String(s).replace("%", "").trim());
  if (!Number.isFinite(n) || n <= 0 || n > 100) return null;
  return Math.round(n * 100);
}

export const DEFAULT_MILESTONES: MilestoneInput[] = [
  { label: "Kick-off", trigger: "On signature", percentBp: 3000 },
  { label: "Build complete", trigger: "On delivery to the test environment", percentBp: 4000 },
  { label: "Go-live", trigger: "On acceptance of the final deliverable", percentBp: 3000 },
];
