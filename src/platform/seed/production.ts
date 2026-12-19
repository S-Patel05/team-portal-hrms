/**
 * Production setup (`pnpm db:setup:production`, scripts/setup-production.ts).
 *
 * A clean company: every CONFIGURATION row the portal needs to work, the organisation and the
 * first accounts named by the SETUP_* environment variables (see `production-people.ts`): the
 * Owner and any further Super Admins. NOTHING else: no demo people, teams, tasks, EODs, leave,
 * attendance, payroll runs, slips, expenses, invoices, clients, projects, specs, proposals,
 * chat, My space, demos, share links, notifications or audit entries. Idempotent: every row is
 * matched by its natural key and re-running with the same variables changes nothing.
 *
 * Seed audit (configuration vs demo). `pnpm db:seed` (development, the fictional Example Co)
 * keeps doing everything; this file reuses only the configuration half of each module seed:
 *
 * | Seed                              | Configuration (here)                                     | Demo only (never here)                                   |
 * |-----------------------------------|----------------------------------------------------------|----------------------------------------------------------|
 * | platform/seed/base                | company settings (from SETUP_*), team types              | demo people, teams, memberships, alt email, welcome notifications |
 * | org                               | onboarding / offboarding checklist templates              | EMP-014, profiles, schedules, assets, documents, checklists |
 * | holidays                          | the SETUP_HOLIDAY_CALENDARS calendars (default US), current and next year |                                    |
 * | leave                             | leave types, v1 policies ("Review before launch"), settings | opening balances, accruals, requests, approvals          |
 * | attendance                        | one default "Standard day" shift in SETUP_TIMEZONE         | demo shifts, assignments, sessions, breaks, corrections   |
 * | presence                          |                                                           | statuses, leave windows                                  |
 * | payroll                           | 10 + 7 earning/deduction catalogue, payroll settings      | compensation, runs, slips, remittances, disbursements, acks |
 * | finance (+ ledger-seed)           | expense categories, chart of accounts (system + expense), finance settings | vendors, recurring templates, expenses, accounts, invoices, retainers, bills, transfers, statements |
 * | ai                                | model price table, per-task settings, budget row          | (engine seed: usage, runs, sources)                      |
 * | settings, clients, engine, specs, generation, proposals, pricing, brandkit, share, demos, chat, tasks, eod, myspace | none | all of it |
 * | identity, render, vault, connectors, exports, audit-ui, notifications-ui, approvals-ui | none (no seed) | |
 *
 * No logo is stored: until an admin uploads one (Settings or the brand kit), the portal shows
 * its neutral default mark. Compensation is entered in the app (People › Salary), never here.
 *
 * Defaults that live in code, not rows: notification preferences, keyboard shortcuts, UI
 * preferences, approval "seen" receipts (per-person rows appear only when someone changes them).
 */
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { Db, DbOrTx } from "../db/client";
import { getOwnerEmployeeId, recordOwnerIfUnset } from "../authz/owner";
import { companySettings } from "@/modules/settings/schema";
import { allowedEmails, checklistTemplateItems, checklistTemplates, employees, teamTypes, teams } from "@/modules/org/schema";
import { deriveDisplayName } from "@/modules/org/names";
import { provisionUserForEmployee } from "@/modules/identity/service";
import { holidayCalendars, holidays } from "@/modules/holidays/schema";
import { HOLIDAY_CALENDARS } from "@/modules/holidays/seed";
import type { Currency } from "@/platform/money";
import { leavePolicies, leaveTypes } from "@/modules/leave/schema";
import { DEFAULT_LEAVE_TYPES } from "@/modules/leave/seed";
import { getLeaveSettings } from "@/modules/leave/internal";
import { REVIEW_BEFORE_LAUNCH_NOTE } from "@/modules/leave/review";
import { shiftTemplates } from "@/modules/attendance/schema";
import { defaultShiftTemplate } from "@/modules/attendance/seed";
import { CHECKLIST_TEMPLATES } from "@/modules/org/seed";
import { PRODUCTION_LINE_CODES, seedLineCatalogue } from "@/modules/payroll/seed";
import { getPayrollSettingsRow } from "@/modules/payroll/internal";
import { expenseCategories } from "@/modules/finance/schema";
import { finAccounts } from "@/modules/finance/ledger-schema";
import { EXPENSE_CATEGORIES } from "@/modules/finance/seed";
import { CHART_EXPENSE_CATEGORIES, DEMO_ACCOUNT_NAMES } from "@/modules/finance/ledger-seed";
import { ensureCategory, ensureSystemCategories } from "@/modules/finance/ledger-core";
import { getFinanceSettingsRow } from "@/modules/finance/service";
import { aiBudgetSettings, aiModelPrices, aiTaskSettings } from "@/modules/ai/schema";
import { DEFAULT_BUDGET, DEFAULT_PRICES, defaultPriceRow } from "@/modules/ai/settings";
import { AI_TASKS, DEFAULT_MODEL } from "@/modules/ai/types";
import { clients } from "@/modules/clients/schema";
import { SEED_CLIENTS } from "@/modules/clients/seed";
import { specDocuments } from "@/modules/specs/schema";
import { SAMPLE_SPEC_TITLE } from "@/modules/specs/seed";
import { proposals } from "@/modules/proposals/schema";
import { SAMPLE_PROPOSAL_TITLE } from "@/modules/proposals/seed";
import { files } from "../storage/schema";
import { normalizeTimeZones, zonesFromIds } from "../region/zones";
import { DEMO_ALTERNATE_EMAIL, SEED_EMPLOYEES, SEED_TEAMS, SEED_TEAM_TYPES } from "./base";
import { parseProductionSetupEnv, ProductionSetupConfigError, productionEmails, type ProductionPerson, type ProductionPlan } from "./production-people";

