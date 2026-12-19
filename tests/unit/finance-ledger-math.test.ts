/** Pure cash-book maths (FINX-02..09): conversion, effective rates, aging, retainer periods, statements, matching, runway. */
import { describe, expect, it } from "vitest";
import { money } from "@/platform/money";
import {
  addMonths,
  agingBucket,
  agingTotals,
  effectiveRate,
  invoiceBalance,
  invoiceState,
  isPerUsdRate,
  matchStatement,
  monthlyValue,
  monthRange,
  nextRetainerPeriod,
  parseAmountMinor,
  parseStatementCsv,
  parseStatementDate,
  retainerPeriodsDue,
  runwayMonths,
  statementFingerprint,
  toUsd,
} from "@/modules/finance/ledger-math";
import { toCsv, text, num } from "@/modules/finance/fx";

describe("currency to USD", () => {
  it("converts minor units exactly with half-even rounding", () => {
    expect(toUsd(money(28_000_000, "PKR"), "280").amount).toBe(10_000_000 / 100);
    expect(toUsd(money(27_870, "PKR"), "278.70")).toEqual(money(100, "USD"));
    expect(toUsd(money(100, "EUR"), "0.92").amount).toBe(109); // EUR 1.00 at 0.92 per USD = USD 1.087 → 1.09
    expect(toUsd(money(12_345, "USD"), "999")).toEqual(money(12_345, "USD"));
  });

  it("validates rates", () => {
    expect(isPerUsdRate("278.70")).toBe(true);
    expect(isPerUsdRate("0")).toBe(false);
    expect(isPerUsdRate("-1")).toBe(false);
    expect(isPerUsdRate("abc")).toBe(false);
  });

  it("derives a transfer's effective rate from what arrived, fee included", () => {
    expect(effectiveRate(money(100_000, "USD"), money(2_500, "USD"), money(27_735_000, "PKR"))).toBe("270.585366");
    expect(() => effectiveRate(money(1, "USD"), money(1, "PKR"), money(1, "PKR"))).toThrow();
  });
});

describe("receivables aging", () => {
  it("buckets by days past due", () => {
    expect(agingBucket("2026-11-30", "2026-11-25")).toBe("current");
    expect(agingBucket("2026-11-25", "2026-11-25")).toBe("current");
    expect(agingBucket("2026-11-24", "2026-11-25")).toBe("1-30");
    expect(agingBucket("2026-10-16", "2026-11-25")).toBe("31-60");
    expect(agingBucket("2026-09-16", "2026-11-25")).toBe("61-90");
    expect(agingBucket("2026-08-01", "2026-11-25")).toBe("90+");
  });

  it("balances, states and totals agree", () => {
    const i = { amountMinor: 1_200_000, paidMinor: 600_000, writtenOffMinor: 0 };
    expect(invoiceBalance(i)).toBe(600_000);
    expect(invoiceState({ ...i, status: "open", dueOn: "2026-12-01" }, "2026-11-25")).toBe("partly_paid");
    expect(invoiceState({ ...i, status: "open", dueOn: "2026-11-01" }, "2026-11-25")).toBe("overdue");
    expect(invoiceState({ amountMinor: 100, paidMinor: 100, writtenOffMinor: 0, status: "open", dueOn: "2026-11-01" }, "2026-11-25")).toBe("paid");
    expect(invoiceState({ amountMinor: 100, paidMinor: 0, writtenOffMinor: 100, status: "written_off", dueOn: "2026-11-01" }, "2026-11-25")).toBe("written_off");
    const totals = agingTotals(
      [
        { ...i, status: "open", dueOn: "2026-09-16" },
        { amountMinor: 500, paidMinor: 0, writtenOffMinor: 0, status: "open", dueOn: "2026-12-01" },
        { amountMinor: 999, paidMinor: 0, writtenOffMinor: 0, status: "void", dueOn: "2026-01-01" },
      ],
      "2026-11-25",
    );
    expect(totals).toEqual({ current: 500, "1-30": 0, "31-60": 0, "61-90": 600_000, "90+": 0 });
  });
});

