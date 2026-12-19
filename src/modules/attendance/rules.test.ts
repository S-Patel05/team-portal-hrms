import { describe, expect, it } from "vitest";
import { localTime, zonedInstant } from "@/platform/time";
import {
  breakMinutesWithin,
  buildTimesheet,
  businessOverlap,
  clockInAttribution,
  computeFlags,
  csvField,
  decimalHours,
  formatMinutes,
  normalizeDayFlags,
  openSessionState,
  toCsv,
  upcomingShiftMove,
  weekRange,
  weeklySubtotals,
  windowFor,
  withinBusinessHours,
  workDateForClockIn,
  workedMinutes,
  officeHours,
  type ShiftRule,
  type TimesheetSession,
} from "./rules";

const PKT = "Asia/Karachi";
const ET = "America/New_York";
const WEEKDAYS = [1, 2, 3, 4, 5];

const pktDay: ShiftRule = { timezone: PKT, startLocal: "09:00", endLocal: "18:00", workDays: WEEKDAYS, graceLateMinutes: 10, graceEarlyMinutes: 10, breakMinutes: 60 };
const pktNight: ShiftRule = { timezone: PKT, startLocal: "21:00", endLocal: "06:00", workDays: WEEKDAYS, graceLateMinutes: 10, graceEarlyMinutes: 10, breakMinutes: 60 };
const usOverlap: ShiftRule = { timezone: ET, startLocal: "09:00", endLocal: "17:00", workDays: WEEKDAYS, graceLateMinutes: 10, graceEarlyMinutes: 10, breakMinutes: 30 };
const etNight: ShiftRule = { timezone: ET, startLocal: "20:00", endLocal: "04:00", workDays: [1, 2, 3, 4, 5, 6, 7], graceLateMinutes: 5, graceEarlyMinutes: 5 };

const pkt = (date: string, time: string) => zonedInstant(date, time, PKT);
/** Sample cross-border configuration: an office in Asia/Karachi (09:00–18:00) and one in America/New_York (09:00–17:00). */
const BUSINESS_HOURS = [
  { timezone: PKT, start: "09:00", end: "18:00", label: "Karachi" },
  { timezone: ET, start: "09:00", end: "17:00", label: "New York" },
];
const et = (date: string, time: string) => zonedInstant(date, time, ET);

describe("work date attribution across midnight (PITFALLS D1)", () => {
  it("credits a PKT night shift punch after midnight to the shift's start date", () => {
    expect(workDateForClockIn(pkt("2026-11-20", "20:55"), pktNight, PKT)).toBe("2026-11-20");
    expect(workDateForClockIn(pkt("2026-11-21", "00:30"), pktNight, PKT)).toBe("2026-11-20");
    expect(workDateForClockIn(pkt("2026-11-21", "05:59"), pktNight, PKT)).toBe("2026-11-20");
  });

  it("handles the 23:59:59 / 00:00:01 boundary on a night shift", () => {
    const justBefore = new Date(pkt("2026-11-20", "23:59").getTime() + 59_000);
    const justAfter = new Date(pkt("2026-11-21", "00:00").getTime() + 1_000);
    expect(workDateForClockIn(justBefore, pktNight, PKT)).toBe("2026-11-20");
    expect(workDateForClockIn(justAfter, pktNight, PKT)).toBe("2026-11-20");
  });

  it("credits an early-bird punch to today on a day shift, not yesterday", () => {
    expect(workDateForClockIn(pkt("2026-11-24", "04:00"), pktDay, PKT)).toBe("2026-11-24");
    expect(workDateForClockIn(pkt("2026-11-24", "08:50"), pktDay, PKT)).toBe("2026-11-24");
  });

  it("credits a late-evening punch after a day shift to that day", () => {
    expect(workDateForClockIn(pkt("2026-11-24", "20:00"), pktDay, PKT)).toBe("2026-11-24");
  });

  it("credits a PKT-evening punch on a US-anchored shift to the New York date", () => {
    // 19:05 PKT on 24 Nov = 09:05 EST on 24 Nov.
    expect(workDateForClockIn(pkt("2026-11-24", "19:05"), usOverlap, PKT)).toBe("2026-11-24");
    // 02:30 PKT on 25 Nov = 16:30 EST on 24 Nov (same shift).
    expect(workDateForClockIn(pkt("2026-11-25", "02:30"), usOverlap, PKT)).toBe("2026-11-24");
  });

  it("uses the employee's own calendar date when there is no shift", () => {
    // 23:30 ET on 24 Nov is already 25 Nov in UTC and PKT.
    const i = et("2026-11-24", "23:30");
    expect(workDateForClockIn(i, null, ET)).toBe("2026-11-24");
    expect(workDateForClockIn(i, null, PKT)).toBe("2026-11-25");
  });

  it("keeps a month-boundary night shift in the month it started", () => {
    const sessions: TimesheetSession[] = [
      {
        id: "s1",
        workDate: workDateForClockIn(pkt("2026-11-30", "21:00"), pktNight, PKT),
        clockInAt: pkt("2026-11-30", "21:00"),
        clockOutAt: pkt("2026-12-01", "06:00"),
        status: "closed",
        workedMinutes: 480,
        breakMinutes: 60,
        flags: {},
      },
    ];
    expect(sessions[0].workDate).toBe("2026-11-30");
    const nov = buildTimesheet(sessions, "2026-11-01", "2026-11-30", { shift: pktNight, today: "2026-12-05" });
    const dec = buildTimesheet(sessions, "2026-12-01", "2026-12-31", { shift: pktNight, today: "2026-12-05" });
    expect(nov.totals.workedMinutes).toBe(480);
    expect(dec.totals.workedMinutes).toBe(0);
  });
});

