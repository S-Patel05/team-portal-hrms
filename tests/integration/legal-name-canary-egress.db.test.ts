/**
 * Legal-name canary sweep over the WAVE-2 egress paths (BUILD-CONTRACT §9), next to
 * `legal-name-canary.db.test.ts`.
 *
 * The people who author and run everything client-facing in the seed get canary LEGAL names
 * while keeping their work names: Tobias (manager, owns every project, baselines specs,
 * creates and prices proposals, shares links), Aisha (BA, member), Leah (team lead,
 * proposal reviewer) and Diego / "Sam T" (proposal reviewer). The real module seeds then
 * build specs, the Bluewater generation flow, the priced proposal and the brand kit, and we
 * drive the wave-2 outputs ourselves:
 *
 *   generation (elicitation, Build Blueprint, engine review, dossier context, AI prompts),
 *   proposals (manager DTO, reviewer copy, draft context, AI prompts), pricing (manager view),
 *   exports (PDF text decoded from the stored bytes, every DOCX XML part, all audiences),
 *   share links (frozen snapshot, public page data), demos (brief, prompt, stored HTML),
 *   dashboards (pipeline), notification emails, and a sweep of every public table that is
 *   not an HR/payroll record.
 *
 * Every viewer, including the Super Admin and the canary person themself (who may see their
 * own legal name in HR contexts), must get work names only.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor } from "../helpers/fixtures";
import { drainEngine } from "../helpers/proposals-fixture";
import { LEGAL_NAME_CANARY_PATTERNS, expectLegalName, expectNoLegalNameLeak, findLegalNameLeak } from "../helpers/legal-name-canary";
import type { Actor } from "@/platform/authz/actor";
import type { SeedContext } from "@/platform/seed-types";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);
const NEEDLES = ["Qyzandra", "Vellacourt", "Oxby"];

/** Canary legal names; work names stay what colleagues and clients know. */
const CANARY_PEOPLE: Record<string, { firstName: string; lastName: string; workName: string }> = {
  "EMP-003": { firstName: "Qyzandra", lastName: "Vellacourt-Oxby", workName: "Tobias A" },
  "EMP-011": { firstName: "Qyzandra", lastName: "Oxby", workName: "Aisha K" },
  "EMP-004": { firstName: "Qyzandra", lastName: "Vellacourt", workName: "Leah R" },
  "EMP-008": { firstName: "Vellacourt", lastName: "Oxby", workName: "Sam T" },
};

let t: TestDb;
let dbmod: typeof import("@/platform/db/client");
let ctx: SeedContext;
const prompts: string[] = [];

let superAdmin: Actor;
let manager: Actor; // canary person themself
let lead: Actor;
let reviewer: Actor;
let coreDocId: string;
let coreProjectId: string;
let coreBaselineId: string;
let bwyProjectId: string;
let bwySpecId: string;
let proposalId: string;

