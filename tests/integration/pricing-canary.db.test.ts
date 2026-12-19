/**
 * PRICING CANARY (PROP-04, ARCHITECTURE §2 item 10) — release gate.
 *
 * Seeds sentinel prices (987654321 and 739173 minor units, plus the PRICE_CANARY_7391 text in
 * every label, description and note) through the real pricing DAL, then exercises every egress
 * channel as each NON-pricing audience — Employee (an assigned dev reviewer), Team Lead, and an
 * Admin WITHOUT the pricing.view grant — and fails if a sentinel appears anywhere:
 *
 *   service reads (DTOs that pages serialize into the RSC payload), server-action JSON
 *   (requireActor mocked to each audience), direct pricing calls, specs and change requests,
 *   search, engine runs and their SSE event log, realtime NOTIFY payloads, notifications and
 *   queued emails (outbox), the audit log, AI prompts built by the proposal and spec context
 *   builders, application logs, and finally EVERY row of EVERY table in the public schema.
 *
 * Positive controls prove the detector works: the manager's priced view and the `pricing`
 * schema DO contain the sentinels. The HTTP-level pass over rendered HTML, RSC flight data,
 * route JSON and the SSE stream lives in `scripts/pricing-canary-e2e.ts`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import type { Actor } from "@/platform/authz/actor";
import { createTestDb, type TestDb } from "../helpers/db";
import { drainEngine, setupProposalsFixture, type ProposalsFixture } from "../helpers/proposals-fixture";
import { PRICE_CANARY_MINOR, PRICE_CANARY_TEXT, PRICE_SENTINEL_MINOR, expectNoPricingLeak, findPricingLeak } from "../helpers/pricing-canary";

// Server actions resolve the caller through requireActor(): point it at the audience under test.
let current: Actor | null = null;
vi.mock("@/platform/authz", async () => {
  const policy = await import("@/platform/authz/policy");
  const system = await import("@/platform/authz/system");
  const actor = await import("@/platform/authz/actor");
  const errors = await import("@/platform/errors");
  return {
    ...policy,
    systemActor: system.systemActor,
    toActorDTO: actor.toActorDTO,
    getActor: async () => current,
    requireActor: async () => {
      if (!current) throw new errors.UnauthenticatedError();
      return current;
    },
    requirePageActor: async () => current,
    requirePagePermission: async () => current,
  };
});

let t: TestDb;
let f: ProposalsFixture;
let proposalId: string;
let crId: string;
let runId: string;
const notifies: string[] = [];
const logs: string[] = [];
let listener: Client;

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker";
  listener = new Client({ connectionString: t.url });
  await listener.connect();
  await listener.query("LISTEN kw_realtime");
  listener.on("notification", (n) => notifies.push(n.payload ?? ""));

  const { logger } = await import("@/platform/logger");
  for (const level of ["trace", "debug", "info", "warn", "error", "fatal"] as const) {
    vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
      logs.push(JSON.stringify(args, (_k, v) => (v instanceof Error ? { message: v.message, stack: v.stack } : v)));
    }) as never);
  }

  f = await setupProposalsFixture();
  const svc = await import("@/modules/proposals/service");
  const pricing = await import("@/modules/pricing/service");
  const specs = await import("@/modules/specs/service");

  ({ id: proposalId } = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, tierCount: 3 }));
  const p = await svc.getProposal(f.manager, proposalId);
  await svc.setEstimates(f.manager, proposalId, p.groups.flatMap((g) => g.items).map((i) => ({ blockId: i.blockId, effortTenths: 30 })));

  // ---- sentinel prices in every pricing field
  for (const tier of p.tiers) {
    await pricing.saveTierPricing(f.manager, {
      proposalId,
      tierId: tier.id,
      currency: "USD",
      note: `${PRICE_CANARY_TEXT} internal note`,
      revision: 0,
      lines: [
        { kind: "fee", label: `${PRICE_CANARY_TEXT} build`, description: `${PRICE_CANARY_TEXT} description`, quantityHundredths: 100, unit: "fixed", unitMinor: PRICE_SENTINEL_MINOR },
        { kind: "fee", label: "Support", description: "", quantityHundredths: 100, unit: "fixed", unitMinor: PRICE_CANARY_MINOR },
      ],
      milestones: [
        { label: `${PRICE_CANARY_TEXT} deposit`, trigger: `${PRICE_CANARY_TEXT} trigger`, percentBp: 5000 },
        { label: "Go-live", trigger: "On acceptance", percentBp: 5000 },
      ],
    });
  }
  // ---- sentinels in every proposal-level commercial table (DOC-STYLE C2)
  await pricing.saveCommercialTerms(f.manager, {
    proposalId,
    revision: 0,
    currency: "USD",
    note: `${PRICE_CANARY_TEXT} terms note`,
    paymentDueDays: 3,
    latePaymentSuspendDays: 7,
    depositNonRefundable: true,
    delayPenaltyPerDayMinor: PRICE_CANARY_MINOR,
    delayPenaltyCapBp: 1_250,
    pricesValidUntil: "2026-12-31",
    addonValidityMonths: 12,
    freeSupportDays: 30,
    freeFixHundredthHours: 200,
    addons: [{ label: `${PRICE_CANARY_TEXT} add-on`, description: `${PRICE_CANARY_TEXT} add-on description`, amountMinor: PRICE_SENTINEL_MINOR, unit: "fixed" }],
    supportRates: [{ service: `${PRICE_CANARY_TEXT} support`, response: "Within 4 hours", rateMinor: PRICE_CANARY_MINOR, unit: "per_incident" }],
    included: [`${PRICE_CANARY_TEXT} inclusion`],
    excluded: [`${PRICE_CANARY_TEXT} exclusion`],
    clientCosts: [{ item: `${PRICE_CANARY_TEXT} hosting`, amountMinor: PRICE_CANARY_MINOR, costNote: "", cadence: "monthly" }],
  });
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
  crId = cr.id;
  await pricing.saveCrPriceImpact(f.manager, { proposalId, changeRequestId: crId, currency: "USD", deltaMinor: PRICE_CANARY_MINOR, note: `${PRICE_CANARY_TEXT} CR` });
  // manager reads prices (audited), then the engine drafts AFTER prices exist
  await pricing.getProposalPricing(f.manager, proposalId);
  ({ runId } = await svc.requestDraft(f.manager, proposalId));
  await drainEngine();
  await svc.assignReviewers(f.manager, proposalId, { reviewerIds: [f.reviewer.employeeId, f.teamLead.employeeId], dueAt: new Date(Date.now() + 86_400_000) });
  await new Promise((r) => setTimeout(r, 300)); // let NOTIFY deliveries arrive
});

afterAll(async () => {
  vi.restoreAllMocks();
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  delete process.env.KW_PROCESS;
  await listener?.end().catch(() => undefined);
  await t?.drop();
});

async function settle<T>(p: Promise<T>): Promise<unknown> {
  try {
    return await p;
  } catch (e) {
    const err = e as Error & { code?: string; fieldErrors?: unknown };
    return { error: err.message, code: err.code, fieldErrors: err.fieldErrors };
  }
}

const audiences = () =>
  [
    ["employee (assigned reviewer)", f.reviewer],
    ["team lead", f.teamLead],
    ["admin without pricing.view", f.admin],
  ] as const;

describe("positive control: the detector sees prices where they are allowed", () => {
  it("finds the sentinels in the manager's priced view and in the pricing schema", async () => {
    const pricing = await import("@/modules/pricing/service");
    const view = await pricing.getProposalPricing(f.manager, proposalId);
    expect(findPricingLeak(view)).not.toBeNull();
    const granted = await pricing.getProposalPricing(f.adminGranted, proposalId);
    expect(findPricingLeak(granted)).not.toBeNull();
    const { pricingDb } = await import("@/platform/db/pricing-client");
    const rows = await pricingDb.execute(sql`select to_jsonb(l)::text as j from pricing.price_line_items l`);
    expect(findPricingLeak(rows.rows)).not.toBeNull();
    for (const table of ["addon_prices", "support_rates", "client_cost_estimates", "commercial_terms", "inclusions"]) {
      const r = await pricingDb.execute(sql.raw(`select to_jsonb(t)::text as j from pricing.${table} t`));
      expect(findPricingLeak(r.rows), table).not.toBeNull();
    }
    expect(findPricingLeak(view.terms)).not.toBeNull();
  });
});

describe("service reads (what pages serialize into HTML and RSC payloads)", () => {
  it.each([0, 1, 2])("audience %#: every proposal read is price-free", async (i) => {
    const [name, actor] = audiences()[i];
    const svc = await import("@/modules/proposals/service");
    const p = (await settle(svc.getProposal(actor, proposalId))) as { narrative?: { versionNo: number } };
    expectNoPricingLeak(p, `${name}: getProposal`);
    expectNoPricingLeak(await settle(svc.listProposals(actor, f.projectId)), `${name}: listProposals`);
    expectNoPricingLeak(await settle(svc.getReviewerCopy(actor, proposalId)), `${name}: getReviewerCopy`);
    expectNoPricingLeak(await settle(svc.listNarrativeVersions(actor, proposalId)), `${name}: listNarrativeVersions`);
    expectNoPricingLeak(await settle(svc.getNarrativeVersion(actor, proposalId, 1)), `${name}: getNarrativeVersion`);
    expectNoPricingLeak(await settle(svc.latestDraftRun(actor, proposalId)), `${name}: latestDraftRun`);
    expectNoPricingLeak(await settle(svc.proposalSkeleton(actor, proposalId)), `${name}: proposalSkeleton`);
    expectNoPricingLeak(await settle(svc.listMyProposalReviews(actor)), `${name}: listMyProposalReviews`);
    expectNoPricingLeak(await settle(svc.listBaselinedSpecs(actor, f.projectId)), `${name}: listBaselinedSpecs`);
    expectNoPricingLeak(await settle(svc.listReviewerCandidates(actor, proposalId)), `${name}: listReviewerCandidates`);
    // sanity: these audiences really can read the proposal (so the absence is meaningful)
    expect(JSON.stringify(p)).toContain(proposalId);
  });

  it.each([0, 1, 2])("audience %#: direct pricing calls are refused without leaking", async (i) => {
    const [name, actor] = audiences()[i];
    const pricing = await import("@/modules/pricing/service");
    for (const [label, call] of [
      ["getProposalPricing", () => pricing.getProposalPricing(actor, proposalId)],
      ["pricedProposalForManager", () => pricing.pricedProposalForManager(actor, proposalId)],
      ["pricedProposalForClient", () => pricing.pricedProposalForClient(actor, proposalId)],
      ["unpricedTierCount", () => pricing.unpricedTierCount(actor, [{ id: proposalId, tierIds: [] }])],
    ] as const) {
      const out = await settle((call as () => Promise<unknown>)());
      expectNoPricingLeak(out, `${name}: ${label}`);
      if (label !== "unpricedTierCount") expect((out as { code?: string }).code, `${name}: ${label}`).toMatch(/NOT_FOUND|FORBIDDEN/);
    }
  });

  it.each([0, 1, 2])("audience %#: specs, change requests and search carry no price or pricing ref", async (i) => {
    const [name, actor] = audiences()[i];
    const specs = await import("@/modules/specs/service");
    const spec = await settle(specs.loadSpec(actor, f.specDocumentId));
    expectNoPricingLeak(spec, `${name}: loadSpec`);
    const crs = await settle(specs.listChangeRequests(actor, f.specDocumentId));
    expectNoPricingLeak(crs, `${name}: listChangeRequests`);
    expect(JSON.stringify(crs)).not.toContain("pricing:cr:");
    const found = await settle(specs.listDocuments(actor, { q: PRICE_CANARY_TEXT }));
    expectNoPricingLeak(found, `${name}: spec search`);
    expect(Array.isArray(found) ? found.length : 0).toBe(0);
  });
});

describe("server action JSON (direct API calls)", () => {
  it.each([0, 1, 2])("audience %#: every proposals and pricing action returns price-free JSON", async (i) => {
    const [name, actor] = audiences()[i];
    current = actor;
    try {
      const pa = await import("@/modules/proposals/actions");
      const pr = await import("@/modules/pricing/actions");
      const svc = await import("@/modules/proposals/service");
      const p = await svc.getProposal(f.manager, proposalId);
      const tier = p.tiers[0];
      const calls: [string, () => Promise<unknown>][] = [
        ["createProposal", () => pa.createProposalAction({ projectId: f.projectId, specDocumentId: f.specDocumentId, tierCount: 2 })],
        ["updateMeta", () => pa.updateProposalMetaAction({ proposalId, title: "x", validUntil: null, recommendedTierId: null })],
        ["updateTier", () => pa.updateTierAction({ tierId: tier.id, name: tier.name, tagline: "", summary: "", phases: tier.phases, deliverables: tier.deliverables, overheadTenths: 0, overheadNote: "" })],
        ["addTier", () => pa.addTierAction({ proposalId })],
        ["removeTier", () => pa.removeTierAction({ tierId: tier.id })],
        ["setScope", () => pa.setTierScopeAction({ tierId: tier.id, blockIds: [tier.scopeBlockIds[0]], include: false })],
        ["setEstimates", () => pa.setEstimatesAction({ proposalId, entries: [{ blockId: tier.scopeBlockIds[0], effortTenths: 10 }] })],
        ["applyOverhead", () => pa.applyOverheadAction({ proposalId })],
        ["repin", () => pa.repinBaselineAction({ proposalId })],
        ["saveNarrative", () => pa.saveNarrativeAction({ proposalId, baseVersionNo: 1, sections: p.narrative!.sections })],
        ["requestDraft", () => pa.requestDraftAction({ proposalId })],
        ["assignReviewers", () => pa.assignReviewersAction({ proposalId, reviewerIds: [f.outsider.employeeId], dueAt: new Date(Date.now() + 86_400_000).toISOString() })],
        ["markReady", () => pa.markReadyAction({ proposalId })],
        ["markSent", () => pa.markSentAction({ proposalId })],
        ["reopen", () => pa.reopenDraftAction({ proposalId })],
        ["archive", () => pa.archiveProposalAction({ proposalId })],
        ["decision", () => pa.recordDecisionAction({ proposalId, decision: "declined", tierId: null, note: "" })],
        ["saveTierPricing", () => pr.saveTierPricingAction({ proposalId, tierId: tier.id, currency: "USD", note: "", revision: 1, lines: [], milestones: [] })],
        ["saveCrImpact", () => pr.saveCrPriceImpactAction({ proposalId, changeRequestId: crId, currency: "USD", deltaMinor: 1, note: "" })],
        ["clearCrImpact", () => pr.clearCrPriceImpactAction({ proposalId, changeRequestId: crId })],
      ];
      for (const [label, call] of calls) {
        const out = (await call()) as { ok: boolean; error?: { code: string } };
        expectNoPricingLeak(out, `${name}: action ${label}`);
        if (name !== "admin without pricing.view" || ["saveTierPricing", "saveCrImpact", "clearCrImpact"].includes(label)) {
          // non-managers are refused everything; the admin manages proposals but never prices
          expect(out.ok, `${name}: action ${label} should be refused`).toBe(false);
        }
      }
    } finally {
      current = null;
    }
    // the admin's permitted proposal mutations above must not have destroyed the fixture
    const svc = await import("@/modules/proposals/service");
    expect((await svc.getProposal(f.manager, proposalId)).tiers.length).toBeGreaterThanOrEqual(2);
  });
});

describe("wave-2 AI context builders (GENERATION, DEMOS) and generation pages", () => {
  it("an engine review (and a rewrite where allowed) on the priced project sends price-free prompts", async () => {
    const gen = await import("@/modules/generation/service");
    const before = f.prompts.length;
    await gen.startReview(f.manager, f.projectId, f.specDocumentId);
    await drainEngine();
    const assist = await gen.getSpecAssist(f.manager, f.projectId, f.specDocumentId);
    const section = assist.sections.find((s) => s.module) ?? assist.sections[0];
    // A baselined spec refuses rewrites (change requests only); when it is editable, rewrite too.
    if (!assist.lockReason) {
      await gen.requestRewrite(f.manager, f.projectId, f.specDocumentId, { headingId: section.headingId, instruction: "Make the acceptance criteria testable." });
      await drainEngine();
    }
    expect(f.prompts.length).toBeGreaterThan(before);
    for (const prompt of f.prompts.slice(before)) {
      expectNoPricingLeak(prompt, "generation AI prompt");
      expect(prompt).not.toMatch(/pricing:tier:|pricing:cr:/);
    }
    for (const [name, actor] of audiences()) {
      expectNoPricingLeak(await settle(gen.getSpecAssist(actor, f.projectId, f.specDocumentId)), `${name}: engine review page`);
      expectNoPricingLeak(await settle(gen.getElicitation(actor, f.projectId)), `${name}: elicitation page`);
    }
  });

  it("the generation dossier and the demo brief/prompt are price-free", async () => {
    const { loadBundle, dossierInput } = await import("@/modules/generation/server/context");
    const dossier = dossierInput(await loadBundle(f.projectId), { modules: true, draftModules: true, understanding: true, register: "all", evidence: true, outline: true });
    expectNoPricingLeak(dossier, "generation dossier");
    expect(JSON.stringify(dossier)).not.toMatch(/pricing:tier:|pricing:cr:/);

    const specs = await import("@/modules/specs/service");
    const baseline = (await specs.listVersions(f.manager, f.specDocumentId)).find((v) => v.state === "baselined")!;
    const { loadExportSource } = await import("@/modules/exports/source");
    const { buildBrief, suggestTiers } = await import("@/modules/demos/brief");
    const { demoUserMessage } = await import("@/modules/demos/prompt");
    const src = await loadExportSource(f.manager, f.specDocumentId, baseline.id, "client");
    const brief = buildBrief({ blocks: src.view.blocks, client: "Saffron House Restaurants", project: "TableTop v2 Restaurant System", documentTitle: "TableTop v2 SRS", specVersion: baseline.label ?? "Baseline", contentHash: "x" });
    const tiers = suggestTiers(brief);
    expectNoPricingLeak(brief, "demo brief");
    expectNoPricingLeak(demoUserMessage(brief, tiers, tiers[0].key), "demo prompt");
  });
});

describe("side channels", () => {
  it("engine run, its SSE event log and step outputs are price-free", async () => {
    const runs = await import("@/modules/engine/runs");
    for (const [name, actor] of audiences()) {
      expectNoPricingLeak(await settle(runs.listRuns(actor, f.projectId)), `${name}: listRuns`);
      expectNoPricingLeak(await settle(runs.getRunDetail(actor, runId)), `${name}: getRunDetail`);
    }
    expectNoPricingLeak(await runs.eventsAfter(runId, 0, 5000), "run SSE events");
  });

  it("AI prompts built by the proposal and spec context builders never contain prices", async () => {
    expect(f.prompts.length).toBeGreaterThan(0);
    for (const prompt of f.prompts) {
      expectNoPricingLeak(prompt, "AI prompt");
      expect(prompt).not.toMatch(/pricing:tier:|pricing:cr:/);
    }
    const svc = await import("@/modules/proposals/service");
    const { draftContextText, draftInstruction } = await import("@/modules/proposals/ai-context");
    const view = await svc.draftInputFor(proposalId);
    expectNoPricingLeak(draftContextText(view) + draftInstruction(view), "proposal draft context");
    // the spec-side builder GENERATION uses: internal audience view → plain text
    const { renderAudienceView, toPlainText } = await import("@/modules/specs/model/export");
    const specs = await import("@/modules/specs/service");
    const full = await specs.loadSpec(f.manager, f.specDocumentId);
    const withRef = [...full.blocks, { id: "pricing-canary-ref", parentId: null, visibility: "all" as const, type: "pricing_ref" as const, optionId: PRICE_CANARY_TEXT, label: PRICE_CANARY_TEXT }];
    for (const [name, actor] of audiences()) {
      const internal = renderAudienceView({ documentId: f.specDocumentId, title: "Spec", projectName: "P", versionLabel: "Draft", state: "draft", contentHash: null, blocks: withRef }, actor);
      expectNoPricingLeak(toPlainText(internal), `${name}: spec AI context`);
    }
  });

  it("notifications, queued emails, realtime NOTIFY payloads and the audit log are price-free", async () => {
    const { db } = await import("@/platform/db/client");
    const { listInbox } = await import("@/platform/notifications");
    for (const [name, actor] of [...audiences(), ["manager", f.manager] as const]) {
      expectNoPricingLeak(await listInbox(actor, { limit: 200 }), `${name}: notifications inbox`);
    }
    expectNoPricingLeak((await db.execute(sql`select * from notifications`)).rows, "notifications table");
    expectNoPricingLeak((await db.execute(sql`select * from outbox`)).rows, "outbox (emails, jobs, events)");
    expectNoPricingLeak((await db.execute(sql`select * from audit_log`)).rows, "audit log");
    expect(notifies.length).toBeGreaterThan(0);
    expectNoPricingLeak(notifies, "realtime NOTIFY payloads");
  });

  it("application logs are price-free", async () => {
    expectNoPricingLeak(logs, "logs");
  });

  it("no table in the public schema holds a sentinel (prices live only in the pricing schema)", async () => {
    const { db } = await import("@/platform/db/client");
    const tables = (await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows as { table_name: string }[];
    expect(tables.length).toBeGreaterThan(30);
    for (const { table_name } of tables) {
      const rows = (await db.execute(sql.raw(`select to_jsonb(t)::text as j from public."${table_name}" t`))).rows as { j: string }[];
      expectNoPricingLeak(rows.map((r) => r.j).join("\n"), `public.${table_name}`);
    }
  });
});