export {
  parseProductionSetupEnv,
  parseSuperAdminList,
  ProductionSetupConfigError,
  PRODUCTION_SETUP_ENV,
  productionEmails,
  productionOwnerEmail,
  type ProductionOrg,
  type ProductionPerson,
  type ProductionPlan,
} from "./production-people";

/** Configuration tables production setup fills (everything a working company needs). */
export const PRODUCTION_CONFIG_TABLES = [
  "company_settings",
  "team_types",
  "checklist_templates",
  "checklist_template_items",
  "holiday_calendars",
  "holidays",
  "leave_types",
  "leave_policies",
  "leave_settings",
  "shift_templates",
  "pay_line_types",
  "payroll_settings",
  "expense_categories",
  "fin_categories",
  "finance_settings",
  "ai_model_prices",
  "ai_task_settings",
  "ai_budget_settings",
] as const;

/** Rows production setup creates for the configured accounts: exact counts. */
export function productionPeopleRows(plan: ProductionPlan) {
  return { employees: plan.people.length, users: plan.people.length } as const;
}

export class ProductionSetupRefused extends Error {
  constructor(public readonly reasons: string[]) {
    super(
      `Production setup refused: this database is not a clean production database.\n  - ${reasons.join("\n  - ")}\n` +
        "Point DATABASE_URL at a fresh database (create it, then `pnpm db:migrate`) and run again, " +
        "or pass --force-reset to continue anyway. Nothing is ever deleted: --force-reset only adds the configuration and the configured accounts next to what is already there.",
    );
    this.name = "ProductionSetupRefused";
  }
}

/**
 * Why this database is not a clean production database: anyone besides the configured
 * accounts, or a row only the development seed (`pnpm db:seed`) creates. Empty list = safe.
 */
