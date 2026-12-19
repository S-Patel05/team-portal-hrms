/**
 * One date style across the portal (src/platform/time/format.ts): en-US like DateTimeText, calendar
 * dates never shifted by zone, and no raw ISO dates in UI copy.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatDate, formatDateRange, formatInstantDate } from "@/platform/time/format";
import { formatIsoDate, formatPeriod } from "@/modules/leave/components/leave-ui";
import { isoDateLabel } from "@/modules/payroll/components/format";

describe("formatDate", () => {
  it("formats calendar dates in the house style", () => {
    expect(formatDate("2026-12-21")).toBe("Dec 21, 2026");
    expect(formatDate("2026-12-21", "dayMonth")).toBe("Dec 21");
    expect(formatDate("2026-11-23", "weekday")).toBe("Mon, Nov 23");
    expect(formatDate("2026-11-26", "long")).toBe("Thursday, November 26, 2026");
    expect(formatDate("2026-09-01", "month")).toBe("September 2026");
    expect(formatDate("2026-11", "monthShort")).toBe("Nov 2026");
  });

  it("never shifts a calendar day, whatever the process zone", () => {
    expect(formatDate("2026-01-01")).toBe("Jan 1, 2026");
    expect(formatDate("2026-12-31T23:59:59Z")).toBe("Dec 31, 2026");
  });

  it("formats an instant in the reader's zone", () => {
    const instant = new Date("2026-11-23T20:30:00Z");
    expect(formatInstantDate(instant, "Asia/Karachi")).toBe("Nov 24, 2026");
    expect(formatInstantDate(instant, "America/New_York")).toBe("Nov 23, 2026");
  });

  it("formats ranges with one year when they share it", () => {
    expect(formatDateRange("2026-12-21", "2026-12-24")).toBe("Dec 21 – Dec 24, 2026");
    expect(formatDateRange("2026-12-28", "2027-01-02")).toBe("Dec 28, 2026 – Jan 2, 2027");
    expect(formatDateRange("2026-12-21", "2026-12-21")).toBe("Dec 21, 2026");
  });

  it("leave and payroll screens use the same style", () => {
    expect(formatPeriod({ startDate: "2026-12-21", endDate: "2026-12-24" })).toBe("Dec 21 – Dec 24, 2026");
    expect(formatPeriod({ startDate: "2026-12-21", endDate: "2026-12-21", startPortion: "first_half" })).toBe("Dec 21, 2026, first half");
    expect(formatIsoDate("2026-11-26", "long")).toBe("Thursday, November 26, 2026");
    expect(isoDateLabel("2026-09-30")).toBe("Sep 30, 2026");
    expect(isoDateLabel("2026-09-30", { year: false })).toBe("Sep 30");
  });
});

describe("no competing date locales", () => {
  const ROOT = path.resolve(__dirname, "../../src");
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const f = path.join(dir, n);
      return statSync(f).isDirectory() ? walk(f) : /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [f] : [];
    });

  it("nothing formats dates with en-GB", () => {
    const offenders = walk(ROOT).filter((f) => /DateTimeFormat\(\s*"en-GB"/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});
