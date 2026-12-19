/** Company settings (singleton row id = 'company'). PEOPLE/settings extends. */
import { integer, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, currency, tstz, updatedAt } from "../../platform/db/columns";
import type { OrgTimeZone } from "../../platform/region/zones";

export type CompanyContactBlock = {
  email: string;
  phone: string;
  address: string;
  website: string;
};

export const companySettings = pgTable("company_settings", {
  id: text("id").primaryKey().default("company"),
  name: text("name").notNull(),
  legalName: text("legal_name").notNull(),
  contact: jsonb("contact").$type<CompanyContactBlock>().notNull(),
  logoFileId: uuid("logo_file_id"),
  /** ISO weekdays that are working days (1 = Monday). */
  workWeek: jsonb("work_week").$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
  /**
   * The company's time zones, in display order (see `@/platform/region/zones`): IANA id, optional
   * label, whether it shows in the top-bar clock, and exactly one default. Empty = not chosen yet
   * (the portal counts days in UTC and the Launch hub asks for them).
   */
  timeZones: jsonb("time_zones").$type<OrgTimeZone[]>().notNull().default([]),
  /** Contract / base currency: salaries, prices and the books are kept in it (ISO 4217). */
  baseCurrency: currency("base_currency").notNull().default("USD"),
  /**
   * Optional payout currency for cross-border payroll: the base currency is sent as one lump sum,
   * converted, and paid out to people in this currency at the recorded (never typed) rate.
   * Null = salaries are paid in the base currency.
   */
  payoutCurrency: currency("payout_currency"),
  workspaceDomain: text("workspace_domain").notNull().default("example.com"),
  fiscalYearStartMonth: integer("fiscal_year_start_month").notNull().default(1),
  // PEOPLE extensions (PLAT-07, ORG-06)
  /** Employee profile fields employees may edit themselves (ORG-06). See SELF_EDITABLE_FIELD_KEYS. */
  selfEditableFields: jsonb("self_editable_fields")
    .$type<string[]>()
    .notNull()
    .default(["phone", "personalEmail", "address", "city", "emergencyContactName", "emergencyContactPhone", "emergencyContactRelation", "bio", "pronouns"]),
  /** Default working hours for new employees, in their own timezone. */
  defaultWorkStart: text("default_work_start").notNull().default("09:00"),
  defaultWorkEnd: text("default_work_end").notNull().default("18:00"),
  /** Default notification quiet hours for new employees. */
  defaultQuietStart: text("default_quiet_start").notNull().default("21:00"),
  defaultQuietEnd: text("default_quiet_end").notNull().default("08:00"),
  /** Short line shown on the sign-in panel and documents. */
  tagline: text("tagline"),
  /**
   * The Owner (BUILD-CONTRACT §10): primary Super Admin and default authorized signatory.
   * Nobody else may demote, deactivate or change the Owner; only the Owner transfers it.
   * No FK (org schema imports would cycle); validated in `platform/authz/owner.ts`.
   */
  ownerEmployeeId: uuid("owner_employee_id"),
  /**
   * Production bootstrap addresses already used (lowercased). Each `BOOTSTRAP_SUPER_ADMIN_EMAILS`
   * address provisions a Super Admin at most ONCE ever; afterwards it is an ordinary address.
   */
  bootstrapConsumedEmails: jsonb("bootstrap_consumed_emails").$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Launch checklist (`/setup`, "Launch the portal"): the choices a Super Admin made for each setup
 * step, saved for the whole company. Most steps tick themselves from the real data (a logo, a team, a
 * person …); this table only holds what the data cannot show: "Skip for now" and "I checked this" (for
 * steps that review defaults, such as the holiday calendars). No row = the step follows its data.
 * No FK on `updated_by` (org schema imports would cycle).
 */
export const launchSteps = pgTable("launch_steps", {
  stepId: text("step_id").primaryKey(),
  state: text("state").$type<"skipped" | "confirmed">().notNull(),
  updatedBy: uuid("updated_by"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * First sign-in onboarding for everyone who is not launching the company (`/welcome`): profile, photo
 * and time zone, alerts, the Chrome extension, three shortcuts and the tour. One row per person; `done`
 * holds the step ids they finished or skipped. No FK (see above).
 */
export const memberOnboarding = pgTable("member_onboarding", {
  employeeId: uuid("employee_id").primaryKey(),
  done: jsonb("done").$type<string[]>().notNull().default([]),
  dismissedAt: tstz("dismissed_at"),
  completedAt: tstz("completed_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
