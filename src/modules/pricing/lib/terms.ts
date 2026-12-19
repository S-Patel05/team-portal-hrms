/**
 * Proposal-level commercial terms (DOC-STYLE C2): add-ons, support and maintenance, inclusions and exclusions,
 * client-paid costs, the money terms of the agreement and price validity. Pure and CLIENT-SAFE within the
 * pricing module (the editor validates with the same rules as the server). Integer minor units only.
 * Only `src/modules/pricing/**` may import this file (ESLint boundary).
 */
import { isCoreCurrency } from "@/platform/money";
import { CLIENT_COST_CADENCES, COMMERCIAL_UNITS } from "@/modules/exports/commercial-layout";
import { isCalendarDate } from "@/modules/exports/dates";
import { MAX_UNIT_MINOR, type PricingIssue } from "./calc";

export const ADDON_UNITS = ["fixed", "per_month", "per_year", "per_platform", "per_branch", "per_location", "per_user"] as const satisfies readonly (typeof COMMERCIAL_UNITS)[number][];
export const SUPPORT_UNITS = ["fixed", "per_incident", "per_hour", "per_month"] as const satisfies readonly (typeof COMMERCIAL_UNITS)[number][];
export type AddonUnit = (typeof ADDON_UNITS)[number];
export type SupportUnit = (typeof SUPPORT_UNITS)[number];
export type ClientCostCadence = (typeof CLIENT_COST_CADENCES)[number];

export const TERMS_LIMITS = { addons: 30, rates: 20, inclusions: 30, costs: 30 } as const;

export interface AddonInput {
  label: string;
  description: string;
  amountMinor: number;
  unit: AddonUnit;
}
export interface SupportRateInput {
  service: string;
  response: string;
  /** null = quoted per statement of work. */
  rateMinor: number | null;
  unit: SupportUnit;
}
export interface ClientCostInput {
  item: string;
  amountMinor: number | null;
  costNote: string;
  cadence: ClientCostCadence;
}

/** Everything the commercial-terms editor saves, in one revision. */
export interface CommercialTermsInput {
  currency: string;
  note: string;
  paymentDueDays: number | null;
  latePaymentSuspendDays: number | null;
  depositNonRefundable: boolean;
  delayPenaltyPerDayMinor: number | null;
  delayPenaltyCapBp: number | null;
  /** Calendar date ("2026-12-31") or null. */
  pricesValidUntil: string | null;
  addonValidityMonths: number | null;
  freeSupportDays: number | null;
  /** Hundredths of an hour (2 h = 200). */
  freeFixHundredthHours: number | null;
  addons: AddonInput[];
  supportRates: SupportRateInput[];
  included: string[];
  excluded: string[];
  clientCosts: ClientCostInput[];
}

export const EMPTY_TERMS: CommercialTermsInput = {
  currency: "USD",
  note: "",
  paymentDueDays: null,
  latePaymentSuspendDays: null,
  depositNonRefundable: false,
  delayPenaltyPerDayMinor: null,
  delayPenaltyCapBp: null,
  pricesValidUntil: null,
  addonValidityMonths: null,
  freeSupportDays: null,
  freeFixHundredthHours: null,
  addons: [],
  supportRates: [],
  included: [],
  excluded: [],
  clientCosts: [],
};

const money = (v: number | null) => v === null || (Number.isInteger(v) && v >= 0 && v <= MAX_UNIT_MINOR);
const whole = (v: number | null, max: number) => v === null || (Number.isInteger(v) && v >= 1 && v <= max);

