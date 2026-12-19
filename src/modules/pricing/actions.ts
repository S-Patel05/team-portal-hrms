"use server";

/**
 * Module "pricing" server actions. Every action requires `pricing.view` at the gate and again
 * in the service; responses carry revision numbers and totals only to pricing holders.
 * Owner: PROPOSALS.
 */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { CORE_CURRENCIES } from "@/platform/money";
import * as svc from "./service";
import { LINE_UNITS } from "./lib/calc";
import { ADDON_UNITS, SUPPORT_UNITS, TERMS_LIMITS } from "./lib/terms";
import { CLIENT_COST_CADENCES } from "@/modules/exports/commercial-layout";

const uuid = z.string().uuid();

export const saveTierPricingAction = defineAction({
  name: "pricing.tier.save",
  permission: "pricing.view",
  input: z.object({
    proposalId: uuid,
    tierId: uuid,
    currency: z.enum([...CORE_CURRENCIES] as [string, ...string[]]),
    note: z.string().max(2000),
    revision: z.number().int().min(0),
    lines: z
      .array(
        z.object({
          kind: z.enum(["fee", "discount"]),
          label: z.string().max(160),
          description: z.string().max(600),
          quantityHundredths: z.number().int(),
          unit: z.enum(LINE_UNITS),
          unitMinor: z.number().int(),
        }),
      )
      .max(40),
    milestones: z.array(z.object({ label: z.string().max(120), trigger: z.string().max(200), percentBp: z.number().int() })).max(12),
  }),
  handler: ({ actor, input }) => svc.saveTierPricing(actor, input),
});

const minor = z.number().int().min(0);
const days = z.number().int().nullable();

/** Proposal-level commercial terms (DOC-STYLE C2 tables), one revision. Same gate as tier prices. */
export const saveCommercialTermsAction = defineAction({
  name: "pricing.terms.save",
  permission: "pricing.view",
  input: z.object({
    proposalId: uuid,
    revision: z.number().int().min(0),
    currency: z.enum([...CORE_CURRENCIES] as [string, ...string[]]),
    note: z.string().max(2000),
    paymentDueDays: days,
    latePaymentSuspendDays: days,
    depositNonRefundable: z.boolean(),
    delayPenaltyPerDayMinor: minor.nullable(),
    delayPenaltyCapBp: z.number().int().nullable(),
    pricesValidUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    addonValidityMonths: days,
    freeSupportDays: days,
    freeFixHundredthHours: z.number().int().nullable(),
    addons: z.array(z.object({ label: z.string().max(160), description: z.string().max(600), amountMinor: minor, unit: z.enum(ADDON_UNITS) })).max(TERMS_LIMITS.addons),
    supportRates: z.array(z.object({ service: z.string().max(160), response: z.string().max(120), rateMinor: minor.nullable(), unit: z.enum(SUPPORT_UNITS) })).max(TERMS_LIMITS.rates),
    included: z.array(z.string().max(300)).max(TERMS_LIMITS.inclusions),
    excluded: z.array(z.string().max(300)).max(TERMS_LIMITS.inclusions),
    clientCosts: z.array(z.object({ item: z.string().max(160), amountMinor: minor.nullable(), costNote: z.string().max(120), cadence: z.enum(CLIENT_COST_CADENCES) })).max(TERMS_LIMITS.costs),
  }),
  handler: ({ actor, input }) => svc.saveCommercialTerms(actor, input),
});

export const saveCrPriceImpactAction = defineAction({
  name: "pricing.cr_impact.save",
  permission: "pricing.view",
  input: z.object({ proposalId: uuid, changeRequestId: uuid, currency: z.enum([...CORE_CURRENCIES] as [string, ...string[]]), deltaMinor: z.number().int(), note: z.string().max(1000) }),
  handler: async ({ actor, input }) => {
    await svc.saveCrPriceImpact(actor, input);
    return { ok: true };
  },
});

export const clearCrPriceImpactAction = defineAction({
  name: "pricing.cr_impact.clear",
  permission: "pricing.view",
  input: z.object({ proposalId: uuid, changeRequestId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.clearCrPriceImpact(actor, input);
    return { ok: true };
  },
});
