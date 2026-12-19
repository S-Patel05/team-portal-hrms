/**
 * Engine-specs integration tests on a throwaway Postgres database (port 5433), seeded with the
 * real roster and the brand kit, with the fake provider replaying the Bluewater fixtures:
 *
 *  - ENG-10: every Build Blueprint version is issued into the project's Blueprint document
 *    (kind "blueprint", DOC-BP-*): locked in the spec editor, out of the Specifications lists,
 *    exported as a one-page client PDF and a Word copy, shared through a pinned share link, with
 *    the fixed disclaimer and the author's WORK name.
 *  - step cache: a re-run with unchanged inputs makes no AI call and writes no new version.
 *  - wording repair: one bounded repair call removes a banned phrase before the version is
 *    saved; a repair that does not take leaves the phrase (lint finds it); a budget stop skips it.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import type { Actor } from "@/platform/authz/actor";
import type { SeedContext } from "@/platform/seed-types";
import type { AiProvider, GenerateRequest, GenerateResult } from "@/modules/ai/providers/types";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);

let t: TestDb;
let dbmod: typeof import("@/platform/db/client");
let ravi: Actor; // EMP-002, legal name Rohan Mehta, works as "Ravi M" (Super Admin)
let manager: Actor; // EMP-003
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

async function drain(max = 300) {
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

async function run(runId: string) {
  const { engineRuns, engineSteps } = await import("@/modules/engine/schema");
  const [r] = await dbmod.db.select().from(engineRuns).where(eq(engineRuns.id, runId));
  const steps = await dbmod.db.select().from(engineSteps).where(eq(engineSteps.runId, runId));
  return { ...r, steps };
}

async function usageFor(runId: string) {
  const { aiUsageEvents } = await import("@/modules/ai/schema");
  return dbmod.db.select().from(aiUsageEvents).where(eq(aiUsageEvents.runId, runId));
}

/** Wraps the fake provider: `edit` may rewrite the first (non-repair) answer of a step. */
class ScriptedProvider implements AiProvider {
  readonly id = "fake" as const;
  constructor(
    private readonly inner: AiProvider,
    private readonly script: { first?: (text: string, req: GenerateRequest) => string; repair?: (text: string) => string },
  ) {}
  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const r = await this.inner.generate(req);
    const isRepair = req.messages.length > 1;
    const edit = isRepair ? this.script.repair : this.script.first;
    return edit ? { ...r, text: edit(r.text, req) } : r;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  process.env.KW_PROCESS = "worker";
  process.env.AI_PROVIDER = "fake";
  process.env.CHROME_PATH = CHROME;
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
  for (const s of moduleSeeds) if (s && ["identity", "org", "settings", "ai", "brandkit"].includes(s.name)) await s.run(ctx);
  const { actorFor } = await import("../helpers/fixtures");
  ravi = await actorFor(ctx.employeeIdByCode.get("EMP-002")!);
  manager = await actorFor(ctx.employeeIdByCode.get("EMP-003")!);

  const clients = await import("@/modules/clients/service");
  const { BLUEWATER_PROJECT: P, BLUEWATER_DIGESTS } = await import("@/modules/generation/fixtures/bluewater");
  const { BLUEWATER_SOURCE_TEXT } = await import("@/modules/generation/fixtures/bluewater/sources");
  const c = await clients.createClient(manager, { name: P.client.name, industry: P.client.industry, contact: { name: "Dana Ruiz" } });
  projectId = (await clients.createProject(manager, { clientId: c.id, name: P.project.name, code: P.project.code, type: "new_build", ownerId: manager.employeeId, memberIds: [ravi.employeeId] })).id;
  const { engineSources } = await import("@/modules/engine/schema");
  for (const s of P.sources) {
    const text = BLUEWATER_SOURCE_TEXT[s.file];
    await dbmod.db.insert(engineSources).values({ id: s.id, projectId, kind: "text", title: s.title, contentType: "text/plain", sizeBytes: text.length, status: "ready", extractedText: text, digest: BLUEWATER_DIGESTS[s.id] as never, digestModel: "fixture", addedBy: ravi.employeeId });
  }
  const gen = await import("@/modules/generation/service");
  await gen.startElicitation(ravi, projectId);
  await drain();
}, 240_000);

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  if (hasChrome) await (await import("@/modules/render/service")).closeRenderer();
  delete process.env.KW_PROCESS;
  await t?.drop();
});

