import { describe, expect, it } from "vitest";
import { findPriceText } from "@/modules/proposals/model";
import { pricingNeedleStrings } from "@/modules/exports/model";
import { stripAmounts } from "@/platform/email/templates";

describe("price scanners cover every supported currency", () => {
  it.each(["₹45,000 for the build", "KSh 12,000 a month", "R$ 900 setup", "SGD 1,200", "1,200 euros", "₦250,000"])("flags %s", (t) => {
    expect(findPriceText(t)).not.toBeNull();
  });
  it("does not read a language version as a price", () => {
    expect(findPriceText("Runs on PHP 8 with MySQL")).toBeNull();
  });
  it("canary needles include the currency's own symbol", () => {
    expect(pricingNeedleStrings([{ minor: 4_500_000, currency: "INR" }])).toContain("₹45,000");
    expect(pricingNeedleStrings([{ minor: 120_000, currency: "EUR" }])).toContain("€1,200");
  });
  it("email subjects lose amounts in any currency", () => {
    expect(stripAmounts("Invoice ₹45,000 approved")).not.toMatch(/45/);
  });
});
