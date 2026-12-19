import { describe, expect, it } from "vitest";
import {
  countWorkingDays,
  isInQuietHours,
  localDate,
  monthRange,
  nextOutsideQuietHours,
  shiftWindow,
  workDateFor,
  zoneAbbreviation,
  zoneOffsetMinutes,
  zonedInstant,
} from "@/platform/time";

const PKT = "Asia/Karachi";
const ET = "America/New_York";

describe("time zones", () => {
  it("computes local dates in the zone, not UTC", () => {
    // 2026-11-24T20:30Z is 01:30 on the 25th in Karachi and 15:30 on the 24th in New York.
    const t = new Date("2026-11-24T20:30:00Z");
    expect(localDate(t, PKT)).toBe("2026-11-25");
    expect(localDate(t, ET)).toBe("2026-11-24");
  });

  it("knows Pakistan has no DST while US Eastern does", () => {
    expect(zoneOffsetMinutes(PKT, new Date("2027-01-15T12:00:00Z"))).toBe(300);
    expect(zoneOffsetMinutes(PKT, new Date("2027-07-15T12:00:00Z"))).toBe(300);
    expect(zoneOffsetMinutes(ET, new Date("2027-01-15T12:00:00Z"))).toBe(-300);
    expect(zoneOffsetMinutes(ET, new Date("2027-07-15T12:00:00Z"))).toBe(-240);
    expect(zoneAbbreviation(PKT)).toBe("PKT");
  });

  it("builds DST-correct instants from wall time", () => {
    // 2027-03-14 is the US spring-forward day.
    expect(zonedInstant("2027-03-13", "09:00", ET).toISOString()).toBe("2027-03-13T14:00:00.000Z");
    expect(zonedInstant("2027-03-15", "09:00", ET).toISOString()).toBe("2027-03-15T13:00:00.000Z");
    expect(zonedInstant("2027-03-15", "09:00", PKT).toISOString()).toBe("2027-03-15T04:00:00.000Z");
  });
});

describe("work dates for shifts", () => {
  const night = { timezone: PKT, start: "18:00", end: "03:00" }; // PKT shift covering US hours

  it("credits a session after midnight to the shift's work date", () => {
    const w = shiftWindow("2026-11-24", night);
    expect(w.crossesMidnight).toBe(true);
    expect(w.durationMinutes).toBe(9 * 60);
    // 01:30 PKT on the 25th belongs to the 24th's shift.
    expect(workDateFor(zonedInstant("2026-11-25", "01:30", PKT), night)).toBe("2026-11-24");
    // Clock-in 15 minutes early.
    expect(workDateFor(zonedInstant("2026-11-24", "17:45", PKT), night)).toBe("2026-11-24");
    // Late clock-out at 04:10.
    expect(workDateFor(zonedInstant("2026-11-25", "04:10", PKT), night)).toBe("2026-11-24");
  });

  it("is unaffected by the US DST change for a PKT-anchored shift", () => {
    expect(workDateFor(zonedInstant("2027-03-15", "02:00", PKT), night)).toBe("2027-03-14");
    expect(shiftWindow("2027-03-14", night).durationMinutes).toBe(540);
  });

  it("handles an ET-anchored shift across the spring-forward night", () => {
    const usNight = { timezone: ET, start: "22:00", end: "06:00" };
    // Clocks jump 02:00→03:00 on 2027-03-14, so that night's shift is 7 hours.
    expect(shiftWindow("2027-03-13", usNight).durationMinutes).toBe(7 * 60);
    expect(workDateFor(zonedInstant("2027-03-14", "04:00", ET), usNight)).toBe("2027-03-13");
  });

  it("uses the same calendar day for a normal day shift", () => {
    const day = { timezone: PKT, start: "09:00", end: "18:00" };
    expect(workDateFor(zonedInstant("2026-11-24", "08:50", PKT), day)).toBe("2026-11-24");
    expect(workDateFor(zonedInstant("2026-11-24", "18:20", PKT), day)).toBe("2026-11-24");
  });
});

describe("working days and quiet hours", () => {
  it("counts working days excluding weekends and holidays", () => {
    // Mon 2026-12-21 .. Sun 2026-12-27 with Christmas (Fri) and Quaid-e-Azam Day (also 25th).
    expect(countWorkingDays("2026-12-21", "2026-12-27", { holidays: ["2026-12-25"] })).toBe(4);
    expect(countWorkingDays("2026-12-26", "2026-12-27")).toBe(0);
    expect(countWorkingDays("2026-12-21", "2026-12-21")).toBe(1);
    expect(countWorkingDays("2026-12-22", "2026-12-21")).toBe(0);
  });

  it("supports custom work weeks (e.g. Mon–Sat)", () => {
    expect(countWorkingDays("2026-11-23", "2026-11-29", { workWeek: [1, 2, 3, 4, 5, 6] })).toBe(6);
  });

  it("computes month ranges including leap years", () => {
    expect(monthRange("2028-02-10")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2026-11-24")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("defers notifications out of quiet hours that cross midnight", () => {
    const at2330 = zonedInstant("2026-11-24", "23:30", PKT);
    expect(isInQuietHours(at2330, PKT, "21:00", "08:00")).toBe(true);
    expect(nextOutsideQuietHours(at2330, PKT, "21:00", "08:00").toISOString()).toBe(zonedInstant("2026-11-25", "08:00", PKT).toISOString());
    const at0600 = zonedInstant("2026-11-25", "06:00", PKT);
    expect(nextOutsideQuietHours(at0600, PKT, "21:00", "08:00").toISOString()).toBe(zonedInstant("2026-11-25", "08:00", PKT).toISOString());
    const noon = zonedInstant("2026-11-25", "12:00", PKT);
    expect(nextOutsideQuietHours(noon, PKT, "21:00", "08:00")).toBe(noon);
  });
});
