import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

/**
 * GENERATION integration tests on a throwaway Postgres database: the whole pipeline runs
 * through the real ENGINE run/step ledger (the worker is emulated by draining the outbox),
 * with the fake provider replaying the Bluewater fixtures. Covers authorization, the
 * register loop, spec generation into SPECS, findings, and the rules that protect human work.
 */

let t: TestDb;
let manager: Actor;
let member: Actor;
let outsider: Actor;
let projectId: string;

async function drain(max = 500) {
  const { db } = await import("@/platform/db/client");
  const { outbox } = await import("@/platform/outbox/schema");
  const { advanceRun, runStep } = await import("@/modules/engine/runner");
  for (let i = 0; i < max; i++) {
    const [row] = await db.select().from(outbox).where(and(isNull(outbox.dispatchedAt), eq(outbox.kind, "job"))).orderBy(asc(outbox.createdAt)).limit(1);
    if (!row) return;
    await db.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id));
    const p = row.payload as Record<string, string>;
    if (row.name === "engine.advance-run") await advanceRun(p.runId);
    else if (row.name === "engine.run-step") await runStep(p.runId, p.stepKey).catch(() => undefined);
  }
  throw new Error("outbox did not drain");
}

async function runOf(runId: string) {
  const { db } = await import("@/platform/db/client");
  const { engineRuns } = await import("@/modules/engine/schema");
  const [r] = await db.select().from(engineRuns).where(eq(engineRuns.id, runId));
  return r;
}

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.code ?? ""} ${err.message}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker";
  await import("@/modules/engine/jobs");
  await import("@/modules/generation/jobs");
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  const { FakeProvider } = await import("@/modules/ai/providers/fake");
  setFakeProviderForTests(new FakeProvider({ chunkDelayMs: 0 }));
  const { db } = await import("@/platform/db/client");
  const { seed: aiSeed } = await import("@/modules/ai/seed");
  await aiSeed!.run({ db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined });

  manager = await actorFor((await makeEmployee({ role: "manager", name: "Tobias Test" })).id);
  member = await actorFor((await makeEmployee({ role: "employee", name: "Aisha Test" })).id);
  outsider = await actorFor((await makeEmployee({ role: "employee", name: "Ines Test" })).id);
  const clients = await import("@/modules/clients/service");
  const { BLUEWATER_PROJECT: P, BLUEWATER_DIGESTS } = await import("@/modules/generation/fixtures/bluewater");
  const { BLUEWATER_SOURCE_TEXT } = await import("@/modules/generation/fixtures/bluewater/sources");
  const c = await clients.createClient(manager, { name: P.client.name, industry: P.client.industry, contact: { name: "Dana Ruiz" } });
  projectId = (await clients.createProject(manager, { clientId: c.id, name: P.project.name, code: P.project.code, type: "new_build", ownerId: manager.employeeId, memberIds: [member.employeeId] })).id;
  const { engineSources } = await import("@/modules/engine/schema");
  for (const s of P.sources) {
    const text = BLUEWATER_SOURCE_TEXT[s.file];
    await db.insert(engineSources).values({ id: s.id, projectId, kind: "text", title: s.title, contentType: "text/plain", sizeBytes: text.length, status: "ready", extractedText: text, digest: BLUEWATER_DIGESTS[s.id] as never, digestModel: "fixture", addedBy: member.employeeId });
  }
});

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  delete process.env.KW_PROCESS;
  await t?.drop();
});

