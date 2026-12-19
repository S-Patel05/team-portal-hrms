import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { SeedModule } from "@/platform/seed-types";
import type { Db } from "@/platform/db/client";
import { clientContacts, clients, projectMembers, projects } from "@/modules/clients/schema";
import { employees } from "@/modules/org/schema";
import { engineRunEvents, engineRuns, engineSources, engineSteps, type SourceDigest } from "@/modules/engine/schema";
import type { RunKind, StepContext } from "@/modules/engine/kinds/registry";
import { callAi, setFakeProviderForTests } from "@/modules/ai/client";
import { FakeProvider } from "@/modules/ai/providers/fake";
import { getBudgetSettings } from "@/modules/ai/settings";
import { genProjectState, genQuestions, genSuggestions, genUnderstandings, type ConfirmedModule } from "./schema";
import { BLUEWATER_DIGESTS, BLUEWATER_PROJECT } from "./fixtures/bluewater";
import { BLUEWATER_SOURCE_TEXT } from "./fixtures/bluewater/sources";

/**
 * Generation demo data. Owner: GENERATION. Idempotent per project.
 *
 *  - Bluewater Yacht Services (BWY-01): the full pipeline, replayed from the fixtures with
 *    the fake provider through the REAL run kinds (understanding, round-1 questions,
 *    recorded answers, confirmed modules, Build Blueprint, generated house-outline spec with
 *    keys + provenance + traceability, consistency and blind-reader findings, and a section
 *    rewrite suggestion waiting for a decision).
 *  - Harborview Insurance Group (HVI-LEADS): one elicitation round from its own digests
 *    (heuristic stand-in), so the register shows open questions to answer.
 *  - Coral Key Marine (CKM-CREW) is left untouched to try the flow from scratch.
 */

interface InlineStep {
  key: string;
  label: string;
  parents?: string[];
  input?: Record<string, unknown>;
}

/** Execute a run kind inline (seed only), recording the run, its steps, events and AI usage like the worker does. */
async function runInline(db: Db, kind: RunKind, args: { projectId: string; title: string; requestedBy: string; input: Record<string, unknown>; steps: InlineStep[]; at: Date }) {
  const budget = await getBudgetSettings();
  const [run] = await db
    .insert(engineRuns)
    .values({ projectId: args.projectId, kind: kind.kind, title: args.title, status: "running", requestedBy: args.requestedBy, input: args.input, capMicros: budget.perRunCapMicros, startedAt: args.at, createdAt: args.at, updatedAt: args.at })
    .returning();
  await db.insert(engineSteps).values(args.steps.map((s, i) => ({ runId: run.id, stepKey: s.key, label: s.label, parentKeys: s.parents ?? [], position: i, input: s.input ?? {} })));
  const ev = async (type: string, payload: Record<string, unknown>, offset: number) => {
    await db.insert(engineRunEvents).values({ runId: run.id, type, payload, createdAt: new Date(args.at.getTime() + offset) });
  };
  await ev("run.queued", { title: run.title, steps: args.steps.map((s) => ({ key: s.key, label: s.label })) }, 0);
  await ev("run.started", {}, 400);
  const [project] = await db.select().from(projects).where(eq(projects.id, args.projectId));
  const outputs: Record<string, Record<string, unknown> | null> = {};
  let spent = 0;
  let t = 1_000;
  for (const s of args.steps) {
    const [step] = await db.select().from(engineSteps).where(and(eq(engineSteps.runId, run.id), eq(engineSteps.stepKey, s.key)));
    const ctx: StepContext = {
      run,
      step,
      project,
      signal: new AbortController().signal,
      outputs,
      delta: () => undefined,
      note: async () => undefined,
      ai: async (taskKey, req) => {
        const r = await callAi({ taskKey, projectId: args.projectId, runId: run.id, stepKey: s.key, employeeId: args.requestedBy, run: { capMicros: 0, spentMicros: async () => spent } }, req);
        spent += r.costMicros;
        return r;
      },
    };
    await ev("step.started", { stepKey: s.key, label: s.label, attempt: 1 }, t);
    const out = await kind.execute(s.key, ctx);
    t += 6_000 + (JSON.stringify(out).length % 9_000);
    outputs[s.key] = out;
    await db
      .update(engineSteps)
      .set({ status: "succeeded", output: out, attempt: 1, startedAt: new Date(args.at.getTime() + t - 6_000), finishedAt: new Date(args.at.getTime() + t) })
      .where(eq(engineSteps.id, step.id));
    await ev("step.succeeded", { stepKey: s.key, label: s.label }, t);
  }
  const result = kind.onSucceeded ? await db.transaction(async (tx) => (await kind.onSucceeded!(tx, run, outputs)) ?? undefined) : undefined;
  await db
    .update(engineRuns)
    .set({ status: "succeeded", progress: 100, spentMicros: spent, finishedAt: new Date(args.at.getTime() + t + 500), currentStep: null, ...(result ? { result } : {}) })
    .where(eq(engineRuns.id, run.id));
  await ev("run.succeeded", {}, t + 500);
  return { runId: run.id, outputs };
}

