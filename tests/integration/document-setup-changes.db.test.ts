/**
 * Changing a client document's setup after work has been done on it (review findings, user decision 2026-11-24):
 *  - drafted text records the setup it was written for; a type or versions change makes it out of date, blocks
 *    Mark ready (and the issue itself) until it is redrafted or saved again by hand; terms, title, reference
 *    letter and validity follow the new type;
 *  - one version is named from its scope with single-scope text; one version becoming two rebuilds their scopes
 *    from priority; accepted preview names are applied exactly; typed subtitles survive a preset change;
 *  - RACE (pricing-security): a setup change waiting on the per-proposal issue lock re-reads the row and refuses
 *    when the document was issued meanwhile; priced client copies also follow what was ISSUED, not the column;
 *  - the pricing canary keeps covering prices of versions removed by a setup change;
 *  - "(recommended)" is never set in the commercial section of a Brief or a single-version document;
 *  - the web process never calls the AI for version names (worker run "proposal_names" does).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor } from "../helpers/fixtures";
import { drainEngine, failure, setupProposalsFixture, type ProposalsFixture } from "../helpers/proposals-fixture";
import { PRICE_CANARY_TEXT, PRICE_SENTINEL_MINOR } from "../helpers/pricing-canary";
import { BRIEF_DEFAULT_TERMS, SINGLE_VERSION_TEXT, TIER_PRESETS, defaultScopeFor, scopeItems, suggestOutcomeNames } from "@/modules/proposals/model";

let t: TestDb;
let f: ProposalsFixture;
let svc: typeof import("@/modules/proposals/service");
let pricing: typeof import("@/modules/pricing/service");

async function price(proposal: string, tierIds: string[], minor = PRICE_SENTINEL_MINOR) {
  for (const tierId of tierIds) {
    await pricing.saveTierPricing(f.manager, {
      proposalId: proposal,
      tierId,
      currency: "USD",
      note: `${PRICE_CANARY_TEXT} note`,
      revision: 0,
      lines: [{ kind: "fee", label: `${PRICE_CANARY_TEXT} build`, description: "", quantityHundredths: 100, unit: "fixed", unitMinor: minor }],
      milestones: [{ label: "Deposit", trigger: "On signature", percentBp: 10_000 }],
    });
  }
}

async function estimateAndDraft(id: string) {
  const dto = await svc.getProposal(f.manager, id);
  await svc.setEstimates(f.manager, id, dto.groups.flatMap((g) => g.items).map((i) => ({ blockId: i.blockId, effortTenths: 20 })));
  await svc.requestDraft(f.manager, id);
  await drainEngine();
}

const create = (input: Partial<Parameters<typeof svc.createProposal>[1]>) => svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, ...input });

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

describe("drafted text and a setup change", () => {
  it("Proposal → Brief after drafting: text out of date, Mark ready and issue blocked until redrafted; terms, title, reference, validity follow", async () => {
    const { id, reference } = await create({ docKind: "proposal" });
    expect(reference).toMatch(/-P\d+$/);
    await estimateAndDraft(id);
    let p = await svc.getProposal(f.manager, id);
    expect(p.narrative?.fitsSetup).toBe(true);
    expect(p.validUntil).not.toBeNull();
    expect(p.title).toMatch(/: proposal$/);

    const r = await svc.updateDocumentSetup(f.manager, id, { docKind: "brief", versionsMode: "single", includePricing: false, namingPreset: "outcome" });
    expect(r.textOutOfDate).toBe(true);
    expect(r.reference).toMatch(/-B\d+$/);
    p = await svc.getProposal(f.manager, id);
    expect(p.reference).toBe(r.reference);
    expect(p.title).toMatch(/: requirements brief$/);
    expect(p.validUntil).toBeNull();
    expect(p.narrative?.fitsSetup).toBe(false);
    expect(p.narrative?.writtenFor).toMatch(/Proposal · 3 versions/);
    const item = p.readiness.find((x) => x.id === "narrative_setup");
    expect(item).toMatchObject({ ok: false, blocking: true });
    expect(await failure(svc.markReady(f.manager, id))).toMatch(/text fits the current setup/);

    // the redraft is written for the new setup; a Brief's change control replaces the proposal's default terms
    await svc.requestDraft(f.manager, id);
    await drainEngine();
    p = await svc.getProposal(f.manager, id);
    expect(p.narrative?.fitsSetup).toBe(true);
    expect(p.narrative?.sections.terms).toBe(BRIEF_DEFAULT_TERMS);
    expect(p.readiness.find((x) => x.id === "narrative_setup")?.ok).toBe(true);
    const ready = await svc.markReady(f.manager, id);
    expect(ready.issueError).toBeNull();
    expect(ready.clientDocument?.documentNumber).toMatch(/^DOC-BRF-/);
    const specs = await import("@/modules/specs/service");
    const { renderClientView, toPlainText } = await import("@/modules/specs/model/export");
    const loaded = await specs.loadSpec(f.manager, ready.clientDocument!.documentId, { versionId: ready.clientDocument!.versionId });
    const text = toPlainText(renderClientView({ documentId: "", title: "", projectName: "", versionLabel: "", state: "baselined", contentHash: "", blocks: loaded.blocks }));
    expect(text).not.toMatch(/three ways|sets out 3 ways|This proposal/);
    // single version: no "option you chose" wording anywhere in the client copy
    expect(text).not.toMatch(/option you|selected option|your option|of this option/i);
  }, 240_000);

  it("saving the text by hand confirms it for the new setup", async () => {
    const { id } = await create({ docKind: "brief" });
    await estimateAndDraft(id);
    await svc.updateDocumentSetup(f.manager, id, { docKind: "brief", versionsMode: "multiple", versionCount: 2, includePricing: false, namingPreset: "launch" });
    let p = await svc.getProposal(f.manager, id);
    expect(p.narrative?.fitsSetup).toBe(false);
    await svc.saveNarrative(f.manager, id, { sections: p.narrative!.sections, baseVersionNo: p.narrative!.versionNo });
    p = await svc.getProposal(f.manager, id);
    expect(p.narrative?.fitsSetup).toBe(true);
    await svc.archiveProposal(f.manager, id);
  }, 180_000);
});

describe("versions and names on a setup change", () => {
  it("several → one: named from its scope, single-scope text instead of a middle option's", async () => {
    const { id } = await create({ docKind: "brief", versionsMode: "multiple", versionCount: 2, namingPreset: "launch" });
    let p = await svc.getProposal(f.manager, id);
    expect(p.tiers.map((x) => x.name)).toEqual(["Launch", "Expand"]);
    await svc.updateDocumentSetup(f.manager, id, { docKind: "brief", versionsMode: "single", includePricing: false, namingPreset: "launch" });
    p = await svc.getProposal(f.manager, id);
    expect(p.tiers).toHaveLength(1);
    const [only] = p.tiers;
    expect(only.name).toBe(suggestOutcomeNames(p.groups, [only.scopeBlockIds])[0].name);
    expect(only.name).not.toBe("Launch");
    expect(only.tagline).not.toBe(TIER_PRESETS.pro.tagline);
    expect(only.summary).toBe(SINGLE_VERSION_TEXT.summary);
    expect(p.setup.namingPreset).toBe("outcome");
    await svc.archiveProposal(f.manager, id);
  });

  it("one → two: must-haves, then must + should (scopes rebuilt from priority)", async () => {
    const { id } = await create({ docKind: "brief" });
    await svc.updateDocumentSetup(f.manager, id, { docKind: "brief", versionsMode: "multiple", versionCount: 2, includePricing: false, namingPreset: "essential" });
    const p = await svc.getProposal(f.manager, id);
    const items = scopeItems(p.groups);
    expect(p.tiers.map((x) => x.key)).toEqual(["basic", "pro"]);
    expect(p.tiers.map((x) => new Set(x.scopeBlockIds))).toEqual([new Set(defaultScopeFor("basic", items)), new Set(defaultScopeFor("pro", items))]);
    expect(p.tiers.map((x) => x.name)).toEqual(["Essential", "Professional"]);
    await svc.archiveProposal(f.manager, id);
  });

  it("accepted preview names apply exactly; a preset change keeps subtitles typed by hand", async () => {
    const { id } = await create({ versionCount: 3, namingPreset: "essential" });
    let p = await svc.getProposal(f.manager, id);
    const [a] = p.tiers;
    await svc.updateTier(f.manager, a.id, { ...a, tagline: "Our own subtitle for the first version" });
    const names = [
      { name: "Restaurant operations suite", subtitle: "Point of sale and kitchen" },
      { name: "Operations plus finance", subtitle: "" },
      { name: "Everything in the spec", subtitle: "All of it" },
    ];
    await svc.updateDocumentSetup(f.manager, id, { docKind: "proposal", versionsMode: "multiple", versionCount: 3, includePricing: true, namingPreset: "outcome", names });
    p = await svc.getProposal(f.manager, id);
    expect(p.tiers.map((x) => x.name)).toEqual(names.map((n) => n.name));
    // the typed subtitle stays; preset subtitles follow the accepted names
    expect(p.tiers[0].tagline).toBe("Our own subtitle for the first version");
    expect(p.tiers[2].tagline).toBe("All of it");
    await svc.updateDocumentSetup(f.manager, id, { docKind: "proposal", versionsMode: "multiple", versionCount: 3, includePricing: true, namingPreset: "foundation" });
    p = await svc.getProposal(f.manager, id);
    expect(p.tiers.map((x) => x.name)).toEqual(["Foundation", "Growth", "Scale"]);
    expect(p.tiers[0].tagline).toBe("Our own subtitle for the first version");
    // the hard rules hold for accepted names too
    expect(await failure(svc.updateDocumentSetup(f.manager, id, { docKind: "proposal", versionsMode: "multiple", versionCount: 3, includePricing: true, namingPreset: "outcome", names: [names[0], names[0], names[2]] }))).toMatch(/Give each version its own name/);
    await svc.archiveProposal(f.manager, id);
  });

  it("the web process never calls the AI for names; the worker run does and only returns names unless asked to apply", async () => {
    const { db } = await import("@/platform/db/client");
    const { aiBudgetReservations, aiUsageEvents } = await import("@/modules/ai/schema");
    const { sql } = await import("drizzle-orm");
    const counts = async () => ({
      usage: (await db.select({ n: sql<number>`count(*)::int` }).from(aiUsageEvents))[0].n,
      reservations: (await db.select({ n: sql<number>`count(*)::int` }).from(aiBudgetReservations))[0].n,
    });
    const prompts = f.prompts.length;
    const before = await counts();
    // web paths: create with three versions and the essential preset, preview outcome names, switch to outcome
    const { id } = await create({ versionCount: 3, namingPreset: "essential" });
    const preview = await svc.previewVersionNames(f.manager, id, "outcome");
    await svc.updateDocumentSetup(f.manager, id, { docKind: "proposal", versionsMode: "multiple", versionCount: 3, includePricing: true, namingPreset: "outcome", applyNames: true });
    expect(f.prompts.length).toBe(prompts);
    expect(await counts()).toEqual(before);
    const p = await svc.getProposal(f.manager, id);
    expect(p.tiers.map((x) => x.name)).toEqual(preview.map((n) => n.name));

    // the worker run: AI names returned for "Use these names", nothing applied
    const { runId } = await svc.requestVersionNames(f.manager, id, { apply: false });
    await drainEngine();
    expect(f.prompts.slice(prompts).join("\n")).toMatch(/You name the scope versions/);
    const r = await svc.versionNamesRun(f.manager, id, runId);
    expect(r.status).toBe("succeeded");
    expect(r.names?.map((n) => n.name)).toEqual(preview.map((n) => n.name));
    await svc.archiveProposal(f.manager, id);
  }, 120_000);
});

describe("RACE: a setup change while the document is being issued", () => {
  it("a setup change waiting on the issue lock re-reads the row and refuses once the document was issued", async () => {
    const { id } = await create({ docKind: "brief", includePricing: false, namingPreset: "custom" });
    const lockKey = `proposal-document:${id}`;
    const holder = new Client({ connectionString: process.env.DATABASE_URL });
    await holder.connect();
    try {
      // stand in for prepareClientDocument: hold the per-proposal issue lock while the document gets issued
      await holder.query("begin");
      await holder.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [lockKey]);
      const pending = svc.updateDocumentSetup(f.manager, id, { docKind: "brief", versionsMode: "single", includePricing: true, namingPreset: "outcome" }).then(
        () => "committed",
        (e: Error & { code?: string }) => `${e.code ?? ""} ${e.message}`,
      );
      // wait until the setup change is blocked on the lock (its checks before the lock have passed)
      for (let i = 0; i < 100; i++) {
        const { rows } = await holder.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted");
        if (rows[0].n > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      const { rows: waiting } = await holder.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted");
      expect(waiting[0].n).toBeGreaterThan(0);
      // "issue" the document while the change waits (any spec document satisfies the foreign key)
      await holder.query("update proposals set proposal_document_id = $1, status = 'ready' where id = $2", [f.specDocumentId, id]);
      await holder.query("commit");
      expect(await pending).toMatch(/CONFLICT .*issued/);
      const { rows } = await holder.query("select include_pricing, versions_mode from proposals where id = $1", [id]);
      expect(rows[0]).toEqual({ include_pricing: false, versions_mode: "single" });
      await holder.query("update proposals set proposal_document_id = null, status = 'draft' where id = $1", [id]);
    } finally {
      await holder.end();
    }
    await svc.archiveProposal(f.manager, id);
  });

  it("priced client copies follow what was ISSUED: a document issued without pricing stays unpriced even if the column changes", async () => {
    const { id } = await create({ docKind: "brief", includePricing: false, namingPreset: "custom" });
    const dto = await svc.getProposal(f.manager, id);
    await price(id, dto.tiers.map((x) => x.id));
    await estimateAndDraft(id);
    const ready = await svc.markReady(f.manager, id);
    expect(ready.issueError).toBeNull();
    const doc = ready.clientDocument!;
    const { db } = await import("@/platform/db/client");
    const { proposals } = await import("@/modules/proposals/schema");
    const { eq } = await import("drizzle-orm");
    // simulate a lost race: the column flips to "priced" after the unpriced issue
    await db.update(proposals).set({ includePricing: true }).where(eq(proposals.id, id));
    const commercial = await import("@/modules/exports/commercial");
    expect(await failure(commercial.requireCommercialSection(f.manager, { documentId: doc.documentId, versionId: doc.versionId, audience: "client_priced" }))).toMatch(/issued without pricing/);
    const setups = await svc.clientDocumentSetups([doc.documentId]);
    expect(setups.get(doc.documentId)?.includePricing).toBe(false);
  }, 240_000);
});

describe("pricing after a setup change", () => {
  it("the canary still covers prices of versions removed by a switch to a single version", async () => {
    const { id } = await create({ docKind: "proposal", versionCount: 3 });
    const dto = await svc.getProposal(f.manager, id);
    const removedAmount = 4_321_987; // $43,219.87 on the version that is removed below
    await price(id, [dto.tiers[0].id], removedAmount);
    await price(id, dto.tiers.slice(1).map((x) => x.id));
    const before = await pricing.pricingCanaries({ documentId: f.specDocumentId });
    expect(before.some((n) => n.includes("43,219.87"))).toBe(true);
    await svc.updateDocumentSetup(f.manager, id, { docKind: "proposal", versionsMode: "single", includePricing: true, namingPreset: "outcome" });
    const after = await svc.getProposal(f.manager, id);
    expect(after.tiers.map((x) => x.id)).not.toContain(dto.tiers[0].id);
    const needles = await pricing.pricingCanaries({ documentId: f.specDocumentId });
    expect(needles.some((n) => n.includes("43,219.87"))).toBe(true);
    await svc.archiveProposal(f.manager, id);
  });

  it("(recommended) only in a Proposal with several priced versions; never in a Brief or a single version", async () => {
    const commercial = await import("@/modules/exports/commercial");
    const issue = async (input: Partial<Parameters<typeof svc.createProposal>[1]>) => {
      const { id } = await create(input);
      const dto = await svc.getProposal(f.manager, id);
      await price(id, dto.tiers.map((x) => x.id));
      await estimateAndDraft(id);
      const r = await svc.markReady(f.manager, id);
      expect(r.issueError).toBeNull();
      return commercial.loadCommercialSection(f.manager, { documentId: r.clientDocument!.documentId, versionId: r.clientDocument!.versionId, audience: "client_priced" });
    };
    const multi = await issue({ docKind: "proposal", versionCount: 3, includePricing: true, namingPreset: "essential" });
    expect(multi?.options.filter((o) => o.recommended)).toHaveLength(1);
    const single = await issue({ docKind: "proposal", versionsMode: "single", includePricing: true });
    expect(single?.options.some((o) => o.recommended)).toBe(false);
    const brief = await issue({ docKind: "brief", versionsMode: "multiple", versionCount: 3, includePricing: true, namingPreset: "launch" });
    expect(brief?.options).toHaveLength(3);
    expect(brief?.options.some((o) => o.recommended)).toBe(false);
  }, 400_000);
});
