import { describe, expect, it } from "vitest";
import {
  CurrencyMismatchError,
  add,
  allocate,
  amountInWords,
  convert,
  formatMoney,
  fromMajor,
  money,
  multiply,
  ratio,
  split,
  subtract,
  sum,
  toMajorString,
} from "@/platform/money";

describe("Money", () => {
  it("parses exact decimal strings into minor units", () => {
    expect(fromMajor("1,000.00", "USD").amount).toBe(100000);
    expect(fromMajor("0.1", "USD").amount).toBe(10);
    expect(fromMajor("-12.34", "PKR").amount).toBe(-1234);
    expect(fromMajor("5", "USD").amount).toBe(500);
    expect(() => fromMajor("1.234", "USD")).toThrow(/decimal places/);
    expect(() => fromMajor("abc", "USD")).toThrow();
  });

  it("refuses non-integer or unsafe minor units", () => {
    expect(() => money(1.5, "USD")).toThrow();
    expect(() => money(Number.MAX_SAFE_INTEGER + 2, "USD")).toThrow();
  });

  it("formats back to exact major strings", () => {
    expect(toMajorString(money(100000, "USD"))).toBe("1000.00");
    expect(toMajorString(money(5, "USD"))).toBe("0.05");
    expect(toMajorString(money(-1234, "PKR"))).toBe("-12.34");
  });

  it("never mixes currencies", () => {
    expect(() => add(money(100, "USD"), money(100, "PKR"))).toThrow(CurrencyMismatchError);
    expect(() => subtract(money(100, "USD"), money(100, "PKR"))).toThrow(CurrencyMismatchError);
    expect(add(money(10, "USD"), money(5, "USD")).amount).toBe(15);
    expect(sum([money(1, "PKR"), money(2, "PKR")], "PKR").amount).toBe(3);
  });

  it("avoids float drift (0.1 + 0.2)", () => {
    expect(add(fromMajor("0.10", "USD"), fromMajor("0.20", "USD")).amount).toBe(30);
  });

  it("multiplies by integers only", () => {
    expect(multiply(money(333, "USD"), 3).amount).toBe(999);
    expect(() => multiply(money(333, "USD"), 1.5)).toThrow();
  });

  it("allocates without losing or inventing a cent", () => {
    const parts = allocate(money(100, "USD"), [1, 1, 1]);
    expect(parts.map((p) => p.amount)).toEqual([34, 33, 33]);
    expect(parts.reduce((a, p) => a + p.amount, 0)).toBe(100);

    const fees = allocate(money(2500, "PKR"), [70, 20, 10]);
    expect(fees.map((p) => p.amount)).toEqual([1750, 500, 250]);

    const odd = allocate(money(1001, "USD"), [3, 3, 3, 1]);
    expect(odd.reduce((a, p) => a + p.amount, 0)).toBe(1001);

    const neg = allocate(money(-100, "USD"), [1, 2]);
    expect(neg.map((p) => p.amount)).toEqual([-33, -67]);
    expect(allocate(money(10, "USD"), [0, 1]).map((p) => p.amount)).toEqual([0, 10]);
    expect(() => allocate(money(10, "USD"), [0, 0])).toThrow();
  });

  it("splits with remainder going to the first parts", () => {
    expect(split(money(1000, "PKR"), 3).map((p) => p.amount)).toEqual([334, 333, 333]);
  });

  it("converts with an explicit decimal rate and banker's rounding by default", () => {
    // $1,000.00 at 279.85 PKR/USD = Rs 279,850.00
    expect(convert(fromMajor("1000", "USD"), "279.85", "PKR").amount).toBe(27985000);
    // 0.005 → half-even rounds to even
    expect(convert(money(1, "USD"), "0.5", "PKR").amount).toBe(0);
    expect(convert(money(3, "USD"), "0.5", "PKR").amount).toBe(2);
    expect(convert(money(1, "USD"), "0.5", "PKR", "half-up").amount).toBe(1);
  });

  it("derives the effective rate from recorded amounts (never typed)", () => {
    const received = fromMajor("2797512.50", "PKR");
    const sent = fromMajor("10000", "USD");
    expect(ratio(received, sent, 6)).toBe("279.751250");
    expect(() => ratio(received, money(0, "USD"))).toThrow();
  });

  it("writes amounts in words for the salary slip", () => {
    expect(amountInWords(fromMajor("1000", "USD"))).toBe("One Thousand US Dollars Only");
    expect(amountInWords(fromMajor("1250.50", "USD"))).toBe("One Thousand Two Hundred Fifty US Dollars and Fifty Cents Only");
    expect(amountInWords(fromMajor("1.01", "USD"))).toBe("One US Dollar and One Cent Only");
    expect(amountInWords(fromMajor("2345678", "USD"))).toBe("Two Million Three Hundred Forty-Five Thousand Six Hundred Seventy-Eight US Dollars Only");
  });

  it("formats with Intl from exact strings", () => {
    expect(formatMoney(fromMajor("1000", "USD"))).toBe("$1,000.00");
    expect(formatMoney(fromMajor("279850", "PKR"), { display: "code" })).toMatch(/PKR\s?279,850\.00/);
  });
});
