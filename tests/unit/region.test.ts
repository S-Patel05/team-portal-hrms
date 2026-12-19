/**
 * Regional settings (company settings): zones and currencies are configuration, never code. A
 * generic single-office company and a cross-border example both resolve cleanly.
 */
import { describe, expect, it } from "vitest";
import { clockZones, DEFAULT_REGION, zonesFromIds, isCrossBorder, officeZones, otherOfficeZone, payoutCurrencyOf, rateLabel, toRegion } from "@/platform/region";
import { amountInWords, isWholeUnitCurrency, money } from "@/platform/money";
import { fmtMoneyCode } from "@/platform/money/display";
import { zoneAbbreviation } from "@/platform/time";
import { cityOf } from "@/components/shell/city";

describe("toRegion", () => {
  it("assumes no zone: UTC until the admin chooses, paying out in USD", () => {
    expect(toRegion(null)).toEqual(DEFAULT_REGION);
    expect(DEFAULT_REGION).toEqual({ timeZones: [], defaultTimezone: "UTC", baseCurrency: "USD", payoutCurrency: null });
    expect(officeZones(DEFAULT_REGION)).toEqual(["UTC"]);
  });
  it("drops invalid zones and codes, and a payout equal to the base", () => {
    expect(toRegion({ timeZones: [{ id: "Mars/Olympus", isDefault: true }], baseCurrency: "XYZ", payoutCurrency: "usd" })).toEqual(DEFAULT_REGION);
  });
  it("keeps a cross-border configuration", () => {
    const r = toRegion({ timeZones: zonesFromIds(["Europe/Berlin", "America/New_York"]), baseCurrency: "USD", payoutCurrency: "EUR" });
    expect(r.defaultTimezone).toBe("Europe/Berlin");
    expect(officeZones(r)).toEqual(["Europe/Berlin", "America/New_York"]);
    expect(isCrossBorder(r)).toBe(true);
    expect(payoutCurrencyOf(r)).toBe("EUR");
    expect(rateLabel(r.baseCurrency, payoutCurrencyOf(r))).toBe("EUR per USD");
  });
});

describe("clock zones", () => {
  const one = toRegion({ timeZones: zonesFromIds(["Europe/London"]) });
  const two = toRegion({ timeZones: zonesFromIds(["Europe/London", "Asia/Kolkata"]) });
  it("shows the viewer's zone first, then the other office", () => {
    expect(clockZones("Asia/Kolkata", two)).toEqual(["Asia/Kolkata", "Europe/London"]);
    expect(clockZones("America/Chicago", two)).toEqual(["America/Chicago", "Europe/London", "Asia/Kolkata"]);
    expect(otherOfficeZone("Europe/London", two)).toBe("Asia/Kolkata");
  });
  it("shows one clock for a one-office company whose people sit in it", () => {
    expect(clockZones("Europe/London", one)).toEqual(["Europe/London"]);
    expect(otherOfficeZone("Europe/London", one)).toBeNull();
  });
  it("names zones generically", () => {
    expect(cityOf("America/New_York")).toBe("New York");
    expect(zoneAbbreviation("Asia/Kolkata")).toBe("IST");
    expect(zoneAbbreviation("America/New_York", new Date("2026-01-15T12:00:00Z"))).toBe("EST");
  });
});

describe("currencies", () => {
  it("spells amounts in each currency's own words", () => {
    expect(amountInWords(money(1_250, "EUR"))).toBe("Twelve Euros and Fifty Cents Only");
    expect(amountInWords(money(100_000, "INR"))).toBe("One Thousand Indian Rupees Only");
  });
  it("drops .00 only for whole-unit currencies", () => {
    expect(isWholeUnitCurrency("PHP")).toBe(true);
    expect(fmtMoneyCode(money(34_837_500, "INR"))).toBe("INR 348,375");
    expect(fmtMoneyCode(money(125_000, "GBP"))).toBe("GBP 1,250.00");
  });
});