describe("elicitation (ENG-05, ENG-06, ENG-07)", () => {
  it("refuses people outside the project and read-only sessions", async () => {
    const svc = await import("@/modules/generation/service");
    expect(await failure(svc.startElicitation(outsider, projectId))).toMatch(/NOT_FOUND/);
    expect(await failure(svc.getElicitation(outsider, projectId))).toMatch(/NOT_FOUND/);
    expect(await failure(svc.startElicitation({ ...member, readOnly: true }, projectId))).toMatch(/READ_ONLY|view/i);
  });

  it("builds a traced understanding and a ranked first round of questions in a durable run", async () => {
    const svc = await import("@/modules/generation/service");
    const { runId } = await svc.startElicitation(member, projectId);
    expect(await failure(svc.startElicitation(member, projectId))).toMatch(/already running/);
    await drain();
    expect((await runOf(runId)).status).toBe("succeeded");
    const e = await svc.getElicitation(member, projectId);
    expect(e.understanding!.version).toBe(1);
    expect(e.understanding!.data.modules.map((m) => m.code)).toEqual(["VES", "WO", "TECH", "QBO", "REM"]);
    expect(e.understanding!.checks.find((c) => c.itemId === "D2")!.verified).toBe(0);
    expect(e.questions.map((q) => q.topicKey)).toEqual(["wo_extra_work_approval", "tech_location", "owner_access_mode", "tech_offline", "yacht_manager_access", "rem_hours_source", "rem_intervals"]);
    expect(e.questions.map((q) => q.ref)).toEqual(["Q-01", "Q-02", "Q-03", "Q-04", "Q-05", "Q-06", "Q-07"]);
    expect(e.score!.overall).toBeGreaterThan(0);
  });

  it("records answers with who gave them, and the score drops", async () => {
    const svc = await import("@/modules/generation/service");
    const { BLUEWATER_PROJECT: P } = await import("@/modules/generation/fixtures/bluewater");
    const before = (await svc.getElicitation(member, projectId)).score!.overall;
    const qs = (await svc.getElicitation(member, projectId)).questions;
    expect(await failure(svc.answerQuestion(outsider, qs[0].id, { answer: "x", answeredByKind: "client", answeredByName: "Dana" }))).toMatch(/NOT_FOUND/);
    expect(await failure(svc.dismissQuestion(member, qs[0].id, ""))).toMatch(/why/i);
    for (const a of P.answers) {
      const q = qs.find((x) => x.topicKey === a.topicKey);
      if (q) await svc.answerQuestion(member, q.id, { answer: a.answer, answeredByKind: a.answeredBy.kind as "client" | "team", answeredByName: a.answeredBy.name, channel: a.channel });
    }
    const after = await svc.getElicitation(member, projectId);
    expect(after.score!.overall).toBeLessThan(before);
    expect(after.questions.find((q) => q.topicKey === "yacht_manager_access")!.answeredByKind).toBe("team");
    expect(after.history.length).toBeGreaterThan(2);
  });
});

