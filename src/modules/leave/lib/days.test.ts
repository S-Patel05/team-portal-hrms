import { describe, expect, it } from "vitest";
import { daysClash, expandLeaveDays, unitsByYear, unitsWithin, type DayCalendar } from "./days";
import { daysToUnits, formatUnits, unitsToDays } from "./units";

const MON_FRI = [1, 2, 3, 4, 5];
const cal = (holidays: Record<string, string> = {}): DayCalendar => ({ workWeek: MON_FRI, holidays: new Map(Object.entries(holidays)) });

describe("expandLeaveDays (LEAVE-03, PITFALLS E3)", () => {
  it("counts working days only: a Mon–Mon request skips the weekend", () => {
    // 2026-11-30 is a Monday.
    const r = expandLeaveDays({ startDate: "2026-11-30", endDate: "2026-12-07", startPortion: "full", endPortion: "full" }, cal());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.units).toBe(12); // 6 working days
    expect(r.excluded.map((e) => e.date)).toEqual(["2026-12-05", "2026-12-06"]);
    expect(r.calendarDays).toBe(8);
  });

  it("does not count public holidays (leave spanning Eid)", () => {
    const eid = { "2027-03-10": "Eid ul Fitr", "2027-03-11": "Eid ul Fitr", "2027-03-12": "Eid ul Fitr" };
    const r = expandLeaveDays({ startDate: "2027-03-08", endDate: "2027-03-16", startPortion: "full", endPortion: "full" }, cal(eid));
    expect(r.ok && r.units).toBe(8); // Mon 8, Tue 9, Mon 15, Tue 16
    expect(r.ok && r.excluded.filter((e) => e.reason === "holiday").map((e) => e.name)).toEqual(["Eid ul Fitr", "Eid ul Fitr", "Eid ul Fitr"]);
  });

  it("supports a single half day", () => {
    const r = expandLeaveDays({ startDate: "2026-12-01", endDate: "2026-12-01", startPortion: "first_half", endPortion: "first_half" }, cal());
    expect(r.ok && r.units).toBe(1);
    expect(r.ok && r.days[0].portion).toBe("first_half");
  });

  it("supports starting after lunch and returning after lunch", () => {
    const r = expandLeaveDays({ startDate: "2026-12-01", endDate: "2026-12-03", startPortion: "second_half", endPortion: "first_half" }, cal());
    expect(r.ok && r.units).toBe(4); // ½ + 1 + ½
  });

  it("rejects a half day on a holiday or weekend", () => {
    const onHoliday = expandLeaveDays({ startDate: "2026-12-25", endDate: "2026-12-25", startPortion: "second_half", endPortion: "second_half" }, cal({ "2026-12-25": "Quaid-e-Azam Day" }));
    expect(onHoliday.ok).toBe(false);
    expect(!onHoliday.ok && onHoliday.error).toMatch(/Quaid-e-Azam Day/);
    const onSaturday = expandLeaveDays({ startDate: "2026-12-04", endDate: "2026-12-05", startPortion: "full", endPortion: "first_half" }, cal());
    expect(onSaturday.ok).toBe(false);
  });

  it("rejects ranges with no working days, inverted ranges and impossible portions", () => {
    expect(expandLeaveDays({ startDate: "2026-12-05", endDate: "2026-12-06", startPortion: "full", endPortion: "full" }, cal()).ok).toBe(false);
    expect(expandLeaveDays({ startDate: "2026-12-07", endDate: "2026-12-06", startPortion: "full", endPortion: "full" }, cal()).ok).toBe(false);
    expect(expandLeaveDays({ startDate: "2026-12-01", endDate: "2026-12-03", startPortion: "first_half", endPortion: "full" }, cal()).ok).toBe(false);
    expect(expandLeaveDays({ startDate: "2026-12-01", endDate: "2026-12-01", startPortion: "first_half", endPortion: "second_half" }, cal()).ok).toBe(false);
    expect(expandLeaveDays({ startDate: "2026-01-01", endDate: "2026-12-31", startPortion: "full", endPortion: "full" }, cal()).ok).toBe(false);
  });

  it("honours a non-standard work week (e.g. Mon–Sat)", () => {
    const r = expandLeaveDays({ startDate: "2026-12-04", endDate: "2026-12-07", startPortion: "full", endPortion: "full" }, { workWeek: [1, 2, 3, 4, 5, 6], holidays: new Map() });
    expect(r.ok && r.units).toBe(6); // Fri, Sat, Mon
  });

  it("splits by year for requests that cross 31 December", () => {
    const r = expandLeaveDays({ startDate: "2026-12-30", endDate: "2027-01-05", startPortion: "full", endPortion: "full" }, cal({ "2027-01-01": "New Year" }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const byYear = unitsByYear(r.days);
    expect(byYear.get(2026)?.units).toBe(4);
    expect(byYear.get(2027)?.units).toBe(4); // Mon 4, Tue 5
    expect(unitsWithin(r.days, "2027-01-01", "2027-01-31")).toBe(4);
  });
});

describe("daysClash (overlap detection)", () => {
  it("lets a morning and an afternoon half day coexist but not two full days", () => {
    const am = [{ date: "2026-12-01", units: 1 as const, portion: "first_half" as const }];
    const pm = [{ date: "2026-12-01", units: 1 as const, portion: "second_half" as const }];
    const full = [{ date: "2026-12-01", units: 2 as const, portion: "full" as const }];
    expect(daysClash(am, pm)).toBeNull();
    expect(daysClash(am, am)).toBe("2026-12-01");
    expect(daysClash(full, pm)).toBe("2026-12-01");
  });
});

describe("half-day units", () => {
  it("round-trips days and refuses quarter days", () => {
    expect(daysToUnits(1.5)).toBe(3);
    expect(unitsToDays(3)).toBe(1.5);
    expect(() => daysToUnits(0.25)).toThrow();
    expect(formatUnits(1)).toBe("0.5 day");
    expect(formatUnits(2)).toBe("1 day");
    expect(formatUnits(-5)).toBe("−2.5 days");
    expect(formatUnits(4, { signed: true })).toBe("+2 days");
  });
});
