/**
 * One set of books (usability fix): every finance page counts "today", "this month" and
 * "overdue" in the books zone (the company's primary zone), never the viewer's, so every office sees
 * the same numbers;
 * and a bank line equal to an open invoice or bill is offered as that payment.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { booksAsOfLabel, financeToday } from "@/modules/finance/books-tz";
import { DEFAULT_REGION } from "@/platform/region";
import { suggestDocuments, type OpenDocument } from "@/modules/finance/ledger-math";

const ROOT = path.resolve(__dirname, "../..");

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return pages(full);
    return name === "page.tsx" ? [full] : [];
  });
}

describe("the books timezone", () => {
  it("defaults to UTC until zones are chosen and names it by city", () => {
    expect(DEFAULT_REGION.defaultTimezone).toBe("UTC");
    expect(financeToday(undefined, new Date("2026-11-26T03:00:00Z"))).toBe("2026-11-26");
    // 03:00Z on the 26th is still 22:00 on the 25th in New York.
    expect(financeToday("America/New_York", new Date("2026-11-26T03:00:00Z"))).toBe("2026-11-25");
    expect(booksAsOfLabel("2026-11-25", "America/New_York")).toBe("as of Wed, Nov 25, New York time");
  });

  it("gives the same date to everyone at the same instant in a configured books zone (cross-border example)", () => {
    // 22:00 on the 25th in New York is already 08:00 on the 26th in Karachi.
    expect(financeToday("Asia/Karachi", new Date("2026-11-26T03:00:00Z"))).toBe("2026-11-26");
    expect(booksAsOfLabel("2026-11-26", "Asia/Karachi")).toBe("as of Thu, Nov 26, Karachi time");
  });

  it("no finance page counts its date in the viewer's own zone", () => {
    for (const file of pages(path.join(ROOT, "src/app/(app)/finance"))) {
      const src = readFileSync(file, "utf8");
      expect(src, path.relative(ROOT, file)).not.toMatch(/todayIn\(\s*actor\.timezone/);
    }
  });
});

describe("suggestDocuments: a bank line that pays an open invoice or bill", () => {
  const doc = (o: Partial<OpenDocument>): OpenDocument => ({ kind: "invoice", id: "i1", leftMinor: 120_000, currency: "USD", issuedOn: "2026-11-01", dueOn: "2026-11-16", words: "Harbor Point Marine INV-2026-0028", ...o });
  const line = (o: Partial<Parameters<typeof suggestDocuments>[0]> = {}) => ({ postedOn: "2026-11-20", description: "CHECK DEPOSIT HARBOR POINT MARINE", amountMinor: 120_000, reference: null, currency: "USD" as const, ...o });

  it("offers an open invoice with the same amount and currency for a deposit", () => {
    expect(suggestDocuments(line(), [doc({})]).map((d) => d.id)).toEqual(["i1"]);
  });

  it("ignores another currency, another amount, bills for deposits, and lines long before the invoice", () => {
    expect(suggestDocuments(line(), [doc({ currency: "PKR" })])).toEqual([]);
    expect(suggestDocuments(line(), [doc({ leftMinor: 120_001 })])).toEqual([]);
    expect(suggestDocuments(line(), [doc({ kind: "bill" })])).toEqual([]);
    expect(suggestDocuments(line({ postedOn: "2026-10-15" }), [doc({})])).toEqual([]);
  });

  it("still offers an overdue invoice paid late, and offers bills for withdrawals", () => {
    expect(suggestDocuments(line({ postedOn: "2027-01-20" }), [doc({})])).toHaveLength(1);
    expect(suggestDocuments(line({ amountMinor: -120_000, description: "ACH AWS" }), [doc({ kind: "bill", id: "b1", words: "AWS Hosting" })]).map((d) => d.id)).toEqual(["b1"]);
  });

  it("ranks the invoice whose client the deposit names, then the closest due date", () => {
    const other = doc({ id: "i2", words: "Bayside INV-2026-0031", dueOn: "2026-11-20" });
    expect(suggestDocuments(line(), [other, doc({})]).map((d) => d.id)).toEqual(["i1", "i2"]);
  });
});