describe("specification generation (SPEC-01, SPEC-02, SPEC-12, SPEC-13)", () => {
  let documentId: string;

  it("needs confirmed modules, then writes a keyed, traced spec into SPECS with findings", async () => {
    const svc = await import("@/modules/generation/service");
    const { BLUEWATER_PROJECT: P } = await import("@/modules/generation/fixtures/bluewater");
    expect(await failure(svc.startSpecGeneration(member, projectId))).toMatch(/Confirm the module list/);
    expect(await failure(svc.confirmModules(outsider, projectId, []))).toMatch(/NOT_FOUND/);
    await svc.confirmModules(member, projectId, P.confirmedModules.map((m) => ({ code: m.code, name: m.name, classification: m.classification as "build", purpose: "" })));
    const { runId } = await svc.startSpecGeneration(member, projectId);
    await drain();
    const run = await runOf(runId);
    expect(run.status).toBe("succeeded");
    expect(run.result).toMatchObject({ requirements: 40, stories: 9, nfrs: 8, quotes: { exact: 26, elided: 1, fuzzy: 1, downgraded: 2 } });
    documentId = String(run.result!.documentId);

    const specs = await import("@/modules/specs/service");
    const loaded = await specs.loadSpec(member, documentId);
    const req = loaded.blocks.filter((b) => b.type === "requirement" || b.type === "user_story" || b.type === "nfr");
    expect(req.every((b) => "reqKey" in b && /^(REQ|US|NFR)-BWY-\d{3}$/.test(String(b.reqKey)))).toBe(true);
    expect(loaded.blocks.filter((b) => b.type === "heading" && b.role === "module").every((b) => b.type === "heading" && b.classification)).toBe(true);
    // register questions are mirrored as open_question blocks
    expect(loaded.blocks.filter((b) => b.type === "open_question").length).toBeGreaterThanOrEqual(7);

    const assist = await svc.getSpecAssist(member, projectId, documentId);
    expect(assist.findings.filter((f) => f.origin === "blind_reader").length).toBeGreaterThan(0);
    expect(assist.findings.some((f) => f.origin === "consistency" && f.kind === "contradiction")).toBe(true);
    expect(assist.gates.gates.find((g) => g.id === "blind_reader")!.issues.some((i) => /has not had/.test(i.label))).toBe(false);
    expect(await failure(svc.getSpecAssist(outsider, projectId, documentId))).toMatch(/NOT_FOUND/);
  });

  it("turns a finding into an open question and dismissal needs a reason", async () => {
    const svc = await import("@/modules/generation/service");
    const assist = await svc.getSpecAssist(member, projectId, documentId);
    const f = assist.findings.find((x) => x.origin === "blind_reader" && x.status === "open")!;
    expect(await failure(svc.setFindingStatus(member, f.id, { status: "dismissed" }))).toMatch(/why/i);
    const { blockId } = await svc.findingToQuestion(member, f.id, { text: f.description, blocking: false });
    const specs = await import("@/modules/specs/service");
    expect((await specs.loadSpec(member, documentId)).blocks.some((b) => b.id === blockId && b.type === "open_question")).toBe(true);
  });

  it("rewrites as a suggestion: stale after a human edit, accepted otherwise, never reusing keys", async () => {
    const svc = await import("@/modules/generation/service");
    const specs = await import("@/modules/specs/service");
    const { BLUEWATER_REWRITE_REQUEST } = await import("@/modules/generation/fixtures/bluewater");
    const { db } = await import("@/platform/db/client");
    const { genProjectState } = await import("@/modules/generation/schema");
    const [state] = await db.select().from(genProjectState).where(eq(genProjectState.projectId, projectId));
    const rem = Object.entries(state.moduleHeadings).find(([, c]) => c === "REM")![0];

    const first = await svc.requestRewrite(member, projectId, documentId, { headingId: rem, instruction: BLUEWATER_REWRITE_REQUEST.instruction });
    await drain();
    // a person edits the section after asking: accepting must refuse
    let loaded = await specs.loadSpec(member, documentId);
    const { sectionRange } = await import("@/modules/generation/model/assemble");
    const r = sectionRange(loaded.blocks, rem);
    const para = loaded.blocks.slice(r.start, r.end).find((b) => b.type === "paragraph")!;
    const blocks = loaded.blocks.map((b) => (b.id === para.id && b.type === "paragraph" ? { ...b, content: [{ text: "Luis edited this after asking for the rewrite." }] } : b));
    await specs.saveDraft(member, documentId, { rev: loaded.draft.rev, blocks });
    expect(await failure(svc.acceptSuggestion(member, first.suggestionId, []))).toMatch(/edited this section/);

    const second = await svc.requestRewrite(member, projectId, documentId, { headingId: rem, instruction: BLUEWATER_REWRITE_REQUEST.instruction });
    await drain();
    loaded = await specs.loadSpec(member, documentId);
    const keysBefore = new Set(loaded.blocks.flatMap((b) => ("reqKey" in b && b.reqKey ? [b.reqKey] : [])));
    const res = await svc.acceptSuggestion(member, second.suggestionId, []);
    expect(res.kept).toBeGreaterThan(0); // the paragraph Luis edited stays his
    const after = await specs.loadSpec(member, documentId);
    expect(after.blocks.some((b) => b.type === "paragraph" && b.content.some((c) => c.text.startsWith("Luis edited")))).toBe(true);
    const newKeys = after.blocks.flatMap((b) => ("reqKey" in b && b.reqKey && !keysBefore.has(b.reqKey) ? [b.reqKey] : []));
    expect(newKeys.length).toBeGreaterThan(0);
    for (const k of keysBefore) expect(after.blocks.some((b) => "reqKey" in b && b.reqKey === k)).toBe(true);
  });

  it("never regenerates over a human-edited draft: a new document is created instead", async () => {
    const svc = await import("@/modules/generation/service");
    const { runId } = await svc.startSpecGeneration(member, projectId);
    await drain();
    const run = await runOf(runId);
    expect(run.status).toBe("succeeded");
    expect(run.result!.documentId).not.toBe(documentId);
    const specs = await import("@/modules/specs/service");
    const old = await specs.loadSpec(member, documentId);
    expect(old.blocks.some((b) => b.type === "paragraph" && b.content.some((c) => c.text.startsWith("Luis edited")))).toBe(true);
  });
});

describe("Build Blueprint (ENG-10)", () => {
  it("writes a versioned one-page Blueprint; edits create new versions", async () => {
    const svc = await import("@/modules/generation/service");
    expect(await failure(svc.startBlueprint(outsider, projectId))).toMatch(/NOT_FOUND/);
    await svc.startBlueprint(member, projectId);
    await drain();
    const bp = await svc.getBlueprint(member, projectId);
    expect(bp.current!.version).toBe(1);
    expect(bp.current!.blocks.some((b) => b.type === "callout")).toBe(true);
    await svc.saveBlueprintEdit(member, projectId, { ...bp.current!.data, nextStep: `${bp.current!.data.nextStep} Edited.` }, "Tightened");
    const v2 = await svc.getBlueprint(member, projectId);
    expect(v2.versions.map((v) => v.version)).toEqual([2, 1]);
    expect(await failure(svc.saveBlueprintEdit(member, projectId, { headline: "x" }, ""))).toMatch(/incomplete/);
  });
});