describe("US DST moves PKT hours of a US-anchored shift (PITFALLS D2)", () => {
  it("starts at 19:00 PKT in EST and 18:00 PKT in EDT (change 14 March 2027)", () => {
    expect(localTime(windowFor(usOverlap, "2027-03-12").start, PKT)).toBe("19:00");
    expect(localTime(windowFor(usOverlap, "2027-03-15").start, PKT)).toBe("18:00");
    expect(localTime(windowFor(usOverlap, "2026-10-30").start, PKT)).toBe("18:00");
    expect(localTime(windowFor(usOverlap, "2026-11-02").start, PKT)).toBe("19:00");
  });

  it("flags lateness against the DST-correct start", () => {
    // 19:05 PKT: on time on Fri 12 Mar (EST), 65 minutes late on Mon 15 Mar (EDT).
    expect(computeFlags(usOverlap, "2027-03-12", pkt("2027-03-12", "19:05"), null)).toEqual({});
    expect(computeFlags(usOverlap, "2027-03-15", pkt("2027-03-15", "19:05"), null)).toEqual({ lateMinutes: 65 });
    // Leaving at 02:00 PKT on the 16th = 17:00 EDT: not early.
    expect(computeFlags(usOverlap, "2027-03-15", pkt("2027-03-15", "18:00"), pkt("2027-03-16", "02:00"))).toEqual({});
  });

  it("gives a 7-hour window to a New York night shift on the spring-forward night", () => {
    expect(windowFor(etNight, "2027-03-13").durationMinutes).toBe(7 * 60);
    expect(windowFor(etNight, "2027-03-12").durationMinutes).toBe(8 * 60);
    expect(windowFor(etNight, "2026-10-31").durationMinutes).toBe(9 * 60); // fall back: 1 Nov 2026
    // 03:30 EDT on the 14th still belongs to the shift that started on the 13th.
    expect(workDateForClockIn(et("2027-03-14", "03:30"), etNight, PKT)).toBe("2027-03-13");
  });

  it("warns two weeks ahead that a PKT worker's US shift moves", () => {
    const move = upcomingShiftMove(usOverlap, PKT, pkt("2027-03-05", "12:00"));
    expect(move).toEqual({ date: "2027-03-14", from: "19:00", to: "18:00", deltaMinutes: -60 });
    const autumn = upcomingShiftMove(usOverlap, PKT, pkt("2026-10-25", "12:00"));
    expect(autumn).toEqual({ date: "2026-11-01", from: "18:00", to: "19:00", deltaMinutes: 60 });
    expect(upcomingShiftMove(usOverlap, PKT, pkt("2027-01-10", "12:00"))).toBeNull();
    expect(upcomingShiftMove(pktDay, PKT, pkt("2027-03-05", "12:00"))).toBeNull();
    // Someone working in New York never sees their own shift move.
    expect(upcomingShiftMove(usOverlap, ET, pkt("2027-03-05", "12:00"))).toBeNull();
  });
});

