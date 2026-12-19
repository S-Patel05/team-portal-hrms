/**
 * Client document setup against Postgres (user decision 2026-11-24: "Brief vs Proposal, versions optional,
 * pricing optional, professional names"):
 *  - create a Brief (defaults: single version, no pricing) and a Proposal (3 versions, priced) on one baseline;
 *  - version names come from a preset or the engine (FakeProvider: deterministic professional names), with a
 *    deterministic fallback when the AI answer is unusable; no word is refused, duplicates are;
 *  - the setup changes (type, versions 1↔3, pricing, naming) until the client document is issued, then locks;
 *  - a Brief issues as DOC-BRF-…: requirement tables, acceptance criteria and NFRs, no requirement blocks;
 *  - PRICING CANARY over Briefs and the new settings: sentinel prices on a Brief's version never reach its client
 *    copy, its reviewer copy, its DTOs or the AI prompts; a document set to leave pricing out refuses priced
 *    client copies (export and share), while a priced proposal allows them for share_external holders.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor } from "../helpers/fixtures";
import { drainEngine, failure, setupProposalsFixture, type ProposalsFixture } from "../helpers/proposals-fixture";
import { PRICE_CANARY_TEXT, PRICE_SENTINEL_MINOR, findPricingLeak } from "../helpers/pricing-canary";
import { PRESET_NAME_SETS, defaultScopeFor, presetNames, scopeItems, suggestOutcomeNames, tierKeysFor } from "@/modules/proposals/model";

let t: TestDb;
let f: ProposalsFixture;
let svc: typeof import("@/modules/proposals/service");
let pricing: typeof import("@/modules/pricing/service");
let briefId: string;
let proposalId: string;

async function price(proposal: string, tierIds: string[]) {
  for (const tierId of tierIds) {
    await pricing.saveTierPricing(f.manager, {
      proposalId: proposal,
      tierId,
      currency: "USD",
      note: `${PRICE_CANARY_TEXT} note`,
      revision: 0,
      lines: [{ kind: "fee", label: `${PRICE_CANARY_TEXT} build`, description: "", quantityHundredths: 100, unit: "fixed", unitMinor: PRICE_SENTINEL_MINOR }],
      milestones: [{ label: `${PRICE_CANARY_TEXT} deposit`, trigger: "On signature", percentBp: 10_000 }],
    });
  }
}

async function makeReady(id: string) {
  const dto = await svc.getProposal(f.manager, id);
  await svc.setEstimates(f.manager, id, dto.groups.flatMap((g) => g.items).map((i) => ({ blockId: i.blockId, effortTenths: 20 })));
  await svc.requestDraft(f.manager, id);
  await drainEngine();
  return svc.markReady(f.manager, id);
}

beforeAll(async () => {
  t = await createTestDb();
  f = await setupProposalsFixture();
  svc = await import("@/modules/proposals/service");
  pricing = await import("@/modules/pricing/service");
  const { db } = await import("@/platform/db/client");
  const { permissionOverrides } = await import("@/platform/authz/schema");
  await db.insert(permissionOverrides).values({ employeeId: f.manager.employeeId, permission: "pricing.share_external", effect: "grant", scope: "org", reason: "test", grantedBy: f.manager.employeeId });
  f.manager = await actorFor(f.manager.employeeId);
}, 240_000);

afterAll(async () => {
  await t?.drop();
});

describe("create a Brief or a Proposal", () => {
  it("a Brief defaults to one version without pricing, named by the engine from its scope", async () => {
    const before = f.prompts.length;
    const r = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, docKind: "brief" });
    briefId = r.id;
    expect(r.reference).toMatch(/-B1$/);
    const b = await svc.getProposal(f.manager, briefId);
    expect(b.setup).toMatchObject({ docKind: "brief", versionsMode: "single", versionCount: 1, includePricing: false, namingPreset: "outcome", lockedReason: null });
    expect(b.title).toMatch(/requirements brief$/);
    expect(b.tiers).toHaveLength(1);
    // one version is named from its scope by the engine (no AI call from the web process)
    const expected = suggestOutcomeNames(b.groups, [b.tiers[0].scopeBlockIds]);
    expect(b.tiers.map((x) => x.name)).toEqual(expected.map((e) => e.name));
    expect(f.prompts.slice(before).join("\n")).not.toMatch(/You name the scope versions/);
    // a Brief is not an offer: no validity
    expect(b.validUntil).toBeNull();
    // the single version covers the whole specification by default
    expect(new Set(b.tiers[0].scopeBlockIds)).toEqual(new Set(scopeItems(b.groups).map((i) => i.blockId)));
  });

  it("a Proposal defaults to three priced versions with a professional preset (never Basic · Pro · Max by default)", async () => {
    const r = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, docKind: "proposal" });
    proposalId = r.id;
    expect(r.reference).toMatch(/-P1$/);
    const p = await svc.getProposal(f.manager, proposalId);
    expect(p.setup).toMatchObject({ docKind: "proposal", versionsMode: "multiple", versionCount: 3, includePricing: true });
    expect(p.setup.namingPreset).not.toBe("basic_pro_max");
    expect(p.tiers.map((x) => x.name)).toEqual([...PRESET_NAME_SETS[p.setup.recommendedPreset]]);
  });

  it("every combination can be created; Basic · Pro · Max is an allowed preset; outcome names come from the engine", async () => {
    for (const docKind of ["brief", "proposal"] as const) {
      for (const versionsMode of ["single", "multiple"] as const) {
        for (const includePricing of [false, true]) {
          const r = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, docKind, versionsMode, versionCount: 2, includePricing, namingPreset: "basic_pro_max" });
          const d = await svc.getProposal(f.manager, r.id);
          expect(d.setup).toMatchObject({ docKind, versionsMode, includePricing, versionCount: versionsMode === "single" ? 1 : 2 });
          if (versionsMode === "multiple") expect(d.tiers.map((x) => x.name)).toEqual(["Basic", "Pro"]);
          await svc.archiveProposal(f.manager, r.id);
        }
      }
    }
    const before = f.prompts.length;
    const o = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, versionCount: 3, namingPreset: "outcome" });
    let d = await svc.getProposal(f.manager, o.id);
    const expected = suggestOutcomeNames(d.groups, tierKeysFor(3).map((k) => defaultScopeFor(k, scopeItems(d.groups))));
    expect(d.tiers.map((x) => x.name)).toEqual(expected.map((e) => e.name));
    expect(d.tiers.map((x) => x.tagline)).toEqual(expected.map((e) => e.subtitle));
    // the AI refinement runs in the worker (FakeProvider answers with the engine's names) and applies them
    expect(f.prompts.slice(before).join("\n")).not.toMatch(/You name the scope versions/);
    await drainEngine();
    expect(f.prompts.slice(before).join("\n")).toMatch(/You name the scope versions/);
    expect(findPricingLeak(f.prompts.slice(before).join("\n"))).toBeNull();
    d = await svc.getProposal(f.manager, o.id);
    expect(d.tiers.map((x) => x.name)).toEqual(expected.map((e) => e.name));
    expect(d.events.some((e) => e.kind === "names.suggested")).toBe(true);
    await svc.archiveProposal(f.manager, o.id);
  });

  it("an unusable AI answer falls back to the engine's names; any word is accepted, duplicates are not", async () => {
    const { setFakeProviderForTests } = await import("@/modules/ai/client");
    setFakeProviderForTests({ id: "fake", generate: async () => ({ text: '{"versions":[{"key":"option-1","name":"Same","subtitle":""},{"key":"option-2","name":"same","subtitle":""}]}', stopReason: "end_turn", model: "fake", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 } }) } as never);
    try {
      const o = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, versionCount: 2, namingPreset: "outcome" });
      await drainEngine();
      const d = await svc.getProposal(f.manager, o.id);
      expect(d.tiers.map((x) => x.name)).toEqual(suggestOutcomeNames(d.groups, d.tiers.map((x) => x.scopeBlockIds)).map((e) => e.name));
      const [a, b] = d.tiers;
      for (const name of ["Max", "Pro plan", "Gold", "Premium package"]) expect((await svc.updateTier(f.manager, a.id, { ...a, name })).hint).toBeNull();
      expect(await failure(svc.updateTier(f.manager, a.id, { ...a, name: b.name.toLowerCase() }))).toMatch(/already has that name/);
      expect(await failure(svc.updateTier(f.manager, a.id, { ...a, name: "x".repeat(41) }))).toMatch(/40 characters/);
      await svc.archiveProposal(f.manager, o.id);
    } finally {
      const { FakeProvider } = await import("@/modules/ai/providers/fake");
      const fake = new FakeProvider({ chunkDelayMs: 0 });
      setFakeProviderForTests({ id: "fake", generate: (req) => (f.prompts.push(req.system.map((s) => s.text).join("\n")), fake.generate(req)) });
    }
  });
});

describe("the setup changes until the client document is issued", () => {
  it("single ↔ multiple, type and pricing; add/remove respect the versions mode", async () => {
    const one = (await svc.getProposal(f.manager, briefId)).tiers[0];
    expect(await failure(svc.addTier(f.manager, briefId))).toMatch(/single version/);
    expect(await failure(svc.removeTier(f.manager, one.id))).toMatch(/needs one version/);

    const r = await svc.updateDocumentSetup(f.manager, briefId, { docKind: "brief", versionsMode: "multiple", versionCount: 3, includePricing: false, namingPreset: "foundation" });
    expect(r.added).toBe(2);
    let b = await svc.getProposal(f.manager, briefId);
    expect(b.setup).toMatchObject({ docKind: "brief", versionsMode: "multiple", versionCount: 3, namingPreset: "foundation" });
    expect(b.tiers.map((x) => x.name)).toEqual(presetNames("foundation", 3));
    expect(b.tiers.map((x) => x.key)).toEqual(["basic", "pro", "max"]);
    expect(b.tiers.map((x) => x.id)).toContain(one.id);

    // back to one version: the recommended one stays
    const recommended = b.recommendedTierId!;
    const back = await svc.updateDocumentSetup(f.manager, briefId, { docKind: "brief", versionsMode: "single", includePricing: false, namingPreset: "custom" });
    expect(back.removed).toHaveLength(2);
    b = await svc.getProposal(f.manager, briefId);
    expect(b.tiers.map((x) => x.id)).toEqual([recommended]);
    expect(b.setup.versionsMode).toBe("single");

    // type and pricing are switches too (audited), and switch back
    await svc.updateDocumentSetup(f.manager, briefId, { docKind: "proposal", versionsMode: "single", includePricing: true, namingPreset: "custom" });
    expect((await svc.getProposal(f.manager, briefId)).setup).toMatchObject({ docKind: "proposal", includePricing: true });
    await svc.updateDocumentSetup(f.manager, briefId, { docKind: "brief", versionsMode: "single", includePricing: false, namingPreset: "custom" });
    expect(await failure(svc.updateDocumentSetup(f.reviewer, briefId, { docKind: "brief", versionsMode: "single", includePricing: true, namingPreset: "custom" }))).toMatch(/NOT_FOUND|FORBIDDEN/);
  });
});

describe("PRICING CANARY: Briefs and the pricing setting", () => {
  let briefDocId: string;
  let briefVersionId: string;

  it("a Brief issues as DOC-BRF-… with requirements, acceptance criteria and NFRs, and no requirement blocks", async () => {
    const b = await svc.getProposal(f.manager, briefId);
    // sentinel prices on the Brief's version, although the Brief leaves pricing out of client copies
    await price(briefId, b.tiers.map((x) => x.id));
    const r = await makeReady(briefId);
    expect(r.issueError).toBeNull();
    expect(r.clientDocument?.documentNumber).toMatch(/^DOC-BRF-/);
    briefDocId = r.clientDocument!.documentId;
    briefVersionId = r.clientDocument!.versionId;
    const specs = await import("@/modules/specs/service");
    const loaded = await specs.loadSpec(f.manager, briefDocId, { versionId: briefVersionId });
    const { isRequirementLike } = await import("@/modules/specs/model/blocks");
    expect(loaded.blocks.some((x) => isRequirementLike(x) || x.type === "pricing_ref")).toBe(false);
    expect(loaded.blocks.every((x) => x.id.startsWith("brf-"))).toBe(true);
    const { proposalFactsOf } = await import("@/modules/proposals/document");
    expect(proposalFactsOf(loaded.blocks)).toMatchObject({ docKind: "brief", options: [{ name: b.tiers[0].name }] });
    const { renderClientView, toPlainText } = await import("@/modules/specs/model/export");
    const text = toPlainText(renderClientView({ documentId: briefDocId, title: "", projectName: "", versionLabel: "", state: "baselined", contentHash: "", blocks: loaded.blocks }));
    expect(text).toMatch(/Given .+, when .+, then /);
    expect(text).toMatch(/REQ-TABL-\d{3}/);
    expect(text).toContain("Quality requirements");
    expect(text).toContain("This brief carries no prices.");
    expect(text).not.toContain("Why us");
    // the export source numbers it as a Brief
    const { loadExportSource } = await import("@/modules/exports/source");
    const src = await loadExportSource(f.manager, briefDocId, briefVersionId, "client");
    expect(src.meta.documentNumber).toMatch(/^DOC-BRF-/);
    expect(src.meta.proposal?.docKind).toBe("brief");

    // canary: the store's amounts for this document are absent from every client and reviewer channel
    const needles = await pricing.pricingCanaries({ documentId: briefDocId });
    expect(needles.length).toBeGreaterThan(3);
    const { findNeedles } = await import("@/modules/exports/canary");
    expect(findNeedles(text, needles)).toEqual([]);
    expect(findPricingLeak(text)).toBeNull();
    expect(findPricingLeak(JSON.stringify(src.view))).toBeNull();
    for (const who of [f.teamLead, f.admin]) expect(findPricingLeak(JSON.stringify(await svc.getProposal(who, briefId).catch(() => null)))).toBeNull();
    expect(findPricingLeak(JSON.stringify(await svc.getReviewerCopy(f.manager, briefId)))).toBeNull();
    expect(findPricingLeak(JSON.stringify(await svc.draftInputFor(briefId)))).toBeNull();
    expect(findPricingLeak(f.prompts.join("\n"))).toBeNull();
    // positive control: the manager's pricing workspace does carry them
    expect(findPricingLeak(JSON.stringify(await pricing.getProposalPricing(f.manager, briefId)))).not.toBeNull();
  }, 180_000);

  it("pricing off: no priced client copy (export or share), even for share_external holders; the setup is now fixed", async () => {
    const commercial = await import("@/modules/exports/commercial");
    expect(await failure(commercial.loadCommercialSection(f.manager, { documentId: briefDocId, versionId: briefVersionId, audience: "client_priced" }))).toMatch(/issued without pricing/);
    // the internal manager copy still shows the prices set for it
    const mgr = await commercial.loadCommercialSection(f.manager, { documentId: briefDocId, versionId: briefVersionId, audience: "manager" });
    expect(findPricingLeak(JSON.stringify(mgr))).not.toBeNull();
    // exports and share links both go through requireCommercialSection before anything is queued or frozen
    expect(await failure(commercial.requireCommercialSection(f.manager, { documentId: briefDocId, versionId: briefVersionId, audience: "client_priced" }))).toMatch(/new client document with pricing included/);
    const exportsSvc = await import("@/modules/exports/service");
    const docs = await exportsSvc.exportableDocuments(f.manager, f.projectId);
    expect(docs.find((d) => d.id === briefDocId)?.setup).toMatchObject({ docKind: "brief", includePricing: false });
    // issued: the setup is fixed
    expect((await svc.getProposal(f.manager, briefId)).setup.lockedReason).toMatch(/issued/);
    expect(await failure(svc.updateDocumentSetup(f.manager, briefId, { docKind: "brief", versionsMode: "single", includePricing: true, namingPreset: "custom" }))).toMatch(/issued/);
  }, 120_000);

  it("pricing on: a priced proposal allows priced client copies for share_external holders, never for reviewers", async () => {
    const p = await svc.getProposal(f.manager, proposalId);
    await price(proposalId, p.tiers.map((x) => x.id));
    const r = await makeReady(proposalId);
    expect(r.clientDocument?.documentNumber).toMatch(/^DOC-PRP-/);
    const commercial = await import("@/modules/exports/commercial");
    const section = await commercial.loadCommercialSection(f.manager, { documentId: r.clientDocument!.documentId, versionId: r.clientDocument!.versionId, audience: "client_priced" });
    expect(section?.options.map((o) => o.name)).toEqual(p.tiers.map((x) => x.name));
    expect(findPricingLeak(JSON.stringify(section))).not.toBeNull();
    expect(await failure(commercial.loadCommercialSection(f.reviewer, { documentId: r.clientDocument!.documentId, versionId: r.clientDocument!.versionId, audience: "client_priced" }))).not.toBe("no error");
    expect(findPricingLeak(JSON.stringify(await svc.getReviewerCopy(f.manager, proposalId)))).toBeNull();
  }, 180_000);
});
