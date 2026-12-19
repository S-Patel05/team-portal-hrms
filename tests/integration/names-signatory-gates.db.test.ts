/**
 * Wave-2 integration rules on a throwaway database seeded with the real roster:
 *  - brand kit (DOC-01, BUILD-CONTRACT §9/§10): the signatory defaults to the Owner by WORK
 *    name, the legal entity to company settings; a legal name is refused as signatory, at
 *    save and at publish; a signatory change is a sensitive audit event; kit authors show
 *    by work name.
 *  - generation (A8/A9): team answers name a team member by employee, resolved to the
 *    CURRENT work name everywhere (DTO, evidence index, AI dossier), never typed free text;
 *    confirmed-module attributions follow renames.
 *  - baseline (GENERATION-KIT §16 ask 1): an engine-generated SRS needs the extra readiness
 *    checks at the first baseline; documents the engine did not generate are unaffected.
 *  - engine reader (ask 5): every digest fact carries its quote check.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";
import type { SeedContext } from "@/platform/seed-types";

let t: TestDb;
let dbmod: typeof import("@/platform/db/client");
let admin: Actor; // EMP-005 Nora Castillo (Admin)
let ravi: Actor; // EMP-002 Rohan Mehta, works as "Ravi M" (Super Admin)
let manager: Actor; // EMP-003 Tobias Brandt
let aisha: Actor; // EMP-011 Aisha Bello (BA)
let projectId: string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

async function drain(max = 200) {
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

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker";
  await import("@/modules/engine/jobs");
  await import("@/modules/generation/jobs");
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  const { FakeProvider } = await import("@/modules/ai/providers/fake");
  setFakeProviderForTests(new FakeProvider({ chunkDelayMs: 0 }));
  dbmod = await import("@/platform/db/client");
  const { seedBase } = await import("@/platform/seed/base");
  const { moduleSeeds } = await import("@/platform/seed-registry");
  const ctx: SeedContext = { db: dbmod.db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined };
  await seedBase(dbmod.db, ctx);
  // No brand kit seed: the first-setup defaults are under test.
  for (const s of moduleSeeds) if (s && ["identity", "org", "settings", "ai"].includes(s.name)) await s.run(ctx);
  admin = await actorFor(ctx.employeeIdByCode.get("EMP-005")!);
  ravi = await actorFor(ctx.employeeIdByCode.get("EMP-002")!);
  manager = await actorFor(ctx.employeeIdByCode.get("EMP-003")!);
  aisha = await actorFor(ctx.employeeIdByCode.get("EMP-011")!);

  const clients = await import("@/modules/clients/service");
  const c = await clients.createClient(manager, { name: "Bluewater Yacht Services", industry: "Marine", contact: { name: "Dana Ruiz" } });
  projectId = (await clients.createProject(manager, { clientId: c.id, name: "Service desk", type: "new_build", ownerId: manager.employeeId, memberIds: [aisha.employeeId, ravi.employeeId] })).id;
}, 240_000);

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  delete process.env.KW_PROCESS;
  await t?.drop();
});

describe("brand kit signatory (DOC-01, §9, §10)", () => {
  type Details = Parameters<typeof import("@/modules/brandkit/service").updateDraftDetails>[1];
  let details: Details;

  it("first setup defaults to the Owner by work name and to the legal entity in company settings", async () => {
    const kit = await import("@/modules/brandkit/service");
    await kit.startDraft(admin);
    const { draft } = await kit.getKitOverview(admin);
    expect(draft).toMatchObject({ companyName: "Example Co", legalEntityName: "Example Co", signatoryName: "Morgan Hale", signatoryTitle: "Founder", createdByName: "Nora Castillo" });
    expect(draft!.signatoryNote).toBeNull();
    details = {
      companyName: draft!.companyName,
      legalEntityName: draft!.legalEntityName,
      website: draft!.website,
      email: draft!.email,
      phone: draft!.phone,
      location: draft!.location,
      signatoryName: draft!.signatoryName,
      signatoryTitle: draft!.signatoryTitle,
      footerNote: draft!.footerNote,
      pageSize: draft!.pageSize,
      timeZone: "America/New_York",
    };
  });

  it("refuses a legal name as signatory, in either order", async () => {
    const kit = await import("@/modules/brandkit/service");
    expect(await failure(kit.updateDraftDetails(admin, { ...details, signatoryName: "Rohan Mehta", signatoryTitle: "Manager" }))).toMatch(/work name/);
    expect(await failure(kit.updateDraftDetails(admin, { ...details, signatoryName: "mehta  rohan", signatoryTitle: "Manager" }))).toMatch(/work name/);
  });

  it("accepts a work name, flags a non-Owner signatory, and audits the change as sensitive", async () => {
    const kit = await import("@/modules/brandkit/service");
    await kit.updateDraftDetails(admin, { ...details, signatoryName: "Ravi M", signatoryTitle: "Pakistan manager" });
    const { draft } = await kit.getKitOverview(admin);
    expect(draft!.signatoryNote).toMatch(/normally the Owner, Morgan Hale/);
    const { auditLog } = await import("@/platform/audit/schema");
    const rows = await dbmod.db.select().from(auditLog).where(eq(auditLog.action, "brandkit.draft.signatory"));
    expect(rows).toHaveLength(1);
    expect(rows[0].sensitivity).toBe("sensitive");
    expect(JSON.stringify(rows[0].meta)).toContain("Morgan Hale, Founder");
    expect(JSON.stringify(rows[0].meta)).toContain("Ravi M, Pakistan manager");
  });

  it("publishing re-checks the signatory, and kit authors show by work name", async () => {
    const kit = await import("@/modules/brandkit/service");
    const { brandKits } = await import("@/modules/brandkit/schema");
    const logo = await readFile(path.join(process.cwd(), "public", "brand", "logo-horizontal-light.png"));
    await kit.uploadDraftAsset(admin, "logo", { filename: "logo.png", body: logo });
    await kit.updateDraftLegal(admin, { legalTitle: "Terms and conditions", legalSections: [{ heading: "1. Services", paragraphs: ["Example Co provides custom software."] }], legalReviewPending: true });
    // A legal name written past the service (e.g. an older row) is still refused at publish.
    await dbmod.db.update(brandKits).set({ signatoryName: "Rohan Mehta" }).where(isNull(brandKits.publishedAt));
    expect((await kit.getKitOverview(admin)).draftProblems.join(" ")).toMatch(/work name/);
    expect(await failure(kit.publishDraft(ravi, { changeNote: "" }))).toMatch(/work name/);
    await kit.updateDraftDetails(admin, details);
    await kit.publishDraft(ravi, { changeNote: "" });
    const overview = await kit.getKitOverview(admin);
    expect(overview.active).toMatchObject({ signatoryName: "Morgan Hale", createdByName: "Nora Castillo", publishedByName: "Ravi M" });
    expect(JSON.stringify(overview)).not.toMatch(/Rohan Mehta|Mehta Rohan/);
  });
});

describe("generation names (A8, A9)", () => {
  let questionId: string;

  it("a team answer names the chosen person by current work name, never the typed text", async () => {
    const { genQuestions } = await import("@/modules/generation/schema");
    const [q] = await dbmod.db.insert(genQuestions).values({ projectId, number: 1, topicKey: "approval_limit", area: "scope", text: "Who approves extra work above the limit?", origin: "manual" }).returning();
    questionId = q.id;
    const svc = await import("@/modules/generation/service");
    await svc.answerQuestion(aisha, q.id, { answer: "Captains approve up to $1,000; above that the yacht manager decides.", answeredByKind: "team", answeredByName: "Rohan Mehta", answeredByEmployeeId: ravi.employeeId, channel: "Kick-off call" });
    const e = await svc.getElicitation(aisha, projectId);
    expect(e.questions[0]).toMatchObject({ answeredByKind: "team", answeredByName: "Ravi M", recordedByName: "Aisha Bello" });

    const { loadBundle, dossierInput, evidenceAnswers } = await import("@/modules/generation/server/context");
    const b = await loadBundle(projectId);
    expect(evidenceAnswers(b)[0].answeredBy).toEqual({ kind: "team", name: "Ravi M" });
    expect(JSON.stringify(dossierInput(b, { register: "all", evidence: true }))).not.toMatch(/Rohan|Mehta/);
  });

  it("follows a later work-name change everywhere it is read", async () => {
    const { employees } = await import("@/modules/org/schema");
    await dbmod.db.update(employees).set({ workName: "Ravi K", displayName: "Ravi K" }).where(eq(employees.id, ravi.employeeId));
    const svc = await import("@/modules/generation/service");
    expect((await svc.getElicitation(aisha, projectId)).questions[0].answeredByName).toBe("Ravi K");
    const { loadBundle, evidenceAnswers } = await import("@/modules/generation/server/context");
    expect(evidenceAnswers(await loadBundle(projectId))[0].answeredBy.name).toBe("Ravi K");
    await dbmod.db.update(employees).set({ workName: "Ravi M", displayName: "Ravi M" }).where(eq(employees.id, ravi.employeeId));
  });

  it("defaults to the recorder and refuses people who are not active", async () => {
    const svc = await import("@/modules/generation/service");
    await svc.reopenQuestion(aisha, questionId);
    await svc.answerQuestion(aisha, questionId, { answer: "Captains approve up to $1,000.", answeredByKind: "team", answeredByName: "" });
    expect((await svc.getElicitation(aisha, projectId)).questions[0].answeredByName).toBe("Aisha Bello");
    const gone = await makeEmployee({ role: "employee", name: "Former Staff", status: "inactive" });
    await svc.reopenQuestion(aisha, questionId);
    expect(await failure(svc.answerQuestion(aisha, questionId, { answer: "x", answeredByKind: "team", answeredByName: "", answeredByEmployeeId: gone.id }))).toMatch(/active/);
    expect(await failure(svc.answerQuestion(aisha, questionId, { answer: "x", answeredByKind: "client", answeredByName: "" }))).toMatch(/Who gave the answer/);
  });

  it("confirmed modules carry the confirmer's current work name into the AI dossier", async () => {
    const svc = await import("@/modules/generation/service");
    await svc.confirmModules(ravi, projectId, [{ code: "REM", name: "Service reminders", classification: "build", purpose: "" }]);
    const { loadBundle, dossierInput } = await import("@/modules/generation/server/context");
    const { employees } = await import("@/modules/org/schema");
    await dbmod.db.update(employees).set({ workName: "Ravi K", displayName: "Ravi K" }).where(eq(employees.id, ravi.employeeId));
    const d = dossierInput(await loadBundle(projectId), { modules: true });
    expect(d.confirmedModules).toEqual([{ code: "REM", name: "Service reminders", classification: "build", confirmedBy: "Ravi K" }]);
    await dbmod.db.update(employees).set({ workName: "Ravi M", displayName: "Ravi M" }).where(eq(employees.id, ravi.employeeId));
  });
});

describe("baseline enforces the engine readiness checks for engine-generated specs (ask 1)", () => {
  let docId: string;

  it("refuses the first baseline of a generated SRS until its extra checks pass", async () => {
    const specs = await import("@/modules/specs/service");
    const content = await import("@/modules/specs/seed-content");
    const { specDrafts } = await import("@/modules/specs/schema");
    docId = (await specs.createDocument(manager, { projectId, projectName: "Service desk", title: "Service desk SRS", kind: "srs", docCode: "BWY", template: "blank" })).id;
    const [d] = await dbmod.db.select().from(specDrafts).where(eq(specDrafts.documentId, docId));
    await specs.saveDraft(manager, docId, { rev: d.rev, blocks: content.restaurantSpecV1().blocks.filter((b) => b.type !== "pricing_ref") });
    for (const b of (await specs.loadSpec(manager, docId)).blocks) {
      if (b.type === "open_question" && b.blocking && b.status === "open") await specs.updateOpenQuestion(manager, docId, b.id, { status: "answered", answer: "Agreed with the client." });
      if (b.type === "assumption" && !b.acknowledged) await specs.setAssumptionAcknowledged(manager, docId, b.id, true);
    }
    // Mark the document as the one the engine generated for this project.
    const { genProjectState } = await import("@/modules/generation/schema");
    await dbmod.db.insert(genProjectState).values({ projectId, specDocumentId: docId }).onConflictDoUpdate({ target: genProjectState.projectId, set: { specDocumentId: docId } });

    const check = await specs.checkBaseline(manager, docId, "draft");
    expect(check.gates.passed).toBe(true); // SPECS' own gates pass
    expect(check.canBaseline).toBe(false);
    expect(check.reason).toMatch(/engine readiness checks/);
    expect(check.reason).toMatch(/Blind-reader/);
    expect(await failure(specs.baselineDocument(manager, docId, { ref: "draft" }))).toMatch(/engine readiness checks/);
  });

  it("does not apply to documents the engine did not generate", async () => {
    const specs = await import("@/modules/specs/service");
    const { genProjectState } = await import("@/modules/generation/schema");
    await dbmod.db.update(genProjectState).set({ specDocumentId: null }).where(eq(genProjectState.projectId, projectId));
    expect((await specs.checkBaseline(manager, docId, "draft")).canBaseline).toBe(true);
    const r = await specs.baselineDocument(manager, docId, { ref: "draft" });
    expect(r.label).toMatch(/Baseline 1/);
  });

  it("applies the same checks to the baseline a change request produces (SPEC-12)", async () => {
    const specs = await import("@/modules/specs/service");
    const content = await import("@/modules/specs/seed-content");
    const { specDrafts } = await import("@/modules/specs/schema");
    const { genProjectState } = await import("@/modules/generation/schema");
    const markGenerated = (on: boolean) => dbmod.db.update(genProjectState).set({ specDocumentId: on ? docId : null }).where(eq(genProjectState.projectId, projectId));
    const cr = await specs.raiseChangeRequest(manager, docId, {
      title: "Add Foodpanda import",
      whatChanged: "Foodpanda orders arrive in the POS.",
      why: "Staff retype orders.",
      requestedBySource: "client",
      requestedByName: "Owner",
      scopeImpact: "moderate",
      timelineImpactDays: 4,
      hasPriceImpact: false,
    });
    await specs.startChangeRequest(manager, docId, cr.id);
    const [d] = await dbmod.db.select().from(specDrafts).where(eq(specDrafts.documentId, docId));
    const fp = content.req("Foodpanda orders arrive in the POS", "Orders appear within 60 seconds.", { provenance: content.client("Half our orders are Foodpanda", "Call"), classification: "connect" });
    await specs.saveDraft(manager, docId, { rev: d.rev, blocks: [...d.body.blocks.filter((b) => b.type !== "pricing_ref"), fp] });

    // The engine generated this specification: submitting the change refuses like the first baseline did.
    await markGenerated(true);
    const refused = await failure(specs.submitChangeRequest(manager, docId, cr.id));
    expect(refused).toMatch(/engine readiness checks must pass before this change request can become the next baseline/);
    expect(refused).toMatch(/Blind-reader/);

    // Submitted while the checks did not apply, then the document is engine-owned again: approval re-checks.
    await markGenerated(false);
    await specs.submitChangeRequest(manager, docId, cr.id);
    await markGenerated(true);
    expect(await failure(specs.decideChangeRequest(ravi, docId, cr.id, { decision: "approved", comment: "OK" }))).toMatch(/engine readiness checks/);
    expect((await specs.listVersions(manager, docId)).filter((v) => v.state === "baselined").map((v) => v.baselineNo)).toEqual([1]);

    // Hand-written documents keep the SPECS gates only.
    await markGenerated(false);
    await specs.decideChangeRequest(ravi, docId, cr.id, { decision: "approved", comment: "OK" });
    expect((await specs.listVersions(manager, docId)).filter((v) => v.state === "baselined").map((v) => v.baselineNo)).toEqual([2]);
  });
});

describe("engine reader flags unverifiable quotes at read time (ask 5)", () => {
  it("stamps every digest fact with its quote check", async () => {
    const sources = await import("@/modules/engine/sources");
    const s = await sources.addTextSource(aisha, projectId, {
      title: "Kick-off notes",
      text: "The system must remind the owner before each scheduled service.\nWe need QuickBooks integration for every invoice we send.\nCaptains can approve extra work up to $1,000 without calling anyone.",
    });
    await drain();
    const { engineSources } = await import("@/modules/engine/schema");
    const [row] = await dbmod.db.select().from(engineSources).where(eq(engineSources.id, s.id));
    expect(row.status).toBe("ready");
    const facts = row.digest!.facts as { quote: string; quoteCheck?: string }[];
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.every((f) => f.quoteCheck === "exact")).toBe(true);
  });
});
