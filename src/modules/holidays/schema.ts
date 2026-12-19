/**
 * Module "holidays" — owner: LEAVE.
 * Public-holiday calendars are DATA (PITFALLS E3): one calendar per country (PK, US),
 * admin-maintained, with Islamic holidays flagged `provisional` until the moon-sighting
 * committee confirms the date. Employees resolve to a calendar by explicit assignment,
 * else by their `employees.country`, else the default calendar.
 * Re-exported from `src/platform/db/schema.ts`.
 */
import { sql } from "drizzle-orm";
import { boolean, date, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { employees } from "../org/schema";

export const HOLIDAY_KINDS = ["public", "company", "optional"] as const;
export type HolidayKind = (typeof HOLIDAY_KINDS)[number];

export const holidayCalendars = pgTable(
  "holiday_calendars",
  {
    id: pk(),
    /** Short stable code: "PK", "US". */
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    /** `employees.country` values that map to this calendar by default. */
    countryNames: text("country_names").array().notNull().default(sql`'{}'::text[]`),
    /** Used for employees whose country matches no calendar. Exactly one should be default. */
    isDefault: boolean("is_default").notNull().default(false),
    timezone: text("timezone").notNull().default("America/New_York"),
    description: text("description"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("holiday_calendars_one_default_uq").on(t.isDefault).where(sql`${t.isDefault}`)],
);

export const holidays = pgTable(
  "holidays",
  {
    id: pk(),
    calendarId: uuid("calendar_id")
      .notNull()
      .references(() => holidayCalendars.id, { onDelete: "cascade" }),
    /** The day off (for US holidays this is the OBSERVED date, e.g. Friday for a Saturday holiday). */
    date: date("date", { mode: "string" }).notNull(),
    name: text("name").notNull(),
    kind: text("kind").$type<HolidayKind>().notNull().default("public"),
    /** Lunar (Islamic) dates are provisional until confirmed by the Ruet-e-Hilal committee. */
    provisional: boolean("provisional").notNull().default(false),
    /** When the actual holiday falls on a weekend and this row is the observed day. */
    observedFor: date("observed_for", { mode: "string" }),
    /** Where the date comes from (notification, committee announcement). */
    source: text("source"),
    note: text("note"),
    confirmedAt: tstz("confirmed_at"),
    confirmedBy: uuid("confirmed_by").references(() => employees.id, { onDelete: "set null" }),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("holidays_calendar_date_name_uq").on(t.calendarId, t.date, t.name),
    index("holidays_calendar_date_idx").on(t.calendarId, t.date),
  ],
);

/** Explicit per-employee calendar (overrides the country mapping). */
export const employeeHolidayCalendars = pgTable("employee_holiday_calendars", {
  employeeId: uuid("employee_id")
    .primaryKey()
    .references(() => employees.id, { onDelete: "cascade" }),
  calendarId: uuid("calendar_id")
    .notNull()
    .references(() => holidayCalendars.id, { onDelete: "cascade" }),
  updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
