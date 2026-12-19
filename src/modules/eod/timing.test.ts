import { describe, expect, it } from "vitest";
import { zonedInstant } from "@/platform/time";
import {
  canWriteFor,
  defaultShift,
  editableDates,
  formatMinutes,
  isLateSubmission,
  isReminderDue,
  nextWorkingDate,
  reminderWindow,
  workDateAt,
  workDateWindow,
} from "./timing";

const pk = defaultShift("Asia/Karachi");
const night = { timezone: "Asia/Karachi", start: "21:00", end: "06:00" };
const usOverlap = { timezone: "America/New_York", start: "09:00", end: "17:00" };

describe("EOD work date (PITFALLS D1/D2)", () => {
  it("uses the local date in the shift zone, not UTC", () => {
    // 01:30 PKT on the 25th is 20:30 UTC on the 24th, but late work counts for the 24th.
    expect(workDateAt(zonedInstant("2026-11-25", "01:30", "Asia/Karachi"), pk)).toBe("2026-11-24");
    // 09:15 PKT is clearly the 25th.
    expect(workDateAt(zonedInstant("2026-11-25", "09:15", "Asia/Karachi"), pk)).toBe("2026-11-25");
  });

  it("credits a night shift's early-morning work to the shift's start date", () => {
    expect(workDateAt(zonedInstant("2026-11-25", "03:00", "Asia/Karachi"), night)).toBe("2026-11-24");
    expect(workDateAt(zonedInstant("2026-11-24", "22:00", "Asia/Karachi"), night)).toBe("2026-11-24");
  });

  it("windows of consecutive days are contiguous (every completion lands in exactly one EOD)", () => {
    for (const shift of [pk, night, usOverlap]) {
      const a = workDateWindow("2026-11-24", shift);
      const b = workDateWindow("2026-11-25", shift);
      expect(a.to.getTime()).toBe(b.from.getTime());
      expect(a.from < a.to).toBe(true);
    }
  });

  it("follows US DST for ET-anchored shifts (2027-03-14 change)", () => {
    const before = reminderWindow("2027-03-12", usOverlap);
    const after = reminderWindow("2027-03-15", usOverlap);
    // 17:00 ET: 22:00 UTC in winter, 21:00 UTC in summer; reminder starts 30 min earlier.
    expect(before.from.toISOString()).toBe("2027-03-12T21:30:00.000Z");
    expect(after.from.toISOString()).toBe("2027-03-15T20:30:00.000Z");
  });
});

describe("EOD reminders and lateness (EOD-02)", () => {
  it("is due from 30 min before shift end until 2h after", () => {
    expect(isReminderDue(zonedInstant("2026-11-24", "17:29", "Asia/Karachi"), "2026-11-24", pk)).toBe(false);
    expect(isReminderDue(zonedInstant("2026-11-24", "17:30", "Asia/Karachi"), "2026-11-24", pk)).toBe(true);
    expect(isReminderDue(zonedInstant("2026-11-24", "19:59", "Asia/Karachi"), "2026-11-24", pk)).toBe(true);
    expect(isReminderDue(zonedInstant("2026-11-24", "20:00", "Asia/Karachi"), "2026-11-24", pk)).toBe(false);
  });

  it("marks a report late only once the work date's window has closed", () => {
    expect(isLateSubmission(zonedInstant("2026-11-24", "23:50", "Asia/Karachi"), "2026-11-24", pk)).toBe(false);
    expect(isLateSubmission(zonedInstant("2026-11-25", "10:00", "Asia/Karachi"), "2026-11-24", pk)).toBe(true);
  });
});

describe("calendar helpers", () => {
  it("skips the weekend for the plan date", () => {
    expect(nextWorkingDate("2026-11-27")).toBe("2026-11-30"); // Friday → Monday
    expect(nextWorkingDate("2026-11-24")).toBe("2026-11-25");
    expect(nextWorkingDate("2026-11-24", [1, 2, 3, 4, 5], ["2026-11-25"])).toBe("2026-11-26");
  });

  it("allows today and the last 7 days only", () => {
    expect(editableDates("2026-11-24")).toHaveLength(8);
    expect(canWriteFor("2026-11-24", "2026-11-24")).toBe(true);
    expect(canWriteFor("2026-11-17", "2026-11-24")).toBe(true);
    expect(canWriteFor("2026-11-16", "2026-11-24")).toBe(false);
    expect(canWriteFor("2026-11-25", "2026-11-24")).toBe(false);
  });

  it("formats minutes", () => {
    expect(formatMinutes(450)).toBe("7h 30m");
    expect(formatMinutes(480)).toBe("8h");
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(null)).toBe("—");
  });
});
