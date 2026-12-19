/**
 * EXPORTS integration tests on a throwaway Postgres database (port 5433), seeded through the
 * real module seeds (people, clients, the TableTop v2 spec with two baselines, brand kit v1+v2):
 *
 *  - brand kit: immutability once published, versioning, authorization
 *  - exports: authz per audience (PROP-06), kit pinning, DOC-06 re-serve, re-authorization
 *    in the worker, pricing canary on PDF text (Chrome, when installed) and DOCX XML
 *  - share links: hashed tokens, snapshot without internal blocks or pricing, generic
 *    unavailability for wrong/expired/revoked tokens, acknowledgement bound to the content
 *    hash, email codes with attempt limits, append-only evidence, canary on the share page
 *  - demos: generation through the engine port (fake provider) into a validated artifact
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The client IP the share endpoints see (null = unknown, as outside a request).
const requestIp = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("@/platform/http/request-meta", () => ({
  getRequestMeta: async () => ({ ipAddress: requestIp.value, userAgent: "vitest", requestId: null }),
}));
import { and, eq, isNull, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor } from "../helpers/fixtures";
import { expectNoPricingLeak, PRICE_CANARY_MINOR, PRICE_CANARY_TEXT } from "../helpers/pricing-canary";
import type { Actor } from "@/platform/authz/actor";
import type { SeedContext } from "@/platform/seed-types";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);

let t: TestDb;
let dbmod: typeof import("@/platform/db/client");
let exportsSvc: typeof import("@/modules/exports/service");
let render: typeof import("@/modules/exports/render");
let shareSvc: typeof import("@/modules/share/service");
let pub: typeof import("@/modules/share/public");
let kitSvc: typeof import("@/modules/brandkit/service");
let commercial: typeof import("@/modules/exports/commercial");
let exportSchema: typeof import("@/modules/exports/schema");
let shareSchema: typeof import("@/modules/share/schema");

let superAdmin: Actor;
let admin: Actor;
let manager: Actor;
let employee: Actor;
let docId: string;
let projectId: string;
let baselineId: string;
let olderBaselineId: string;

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
  await dbmod.db.insert(permissionOverrides).values({ employeeId, permission, effect: "grant", scope: "org", reason: "test" });
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.AI_PROVIDER = "fake";
  process.env.CHROME_PATH = CHROME;
  dbmod = await import("@/platform/db/client");
  const { seedBase } = await import("@/platform/seed/base");
  const { moduleSeeds } = await import("@/platform/seed-registry");
  const ctx: SeedContext = { db: dbmod.db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined };
  await seedBase(dbmod.db, ctx);
  for (const s of moduleSeeds) if (s && ["identity", "org", "settings", "ai", "clients", "specs", "brandkit"].includes(s.name)) await s.run(ctx);

  exportsSvc = await import("@/modules/exports/service");
  render = await import("@/modules/exports/render");
  shareSvc = await import("@/modules/share/service");
  pub = await import("@/modules/share/public");
  kitSvc = await import("@/modules/brandkit/service");
  commercial = await import("@/modules/exports/commercial");
  exportSchema = await import("@/modules/exports/schema");
  shareSchema = await import("@/modules/share/schema");

  superAdmin = await actorFor(ctx.employeeIdByCode.get("EMP-001")!);
  admin = await actorFor(ctx.employeeIdByCode.get("EMP-005")!); // Nora Castillo (admin)
  manager = await actorFor(ctx.employeeIdByCode.get("EMP-003")!);
  employee = await actorFor(ctx.employeeIdByCode.get("EMP-010")!); // Daniel Kim (employee, not on TABL)

  const { specDocuments } = await import("@/modules/specs/schema");
  const [doc] = await dbmod.db.select().from(specDocuments).where(eq(specDocuments.docCode, "TABL"));
  docId = doc.id;
  projectId = doc.projectId;
  const specs = await import("@/modules/specs/service");
  const versions = await specs.listVersions(manager, docId);
  baselineId = versions.find((v) => v.state === "baselined")!.id;
  olderBaselineId = versions.find((v) => v.state === "superseded")!.id;

  // Pricing store stand-in: sentinel amounts for this document (PROP-04 canary).
  commercial.setCommercialProviderForTests(async () => ({
    currency: "USD",
    options: [{ name: "Standard", recommended: true, lines: [{ label: `${PRICE_CANARY_TEXT} build`, amountMinor: PRICE_CANARY_MINOR }], totalMinor: PRICE_CANARY_MINOR }],
    milestones: [{ label: "Kickoff", trigger: "On signature", percent: 40 }],
    notes: [],
    validUntil: null,
  }));
}, 240_000);

afterAll(async () => {
  commercial?.setCommercialProviderForTests(null);
  if (render) await (await import("@/modules/render/service")).closeRenderer();
  await t?.drop();
});

describe("brand kit (DOC-01)", () => {
  it("is published v2 by the seed, and published versions are immutable in the database", async () => {
    const overview = await kitSvc.getKitOverview(admin);
    expect(overview.active?.version).toBe(2);
    expect(overview.history.map((k) => k.version)).toEqual([2, 1]);
    const { brandKits } = await import("@/modules/brandkit/schema");
    expect(await failure(dbmod.db.update(brandKits).set({ companyName: "Changed" }).where(eq(brandKits.version, 1)))).toMatch(/immutable/);
  });

  it("only kit managers can see or change it", async () => {
    expect(await failure(kitSvc.getKitOverview(employee))).toMatch(/FORBIDDEN/);
    expect(await failure(kitSvc.getKitOverview(manager))).toMatch(/FORBIDDEN/);
    expect(await failure(kitSvc.startDraft(employee))).toMatch(/FORBIDDEN/);
  });

  it("a new draft copies the active version and can be discarded", async () => {
    const d = await kitSvc.startDraft(admin);
    expect(d.version).toBe(3);
    expect((await kitSvc.startDraft(admin)).id).toBe(d.id);
    await kitSvc.updateDraftDetails(admin, { companyName: "Example Co", legalEntityName: "Example Co LLC", website: "", email: "", phone: "", location: "", signatoryName: "Morgan Hale", signatoryTitle: "Founder", footerNote: "", pageSize: "a4", timeZone: "America/New_York" });
    await kitSvc.discardDraft(admin);
    expect((await kitSvc.getKitOverview(admin)).draft).toBeNull();
  });
});

describe("exports (DOC-02/03/06, PROP-06)", () => {
  it("refuses people without exports.create and audiences above the actor's grants", async () => {
    expect(await failure(exportsSvc.requestExport(employee, { documentId: docId, versionRef: baselineId, format: "pdf", audience: "client" }))).toMatch(/FORBIDDEN/);
    expect(await failure(exportsSvc.requestExport(admin, { documentId: docId, versionRef: baselineId, format: "pdf", audience: "manager" }))).toMatch(/FORBIDDEN/);
    expect(await failure(exportsSvc.requestExport(manager, { documentId: docId, versionRef: baselineId, format: "pdf", audience: "client_priced" }))).toMatch(/FORBIDDEN/);
    expect(await failure(exportsSvc.requestExport(manager, { documentId: docId, versionRef: "draft", format: "pdf", audience: "client" }))).toMatch(/never the working draft/);
  });

  it("renders a client DOCX in the worker, pins the kit, and re-serves it (DOC-06)", async () => {
    const first = await exportsSvc.requestExport(manager, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client" });
    expect(first.reused).toBe(false);
    // Duplicate jobs (at-least-once delivery, concurrency 2) claim atomically: one render, one file.
    await Promise.all([render.renderArtifact(first.artifactId), render.renderArtifact(first.artifactId)]);
    const { files } = await import("@/platform/storage/schema");
    const stored = await dbmod.db.select({ id: files.id }).from(files).where(sql`${files.ownerKind} = 'exports.artifact' and ${files.ownerId} = ${first.artifactId}`);
    expect(stored).toHaveLength(1);
    await render.renderArtifact(first.artifactId); // finished: no-op
    const dto = await exportsSvc.getExport(manager, first.artifactId);
    expect(dto.status).toBe("ready");
    expect(dto.kitVersion).toBe(2);
    // the check never tells anyone how many priced values exist
    expect(dto.checks?.pricingCanary).toBe("passed");
    expect((await exportsSvc.getExport(admin, first.artifactId)).checks?.pricingCanary).toBe("passed");
    const again = await exportsSvc.requestExport(manager, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client" });
    expect(again).toMatchObject({ artifactId: first.artifactId, reused: true });
    // finished artifacts are immutable evidence
    expect(await failure(dbmod.db.update(exportSchema.exportArtifacts).set({ audience: "manager" }).where(eq(exportSchema.exportArtifacts.id, first.artifactId)))).toMatch(/immutable/);
    // the audit log records request + re-serve
    const { auditLog } = await import("@/platform/audit/schema");
    const rows = await dbmod.db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, first.artifactId));
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["export.request", "export.rendered", "export.reserve"]));
  });

  it("the stored client DOCX contains no pricing in any XML part (canary)", async () => {
    const [row] = await dbmod.db.select().from(exportSchema.exportArtifacts).where(eq(exportSchema.exportArtifacts.format, "docx"));
    const { storageDriver } = await import("@/platform/storage/drivers");
    const { files } = await import("@/platform/storage/schema");
    const [f] = await dbmod.db.select().from(files).where(eq(files.id, row.fileId!));
    const obj = await storageDriver().get(f.storageKey);
    const chunks: Buffer[] = [];
    for await (const c of obj.body) chunks.push(Buffer.from(c as Uint8Array));
    const { scanDocx } = await import("@/modules/exports/canary");
    const needles = [PRICE_CANARY_TEXT, "7,391.73", "7391.73", "Engagement price and payment milestones", "core-v2-standard"];
    expect(scanDocx(Buffer.concat(chunks), needles)).toEqual([]);
  });

  it("a manager copy includes the commercial section; it is hidden from non-pricing exporters", async () => {
    const r = await exportsSvc.requestExport(manager, { documentId: docId, versionRef: baselineId, format: "docx", audience: "manager" });
    await render.renderArtifact(r.artifactId);
    expect((await exportsSvc.getExport(manager, r.artifactId)).status).toBe("ready");
    expect(await failure(exportsSvc.getExport(admin, r.artifactId))).toMatch(/NOT_FOUND/);
    expect((await exportsSvc.listProjectExports(admin, projectId)).some((a) => a.audience === "manager")).toBe(false);
    expect(await exportsSvc.canReadArtifact(admin, r.artifactId, (await dbmod.db.select().from(exportSchema.exportArtifacts).where(eq(exportSchema.exportArtifacts.id, r.artifactId)))[0].fileId!)).toBe(false);
  });

  it("re-authorizes in the worker: a revoked grant fails the queued render", async () => {
    // a priced client copy needs pricing.view AND the grant-only pricing.share_external
    await grant(admin.employeeId, "pricing.view");
    await grant(admin.employeeId, "pricing.share_external");
    const priced = await actorFor(admin.employeeId);
    const r = await exportsSvc.requestExport(priced, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client_priced" });
    const { permissionOverrides } = await import("@/platform/authz/schema");
    await dbmod.db.update(permissionOverrides).set({ revokedAt: new Date() }).where(eq(permissionOverrides.employeeId, admin.employeeId));
    await render.renderArtifact(r.artifactId);
    const [row] = await dbmod.db.select().from(exportSchema.exportArtifacts).where(eq(exportSchema.exportArtifacts.id, r.artifactId));
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/share-pricing grant/);
  });

  it.runIf(hasChrome)("PDF: client copy text has no pricing; a priced copy does (positive control)", async () => {
    const r = await exportsSvc.requestExport(manager, { documentId: docId, versionRef: baselineId, format: "pdf", audience: "client" });
    await render.renderArtifact(r.artifactId);
    const dto = await exportsSvc.getExport(manager, r.artifactId);
    expect(dto.status).toBe("ready");
    expect(dto.checks?.unresolvedTocEntries).toBe(0);
    expect(dto.checks?.blankPages).toEqual([]);
    expect(Number(dto.checks?.pages)).toBeGreaterThan(5);

    // Render directly to inspect the laid-out text of both audiences.
    const { loadExportSource } = await import("@/modules/exports/source");
    const kit = await kitSvc.kitSnapshot((await kitSvc.activeKitRow())!.id);
    const section = await commercial.loadCommercialSection(manager, { documentId: docId, versionId: baselineId });
    const needles = commercial.commercialNeedles(section!);
    const client = await loadExportSource(manager, docId, baselineId, "client");
    await expect(render.renderExport({ row: { format: "pdf", audience: "client", documentId: docId, versionId: baselineId }, meta: client.meta, view: client.view, kit, commercial: section, generatedAt: new Date(), generatedBy: "t", needles })).resolves.toBeTruthy();
    const mgr = await loadExportSource(manager, docId, baselineId, "manager");
    const out = await render.renderExport({ row: { format: "pdf", audience: "manager", documentId: docId, versionId: baselineId }, meta: mgr.meta, view: mgr.view, kit, commercial: section, generatedAt: new Date(), generatedBy: "t", needles: [] });
    expect(out.checks.pricingCanary).toMatch(/not applicable/);

    // PDF TEXT canary on the actual bytes (fonts decoded through their ToUnicode maps).
    const { extractRenderedPdfText } = await import("@/modules/exports/pdf-text");
    const { findNeedles } = await import("@/modules/exports/canary");
    const priced = extractRenderedPdfText(out.bytes);
    expect(priced).toContain("Executive summary");
    expect(findNeedles(priced, needles).length).toBeGreaterThan(0); // positive control
    const [stored] = await dbmod.db.select().from(exportSchema.exportArtifacts).where(eq(exportSchema.exportArtifacts.id, r.artifactId));
    const { storageDriver } = await import("@/platform/storage/drivers");
    const { files } = await import("@/platform/storage/schema");
    const [f] = await dbmod.db.select().from(files).where(eq(files.id, stored.fileId!));
    const chunks: Buffer[] = [];
    for await (const ch of (await storageDriver().get(f.storageKey)).body) chunks.push(Buffer.from(ch as Uint8Array));
    const clientText = extractRenderedPdfText(Buffer.concat(chunks));
    expect(clientText).toContain("Sign-off and acknowledgement");
    expect(findNeedles(clientText, [...needles, PRICE_CANARY_TEXT, "Engagement price and payment milestones"])).toEqual([]);
  }, 120_000);
});

describe("share links (DOC-04/05, PROP-06)", () => {
  let token: string;
  let linkId: string;

  it("only share managers create links; client_priced needs the grant; drafts are refused", async () => {
    expect(await failure(shareSvc.createShareLink(employee, { documentId: docId, versionId: baselineId, audience: "client", expiresInDays: 7 }))).toMatch(/FORBIDDEN/);
    expect(await failure(shareSvc.createShareLink(manager, { documentId: docId, versionId: baselineId, audience: "client_priced", expiresInDays: 7 }))).toMatch(/FORBIDDEN/);
  });

  it("warns about prices typed into prose before sharing", async () => {
    const msg = await failure(shareSvc.createShareLink(manager, { documentId: docId, versionId: baselineId, audience: "client", expiresInDays: 7 }));
    expect(msg).toMatch(/look like prices/);
  });

  it("creates a hashed, version-pinned link whose snapshot is the client view", async () => {
    const r = await shareSvc.createShareLink(manager, { documentId: docId, versionId: baselineId, audience: "client", expiresInDays: 7, recipientEmail: "owner@saffronhouse.example", requireEmailCode: true, acknowledgePriceWarnings: true });
    token = r.token;
    linkId = r.id;
    const [row] = await dbmod.db.select().from(shareSchema.shareLinks).where(eq(shareSchema.shareLinks.id, linkId));
    expect(row.tokenHash).not.toContain(token);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.snapshot.blocks.some((b) => b.type === "pricing_ref" || b.visibility === "internal")).toBe(false);
    expectNoPricingLeak(row.snapshot, "share snapshot");
    expect(JSON.stringify(row.snapshot)).not.toContain("Engagement price and payment milestones");
    // pins are immutable; links are never deleted
    expect(await failure(dbmod.db.update(shareSchema.shareLinks).set({ versionId: olderBaselineId }).where(eq(shareSchema.shareLinks.id, linkId)))).toMatch(/immutable/);
    expect(await failure(dbmod.db.delete(shareSchema.shareLinks).where(eq(shareSchema.shareLinks.id, linkId)))).toMatch(/delete blocked/);
  });

  it("the public page data carries no pricing and flags no newer version", async () => {
    const res = await pub.openShareLink(token);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const view = await pub.publicShareView(res.link, null);
    expectNoPricingLeak(view, "public share view");
    expect(view.newerVersionExists).toBe(false);
    expect(view.requireEmailCode).toBe(true);
  });

  it("answers wrong tokens with the same generic unavailability", async () => {
    expect(await pub.openShareLink("x".repeat(43))).toEqual({ ok: false, reason: "unavailable" });
    expect(await pub.openShareLink("not-a-token")).toEqual({ ok: false, reason: "unavailable" });
  });

  it("acknowledgement needs the email code; wrong codes count attempts; the record binds the content hash", async () => {
    const { resetRateLimits } = await import("@/modules/share/rate-limit");
    resetRateLimits();
    expect((await pub.requestAcknowledgementCode({ token, name: "Imran Qureshi", email: "someone@else.com" })).ok).toBe(false);
    const sent = await pub.requestAcknowledgementCode({ token, name: "Imran Qureshi", email: "owner@saffronhouse.example" });
    expect(sent.ok).toBe(true);
    const bad = await pub.acknowledgeShare({ token, name: "Imran Qureshi", title: "Owner", email: "owner@saffronhouse.example", code: "000000", confirm: true });
    expect(bad.ok).toBe(false);
    // Swap in a known code (the real one only went to the inbox).
    const { hashEmailCode } = await import("@/modules/share/token");
    await dbmod.db.update(shareSchema.shareEmailCodes).set({ codeHash: hashEmailCode(linkId, "owner@saffronhouse.example", "123456") }).where(eq(shareSchema.shareEmailCodes.linkId, linkId));
    const ok = await pub.acknowledgeShare({ token, name: "Imran Qureshi", title: "Owner", email: "owner@saffronhouse.example", code: "123456", confirm: true });
    expect(ok.ok).toBe(true);
    const [ack] = await dbmod.db.select().from(shareSchema.shareAcknowledgements).where(eq(shareSchema.shareAcknowledgements.linkId, linkId));
    const [link] = await dbmod.db.select().from(shareSchema.shareLinks).where(eq(shareSchema.shareLinks.id, linkId));
    expect(ack.contentHash).toBe(link.contentHash);
    expect(ack.emailVerified).toBe(true);
    expect(ack.statement).toContain(link.contentHash);
    // the code is single-use
    expect((await pub.acknowledgeShare({ token, name: "Imran Qureshi", title: "", email: "owner@saffronhouse.example", code: "123456", confirm: true })).ok).toBe(false);
    // evidence is append-only
    expect(await failure(dbmod.db.delete(shareSchema.shareAcknowledgements))).toMatch(/append-only/);
  });

  it("email codes stay capped per link and recipient when the caller rotates IP addresses", async () => {
    const { resetRateLimits, LIMITS } = await import("@/modules/share/rate-limit");
    resetRateLimits();
    const ask = (i: number) => {
      requestIp.value = `198.51.100.${i}`;
      return pub.requestAcknowledgementCode({ token, name: "Imran Qureshi", email: "owner@saffronhouse.example" });
    };
    try {
      for (let i = 0; i < LIMITS.codeRecipient.max; i++) expect((await ask(i)).ok).toBe(true);
      const blocked = await ask(99);
      expect(blocked.ok).toBe(false);
      expect(blocked.ok ? "" : blocked.message).toMatch(/Too many codes/);
    } finally {
      requestIp.value = null;
      resetRateLimits();
    }
  });

  it("revocation is immediate and permanent; the manager list shows the acknowledgement", async () => {
    await shareSvc.revokeShareLink(manager, linkId, "Test");
    expect(await pub.openShareLink(token)).toEqual({ ok: false, reason: "unavailable" });
    expect(await failure(dbmod.db.update(shareSchema.shareLinks).set({ revokedAt: null }).where(eq(shareSchema.shareLinks.id, linkId)))).toMatch(/cannot be restored/);
    const list = await shareSvc.listShareLinks(manager, projectId);
    const l = list.find((x) => x.id === linkId)!;
    expect(l.status).toBe("revoked");
    expect(l.acknowledgements).toHaveLength(1);
    expect(await failure(shareSvc.listShareLinks(employee, projectId))).toMatch(/FORBIDDEN/);
  });

  it("expired links stop working", async () => {
    const r = await shareSvc.createShareLink(manager, { documentId: docId, versionId: olderBaselineId, audience: "client", expiresInDays: 1, acknowledgePriceWarnings: true });
    await dbmod.db.execute(sql`alter table share_links disable trigger kw_share_link_guard`);
    await dbmod.db.update(shareSchema.shareLinks).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(shareSchema.shareLinks.id, r.id));
    await dbmod.db.execute(sql`alter table share_links enable trigger kw_share_link_guard`);
    expect(await pub.openShareLink(r.token)).toEqual({ ok: false, reason: "unavailable" });
    const res = await pub.openShareLink((await shareSvc.createShareLink(manager, { documentId: docId, versionId: olderBaselineId, audience: "client", expiresInDays: 1, acknowledgePriceWarnings: true })).token);
    expect(res.ok && (await pub.publicShareView(res.link, null)).newerVersionExists).toBe(true);
  });

  it("a priced link needs pricing.share_external and is audited", async () => {
    await grant(superAdmin.employeeId, "pricing.share_external");
    const sa = await actorFor(superAdmin.employeeId);
    const r = await shareSvc.createShareLink(sa, { documentId: docId, versionId: baselineId, audience: "client_priced", expiresInDays: 3, acknowledgePriceWarnings: true });
    const [row] = await dbmod.db.select().from(shareSchema.shareLinks).where(eq(shareSchema.shareLinks.id, r.id));
    expect(JSON.stringify(row.snapshot.commercial)).toContain(PRICE_CANARY_TEXT);
    const { auditLog } = await import("@/platform/audit/schema");
    const actions = (await dbmod.db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, r.id))).map((a) => a.action);
    expect(actions).toContain("share.pricing_included");
    // the manager without the grant does not even see priced links
    expect((await shareSvc.listShareLinks(admin, projectId)).some((l) => l.audience === "client_priced")).toBe(false);
  });
});

describe.runIf(hasChrome)("demos (DEMO-01..03)", () => {
  it("generates a validated, offline demo per tier through the engine port", async () => {
    const demosSvc = await import("@/modules/demos/service");
    const { generateDemo } = await import("@/modules/demos/generate");
    const plans = await demosSvc.demoPlan(manager, projectId);
    const plan = plans.find((p) => p.documentId === docId)!;
    expect(plan.suggestedTiers.length).toBeGreaterThan(1);
    expect(await failure(demosSvc.requestDemos(employee, { documentId: docId, versionId: plan.versionId, tiers: plan.suggestedTiers }))).toMatch(/FORBIDDEN/);
    const { ids } = await demosSvc.requestDemos(manager, { documentId: docId, versionId: plan.versionId, tiers: plan.suggestedTiers, generate: [plan.suggestedTiers[0].key] });
    expect(ids).toHaveLength(1);
    await generateDemo(ids[0]);
    const demo = await demosSvc.getDemo(manager, ids[0]);
    expect(demo.status).toBe("ready");
    expect(demo.validation?.network).toEqual([]);
    expect(demo.validation?.console).toEqual([]);
    expect(demo.stale).toBe(false);
    const { html } = await demosSvc.demoDownload(manager, ids[0]);
    expectNoPricingLeak(html, "demo html");
    expect(html).toContain("Content-Security-Policy");
    const { demos } = await import("@/modules/demos/schema");
    expect(await failure(dbmod.db.update(demos).set({ tierName: "x" }).where(eq(demos.id, ids[0])))).toMatch(/immutable/);
    // a share link can embed it
    const link = await shareSvc.createShareLink(manager, { documentId: docId, versionId: plan.versionId, audience: "client", expiresInDays: 3, demoId: ids[0], acknowledgePriceWarnings: true });
    const res = await pub.openShareLink(link.token);
    expect(res.ok && (await pub.publicShareView(res.link, null)).demo?.id).toBe(ids[0]);
    // the embedded frame lives only as long as the link (a link-bound frame token is refused after revocation)
    expect(await pub.shareLinkEmbedsDemo(link.id, ids[0])).toBe(true);
    expect(await pub.shareLinkEmbedsDemo(link.id, "00000000-0000-7000-8000-000000000000")).toBe(false);
    await shareSvc.revokeShareLink(manager, link.id, "Test");
    expect(await pub.shareLinkEmbedsDemo(link.id, ids[0])).toBe(false);
  }, 180_000);
});

describe("pricing-canary answers reveal nothing to people without pricing.view (PROP-04)", () => {
  let probeId: string;
  const blocked = async (actor: Actor) => {
    const r = await exportsSvc.requestExport(actor, { documentId: probeId, versionRef: "draft", format: "docx", audience: "internal" });
    await render.renderArtifact(r.artifactId);
    return exportsSvc.getExport(actor, r.artifactId);
  };

  beforeAll(async () => {
    const specs = await import("@/modules/specs/service");
    ({ id: probeId } = await specs.createDocument(manager, { projectId, projectName: "TableTop v2 Restaurant System", title: "Probe", kind: "srs", docCode: "PROBE", template: "blank" }));
    const loaded = await specs.loadSpec(admin, probeId);
    // an Admin (no pricing.view) types a candidate amount that IS a stored price
    await specs.saveDraft(admin, probeId, {
      rev: loaded.draft.rev,
      blocks: [...loaded.blocks, { id: "probe-guess-1", parentId: null, visibility: "all", type: "paragraph", content: [{ text: "Reference figure 7,391.73" }] }],
    });
  });

  it("an Admin's blocked copy fails with a generic message; pricing.view holders are notified", async () => {
    const { GENERIC_BLOCKED_MESSAGE } = await import("@/modules/exports/canary-guard");
    const dto = await blocked(admin);
    expect(dto.status).toBe("failed");
    expect(dto.error).toBe(GENERIC_BLOCKED_MESSAGE);
    expect(dto.error).not.toMatch(/pric/i);
    expect(JSON.stringify(dto)).not.toMatch(/values checked|7,391\.73/);
    const { auditLog } = await import("@/platform/audit/schema");
    const rows = await dbmod.db.select().from(auditLog).where(eq(auditLog.action, "export.canary_blocked"));
    expect(rows.some((r) => r.actorEmployeeId === admin.employeeId && r.meta.documentId === probeId && r.sensitivity === "sensitive")).toBe(true);
    const { notifications } = await import("@/platform/notifications/schema");
    const sent = await dbmod.db.select().from(notifications).where(eq(notifications.type, "exports.canary_review"));
    expect(sent.some((n) => n.recipientId === manager.employeeId)).toBe(true);
    expect(sent.some((n) => n.recipientId === admin.employeeId)).toBe(false);
    expect(JSON.stringify(sent)).not.toContain("7,391.73");
    // the requester's own failure notification says nothing about pricing either
    const own = await dbmod.db.select().from(notifications).where(and(eq(notifications.type, "exports.failed"), eq(notifications.recipientId, admin.employeeId), eq(notifications.entityId, dto.id)));
    expect(own.length).toBeGreaterThan(0);
    expect(JSON.stringify(own)).not.toMatch(/pric/i);
  });

  it("repeated blocks pause further copies of that document for the Admin, not for pricing.view holders", async () => {
    const { CANARY_BLOCK_LIMIT, CANARY_PAUSED_MESSAGE, PRICING_BLOCKED_MESSAGE } = await import("@/modules/exports/canary-guard");
    for (let i = 1; i < CANARY_BLOCK_LIMIT; i++) expect((await blocked(admin)).status).toBe("failed");
    expect(await failure(exportsSvc.requestExport(admin, { documentId: probeId, versionRef: "draft", format: "docx", audience: "internal" }))).toContain(CANARY_PAUSED_MESSAGE);
    // other documents are unaffected
    expect((await exportsSvc.requestExport(admin, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client" })).artifactId).toBeTruthy();
    // a pricing.view holder sees prices anyway: the specific reason, and no pause
    const m = await blocked(manager);
    expect(m.status).toBe("failed");
    expect(m.error).toBe(PRICING_BLOCKED_MESSAGE);
    // but an Admin looking at the manager's artifact still gets the generic text
    const { GENERIC_BLOCKED_MESSAGE } = await import("@/modules/exports/canary-guard");
    expect((await exportsSvc.getExport(admin, m.id)).error).toBe(GENERIC_BLOCKED_MESSAGE);
  });
});

describe("signed copies (DOC-STYLE D10)", () => {
  const docxXml = async (artifactId: string) => {
    const [row] = await dbmod.db.select().from(exportSchema.exportArtifacts).where(eq(exportSchema.exportArtifacts.id, artifactId));
    const { storageDriver } = await import("@/platform/storage/drivers");
    const { files } = await import("@/platform/storage/schema");
    const [f] = await dbmod.db.select().from(files).where(eq(files.id, row.fileId!));
    const chunks: Buffer[] = [];
    for await (const c of (await storageDriver().get(f.storageKey)).body) chunks.push(Buffer.from(c as Uint8Array));
    const { zipText } = await import("@/modules/exports/docx/zip-read");
    return { row, xml: zipText(Buffer.concat(chunks)).get("word/document.xml")! };
  };

  it("a manager's baselined client copy carries no signature or seal; the Owner's does; neither is re-served to the other", async () => {
    const m = await exportsSvc.requestExport(manager, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client" });
    await render.renderArtifact(m.artifactId);
    const mgr = await docxXml(m.artifactId);
    expect(mgr.row.signed).toBe(false);
    expect(mgr.row.checks?.signature).toMatch(/^not embedded \(the requester is not a signed-copy issuer/);
    expect(mgr.xml).not.toContain("Authorised signature");
    expect(mgr.xml).not.toContain("Company seal\"");

    const owner = await actorFor(superAdmin.employeeId);
    const o = await exportsSvc.requestExport(owner, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client" });
    expect(o.artifactId).not.toBe(m.artifactId);
    await render.renderArtifact(o.artifactId);
    const own = await docxXml(o.artifactId);
    expect(own.row.signed).toBe(true);
    expect(own.row.checks?.signature).toBe("embedded (signed-copy issuer)");
    expect(own.xml).toContain("Authorised signature");
    // each is re-served only to requests with the same signing outcome
    expect((await exportsSvc.requestExport(manager, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client" })).artifactId).toBe(m.artifactId);
    expect((await exportsSvc.requestExport(owner, { documentId: docId, versionRef: baselineId, format: "docx", audience: "client" })).artifactId).toBe(o.artifactId);
    // an internal copy is never signed, even for the Owner
    const i = await exportsSvc.requestExport(owner, { documentId: docId, versionRef: baselineId, format: "docx", audience: "internal" });
    const [irow] = await dbmod.db.select().from(exportSchema.exportArtifacts).where(eq(exportSchema.exportArtifacts.id, i.artifactId));
    expect(irow.signed).toBe(false);
  });

  it("only the Owner changes who may issue signed copies", async () => {
    await kitSvc.startDraft(admin);
    expect(await failure(kitSvc.updateDraftSignedCopyIssuers(admin, { employeeIds: [admin.employeeId] }))).toMatch(/FORBIDDEN/);
    const owner = await actorFor(superAdmin.employeeId);
    await kitSvc.updateDraftSignedCopyIssuers(owner, { employeeIds: [owner.employeeId, manager.employeeId] });
    const draft = (await kitSvc.getKitOverview(owner)).draft!;
    expect(draft.signedCopyIssuersDefault).toBe(false);
    expect(draft.signedCopyIssuers.map((x) => x.id).sort()).toEqual([owner.employeeId, manager.employeeId].sort());
    expect(await kitSvc.mayIssueSignedCopies({ signedCopyIssuerIds: [manager.employeeId] }, manager.employeeId)).toBe(true);
    expect(await kitSvc.mayIssueSignedCopies({ signedCopyIssuerIds: [] }, manager.employeeId)).toBe(false);
    expect(await kitSvc.mayIssueSignedCopies({ signedCopyIssuerIds: [] }, owner.employeeId)).toBe(true);
    // only people who can export may be listed
    expect(await failure(kitSvc.updateDraftSignedCopyIssuers(owner, { employeeIds: [employee.employeeId] }))).toMatch(/can export documents/);
    await kitSvc.discardDraft(admin);
  });
});

describe("share page side effects", () => {
  it("queues at most one diagram job per link per interval, however many views arrive", async () => {
    const { randomUUID } = await import("node:crypto");
    const linkKey = randomUUID();
    expect(await pub.requestShareDiagrams(linkKey)).toBe(true);
    expect(await pub.requestShareDiagrams(linkKey)).toBe(false);
    expect(await pub.requestShareDiagrams(linkKey)).toBe(false);
    const { outbox } = await import("@/platform/outbox/schema");
    const rows = await dbmod.db.select().from(outbox).where(eq(outbox.singletonKey, `share-diagrams:${linkKey}`));
    expect(rows).toHaveLength(1);
  });

  it("email codes: parallel guesses never pass the attempt limit, and one code acknowledges once", async () => {
    const { resetRateLimits } = await import("@/modules/share/rate-limit");
    const { hashEmailCode } = await import("@/modules/share/token");
    const email = "parallel@saffronhouse.example";
    const link = await shareSvc.createShareLink(manager, { documentId: docId, versionId: baselineId, audience: "client", expiresInDays: 3, recipientEmail: email, requireEmailCode: true, acknowledgePriceWarnings: true });
    resetRateLimits();
    expect((await pub.requestAcknowledgementCode({ token: link.token, name: "Imran Qureshi", email })).ok).toBe(true);
    await dbmod.db.update(shareSchema.shareEmailCodes).set({ codeHash: hashEmailCode(link.id, email, "424242") }).where(eq(shareSchema.shareEmailCodes.linkId, link.id));
    resetRateLimits();
    await Promise.all(Array.from({ length: 9 }, (_, i) => pub.acknowledgeShare({ token: link.token, name: "Imran Qureshi", title: "", email, code: String(100000 + i), confirm: true })));
    const [code] = await dbmod.db.select().from(shareSchema.shareEmailCodes).where(eq(shareSchema.shareEmailCodes.linkId, link.id));
    expect(code.attempts).toBeLessThanOrEqual(pub.MAX_CODE_ATTEMPTS);
    // exhausted: even the right code is refused now
    resetRateLimits();
    expect((await pub.acknowledgeShare({ token: link.token, name: "Imran Qureshi", title: "", email, code: "424242", confirm: true })).ok).toBe(false);

    // a fresh code sent in parallel with the right digits records ONE acknowledgement
    resetRateLimits();
    expect((await pub.requestAcknowledgementCode({ token: link.token, name: "Imran Qureshi", email })).ok).toBe(true);
    await dbmod.db.update(shareSchema.shareEmailCodes).set({ codeHash: hashEmailCode(link.id, email, "515151") }).where(and(eq(shareSchema.shareEmailCodes.linkId, link.id), isNull(shareSchema.shareEmailCodes.consumedAt)));
    resetRateLimits();
    const results = await Promise.all(Array.from({ length: 4 }, () => pub.acknowledgeShare({ token: link.token, name: "Imran Qureshi", title: "", email, code: "515151", confirm: true })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const acks = await dbmod.db.select().from(shareSchema.shareAcknowledgements).where(eq(shareSchema.shareAcknowledgements.linkId, link.id));
    expect(acks).toHaveLength(1);
    expect(acks[0].statementVersion).toBe(3);
  });
});
