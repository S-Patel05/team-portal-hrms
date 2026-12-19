/**
 * Proposals ↔ pricing ↔ exports / share ↔ demos (PROP-01..06, DOC-02/04, DEMO-01/03), on the
 * seeded SH-TABL proposal (three priced options over TableTop v2 Baseline 2):
 *
 *  - marking a proposal ready issues its money-free CLIENT DOCUMENT (a spec document of kind
 *    "proposal", baselined per issue; idempotent; never an SRS);
 *  - the pricing provider answers only for that document, with client-facing option names;
 *  - priced copies need commercial terms (an SRS has none), pricing.view (+ share_external
 *    for client copies), and are never re-served; price-free copies are;
 *  - the PROP-04 canary needles cover the proposal's amounts and are absent from client output;
 *  - demos are generated per option, keyed by position, named by the option, and go stale when
 *    the option changes; stale demos cannot be shared; long or internal names are refused.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";
import type { SeedContext } from "@/platform/seed-types";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);

let t: TestDb;
let db: typeof import("@/platform/db/client").db;
let proposals: typeof import("@/modules/proposals/service");
let specs: typeof import("@/modules/specs/service");
let exportsSvc: typeof import("@/modules/exports/service");
let commercial: typeof import("@/modules/exports/commercial");
let shareSvc: typeof import("@/modules/share/service");
let demosSvc: typeof import("@/modules/demos/service");
let pricing: typeof import("@/modules/pricing/public");

let superAdmin: Actor;
let manager: Actor;
let admin: Actor;
let employee: Actor;
let proposalId: string;
let srsDocId: string;
let srsVersionId: string;
let propDocId: string;
let propVersionId: string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { cause?: Error; code?: string };
    return `${err.code ?? ""} ${err.message} ${err.cause?.message ?? ""}`;
  }
}

async function grant(employeeId: string, permission: string) {
  const { permissionOverrides } = await import("@/platform/authz/schema");
  await db.insert(permissionOverrides).values({ employeeId, permission, effect: "grant", scope: "org", reason: "test", grantedBy: employeeId });
}

async function storedBytes(artifactId: string): Promise<Buffer> {
  const { exportArtifacts } = await import("@/modules/exports/schema");
  const { files } = await import("@/platform/storage/schema");
  const { storageDriver } = await import("@/platform/storage/drivers");
  const [a] = await db.select().from(exportArtifacts).where(eq(exportArtifacts.id, artifactId));
  const [f] = await db.select().from(files).where(eq(files.id, a.fileId!));
  const chunks: Buffer[] = [];
  for await (const c of (await storageDriver().get(f.storageKey)).body) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

async function clientText(documentId: string, versionId: string): Promise<string> {
  const { renderClientView, toPlainText } = await import("@/modules/specs/model/export");
  const loaded = await specs.loadSpec(manager, documentId, { versionId });
  const view = renderClientView({ documentId, title: "", projectName: "", versionLabel: "", state: "baselined", contentHash: "", blocks: loaded.blocks });
  return `${toPlainText(view)}\n${JSON.stringify(view.blocks)}`;
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.AI_PROVIDER = "fake";
  process.env.CHROME_PATH = CHROME;
  ({ db } = await import("@/platform/db/client"));
  const { seedBase } = await import("@/platform/seed/base");
  const { moduleSeeds } = await import("@/platform/seed-registry");
  const ctx: SeedContext = { db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined };
  await seedBase(db, ctx);
  for (const s of moduleSeeds) if (s && ["identity", "org", "settings", "ai", "clients", "specs", "brandkit", "proposals", "pricing"].includes(s.name)) await s.run(ctx);

  proposals = await import("@/modules/proposals/service");
  specs = await import("@/modules/specs/service");
  exportsSvc = await import("@/modules/exports/service");
  commercial = await import("@/modules/exports/commercial");
  shareSvc = await import("@/modules/share/service");
  demosSvc = await import("@/modules/demos/service");
  pricing = await import("@/modules/pricing/public");

  superAdmin = await actorFor(ctx.employeeIdByCode.get("EMP-001")!);
  manager = await actorFor(ctx.employeeIdByCode.get("EMP-003")!);
  admin = await actorFor(ctx.employeeIdByCode.get("EMP-005")!);
  employee = await actorFor(ctx.employeeIdByCode.get("EMP-010")!);

  const schema = await import("@/modules/proposals/schema");
  const { SAMPLE_PROPOSAL_TITLE } = await import("@/modules/proposals/seed");
  const [p] = await db.select().from(schema.proposals).where(eq(schema.proposals.title, SAMPLE_PROPOSAL_TITLE));
  proposalId = p.id;
  srsDocId = p.specDocumentId;
  srsVersionId = p.specVersionId;
}, 240_000);

afterAll(async () => {
  if (hasChrome) await (await import("@/modules/render/service")).closeRenderer().catch(() => undefined);
  await t?.drop();
});

describe("client document (PROP-02 → DOC-02/04)", () => {
  it("is issued when the proposal is marked ready: a money-free, baselined proposal document", async () => {
    const r = await proposals.markReady(manager, proposalId);
    expect(r.issueError).toBeNull();
    expect(r.clientDocument?.documentNumber).toBe("DOC-PRP-SHTABLP1");
    propDocId = r.clientDocument!.documentId;
    propVersionId = r.clientDocument!.versionId;
    const summary = await specs.getDocumentSummary(manager, propDocId);
    expect(summary.kind).toBe("proposal");
    expect(summary.currentBaseline?.number).toBe(1);
    const dto = await proposals.getProposal(manager, proposalId);
    expect(dto.clientDocument).toMatchObject({ documentId: propDocId, versionId: propVersionId, baselineNo: 1, current: true });

    const text = await clientText(propDocId, propVersionId);
    expect(text).toContain("POS, stock and books");
    expect(text).toContain("We recommend POS, stock and books");
    expect(text).not.toMatch(/\b(Basic|Pro|Max)\b/);
    const needles = await pricing.pricingCanaries({ documentId: propDocId });
    expect(needles.length).toBeGreaterThan(20);
    const { findNeedles } = await import("@/modules/exports/canary");
    expect(findNeedles(text, needles)).toEqual([]);
    // the issued document lives under its proposal, not in the project's Specifications list
    const listed = await specs.listDocuments(manager, { projectId: summary.projectId, kinds: specs.SPEC_LIST_KINDS });
    expect(listed.map((d) => d.id)).not.toContain(propDocId);
    expect(listed.every((d) => d.kind === "srs")).toBe(true);
    expect((await specs.recentDocuments(manager, 50)).map((d) => d.id)).not.toContain(propDocId);
    // and the proposal's spec reference reads "Baseline 1 · v…", never "(Baseline 1 (v…))"
    expect(dto.spec.baselineLabel).toMatch(/^Baseline \d+ · v\d+$/);
    expect(text).not.toMatch(/\(Baseline \d+ \(/);
  });

  it("re-issuing unchanged content writes nothing; a changed proposal issues the next baseline", async () => {
    const again = await proposals.prepareClientDocument(manager, proposalId);
    expect(again.changed).toBe(false);
    expect(again.versionId).toBe(propVersionId);

    await proposals.reopenDraft(manager, proposalId);
    expect((await proposals.getProposal(manager, proposalId)).clientDocument?.current).toBe(false);
    expect(await failure(proposals.prepareClientDocument(manager, proposalId))).toMatch(/Mark the proposal ready first/);
    const tier = (await proposals.getProposal(manager, proposalId)).tiers[0];
    await proposals.updateTier(manager, tier.id, { ...tier, name: "Till and stock" });
    const r = await proposals.markReady(manager, proposalId);
    expect(r.clientDocument?.label).toMatch(/Baseline 2/);
    expect(r.clientDocument?.documentId).toBe(propDocId);
    propVersionId = r.clientDocument!.versionId;
    expect(await clientText(propDocId, propVersionId)).toContain("Till and stock");
  });

  it("never issues over a specification, and only managers issue", async () => {
    const { issueProposalDocument } = await import("@/modules/specs/proposal-docs");
    const base = { projectId: (await specs.getDocumentSummary(manager, srsDocId)).projectId, projectName: "P", clientName: null, title: "T", docCode: "XX", blocks: [], note: "" };
    expect(await failure(issueProposalDocument(manager, { ...base, documentId: srsDocId }))).toMatch(/NOT_FOUND/);
    expect(await failure(issueProposalDocument(employee, { ...base, documentId: null }))).toMatch(/FORBIDDEN/);
    expect(await failure(proposals.prepareClientDocument(employee, proposalId))).toMatch(/NOT_FOUND|FORBIDDEN/);
    expect(await failure(proposals.createProposal(manager, { projectId: base.projectId, specDocumentId: propDocId, tierCount: 2 }))).toMatch(/specification/);
  });
});

describe("commercial terms and priced copies (PROP-03/06)", () => {
  it("the provider answers only for the proposal document, with the client-facing option names", async () => {
    const s = await commercial.loadCommercialSection(manager, { documentId: propDocId, versionId: propVersionId, audience: "manager" });
    expect(s?.currency).toBe("USD");
    expect(s?.options.map((o) => o.name)).toEqual(["Till and stock", "POS, stock and books", "Full Restaurant System"]);
    expect(s?.options.filter((o) => o.recommended).map((o) => o.name)).toEqual(["POS, stock and books"]);
    expect(s?.milestones[0].label).toBe("Till and stock: Kick-off");
    expect(s?.notes).toEqual([]);
    // proposal-level pricing-store tables (DOC-STYLE C2), seeded through the pricing DAL
    expect(s?.validUntil).toBeNull(); // the proposal's own validity is stated once, in Next steps
    expect(s?.priceValidity?.validUntil).toBeNull(); // seeded without: the proposal validity already states it
    expect(s?.priceValidity?.addonValidityMonths).toBe(12);
    expect(s?.addons?.map((a) => a.label)).toEqual(["HR and payroll", "Demand forecasting", "Delivery platform integration", "Additional branch onboarding"]);
    expect(s?.support?.freePeriodDays).toBe(30);
    expect(s?.support?.rates.find((r) => r.service === "Major addition")?.amountMinor).toBeNull();
    expect(s?.inclusions?.excluded).toContain("Hardware (POS terminals, printers, tablets)");
    expect(s?.clientCosts).toHaveLength(3);
    expect(s?.paymentTerms).toMatchObject({ paymentDueDays: 3, latePaymentSuspendDays: 7, depositNonRefundable: true, delayPenaltyCapBp: 1500 });
    expect(await commercial.loadCommercialSection(manager, { documentId: srsDocId, versionId: srsVersionId, audience: "manager" })).toBeNull();
    expect(await commercial.loadCommercialSection(manager, { documentId: propDocId, versionId: propVersionId, audience: "client" })).toBeNull();
    expect(await failure(commercial.loadCommercialSection(employee, { documentId: propDocId, versionId: propVersionId, audience: "manager" }))).toMatch(/NOT_FOUND/);
  });

  it("an SRS never carries prices; proposal priced copies are queued fresh each time", async () => {
    expect(await failure(exportsSvc.requestExport(manager, { documentId: srsDocId, versionRef: srsVersionId, format: "docx", audience: "manager" }))).toMatch(/no commercial terms/);
    const a = await exportsSvc.requestExport(manager, { documentId: propDocId, versionRef: propVersionId, format: "docx", audience: "manager" });
    const b = await exportsSvc.requestExport(manager, { documentId: propDocId, versionRef: propVersionId, format: "docx", audience: "manager" });
    expect(a.reused || b.reused).toBe(false);
    expect(a.artifactId).not.toBe(b.artifactId);
    const c = await exportsSvc.requestExport(manager, { documentId: propDocId, versionRef: propVersionId, format: "docx", audience: "client" });
    const render = await import("@/modules/exports/render");
    await render.renderArtifact(a.artifactId);
    await render.renderArtifact(c.artifactId);
    const d = await exportsSvc.requestExport(manager, { documentId: propDocId, versionRef: propVersionId, format: "docx", audience: "client" });
    expect(d).toMatchObject({ reused: true, artifactId: c.artifactId });

    const { scanDocx } = await import("@/modules/exports/canary");
    const needles = await pricing.pricingCanaries({ documentId: propDocId });
    expect((await exportsSvc.getExport(manager, a.artifactId)).status).toBe("ready");
    expect(scanDocx(await storedBytes(a.artifactId), needles).length).toBeGreaterThan(0); // positive control
    // the canary covers every pricing-store table: add-ons, support rates, client costs, the delay penalty
    for (const n of ["$6,400.00", "$2,800.00", "$180.00", "$65.00", "$18.50", "$150.00"]) expect(needles).toContain(n);
    // the manager copy prints the commercial section as its own numbered H1, just before Next steps
    const { zipText } = await import("@/modules/exports/docx/zip-read");
    const managerText = zipText(await storedBytes(a.artifactId)).get("word/document.xml")!.replace(/<[^>]+>/g, "");
    const at = (s: string) => managerText.indexOf(s);
    expect(at("Commercial terms")).toBeGreaterThan(-1);
    expect(at("Commercial terms")).toBeLessThan(at("Next steps"));
    expect(at("Optional add-ons")).toBeGreaterThan(at("Commercial terms"));
    expect(at("Optional add-ons")).toBeLessThan(at("Next steps"));
    expect(managerText).toContain("$2,800.00 per platform");
    expect((await exportsSvc.getExport(manager, c.artifactId)).status).toBe("ready");
    expect(scanDocx(await storedBytes(c.artifactId), needles)).toEqual([]);
    expect(zipText(await storedBytes(c.artifactId)).get("word/document.xml")).not.toContain("Commercial terms");
    const docx = (await storedBytes(c.artifactId)).toString("latin1");
    expect(docx).not.toMatch(/\bBasic\b|\bMax\b/);
  }, 120_000);

  it("a client copy with prices needs pricing.view AND pricing.share_external", async () => {
    await grant(admin.employeeId, "pricing.share_external");
    const adminShare = await actorFor(admin.employeeId);
    expect(await failure(exportsSvc.requestExport(adminShare, { documentId: propDocId, versionRef: propVersionId, format: "docx", audience: "client_priced" }))).toMatch(/FORBIDDEN/);
    expect(exportsSvc.requestableAudiences(adminShare)).not.toContain("client_priced");
    await grant(superAdmin.employeeId, "pricing.share_external");
    const sa = await actorFor(superAdmin.employeeId);
    expect(exportsSvc.requestableAudiences(sa)).toContain("client_priced");
    const r = await exportsSvc.requestExport(sa, { documentId: propDocId, versionRef: propVersionId, format: "docx", audience: "client_priced" });
    expect(r.reused).toBe(false);
  });
});

describe("share links (DOC-04/05, PROP-04/06)", () => {
  it("a client link of the proposal passes the canary; a priced link carries the section; an SRS has none to carry", async () => {
    const link = await shareSvc.createShareLink(manager, { documentId: propDocId, versionId: propVersionId, audience: "client", expiresInDays: 7 });
    const { shareLinks } = await import("@/modules/share/schema");
    const [row] = await db.select().from(shareLinks).where(eq(shareLinks.id, link.id));
    const { findNeedles } = await import("@/modules/exports/canary");
    expect(findNeedles(JSON.stringify(row.snapshot), await pricing.pricingCanaries({ documentId: propDocId }))).toEqual([]);
    expect(row.snapshot.commercial).toBeNull();
    expect(row.snapshot.meta.documentNumber).toBe("DOC-PRP-SHTABLP1");

    const sa = await actorFor(superAdmin.employeeId);
    const priced = await shareSvc.createShareLink(sa, { documentId: propDocId, versionId: propVersionId, audience: "client_priced", expiresInDays: 3 });
    const [prow] = await db.select().from(shareLinks).where(eq(shareLinks.id, priced.id));
    expect(prow.snapshot.commercial?.options).toHaveLength(3);
    expect(await failure(shareSvc.createShareLink(sa, { documentId: srsDocId, versionId: srsVersionId, audience: "client_priced", expiresInDays: 3, acknowledgePriceWarnings: true }))).toMatch(/no commercial terms/);
    // priced links are listed only to pricing.view holders
    expect((await shareSvc.listShareLinks(admin, row.projectId)).some((l) => l.audience === "client_priced")).toBe(false);
  });
});

describe("demos from proposal options (DEMO-01/03)", () => {
  let ids: string[] = [];

  it("queues one demo per option, keyed by position and named by the option", async () => {
    expect(await failure(demosSvc.requestDemosForProposal(employee, { proposalId }))).toMatch(/FORBIDDEN|NOT_FOUND/);
    const r = await demosSvc.requestDemosForProposal(manager, { proposalId });
    ids = r.ids;
    expect(ids).toHaveLength(3);
    const { demos } = await import("@/modules/demos/schema");
    const rows = await db.select().from(demos).where(eq(demos.proposalId, proposalId));
    expect(rows.map((d) => d.tierKey).sort()).toEqual(["option-1", "option-2", "option-3"]);
    expect(rows.map((d) => d.tierName).sort()).toEqual(["Full Restaurant System", "POS, stock and books", "Till and stock"]);
    expect(rows.every((d) => d.proposalTierId && d.scopeHash && d.versionId === srsVersionId)).toBe(true);
    expect(rows.every((d) => !/basic|\bpro\b|\bmax\b/i.test(JSON.stringify(d.scope)))).toBe(true);
    const options = await demosSvc.listProposalDemos(manager, proposalId);
    expect(options.every((o) => o.demo && !o.demo.stale)).toBe(true);
    // numbered per option, so a second request is version 2 of each
    const again = await demosSvc.requestDemosForProposal(manager, { proposalId, tierIds: [rows[0].proposalTierId!] });
    const [v2] = await db.select().from(demos).where(eq(demos.id, again.ids[0]));
    expect(v2.demoVersion).toBe(2);
    expect((await db.select().from(demos).where(and(eq(demos.documentId, srsDocId), isNull(demos.proposalTierId)))).length).toBe(0);
  });

  it.runIf(hasChrome)("a ready demo embeds in the current proposal issue until its option changes", async () => {
    const { generateDemo } = await import("@/modules/demos/generate");
    await generateDemo(ids[0]);
    const demo = await demosSvc.getDemo(manager, ids[0]);
    expect(demo.status).toBe("ready");
    expect(demo.stale).toBe(false);
    await demosSvc.assertDemoShareable(ids[0], { documentId: propDocId, versionId: propVersionId, kind: "proposal" });
    const offered = await demosSvc.readyDemosForDocument(manager, propDocId);
    expect(offered.map((d) => d.id)).toContain(ids[0]);
    expect(offered.every((d) => d.versionId === propVersionId)).toBe(true);
    // the option changes: the demo is out of date and can no longer be shared
    await proposals.reopenDraft(manager, proposalId);
    const p = await proposals.getProposal(manager, proposalId);
    const tier = p.tiers.find((x) => x.id === demo.proposalTierId)!;
    await proposals.updateTier(manager, tier.id, { ...tier, name: `${tier.name.split(" ")[0]} essentials` });
    expect((await demosSvc.getDemo(manager, ids[0])).stale).toBe(true);
    expect(await failure(demosSvc.assertDemoShareable(ids[0], { documentId: propDocId, versionId: propVersionId, kind: "proposal" }))).toMatch(/out of date/);
    expect(await failure(demosSvc.assertDemoShareable(ids[0], { documentId: srsDocId, versionId: srsVersionId, kind: "spec" }))).toMatch(/another document/);
  }, 180_000);

  it("accepts any name (no word list) up to the one 40-character limit; demos take long names as they are", async () => {
    const p = await proposals.getProposal(manager, proposalId);
    if (!["draft", "in_review"].includes(p.status)) await proposals.reopenDraft(manager, proposalId);
    const tier = (await proposals.getProposal(manager, proposalId)).tiers[1];
    expect(await failure(proposals.updateTier(manager, tier.id, { ...tier, name: "Pro" }))).toBe("no error");
    expect(await failure(proposals.updateTier(manager, tier.id, { ...tier, name: "One two three four five" }))).toBe("no error");
    // 24 characters: over the switcher's 20-character display width, but no hidden limit refuses it (the switcher
    // shortens it for display, full name as tooltip). Over 40 is refused everywhere, in the version editor first.
    await proposals.updateTier(manager, tier.id, { ...tier, name: "Restaurant stock control" });
    expect(await failure(demosSvc.requestDemosForProposal(manager, { proposalId }))).not.toMatch(/characters/);
    expect(await failure(proposals.updateTier(manager, tier.id, { ...tier, name: "Restaurant stock control and purchasing desk" }))).toMatch(/40 characters/);
    expect(await failure(demosSvc.requestDemos(manager, { documentId: srsDocId, versionId: srsVersionId, tiers: [{ key: "basic", name: "Basic", moduleIds: [] }] }))).not.toMatch(/internal|size label|tier code/);
  });
});
