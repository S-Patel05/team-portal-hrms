import { describe, expect, it } from "vitest";
import { money } from "@/platform/money";
import { convertExpense, inverseRate, neutralizeFormula, num, text, day, toCsv } from "./fx";

describe("expense conversion at the entry rate", () => {
  it("USD → PKR", () => {
    const c = convertExpense(money(19_600, "USD"), "281.100000", { base: "USD", payout: "PKR" });
    expect(c.usd.amount).toBe(19_600);
    expect(c.pkr.amount).toBe(5_509_560);
  });
  it("PKR → USD via an exact inverse", () => {
    const c = convertExpense(money(18_500_000, "PKR"), "281.100000", { base: "USD", payout: "PKR" });
    expect(c.pkr.amount).toBe(18_500_000);
    expect(c.usd.amount).toBe(65_813); // 185,000 / 281.1 = 658.13
    expect(inverseRate("280", { base: "USD", payout: "PKR" })).toBe("0.003571428571");
  });
  it("one book currency (generic config): nothing converts", () => {
    const c = convertExpense(money(12_345, "EUR"), "1", { base: "EUR", payout: "EUR" });
    expect(c.usd).toEqual(c.pkr);
    expect(c.usd.amount).toBe(12_345);
  });
  it("another cross-border pair (GBP → INR)", () => {
    const c = convertExpense(money(10_000, "GBP"), "105.250000", { base: "GBP", payout: "INR" });
    expect(c.pkr).toEqual(money(1_052_500, "INR"));
  });
});

describe("formula injection protection (FIN-05, PITFALLS C6)", () => {
  it("prefixes dangerous leading characters in text", () => {
    for (const v of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd", "|calc", "%0A"]) {
      expect(neutralizeFormula(v).startsWith("'")).toBe(true);
    }
    expect(neutralizeFormula("Anthropic API usage")).toBe("Anthropic API usage");
  });

  it("CSV keeps generated numbers numeric (negatives intact) and quotes text safely", () => {
    const csv = toCsv(["Vendor", "Amount", "Date"], [
      [text('=cmd|"/c calc"!A1'), num(-12.5), day("2026-11-01")],
      [text('Comma, "quoted"\nline'), num(1000), day("not-a-date")],
    ]);
    const lines = csv.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe("Vendor,Amount,Date");
    expect(lines[1]).toBe(`"'=cmd|""/c calc""!A1",-12.5,2026-11-01`);
    expect(csv).toContain('"Comma, ""quoted""\nline",1000,not-a-date');
  });
});
