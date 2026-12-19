import { describe, expect, it } from "vitest";
import { carryExpiryDate, carryOverExpiry, cumulativeUnits, firstEligibleMonth, firstNegativeYear, headroomInYear, monthlyPortion, planAccruals, projectOpenYears, yearEndCarry, type PolicyVersion } from "./accrual";

const policy = (over: Partial<PolicyVersion> = {}): PolicyVersion => ({
  id: "p1",
  leaveTypeId: "annual",
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
  accrualMethod: "monthly",
  annualUnits: 28,
  unlimited: false,
  carryOverCapUnits: 10,
  carryOverExpiryMonths: 3,
  prorateJoiners: true,
  ...over,
});

const total = (ps: { units: number }[]) => ps.reduce((s, p) => s + p.units, 0);

describe("monthly accrual (worked example: 14 days = 28 half-days)", () => {
  it("credits 2,2,3,2,2,3,2,2,3,2,2,3 and exactly 28 over a year", () => {
    const portions = Array.from({ length: 12 }, (_, i) => monthlyPortion(28, i + 1));
    expect(portions).toEqual([2, 2, 3, 2, 2, 3, 2, 2, 3, 2, 2, 3]);
    expect(cumulativeUnits(28, 12)).toBe(28);
  });

  it("accrues in advance on the 1st up to the current month", () => {
    const ps = planAccruals([policy()], "2025-06-01", "2026-11-24");
    expect(ps.map((p) => p.period)).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(total(ps)).toBe(25); // floor(28*11/12)
    expect(ps[0].effectiveDate).toBe("2026-01-01");
  });

  it("joiner on the 15th accrues that month; on the 16th from the next month", () => {
    expect(firstEligibleMonth("2026-03-15", 2026)).toBe(3);
    expect(firstEligibleMonth("2026-03-16", 2026)).toBe(4);
    expect(firstEligibleMonth("2026-12-20", 2026)).toBeNull();
    expect(planAccruals([policy()], "2026-03-16", "2026-04-30").map((p) => p.period)).toEqual(["2026-04"]);
  });

  it("is deterministic, so re-planning yields the same periods (idempotent job)", () => {
    expect(planAccruals([policy()], "2026-01-01", "2026-06-30")).toEqual(planAccruals([policy()], "2026-01-01", "2026-06-30"));
  });
});

describe("yearly accrual and proration", () => {
  const sick = policy({ id: "sick", accrualMethod: "yearly", annualUnits: 16, carryOverCapUnits: 0, carryOverExpiryMonths: null });

  it("grants the full entitlement on 1 January", () => {
    const ps = planAccruals([sick], "2024-02-01", "2026-05-10");
    expect(ps).toEqual([{ period: "2026", effectiveDate: "2026-01-01", units: 16, policyId: "sick" }]);
  });

  it("pro-rates a mid-year joiner to the months left (joined 2 March → 10 months of 8 days)", () => {
    const ps = planAccruals([sick], "2026-03-02", "2026-11-24");
    expect(ps).toEqual([{ period: "2026", effectiveDate: "2026-03-01", units: 16 - cumulativeUnits(16, 2), policyId: "sick" }]);
    expect(ps[0].units).toBe(14);
  });

  it("gives the full amount when proration is off (bereavement)", () => {
    const ps = planAccruals([{ ...sick, prorateJoiners: false, annualUnits: 6 }], "2026-09-20", "2026-11-01");
    expect(ps[0]).toMatchObject({ period: "2026", effectiveDate: "2026-10-01", units: 6 });
  });

  it("unlimited and no-accrual policies post nothing", () => {
    expect(planAccruals([policy({ unlimited: true })], "2026-01-01", "2026-12-31")).toEqual([]);
    expect(planAccruals([policy({ accrualMethod: "none" })], "2026-01-01", "2026-12-31")).toEqual([]);
  });
});

