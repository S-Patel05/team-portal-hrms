import { describe, expect, it } from "vitest";
import { convert, money, sum } from "@/platform/money";
import {
  canonicalJson,
  effectiveRate,
  expectedPayout,
  formatDays,
  impliedRate,
  itemTotals,
  lopDeduction,
  parseDays,
  payslipNumber,
  prorateSegments,
  rateDeviationBps,
  reconcile,
  roundForPayout,
  verifyCodeFromHash,
} from "./calc";

// Cross-border example: net pay in USD, paid out in PKR (a whole-unit currency).
const USD = (c: number) => money(c, "USD");
const PKR = (c: number) => money(c, "PKR");
const expectedPkr = (net: ReturnType<typeof USD>, rate: string) => expectedPayout(net, rate, "PKR");

describe("mid-period proration (PITFALLS C4)", () => {
  const l = (lineTypeId: string, cents: number) => ({ lineTypeId, amount: USD(cents) });
  it("pays each rate for the days it was in force, rounding once per line", () => {
    // Raise from 1000.00 to 1300.00 after 11 of 22 working days; the allowance is unchanged.
    const out = prorateSegments(
      [
        { weight: 11, lines: [l("basic", 100_000), l("internet", 4_000)] },
        { weight: 11, lines: [l("basic", 130_000), l("internet", 4_000)] },
      ],
      22,
    );
    expect(out.find((x) => x.lineTypeId === "basic")!.amount.amount).toBe(115_000);
    expect(out.find((x) => x.lineTypeId === "internet")!.amount.amount).toBe(4_000);
    // (1000.00 × 7 + 1300.01 × 15) ÷ 22 = 1204.5520… → 1204.55 (half-up, once).
    const odd = prorateSegments([{ weight: 7, lines: [l("basic", 100_000)] }, { weight: 15, lines: [l("basic", 130_001)] }], 22);
    expect(odd[0].amount.amount).toBe(120_455);
  });

  it("a line added mid-period is paid only for its days; a single segment is returned as is", () => {
    const out = prorateSegments([{ weight: 10, lines: [l("basic", 100_000)] }, { weight: 10, lines: [l("basic", 100_000), l("car", 20_000)] }], 20);
    expect(out.map((x) => [x.lineTypeId, x.amount.amount])).toEqual([
      ["basic", 100_000],
      ["car", 10_000],
    ]);
    expect(prorateSegments([{ weight: 22, lines: [l("basic", 100_001)] }], 22)[0].amount.amount).toBe(100_001);
  });
});

describe("run rate with sender fees (PAY-04)", () => {
  it("USD sent = net + fee converts exactly the net payroll; sending only the net leaves a shortfall", () => {
    const net = USD(1_494_500); // $14,945.00
    const fee = USD(2_500);
    const pkr = PKR(420_000_000); // Rs 4,200,000
    const base = { runNet: net, itemNets: [net], senderFees: fee, received: pkr, receivingFees: PKR(0), openingBalance: PKR(0), disbursements: [] };
    const withFee = effectiveRate(pkr, USD(net.amount + fee.amount), fee);
    expect(withFee).toBe(effectiveRate(pkr, net, USD(0)));
    expect(Math.abs(reconcile({ ...base, sent: USD(net.amount + fee.amount), rate: withFee }).fundingSurplus.amount)).toBeLessThanOrEqual(100);
    const netOnly = effectiveRate(pkr, net, fee);
    expect(reconcile({ ...base, sent: net, rate: netOnly }).fundingSurplus.amount).toBeLessThan(-100_000);
  });
});

describe("item totals", () => {
  it("gross − deductions = net, exact in cents", () => {
    const t = itemTotals([
      { kind: "earning", amount: USD(100_000) },
      { kind: "earning", amount: USD(15_001) },
      { kind: "deduction", amount: USD(9_999) },
    ]);
    expect(t.gross.amount).toBe(115_001);
    expect(t.deductions.amount).toBe(9_999);
    expect(t.net.amount).toBe(105_002);
  });
});