describe("Build Blueprint as a first-class document (ENG-10)", () => {
  let documentId: string;
  let v1VersionId: string;

  it("issues each version into the project's Blueprint document, credited to the author's work name", async () => {
    const gen = await import("@/modules/generation/service");
    const { runId } = await gen.startBlueprint(ravi, projectId);
    await drain();
    expect((await run(runId)).status).toBe("succeeded");
    const bp = await gen.getBlueprint(ravi, projectId);
    expect(bp.document?.documentNumber).toMatch(/^DOC-BP-[A-Z0-9]+$/);
    expect(bp.current?.specVersionId).toBeTruthy();
    expect(bp.current?.issuedLabel).toBe("Baseline 1 · v1");
    expect(bp.current?.createdByName).toBe("Ravi M");
    documentId = bp.document!.id;
    v1VersionId = bp.current!.specVersionId!;

    const specs = await import("@/modules/specs/service");
    const loaded = await specs.loadSpec(ravi, documentId);
    expect(loaded.document.kind).toBe("blueprint");
    expect(loaded.draft.editable).toBe(false);
    expect(loaded.capabilities.canEdit).toBe(false);
    expect(loaded.capabilities.canRequestChange).toBe(false);
    expect(loaded.blocks.some((b) => b.type === "callout" && b.content.map((c) => c.text).join("").includes("It is not a technical specification, prototype, or fixed quote"))).toBe(true);
    // nobody edits the body in the spec editor, and it is not baselined from there either
    expect(loaded.draft.lockReason).toMatch(/Blueprint tab/);
    expect(await failure(specs.saveDraft(ravi, documentId, { rev: loaded.draft.rev, blocks: loaded.blocks }))).toMatch(/FORBIDDEN|Blueprint tab/);
    expect(await failure(specs.raiseChangeRequest(ravi, documentId, { title: "x", whatChanged: "x", why: "x", requestedBySource: "client", requestedByName: "x", scopeImpact: "minor", timelineImpactDays: 0, hasPriceImpact: false }))).toMatch(/Blueprint tab/);
    // the Specifications lists show requirements specifications only
    const listed = await specs.listDocuments(ravi, { projectId, kinds: specs.SPEC_LIST_KINDS });
    expect(listed.map((d) => d.id)).not.toContain(documentId);
    expect((await specs.listDocuments(ravi, { projectId })).map((d) => d.id)).toContain(documentId);
  });

  it("exports like other documents: a client copy with the disclaimer, DOC-BP number and work-name author", async () => {
    const exportsSvc = await import("@/modules/exports/service");
    const docs = await exportsSvc.exportableDocuments(ravi, projectId);
    const doc = docs.find((d) => d.id === documentId)!;
    expect(doc.kind).toBe("blueprint");
    expect(doc.currentBaselineLabel).toBe("Baseline 1 · v1");
    const { loadExportSource } = await import("@/modules/exports/source");
    const src = await loadExportSource(ravi, documentId, v1VersionId, "client");
    expect(src.meta.kind).toBe("blueprint");
    expect(src.meta.documentNumber).toMatch(/^DOC-BP-/);
    expect(src.meta.preparedBy.name).toBe("Ravi M");
    expect(JSON.stringify(src)).not.toContain("Rohan Mehta");
    expect(await failure(exportsSvc.requestExport(ravi, { documentId, versionRef: v1VersionId, format: "pdf", audience: "client_priced" }))).toMatch(/commercial terms|share-pricing/);

    const render = await import("@/modules/exports/render");
    const docx = await exportsSvc.requestExport(ravi, { documentId, versionRef: v1VersionId, format: "docx", audience: "client" });
    await render.renderArtifact(docx.artifactId);
    const { exportArtifacts } = await import("@/modules/exports/schema");
    const [d] = await dbmod.db.select().from(exportArtifacts).where(eq(exportArtifacts.id, docx.artifactId));
    expect(d.status).toBe("ready");
    expect(d.documentKind).toBe("blueprint");
    expect(d.checks).toMatchObject({ onePage: true });
    if (hasChrome) {
      const pdf = await exportsSvc.requestExport(ravi, { documentId, versionRef: v1VersionId, format: "pdf", audience: "client" });
      await render.renderArtifact(pdf.artifactId);
      const [p] = await dbmod.db.select().from(exportArtifacts).where(eq(exportArtifacts.id, pdf.artifactId));
      expect(p.error).toBeNull();
      expect(p.status).toBe("ready");
      expect(p.pages).toBe(1);
      expect(p.pageSize).toBe("letter");
      expect(p.checks).toMatchObject({ onePage: true, pageSize: "US Letter" });
    }
  }, 120_000);

  it("is shared through a share link pinned to an issued version", async () => {
    const shareSvc = await import("@/modules/share/service");
    const pub = await import("@/modules/share/public");
    const r = await shareSvc.createShareLink(ravi, { documentId, versionId: v1VersionId, audience: "client", expiresInDays: 14, recipientEmail: "dana@bluewater.example" });
    const open = await pub.openShareLink(r.token);
    expect(open.ok).toBe(true);
    if (!open.ok) return;
    const view = await pub.publicShareView(open.link, null);
    expect(view.snapshot.meta.kind).toBe("blueprint");
    expect(view.snapshot.meta.documentNumber).toMatch(/^DOC-BP-/);
    expect(JSON.stringify(view.snapshot.blocks)).toContain("not a technical specification, prototype, or fixed quote");
    expect(JSON.stringify(view)).not.toContain("Rohan Mehta");
  });

  it("versions: an edit is the next issued version, the old one is superseded but still exportable", async () => {
    const gen = await import("@/modules/generation/service");
    const bp = await gen.getBlueprint(ravi, projectId);
    const saved = await gen.saveBlueprintEdit(ravi, projectId, { ...bp.current!.data, nextStep: `${bp.current!.data.nextStep} We confirm the date with Dana.` }, "Next step after the call");
    expect(saved).toEqual({ version: 2, created: true });
    const again = await gen.saveBlueprintEdit(ravi, projectId, (await gen.getBlueprint(ravi, projectId)).current!.data, "No change");
    expect(again).toEqual({ version: 2, created: false });
    const v2 = await gen.getBlueprint(ravi, projectId);
    expect(v2.versions.map((v) => [v.version, v.issuedLabel])).toEqual([
      [2, "Baseline 2 · v2"],
      [1, "Baseline 1 · v1"],
    ]);
    const specs = await import("@/modules/specs/service");
    const versions = await specs.listVersions(ravi, documentId);
    expect(versions.find((v) => v.id === v1VersionId)?.state).toBe("superseded");
    const { loadExportSource } = await import("@/modules/exports/source");
    expect((await loadExportSource(ravi, documentId, v1VersionId, "client")).meta.versionState).toBe("superseded");
  });
});