describe("late / early flags (ATT-04)", () => {
  it("respects grace as a threshold and reports full minutes", () => {
    expect(computeFlags(pktDay, "2026-11-24", pkt("2026-11-24", "09:09"), null)).toEqual({});
    expect(computeFlags(pktDay, "2026-11-24", pkt("2026-11-24", "09:10"), null)).toEqual({});
    expect(computeFlags(pktDay, "2026-11-24", pkt("2026-11-24", "09:12"), null)).toEqual({ lateMinutes: 12 });
    expect(computeFlags(pktDay, "2026-11-24", pkt("2026-11-24", "08:45"), pkt("2026-11-24", "17:30"))).toEqual({ earlyMinutes: 30 });
    expect(computeFlags(pktDay, "2026-11-24", pkt("2026-11-24", "08:45"), pkt("2026-11-24", "17:55"))).toEqual({});
  });

  it("flags a night-shift late arrival after midnight and an early leave before 06:00", () => {
    expect(computeFlags(pktNight, "2026-11-20", pkt("2026-11-21", "00:30"), pkt("2026-11-21", "05:00"))).toEqual({ lateMinutes: 210, earlyMinutes: 60 });
  });

  it("never flags a non-shift day as late, only as an off day", () => {
    expect(computeFlags(pktDay, "2026-11-28", pkt("2026-11-28", "13:00"), pkt("2026-11-28", "15:00"))).toEqual({ offDay: true });
    expect(computeFlags(null, "2026-11-24", pkt("2026-11-24", "13:00"), null)).toEqual({});
  });
});

describe("worked and break minutes (ATT-02)", () => {
  const inAt = pkt("2026-11-24", "09:00");
  const outAt = pkt("2026-11-24", "18:00");
  it("excludes breaks and clips them to the session", () => {
    const breaks = [
      { startedAt: pkt("2026-11-24", "13:00"), endedAt: pkt("2026-11-24", "13:45") },
      { startedAt: pkt("2026-11-24", "16:00"), endedAt: pkt("2026-11-24", "16:15") },
      { startedAt: pkt("2026-11-24", "08:30"), endedAt: pkt("2026-11-24", "09:10") }, // starts before clock-in
    ];
    const b = breakMinutesWithin(breaks, inAt, outAt);
    expect(b).toBe(45 + 15 + 10);
    expect(workedMinutes(inAt, outAt, b)).toBe(9 * 60 - 70);
  });
  it("counts an open break up to now", () => {
    expect(breakMinutesWithin([{ startedAt: pkt("2026-11-24", "13:00"), endedAt: null }], inAt, pkt("2026-11-24", "13:20"))).toBe(20);
  });
  it("never goes negative", () => {
    expect(workedMinutes(inAt, pkt("2026-11-24", "09:05"), 30)).toBe(0);
  });
});

describe("missing clock-out policy (PITFALLS D3)", () => {
  const shiftEnd = pkt("2026-11-24", "18:00");
  const s = { clockInAt: pkt("2026-11-24", "09:00"), shiftEndAt: shiftEnd };
  it("is ok during the shift, reminds after +30m and flags after +4h", () => {
    expect(openSessionState(s, pkt("2026-11-24", "17:00"))).toBe("ok");
    expect(openSessionState(s, pkt("2026-11-24", "18:29"))).toBe("ok");
    expect(openSessionState(s, pkt("2026-11-24", "18:30"))).toBe("remind");
    expect(openSessionState(s, pkt("2026-11-24", "21:59"))).toBe("remind");
    expect(openSessionState(s, pkt("2026-11-24", "22:00"))).toBe("flag");
  });
  it("uses open time when there is no shift", () => {
    const n = { clockInAt: pkt("2026-11-24", "09:00"), shiftEndAt: null };
    expect(openSessionState(n, pkt("2026-11-24", "18:00"))).toBe("ok");
    expect(openSessionState(n, pkt("2026-11-24", "19:00"))).toBe("remind");
    expect(openSessionState(n, pkt("2026-11-25", "01:00"))).toBe("flag");
  });
});

