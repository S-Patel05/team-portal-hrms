import { describe, expect, it } from "vitest";
import { EMPTY_TERMS, termsAreEmpty, validateTerms, type CommercialTermsInput } from "./terms";

const full = (over: Partial<CommercialTermsInput> = {}): CommercialTermsInput => ({
  ...EMPTY_TERMS,
  paymentDueDays: 3,
  latePaymentSuspendDays: 7,
  depositNonRefundable: true,
  delayPenaltyPerDayMinor: 15_000,
  delayPenaltyCapBp: 1_500,
  pricesValidUntil: "2026-12-31",
  addonValidityMonths: 12,
  freeSupportDays: 30,
  freeFixHundredthHours: 200,
  addons: [{ label: "HR and payroll", description: "", amountMinor: 640_000, unit: "fixed" }],
  supportRates: [
    { service: "Critical defect", response: "Within 4 hours", rateMinor: 18_000, unit: "per_incident" },
    { service: "Major addition", response: "", rateMinor: null, unit: "fixed" },
  ],
  included: ["Hosting for 12 months"],
  excluded: ["Hardware"],
  clientCosts: [{ item: "SMS gateway", amountMinor: null, costNote: "Usage based", cadence: "usage" }],
  ...over,
});

const fields = (t: CommercialTermsInput) => validateTerms(t).map((i) => i.field);

describe("commercial terms validation (pricing store, DOC-STYLE C2)", () => {
  it("accepts a complete set and an empty one", () => {
    expect(validateTerms(full())).toEqual([]);
    expect(validateTerms(EMPTY_TERMS)).toEqual([]);
    expect(termsAreEmpty(EMPTY_TERMS)).toBe(true);
    expect(termsAreEmpty(full())).toBe(false);
  });

  it("rejects out-of-range days, months, hours and percentages", () => {
    expect(fields(full({ paymentDueDays: 0 }))).toContain("paymentDueDays");
    expect(fields(full({ latePaymentSuspendDays: 400 }))).toContain("latePaymentSuspendDays");
    expect(fields(full({ addonValidityMonths: 1.5 }))).toContain("addonValidityMonths");
    expect(fields(full({ freeSupportDays: Number.NaN }))).toContain("freeSupportDays");
    expect(fields(full({ freeFixHundredthHours: 0 }))).toContain("freeFixHundredthHours");
    expect(fields(full({ delayPenaltyCapBp: 10_001 }))).toContain("delayPenaltyCapBp");
    expect(fields(full({ delayPenaltyPerDayMinor: null, delayPenaltyCapBp: 1_000 }))).toContain("delayPenaltyCapBp");
    expect(fields(full({ delayPenaltyPerDayMinor: 0 }))).toContain("delayPenaltyPerDayMinor");
  });

  it("validity is a real calendar date", () => {
    expect(fields(full({ pricesValidUntil: "2026-02-30" }))).toContain("pricesValidUntil");
    expect(fields(full({ pricesValidUntil: "31/12/2026" }))).toContain("pricesValidUntil");
  });

  it("checks every row of the list tables", () => {
    expect(fields(full({ addons: [{ label: " ", description: "", amountMinor: 0, unit: "fixed" }] }))).toEqual(expect.arrayContaining(["addons.0.label", "addons.0.amount"]));
    expect(fields(full({ addons: [{ label: "X", description: "", amountMinor: 100, unit: "per_incident" as never }] }))).toContain("addons.0.unit");
    expect(fields(full({ supportRates: [{ service: "", response: "", rateMinor: -1, unit: "per_hour" }] }))).toEqual(expect.arrayContaining(["supportRates.0.service", "supportRates.0.rate"]));
    expect(fields(full({ clientCosts: [{ item: "Domain", amountMinor: null, costNote: "", cadence: "yearly" }] }))).toContain("clientCosts.0.amount");
    expect(fields(full({ included: ["ok", "  "] }))).toContain("included.1");
    expect(fields(full({ addons: Array.from({ length: 31 }, () => ({ label: "A", description: "", amountMinor: 100, unit: "fixed" as const })) }))).toContain("addons");
  });

  it("refuses an unsupported currency", () => {
    expect(fields(full({ currency: "XYZ" }))).toContain("currency");
  });
});