export async function findDemoMarkers(conn: DbOrTx, plan: ProductionPlan): Promise<string[]> {
  const out: string[] = [];
  const emails = productionEmails(plan);
  const demoEmails = [...SEED_EMPLOYEES.map((s) => s.email), "oliver.grant@example.com"].filter((e) => !emails.includes(e));
  const others = await conn
    .select({ code: employees.employeeCode, email: employees.workEmail })
    .from(employees)
    .where(emails.length ? notInArray(sql`lower(${employees.workEmail})`, emails) : sql`true`);
  if (others.length) {
    const demo = others.filter((o) => demoEmails.includes(o.email.toLowerCase()));
    out.push(
      `${others.length} other ${others.length === 1 ? "person" : "people"} besides the configured accounts (${others.slice(0, 4).map((o) => o.code).join(", ")}${others.length > 4 ? ", …" : ""})${demo.length ? `, ${demo.length} from the demo roster` : ""}`,
    );
  }
  const demoTeams = await conn.select({ slug: teams.slug }).from(teams).where(inArray(teams.slug, SEED_TEAMS.map((t) => t.slug)));
  if (demoTeams.length) out.push(`demo teams: ${demoTeams.map((t) => t.slug).join(", ")}`);
  const demoClients = await conn.select({ name: clients.name }).from(clients).where(inArray(clients.name, SEED_CLIENTS.map((c) => c.name)));
  if (demoClients.length) out.push(`demo clients: ${demoClients.map((c) => c.name).join(", ")}`);
  const demoAccounts = await conn.select({ name: finAccounts.name }).from(finAccounts).where(inArray(finAccounts.name, [...DEMO_ACCOUNT_NAMES]));
  if (demoAccounts.length) out.push(`demo bank accounts: ${demoAccounts.map((a) => a.name).join(", ")}`);
  const [spec] = await conn.select({ id: specDocuments.id }).from(specDocuments).where(eq(specDocuments.title, SAMPLE_SPEC_TITLE)).limit(1);
  if (spec) out.push("the demo TableTop v2 specification");
  const [proposal] = await conn.select({ id: proposals.id }).from(proposals).where(eq(proposals.title, SAMPLE_PROPOSAL_TITLE)).limit(1);
  if (proposal) out.push("the demo TableTop v2 proposal");
  const sampleFiles = await conn.select({ id: files.id }).from(files).where(inArray(files.filename, ["sample-signature.png", "sample-seal.png", "sample-logo.png"]));
  if (sampleFiles.length) out.push("the SAMPLE logo/signature/seal brand assets");
  const [alt] = await conn.select({ id: allowedEmails.id }).from(allowedEmails).where(eq(allowedEmails.email, DEMO_ALTERNATE_EMAIL)).limit(1);
  if (alt) out.push("the demo alternate sign-in email");
  return out;
}

export interface SetupOptions {
  /** The organisation and accounts. Default: read from the SETUP_* variables in `env`. */
  plan?: ProductionPlan;
  /** Where SETUP_* variables are read from when `plan` is not given. Default: process.env. */
  env?: Record<string, string | undefined>;
  /** Continue on a database that holds demo data or other people. Never deletes anything. */
  forceReset?: boolean;
  now?: Date;
  log?: (msg: string) => void;
}

export interface SetupResult {
  people: { code: string; email: string; created: boolean }[];
  ownerEmployeeId: string;
  warnings: string[];
}

