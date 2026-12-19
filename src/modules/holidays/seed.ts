import { and, eq } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import { holidayCalendars, holidays, type HolidayKind } from "./schema";

/**
 * Module "holidays" idempotent seed. Owner: LEAVE.
 * Pakistan (federal gazetted list) and United States (federal + a sample company day after
 * Thanksgiving) for 2026–2027. Islamic holidays depend on moon sighting: 2026 dates are
 * recorded as observed; 2027 Islamic dates are PROVISIONAL until the Ruet-e-Hilal
 * committee announces them, and an admin confirms or moves them in Settings › Leave.
 */

export type HolidaySeed = { date: string; name: string; kind?: HolidayKind; provisional?: boolean; observedFor?: string; note?: string };

export const PK_SOURCE = "Federal holiday list (Cabinet Division). Islamic dates follow the Ruet-e-Hilal announcement.";
export const US_SOURCE = "US federal holidays (OPM), observed dates; plus sample company holidays.";

export const PK_HOLIDAYS: HolidaySeed[] = [
  { date: "2026-02-05", name: "Kashmir Solidarity Day" },
  { date: "2026-03-20", name: "Eid ul Fitr" },
  { date: "2026-03-21", name: "Eid ul Fitr" },
  { date: "2026-03-22", name: "Eid ul Fitr" },
  { date: "2026-03-23", name: "Pakistan Day" },
  { date: "2026-05-01", name: "Labour Day" },
  { date: "2026-05-27", name: "Eid ul Adha" },
  { date: "2026-05-28", name: "Eid ul Adha" },
  { date: "2026-05-28", name: "Youm-e-Takbeer" },
  { date: "2026-05-29", name: "Eid ul Adha" },
  { date: "2026-06-25", name: "Ashura (9 Muharram)" },
  { date: "2026-06-26", name: "Ashura (10 Muharram)" },
  { date: "2026-08-14", name: "Independence Day" },
  { date: "2026-08-26", name: "Eid Milad-un-Nabi" },
  { date: "2026-11-09", name: "Sato Day" },
  { date: "2026-12-25", name: "Quaid-e-Azam Day" },
  { date: "2026-12-26", name: "Christmas (day after)", kind: "optional", note: "Optional holiday for Christian colleagues" },

  { date: "2027-02-05", name: "Kashmir Solidarity Day" },
  { date: "2027-03-10", name: "Eid ul Fitr", provisional: true },
  { date: "2027-03-11", name: "Eid ul Fitr", provisional: true },
  { date: "2027-03-12", name: "Eid ul Fitr", provisional: true },
  { date: "2027-03-23", name: "Pakistan Day" },
  { date: "2027-05-01", name: "Labour Day" },
  { date: "2027-05-17", name: "Eid ul Adha", provisional: true },
  { date: "2027-05-18", name: "Eid ul Adha", provisional: true },
  { date: "2027-05-19", name: "Eid ul Adha", provisional: true },
  { date: "2027-05-28", name: "Youm-e-Takbeer" },
  { date: "2027-06-14", name: "Ashura (9 Muharram)", provisional: true },
  { date: "2027-06-15", name: "Ashura (10 Muharram)", provisional: true },
  { date: "2027-08-14", name: "Independence Day" },
  { date: "2027-08-15", name: "Eid Milad-un-Nabi", provisional: true },
  { date: "2027-11-09", name: "Sato Day" },
  { date: "2027-12-25", name: "Quaid-e-Azam Day" },
];