async function storedBytes(fileId: string): Promise<Buffer> {
  const { storageDriver } = await import("@/platform/storage/drivers");
  const { files } = await import("@/platform/storage/schema");
  const [f] = await dbmod.db.select().from(files).where(eq(files.id, fileId));
  const chunks: Buffer[] = [];
  for await (const c of (await storageDriver().get(f.storageKey)).body) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.AI_PROVIDER = "fake";
  process.env.CHROME_PATH = CHROME;
  dbmod = await import("@/platform/db/client");
  const { seedBase } = await import("@/platform/seed/base");
  const { moduleSeeds } = await import("@/platform/seed-registry");
  const { employees } = await import("@/modules/org/schema");
  ctx = { db: dbmod.db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined };
  await seedBase(dbmod.db, ctx);
  const wanted = ["org (PEOPLE)", "settings (PEOPLE)", "ai", "clients", "engine", "specs", "generation", "proposals", "pricing", "brandkit"];
  for (const s of moduleSeeds) {
    if (!s || !wanted.includes(s.name)) continue;
    await s.run(ctx);
    if (s.name === "org (PEOPLE)") {
      for (const [code, p] of Object.entries(CANARY_PEOPLE)) {
        await dbmod.db
          .update(employees)
          .set({ firstName: p.firstName, lastName: p.lastName, workName: p.workName, displayName: p.workName, bankAccountTitle: `${p.firstName} ${p.lastName}` })
          .where(eq(employees.id, ctx.employeeIdByCode.get(code)!));
      }
    }
  }

  // Record every prompt from here on (the generation seed installs its own fake while seeding).
  await import("@/modules/engine/jobs");
  await import("@/modules/proposals/jobs");
  await import("@/modules/generation/jobs");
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

  superAdmin = await actorFor(ctx.employeeIdByCode.get("EMP-001")!);
  manager = await actorFor(ctx.employeeIdByCode.get("EMP-003")!);
  lead = await actorFor(ctx.employeeIdByCode.get("EMP-004")!);
  reviewer = await actorFor(ctx.employeeIdByCode.get("EMP-008")!);

  const { specDocuments } = await import("@/modules/specs/schema");
  const [core] = await dbmod.db.select().from(specDocuments).where(eq(specDocuments.docCode, "TABL"));
  coreDocId = core.id;
  coreProjectId = core.projectId;
  const specs = await import("@/modules/specs/service");
  coreBaselineId = (await specs.listVersions(manager, coreDocId)).find((v) => v.state === "baselined")!.id;

  const { projects } = await import("@/modules/clients/schema");
  const [bwy] = await dbmod.db.select().from(projects).where(eq(projects.code, "BWY-01"));
  bwyProjectId = bwy.id;
  const { genProjectState } = await import("@/modules/generation/schema");
  const [state] = await dbmod.db.select().from(genProjectState).where(eq(genProjectState.projectId, bwyProjectId));
  bwySpecId = state.specDocumentId!;

  const { proposals } = await import("@/modules/proposals/schema");
  // the seeded Proposal (the seeded Brief on the same spec has no reviewers)
  const { SAMPLE_PROPOSAL_TITLE } = await import("@/modules/proposals/seed");
  const [p] = await dbmod.db.select().from(proposals).where(and(eq(proposals.specDocumentId, coreDocId), eq(proposals.title, SAMPLE_PROPOSAL_TITLE)));
  proposalId = p.id;
}, 300_000);

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  await (await import("@/modules/render/service")).closeRenderer().catch(() => undefined);
  await t?.drop();
});

describe("scaffolding", () => {
  it("the canary legal names are really in the database (so absence elsewhere means something)", async () => {
    const { employees } = await import("@/modules/org/schema");
    const ids = Object.keys(CANARY_PEOPLE).map((c) => ctx.employeeIdByCode.get(c)!);
    expectLegalName(await dbmod.db.select().from(employees).where(inArray(employees.id, ids)), "employees rows");
    expect(manager.name).toBe("Tobias A");
    expect(LEGAL_NAME_CANARY_PATTERNS.length).toBe(3);
  });
});

describe("GENERATION: elicitation, Build Blueprint, engine review, AI context", () => {
  it("page DTOs carry work names only, for the Super Admin and for the person themself", async () => {
    const gen = await import("@/modules/generation/service");
    for (const [who, actor] of [["super admin", superAdmin], ["canary self", manager]] as const) {
      expectNoLegalNameLeak(await gen.getElicitation(actor, bwyProjectId), `${who}: elicitation`);
      expectNoLegalNameLeak(await gen.getBlueprint(actor, bwyProjectId), `${who}: blueprint`);
      expectNoLegalNameLeak(await gen.getSpecAssist(actor, bwyProjectId, bwySpecId), `${who}: engine review`);
      expectNoLegalNameLeak(await gen.generationSummary(actor, bwyProjectId), `${who}: generation summary`);
    }
    const specs = await import("@/modules/specs/service");
    expectNoLegalNameLeak(await specs.loadSpec(superAdmin, bwySpecId), "generated spec");
  });

  it("an engine review and a section rewrite run end to end with name-free prompts", async () => {
    const gen = await import("@/modules/generation/service");
    const before = prompts.length;
    // an answer recorded by a person goes into the dossier as the work name
    const q = (await gen.getElicitation(manager, bwyProjectId)).questions.find((x) => x.status === "open");
    if (q) await gen.answerQuestion(manager, q.id, { answer: "Yes, both yards use the same price list.", answeredByKind: "team", answeredByName: manager.name, channel: "Call" });
    await gen.startReview(manager, bwyProjectId, bwySpecId);
    await drainEngine();
    const assist = await gen.getSpecAssist(manager, bwyProjectId, bwySpecId);
    const heading = assist.sections.find((x) => x.module) ?? assist.sections[0];
    if (heading) {
      await gen.requestRewrite(manager, bwyProjectId, bwySpecId, { headingId: heading.headingId, instruction: "Tighten the wording; ask Tobias A about the yard list." });
      await drainEngine();
    }
    expect(prompts.length).toBeGreaterThan(before);
    for (const p of prompts) expectNoLegalNameLeak(p, "generation AI prompt");
  });

  it("the dossier context builder is name-safe", async () => {
    const { loadBundle, dossierInput } = await import("@/modules/generation/server/context");
    const b = await loadBundle(bwyProjectId);
    expectNoLegalNameLeak(dossierInput(b, { modules: true, draftModules: true, understanding: true, register: "all", evidence: true, outline: true }), "generation dossier");
  });
});

