import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize } from "@/platform/authz/policy";
import { NotFoundError } from "@/platform/errors";
import { publish, channels } from "@/platform/realtime/publish";
import { IMAGE_TYPES, storeFile } from "@/platform/storage";
import type { Actor } from "@/platform/authz/actor";
import { SELF_EDITABLE_FIELD_KEYS, timeZoneSchema } from "@/modules/org/fields";
import { CURRENCY_CODES } from "@/platform/money";
import { defaultZoneOf, MAX_ZONE_LABEL, normalizeTimeZones, timeZoneListProblems } from "@/platform/region/zones";
import { companySettings } from "./schema";
import { env } from "@/platform/env";

export type CompanySettings = typeof companySettings.$inferSelect;

/**
 * Placeholder profile for a database that has none yet (setup and the Launch hub replace it). The
 * workspace domain starts from GOOGLE_WORKSPACE_DOMAIN when it is set.
 */
const DEFAULTS = {
  name: "Your company",
  legalName: "Your company",
  contact: { email: "", phone: "", address: "", website: "" },
};

function defaultWorkspaceDomain(): { workspaceDomain?: string } {
  const d = env().GOOGLE_WORKSPACE_DOMAIN;
  return d ? { workspaceDomain: d } : {};
}

/**
 * Internal read used by other services (self-editable fields, work week, zones). Not
 * actor-scoped: company settings are non-sensitive and every signed-in user sees the
 * company profile.
 */
export async function loadCompanySettings(): Promise<CompanySettings> {
  const [row] = await db.select().from(companySettings).where(eq(companySettings.id, "company"));
  if (row) return row;
  const [created] = await db.insert(companySettings).values({ id: "company", ...DEFAULTS, ...defaultWorkspaceDomain() }).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await db.select().from(companySettings).where(eq(companySettings.id, "company"));
  if (!again) throw new NotFoundError("Company settings are missing.");
  return again;
}

/** Company profile for any signed-in user (logo, name, zones, work week). */
export async function getCompanyProfile(_actor: Actor) {
  const s = await loadCompanySettings();
  return {
    name: s.name,
    legalName: s.legalName,
    tagline: s.tagline,
    contact: s.contact,
    logoUrl: s.logoFileId ? `/api/files/${s.logoFileId}/avatar` : null,
    workWeek: s.workWeek,
    timeZones: normalizeTimeZones(s.timeZones),
    defaultTimezone: defaultZoneOf(normalizeTimeZones(s.timeZones)),
    baseCurrency: s.baseCurrency,
    payoutCurrency: s.payoutCurrency,
  };
}

/** Full settings for the admin page (PLAT-07). */
export async function getCompanySettings(actor: Actor) {
  authorize(actor, "settings.manage");
  return loadCompanySettings();
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, e.g. 09:00");

/** One listed zone as the settings form submits it. */
const orgTimeZoneSchema = z.object({
  id: timeZoneSchema,
  label: z
    .string()
    .trim()
    .max(MAX_ZONE_LABEL, `Keep labels to ${MAX_ZONE_LABEL} characters`)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  clock: z.boolean(),
  isDefault: z.boolean(),
});

/** The ordered zone list: at least one, no repeats, exactly one default, at most MAX_ORG_TIME_ZONES. */
export const orgTimeZonesSchema = z
  .array(orgTimeZoneSchema)
  .superRefine((list, ctx) => {
    for (const message of timeZoneListProblems(list)) ctx.addIssue({ code: "custom", message });
  })
  .transform((list) => normalizeTimeZones(list));

export const companySettingsSchema = z
  .object({
    name: z.string().trim().min(2, "Enter the company name").max(120),
    legalName: z.string().trim().min(2, "Enter the legal name").max(160),
    tagline: z
      .string()
      .trim()
      .max(160)
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .optional(),
    contact: z.object({
      email: z.union([z.literal(""), z.string().trim().email("Enter a valid email")]),
      phone: z.string().trim().max(40),
      address: z.string().trim().max(300),
      website: z.string().trim().max(120),
    }),
    workWeek: z.array(z.number().int().min(1).max(7)).min(1, "Pick at least one working day").max(7),
    /** The company's zones in display order; exactly one is the default (see platform/region/zones). */
    timeZones: orgTimeZonesSchema,
    baseCurrency: z.enum(CURRENCY_CODES as [string, ...string[]], { message: "Choose a currency" }),
    /** Optional: "" or null = salaries are paid in the base currency. */
    payoutCurrency: z
      .union([z.literal(""), z.null(), z.enum(CURRENCY_CODES as [string, ...string[]], { message: "Choose a currency" })])
      .optional()
      .transform((v) => (v ? v : null)),
    workspaceDomain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "Enter a domain like example.com"),
    fiscalYearStartMonth: z.number().int().min(1).max(12),
    selfEditableFields: z.array(z.enum(SELF_EDITABLE_FIELD_KEYS)).max(SELF_EDITABLE_FIELD_KEYS.length),
    defaultWorkStart: hhmm,
    defaultWorkEnd: hhmm,
    defaultQuietStart: hhmm,
    defaultQuietEnd: hhmm,
  })
  .refine((v) => v.payoutCurrency !== v.baseCurrency, { message: "Leave this empty when salaries are paid in the base currency", path: ["payoutCurrency"] });
export type CompanySettingsInput = z.input<typeof companySettingsSchema>;

export async function updateCompanySettings(actor: Actor, input: z.output<typeof companySettingsSchema>) {
  authorize(actor, "settings.manage");
  assertWritable(actor);
  const before = await loadCompanySettings();
  const changed = (Object.keys(input) as (keyof typeof input)[]).filter((k) => JSON.stringify(input[k] ?? null) !== JSON.stringify(before[k] ?? null));
  if (changed.length === 0) return before;
  return db.transaction(async (tx) => {
    const workWeek = [...new Set(input.workWeek)].sort((a, b) => a - b);
    const selfEditableFields = [...new Set(input.selfEditableFields)];
    const [row] = await tx
      .update(companySettings)
      .set({ ...input, workWeek, selfEditableFields })
      .where(eq(companySettings.id, "company"))
      .returning();
    await audit(actor, "settings.update", { type: "company_settings", id: "company" }, { fields: changed }, { tx });
    await publish(tx, channels.org, { type: "settings.updated" });
    return row;
  });
}

export async function uploadCompanyLogo(actor: Actor, file: { filename: string; body: Buffer }) {
  authorize(actor, "settings.manage");
  assertWritable(actor);
  await loadCompanySettings();
  return db.transaction(async (tx) => {
    const stored = await storeFile(actor, {
      ownerKind: "company.logo",
      ownerId: "company",
      filename: file.filename,
      body: file.body,
      allowedTypes: IMAGE_TYPES,
      maxBytes: 2 * 1024 * 1024,
      tx,
    });
    await tx.update(companySettings).set({ logoFileId: stored.id }).where(eq(companySettings.id, "company"));
    await audit(actor, "settings.logo.update", { type: "company_settings", id: "company" }, { fileId: stored.id }, { tx });
    return { fileId: stored.id, url: `/api/files/${stored.id}/avatar` };
  });
}

export async function removeCompanyLogo(actor: Actor) {
  authorize(actor, "settings.manage");
  assertWritable(actor);
  await db.transaction(async (tx) => {
    await tx.update(companySettings).set({ logoFileId: null }).where(eq(companySettings.id, "company"));
    await audit(actor, "settings.logo.remove", { type: "company_settings", id: "company" }, {}, { tx });
  });
}
