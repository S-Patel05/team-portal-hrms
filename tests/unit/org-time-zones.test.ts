/**
 * Configurable company time zones: the ordered list rules (Settings), the top-bar clock, and
 * attendance date math that follows each person's own zone across DST changes.
 */
import { describe, expect, it } from "vitest";
import {
  addZone,
  allTimeZoneIds,
  canonicalZone,
  clockZones,
  defaultZoneOf,
  MAX_INLINE_CLOCKS,
  MAX_ORG_TIME_ZONES,
  moveZone,
  normalizeTimeZones,
  otherOfficeZone,
  parseZoneList,
  patchZone,
  removeZone,
  setDefaultZone,
  timeZoneListProblems,
  toRegion,
  utcOffsetLabel,
  zoneDisplayName,
  zonesFromIds,
  type OrgTimeZone,
} from "@/platform/region";
import { localDate, shiftWindow } from "@/platform/time";
import { clockInAttribution, workDateForClockIn, type ShiftRule } from "@/modules/attendance/rules";
import { parseProductionSetupEnv } from "@/platform/seed/production-people";

const z = (id: string, extra: Partial<OrgTimeZone> = {}): OrgTimeZone => ({ id, label: null, clock: true, isDefault: false, ...extra });

describe("the zone list", () => {
  it("normalises stored data: unknown zones, repeats and extra defaults are dropped", () => {
    const list = normalizeTimeZones([z("Europe/London"), z("Mars/Olympus"), z("Europe/London", { isDefault: true }), z("Asia/Kolkata", { isDefault: true }), z("utc", { isDefault: true, label: "  HQ  " })]);
    expect(list.map((x) => x.id)).toEqual(["Europe/London", "Asia/Kolkata", "UTC"]);
    expect(list.filter((x) => x.isDefault).map((x) => x.id)).toEqual(["Asia/Kolkata"]);
    expect(list[2]!.label).toBe("HQ");
  });

  it("makes the first zone the default when none is marked, and caps the length", () => {
    expect(defaultZoneOf(normalizeTimeZones([z("Asia/Tokyo"), z("Europe/Paris")]))).toBe("Asia/Tokyo");
    const many = allTimeZoneIds().slice(0, MAX_ORG_TIME_ZONES + 5).map((id) => z(id));
    expect(normalizeTimeZones(many)).toHaveLength(MAX_ORG_TIME_ZONES);
    expect(normalizeTimeZones("nope")).toEqual([]);
  });

  it("assumes nothing: an empty list means UTC and is refused on save", () => {
    expect(defaultZoneOf([])).toBe("UTC");
    expect(toRegion({ timeZones: [] })).toMatchObject({ timeZones: [], defaultTimezone: "UTC" });
    expect(timeZoneListProblems([])).toEqual(["Add at least one time zone"]);
  });

  it("validates a submitted list", () => {
    expect(timeZoneListProblems([z("Europe/London", { isDefault: true }), z("Asia/Kolkata")])).toEqual([]);
    expect(timeZoneListProblems([z("Europe/London"), z("Asia/Kolkata")])).toContain("Mark exactly one time zone as the company default");
    expect(timeZoneListProblems([z("Europe/London", { isDefault: true }), z("Europe/London", { isDefault: true })])).toEqual(
      expect.arrayContaining(["Each time zone can be listed once", "Mark exactly one time zone as the company default"]),
    );
    expect(timeZoneListProblems([z("Nowhere/Land", { isDefault: true })])).toEqual(["Unknown time zone: Nowhere/Land"]);
    expect(timeZoneListProblems([z("UTC", { isDefault: true, label: "x".repeat(41) })])).toEqual(["Keep labels to 40 characters"]);
  });

  it("adds, removes, reorders and re-defaults", () => {
    let list = addZone([], "Europe/London");
    expect(list).toEqual([{ id: "Europe/London", label: null, clock: true, isDefault: true }]);
    list = addZone(addZone(list, "Asia/Kolkata"), "America/Chicago");
    expect(addZone(list, "Asia/Kolkata")).toEqual(list); // no repeats
    expect(addZone(list, "Bad/Zone")).toEqual(list);
    list = moveZone(list, "America/Chicago", -1);
    expect(list.map((x) => x.id)).toEqual(["Europe/London", "America/Chicago", "Asia/Kolkata"]);
    expect(moveZone(list, "Europe/London", -1).map((x) => x.id)).toEqual(list.map((x) => x.id)); // clamped
    list = setDefaultZone(list, "Asia/Kolkata");
    expect(defaultZoneOf(list)).toBe("Asia/Kolkata");
    list = removeZone(list, "Asia/Kolkata");
    expect(defaultZoneOf(list)).toBe("Europe/London"); // the first remaining zone takes over
    list = patchZone(list, "America/Chicago", { label: "Chicago office", clock: false });
    expect(zoneDisplayName(list[1]!)).toBe("Chicago office");
    expect(zoneDisplayName(list[0]!)).toBe("London");
  });

  it("puts new zones on the clock until the inline cap", () => {
    let list: OrgTimeZone[] = [];
    for (const id of ["UTC", "Europe/London", "Asia/Kolkata", "Asia/Tokyo", "America/Denver", "Africa/Lagos"]) list = addZone(list, id);
    expect(list.filter((x) => x.clock)).toHaveLength(MAX_INLINE_CLOCKS);
  });

  it("parses SETUP_TIME_ZONES (first = default) and canonicalises ids", () => {
    expect(parseZoneList(" Europe/London, utc ,Europe/London, Mars/Base")).toEqual({ zones: ["Europe/London", "UTC"], invalid: ["Mars/Base"] });
    expect(parseZoneList("")).toEqual({ zones: [], invalid: [] });
    expect(canonicalZone("not a zone")).toBeNull();
    expect(defaultZoneOf(zonesFromIds(["Asia/Singapore", "Europe/Berlin"]))).toBe("Asia/Singapore");
  });

  it("names the current UTC offset, DST included", () => {
    expect(utcOffsetLabel("America/New_York", new Date("2026-01-15T12:00:00Z"))).toBe("UTC−05:00");
    expect(utcOffsetLabel("America/New_York", new Date("2026-07-15T12:00:00Z"))).toBe("UTC−04:00");
    expect(utcOffsetLabel("Asia/Kolkata", new Date("2026-07-15T12:00:00Z"))).toBe("UTC+05:30");
    expect(utcOffsetLabel("UTC")).toBe("UTC");
    expect(allTimeZoneIds()).toEqual(expect.arrayContaining(["UTC", "Europe/London", "Pacific/Auckland"]));
  });
});

