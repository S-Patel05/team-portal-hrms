/**
 * ME-04: reminder series in the owner's own zone, across the US daylight-saving changes
 * (Sun 8 Mar 2026, Sun 1 Nov 2026, Sun 14 Mar 2027) and in Karachi (no DST).
 */
import { describe, expect, it } from "vitest";
import { localDate, localTime } from "@/platform/time";
import { describeDue, describeWhen, laterTarget, nextOccurrence, wallInstant, type Series } from "./time";

const ET = "America/New_York";
const PKT = "Asia/Karachi";
const wall = (d: Date, tz: string) => `${localDate(d, tz)} ${localTime(d, tz)}`;

function series(s: Partial<Series>): Series {
  return { anchorDate: "2026-10-30", localTime: "09:00", repeat: "daily", timezone: ET, ...s };
}

/** The next `n` occurrences after `from`. */
function run(s: Series, from: Date, n: number): Date[] {
  const out: Date[] = [];
  let at = from;
  for (let i = 0; i < n; i++) {
    const next = nextOccurrence(s, at);
    if (!next) break;
    out.push(next);
    at = next;
  }
  return out;
}

describe("daily reminders across US daylight saving", () => {
  it("stays at 9:00 AM New York time when the clocks go back (1 Nov 2026)", () => {
    const got = run(series({}), new Date("2026-10-30T00:00:00Z"), 4);
    expect(got.map((d) => wall(d, ET))).toEqual(["2026-10-30 09:00", "2026-10-31 09:00", "2026-11-01 09:00", "2026-11-02 09:00"]);
    // 13:00 UTC under EDT (UTC-4), then 14:00 UTC under EST (UTC-5).
    expect(got.map((d) => d.toISOString().slice(11, 16))).toEqual(["13:00", "13:00", "14:00", "14:00"]);
  });

  it("stays at 9:00 AM when the clocks go forward (14 Mar 2027)", () => {
    const got = run(series({ anchorDate: "2027-03-13" }), new Date("2027-03-13T00:00:00Z"), 3);
    expect(got.map((d) => wall(d, ET))).toEqual(["2027-03-13 09:00", "2027-03-14 09:00", "2027-03-15 09:00"]);
    expect(got.map((d) => d.toISOString().slice(11, 16))).toEqual(["14:00", "13:00", "13:00"]);
  });

  it("a time that does not exist (2:30 AM on 8 Mar 2026) moves to 3:30 AM; a repeated one is the first", () => {
    expect(wall(wallInstant("2026-03-08", "02:30", ET), ET)).toBe("2026-03-08 03:30");
    expect(wallInstant("2026-11-01", "01:30", ET).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    const got = run(series({ anchorDate: "2026-03-07", localTime: "02:30" }), new Date("2026-03-07T00:00:00Z"), 3);
    expect(got.map((d) => wall(d, ET))).toEqual(["2026-03-07 02:30", "2026-03-08 03:30", "2026-03-09 02:30"]);
  });

  it("Karachi has no daylight saving: always 04:00 UTC for 9:00 AM", () => {
    const got = run(series({ timezone: PKT, anchorDate: "2026-10-30" }), new Date("2026-10-29T00:00:00Z"), 5);
    expect(new Set(got.map((d) => d.toISOString().slice(11, 16)))).toEqual(new Set(["04:00"]));
  });
});

describe("repeat rules", () => {
  it("weekdays skip Saturday and Sunday", () => {
    // Fri 27 Nov 2026 → Mon 30 Nov.
    const got = run(series({ repeat: "weekdays", anchorDate: "2026-11-26" }), new Date("2026-11-26T00:00:00Z"), 4);
    expect(got.map((d) => localDate(d, ET))).toEqual(["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01"]);
  });

  it("weekly keeps the anchor's weekday, across the November change", () => {
    const got = run(series({ repeat: "weekly", anchorDate: "2026-10-26", localTime: "08:30" }), new Date("2026-10-20T00:00:00Z"), 3);
    expect(got.map((d) => wall(d, ET))).toEqual(["2026-10-26 08:30", "2026-11-02 08:30", "2026-11-09 08:30"]);
  });

  it("monthly on the 31st falls on the last day of shorter months", () => {
    const got = run(series({ repeat: "monthly", anchorDate: "2027-01-31", timezone: PKT }), new Date("2027-01-01T00:00:00Z"), 4);
    expect(got.map((d) => localDate(d, PKT))).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  });

  it("once: the one occurrence, then nothing", () => {
    const s = series({ repeat: "none", anchorDate: "2026-12-01", localTime: "15:00", timezone: PKT });
    const at = nextOccurrence(s, new Date("2026-11-25T00:00:00Z"));
    expect(at?.toISOString()).toBe("2026-12-01T10:00:00.000Z");
    expect(nextOccurrence(s, at!)).toBeNull();
    expect(nextOccurrence(s, at!, { inclusive: true })?.toISOString()).toBe(at!.toISOString());
  });

  it("never returns an occurrence before the anchor date", () => {
    const at = nextOccurrence(series({ anchorDate: "2026-12-10", repeat: "weekdays" }), new Date("2026-11-25T00:00:00Z"));
    expect(localDate(at!, ET)).toBe("2026-12-10");
  });
});

describe("remind me later", () => {
  const now = new Date("2026-11-25T05:00:00Z"); // 10:00 AM Karachi, midnight New York
  it("10 minutes, 1 hour, tomorrow at 9:00 AM in the owner's zone", () => {
    expect(laterTarget("10m", now, PKT).toISOString()).toBe("2026-11-25T05:10:00.000Z");
    expect(laterTarget("1h", now, PKT).toISOString()).toBe("2026-11-25T06:00:00.000Z");
    expect(wall(laterTarget("tomorrow", now, PKT), PKT)).toBe("2026-11-26 09:00");
    expect(wall(laterTarget("tomorrow", now, ET), ET)).toBe("2026-11-26 09:00");
  });
  it("tomorrow at 9:00 AM is correct on the night the clocks go back", () => {
    const night = new Date("2026-10-31T23:00:00Z"); // 7:00 PM EDT Sat 31 Oct
    expect(laterTarget("tomorrow", night, ET).toISOString()).toBe("2026-11-01T14:00:00.000Z");
  });
});

describe("words", () => {
  const now = new Date("2026-11-25T05:00:00Z");
  it("describes when in plain words", () => {
    expect(describeWhen(new Date("2026-11-25T10:00:00Z"), PKT, now)).toBe("Today, 3:00 PM");
    expect(describeWhen(new Date("2026-11-26T04:00:00Z"), PKT, now)).toBe("Tomorrow, 9:00 AM");
    expect(describeWhen(new Date("2026-11-27T04:00:00Z"), PKT, now)).toBe("Fri 27 Nov, 9:00 AM");
    expect(describeWhen(new Date("2027-01-05T04:00:00Z"), PKT, now)).toBe("Tue 5 Jan 2027, 9:00 AM");
  });
  it("describes due dates", () => {
    expect(describeDue("2026-11-25", null, PKT, now)).toEqual({ text: "Due today", late: false });
    expect(describeDue("2026-11-26", "15:00", PKT, now)).toEqual({ text: "Due tomorrow, 3:00 PM", late: false });
    expect(describeDue("2026-11-23", null, PKT, now)).toEqual({ text: "2 days late", late: true });
  });
});