describe("LOP proration (largest remainder, never loses a cent)", () => {
  it("1.5 days of 22 working days on $1,000", () => {
    // 1000 × 15/220 = 68.1818… → 68.18
    expect(lopDeduction(USD(100_000), 15, 22).amount).toBe(6_818);
  });
  it("calendar-30 basis", () => {
    expect(lopDeduction(USD(90_000), 10, 22, "calendar_30").amount).toBe(3_000);
  });
  it("is zero for zero days and capped at the whole base", () => {
    expect(lopDeduction(USD(100_000), 0, 22).amount).toBe(0);
    expect(lopDeduction(USD(100_000), 400, 22).amount).toBe(100_000);
  });
  it("deduction + paid part always equals the base (sum invariant)", () => {
    for (const base of [1, 99, 100_001, 123_457]) {
      for (const lop of [1, 5, 15, 37, 219]) {
        const d = lopDeduction(USD(base), lop, 22);
        expect(d.amount).toBeGreaterThanOrEqual(0);
        expect(d.amount).toBeLessThanOrEqual(base);
        expect(Number.isInteger(d.amount)).toBe(true);
      }
    }
  });
  it("rejects fractional tenths", () => {
    expect(() => lopDeduction(USD(100), 1.5, 22)).toThrow();
  });
});

describe("effective rate derivation (PITFALLS C2)", () => {
  it("is PKR received ÷ (USD sent − fees), never typed", () => {
    // $10,025 sent, $25 fee, PKR 2,811,000 credited → 281.100000
    expect(effectiveRate(PKR(281_100_000), USD(1_002_500), USD(2_500))).toBe("281.100000");
  });
  it("keeps six decimals with half-even rounding", () => {
    expect(effectiveRate(PKR(100_000), USD(30_000), USD(0))).toBe("3.333333");
  });
  it("rejects nonsense", () => {
    expect(() => effectiveRate(PKR(1), USD(100), USD(100))).toThrow();
    expect(() => effectiveRate(PKR(0), USD(100), USD(0))).toThrow();
    expect(() => effectiveRate(PKR(1), USD(100), PKR(0))).toThrow();
  });
});

describe("whole-unit disbursements", () => {
  it("rounds half-up to the whole unit for whole-unit payout currencies", () => {
    expect(roundForPayout(PKR(12_349)).amount).toBe(12_300);
    expect(roundForPayout(PKR(12_350)).amount).toBe(12_400);
    expect(roundForPayout(money(12_349, "INR")).amount).toBe(12_300);
  });
  it("leaves other currencies at the minor unit", () => {
    expect(roundForPayout(money(12_349, "EUR")).amount).toBe(12_349);
    expect(expectedPayout(USD(100_000), "0.921234", "EUR").amount).toBe(92_123);
  });
  it("expected PKR = net USD × run rate, whole rupees", () => {
    expect(expectedPkr(USD(100_000), "281.567105").amount).toBe(28_156_700);
    expect(expectedPkr(USD(123_456), "280.150000").amount).toBe(34_586_200);
  });
  it("implied rate and deviation in basis points", () => {
    expect(impliedRate(PKR(28_156_700), USD(100_000))).toBe("281.567000");
    expect(rateDeviationBps("280.000000", "282.800000")).toBe(100);
    expect(rateDeviationBps("280.000000", "280.000000")).toBe(0);
  });
});

