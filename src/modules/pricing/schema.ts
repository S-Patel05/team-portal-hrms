/**
 * Module "pricing" — owner: PROPOSALS.
 * Tables MUST live in the Postgres schema "pricing": `export const pricing = pgSchema("pricing")`
 * then `pricing.table(...)`. Accessed ONLY through `src/platform/db/pricing-client.ts`.
 * This file is NOT re-exported from `src/platform/db/schema.ts` (drizzle.config lists it
 * separately) and no other module may import it (ESLint enforces).
 *
 * Structural isolation (ARCHITECTURE D5, PROP-03/04):
 *  - Every amount, rate, line item, milestone and change-request price impact lives here,
 *    keyed by an opaque `pricing_ref` minted by the owning record ("pricing:tier:<id>",
 *    "pricing:cr:<id>"). Public-schema tables only ever hold the ref.
 *  - No foreign keys into the public schema: in production the `pricing_rw` role owns this
 *    schema and the app role has no grants here (and vice versa), so writes are two-step
 *    and idempotent, and reads compose in the pricing module.
 *  - `price_events` is append-only (trigger): the pricing history with amounts never
 *    leaves this schema (the main audit log records ids and field names only).
 */
import { sql } from "drizzle-orm";
import { bigint, boolean, char, date, index, integer, jsonb, pgSchema, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { newId } from "../../platform/ids";

export const pricingSchema = pgSchema("pricing");

const id = () => uuid("id").primaryKey().$defaultFn(newId);
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const minor = (name: string) => bigint(name, { mode: "number" });

/** One price sheet per proposal tier. */
export const tierPrices = pricingSchema.table(
  "tier_prices",
  {
    pricingRef: text("pricing_ref").primaryKey(),
    proposalId: uuid("proposal_id").notNull(),
    tierId: uuid("tier_id").notNull(),
    currency: char("currency", { length: 3 }).notNull().default("USD"),
    /** Internal note for managers (commercial rationale). */
    note: text("note").notNull().default(""),
    /** Sum of line items, recomputed on every save (integrity check against items). */
    totalMinor: minor("total_minor").notNull().default(0),
    revision: integer("revision").notNull().default(1),
    updatedBy: uuid("updated_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("tier_prices_proposal_idx").on(t.proposalId), uniqueIndex("tier_prices_tier_uq").on(t.tierId)],
);

export const priceLineItems = pricingSchema.table(
  "price_line_items",
  {
    id: id(),
    pricingRef: text("pricing_ref").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    position: integer("position").notNull(),
    kind: text("kind").$type<"fee" | "discount">().notNull().default("fee"),
    label: text("label").notNull(),
    description: text("description").notNull().default(""),
    /** Hundredths of a unit (42.5 person-days = 4250). Rates are pricing; effort is not. */
    quantityHundredths: integer("quantity_hundredths").notNull(),
    unit: text("unit").notNull().default("fixed"),
    unitMinor: minor("unit_minor").notNull(),
    /** Signed amount (discounts negative) = round(quantity × unit). */
    amountMinor: minor("amount_minor").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("price_line_items_ref_idx").on(t.pricingRef, t.position)],
);

export const paymentMilestones = pricingSchema.table(
  "payment_milestones",
  {
    id: id(),
    pricingRef: text("pricing_ref").notNull(),
    proposalId: uuid("proposal_id").notNull(),
    position: integer("position").notNull(),
    label: text("label").notNull(),
    /** When it becomes due ("On signature", "On UAT acceptance"). */
    trigger: text("trigger").notNull().default(""),
    /** Basis points of the tier total (10000 = 100%). Amounts are derived exactly with Money.allocate. */
    percentBp: integer("percent_bp").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("payment_milestones_ref_idx").on(t.pricingRef, t.position)],
);

/** Price impact of a spec change request ("pricing:cr:<crId>"), set by a pricing holder. */
export const crPriceImpacts = pricingSchema.table(
  "cr_price_impacts",
  {
    pricingRef: text("pricing_ref").primaryKey(),
    changeRequestId: uuid("change_request_id").notNull(),
    specDocumentId: uuid("spec_document_id").notNull(),
    currency: char("currency", { length: 3 }).notNull().default("USD"),
    /** Signed: positive adds to the price, negative reduces it. */
    deltaMinor: minor("delta_minor").notNull(),
    note: text("note").notNull().default(""),
    updatedBy: uuid("updated_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("cr_price_impacts_cr_uq").on(t.changeRequestId), index("cr_price_impacts_doc_idx").on(t.specDocumentId)],
);

/** Append-only pricing history (amounts stay inside the pricing schema). */
export const priceEvents = pricingSchema.table(
  "price_events",
  {
    id: id(),
    pricingRef: text("pricing_ref").notNull(),
    proposalId: uuid("proposal_id"),
    kind: text("kind").$type<"tier.saved" | "cr_impact.saved" | "cr_impact.cleared" | "terms.saved">().notNull(),
    actorId: uuid("actor_id"),
    actorName: text("actor_name").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("price_events_ref_idx").on(t.pricingRef, t.createdAt), index("price_events_proposal_idx").on(t.proposalId).where(sql`${t.proposalId} is not null`)],
);

// ------------------------------------------------------------------ proposal-level commercial tables (DOC-STYLE C2)
//
// Everything a priced copy prints besides the option prices and payment milestones. One row set per
// proposal, saved together under `commercial_terms.revision` (optimistic concurrency) and rendered ONLY
// in the pricing module's commercial section of `manager` / `client_priced` copies.

/** Money terms of the agreement (the numbers the legal kit's clauses refer to). Header row of the set. */
export const commercialTerms = pricingSchema.table("commercial_terms", {
  proposalId: uuid("proposal_id").primaryKey(),
  /** "pricing:proposal:<id>" (price_events key). */
  pricingRef: text("pricing_ref").notNull(),
  /** Currency of add-ons, support rates, client cost estimates and the delay penalty (= the options'). */
  currency: char("currency", { length: 3 }).notNull().default("USD"),
  /** Invoices due within N business days. */
  paymentDueDays: integer("payment_due_days"),
  /** Work pauses when a payment is more than N days late. */
  latePaymentSuspendDays: integer("late_payment_suspend_days"),
  /** The first payment is non-refundable once work has started. */
  depositNonRefundable: boolean("deposit_non_refundable").notNull().default(false),
  /** Price reduction per day of supplier-caused delay, and its cap (basis points of the option total). */
  delayPenaltyPerDayMinor: minor("delay_penalty_per_day_minor"),
  delayPenaltyCapBp: integer("delay_penalty_cap_bp"),
  /** Internal note for managers. Never printed. */
  note: text("note").notNull().default(""),
  revision: integer("revision").notNull().default(1),
  updatedBy: uuid("updated_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** How long the prices hold ("prices fixed for 12 months" is commercial wording, DOC-STYLE C2). */
export const priceValidity = pricingSchema.table("price_validity", {
  proposalId: uuid("proposal_id").primaryKey(),
  /** Calendar date (no time zone) the option prices are valid until. */
  validUntil: date("valid_until", { mode: "string" }),
  /** Add-on prices hold for N months from the proposal date. */
  addonValidityMonths: integer("addon_validity_months"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Optional modules priced separately (the add-on price lists). */
export const addonPrices = pricingSchema.table(
  "addon_prices",
  {
    id: id(),
    proposalId: uuid("proposal_id").notNull(),
    position: integer("position").notNull(),
    label: text("label").notNull(),
    description: text("description").notNull().default(""),
    amountMinor: minor("amount_minor").notNull(),
    /** fixed | per_month | per_platform | per_branch | per_user | per_location (COMMERCIAL_UNITS). */
    unit: text("unit").notNull().default("fixed"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("addon_prices_proposal_idx").on(t.proposalId, t.position)],
);

/** Free support period and the free-fix threshold. */
export const supportInclusions = pricingSchema.table("support_inclusions", {
  proposalId: uuid("proposal_id").primaryKey(),
  freePeriodDays: integer("free_period_days"),
  /** Fixes under N hours (hundredths: 2 h = 200) are made free during the free period. */
  freeFixHundredthHours: integer("free_fix_hundredth_hours"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Support and maintenance rates after the free period (incidents, enhancements, retainer). */
export const supportRates = pricingSchema.table(
  "support_rates",
  {
    id: id(),
    proposalId: uuid("proposal_id").notNull(),
    position: integer("position").notNull(),
    service: text("service").notNull(),
    /** Response commitment ("Same business day"). */
    response: text("response").notNull().default(""),
    /** Null = quoted per statement of work. */
    rateMinor: minor("rate_minor"),
    /** fixed | per_incident | per_hour | per_month (COMMERCIAL_UNITS). */
    unit: text("unit").notNull().default("per_incident"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("support_rates_proposal_idx").on(t.proposalId, t.position)],
);

/** What the price includes and does not include (the "What the investment covers" callouts). */
export const inclusions = pricingSchema.table(
  "inclusions",
  {
    id: id(),
    proposalId: uuid("proposal_id").notNull(),
    position: integer("position").notNull(),
    kind: text("kind").$type<"included" | "excluded">().notNull(),
    text: text("text").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("inclusions_proposal_idx").on(t.proposalId, t.kind, t.position)],
);

/** Third-party costs the client pays directly (not our fees, but commercial all the same). */
export const clientCostEstimates = pricingSchema.table(
  "client_cost_estimates",
  {
    id: id(),
    proposalId: uuid("proposal_id").notNull(),
    position: integer("position").notNull(),
    item: text("item").notNull(),
    /** Typical cost, or null when only a note applies ("Free", "Usage based"). */
    amountMinor: minor("amount_minor"),
    costNote: text("cost_note").notNull().default(""),
    /** one_time | monthly | yearly | usage (CLIENT_COST_CADENCES). */
    cadence: text("cadence").notNull().default("monthly"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("client_cost_estimates_proposal_idx").on(t.proposalId, t.position)],
);

export type TierPriceRow = typeof tierPrices.$inferSelect;
export type PriceLineItemRow = typeof priceLineItems.$inferSelect;
export type PaymentMilestoneRow = typeof paymentMilestones.$inferSelect;
export type CrPriceImpactRow = typeof crPriceImpacts.$inferSelect;