/** `pnpm db:setup:production`. One transaction; see the file header. */
export async function setupProduction(database: Db, opts: SetupOptions = {}): Promise<SetupResult> {
  const log = opts.log ?? (() => undefined);
  const now = opts.now ?? new Date();
  const plan = opts.plan ?? parseProductionSetupEnv(opts.env ?? process.env, now);
  const unknownCalendars = plan.org.holidayCalendars.filter((c) => !HOLIDAY_CALENDARS.some((h) => h.code === c));
  if (unknownCalendars.length) {
    throw new ProductionSetupConfigError([
      `SETUP_HOLIDAY_CALENDARS: unknown calendar ${unknownCalendars.join(", ")} (built in: ${HOLIDAY_CALENDARS.map((h) => h.code).join(", ")}). Leave it empty and add holidays in Settings › Leave › Holidays.`,
    ]);
  }
  const markers = await findDemoMarkers(database, plan);
  if (markers.length && !opts.forceReset) throw new ProductionSetupRefused(markers);
  const warnings: string[] = [];
  if (markers.length) warnings.push(`--force-reset: continuing next to existing data (${markers.join("; ")}). Nothing was deleted.`);
  const signInDomain = process.env.GOOGLE_WORKSPACE_DOMAIN?.trim().toLowerCase().replace(/^@/, "");
  if (signInDomain && signInDomain !== plan.org.domain) {
    warnings.push(`GOOGLE_WORKSPACE_DOMAIN is ${signInDomain} but SETUP_ORG_DOMAIN is ${plan.org.domain}: sign-in uses GOOGLE_WORKSPACE_DOMAIN, so set both to the same domain.`);
  }

  return database.transaction(async (tx) => {
    await setupCompany(tx, plan, log, warnings);
    const people = await setupPeople(tx, plan, log, warnings);
    const ownerEmployeeId = (await getOwnerEmployeeId(tx))!;
    await setupConfiguration(tx, plan, { now, actorId: ownerEmployeeId, log, warnings });
    return { people: people.map(({ code, email, created }) => ({ code, email, created })), ownerEmployeeId, warnings };
  });
}

async function setupCompany(tx: DbOrTx, plan: ProductionPlan, log: (m: string) => void, warnings: string[]) {
  const { org } = plan;
  const contact = { email: "", phone: "", address: "", website: org.domain };
  await tx
    .insert(companySettings)
    .values({
      id: "company",
      name: org.name,
      legalName: org.legalName,
      contact,
      workspaceDomain: org.domain,
      timeZones: zonesFromIds(org.timeZones),
      baseCurrency: (org.baseCurrency as Currency | undefined) ?? "USD",
      payoutCurrency: (org.payoutCurrency as Currency | undefined) ?? null,
    })
    .onConflictDoNothing();
  // A database bootstrapped by sign-in already has a row with placeholder values: the
  // SETUP_* variables are the source of truth for the fields they name.
  const [s] = await tx.select().from(companySettings).where(eq(companySettings.id, "company"));
  const patch: Partial<typeof companySettings.$inferInsert> = {};
  const set = <K extends "name" | "legalName" | "workspaceDomain">(key: K, value: string, label: string) => {
    if (s[key] === value) return;
    if (s[key]) warnings.push(`Company ${label} changed from "${s[key]}" to "${value}" (from SETUP_*).`);
    patch[key] = value;
  };
  set("name", org.name, "name");
  set("legalName", org.legalName, "legal name");
  set("workspaceDomain", org.domain, "workspace domain");
  // SETUP_TIME_ZONES, when given, is the company's zone list; without it the stored list stays
  // (empty on a new database: days count in UTC and the Launch hub asks for the zones).
  const storedZones = normalizeTimeZones(s.timeZones).map((z) => z.id);
  if (org.timeZones.length && storedZones.join(",") !== org.timeZones.join(",")) {
    if (storedZones.length) warnings.push(`Company time zones changed from "${storedZones.join(", ")}" to "${org.timeZones.join(", ")}" (from SETUP_TIME_ZONES).`);
    patch.timeZones = zonesFromIds(org.timeZones);
  }
  // Optional SETUP_* values: applied only when given, so a re-run never resets what Settings changed.
  if (org.baseCurrency && s.baseCurrency !== org.baseCurrency) patch.baseCurrency = org.baseCurrency as Currency;
  if (org.payoutCurrency && s.payoutCurrency !== org.payoutCurrency) patch.payoutCurrency = org.payoutCurrency as Currency;
  const filled = { ...contact, ...Object.fromEntries(Object.entries(s.contact ?? {}).filter(([, v]) => typeof v === "string" && v.trim())) };
  if (JSON.stringify(filled) !== JSON.stringify(s.contact)) patch.contact = filled;
  if (Object.keys(patch).length) await tx.update(companySettings).set(patch).where(eq(companySettings.id, "company"));
  log(`company settings: ${org.name} (${org.domain}, ${org.timeZones.length ? org.timeZones.join(", ") : "no time zones yet: choose them in the Launch hub"})`);
}

