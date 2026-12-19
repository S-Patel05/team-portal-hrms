import { and, eq, inArray } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";

/**
 * Module "pricing" idempotent seed. Owner: PROPOSALS. Runs after `proposals`.
 *
 * The Manager prices the sample SH-TABL proposal through the real pricing DAL: per-tier line
 * items (build effort at a day rate, fixed fees, a returning-client discount on Max) and
 * payment milestones, plus the price impact of CR-001 (Foodpanda import). Amounts live only
 * in the `pricing` schema.
 */
export const seed: SeedModule = {
  name: "pricing",
  async run(ctx) {
    const { proposals } = await import("@/modules/proposals/schema");
    const { SAMPLE_PROPOSAL_TITLE } = await import("@/modules/proposals/seed");
    const proposalsSvc = await import("@/modules/proposals/service");
    const svc = await import("./service");
    const { tierPrices } = await import("./schema");
    const { pricingDb } = await import("@/platform/db/pricing-client");
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");

    const [p] = await ctx.db.select({ id: proposals.id }).from(proposals).where(eq(proposals.title, SAMPLE_PROPOSAL_TITLE)).limit(1);
    if (!p) {
      ctx.log("pricing: sample proposal not found, skipped");
      return;
    }
    const tobiasId = ctx.employeeIdByCode.get("EMP-003");
    const tobias = tobiasId ? await loadActorForEmployee(tobiasId, { userId: null, sessionId: null }) : null;
    if (!tobias) throw new Error("pricing seed: manager EMP-003 missing");

    const dto = await proposalsSvc.getProposal(tobias, p.id);
    const refs = dto.tiers.map((t) => `pricing:tier:${t.id}`);
    const priced = await pricingDb.select({ ref: tierPrices.pricingRef }).from(tierPrices).where(and(inArray(tierPrices.pricingRef, refs)));
    if (priced.length === dto.tiers.length) {
      await seedTerms(svc, tobias, p.id, ctx.log);
      ctx.log("pricing: sample proposal already priced");
      return;
    }

    const DAY_RATE = 36_000; // $360.00 per person-day (rates are pricing; effort is not)
    const fixed = (label: string, description: string, unitMinor: number) => ({ kind: "fee" as const, label, description, quantityHundredths: 100, unit: "fixed" as const, unitMinor });
    for (const t of dto.tiers) {
      const days = Math.max(1, Math.round(t.effort.totalTenths * 10)); // tenths of a day → hundredths
      const lines = [
        fixed("Discovery and scope confirmation", "Understand and Scope stages: workshops, walkthroughs and the signed-off scope for this tier.", t.key === "basic" ? 280_000 : 350_000),
        { kind: "fee" as const, label: "Build and test", description: "Engineering, QA and release for the in-scope requirements, at the delivery day rate.", quantityHundredths: days, unit: "person-day" as const, unitMinor: DAY_RATE },
        fixed("Introduce and train", "Role-based training for cashiers, chefs, the store keeper and managers.", t.key === "max" ? 260_000 : 180_000),
        fixed(
          t.key === "basic" ? "Post-launch support (2 weeks)" : t.key === "pro" ? "Post-launch support (4 weeks)" : "Hypercare (8 weeks)",
          "Defects against the acceptance criteria fixed during the support period.",
          t.key === "basic" ? 120_000 : t.key === "pro" ? 220_000 : 400_000,
        ),
        ...(t.key !== "basic" ? [fixed("Data migration", "Opening balances, menu, recipes and vendors migrated from the current spreadsheets.", t.key === "pro" ? 240_000 : 300_000)] : []),
        ...(t.key === "max" ? [{ kind: "discount" as const, label: "Returning-client discount", description: "Applied to the Full Restaurant System option for Saffron House.", quantityHundredths: 100, unit: "fixed" as const, unitMinor: 250_000 }] : []),
      ];
      const milestones =
        t.key === "basic"
          ? [
              { label: "Kick-off", trigger: "On signature", percentBp: 3000 },
              { label: "Build complete", trigger: "On delivery to the test environment", percentBp: 4000 },
              { label: "Go-live", trigger: "On acceptance of the final deliverable", percentBp: 3000 },
            ]
          : [
              { label: "Kick-off", trigger: "On signature", percentBp: 2500 },
              { label: "POS and inventory accepted", trigger: "On acceptance of the first build increment", percentBp: 2500 },
              { label: "Finance accepted", trigger: "On acceptance of the finance module", percentBp: 2500 },
              { label: "Go-live", trigger: "On acceptance of the final deliverable", percentBp: 2500 },
            ];
      await svc.saveTierPricing(tobias, {
        proposalId: p.id,
        tierId: t.id,
        currency: "USD",
        note: t.key === "pro" ? "Recommended option. Day rate as agreed for 2026 engagements." : "Day rate as agreed for 2026 engagements.",
        lines,
        milestones,
        revision: 0,
      });
    }

    // CR-001 (Foodpanda import) price impact on the spec this proposal is built on
    const pricing = await svc.getProposalPricing(tobias, p.id);
    for (const cr of pricing.crImpacts) {
      if (cr.deltaMinor !== null) continue;
      await svc.saveCrPriceImpact(tobias, {
        proposalId: p.id,
        changeRequestId: cr.changeRequestId,
        currency: "USD",
        deltaMinor: 295_000,
        note: "Foodpanda partner API integration and testing: 6 working days added to M2, included in every tier above.",
      });
    }
    await seedTerms(svc, tobias, p.id, ctx.log);
    ctx.log(`pricing: priced ${dto.tiers.length} tiers and ${pricing.crImpacts.length} change-request impact(s) on the sample proposal`);
  },
};