/** Validate the commercial terms; returns issues (empty = valid). `field` names match the editor's inputs. */
export function validateTerms(t: CommercialTermsInput): PricingIssue[] {
  const issues: PricingIssue[] = [];
  if (!isCoreCurrency(t.currency)) issues.push({ field: "currency", message: "Choose a supported currency." });
  if (!whole(t.paymentDueDays, 90)) issues.push({ field: "paymentDueDays", message: "Payment terms must be between 1 and 90 days." });
  if (!whole(t.latePaymentSuspendDays, 90)) issues.push({ field: "latePaymentSuspendDays", message: "The late-payment pause must start between 1 and 90 days." });
  if (!money(t.delayPenaltyPerDayMinor) || t.delayPenaltyPerDayMinor === 0) issues.push({ field: "delayPenaltyPerDayMinor", message: "Enter a valid daily delay reduction, or leave it empty." });
  if (t.delayPenaltyCapBp !== null && (!Number.isInteger(t.delayPenaltyCapBp) || t.delayPenaltyCapBp <= 0 || t.delayPenaltyCapBp > 10_000))
    issues.push({ field: "delayPenaltyCapBp", message: "The cap must be above 0% and at most 100%." });
  if (t.delayPenaltyCapBp !== null && t.delayPenaltyPerDayMinor === null) issues.push({ field: "delayPenaltyCapBp", message: "Set the daily reduction before its cap." });
  if (t.pricesValidUntil !== null && !isCalendarDate(t.pricesValidUntil)) issues.push({ field: "pricesValidUntil", message: "Choose a valid date." });
  if (!whole(t.addonValidityMonths, 36)) issues.push({ field: "addonValidityMonths", message: "Add-on prices can hold for 1 to 36 months." });
  if (!whole(t.freeSupportDays, 365)) issues.push({ field: "freeSupportDays", message: "The included support period must be 1 to 365 days." });
  if (t.freeFixHundredthHours !== null && (!Number.isInteger(t.freeFixHundredthHours) || t.freeFixHundredthHours <= 0 || t.freeFixHundredthHours > 4_000))
    issues.push({ field: "freeFixHundredthHours", message: "The free-fix threshold must be above 0 and at most 40 hours." });

  if (t.addons.length > TERMS_LIMITS.addons) issues.push({ field: "addons", message: `Keep it to ${TERMS_LIMITS.addons} add-ons or fewer.` });
  t.addons.forEach((a, i) => {
    if (!a.label.trim()) issues.push({ field: `addons.${i}.label`, message: "Name the add-on." });
    if (!Number.isInteger(a.amountMinor) || a.amountMinor <= 0 || a.amountMinor > MAX_UNIT_MINOR) issues.push({ field: `addons.${i}.amount`, message: "Enter the add-on price." });
    if (!(ADDON_UNITS as readonly string[]).includes(a.unit)) issues.push({ field: `addons.${i}.unit`, message: "Choose how the add-on is charged." });
  });
  if (t.supportRates.length > TERMS_LIMITS.rates) issues.push({ field: "supportRates", message: `Keep it to ${TERMS_LIMITS.rates} support rates or fewer.` });
  t.supportRates.forEach((r, i) => {
    if (!r.service.trim()) issues.push({ field: `supportRates.${i}.service`, message: "Name the service." });
    if (!money(r.rateMinor) || r.rateMinor === 0) issues.push({ field: `supportRates.${i}.rate`, message: "Enter a rate, or leave it empty for \"quoted per statement of work\"." });
    if (!(SUPPORT_UNITS as readonly string[]).includes(r.unit)) issues.push({ field: `supportRates.${i}.unit`, message: "Choose how the service is charged." });
  });
  for (const [field, list] of [
    ["included", t.included],
    ["excluded", t.excluded],
  ] as const) {
    if (list.length > TERMS_LIMITS.inclusions) issues.push({ field, message: `Keep it to ${TERMS_LIMITS.inclusions} items or fewer.` });
    list.forEach((s, i) => {
      if (!s.trim()) issues.push({ field: `${field}.${i}`, message: "Remove empty lines." });
    });
  }
  if (t.clientCosts.length > TERMS_LIMITS.costs) issues.push({ field: "clientCosts", message: `Keep it to ${TERMS_LIMITS.costs} items or fewer.` });
  t.clientCosts.forEach((c, i) => {
    if (!c.item.trim()) issues.push({ field: `clientCosts.${i}.item`, message: "Name the service." });
    if (!money(c.amountMinor)) issues.push({ field: `clientCosts.${i}.amount`, message: "Enter a valid typical cost, or leave it empty." });
    if (c.amountMinor === null && !c.costNote.trim()) issues.push({ field: `clientCosts.${i}.amount`, message: "Give a typical cost or a note such as \"Free\"." });
    if (!(CLIENT_COST_CADENCES as readonly string[]).includes(c.cadence)) issues.push({ field: `clientCosts.${i}.cadence`, message: "Choose how often it is paid." });
  });
  return issues;
}

/** True when nothing would print (the section then shows only option prices and milestones). */
export function termsAreEmpty(t: CommercialTermsInput): boolean {
  return (
    t.paymentDueDays === null &&
    t.latePaymentSuspendDays === null &&
    !t.depositNonRefundable &&
    t.delayPenaltyPerDayMinor === null &&
    t.pricesValidUntil === null &&
    t.addonValidityMonths === null &&
    t.freeSupportDays === null &&
    t.freeFixHundredthHours === null &&
    !t.addons.length &&
    !t.supportRates.length &&
    !t.included.length &&
    !t.excluded.length &&
    !t.clientCosts.length
  );
}