export const seed: SeedModule | null = {
  name: "generation",
  async run({ db, employeeIdByCode, log }) {
    const code = (c: string) => employeeIdByCode.get(c)!;
    // Load the run kinds lazily (they pull in the SPECS service and the AI client).
    const { elicitKind, blueprintKind, specKind, rewriteKind } = await import("./server/kinds");
    const { AI_SECTION_KEYS, HOUSE_OUTLINE } = await import("./model/schemas");
    const svc = await import("./service");
    const specs = await import("@/modules/specs/service");
    const { rangeHashes, sectionRange } = await import("./model/assemble");
    const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
    setFakeProviderForTests(new FakeProvider({ chunkDelayMs: 0 }));
    try {
      await seedBluewater();
      await seedGsc();
    } finally {
      setFakeProviderForTests(null);
    }

    async function seedBluewater() {
      const P = BLUEWATER_PROJECT;
      const [existing] = await db.select({ id: projects.id }).from(projects).where(eq(projects.code, P.project.code)).limit(1);
      if (existing) {
        const [u] = await db.select({ id: genUnderstandings.id }).from(genUnderstandings).where(eq(genUnderstandings.projectId, existing.id)).limit(1);
        if (u) {
          log("generation: Bluewater demo already present");
          return;
        }
      }
      const morgan = code("EMP-001");
      const tobias = code("EMP-003");
      const aisha = code("EMP-011");
      let [client] = await db.select().from(clients).where(eq(clients.name, P.client.name)).limit(1);
      if (!client) {
        [client] = await db
          .insert(clients)
          .values({
            name: P.client.name,
            industry: P.client.industry,
            website: "https://bluewateryachtservices.example",
            location: "Fort Lauderdale, FL",
            status: "active",
            notes: "Yacht management and repair company (about 60 managed yachts, 14 technicians). Build Blueprint session with Dana and Luis on 10 November 2026.",
            accountOwnerId: morgan,
            createdBy: morgan,
          })
          .returning();
        await db.insert(clientContacts).values([
          { clientId: client.id, name: "Dana Ruiz", title: "Owner", email: "dana@bluewateryachtservices.example", isPrimary: true },
          { clientId: client.id, name: "Luis Ortega", title: "Operations Manager", email: "luis@bluewateryachtservices.example" },
        ]);
      }
      const projectId = P.project.id;
      if (!existing) {
        await db.insert(projects).values({ id: projectId, clientId: client.id, name: P.project.name, code: P.project.code, type: "new_build", status: "specification", deadline: P.project.deadline, ownerId: tobias, summary: P.project.summary, createdBy: tobias });
        await db.insert(projectMembers).values([
          { projectId, employeeId: tobias, role: "owner" as const, addedBy: tobias },
          ...["EMP-011", "EMP-004", "EMP-002", "EMP-007"].map((c) => ({ projectId, employeeId: code(c), role: "member" as const, addedBy: tobias })),
        ]);
      }
      const digests = BLUEWATER_DIGESTS as Record<string, SourceDigest>;
      for (const [i, s] of P.sources.entries()) {
        const [has] = await db.select({ id: engineSources.id }).from(engineSources).where(eq(engineSources.id, s.id));
        if (has) continue;
        const text = BLUEWATER_SOURCE_TEXT[s.file];
        const at = new Date(`${s.addedOn}T15:${10 + i * 7}:00Z`);
        await db.insert(engineSources).values({
          id: s.id,
          projectId,
          kind: "text",
          title: s.title,
          contentType: "text/plain",
          sizeBytes: Buffer.byteLength(text),
          sha256: createHash("sha256").update(text).digest("hex"),
          status: "ready",
          extractedText: text,
          extraction: { method: s.kind === "file" ? "uploaded-text" : "pasted-text", characters: text.length, words: text.split(/\s+/).length, flags: s.key === "S3" ? ["instruction-like text"] : [] },
          digest: digests[s.id],
          digestModel: "claude-opus-5-5 (simulated)",
          addedBy: i === 0 ? morgan : aisha,
          createdAt: at,
          updatedAt: at,
        });
      }
      await db.insert(genProjectState).values({ projectId, teamNotes: P.teamNotes }).onConflictDoUpdate({ target: genProjectState.projectId, set: { teamNotes: P.teamNotes } });

      // 1. Elicitation round 1: understanding + clarifying questions.
      const day = (d: number, h = 14) => new Date(Date.UTC(2026, 10, d, h, 5));
      await runInline(db, elicitKind, {
        projectId,
        title: `Analysis round 1 for ${P.project.name}`,
        requestedBy: aisha,
        input: { sourceIds: P.sources.map((s) => s.id) },
        steps: [
          { key: "understand", label: "Build the structured understanding and trace it to sources" },
          { key: "questions", label: "Score ambiguity and pick clarifying questions", parents: ["understand"] },
        ],
        at: day(13),
      });

      // 2. Answers recorded after the follow-up call (one relayed by the team, one left open).
      const aishaActor = (await loadActorForEmployee(aisha, { userId: null, sessionId: null }))!;
      const qs = await db.select().from(genQuestions).where(eq(genQuestions.projectId, projectId)).orderBy(asc(genQuestions.number));
      // Team answers name the Example Co person (by employee, so the work name is resolved at read time).
      const teamMember = async (name: string) => (await db.select({ id: employees.id }).from(employees).where(eq(employees.displayName, name)).limit(1))[0]?.id ?? null;
      for (const a of P.answers) {
        const q = qs.find((x) => x.topicKey === a.topicKey);
        if (!q) continue;
        const kind = a.answeredBy.kind as "client" | "team";
        await svc.answerQuestion(aishaActor, q.id, {
          answer: a.answer,
          answeredByKind: kind,
          answeredByName: kind === "client" ? a.answeredBy.name : "",
          answeredByEmployeeId: kind === "team" ? await teamMember(a.answeredBy.name) : null,
          channel: a.channel,
        });
      }

      // 3. Modules confirmed by Morgan after the Blueprint session.
      const morganActor = (await loadActorForEmployee(morgan, { userId: null, sessionId: null }))!;
      await svc.confirmModules(
        morganActor,
        projectId,
        P.confirmedModules.map((m) => ({ code: m.code, name: m.name, classification: m.classification as ConfirmedModule["classification"], purpose: "" })),
      );

      // 4. Build Blueprint.
      await runInline(db, blueprintKind, { projectId, title: `Build Blueprint for ${P.project.name}`, requestedBy: morgan, input: {}, steps: [{ key: "blueprint", label: "Write the one-page Build Blueprint" }], at: day(19, 13) });

      // 5. Generated specification with review passes.
      const mods = P.confirmedModules;
      const sections = AI_SECTION_KEYS.map((k) => ({ key: `section:${k}`, label: `Write: ${HOUSE_OUTLINE.find((h) => h.key === k)?.title ?? k}`, parents: ["outline"] }));
      const modules = mods.map((m) => ({ key: `module:${m.code}`, label: `Write module: ${m.name} (${m.code})`, parents: ["outline"] }));
      const blind = mods.map((m) => ({ key: `review:blind:${m.code}`, label: `Blind reader: ${m.name}`, parents: ["assemble"] }));
      await runInline(db, specKind, {
        projectId,
        title: `Specification for ${P.project.name}`,
        requestedBy: tobias,
        input: { modules: mods.map((m) => m.code) },
        steps: [
          { key: "outline", label: "Plan the house outline" },
          ...sections,
          ...modules,
          { key: "assemble", label: "Assemble, verify quotes and allocate requirement keys", parents: [...sections, ...modules].map((s) => s.key) },
          { key: "review:consistency", label: "Consistency pass", parents: ["assemble"] },
          ...blind,
          { key: "findings", label: "Record findings and score the draft", parents: ["review:consistency", ...blind.map((s) => s.key)] },
        ],
        at: day(20, 10),
      });

      // 6. A section rewrite waiting for a decision (SPEC-05), requested by Morgan as in the fixture.
      const [state] = await db.select().from(genProjectState).where(eq(genProjectState.projectId, projectId));
      const remHeading = Object.entries(state?.moduleHeadings ?? {}).find(([, c]) => c === "REM")?.[0];
      const req = (P as { rewriteRequest?: { instruction: string; actor?: string } }).rewriteRequest;
      if (state?.specDocumentId && remHeading && req) {
        const requester = (req.actor && (await teamMember(req.actor))) || morgan;
        const requesterActor = (await loadActorForEmployee(requester, { userId: null, sessionId: null }))!;
        const loaded = await specs.loadSpec(requesterActor, state.specDocumentId);
        const r = sectionRange(loaded.blocks, remHeading);
        const section = loaded.blocks.slice(r.start, r.end);
        const head = section[0] as Extract<(typeof section)[number], { type: "heading" }>;
        const [s] = await db
          .insert(genSuggestions)
          .values({ projectId, documentId: state.specDocumentId, headingId: remHeading, sectionTitle: head.text, sectionKey: "module:REM", instruction: req.instruction, baseHashes: rangeHashes(section), baseBlocks: section, requestedBy: requester })
          .returning();
        const suggestionId = s.id;
        const { runId } = await runInline(db, rewriteKind, { projectId, title: `Rewrite “${s.sectionTitle}”`, requestedBy: requester, input: { suggestionId, documentId: state.specDocumentId }, steps: [{ key: "rewrite", label: `Rewrite ${s.sectionTitle} as a suggestion` }], at: day(21, 9) });
        await db.update(genSuggestions).set({ runId }).where(eq(genSuggestions.id, suggestionId));
      }
      log(`generation: Bluewater (BWY-01) elicitation, ${P.answers.length} answers, blueprint, generated spec with findings and a rewrite suggestion`);
    }

    async function seedGsc() {
      const [hvi] = await db.select().from(projects).where(eq(projects.code, "HVI-LEADS")).limit(1);
      if (!hvi) return;
      const [u] = await db.select({ id: genUnderstandings.id }).from(genUnderstandings).where(eq(genUnderstandings.projectId, hvi.id)).limit(1);
      if (u) return;
      const [src] = await db.select({ id: engineSources.id }).from(engineSources).where(eq(engineSources.projectId, hvi.id)).limit(1);
      if (!src) return;
      await runInline(db, elicitKind, {
        projectId: hvi.id,
        title: `Analysis round 1 for ${hvi.name}`,
        requestedBy: code("EMP-011"),
        input: {},
        steps: [
          { key: "understand", label: "Build the structured understanding and trace it to sources" },
          { key: "questions", label: "Score ambiguity and pick clarifying questions", parents: ["understand"] },
        ],
        at: new Date(Date.now() - 20 * 3_600_000),
      });
      log("generation: HVI-LEADS elicitation round 1 (from its own digests)");
    }
  },
};
