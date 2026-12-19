import { describe, expect, it } from "vitest";
import { localDate, localTime, zonedInstant } from "@/platform/time";
import { describeExpiry, effectivePresence, isSettableStatus, resolveExpiry, SETTABLE_STATUSES, STATUS_META, type AttendanceFacts, type StoredPresence } from "./statuses";

const PKT = "Asia/Karachi";
const ET = "America/New_York";
const now = zonedInstant("2026-11-24", "14:10", PKT);
const notWorking: AttendanceFacts = { open: false, breakKind: null, clockedOutToday: false, since: null };
const working: AttendanceFacts = { open: true, breakKind: null, clockedOutToday: false, since: zonedInstant("2026-11-24", "09:02", PKT) };

const manual = (over: Partial<StoredPresence> = {}): StoredPresence => ({
  status: "in_meeting",
  message: "Design review with Atlas",
  expiresAt: new Date(now.getTime() + 30 * 60_000),
  source: "manual",
  setAt: new Date(now.getTime() - 5 * 60_000),
  ...over,
});

describe("status vocabulary (PRES-01)", () => {
  it("offers every required status, including Prayer break and Focus / Do not disturb", () => {
    const labels = SETTABLE_STATUSES.map((s) => STATUS_META[s].label);
    expect(labels).toEqual(["Available", "Away from desk", "In a meeting", "On break", "Lunch", "Prayer break", "Focus / Do not disturb", "Off for the day"]);
    expect(isSettableStatus("on_leave")).toBe(false);
    expect(isSettableStatus("offline")).toBe(false);
  });
});

describe("expiry presets (PRES-02)", () => {
  it("resolves relative presets", () => {
    expect(resolveExpiry("30m", now, PKT)!.getTime() - now.getTime()).toBe(30 * 60_000);
    expect(resolveExpiry("never", now, PKT)).toBeNull();
  });
  it("resolves 'until 3 PM' in the person's own zone, rolling to tomorrow if past", () => {
    const at = resolveExpiry("until_time", now, PKT, "15:00")!;
    expect(localTime(at, PKT)).toBe("15:00");
    expect(localDate(at, PKT)).toBe("2026-11-24");
    const past = resolveExpiry("until_time", now, PKT, "09:00")!;
    expect(localDate(past, PKT)).toBe("2026-11-25");
    expect(() => resolveExpiry("until_time", now, PKT, "3pm")).toThrow();
  });
  it("'until tomorrow' is the next local midnight, even for a US colleague", () => {
    const pk = resolveExpiry("tomorrow", now, PKT)!;
    expect(localDate(pk, PKT)).toBe("2026-11-25");
    expect(localTime(pk, PKT)).toBe("00:00");
    const us = resolveExpiry("tomorrow", now, ET)!; // 04:10 ET on the 24th
    expect(localDate(us, ET)).toBe("2026-11-25");
    expect(localTime(us, ET)).toBe("00:00");
  });
  it("describes the remaining time", () => {
    expect(describeExpiry(new Date(now.getTime() + 25 * 60_000), now, PKT)).toBe("for 25 more min");
    expect(describeExpiry(resolveExpiry("until_time", now, PKT, "17:00"), now, PKT)).toBe("until 5:00 PM");
    expect(describeExpiry(resolveExpiry("tomorrow", now, PKT), now, PKT)).toBe("until tomorrow");
    expect(describeExpiry(new Date(now.getTime() - 1000), now, PKT)).toBeNull();
    expect(describeExpiry(null, now, PKT)).toBeNull();
  });
});

describe("effective presence (PRES-02/03)", () => {
  it("shows an unexpired manual status with its message", () => {
    const p = effectivePresence({ stored: manual(), attendance: working, leave: null, now });
    expect(p).toMatchObject({ status: "in_meeting", message: "Design review with Atlas", source: "manual" });
  });
  it("reverts an expired manual status to what attendance says, without any job", () => {
    const expired = manual({ expiresAt: new Date(now.getTime() - 1) });
    expect(effectivePresence({ stored: expired, attendance: working, leave: null, now }).status).toBe("available");
    expect(effectivePresence({ stored: expired, attendance: notWorking, leave: null, now }).status).toBe("offline");
  });
  it("derives break kinds, clock-out and not-started states", () => {
    expect(effectivePresence({ stored: null, attendance: { ...working, breakKind: "prayer" }, leave: null, now }).status).toBe("prayer");
    expect(effectivePresence({ stored: null, attendance: { ...working, breakKind: "lunch" }, leave: null, now }).status).toBe("lunch");
    expect(effectivePresence({ stored: null, attendance: { ...working, breakKind: "break" }, leave: null, now }).status).toBe("on_break");
    expect(effectivePresence({ stored: null, attendance: { ...notWorking, clockedOutToday: true }, leave: null, now }).status).toBe("off");
    expect(effectivePresence({ stored: null, attendance: notWorking, leave: null, now }).status).toBe("offline");
  });
  it("shows On leave over a stale manual status, but lets a status set during leave win", () => {
    const leave = { label: "Annual leave", halfDay: false, startsAt: zonedInstant("2026-11-24", "00:00", PKT) };
    const stale = manual({ setAt: zonedInstant("2026-11-23", "17:00", PKT), expiresAt: null });
    expect(effectivePresence({ stored: stale, attendance: notWorking, leave, now })).toMatchObject({ status: "on_leave", message: "Annual leave", source: "leave" });
    const fresh = manual({ setAt: zonedInstant("2026-11-24", "11:00", PKT), status: "available", message: "Checking in briefly" });
    expect(effectivePresence({ stored: fresh, attendance: notWorking, leave, now }).status).toBe("available");
  });
  it("on a half day of leave, someone clocked in is shown as working", () => {
    const leave = { label: "Half day", halfDay: true, startsAt: zonedInstant("2026-11-24", "00:00", PKT) };
    expect(effectivePresence({ stored: null, attendance: working, leave, now }).status).toBe("available");
    expect(effectivePresence({ stored: null, attendance: notWorking, leave, now }).status).toBe("on_leave");
  });
});