describe("the top-bar clock", () => {
  const region = toRegion({
    timeZones: [z("Europe/London", { isDefault: true }), z("Asia/Kolkata"), z("America/Chicago", { clock: false }), z("Asia/Tokyo"), z("Australia/Sydney"), z("America/Denver")],
  });
  it("lists the viewer's zone first, then the zones marked for the clock, without repeats", () => {
    expect(clockZones("Asia/Kolkata", region)).toEqual(["Asia/Kolkata", "Europe/London", "Asia/Tokyo", "Australia/Sydney", "America/Denver"]);
    expect(clockZones("America/Chicago", region)[0]).toBe("America/Chicago");
  });
  it("compares a person's zone with the company default first", () => {
    expect(otherOfficeZone("Asia/Kolkata", region)).toBe("Europe/London");
    expect(otherOfficeZone("Europe/London", region)).toBe("Asia/Kolkata");
    expect(otherOfficeZone("Europe/London", toRegion({ timeZones: zonesFromIds(["Europe/London"]) }))).toBeNull();
  });
});

describe("attendance follows each person's own zone", () => {
  const day = (tz: string): ShiftRule => ({ timezone: tz, startLocal: "09:00", endLocal: "17:00", workDays: [1, 2, 3, 4, 5], graceLateMinutes: 10, graceEarlyMinutes: 10 });

  it("counts the business day in the employee's zone, not the company default", () => {
    // 2026-07-01 03:30Z: still June 30 in Chicago, already July 1 in Auckland and London.
    const at = new Date("2026-07-01T03:30:00Z");
    expect(workDateForClockIn(at, null, "America/Chicago")).toBe("2026-06-30");
    expect(workDateForClockIn(at, null, "Pacific/Auckland")).toBe("2026-07-01");
    expect(workDateForClockIn(at, null, "Europe/London")).toBe("2026-07-01");
  });

  it("moves a US shift by an hour in UTC across the US DST change (8 March 2026)", () => {
    expect(shiftWindow("2026-03-06", { timezone: "America/New_York", start: "09:00", end: "17:00" }).start.toISOString()).toBe("2026-03-06T14:00:00.000Z");
    expect(shiftWindow("2026-03-09", { timezone: "America/New_York", start: "09:00", end: "17:00" }).start.toISOString()).toBe("2026-03-09T13:00:00.000Z");
    // The same 13:30Z punch is on time on Monday after the change, and 30 minutes early the Friday before.
    expect(clockInAttribution(new Date("2026-03-09T13:30:00Z"), day("America/New_York"), "Asia/Kolkata")).toEqual({ workDate: "2026-03-09", offShift: false });
    expect(clockInAttribution(new Date("2026-03-06T13:30:00Z"), day("America/New_York"), "Asia/Kolkata")).toEqual({ workDate: "2026-03-06", offShift: false });
  });

  it("credits a night shift across the UK clock change (25 October 2026) to the evening it started", () => {
    const night: ShiftRule = { ...day("Europe/London"), startLocal: "22:00", endLocal: "06:00" };
    const w = shiftWindow("2026-10-24", { timezone: "Europe/London", start: "22:00", end: "06:00" });
    // 22:00 BST (21:00Z) to 06:00 GMT (06:00Z): nine hours on the night the clocks go back.
    expect(w.durationMinutes).toBe(9 * 60);
    expect(workDateForClockIn(new Date("2026-10-25T01:30:00Z"), night, "Europe/London")).toBe("2026-10-24");
  });

  it("keeps a zone without DST steady while a DST zone moves (the overlap shifts by an hour)", () => {
    const winter = new Date("2026-01-15T14:00:00Z");
    const summer = new Date("2026-07-15T13:00:00Z");
    // 09:00 in New York both times; Kolkata reads 19:30 both times because India has no DST.
    expect(localDate(winter, "Asia/Kolkata")).toBe("2026-01-15");
    expect(utcOffsetLabel("Asia/Kolkata", winter)).toBe(utcOffsetLabel("Asia/Kolkata", summer));
    expect(utcOffsetLabel("America/New_York", winter)).not.toBe(utcOffsetLabel("America/New_York", summer));
  });
});