describe("timesheets (ATT-06)", () => {
  const mk = (id: string, date: string, worked: number, extra: Partial<TimesheetSession> = {}): TimesheetSession => ({
    id,
    workDate: date,
    clockInAt: pkt(date, "09:00"),
    clockOutAt: pkt(date, "18:00"),
    status: "closed",
    workedMinutes: worked,
    breakMinutes: 60,
    flags: {},
    ...extra,
  });
  it("rolls up days, ignores superseded originals, and marks past shift days with no session absent", () => {
    const sessions = [
      mk("a", "2026-11-23", 480, { flags: { lateMinutes: 15 } }),
      mk("b", "2026-11-24", 300, { status: "superseded" }),
      mk("c", "2026-11-24", 470),
      mk("d", "2026-11-25", 0, { status: "incomplete", clockOutAt: null, flags: { missingClockOut: true } }),
    ];
    const { days, totals } = buildTimesheet(sessions, "2026-11-23", "2026-11-29", { shift: pktDay, today: "2026-11-28" });
    expect(days).toHaveLength(7);
    expect(totals.workedMinutes).toBe(950);
    expect(totals.daysWorked).toBe(3);
    expect(totals.lateCount).toBe(1);
    expect(totals.missingCount).toBe(1);
    expect(totals.absentCount).toBe(2); // Thu 26, Fri 27
    expect(totals.expectedMinutes).toBe(5 * 480);
    expect(days[1].sessions.map((s) => s.id)).toEqual(["b", "c"]);
    expect(days[5].isShiftDay).toBe(false); // Saturday
    expect(days[4].absent).toBe(true); // Fri 27 (past)
  });
  it("adds the running time of an open session", () => {
    const open = mk("o", "2026-11-24", 0, { status: "open", clockOutAt: null, breakMinutes: 0 });
    const { totals } = buildTimesheet([open], "2026-11-24", "2026-11-24", { shift: pktDay, today: "2026-11-24", liveNow: pkt("2026-11-24", "12:30"), openBreakMinutes: 15 });
    expect(totals.workedMinutes).toBe(210 - 15);
  });
  it("does not mark excluded dates (holidays/leave) absent", () => {
    const { totals } = buildTimesheet([], "2026-11-23", "2026-11-24", { shift: pktDay, today: "2026-11-30", excludedDates: new Set(["2026-11-23"]) });
    expect(totals.absentCount).toBe(1);
  });
  it("builds ISO weeks and weekly subtotals", () => {
    expect(weekRange("2026-11-26")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(weekRange("2026-11-29")).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    const { days } = buildTimesheet([mk("a", "2026-11-23", 480), mk("b", "2026-12-01", 400)], "2026-11-23", "2026-12-06", { shift: pktDay, today: "2026-12-10" });
    expect(weeklySubtotals(days)).toEqual([
      { from: "2026-11-23", to: "2026-11-29", workedMinutes: 480, daysWorked: 1 },
      { from: "2026-11-30", to: "2026-12-06", workedMinutes: 400, daysWorked: 1 },
    ]);
  });
  it("formats durations", () => {
    expect(formatMinutes(0)).toBe("0m");
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(485)).toBe("8h 05m");
    expect(decimalHours(485)).toBe("8.08");
  });
});

describe("timezone overlap (ATT-07)", () => {
  it("finds no overlap between PKT and ET business hours in either season, and a full overlap for a US-anchored shift", () => {
    expect(businessOverlap("2026-11-24", BUSINESS_HOURS[0], BUSINESS_HOURS[1]).minutes).toBe(0);
    expect(businessOverlap("2027-06-15", BUSINESS_HOURS[0], BUSINESS_HOURS[1]).minutes).toBe(0);
    const shiftHours = { timezone: ET, start: "09:00", end: "17:00", label: "US overlap" };
    expect(businessOverlap("2026-11-24", shiftHours, BUSINESS_HOURS[1]).minutes).toBe(480);
    const pktLate = { timezone: PKT, start: "14:00", end: "23:00", label: "PKT late" };
    // 14:00–23:00 PKT = 04:00–13:00 EST → 4h overlap with 09:00–17:00 ET; in EDT 05:00–14:00 → 5h.
    expect(businessOverlap("2026-11-24", pktLate, BUSINESS_HOURS[1]).minutes).toBe(240);
    expect(businessOverlap("2027-06-15", pktLate, BUSINESS_HOURS[1]).minutes).toBe(300);
  });
  it("builds office hours from the configured zones (one office or two)", () => {
    expect(officeHours(["America/New_York"])).toEqual([{ timezone: "America/New_York", start: "09:00", end: "17:00", label: "New York" }]);
    const two = officeHours(["Europe/London", "Asia/Kolkata"], "09:00", "18:00");
    expect(two.map((h) => h.label)).toEqual(["London", "Kolkata"]);
    // 09:00–18:00 London vs 09:00–18:00 Kolkata in November (GMT vs IST, 5h30 apart): 3h30 overlap.
    expect(businessOverlap("2026-11-24", two[0], two[1]).minutes).toBe(210);
  });
  it("knows whether an instant is inside a zone's business hours", () => {
    expect(withinBusinessHours(pkt("2026-11-24", "10:00"), BUSINESS_HOURS[0])).toBe(true);
    expect(withinBusinessHours(pkt("2026-11-24", "10:00"), BUSINESS_HOURS[1])).toBe(false);
    expect(withinBusinessHours(pkt("2026-11-24", "20:00"), BUSINESS_HOURS[1])).toBe(true); // 10:00 EST
    expect(withinBusinessHours(pkt("2026-11-28", "10:00"), BUSINESS_HOURS[0])).toBe(false); // Saturday
  });
});