type PersonRow = ProductionPerson & { id: string; created: boolean };

/** The next free EMP-nnn code at or after `wanted`. */
async function freeCode(tx: DbOrTx, wanted: string): Promise<string> {
  let n = Number(wanted.replace(/^EMP-/, ""));
  for (;;) {
    const code = `EMP-${String(n).padStart(3, "0")}`;
    const [taken] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, code));
    if (!taken) return code;
    n++;
  }
}

async function setupPeople(tx: DbOrTx, plan: ProductionPlan, log: (m: string) => void, warnings: string[]): Promise<PersonRow[]> {
  const out: PersonRow[] = [];
  for (const p of plan.people) {
    const [existing] = await tx.select().from(employees).where(sql`lower(${employees.workEmail}) = ${p.email}`);
    const names = { firstName: p.firstName, lastName: p.lastName, workName: p.workName };
    let id: string;
    let code = p.code;
    let created = false;
    if (!existing) {
      code = await freeCode(tx, p.code);
      const [row] = await tx
        .insert(employees)
        .values({
          employeeCode: code,
          ...names,
          displayName: deriveDisplayName(names),
          workEmail: p.email,
          designation: p.designation,
          department: p.department,
          employmentType: p.employmentType,
          workLocation: p.workLocation,
          city: p.city,
          country: p.country,
          dateOfJoining: p.joined,
          timezone: p.timezone,
          role: "super_admin",
          paymentMode: "bank_transfer",
          payCurrency: (plan.org.baseCurrency as Currency | undefined) ?? "USD",
          quietHoursStart: "21:00",
          quietHoursEnd: "08:00",
        })
        .returning({ id: employees.id });
      id = row.id;
      created = true;
      log(`created ${code} ${deriveDisplayName(names)} <${p.email}>`);
    } else {
      id = existing.id;
      code = existing.employeeCode;
      const patch: Partial<typeof employees.$inferInsert> = {};
      // A sign-in bootstrap leaves a placeholder legal name: replace it with the configured one.
      if (existing.legalNameNeedsReview) Object.assign(patch, names, { displayName: deriveDisplayName(names), legalNameNeedsReview: false });
      if (existing.role !== "super_admin") {
        patch.role = "super_admin";
        warnings.push(`${existing.employeeCode} <${p.email}> was ${existing.role}; now super_admin.`);
      }
      if (existing.status !== "active") warnings.push(`${existing.employeeCode} <${p.email}> is ${existing.status}: reactivate them in People.`);
      if (Object.keys(patch).length) await tx.update(employees).set(patch).where(eq(employees.id, id));
    }
    const [e] = await tx.select({ displayName: employees.displayName, userId: employees.userId }).from(employees).where(eq(employees.id, id));
    await provisionUserForEmployee(tx, { id, workEmail: p.email, displayName: e.displayName, userId: e.userId });
    out.push({ ...p, code, id, created });
  }
  const ownerRow = out.find((p) => p.owner)!;
  for (const p of out) {
    if (!p.manager) continue;
    await tx.update(employees).set({ reportingManagerId: ownerRow.id }).where(and(eq(employees.id, p.id), isNull(employees.reportingManagerId)));
  }
  // The Owner (BUILD-CONTRACT §10). An Owner already recorded is never replaced: only the Owner transfers it.
  if (!(await recordOwnerIfUnset(tx, ownerRow.id)) && (await getOwnerEmployeeId(tx)) !== ownerRow.id) {
    warnings.push("Another Owner is already recorded; ownership was not changed (only the Owner can transfer it).");
  }
  // These people exist now: the sign-in bootstrap must never provision them (again).
  const [s] = await tx.select({ consumed: companySettings.bootstrapConsumedEmails }).from(companySettings).where(eq(companySettings.id, "company"));
  const consumed = [...new Set([...(s?.consumed ?? []), ...productionEmails(plan)])];
  if (consumed.length !== (s?.consumed ?? []).length) await tx.update(companySettings).set({ bootstrapConsumedEmails: consumed }).where(eq(companySettings.id, "company"));
  return out;
}