/**
 * Proposal-level commercial terms for the sample proposal (DOC-STYLE C2 tables): add-ons from the TableTop v2
 * references, support after go-live, what the price covers, client-paid costs, payment terms and validity.
 */
async function seedTerms(svc: typeof import("./service"), actor: import("@/platform/authz/actor").Actor, proposalId: string, log: (m: string) => void) {
  // Check without the audited manager read, so a re-seed writes nothing (not even an audit row).
  const { commercialTerms } = await import("./schema");
  const { pricingDb } = await import("@/platform/db/pricing-client");
  const [saved] = await pricingDb.select({ revision: commercialTerms.revision }).from(commercialTerms).where(eq(commercialTerms.proposalId, proposalId)).limit(1);
  if (saved && saved.revision > 0) return;
  const current = await svc.getProposalPricing(actor, proposalId);
  if (current.terms.revision > 0 || !current.canEdit) return;
  await svc.saveCommercialTerms(actor, {
    proposalId,
    revision: 0,
    currency: "USD",
    note: "Add-on prices follow the 2026 rate card. Retainer is negotiable for multi-branch clients.",
    paymentDueDays: 3,
    latePaymentSuspendDays: 7,
    depositNonRefundable: true,
    delayPenaltyPerDayMinor: 15_000,
    delayPenaltyCapBp: 1_500,
    pricesValidUntil: null, // the proposal's own validity is stated once, in Next steps (DOC-STYLE A3)
    addonValidityMonths: 12,
    freeSupportDays: 30,
    freeFixHundredthHours: 200,
    addons: [
      { label: "HR and payroll", description: "Staff records, shifts and monthly payroll for every branch.", amountMinor: 640_000, unit: "fixed" },
      { label: "Demand forecasting", description: "Weekly ingredient forecasts from sales history.", amountMinor: 780_000, unit: "fixed" },
      { label: "Delivery platform integration", description: "Orders from one more delivery platform straight into the POS.", amountMinor: 280_000, unit: "per_platform" },
      { label: "Additional branch onboarding", description: "Set-up, menu and stock migration and training for one more branch.", amountMinor: 110_000, unit: "per_branch" },
    ],
    supportRates: [
      { service: "Critical defect (system down)", response: "Within 4 hours", rateMinor: 18_000, unit: "per_incident" },
      { service: "Non-critical defect", response: "Next business day", rateMinor: 9_000, unit: "per_incident" },
      { service: "Minor enhancement", response: "Scheduled", rateMinor: 30_000, unit: "fixed" },
      { service: "Major addition", response: "Scheduled", rateMinor: null, unit: "fixed" },
      { service: "Support retainer", response: "Same business day", rateMinor: 40_000, unit: "per_month" },
    ],
    included: ["12 months of hosting on the managed environment", "Two training sessions per branch", "All one-time development and tool licence payments"],
    excluded: ["Hardware (POS terminals, printers, tablets)", "Third-party services listed under costs you pay directly"],
    clientCosts: [
      { item: "Cloud hosting after the first 12 months", amountMinor: 6_500, costNote: "", cadence: "monthly" },
      { item: "SMS gateway", amountMinor: null, costNote: "Usage based", cadence: "usage" },
      { item: "Domain and SSL certificate", amountMinor: 1_850, costNote: "", cadence: "yearly" },
    ],
  });
  log("pricing: commercial terms set on the sample proposal (add-ons, support, inclusions, client costs)");
}
