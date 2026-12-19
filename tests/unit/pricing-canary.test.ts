import { describe, expect, it } from "vitest";
import { asAudienceView } from "@/platform/audience";
import { PRICE_CANARY_MINOR, PRICE_CANARY_TEXT, expectNoPricingLeak, findPricingLeak } from "../helpers/pricing-canary";
import { formatMoney, money } from "@/platform/money";

describe("pricing canary scaffolding", () => {
  it("detects sentinel text and formatted amounts", () => {
    expect(findPricingLeak(`Total ${formatMoney(money(PRICE_CANARY_MINOR, "USD"))}`)).not.toBeNull();
    expect(findPricingLeak({ note: PRICE_CANARY_TEXT })).not.toBeNull();
    expect(() => expectNoPricingLeak({ effortDays: 12 })).not.toThrow();
    expect(() => expectNoPricingLeak("Price: $7391.73", "pdf")).toThrow(/pdf/);
  });

  it("brands audience views immutably", () => {
    const v = asAudienceView("reviewer", { blocks: [] as string[] });
    expect(Object.isFrozen(v)).toBe(true);
    expect((v as unknown as { audience: string }).audience).toBe("reviewer");
  });
});