async function setupConfiguration(tx: DbOrTx, plan: ProductionPlan, o: { now: Date; actorId: string; log: (m: string) => void; warnings: string[] }) {
  // Teams are created by the company; the team types they pick from are reference data.
  for (const t of SEED_TEAM_TYPES) await tx.insert(teamTypes).values(t).onConflictDoNothing();

  // Onboarding / offboarding checklist templates.
  for (const t of CHECKLIST_TEMPLATES) {
    const [existing] = await tx.select({ id: checklistTemplates.id }).from(checklistTemplates).where(and(eq(checklistTemplates.kind, t.kind), eq(checklistTemplates.name, t.name)));
    if (existing) continue;
    const [tpl] = await tx.insert(checklistTemplates).values({ kind: t.kind, name: t.name, description: t.description, isDefault: true }).returning({ id: checklistTemplates.id });
    await tx.insert(checklistTemplateItems).values(
      t.items.map(([title, owner, offset, action, description], i) => ({ templateId: tpl.id, title, owner, dueOffsetDays: offset, action, description: description ?? null, sortOrder: (i + 1) * 10 })),
    );
  }

  // Holiday calendars (SETUP_HOLIDAY_CALENDARS): the current and the next year. The first is the default.
  const year = o.now.getUTCFullYear();
  const years = [String(year), String(year + 1)];
  let holidayCount = 0;
  const calendars = plan.org.holidayCalendars.map((code) => HOLIDAY_CALENDARS.find((c) => c.code === code)!);
  for (const [i, c] of calendars.entries()) {
    const [hasDefault] = await tx.select({ id: holidayCalendars.id }).from(holidayCalendars).where(eq(holidayCalendars.isDefault, true)).limit(1);
    await tx
      .insert(holidayCalendars)
      .values({ code: c.code, name: c.name, countryNames: c.countryNames, isDefault: i === 0 && !hasDefault, timezone: c.timezone, description: c.description })
      .onConflictDoNothing({ target: holidayCalendars.code });
    const [cal] = await tx.select({ id: holidayCalendars.id }).from(holidayCalendars).where(eq(holidayCalendars.code, c.code));
    for (const y of years) {
      const list = c.list.filter((h) => h.date.startsWith(`${y}-`));
      if (!list.length) o.warnings.push(`No ${c.name} holidays known for ${y}: add them in Settings › Leave › Holidays.`);
      for (const h of list) {
        const [exists] = await tx.select({ id: holidays.id }).from(holidays).where(and(eq(holidays.calendarId, cal.id), eq(holidays.date, h.date), eq(holidays.name, h.name)));
        if (exists) continue;
        await tx.insert(holidays).values({
          calendarId: cal.id,
          date: h.date,
          name: h.name,
          kind: h.kind ?? "public",
          provisional: h.provisional ?? false,
          observedFor: h.observedFor ?? null,
          source: c.source,
          note: h.note ?? null,
          confirmedAt: h.provisional ? null : o.now,
        });
        holidayCount++;
      }
    }
  }

  // Leave: default types with version-1 policies from 1 January, flagged for review.
  await getLeaveSettings(tx);
  for (const t of DEFAULT_LEAVE_TYPES) {
    await tx.insert(leaveTypes).values({ code: t.code, name: t.name, description: t.description, paid: t.paid, color: t.color, sortOrder: t.sortOrder }).onConflictDoNothing({ target: leaveTypes.code });
    const [type] = await tx.select({ id: leaveTypes.id }).from(leaveTypes).where(eq(leaveTypes.code, t.code));
    const [policy] = await tx.select({ id: leavePolicies.id }).from(leavePolicies).where(eq(leavePolicies.leaveTypeId, type.id)).limit(1);
    if (policy) continue;
    await tx.insert(leavePolicies).values({
      leaveTypeId: type.id,
      version: 1,
      effectiveFrom: `${year}-01-01`,
      accrualMethod: t.policy.accrualMethod,
      annualUnits: t.policy.annualUnits,
      unlimited: t.policy.unlimited ?? false,
      carryOverCapUnits: t.policy.carryOverCapUnits ?? 0,
      carryOverExpiryMonths: t.policy.carryOverExpiryMonths ?? null,
      halfDayAllowed: t.policy.halfDayAllowed ?? true,
      minNoticeDays: t.policy.minNoticeDays ?? 0,
      maxBackdateDays: t.policy.maxBackdateDays ?? 0,
      maxConsecutiveUnits: t.policy.maxConsecutiveUnits ?? null,
      requiresAttachment: t.policy.requiresAttachment ?? false,
      attachmentAfterUnits: t.policy.attachmentAfterUnits ?? null,
      prorateJoiners: t.policy.prorateJoiners ?? true,
      note: REVIEW_BEFORE_LAUNCH_NOTE,
      createdBy: o.actorId,
    });
  }

  // Attendance: one default shift in the company zone (only when there is no default yet).
  const [hasDefaultShift] = await tx.select({ id: shiftTemplates.id }).from(shiftTemplates).where(and(eq(shiftTemplates.isDefault, true), isNull(shiftTemplates.archivedAt)));
  if (!hasDefaultShift) await tx.insert(shiftTemplates).values(defaultShiftTemplate(plan.org.timezone));

  // Payroll: the earning/deduction catalogue, and settings (signatory = the Owner, by legal name).
  await seedLineCatalogue(tx, PRODUCTION_LINE_CODES);
  await getPayrollSettingsRow(tx);

  // Finance: expense categories, the cash book's chart of accounts, settings.
  for (const [name, description] of EXPENSE_CATEGORIES) await tx.insert(expenseCategories).values({ name, description }).onConflictDoNothing();
  await ensureSystemCategories(tx);
  for (const name of CHART_EXPENSE_CATEGORIES) await ensureCategory(tx, "expense", name);
  await getFinanceSettingsRow(tx);

  // AI: price table, per-task model/effort defaults, monthly budget.
  for (const p of DEFAULT_PRICES) await tx.insert(aiModelPrices).values({ ...defaultPriceRow(p), updatedBy: o.actorId }).onConflictDoNothing();
  for (const t of AI_TASKS) {
    await tx
      .insert(aiTaskSettings)
      .values({ taskKey: t.key, provider: "anthropic", model: DEFAULT_MODEL, effort: t.defaultEffort, maxOutputTokens: t.key === "reader" ? 16_000 : 32_000, updatedBy: o.actorId })
      .onConflictDoNothing();
  }
  await tx
    .insert(aiBudgetSettings)
    .values({ id: "default", monthlyBudgetMicros: DEFAULT_BUDGET.monthlyBudgetMicros, perRunCapMicros: DEFAULT_BUDGET.perRunCapMicros, warnAtPercent: DEFAULT_BUDGET.warnAtPercent, updatedBy: o.actorId })
    .onConflictDoNothing();

  o.log(
    `configuration: ${SEED_TEAM_TYPES.length} team types, ${CHECKLIST_TEMPLATES.length} checklist templates, ${plan.org.holidayCalendars.join(" + ") || "no"} holidays ${years.join("–")} (${holidayCount} added), ` +
      `${DEFAULT_LEAVE_TYPES.length} leave types (review before launch), default shift (${plan.org.timezone}), pay line catalogue, ` +
      `${EXPENSE_CATEGORIES.length} expense categories, chart of accounts, ${DEFAULT_PRICES.length} AI prices, ${AI_TASKS.length} AI task settings`,
  );
}