describe("PROPOSALS and PRICING", () => {
  it("proposal DTOs, the reviewer copy and the manager pricing view use work names", async () => {
    const svc = await import("@/modules/proposals/service");
    const pricing = await import("@/modules/pricing/service");
    for (const [who, actor] of [["super admin", superAdmin], ["canary self", manager]] as const) {
      expectNoLegalNameLeak(await svc.getProposal(actor, proposalId), `${who}: proposal`);
      expectNoLegalNameLeak(await svc.listProposals(actor, coreProjectId), `${who}: proposal list`);
      expectNoLegalNameLeak(await pricing.getProposalPricing(actor, proposalId), `${who}: pricing view`);
    }
    expectNoLegalNameLeak(await svc.getReviewerCopy(reviewer, proposalId), "reviewer copy");
    expectNoLegalNameLeak(await svc.getReviewerCopy(lead, proposalId), "reviewer copy (canary reviewer self)");
    expectNoLegalNameLeak(await svc.listMyProposalReviews(reviewer), "my proposal reviews");
    expectNoLegalNameLeak(await svc.listReviewerCandidates(manager, proposalId), "reviewer candidates");
  });

  it("the narrative draft context and its AI prompt are name-safe", async () => {
    const svc = await import("@/modules/proposals/service");
    const { draftContextText, draftInstruction } = await import("@/modules/proposals/ai-context");
    const view = await svc.draftInputFor(proposalId);
    expectNoLegalNameLeak(draftContextText(view) + draftInstruction(view), "proposal draft context");
    const before = prompts.length;
    await svc.requestDraft(manager, proposalId);
    await drainEngine();
    expect(prompts.length).toBeGreaterThan(before);
    for (const p of prompts.slice(before)) expectNoLegalNameLeak(p, "proposal AI prompt");
  });
});

describe("EXPORTS: PDF and Word for every audience", () => {
  it("DOCX XML parts (internal, client) carry no legal name; an SRS has no priced copy", async () => {
    const exportsSvc = await import("@/modules/exports/service");
    const render = await import("@/modules/exports/render");
    const { exportArtifacts } = await import("@/modules/exports/schema");
    const { scanDocx } = await import("@/modules/exports/canary");
    // A specification never carries commercial terms, so its manager (priced) copy is refused up front
    // (exports/commercial.ts requireCommercialSection); priced copies come from a proposal's client document.
    await expect(exportsSvc.requestExport(manager, { documentId: coreDocId, versionRef: coreBaselineId, format: "docx", audience: "manager" })).rejects.toThrow(/commercial terms/i);
    for (const audience of ["internal", "client"] as const) {
      const r = await exportsSvc.requestExport(manager, { documentId: coreDocId, versionRef: coreBaselineId, format: "docx", audience });
      await render.renderArtifact(r.artifactId);
      const [row] = await dbmod.db.select().from(exportArtifacts).where(eq(exportArtifacts.id, r.artifactId));
      expect(row.status, `${audience}: ${row.error ?? ""}`).toBe("ready");
      expect(scanDocx(await storedBytes(row.fileId!), NEEDLES), `docx ${audience}`).toEqual([]);
      expectNoLegalNameLeak(await exportsSvc.getExport(manager, r.artifactId), `export DTO ${audience}`);
    }
    expectNoLegalNameLeak(await exportsSvc.listProjectExports(superAdmin, coreProjectId), "export list");
  }, 180_000);

  it.runIf(hasChrome)("PDF text decoded from the stored file (internal and client) carries no legal name", async () => {
    const exportsSvc = await import("@/modules/exports/service");
    const render = await import("@/modules/exports/render");
    const { exportArtifacts } = await import("@/modules/exports/schema");
    const { extractRenderedPdfText } = await import("@/modules/exports/pdf-text");
    for (const audience of ["internal", "client"] as const) {
      const r = await exportsSvc.requestExport(manager, { documentId: coreDocId, versionRef: coreBaselineId, format: "pdf", audience });
      await render.renderArtifact(r.artifactId);
      const [row] = await dbmod.db.select().from(exportArtifacts).where(eq(exportArtifacts.id, r.artifactId));
      expect(row.status, `${audience}: ${row.error ?? ""}`).toBe("ready");
      const text = extractRenderedPdfText(await storedBytes(row.fileId!));
      expect(text).toContain("Tobias A"); // the work name is printed (document control / sign-off)
      expectNoLegalNameLeak(text, `pdf ${audience}`);
    }
  }, 240_000);
});