describe("policy versions (changes affect future accruals only)", () => {
  it("uses the version in force on the 1st of each month", () => {
    const v1 = policy({ id: "v1", effectiveTo: "2026-06-30", annualUnits: 24 });
    const v2 = policy({ id: "v2", effectiveFrom: "2026-07-01", annualUnits: 36 });
    const ps = planAccruals([v1, v2], "2025-01-01", "2026-12-31");
    expect(ps.filter((p) => p.policyId === "v1").map((p) => p.units)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(ps.filter((p) => p.policyId === "v2").map((p) => p.units)).toEqual([3, 3, 3, 3, 3, 3]);
  });

  it("switching yearly → monthly mid-year does not double-credit", () => {
    const v1 = policy({ id: "v1", accrualMethod: "yearly", effectiveTo: "2026-06-30", annualUnits: 24 });
    const v2 = policy({ id: "v2", effectiveFrom: "2026-07-01", annualUnits: 24 });
    expect(total(planAccruals([v1, v2], "2025-01-01", "2026-12-31"))).toBe(24);
  });

  it("a new type starting mid-year is pro-rated like a joiner", () => {
    const ps = planAccruals([policy({ accrualMethod: "yearly", annualUnits: 24, effectiveFrom: "2026-07-01" })], "2020-01-01", "2026-12-31");
    expect(ps).toEqual([{ period: "2026", effectiveDate: "2026-07-01", units: 12, policyId: "p1" }]);
  });
});

describe("year end and carry-over (worked examples)", () => {
  it("carries at most the cap and closes the rest", () => {
    expect(yearEndCarry(13, 10)).toEqual({ close: -13, carry: 10 });
    expect(yearEndCarry(7, 10)).toEqual({ close: -7, carry: 7 });
    expect(yearEndCarry(5, 0)).toEqual({ close: -5, carry: 0 });
    expect(yearEndCarry(-2, 10)).toEqual({ close: 2, carry: 0 });
  });

  it("expires carried days not used before the expiry date (FIFO)", () => {
    expect(carryExpiryDate(2027, 3)).toBe("2027-04-01");
    expect(carryExpiryDate(2027, null)).toBeNull();
    // 5 days carried, 3 days taken in Q1 → 2 days expire on 1 April.
    expect(carryOverExpiry(10, 6, 20)).toBe(4);
    // Used more than was carried → nothing expires.
    expect(carryOverExpiry(10, 12, 20)).toBe(0);
    // Never expire more than the balance actually left.
    expect(carryOverExpiry(10, 0, 3)).toBe(3);
  });
});

describe("leave-year projection (rule 8)", () => {
  const cap10 = () => 10;

  it("limits next year's bookings to what carries over", () => {
    // 2026: +20 opening; nothing posted for 2027 yet; cap 10.
    const sums = new Map([[2026, 20]]);
    expect(headroomInYear(sums, null, cap10, 2027)).toBe(10);
    expect(headroomInYear(sums, null, cap10, 2026)).toBe(20);
    const withJan = projectOpenYears(sums, null, cap10, new Map([[2027, -20]]));
    expect(withJan.get(2026)).toBe(20);
    expect(withJan.get(2027)).toBe(-10);
    expect(firstNegativeYear(withJan, 2027)).toEqual({ year: 2027, balance: -10 });
  });

  it("protects a next-year booking from later bookings this year", () => {
    // 2026: +20 and −10 (December); 2027: −10 (January booking).
    const sums = new Map([
      [2026, 10],
      [2027, -10],
    ]);
    expect(headroomInYear(sums, null, cap10, 2026)).toBe(0);
    const sums2 = new Map([
      [2026, 20],
      [2027, -10],
    ]);
    expect(headroomInYear(sums2, null, cap10, 2026)).toBe(10);
  });

  it("starts from the closed balance and adds what is posted in the open year", () => {
    // 2026 closed (entries net 0 after close), 2027 has carry 10 + accrual 20 − 5 used.
    const sums = new Map([
      [2026, 0],
      [2027, 25],
    ]);
    expect(projectOpenYears(sums, 2026, cap10)).toEqual(new Map([[2027, 25]]));
    expect(headroomInYear(sums, 2026, cap10, 2027)).toBe(25);
    expect(headroomInYear(sums, 2026, cap10, 2028)).toBe(10);
  });

  it("does not cap when no close will happen (unlimited / no policy)", () => {
    const sums = new Map([[2026, 30]]);
    expect(headroomInYear(sums, null, () => null, 2027)).toBe(30);
  });
});
