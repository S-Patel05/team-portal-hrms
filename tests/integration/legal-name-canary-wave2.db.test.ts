/**
 * Legal-name canary, wave-2 egress paths (BUILD-CONTRACT §9). Continues
 * `legal-name-canary.db.test.ts`: the canary person ("Casey W", legal name
 * "Qyzandra Vellacourt-Oxby") is the spec author, reviewer and baseliner, exports and
 * shares the document, builds a demo, creates and drafts a proposal, publishes a brand-kit
 * version and answers an elicitation question. Every client-facing or AI-bound output must
 * carry the work name only:
 *
 *  - client PDF (text decoded from the stored bytes) and client DOCX (every XML part)
 *  - share snapshot (stored) and the public share view
 *  - demo HTML and the demo prompts
 *  - proposal events / reviewer copy and the proposal drafting prompts
 *  - brand kit overview
 *  - generation prompts (elicitation, Build Blueprint)
 *
 * Positive controls prove the canary person is actually in those outputs (by work name).
 * The same needles come from `legalNameNeedles()`, which render-time canaries use.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor } from "../helpers/fixtures";
import { LEGAL_NAME_CANARY, LEGAL_NAME_CANARY_FULL, expectNoLegalNameLeak, makeCanaryEmployee } from "../helpers/legal-name-canary";
import type { Actor } from "@/platform/authz/actor";
import type { SeedContext } from "@/platform/seed-types";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);
const WORK = LEGAL_NAME_CANARY.workName;

let t: TestDb;
let dbmod: typeof import("@/platform/db/client");
let canary: Actor;
let tobias: Actor;
let ali: Actor;
let projectId: string;
let docId: string;
let baselineVersionId: string;
let needles: string[];
const prompts: string[] = [];

async function drain(max = 400) {
  const { outbox } = await import("@/platform/outbox/schema");
  const { advanceRun, runStep } = await import("@/modules/engine/runner");
  for (let i = 0; i < max; i++) {
    const [row] = await dbmod.db.select().from(outbox).where(and(isNull(outbox.dispatchedAt), eq(outbox.kind, "job"))).orderBy(asc(outbox.createdAt)).limit(1);
    if (!row) return;
    await dbmod.db.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id));
    const p = row.payload as Record<string, string>;
    if (row.name === "engine.advance-run") await advanceRun(p.runId);
    else if (row.name === "engine.run-step") await runStep(p.runId, p.stepKey).catch(() => undefined);
  }
  throw new Error("outbox did not drain");
}

async function storedBytes(fileId: string): Promise<Buffer> {
  const { storageDriver } = await import("@/platform/storage/drivers");
  const { files } = await import("@/platform/storage/schema");
  const [f] = await dbmod.db.select().from(files).where(eq(files.id, fileId));
  const chunks: Buffer[] = [];
  for await (const ch of (await storageDriver().get(f.storageKey)).body) chunks.push(Buffer.from(ch as Uint8Array));
  return Buffer.concat(chunks);
}

/** Both detectors: the sentinel patterns and the production needle matcher. */
async function expectWorkNameOnly(output: unknown, where: string) {
  const text = typeof output === "string" ? output : JSON.stringify(output);
  expectNoLegalNameLeak(text, where);
  const { findLegalNames } = await import("@/modules/org/legal-name");
  expect(findLegalNames(text, needles), where).toEqual([]);
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker";
  process.env.CHROME_PATH = CHROME;
  await import("@/modules/engine/jobs");
  await import("@/modules/generation/jobs");
  await import("@/modules/proposals/jobs");
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  const { FakeProvider } = await import("@/modules/ai/providers/fake");
  const fake = new FakeProvider({ chunkDelayMs: 0 });
  setFakeProviderForTests({
    id: "fake",
    async generate(req) {
      prompts.push([...req.system.map((s) => s.text), ...req.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))].join("\n"));
      return fake.generate(req);
    },
  });
  dbmod = await import("@/platform/db/client");
  const { seedBase } = await import("@/platform/seed/base");
  const { moduleSeeds } = await import("@/platform/seed-registry");
  const ctx: SeedContext = { db: dbmod.db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined };
  await seedBase(dbmod.db, ctx);
  for (const s of moduleSeeds) if (s && ["identity", "org", "settings", "ai", "brandkit"].includes(s.name)) await s.run(ctx);

  const row = await makeCanaryEmployee({ role: "manager", workEmail: "casey@example.com" });
  const { permissionOverrides } = await import("@/platform/authz/schema");
  await dbmod.db.insert(permissionOverrides).values({ employeeId: row.id, permission: "brandkit.manage", effect: "grant", scope: "org", reason: "canary" });
  canary = await actorFor(row.id);
  tobias = await actorFor(ctx.employeeIdByCode.get("EMP-003")!);
  ali = await actorFor(ctx.employeeIdByCode.get("EMP-010")!);

  const { legalNameNeedles } = await import("@/modules/org/legal-name");
  needles = await legalNameNeedles();
  expect(needles).toContain(LEGAL_NAME_CANARY_FULL);
  expect(needles).toContain("Rohan Mehta"); // seeded EMP-002 works as "Ravi M"

  const clients = await import("@/modules/clients/service");
  const c = await clients.createClient(canary, { name: "Saffron House Restaurants", industry: "Restaurants", contact: { name: "Imran Qureshi", email: "owner@saffronhouse.example" } });
  projectId = (await clients.createProject(canary, { clientId: c.id, name: "TableTop v2 Restaurant System", type: "new_build", ownerId: canary.employeeId, memberIds: [tobias.employeeId, ali.employeeId] })).id;
}, 240_000);

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  const { closeRenderer } = await import("@/modules/render/service");
  await closeRenderer().catch(() => undefined);
  delete process.env.KW_PROCESS;
  await t?.drop();
});