describe("retainer periods", () => {
  it("lists every started period up to the end date, clamping month ends", () => {
    expect(retainerPeriodsDue({ startOn: "2026-01-31", endOn: null, cadence: "monthly" }, "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(retainerPeriodsDue({ startOn: "2026-01-01", endOn: "2026-06-30", cadence: "quarterly" }, "2026-12-31")).toEqual(["2026-01-01", "2026-04-01"]);
    expect(retainerPeriodsDue({ startOn: "2026-12-01", endOn: null, cadence: "annual" }, "2026-11-30")).toEqual([]);
    expect(nextRetainerPeriod({ startOn: "2026-01-01", endOn: "2026-12-31", cadence: "monthly" }, "2026-11-25")).toBe("2026-12-01");
    expect(nextRetainerPeriod({ startOn: "2026-01-01", endOn: "2026-11-30", cadence: "monthly" }, "2026-11-25")).toBeNull();
    expect(monthlyValue(1_200_000, "annual")).toBe(100_000);
    expect(addMonths("2024-02-29", 12)).toBe("2025-02-28");
    expect(monthRange("2026-02", 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
  });
});

describe("bank statement CSV", () => {
  it("parses signed amounts, debit/credit columns, quotes and three date styles", () => {
    expect(parseAmountMinor("(1,234.50)")).toBe(-123_450);
    expect(parseAmountMinor("Rs 2,000")).toBe(200_000);
    expect(parseAmountMinor("12.345")).toBeNull();
    expect(parseStatementDate("25/11/2026", true)).toBe("2026-11-25");
    expect(parseStatementDate("11/25/2026", false)).toBe("2026-11-25");
    expect(parseStatementDate("31/02/2026", true)).toBeNull();
    expect(parseStatementDate("05-Nov-26", true)).toBe("2026-11-05");
    const a = parseStatementCsv('Date,Narration,Debit,Credit,Ref\n25/11/2026,"Salary, Nov",185000.00,,A1\n26/11/2026,Profit,,4120.00,A2\nbad,row,1,,', { dayFirst: true });
    expect(a.lines).toEqual([
      { postedOn: "2026-11-25", description: "Salary, Nov", amountMinor: -18_500_000, reference: "A1" },
      { postedOn: "2026-11-26", description: "Profit", amountMinor: 412_000, reference: "A2" },
    ]);
    expect(a.errors).toHaveLength(1);
    expect(parseStatementCsv("x,y\n1,2", { dayFirst: false }).errors[0].message).toMatch(/header needs/);
  });

  it("fingerprints identical lines identically", () => {
    const l = { postedOn: "2026-11-01", description: "FIGMA  Pro", amountMinor: -4500, reference: null };
    expect(statementFingerprint(l)).toBe(statementFingerprint({ ...l, description: "figma pro" }));
  });

  it("matches on exact amount within five days, closest date first, each entry once", () => {
    const lines = [
      { postedOn: "2026-11-10", description: "FIGMA", amountMinor: -4500, reference: null },
      { postedOn: "2026-11-11", description: "FIGMA", amountMinor: -4500, reference: null },
      { postedOn: "2026-11-30", description: "LATE", amountMinor: -4500, reference: null },
    ];
    const book = [
      { id: "a", occurredOn: "2026-11-09", amountMinor: -4500, description: "Figma" },
      { id: "b", occurredOn: "2026-11-11", amountMinor: -4500, description: "Figma" },
      { id: "c", occurredOn: "2026-11-11", amountMinor: 4500, description: "Refund" },
    ];
    const m = matchStatement(lines, book);
    expect(m.get(0)).toBe("a");
    expect(m.get(1)).toBe("b");
    expect(m.has(2)).toBe(false);
  });
});

describe("runway and exports", () => {
  it("is cash over average monthly burn, or null when not burning", () => {
    expect(runwayMonths(9_000_000, [{ inUsd: 0, outUsd: 300_000 }, { inUsd: 100_000, outUsd: 400_000 }])).toBe(30);
    expect(runwayMonths(1, [{ inUsd: 500, outUsd: 100 }])).toBeNull();
  });

  it("neutralises formula injection in every text cell", () => {
    const csv = toCsv(["=Header"], [[text("=1+1")], [text("+SUM(A1)")], [text("-2")], [text("@x")], [num(-5)]]);
    expect(csv).toContain("'=Header");
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("'+SUM(A1)");
    expect(csv).toContain("'-2");
    expect(csv).toContain("'@x");
    expect(csv).toMatch(/\r\n-5\r\n$/);
  });
});