export const US_HOLIDAYS: HolidaySeed[] = [
  { date: "2026-01-01", name: "New Year’s Day" },
  { date: "2026-01-19", name: "Martin Luther King Jr. Day" },
  { date: "2026-02-16", name: "Presidents’ Day" },
  { date: "2026-05-25", name: "Memorial Day" },
  { date: "2026-06-19", name: "Juneteenth" },
  { date: "2026-07-03", name: "Independence Day (observed)", observedFor: "2026-07-04" },
  { date: "2026-09-07", name: "Labor Day" },
  { date: "2026-10-12", name: "Columbus Day", kind: "optional" },
  { date: "2026-11-11", name: "Veterans Day", kind: "optional" },
  { date: "2026-11-26", name: "Thanksgiving Day" },
  { date: "2026-11-27", name: "Day after Thanksgiving", kind: "company" },
  { date: "2026-12-25", name: "Christmas Day" },

  { date: "2027-01-01", name: "New Year’s Day" },
  { date: "2027-01-18", name: "Martin Luther King Jr. Day" },
  { date: "2027-02-15", name: "Presidents’ Day" },
  { date: "2027-05-31", name: "Memorial Day" },
  { date: "2027-06-18", name: "Juneteenth (observed)", observedFor: "2027-06-19" },
  { date: "2027-07-05", name: "Independence Day (observed)", observedFor: "2027-07-04" },
  { date: "2027-09-06", name: "Labor Day" },
  { date: "2027-10-11", name: "Columbus Day", kind: "optional" },
  { date: "2027-11-11", name: "Veterans Day", kind: "optional" },
  { date: "2027-11-25", name: "Thanksgiving Day" },
  { date: "2027-11-26", name: "Day after Thanksgiving", kind: "company" },
  { date: "2027-12-24", name: "Christmas Day (observed)", observedFor: "2027-12-25" },
  { date: "2027-12-31", name: "New Year’s Day 2028 (observed)", observedFor: "2028-01-01" },
];

/**
 * Built-in SAMPLE holiday calendars (example data; review before relying on them). The demo seed marks PK as
 * default because the fictional Example Co staff work there; `pnpm db:setup:production` loads only the
 * SETUP_HOLIDAY_CALENDARS codes (default US) and makes the first one the default.
 */
export const HOLIDAY_CALENDARS = [
  { code: "PK", name: "Pakistan", countryNames: ["Pakistan", "PK"], isDefault: true, timezone: "Asia/Karachi", description: "Federal public holidays. Islamic dates are provisional until announced.", list: PK_HOLIDAYS, source: PK_SOURCE },
  { code: "US", name: "United States", countryNames: ["United States", "USA", "US"], isDefault: false, timezone: "America/New_York", description: "Federal holidays on their observed dates, plus sample company days.", list: US_HOLIDAYS, source: US_SOURCE },
];

export const seed: SeedModule | null = {
  name: "holidays",
  async run(ctx) {
    const { db } = ctx;
    const admin = ctx.employeeIdByCode.get("EMP-005") ?? null;
    const cals = HOLIDAY_CALENDARS;
    let added = 0;
    for (const c of cals) {
      await db
        .insert(holidayCalendars)
        .values({ code: c.code, name: c.name, countryNames: c.countryNames, isDefault: c.isDefault, timezone: c.timezone, description: c.description })
        .onConflictDoNothing({ target: holidayCalendars.code });
      const [cal] = await db.select().from(holidayCalendars).where(eq(holidayCalendars.code, c.code));
      for (const h of c.list) {
        const [exists] = await db
          .select({ id: holidays.id })
          .from(holidays)
          .where(and(eq(holidays.calendarId, cal.id), eq(holidays.date, h.date), eq(holidays.name, h.name)));
        if (exists) continue;
        await db.insert(holidays).values({
          calendarId: cal.id,
          date: h.date,
          name: h.name,
          kind: h.kind ?? "public",
          provisional: h.provisional ?? false,
          observedFor: h.observedFor ?? null,
          source: c.source,
          note: h.note ?? null,
          confirmedAt: h.provisional ? null : ctx.now,
          confirmedBy: h.provisional ? null : admin,
          createdBy: admin,
          updatedBy: admin,
        });
        added++;
      }
    }
    ctx.log(`holidays: ${added} added (PK + US, 2026–2027)`);
  },
};