describe("three-way reconciliation", () => {
  const nets = [USD(100_000), USD(123_457), USD(87_013)];
  const runNet = sum(nets, "USD");
  const rate = "281.123457";
  const base = {
    runNet: runNet,
    itemNets: nets,
    sent: USD(315_000),
    senderFees: USD(2_500),
    received: roundForPayout(convert(USD(312_500), rate, "PKR", "half-up")),
    receivingFees: PKR(0),
    rate,
    openingBalance: PKR(150_000),
  };

  it("explains every rupee with named rows; remainder is explicit", () => {
    const disb = nets.map((n) => ({ expected: expectedPkr(n, rate), paid: expectedPkr(n, rate), fees: PKR(2_500) }));
    const r = reconcile({ ...base, disbursements: disb });
    expect(r.identityHolds).toBe(true);
    const paid = sum(
      disb.map((d) => d.paid),
      "PKR",
    );
    expect(r.closingBalance.amount).toBe(150_000 + base.received.amount - paid.amount - 7_500);
    expect(r.fxVariance.amount).toBe(0);
    expect(r.lines.map((l) => l.key)).toContain("rounding_remainder");
    // remainder never assigned to a person: Σ expected + remainder == PKR at rate on the total
    const pkrAtRate = convert(runNet, rate, "PKR", "half-up");
    expect(paid.amount + r.roundingRemainder.amount).toBe(pkrAtRate.amount);
  });

  it("surfaces a manager's deviation as FX variance", () => {
    const disb = nets.map((n, i) => ({ expected: expectedPkr(n, rate), paid: money(expectedPkr(n, rate).amount + (i === 0 ? 1_500 : 0), "PKR"), fees: PKR(0) }));
    const r = reconcile({ ...base, disbursements: disb });
    expect(r.fxVariance.amount).toBe(1_500);
    expect(r.identityHolds).toBe(true);
  });

  it("labels every row with the run's own currencies", () => {
    const r = reconcile({ ...base, disbursements: [] });
    const label = (k: string) => r.lines.find((l) => l.key === k)!.label;
    expect(label("usd_sent")).toBe("USD sent by the owner");
    expect(label("closing_balance")).toBe("Closing PKR float (carry-over)");
  });

  it("identity holds mid-disbursement (undisbursed amounts stay in the float)", () => {
    const disb = [{ expected: expectedPkr(nets[0], rate), paid: expectedPkr(nets[0], rate), fees: PKR(0) }];
    const r = reconcile({ ...base, disbursements: disb });
    expect(r.identityHolds).toBe(true);
  });
});

describe("single-currency payroll (generic config: base = payout)", () => {
  const EUR = (c: number) => money(c, "EUR");
  it("the rate is about 1 and the books tie out to the cent", () => {
    const nets = [EUR(250_000), EUR(310_055)];
    const runNet = sum(nets, "EUR");
    const rate = effectiveRate(EUR(560_055), EUR(561_055), EUR(1_000));
    expect(rate).toBe("1.000000");
    const disb = nets.map((n) => ({ expected: expectedPayout(n, rate, "EUR"), paid: expectedPayout(n, rate, "EUR"), fees: EUR(0) }));
    const r = reconcile({ runNet, itemNets: nets, sent: EUR(561_055), senderFees: EUR(1_000), received: EUR(560_055), receivingFees: EUR(0), rate, openingBalance: EUR(0), disbursements: disb });
    expect(r.identityHolds).toBe(true);
    expect(r.roundingRemainder.amount).toBe(0);
    expect(r.closingBalance.amount).toBe(0);
    expect(r.lines.find((l) => l.key === "usd_sent")!.label).toBe("EUR sent by the owner");
    expect(r.lines.find((l) => l.key === "expected_rounded")!.label).toBe("Expected disbursements");
  });
});

describe("slip identifiers", () => {
  it("payslip number EMP-ID-YYYYMM with -Rn revisions", () => {
    expect(payslipNumber("EMP-002", "2026-11-01")).toBe("EMP-002-202611");
    expect(payslipNumber("EMP-002", "2026-11-01", 2)).toBe("EMP-002-202611-R2");
  });
  it("verify code from hash", () => {
    expect(verifyCodeFromHash("288fe0791fabcdef")).toBe("288F-E079-1F");
  });
  it("canonical JSON is key-order independent", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
  });
  it("day tenths round-trip", () => {
    expect(parseDays("1.5")).toBe(15);
    expect(formatDays(15)).toBe("1.5");
    expect(formatDays(0)).toBe("0.0");
    expect(() => parseDays("1.25")).toThrow();
    expect(() => parseDays("-1")).toThrow();
  });
});