describe("production setup zones", () => {
  const ENV = { SETUP_ORG_NAME: "Example Co", SETUP_ORG_DOMAIN: "example.com", SETUP_OWNER_EMAIL: "morgan@example.com", SETUP_OWNER_NAME: "Morgan Hale", SETUP_SUPERADMIN_EMAILS: "" };
  const NOW = new Date("2026-11-26T12:00:00Z");
  it("takes SETUP_TIME_ZONES in order, the first as the default", () => {
    const p = parseProductionSetupEnv({ ...ENV, SETUP_TIME_ZONES: "Europe/London, Asia/Kolkata" }, NOW);
    expect(p.org).toMatchObject({ timezone: "Europe/London", timeZones: ["Europe/London", "Asia/Kolkata"] });
    expect(p.people[0]!.timezone).toBe("Europe/London");
  });
  it("falls back to UTC with no zones chosen, so the Launch hub asks", () => {
    const p = parseProductionSetupEnv(ENV, NOW);
    expect(p.org).toMatchObject({ timezone: "UTC", timeZones: [] });
  });
  it("still reads the older single SETUP_TIMEZONE, and reports unknown zones", () => {
    expect(parseProductionSetupEnv({ ...ENV, SETUP_TIMEZONE: "Asia/Tokyo" }, NOW).org.timeZones).toEqual(["Asia/Tokyo"]);
    expect(() => parseProductionSetupEnv({ ...ENV, SETUP_TIME_ZONES: "Europe/London, Mars/Base" }, NOW)).toThrow(/SETUP_TIME_ZONES "Mars\/Base"/);
  });

  it("appends the older SETUP_SECOND_TIMEZONE to the list", () => {
    expect(parseProductionSetupEnv({ ...ENV, SETUP_TIMEZONE: "Asia/Tokyo", SETUP_SECOND_TIMEZONE: "Europe/London" }, NOW).org.timeZones).toEqual(["Asia/Tokyo", "Europe/London"]);
    expect(parseProductionSetupEnv({ ...ENV, SETUP_TIME_ZONES: "Asia/Tokyo, Europe/London", SETUP_SECOND_TIMEZONE: "Europe/London" }, NOW).org.timeZones).toEqual(["Asia/Tokyo", "Europe/London"]);
    expect(parseProductionSetupEnv({ ...ENV, SETUP_SECOND_TIMEZONE: "Europe/London" }, NOW).org.timeZones).toEqual(["UTC", "Europe/London"]);
  });
});
