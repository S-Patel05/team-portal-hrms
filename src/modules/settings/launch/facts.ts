import "server-only";
import { defaultZoneOf, normalizeTimeZones } from "@/platform/region/zones";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { and, count, countDistinct, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { auditLog } from "@/platform/audit/schema";
import { env } from "@/platform/env";
import { notifications } from "@/platform/notifications/schema";
import type { Actor } from "@/platform/authz/actor";
import { getOwnerEmployeeId } from "@/platform/authz/owner";
import { employees, teamTypes, teams } from "@/modules/org/schema";
import { signInAttempts } from "@/modules/identity/schema";
import { shiftTemplates } from "@/modules/attendance/schema";
import { holidayCalendars, holidays } from "@/modules/holidays/schema";
import { leavePolicies, leaveTypes } from "@/modules/leave/schema";
import { compensationRecords } from "@/modules/payroll/schema";
import { finAccounts } from "@/modules/finance/ledger-schema";
import { aiCredentials } from "@/modules/ai/schema";
import { brandKits } from "@/modules/brandkit/schema";
import { extensionGrants } from "@/modules/devices/schema";
import { allowedExtensionIds } from "@/modules/devices/config";
import { loadCompanySettings } from "../service";
import { getEmailStatus } from "../email";
import type { LaunchFacts } from "./steps";

/** The welcome email's notification type (org/notifications.ts). */
export const WELCOME_TYPE = "org.welcome";

/** Where Google sends people back after sign-in: add it to the OAuth client's redirect URIs. */
export function googleRedirectUri(): string {
  const e = env();
  return `${(e.BETTER_AUTH_URL ?? e.APP_URL).replace(/\/+$/, "")}/api/auth/callback/google`;
}

/** The built the Chrome extension zip (`pnpm ext:build`), if this server has one. Newest first. */
export function extensionZipPath(): string | null {
  const dir = path.join(process.cwd(), "extension", ".output");
  try {
    if (!existsSync(dir)) return null;
    const zips = readdirSync(dir)
      .filter((f) => /^portal-chrome-[\w.-]+\.zip$/i.test(f) && !/-sources\.zip$/i.test(f))
      .sort()
      .reverse();
    return zips[0] ? path.join(dir, zips[0]) : null;
  } catch {
    return null;
  }
}

async function num(q: Promise<{ n: number | string | null }[]>): Promise<number> {
  try {
    const [r] = await q;
    return Number(r?.n ?? 0);
  } catch {
    return 0;
  }
}

/** Has a PERSON (not a seed or job) done one of these audited actions? */
async function changedByPerson(actions: string[]): Promise<boolean> {
  const n = await num(
    db
      .select({ n: count() })
      .from(auditLog)
      .where(and(inArray(auditLog.action, actions), eq(auditLog.actorType, "user"), eq(auditLog.outcome, "success"))),
  );
  return n > 0;
}

/**
 * Everything the launch checklist needs, read in parallel: counts and flags only (no names, no money,
 * no secrets). The caller must hold `settings.manage` (the email status checks it).
 */
export async function gatherLaunchFacts(actor: Actor, now = new Date()): Promise<LaunchFacts> {
  // Holidays in the next 12 months: in late November "this year" is nearly over, and next year's
  // dates are the ones leave will count.
  const from = now.toISOString().slice(0, 10);
  const until = new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  const settings = await loadCompanySettings();
  const notSuperAdmin = and(eq(employees.status, "active"), ne(employees.role, "super_admin"));
  // Go live: everyone the welcome emails reach (all active people but the viewer, Super Admins too).
  const notMe = and(eq(employees.status, "active"), ne(employees.id, actor.employeeId));
  // Payroll: everyone active but the Owner (the Owner is not on payroll).
  const ownerId = await getOwnerEmployeeId().catch(() => null);
  const onPayroll = ownerId ? and(eq(employees.status, "active"), ne(employees.id, ownerId)) : eq(employees.status, "active");

  const [
    companySaved,
    brandPublished,
    brandDraft,
    shifts,
    defaultShift,
    shiftChanged,
    calendars,
    holidaysThisYear,
    provisional,
    holidayChanged,
    leaveTypeCount,
    policyCount,
    leaveChanged,
    teamCount,
    teamTypeCount,
    activePeople,
    others,
    withSalary,
    payrollPeople,
    goliveOthers,
    accounts,
    aiAll,
    aiWorking,
    email,
    googleSignIns,
    connected,
    signedIn,
    welcomed,
  ] = await Promise.all([
    changedByPerson(["settings.update"]),
    num(db.select({ n: count() }).from(brandKits).where(isNotNull(brandKits.publishedAt))),
    num(db.select({ n: count() }).from(brandKits).where(isNull(brandKits.publishedAt))),
    num(db.select({ n: count() }).from(shiftTemplates).where(isNull(shiftTemplates.archivedAt))),
    db
      .select({ name: shiftTemplates.name })
      .from(shiftTemplates)
      .where(and(eq(shiftTemplates.isDefault, true), isNull(shiftTemplates.archivedAt)))
      .then((r) => r[0]?.name ?? null)
      .catch(() => null),
    changedByPerson(["attendance.shift.create", "attendance.shift.update", "attendance.shift.set_default", "attendance.shift.assign"]),
    num(db.select({ n: count() }).from(holidayCalendars)),
    num(db.select({ n: count() }).from(holidays).where(and(gte(holidays.date, from), lt(holidays.date, until)))),
    num(
      db
        .select({ n: count() })
        .from(holidays)
        .where(and(eq(holidays.provisional, true), gte(holidays.date, from), lt(holidays.date, until))),
    ),
    changedByPerson(["holiday.create", "holiday.update", "holiday.delete", "holiday.calendar.assign"]),
    num(db.select({ n: count() }).from(leaveTypes).where(eq(leaveTypes.active, true))),
    num(db.select({ n: count() }).from(leavePolicies)),
    changedByPerson(["leave.type.create", "leave.type.update", "leave.policy.update", "leave.policy.version", "leave.settings.update"]),
    num(db.select({ n: count() }).from(teams).where(isNull(teams.archivedAt))),
    num(db.select({ n: count() }).from(teamTypes)),
    num(db.select({ n: count() }).from(employees).where(eq(employees.status, "active"))),
    num(db.select({ n: count() }).from(employees).where(notSuperAdmin)),
    num(
      db
        .select({ n: countDistinct(compensationRecords.employeeId) })
        .from(compensationRecords)
        .innerJoin(employees, eq(employees.id, compensationRecords.employeeId))
        .where(onPayroll),
    ),
    num(db.select({ n: count() }).from(employees).where(onPayroll)),
    num(db.select({ n: count() }).from(employees).where(notMe)),
    num(db.select({ n: count() }).from(finAccounts).where(isNull(finAccounts.archivedAt))),
    num(db.select({ n: count() }).from(aiCredentials).where(isNull(aiCredentials.removedAt))),
    num(
      db
        .select({ n: count() })
        .from(aiCredentials)
        .where(and(isNull(aiCredentials.removedAt), eq(aiCredentials.enabled, true), sql`(${aiCredentials.testStatus} = 'ok' OR ${aiCredentials.lastSuccessAt} IS NOT NULL)`)),
    ),
    getEmailStatus(actor),
    num(db.select({ n: count() }).from(signInAttempts).where(and(eq(signInAttempts.method, "google"), eq(signInAttempts.outcome, "allowed")))),
    num(db.select({ n: count() }).from(extensionGrants).where(isNull(extensionGrants.revokedAt))),
    num(
      db
        .select({ n: countDistinct(signInAttempts.employeeId) })
        .from(signInAttempts)
        .innerJoin(employees, eq(employees.id, signInAttempts.employeeId))
        .where(and(eq(signInAttempts.outcome, "allowed"), notMe)),
    ),
    num(
      db
        .select({ n: countDistinct(notifications.recipientId) })
        .from(notifications)
        .innerJoin(employees, eq(employees.id, notifications.recipientId))
        .where(and(eq(notifications.type, WELCOME_TYPE), notMe)),
    ),
  ]);

  const google = Boolean(env().GOOGLE_CLIENT_ID && env().GOOGLE_CLIENT_SECRET);
  const sending = email.driver !== "log";
  return {
    company: {
      logo: Boolean(settings.logoFileId),
      saved: companySaved,
      name: settings.name,
      timeZones: normalizeTimeZones(settings.timeZones).map((z) => z.id),
      defaultTimezone: defaultZoneOf(normalizeTimeZones(settings.timeZones)),
      baseCurrency: settings.baseCurrency,
      payoutCurrency: settings.payoutCurrency,
      workWeek: settings.workWeek,
    },
    brand: { published: brandPublished > 0, draft: brandDraft > 0 },
    schedule: { shifts, defaultShift, changedByPerson: shiftChanged },
    holidays: { calendars, thisYear: holidaysThisYear, provisional, changedByPerson: holidayChanged },
    leave: { types: leaveTypeCount, policies: policyCount, changedByPerson: leaveChanged },
    teams: { teams: teamCount, teamTypes: teamTypeCount },
    people: { active: activePeople, others },
    payroll: { withSalary, active: payrollPeople },
    finance: { accounts },
    ai: { credentials: aiAll, working: aiWorking },
    email: { sending, configured: email.configured, lastTestOk: email.lastTest ? email.lastTest.ok : null, devMode: Boolean(email.devMode) },
    google: { configured: google, redirectUri: googleRedirectUri(), googleSignIns },
    extension: { allowedIds: allowedExtensionIds().length, connected, zipAvailable: extensionZipPath() !== null },
    golive: { others: goliveOthers, signedIn, welcomed },
  };
}
