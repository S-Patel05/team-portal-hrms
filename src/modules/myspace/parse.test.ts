/**
 * ME-05: the natural-language time reader. Fixed "now" instants in both offices' zones; every
 * answer is checked as the wall time the person would read, plus the instant it becomes.
 */
import { describe, expect, it } from "vitest";
import { localDate, localTime } from "@/platform/time";
import { parseWhen } from "./parse";

const PKT = "Asia/Karachi";
const ET = "America/New_York";
// Wednesday 25 Nov 2026, 10:00 AM in Karachi (05:00 UTC).
const NOW = new Date("2026-11-25T05:00:00Z");

function read(text: string, tz = PKT, now = NOW) {
  const r = parseWhen(text, now, tz);
  if (!r) return null;
  return { date: r.date, time: r.time, repeat: r.repeat, rest: r.rest, wall: `${localDate(r.at, tz)} ${localTime(r.at, tz)}`, explicit: r.explicitTime };
}

describe("parseWhen", () => {
  it("returns null when there are no time words", () => {
    expect(parseWhen("Buy milk", NOW, PKT)).toBeNull();
    expect(parseWhen("Call Tom about the sun deck", NOW, PKT)).toBeNull();
    expect(parseWhen("", NOW, PKT)).toBeNull();
  });

  it("tomorrow 3pm", () => {
    expect(read("Call the bank tomorrow 3pm")).toMatchObject({ date: "2026-11-26", time: "15:00", repeat: "none", rest: "Call the bank", wall: "2026-11-26 15:00", explicit: true });
    expect(read("remind me to call the bank tomorrow at 3:30 pm")).toMatchObject({ time: "15:30", rest: "Call the bank" });
  });

  it("in 2 hours / in 10 minutes / in half an hour", () => {
    expect(read("Stretch in 2 hours")).toMatchObject({ wall: "2026-11-25 12:00", rest: "Stretch", repeat: "none" });
    expect(read("tea in 10 min")).toMatchObject({ wall: "2026-11-25 10:10", rest: "Tea" });
    expect(read("check oven in half an hour")).toMatchObject({ wall: "2026-11-25 10:30", rest: "Check oven" });
    expect(read("renew passport in 3 days")).toMatchObject({ date: "2026-11-28", time: "09:00", explicit: false });
  });

  it("every Monday 9am", () => {
    expect(read("Weekly plan every Monday 9am")).toMatchObject({ repeat: "weekly", date: "2026-11-30", time: "09:00", rest: "Weekly plan", wall: "2026-11-30 09:00" });
    // Today is Wednesday: "every Wednesday 9am" has passed for today, so it starts next week.
    expect(read("every wednesday 9am water plants")).toMatchObject({ repeat: "weekly", date: "2026-12-02", rest: "Water plants" });
    expect(read("every wednesday 4pm water plants")).toMatchObject({ date: "2026-11-25", time: "16:00" });
  });

  it("other repeats", () => {
    expect(read("Stand up daily at 9:15")).toMatchObject({ repeat: "daily", time: "09:15", date: "2026-11-26" });
    expect(read("timesheet every weekday 5pm")).toMatchObject({ repeat: "weekdays", time: "17:00", date: "2026-11-25" });
    expect(read("rent every month on the 1st")).toMatchObject({ repeat: "monthly", date: "2026-12-01", time: "09:00" });
    // 9:00 AM today has passed (it is 10:00 AM), so a weekly series with no day starts next week.
    expect(read("1:1 notes weekly")).toMatchObject({ repeat: "weekly", date: "2026-12-02", rest: "1:1 notes" });
  });

  it("weekdays, dates and parts of the day", () => {
    expect(read("Dentist Friday at 10:30am")).toMatchObject({ date: "2026-11-27", time: "10:30", rest: "Dentist" });
    expect(read("standup next mon")).toMatchObject({ date: "2026-11-30" });
    expect(read("pay bill on 3 Dec")).toMatchObject({ date: "2026-12-03", time: "09:00", rest: "Pay bill" });
    expect(read("Visa appointment Jan 5 at 2pm")).toMatchObject({ date: "2027-01-05", time: "14:00" });
    expect(read("Birthday on 1 Feb")).toMatchObject({ date: "2027-02-01" });
    expect(read("movie tonight")).toMatchObject({ date: "2026-11-25", time: "20:00", rest: "Movie" });
    expect(read("lunch with Nora at noon")).toMatchObject({ date: "2026-11-25", time: "12:00", rest: "Lunch with Nora" });
    expect(read("gym tomorrow morning")).toMatchObject({ date: "2026-11-26", time: "09:00" });
    expect(read("Report day after tomorrow")).toMatchObject({ date: "2026-11-27" });
  });

  it("a time with no day is the next one to come round", () => {
    expect(read("call home at 5")).toMatchObject({ date: "2026-11-25", time: "17:00" });
    expect(read("Breakfast 8am")).toMatchObject({ date: "2026-11-26", time: "08:00" });
    expect(read("deploy 23:30")).toMatchObject({ date: "2026-11-25", time: "23:30" });
  });

  it("reads in the person's own zone (New York)", () => {
    // 05:00 UTC is midnight in New York (EST): "today 3pm" is the same calendar day there.
    const r = read("call mom today 3pm", ET);
    expect(r).toMatchObject({ date: "2026-11-25", time: "15:00" });
    expect(parseWhen("call mom today 3pm", NOW, ET)!.at.toISOString()).toBe("2026-11-25T20:00:00.000Z");
  });

  it("a day word with no time never lands in the past", () => {
    // 9:30 PM in Karachi: "tonight" (8:00 PM) has gone, so the next half hour after 30 minutes.
    const late = new Date("2026-11-25T16:30:00Z");
    expect(read("tonight call mom", PKT, late)).toMatchObject({ date: "2026-11-25", time: "22:00", rest: "Call mom", explicit: false });
    // 3:00 PM: "today" (9:00 AM assumed) has gone.
    expect(read("Report today", PKT, new Date("2026-11-25T10:00:00Z"))).toMatchObject({ date: "2026-11-25", time: "15:30" });
    // 11:50 PM: the next half hour is tomorrow.
    expect(read("Report today", PKT, new Date("2026-11-25T18:50:00Z"))).toMatchObject({ date: "2026-11-26", time: "00:30" });
    // 10:00 AM: 9:00 AM has gone, so 10:30 AM.
    expect(read("call the bank today")).toMatchObject({ date: "2026-11-25", time: "10:30" });
    // An explicit time is kept as typed (the reminder form says when it has passed).
    expect(read("call the bank today 9am")).toMatchObject({ time: "09:00", explicit: true });
  });

  it("short day names right before a time are days", () => {
    expect(read("Sat 9am gym")).toMatchObject({ date: "2026-11-28", time: "09:00", rest: "Gym" });
    expect(read("fri at 10:30 dentist")).toMatchObject({ date: "2026-11-27", time: "10:30", rest: "Dentist" });
    // Without a time they stay words.
    expect(parseWhen("Sat with Tom about the sun deck", NOW, PKT)).toBeNull();
  });

  it("does not read numbers that are not times", () => {
    expect(parseWhen("Order 5 laptops", NOW, PKT)).toBeNull();
    expect(read("Book 2 tickets at 5pm")).toMatchObject({ rest: "Book 2 tickets", time: "17:00" });
  });
});