describe("wave-2 legal-name canary (§9)", () => {
  it("spec authored, reviewed and baselined by the canary", async () => {
    const specs = await import("@/modules/specs/service");
    const workflow = await import("@/modules/specs/server/workflow");
    const content = await import("@/modules/specs/seed-content");
    const { specDrafts } = await import("@/modules/specs/schema");
    docId = (await specs.createDocument(canary, { projectId, projectName: "TableTop v2 Restaurant System", title: "TableTop v2 SRS", kind: "srs", docCode: "TABL", template: "blank" })).id;
    const [d] = await dbmod.db.select().from(specDrafts).where(eq(specDrafts.documentId, docId));
    await specs.saveDraft(canary, docId, { rev: d.rev, blocks: content.restaurantSpecV1().blocks.filter((b) => b.type !== "pricing_ref") });
    for (const b of (await specs.loadSpec(canary, docId)).blocks) {
      if (b.type === "open_question" && b.blocking && b.status === "open") await specs.updateOpenQuestion(canary, docId, b.id, { status: "answered", answer: "Agreed with the client." });
      if (b.type === "assumption" && !b.acknowledged) await specs.setAssumptionAcknowledged(canary, docId, b.id, true);
    }
    const saved = await specs.saveVersion(canary, docId, { note: "for review" });
    await workflow.assignReview(tobias, docId, { ref: saved.id, reviewerIds: [canary.employeeId], dueAt: new Date(Date.now() + 2 * 86_400_000) });
    const [assignment] = await workflow.listDocumentReviews(canary, docId);
    const review = await workflow.getReview(canary, assignment.id);
    for (const sec of review.sections) await workflow.saveReviewMark(canary, assignment.id, { sectionBlockId: sec.id, status: "ok" });
    await workflow.submitReview(canary, assignment.id, { verdict: "approved", summary: "Reads well." });
    await specs.baselineDocument(canary, docId, { ref: saved.id });
    baselineVersionId = (await specs.listVersions(canary, docId)).find((v) => v.state === "baselined")!.id;
    const loaded = await specs.loadSpec(canary, docId);
    await expectWorkNameOnly(loaded, "spec reader");
    expect(JSON.stringify(await workflow.listDocumentReviews(canary, docId))).toContain(WORK);
  });

  it("client DOCX: every XML part names the canary by work name only", async () => {
    const exportsSvc = await import("@/modules/exports/service");
    const render = await import("@/modules/exports/render");
    const { exportArtifacts } = await import("@/modules/exports/schema");
    const r = await exportsSvc.requestExport(canary, { documentId: docId, versionRef: baselineVersionId, format: "docx", audience: "client" });
    await render.renderArtifact(r.artifactId);
    const [row] = await dbmod.db.select().from(exportArtifacts).where(eq(exportArtifacts.id, r.artifactId));
    expect(row.status).toBe("ready");
    const { docxTextParts, scanDocx } = await import("@/modules/exports/canary");
    const bytes = await storedBytes(row.fileId!);
    expect(scanDocx(bytes, needles)).toEqual([]);
    const text = docxTextParts(bytes).map((p) => p.text).join("\n");
    await expectWorkNameOnly(text, "client DOCX");
    expect(text).toContain(WORK); // prepared by / approved by / reviewer
  }, 120_000);

  it.runIf(hasChrome)("client PDF: text decoded from the stored bytes names the canary by work name only", async () => {
    const exportsSvc = await import("@/modules/exports/service");
    const render = await import("@/modules/exports/render");
    const { exportArtifacts } = await import("@/modules/exports/schema");
    const r = await exportsSvc.requestExport(canary, { documentId: docId, versionRef: baselineVersionId, format: "pdf", audience: "client" });
    await render.renderArtifact(r.artifactId);
    const [row] = await dbmod.db.select().from(exportArtifacts).where(eq(exportArtifacts.id, r.artifactId));
    expect(row.status).toBe("ready");
    const { extractRenderedPdfText } = await import("@/modules/exports/pdf-text");
    const text = extractRenderedPdfText(await storedBytes(row.fileId!));
    await expectWorkNameOnly(text, "client PDF text");
    expect(text.replace(/\s+/g, " ")).toContain(WORK);
  }, 180_000);

  it("share link: stored snapshot and public view", async () => {
    const shareSvc = await import("@/modules/share/service");
    const pub = await import("@/modules/share/public");
    const { shareLinks } = await import("@/modules/share/schema");
    const link = await shareSvc.createShareLink(canary, { documentId: docId, versionId: baselineVersionId, audience: "client", expiresInDays: 7, acknowledgePriceWarnings: true });
    const [row] = await dbmod.db.select().from(shareLinks).where(eq(shareLinks.id, link.id));
    await expectWorkNameOnly(row, "share link row (snapshot)");
    const res = await pub.openShareLink(link.token);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const view = await pub.publicShareView(res.link, null);
    await expectWorkNameOnly(view, "public share view");
    await expectWorkNameOnly(await shareSvc.listShareLinks(canary, projectId), "share link list");
  });

  it.runIf(hasChrome)("demo HTML and the demo prompts", async () => {
    const demosSvc = await import("@/modules/demos/service");
    const { generateDemo } = await import("@/modules/demos/generate");
    const before = prompts.length;
    const plan = (await demosSvc.demoPlan(canary, projectId)).find((p) => p.documentId === docId)!;
    const { ids } = await demosSvc.requestDemos(canary, { documentId: docId, versionId: plan.versionId, tiers: plan.suggestedTiers, generate: [plan.suggestedTiers[0].key] });
    await generateDemo(ids[0]);
    const { html } = await demosSvc.demoDownload(canary, ids[0]);
    await expectWorkNameOnly(html, "demo HTML");
    await expectWorkNameOnly(prompts.slice(before), "demo prompts");
    await expectWorkNameOnly(await demosSvc.listDemos(canary, projectId), "demo list");
  }, 180_000);

  it("proposal: events, reviewer copy and drafting prompts", async () => {
    const proposals = await import("@/modules/proposals/service");
    const before = prompts.length;
    const { id } = await proposals.createProposal(canary, { projectId, specDocumentId: docId, tierCount: 3 });
    await proposals.requestDraft(canary, id);
    await drain();
    await proposals.assignReviewers(canary, id, { reviewerIds: [ali.employeeId], dueAt: new Date(Date.now() + 86_400_000) });
    const p = await proposals.getProposal(canary, id);
    await expectWorkNameOnly(p, "proposal (manager view, events)");
    expect(JSON.stringify(p)).toContain(WORK);
    await expectWorkNameOnly(await proposals.getReviewerCopy(ali, id), "proposal reviewer copy");
    const drafting = prompts.slice(before);
    expect(drafting.length).toBeGreaterThan(0);
    await expectWorkNameOnly(drafting, "proposal drafting prompts");
  }, 120_000);

  it("brand kit overview names its publisher by work name", async () => {
    const kit = await import("@/modules/brandkit/service");
    await kit.startDraft(canary);
    await kit.publishDraft(canary, { changeNote: "Canary version." });
    const overview = await kit.getKitOverview(canary);
    expect(overview.active?.publishedByName).toBe(WORK);
    expect(overview.active?.createdByName).toBe(WORK);
    await expectWorkNameOnly(overview, "brand kit overview");
  });

  it("generation: the canary answers as the team; elicitation and Blueprint prompts carry the work name only", async () => {
    const sources = await import("@/modules/engine/sources");
    const gen = await import("@/modules/generation/service");
    await sources.addTextSource(canary, projectId, {
      title: "Kick-off call notes",
      text: [
        "The kitchen must see every dine-in order on a screen within two seconds.",
        "We need QuickBooks integration so daily sales post automatically.",
        "Managers approve voids above PKR 5,000 before the bill closes.",
        "The owner wants a weekly stock report by branch.",
      ].join("\n"),
    });
    await drain();
    const before = prompts.length;
    await gen.startElicitation(canary, projectId);
    await drain();
    const e = await gen.getElicitation(canary, projectId);
    expect(e.understanding).not.toBeNull();
    const q = e.questions.find((x) => x.status === "open");
    if (q) {
      await gen.answerQuestion(canary, q.id, { answer: "Branch managers approve voids above PKR 5,000.", answeredByKind: "team", answeredByName: LEGAL_NAME_CANARY_FULL });
      const after = await gen.getElicitation(canary, projectId);
      expect(after.questions.find((x) => x.id === q.id)?.answeredByName).toBe(WORK);
      await expectWorkNameOnly(after, "elicitation page data");
    }
    await gen.startBlueprint(canary, projectId);
    await drain();
    const genPrompts = prompts.slice(before);
    expect(genPrompts.length).toBeGreaterThan(1);
    await expectWorkNameOnly(genPrompts, "generation prompts");
    if (q) expect(genPrompts.some((p) => p.includes(WORK))).toBe(true); // the answer's evidence names the canary
    await expectWorkNameOnly(await gen.getBlueprint(canary, projectId), "Build Blueprint");
  }, 180_000);
});