describe("step cache: re-runs never pay twice (inputs hash + prompt version + model)", () => {
  it("a Blueprint re-run with unchanged inputs makes no AI call", async () => {
    const gen = await import("@/modules/generation/service");
    const { genStepCache } = await import("@/modules/generation/schema");
    const before = await gen.getBlueprint(ravi, projectId);
    const { runId } = await gen.startBlueprint(ravi, projectId);
    await drain();
    const r = await run(runId);
    expect(r.status).toBe("succeeded");
    expect(await usageFor(runId)).toHaveLength(0);
    expect(r.spentMicros).toBe(0);
    const out = r.steps.find((s) => s.stepKey === "blueprint")!.output as Record<string, unknown>;
    expect(out.cached).toBe(true);
    // the latest version was an edit, so the reused engine answer is a new version (no cost)
    expect((await gen.getBlueprint(ravi, projectId)).current!.version).toBe(before.current!.version + 1);
    const rows = await dbmod.db.select().from(genStepCache).where(eq(genStepCache.projectId, projectId));
    expect(rows.some((x) => x.stepKind === "blueprint" && x.hits >= 1)).toBe(true);

    // and an immediate second re-run adds nothing at all
    const second = await gen.startBlueprint(ravi, projectId);
    await drain();
    const r2 = await run(second.runId);
    expect(await usageFor(second.runId)).toHaveLength(0);
    expect((r2.steps[0].output as Record<string, unknown>).newVersion).toBe(false);
  });

  it("a changed input (team notes) is a new key and a paid call", async () => {
    const gen = await import("@/modules/generation/service");
    await gen.saveTeamNotes(ravi, projectId, "Dana prefers one weekly report per owner.");
    const { runId } = await gen.startBlueprint(ravi, projectId);
    await drain();
    expect((await usageFor(runId)).length).toBe(1);
  });
});

