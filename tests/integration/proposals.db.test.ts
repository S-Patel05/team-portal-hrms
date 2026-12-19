/**
 * PROPOSALS + pricing integration tests on a throwaway Postgres database (port 5433):
 * tiers as scope sets over one baseline (PROP-01), the engine-drafted narrative without
 * prices (PROP-02), the manager-only pricing store (PROP-03), the reviewer copy with
 * pricing structurally absent and effort visible (PROP-05), and the authorization matrix.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { PRESET_NAME_SETS } from "@/modules/proposals/model";
import { createTestDb, type TestDb } from "../helpers/db";
import { drainEngine, failure, setupProposalsFixture, type ProposalsFixture } from "../helpers/proposals-fixture";
import { expectNoPricingLeak, findPricingLeak } from "../helpers/pricing-canary";

let t: TestDb;
let f: ProposalsFixture;
let svc: typeof import("@/modules/proposals/service");
let pricing: typeof import("@/modules/pricing/service");
let proposalId: string;

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker";
  f = await setupProposalsFixture();
  svc = await import("@/modules/proposals/service");
  pricing = await import("@/modules/pricing/service");
});

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  delete process.env.KW_PROCESS;
  await t?.drop();
});

describe("tiers as scope sets over one baseline (PROP-01)", () => {
  it("only managers (and admins) create proposals, only on a baselined spec", async () => {
    expect(await failure(svc.createProposal(f.reviewer, { projectId: f.projectId, specDocumentId: f.specDocumentId, tierCount: 3 }))).toMatch(/FORBIDDEN/);
    expect(await failure(svc.createProposal(f.teamLead, { projectId: f.projectId, specDocumentId: f.specDocumentId, tierCount: 3 }))).toMatch(/FORBIDDEN/);
    const created = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, tierCount: 3 });
    proposalId = created.id;
    expect(created.reference).toMatch(/-P1$/);
    const p = await svc.getProposal(f.manager, proposalId);
    // Proposal · 3 versions · Priced by default, named by the professional preset the engine suggests for the
    // scope (never Basic / Pro / Max by default); the internal keys basic / pro / max never print
    expect(p.setup).toMatchObject({ docKind: "proposal", versionsMode: "multiple", versionCount: 3, includePricing: true });
    expect(p.setup.namingPreset).toBe(p.setup.recommendedPreset);
    expect(p.tiers.map((x) => x.name)).toEqual(PRESET_NAME_SETS[p.setup.recommendedPreset]);
    expect(p.tiers.map((x) => x.name)).not.toEqual(["Basic", "Pro", "Max"]);
    expect(p.tiers.map((x) => x.key)).toEqual(["basic", "pro", "max"]);
    expect(p.spec.baselineLabel).toMatch(/^Baseline 1/);
    // default scope follows priority: must ⊆ must + should ⊆ everything
    const [b, pro, max] = p.tiers.map((x) => new Set(x.scopeBlockIds));
    expect(b.size).toBeGreaterThan(0);
    expect([...b].every((id) => pro.has(id))).toBe(true);
    expect([...pro].every((id) => max.has(id))).toBe(true);
    expect(max.size).toBeGreaterThan(b.size);
    // every tier carries an opaque pricing ref, never an amount
    const { proposalTiers } = await import("@/modules/proposals/schema");
    const { db } = await import("@/platform/db/client");
    const rows = await db.select().from(proposalTiers).where(eq(proposalTiers.proposalId, proposalId));
    expect(rows.every((r) => r.pricingRef === `pricing:tier:${r.id}`)).toBe(true);
  });

  it("enforces 2–3 tiers and edits scope, estimates and timelines", async () => {
    const p = await svc.getProposal(f.manager, proposalId);
    expect(await failure(svc.addTier(f.manager, proposalId))).toMatch(/at most 3/);
    const max = p.tiers[2];
    await svc.removeTier(f.manager, max.id);
    expect(await failure(svc.removeTier(f.manager, p.tiers[1].id))).toMatch(/at least 2/);
    const { id } = await svc.addTier(f.manager, proposalId);
    const after = await svc.getProposal(f.manager, proposalId);
    expect(after.tiers.map((x) => x.key)).toEqual(["basic", "pro", "max"]);
    expect(after.tiers[2].id).toBe(id);

    const group = after.groups[0];
    const basic = after.tiers[0];
    await svc.setTierScope(f.manager, basic.id, { blockIds: group.items.map((i) => i.blockId), include: false });
    expect((await svc.getProposal(f.manager, proposalId)).tiers[0].scopeBlockIds.some((x) => group.items.some((i) => i.blockId === x))).toBe(false);
    await svc.setTierScope(f.manager, basic.id, { blockIds: group.items.map((i) => i.blockId), include: true });
    expect(await failure(svc.setTierScope(f.manager, basic.id, { blockIds: ["not-a-real-block-id"], include: true }))).toMatch(/not in the pinned baseline/);

    const items = after.groups.flatMap((g) => g.items);
    await svc.setEstimates(f.manager, proposalId, items.map((i, n) => ({ blockId: i.blockId, effortTenths: 20 + (n % 4) * 5 })));
    await svc.applySuggestedOverhead(f.manager, proposalId);
    const est = await svc.getProposal(f.manager, proposalId);
    expect(est.tiers.every((x) => x.effort.unestimated === 0 && x.effort.overheadTenths > 0)).toBe(true);
    expect(est.tiers[0].effort.totalTenths).toBeLessThan(est.tiers[2].effort.totalTenths);

    await svc.updateTier(f.manager, basic.id, { ...basic, name: "Essentials", tagline: "Core only", phases: [{ name: "Build", weeks: 6 }, { name: "Support", weeks: 2 }] });
    const upd = await svc.getProposal(f.manager, proposalId);
    expect(upd.tiers[0].name).toBe("Essentials");
    expect(upd.tiers[0].weeks).toBe(8);
    expect(await failure(svc.updateTier(f.manager, basic.id, { ...basic, name: ` ${upd.tiers[1].name.toUpperCase()} `, phases: basic.phases }))).toMatch(/already has that name/);
    // no word is refused (user decision 2026-11-24): Pro is a name like any other; internal codes only get a hint
    expect((await svc.updateTier(f.manager, basic.id, { ...basic, name: "Pro", phases: basic.phases })).hint).toBeNull();
    expect((await svc.updateTier(f.manager, basic.id, { ...basic, name: "tier-1", phases: basic.phases })).hint).toMatch(/internal code/);
    await svc.updateTier(f.manager, basic.id, { ...basic, name: "Essentials", tagline: "Core only", phases: [{ name: "Build", weeks: 6 }, { name: "Support", weeks: 2 }] });
    expect((await svc.getProposal(f.manager, proposalId)).setup.namingPreset).toBe("custom");
    expect(await failure(svc.setEstimates(f.reviewer, proposalId, [{ blockId: items[0].blockId, effortTenths: 10 }]))).toMatch(/NOT_FOUND|FORBIDDEN/);
  });
});

describe("authorization matrix", () => {
  it("hides proposals from employees who are not reviewing; leads read; admins manage without prices", async () => {
    expect(await failure(svc.getProposal(f.outsider, proposalId))).toMatch(/NOT_FOUND/);
    expect(await failure(svc.getProposal(f.reviewer, proposalId))).toMatch(/NOT_FOUND/); // member, but not asked to review
    expect((await svc.listProposals(f.reviewer, f.projectId)).length).toBe(0);
    const lead = await svc.getProposal(f.teamLead, proposalId);
    expect(lead.caps).toMatchObject({ canManage: false, canViewPricing: false });
    expect(await failure(svc.updateProposalMeta(f.teamLead, proposalId, { title: "x", validUntil: null, recommendedTierId: null }))).toMatch(/FORBIDDEN/);
    const admin = await svc.getProposal(f.admin, proposalId);
    expect(admin.caps).toMatchObject({ canManage: true, canViewPricing: false });
    expect(await failure(pricing.getProposalPricing(f.admin, proposalId))).toMatch(/NOT_FOUND/);
    expect(await failure(pricing.getProposalPricing(f.teamLead, proposalId))).toMatch(/NOT_FOUND/);
    // denials of pricing reads are audited
    const { db } = await import("@/platform/db/client");
    const { auditLog } = await import("@/platform/audit/schema");
    const denied = await db.select().from(auditLog).where(sql`${auditLog.action} = 'pricing.view' and ${auditLog.outcome} = 'denied'`);
    expect(denied.length).toBeGreaterThanOrEqual(2);
  });
});

describe("pricing store (PROP-03)", () => {
  it("lets pricing holders price each tier with line items and milestones, exactly", async () => {
    const p = await svc.getProposal(f.manager, proposalId);
    const tier = p.tiers[1];
    const base = {
      proposalId,
      tierId: tier.id,
      currency: "USD",
      note: "Rate card 2026",
      revision: 0,
      lines: [
        { kind: "fee" as const, label: "Build and test", description: "", quantityHundredths: 4250, unit: "person-day" as const, unitMinor: 36_001 },
        { kind: "fee" as const, label: "Discovery", description: "", quantityHundredths: 100, unit: "fixed" as const, unitMinor: 350_000 },
        { kind: "discount" as const, label: "Returning client", description: "", quantityHundredths: 100, unit: "fixed" as const, unitMinor: 100_000 },
      ],
      milestones: [
        { label: "Kick-off", trigger: "On signature", percentBp: 3333 },
        { label: "Build", trigger: "", percentBp: 3333 },
        { label: "Go-live", trigger: "", percentBp: 3334 },
      ],
    };
    expect(await failure(pricing.saveTierPricing(f.admin, base))).toMatch(/NOT_FOUND/);
    expect(await failure(pricing.saveTierPricing(f.manager, { ...base, milestones: base.milestones.slice(0, 2) }))).toMatch(/add up to 100%/);
    const saved = await pricing.saveTierPricing(f.manager, base);
    // 42.5 × 360.01 = 15,300.425 → 15,300.43 (half-up), + 3,500 − 1,000
    expect(saved).toEqual({ revision: 1, totalMinor: 1_530_043 + 350_000 - 100_000 });
    expect(await failure(pricing.saveTierPricing(f.manager, base))).toMatch(/CONFLICT/); // stale revision
    const view = await pricing.getProposalPricing(f.manager, proposalId);
    const tp = view.tiers.find((x) => x.tierId === tier.id)!;
    expect(tp.priced).toBe(true);
    expect(tp.milestones.reduce((s, m) => s + m.amountMinor, 0)).toBe(tp.totalMinor);
    expect(view.history[0].kind).toBe("tier.saved");
    // admin with an explicit pricing.view grant can read it; the read is audited as sensitive
    const granted = await pricing.getProposalPricing(f.adminGranted, proposalId);
    expect(granted.tiers.find((x) => x.tierId === tier.id)!.totalMinor).toBe(tp.totalMinor);
    const { db } = await import("@/platform/db/client");
    const { auditLog } = await import("@/platform/audit/schema");
    const reads = await db.select().from(auditLog).where(sql`${auditLog.action} = 'pricing.view' and ${auditLog.outcome} = 'success' and ${auditLog.sensitivity} = 'sensitive'`);
    expect(reads.length).toBeGreaterThanOrEqual(2);
    // amounts never enter the main audit log
    const all = await db.select().from(auditLog);
    expect(JSON.stringify(all)).not.toContain(String(tp.totalMinor));
    // the client-priced copy needs pricing.share_external on top of pricing.view
    expect(await failure(pricing.pricedProposalForClient(f.manager, proposalId))).toMatch(/FORBIDDEN/);
  });

  it("records change-request price impacts keyed by the CR's pricing ref", async () => {
    const specs = await import("@/modules/specs/service");
    const cr = await specs.raiseChangeRequest(f.manager, f.specDocumentId, {
      title: "Import Foodpanda orders",
      whatChanged: "Foodpanda orders arrive in the POS.",
      why: "Staff retype every order.",
      requestedBySource: "client",
      requestedByName: "Owner",
      scopeImpact: "moderate",
      scopeImpactNote: "",
      timelineImpactDays: 6,
      timelineImpactNote: "",
      hasPriceImpact: true,
    });
    const view = await pricing.getProposalPricing(f.manager, proposalId);
    const impact = view.crImpacts.find((c) => c.changeRequestId === cr.id)!;
    expect(impact.pricingRef).toBe(`pricing:cr:${cr.id}`);
    expect(impact.deltaMinor).toBeNull();
    await pricing.saveCrPriceImpact(f.manager, { proposalId, changeRequestId: cr.id, currency: "USD", deltaMinor: 295_000, note: "Partner API" });
    expect((await pricing.getProposalPricing(f.manager, proposalId)).crImpacts.find((c) => c.changeRequestId === cr.id)!.deltaMinor).toBe(295_000);
    // the CR as a non-pricing actor carries no reference at all
    const crs = await specs.listChangeRequests(f.author, f.specDocumentId);
    expect(crs.find((c) => c.id === cr.id)).not.toHaveProperty("priceImpactRef");
    expect(await failure(pricing.saveCrPriceImpact(f.admin, { proposalId, changeRequestId: cr.id, currency: "USD", deltaMinor: 1, note: "" }))).toMatch(/NOT_FOUND/);
  });

  it("keeps the pricing history append-only", async () => {
    const { pricingDb } = await import("@/platform/db/pricing-client");
    expect(await failure(pricingDb.execute(sql`delete from pricing.price_events`))).toMatch(/append-only/);
  });
});

describe("engine-drafted narrative (PROP-02)", () => {
  it("drafts in a durable run without prices or terms, and scans prose for prices", async () => {
    expect(await failure(svc.requestDraft(f.teamLead, proposalId))).toMatch(/FORBIDDEN/);
    const { runId } = await svc.requestDraft(f.manager, proposalId);
    expect(await failure(svc.requestDraft(f.manager, proposalId))).toMatch(/already being written/);
    await drainEngine();
    const { engineRuns } = await import("@/modules/engine/schema");
    const { db } = await import("@/platform/db/client");
    const [run] = await db.select().from(engineRuns).where(eq(engineRuns.id, runId));
    expect(run.status).toBe("succeeded");
    const p = await svc.getProposal(f.manager, proposalId);
    expect(p.narrative?.source).toBe("ai");
    expect(p.narrative?.sections.summary.length).toBeGreaterThan(40);
    expect(Object.keys(p.narrative!.sections.solutions).sort()).toEqual(p.tiers.map((x) => x.key).sort());
    expect(p.narrative?.sections.terms).toMatch(/Change control/); // human template carried, not generated
    // the prompt the provider received has no price, no pricing ref and no amount
    const prompt = f.prompts[f.prompts.length - 1];
    expect(prompt).toMatch(/Never state, estimate or imply any price/);
    expect(prompt).not.toMatch(/pricing:tier:|pricing:cr:|pricing_ref/);
    expect(prompt).not.toContain("1780043");
    expect(findPricingLeak(prompt)).toBeNull();

    // a price typed into prose is flagged and blocks "ready"
    const sections = { ...p.narrative!.sections, summary: `${p.narrative!.sections.summary} The Pro option costs $45,000.` };
    const saved = await svc.saveNarrative(f.manager, proposalId, { sections, baseVersionNo: p.narrative!.versionNo });
    expect(saved.flags[0].section).toBe("Summary");
    expect(await failure(svc.saveNarrative(f.manager, proposalId, { sections, baseVersionNo: p.narrative!.versionNo }))).toMatch(/CONFLICT/);
    expect(await failure(svc.markReady(f.manager, proposalId))).toMatch(/no prices typed into the prose/);
    // PROP-05: dev reviewers never receive prose flagged for prices
    expect(await failure(svc.assignReviewers(f.manager, proposalId, { reviewerIds: [f.reviewer.employeeId], dueAt: new Date(Date.now() + 86_400_000) }))).toMatch(/mentions prices/);
    await svc.saveNarrative(f.manager, proposalId, { sections: p.narrative!.sections, baseVersionNo: saved.versionNo });
    const { proposalNarrativeVersions } = await import("@/modules/proposals/schema");
    expect(await failure(db.update(proposalNarrativeVersions).set({ note: "x" }).where(eq(proposalNarrativeVersions.proposalId, proposalId)))).toMatch(/append-only/);
  });
});

describe("reviewer copy (PROP-05)", () => {
  it("sends a pricing-free copy with effort to dev reviewers, who review through the approvals kernel", async () => {
    await svc.assignReviewers(f.manager, proposalId, { reviewerIds: [f.reviewer.employeeId], dueAt: new Date(Date.now() + 86_400_000) });
    const copy = await svc.getReviewerCopy(f.reviewer, proposalId);
    expect(copy.review?.status).toBe("assigned");
    expect(copy.tiers.every((x) => x.effort.totalTenths > 0)).toBe(true);
    expect(copy.specBlocks.some((b) => b.type === "requirement")).toBe(true);
    expect(copy.specBlocks.some((b) => b.type === "pricing_ref")).toBe(false);
    const json = JSON.stringify(copy);
    expect(json).not.toMatch(/pricing:tier:|pricing:cr:|unitMinor|totalMinor|amountMinor|"price"/);
    expectNoPricingLeak(json, "reviewer copy");
    expect((await svc.listProposals(f.reviewer, f.projectId)).map((x) => x.id)).toEqual([proposalId]);
    // the reviewer cannot manage or price
    expect(await failure(svc.markReady(f.reviewer, proposalId))).toMatch(/FORBIDDEN/);
    expect(await failure(pricing.getProposalPricing(f.reviewer, proposalId))).toMatch(/NOT_FOUND/);
    // changes requested need a summary; then submit
    const tiers = copy.tiers.map((x) => ({ tierId: x.id, effortOk: true, timelineOk: x.key !== "max" ? true : false, note: x.key === "max" ? "Reporting needs a spike" : "" }));
    expect(await failure(svc.submitReview(f.reviewer, copy.review!.id, { verdict: "changes_requested", summary: " ", tierFeedback: tiers }))).toMatch(/Say what needs to change/);
    await svc.submitReview(f.reviewer, copy.review!.id, { verdict: "approved", summary: "Feasible", tierFeedback: tiers });
    const p = await svc.getProposal(f.manager, proposalId);
    expect(p.reviews[0]).toMatchObject({ status: "submitted", verdict: "approved" });
    expect(p.reviews[0].tierFeedback.find((x) => x.note)?.timelineOk).toBe(false);
    expect(p.status).toBe("in_review");
  });

  it("moves through ready → sent → accepted, and flags a newer baseline", async () => {
    await svc.markReady(f.manager, proposalId);
    expect(await failure(pricing.saveTierPricing(f.manager, { proposalId, tierId: (await svc.getProposal(f.manager, proposalId)).tiers[0].id, currency: "USD", note: "", revision: 0, lines: [], milestones: [] }))).toMatch(/line item/);
    await svc.markSent(f.manager, proposalId);
    const p = await svc.getProposal(f.manager, proposalId);
    expect(await failure(svc.updateTier(f.manager, p.tiers[0].id, { ...p.tiers[0] }))).toMatch(/CONFLICT/);
    expect(await failure(svc.recordDecision(f.manager, proposalId, { decision: "accepted", tierId: null, note: "" }))).toMatch(/Choose the tier/);
    await svc.recordDecision(f.manager, proposalId, { decision: "accepted", tierId: p.tiers[1].id, note: "Signed" });
    expect((await svc.getProposal(f.manager, proposalId)).status).toBe("accepted");
  });
});