describe("CSV export escaping", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvField('Ali, "QA"')).toBe('"Ali, ""QA"""');
    expect(csvField("line1\nline2")).toBe('"line1\nline2"');
    expect(csvField(null)).toBe("");
  });
  it("neutralises spreadsheet formulas but keeps negative numbers", () => {
    expect(csvField("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvField("+1 555")).toBe("'+1 555");
    expect(csvField("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvField("-15")).toBe("-15");
    expect(csvField(-15)).toBe("-15");
  });
  it("joins rows with CRLF", () => {
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("a,b\r\n1,x\r\n");
  });
});

describe("off-shift clock-ins after the shift ended (review: evening US calls)", () => {
  it("never closes an evening session on a PK day shift minutes after it opens", () => {
    // 22:30 PKT is 4h30m after a 09:00–18:00 PKT shift ended: off-shift, same calendar day.
    const at = pkt("2027-03-25", "22:30");
    expect(clockInAttribution(at, pktDay, PKT)).toEqual({ workDate: "2027-03-25", offShift: true });
    // Off-shift sessions carry no shift end; the open-time policy applies.
    const s = { clockInAt: at, shiftEndAt: null };
    expect(openSessionState(s, pkt("2027-03-25", "22:40"))).toBe("ok");
    expect(openSessionState(s, pkt("2027-03-26", "08:29"))).toBe("ok"); // 9h59m open
    expect(openSessionState(s, pkt("2027-03-26", "08:30"))).toBe("remind");
    // Not late against the shift that already ended.
    expect(computeFlags(pktDay, "2027-03-25", at, null)).toEqual({ offShift: true });
    expect(computeFlags(pktDay, "2027-03-25", at, pkt("2027-03-25", "23:30"))).toEqual({ offShift: true });
  });

  it("measures a legacy snapshot from the clock-in when it opened after its shift end", () => {
    // Rows written before the fix kept the finished window's end as shiftEndAt.
    const legacy = { clockInAt: pkt("2027-03-25", "22:30"), shiftEndAt: pkt("2027-03-25", "18:00") };
    expect(openSessionState(legacy, pkt("2027-03-25", "22:40"))).toBe("ok");
    expect(openSessionState(legacy, pkt("2027-03-26", "08:29"))).toBe("ok");
    expect(openSessionState(legacy, pkt("2027-03-26", "14:30"))).toBe("flag"); // 16h open
  });

  it("files a mid-morning PKT punch on a US-hours shift on the New York calendar date, not yesterday", () => {
    // 10:15 PKT on 24 Nov = 00:15 EST on 24 Nov, 7h15m after the 23 Nov shift ended.
    const at = pkt("2026-11-24", "10:15");
    expect(clockInAttribution(at, usOverlap, PKT)).toEqual({ workDate: "2026-11-24", offShift: true });
    expect(workDateForClockIn(at, usOverlap, PKT)).toBe("2026-11-24");
    // 15 minutes later it is still fine; it is not late against the shift that ended.
    expect(openSessionState({ clockInAt: at, shiftEndAt: null }, pkt("2026-11-24", "10:30"))).toBe("ok");
    expect(computeFlags(usOverlap, "2026-11-24", at, pkt("2026-11-24", "12:00"))).toEqual({ offShift: true });
  });

  it("keeps a punch just after the shift on that shift's work date (overtime) and an early-bird punch on-shift", () => {
    expect(clockInAttribution(pkt("2026-11-24", "19:00"), pktDay, PKT)).toEqual({ workDate: "2026-11-24", offShift: true });
    expect(clockInAttribution(pkt("2026-11-24", "08:30"), pktDay, PKT)).toEqual({ workDate: "2026-11-24", offShift: false });
    expect(clockInAttribution(pkt("2026-11-24", "12:00"), pktDay, PKT)).toEqual({ workDate: "2026-11-24", offShift: false });
    // Night shift: 06:30 PKT is just after the 21:00–06:00 shift dated the previous day.
    expect(clockInAttribution(pkt("2026-11-21", "06:30"), pktNight, PKT)).toEqual({ workDate: "2026-11-20", offShift: true });
  });

  it("still reminds and flags an on-shift session from the shift end", () => {
    const s = { clockInAt: pkt("2026-11-24", "09:00"), shiftEndAt: pkt("2026-11-24", "18:00") };
    expect(openSessionState(s, pkt("2026-11-24", "18:30"))).toBe("remind");
    expect(openSessionState(s, pkt("2026-11-24", "22:00"))).toBe("flag");
  });
});

describe("split days (review: errand mid-day)", () => {
  it("judges late on the first on-shift session and early on the last", () => {
    const a = { clockInAt: pkt("2027-03-29", "09:00"), flags: computeFlags(pktDay, "2027-03-29", pkt("2027-03-29", "09:00"), pkt("2027-03-29", "13:00")) };
    const b = { clockInAt: pkt("2027-03-29", "14:00"), flags: computeFlags(pktDay, "2027-03-29", pkt("2027-03-29", "14:00"), pkt("2027-03-29", "18:00")) };
    expect(a.flags).toEqual({ earlyMinutes: 300 });
    expect(b.flags).toEqual({ lateMinutes: 300 });
    expect(normalizeDayFlags([a, b])).toEqual([{}, {}]);
    // Index-aligned even when given out of order.
    expect(normalizeDayFlags([b, a])).toEqual([{}, {}]);
  });

  it("keeps a real late arrival and a real early departure on a split day", () => {
    const a = { clockInAt: pkt("2027-03-29", "09:40"), flags: computeFlags(pktDay, "2027-03-29", pkt("2027-03-29", "09:40"), pkt("2027-03-29", "13:00")) };
    const b = { clockInAt: pkt("2027-03-29", "14:00"), flags: computeFlags(pktDay, "2027-03-29", pkt("2027-03-29", "14:00"), pkt("2027-03-29", "17:00")) };
    expect(normalizeDayFlags([a, b])).toEqual([{ lateMinutes: 40 }, { earlyMinutes: 60 }]);
  });

  it("ignores off-shift sessions when picking the first/last on-shift session", () => {
    const morning = { clockInAt: pkt("2027-03-29", "09:30"), flags: computeFlags(pktDay, "2027-03-29", pkt("2027-03-29", "09:30"), pkt("2027-03-29", "18:00")) };
    const evening = { clockInAt: pkt("2027-03-29", "22:30"), flags: computeFlags(pktDay, "2027-03-29", pkt("2027-03-29", "22:30"), pkt("2027-03-29", "23:30")) };
    expect(normalizeDayFlags([morning, evening])).toEqual([{ lateMinutes: 30 }, { offShift: true }]);
  });

  it("does not mark a 09:00–13:00 + 14:00–18:00 day late or early in the timesheet, even from legacy per-session flags", () => {
    const sessions: TimesheetSession[] = [
      { id: "a", workDate: "2027-03-29", clockInAt: pkt("2027-03-29", "09:00"), clockOutAt: pkt("2027-03-29", "13:00"), status: "closed", workedMinutes: 240, breakMinutes: 0, flags: { earlyMinutes: 300 } },
      { id: "b", workDate: "2027-03-29", clockInAt: pkt("2027-03-29", "14:00"), clockOutAt: pkt("2027-03-29", "18:00"), status: "closed", workedMinutes: 240, breakMinutes: 0, flags: { lateMinutes: 300 } },
    ];
    const { days, totals } = buildTimesheet(sessions, "2027-03-29", "2027-03-29", { shift: pktDay, today: "2027-03-30" });
    expect(days[0].late).toBe(false);
    expect(days[0].early).toBe(false);
    expect(totals.lateCount).toBe(0);
    expect(totals.earlyCount).toBe(0);
    expect(totals.workedMinutes).toBe(480);
  });

  it("uses an open session's live break minutes (finished breaks count as break, not work)", () => {
    const open: TimesheetSession = { id: "o", workDate: "2027-03-29", clockInAt: pkt("2027-03-29", "09:00"), clockOutAt: null, status: "open", workedMinutes: 0, breakMinutes: 0, flags: {}, liveBreakMinutes: 60 };
    const { totals } = buildTimesheet([open], "2027-03-29", "2027-03-29", { shift: pktDay, today: "2027-03-29", liveNow: pkt("2027-03-29", "15:00") });
    expect(totals.workedMinutes).toBe(300);
    expect(totals.breakMinutes).toBe(60);
  });
});