describe("house-voice wording repair (one bounded call before a finding)", () => {
  async function withProvider(script: ConstructorParameters<typeof ScriptedProvider>[1], fn: () => Promise<void>) {
    const { setFakeProviderForTests } = await import("@/modules/ai/client");
    const { FakeProvider } = await import("@/modules/ai/providers/fake");
    setFakeProviderForTests(new ScriptedProvider(new FakeProvider({ chunkDelayMs: 0 }), script));
    try {
      await fn();
    } finally {
      setFakeProviderForTests(new FakeProvider({ chunkDelayMs: 0 }));
    }
  }
  const seamless = (text: string) => {
    const d = JSON.parse(text);
    d.connect.text = `${d.connect.text} Data flows seamlessly between the dock and the office.`;
    return JSON.stringify(d);
  };

  it("rewords a banned phrase with one extra call, before the version is saved", async () => {
    const gen = await import("@/modules/generation/service");
    await gen.saveTeamNotes(ravi, projectId, "Repair check 1.");
    let runId = "";
    await withProvider({ first: seamless }, async () => {
      runId = (await gen.startBlueprint(ravi, projectId)).runId;
      await drain();
    });
    const r = await run(runId);
    expect(r.status).toBe("succeeded");
    expect(await usageFor(runId)).toHaveLength(2); // the call and one repair, nothing more
    expect((r.steps[0].output as Record<string, unknown>).repaired).toBe("fixed");
    const bp = await gen.getBlueprint(ravi, projectId);
    expect(bp.current!.data.connect.text).not.toMatch(/seamless/i);
    expect(bp.current!.data.connect.text).toMatch(/reliably/);
  });

  it("keeps the original when the repair does not take, so lint still reports the phrase", async () => {
    const gen = await import("@/modules/generation/service");
    await gen.saveTeamNotes(ravi, projectId, "Repair check 2.");
    let runId = "";
    await withProvider({ first: seamless, repair: (text) => seamless(JSON.stringify({ ...JSON.parse(text), connect: { ...JSON.parse(text).connect, text: JSON.parse(text).connect.text.replace(/ Data flows reliably.*$/, "") } })) }, async () => {
      runId = (await gen.startBlueprint(ravi, projectId)).runId;
      await drain();
    });
    const r = await run(runId);
    expect(await usageFor(runId)).toHaveLength(2); // bounded: never a second repair
    expect((r.steps[0].output as Record<string, unknown>).repaired).toBe("partial");
    const { wordingHits } = await import("@/modules/generation/model/wording");
    const { HOUSE_LEXICON } = await import("@/modules/generation/model/lexicon");
    expect(wordingHits((await gen.getBlueprint(ravi, projectId)).current!.data, HOUSE_LEXICON)).toContain("seamlessly");
  });

  it("skips the repair when the budget has no room for it, and never fails the step", async () => {
    const { repairWording } = await import("@/modules/generation/server/pipeline");
    const { BudgetStopError } = await import("@/modules/ai/client");
    const notes: string[] = [];
    const ctx = {
      run: { id: "00000000-0000-7000-8000-000000000001" },
      step: { stepKey: "blueprint", attempt: 1 },
      signal: new AbortController().signal,
      note: async (t: string) => void notes.push(t),
      ai: async () => {
        throw new BudgetStopError("run_cap", "This run reached its cost cap and stopped before the next AI call.");
      },
    } as never;
    const data = { text: "Data flows seamlessly." };
    const req = { system: [], messages: [{ role: "user" as const, content: "x" }] };
    const r = await repairWording(ctx, "blueprint", req, JSON.stringify(data), data, ["seamlessly"], () => data, "Writing the Blueprint", "");
    expect(r).toEqual({ data, status: "skipped_budget", costMicros: 0 });
    expect(notes.some((n) => /no budget left/.test(n))).toBe(true);
  });
});