describe("SHARE links and DEMOS", () => {
  let token: string;

  it("the frozen snapshot and the public page data carry no legal name", async () => {
    const shareSvc = await import("@/modules/share/service");
    const pub = await import("@/modules/share/public");
    const { shareLinks } = await import("@/modules/share/schema");
    const r = await shareSvc.createShareLink(manager, { documentId: coreDocId, versionId: coreBaselineId, audience: "client", expiresInDays: 7, acknowledgePriceWarnings: true });
    token = r.token;
    const [row] = await dbmod.db.select().from(shareLinks).where(eq(shareLinks.id, r.id));
    expectNoLegalNameLeak(row.snapshot, "share snapshot");
    const res = await pub.openShareLink(token);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expectNoLegalNameLeak(await pub.publicShareView(res.link, null), "public share page data");
    expectNoLegalNameLeak(await shareSvc.listShareLinks(manager, coreProjectId), "share link list");
    // acknowledgement notifies the creator (Tobias) — checked with the emails below
    const ack = await pub.acknowledgeShare({ token, name: "Imran Qureshi", title: "Owner", email: "owner@saffronhouse.example", confirm: true });
    expect(ack.ok).toBe(true);
  });

  it.runIf(hasChrome)("a generated demo (brief, prompt, stored HTML) carries no legal name", async () => {
    const demosSvc = await import("@/modules/demos/service");
    const { generateDemo } = await import("@/modules/demos/generate");
    const plan = (await demosSvc.demoPlan(manager, coreProjectId)).find((p) => p.documentId === coreDocId)!;
    const before = prompts.length;
    const { ids } = await demosSvc.requestDemos(manager, { documentId: coreDocId, versionId: plan.versionId, tiers: plan.suggestedTiers, generate: [plan.suggestedTiers[0].key] });
    await generateDemo(ids[0]);
    const demo = await demosSvc.getDemo(manager, ids[0]);
    expect(demo.status).toBe("ready");
    expectNoLegalNameLeak(demo, "demo DTO");
    expectNoLegalNameLeak((await demosSvc.demoDownload(manager, ids[0])).html, "demo html");
    for (const p of prompts.slice(before)) expectNoLegalNameLeak(p, "demo AI prompt");
  }, 180_000);
});

describe("dashboards, notifications and emails", () => {
  it("the pipeline dashboard and every rendered notification email use work names", async () => {
    const dash = await import("@/modules/dashboards/service");
    expectNoLegalNameLeak(await dash.specPipeline(superAdmin), "spec pipeline");
    expectNoLegalNameLeak(await dash.attentionDigest(manager), "attention digest");
    const { renderNotificationEmail } = await import("@/platform/email/templates");
    const rows = (await dbmod.db.execute(sql`
      select n.type, n.category, n.title, n.body, n.href, r.display_name as recipient, a.display_name as actor
      from notifications n join employees r on r.id = n.recipient_id left join employees a on a.id = n.actor_id`)).rows as {
      type: string; category: string; title: string; body: string | null; href: string | null; recipient: string; actor: string | null;
    }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const n of rows) {
      const mail = renderNotificationEmail({ type: n.type, category: n.category, title: n.title, body: n.body, href: n.href, recipientName: n.recipient, actorName: n.actor }, { appUrl: "http://localhost:3000" });
      expectNoLegalNameLeak(mail, `email ${n.type}`);
    }
  });

  it("no wave-2 or shared table outside HR/payroll stores a legal name", async () => {
    // HR records legitimately hold legal names (§9); everything else must not.
    const allowed = new Set(["employees", "employee_profile_changes", "audit_log"]);
    const tables = (await dbmod.db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows as { table_name: string }[];
    const leaks: string[] = [];
    for (const { table_name } of tables) {
      if (allowed.has(table_name) || /^(payroll|payslip|salary|compensation|disburse|remittance)/.test(table_name)) continue;
      const rows = (await dbmod.db.execute(sql.raw(`select to_jsonb(t)::text as j from public."${table_name}" t`))).rows as { j: string }[];
      if (findLegalNameLeak(rows.map((r) => r.j).join("\n"))) leaks.push(table_name);
    }
    expect(leaks).toEqual([]);
  });
});
