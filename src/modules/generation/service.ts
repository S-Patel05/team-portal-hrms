import "server-only";

/**
 * Module "generation" service (Actor-first DAL). Every exported function takes `actor`
 * first, authorizes through the project (`assertProjectAccess`, which applies
 * `projects.read` / `engine.run` / `projects.manage` scopes) and, for spec writes, through
 * the SPECS service's own capability checks. Sensitive writes are audited.
 * Owner: GENERATION.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { assertWritable, can } from "@/platform/authz/policy";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { publish } from "@/platform/realtime/publish";
import { employees } from "@/modules/org/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import { clients } from "@/modules/clients/schema";
import { engineRuns, engineSources } from "@/modules/engine/schema";
import { createRun, projectChannel } from "@/modules/engine/runs";
import * as specs from "@/modules/specs/service";
import { isRequirementLike, outlineOf, type Block } from "@/modules/specs/model/blocks";
import { blockText } from "@/modules/specs/model/text";
import { diffBlocks } from "@/modules/specs/model/diff";
import { genBlueprints, genFindings, genProjectState, genQuestions, genScores, genSuggestions, genUnderstandings, type ConfirmedModule, type QuestionRow, type SuggestionRow } from "./schema";
import { AI_SECTION_KEYS, BlueprintSchema, HOUSE_OUTLINE, type BlueprintOutput } from "./model/schemas";
import { evaluateExtendedGates, scoreSpec, scoreUnderstanding, type BlindFinding, type ConflictFinding } from "./model/scoring";
import { blueprintBlocks, blueprintBudget, fillTraces, rangeHashes, sectionRange } from "./model/assemble";
import { insertGeneratedQuestions } from "./server/pipeline";
import { evidenceOkMap } from "./model/understanding";
import { HOUSE_LEXICON } from "./model/lexicon";
import { pullSpecAnswers } from "./server/register-sync";
import { applySuggestion, blockFingerprint, describeSuggestion, humanEditedIds } from "./model/merge";
import type { BlueprintDTO, ElicitationDTO, FindingDTO, QuestionDTO, RunDTO, SpecAssistDTO, SuggestionDTO } from "./model/dto";
import { loadBundle, questionRef, registerForScore, type ProjectBundle } from "./server/context";
import { estimateFor } from "./server/estimate";
import { ensureLatestBlueprintIssued, saveBlueprintVersion } from "./server/blueprint-store";
import { blueprintDocumentFor } from "@/modules/specs/blueprint-docs";
import { specVersions } from "@/modules/specs/schema";
import { versionWithBaseline } from "@/modules/specs/model/labels";
import { documentNumberFor } from "@/modules/exports/model";
import { GEN_KINDS } from "./server/kind-names";
import { assertTeamTextClean } from "@/modules/ai/egress";
import { moduleCodesFor, sectionKeyFor } from "./server/review-helpers";

const GEN_KIND_LIST = Object.values(GEN_KINDS);

async function namesOf(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!list.length) return new Map();
  const rows = await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function runsFor(projectId: string, kinds: readonly string[], limit = 12): Promise<RunDTO[]> {
  const rows = await db
    .select({
      id: engineRuns.id,
      kind: engineRuns.kind,
      title: engineRuns.title,
      status: engineRuns.status,
      progress: engineRuns.progress,
      currentStep: engineRuns.currentStep,
      createdAt: engineRuns.createdAt,
      finishedAt: engineRuns.finishedAt,
      error: engineRuns.error,
      input: engineRuns.input,
      requestedByName: employees.displayName,
    })
    .from(engineRuns)
    .leftJoin(employees, eq(employees.id, engineRuns.requestedBy))
    .where(and(eq(engineRuns.projectId, projectId), inArray(engineRuns.kind, [...kinds])))
    .orderBy(desc(engineRuns.createdAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    status: r.status,
    progress: r.progress,
    currentStep: r.currentStep,
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    error: r.error,
    requestedByName: r.requestedByName,
    documentId: typeof r.input.documentId === "string" ? r.input.documentId : null,
  }));
}

const isActive = (r: RunDTO) => r.status === "queued" || r.status === "running";

async function assertNoActive(projectId: string, kinds: string[], what: string) {
  const [active] = await db
    .select({ id: engineRuns.id })
    .from(engineRuns)
    .where(and(eq(engineRuns.projectId, projectId), inArray(engineRuns.kind, kinds), inArray(engineRuns.status, ["queued", "running"])))
    .limit(1);
  if (active) throw new DomainError(`${what} is already running for this project. Wait for it to finish or cancel it from Runs.`);
}

async function changed(projectId: string, what: string) {
  await publish(db, projectChannel(projectId), { type: "generation.changed", what });
}

function toQuestionDTO(q: QuestionRow, names: Map<string, string>): QuestionDTO {
  return {
    id: q.id,
    ref: questionRef(q),
    topicKey: q.topicKey,
    area: q.area,
    text: q.text,
    whyItMatters: q.whyItMatters,
    blocking: q.blocking,
    answerFormat: q.answerFormat,
    options: q.options,
    defaultAssumption: q.defaultAssumption,
    resolves: q.resolves,
    priorityScore: q.priorityScore,
    round: q.round,
    origin: q.origin,
    status: q.status,
    answer: q.answer,
    answeredByKind: q.answeredByKind ?? null,
    answeredByName: q.answeredByName ?? null,
    answerChannel: q.answerChannel ?? null,
    answeredAt: q.answeredAt?.toISOString() ?? null,
    recordedByName: q.recordedBy ? (names.get(q.recordedBy) ?? null) : null,
    dismissReason: q.dismissReason ?? null,
    createdAt: q.createdAt.toISOString(),
  };
}

function liveUnderstandingScore(b: ProjectBundle) {
  if (!b.understanding) return null;
  return scoreUnderstanding({ understanding: b.understanding.data, register: registerForScore(b.questions), evidenceOk: evidenceOkMap(b.understanding.verification) });
}

// ================================================================== reads

export async function getElicitation(actor: Actor, projectId: string): Promise<ElicitationDTO> {
  const { project, access } = await assertProjectAccess(actor, projectId, "read");
  if (access.contribute && !actor.readOnly) await pullSpecAnswers(actor, projectId);
  const b = await loadBundle(projectId);
  const [client] = await db.select({ name: clients.name }).from(clients).where(eq(clients.id, project.clientId));
  const [srcCounts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      ready: sql<number>`count(*) filter (where ${engineSources.digest} is not null)::int`,
      processing: sql<number>`count(*) filter (where ${engineSources.status} in ('pending','processing'))::int`,
    })
    .from(engineSources)
    .where(and(eq(engineSources.projectId, projectId), isNull(engineSources.deletedAt)));
  const versions = await db.select({ version: genUnderstandings.version, createdAt: genUnderstandings.createdAt }).from(genUnderstandings).where(eq(genUnderstandings.projectId, projectId)).orderBy(desc(genUnderstandings.version));
  const history = await db.select().from(genScores).where(eq(genScores.projectId, projectId)).orderBy(asc(genScores.createdAt)).limit(200);
  const runs = await runsFor(projectId, GEN_KIND_LIST);
  const names = await namesOf([...b.questions.map((q) => q.recordedBy), b.understanding?.createdBy, b.state?.modulesConfirmedBy]);

  let spec: ElicitationDTO["spec"] = null;
  if (b.state?.specDocumentId) {
    try {
      const loaded = await specs.loadSpec(actor, b.state.specDocumentId);
      spec = {
        documentId: loaded.document.id,
        title: loaded.document.title,
        docCode: loaded.document.docCode,
        baselined: Boolean(loaded.document.currentBaseline),
        generatedAt: b.state.generatedAt?.toISOString() ?? null,
        editedSinceGeneration: loaded.draft.contentHash !== b.state.generatedHash,
        verification: b.state.verification,
      };
    } catch {
      spec = null; // not readable by this actor (specs.read scope) or archived away
    }
  }

  const canRun = access.contribute && !actor.readOnly;
  const modules: ConfirmedModule[] = b.state?.confirmedModules ?? [];
  const [elicit, specEst, blueprint] = await Promise.all([
    estimateFor(b, "elicit"),
    b.understanding ? estimateFor(b, "spec", { modules: modules.length || b.understanding.data.modules.length }) : Promise.resolve(null),
    b.understanding ? estimateFor(b, "blueprint") : Promise.resolve(null),
  ]);
  return {
    project: { id: project.id, name: project.name, code: project.code, clientName: client?.name ?? "" },
    canRun,
    canManage: access.manage,
    sources: { total: srcCounts?.total ?? 0, ready: srcCounts?.ready ?? 0, unread: (srcCounts?.total ?? 0) - (srcCounts?.ready ?? 0), processing: srcCounts?.processing ?? 0 },
    understanding: b.understanding
      ? {
          id: b.understanding.id,
          version: b.understanding.version,
          createdAt: b.understanding.createdAt.toISOString(),
          createdByName: b.understanding.createdBy ? (names.get(b.understanding.createdBy) ?? null) : null,
          model: b.understanding.model,
          promptVersion: b.understanding.promptVersion,
          data: b.understanding.data,
          evidence: b.understanding.evidence,
          checks: b.understanding.verification,
          digestWarnings: b.understanding.digestWarnings,
        }
      : null,
    versions: versions.map((v) => ({ version: v.version, createdAt: v.createdAt.toISOString() })),
    questions: b.questions.map((q) => toQuestionDTO(q, names)),
    score: liveUnderstandingScore(b),
    history: history.map((h) => ({ at: h.createdAt.toISOString(), overall: h.overall, stage: h.stage, reason: h.reason })),
    modules,
    modulesConfirmedAt: b.state?.modulesConfirmedAt?.toISOString() ?? null,
    modulesConfirmedByName: b.state?.modulesConfirmedBy ? (names.get(b.state.modulesConfirmedBy) ?? null) : null,
    teamNotes: b.state?.teamNotes ?? "",
    spec,
    outline: b.state?.outline ?? null,
    runs,
    activeRun: runs.find(isActive) ?? null,
    estimates: { elicit, spec: specEst, blueprint },
  };
}

// ================================================================== elicitation writes (ENG-05/07)

export async function startElicitation(actor: Actor, projectId: string): Promise<{ runId: string }> {
  const { project } = await assertProjectAccess(actor, projectId, "contribute");
  await assertNoActive(projectId, [GEN_KINDS.elicit], "An elicitation round");
  const sources = await db
    .select({ id: engineSources.id, title: engineSources.title, status: engineSources.status, hasDigest: sql<boolean>`${engineSources.digest} is not null` })
    .from(engineSources)
    .where(and(eq(engineSources.projectId, projectId), isNull(engineSources.deletedAt)));
  const usable = sources.filter((s) => s.hasDigest || s.status === "ready");
  if (!usable.length) throw new DomainError("Add at least one source and wait for it to be read before analysing the project.");
  const [{ rounds }] = await db.select({ rounds: sql<number>`coalesce(max(${genQuestions.round}), 0)::int` }).from(genQuestions).where(eq(genQuestions.projectId, projectId));
  const reads = usable.filter((s) => !s.hasDigest).map((s) => ({ key: `read:${s.id}`, label: `Read “${s.title.slice(0, 60)}” (quarantined reader)`, input: { sourceId: s.id } }));
  return db.transaction(async (tx) => {
    const run = await createRun(tx, {
      projectId,
      kind: GEN_KINDS.elicit,
      title: `Analysis round ${rounds + 1} for ${project.name}`,
      requestedBy: actor.employeeId,
      input: { sourceIds: usable.map((s) => s.id) },
      steps: [
        ...reads,
        { key: "understand", label: "Build the structured understanding and trace it to sources", parents: reads.map((r) => r.key) },
        { key: "questions", label: "Score ambiguity and pick clarifying questions", parents: ["understand"] },
      ],
    });
    await audit(actor, "generation.elicitation.start", { type: "engine_run", id: run.id }, { projectId }, { tx });
    return { runId: run.id };
  });
}

const answerInput = z
  .object({
    answer: z.string().trim().min(1, "Write the answer").max(4000),
    answeredByKind: z.enum(["client", "team"]),
    /** Client answers: the client contact's name. Ignored for team answers (resolved from the person). */
    answeredByName: z.string().trim().max(120).default(""),
    /** Team answers: the team member who gave it (defaults to the person recording it). */
    answeredByEmployeeId: z.string().uuid().nullish(),
    channel: z.string().trim().max(200).default(""),
  })
  .superRefine((v, ctx) => {
    if (v.answeredByKind === "client" && !v.answeredByName) ctx.addIssue({ code: "custom", path: ["answeredByName"], message: "Who gave the answer?" });
  });

/**
 * The team member behind a team answer, named by their CURRENT work name (BUILD-CONTRACT
 * §9). Never a typed name: a free-text field invites legal names and goes stale.
 */
async function teamAnswerer(actor: Actor, employeeId: string | null | undefined): Promise<{ id: string; name: string }> {
  const id = employeeId ?? actor.employeeId;
  if (id === actor.employeeId) return { id, name: actor.name };
  const [e] = await db.select({ id: employees.id, name: employees.displayName, status: employees.status }).from(employees).where(eq(employees.id, id));
  if (!e || e.status !== "active") throw new DomainError("Choose an active team member.", { answeredByEmployeeId: ["Not an active team member"] });
  return { id: e.id, name: e.name };
}

async function loadQuestion(actor: Actor, questionId: string, level: "read" | "contribute") {
  const [q] = await db.select().from(genQuestions).where(eq(genQuestions.id, questionId));
  if (!q) throw new NotFoundError("Question not found.");
  await assertProjectAccess(actor, q.projectId, level);
  return q;
}

async function recordScore(actor: Actor, projectId: string, reason: string) {
  const b = await loadBundle(projectId);
  const score = liveUnderstandingScore(b);
  if (score) await db.insert(genScores).values({ projectId, stage: "understanding", overall: score.overall, data: score, reason, createdBy: actor.employeeId });
  return { b, score };
}

/** Mirror an answer into the generated spec's open question (best effort: the spec may be locked by a baseline). */
async function syncToSpec(actor: Actor, b: ProjectBundle, q: QuestionRow) {
  if (!b.state?.specDocumentId || !q.specBlockId) return;
  try {
    if (q.status === "answered" || q.status === "assumed") await specs.updateOpenQuestion(actor, b.state.specDocumentId, q.specBlockId, { status: q.status, answer: q.answer });
    else if (q.status === "open") await specs.updateOpenQuestion(actor, b.state.specDocumentId, q.specBlockId, { status: "open" });
  } catch {
    /* locked, removed by an editor, or no edit rights: the register stays the source of truth */
  }
}

export async function answerQuestion(actor: Actor, questionId: string, raw: z.input<typeof answerInput>): Promise<{ ambiguity: number | null }> {
  assertWritable(actor);
  const q = await loadQuestion(actor, questionId, "contribute");
  const input = answerInput.parse(raw);
  if (q.status === "dismissed") throw new DomainError("Reopen the question before answering it.");
  const team = input.answeredByKind === "team" ? await teamAnswerer(actor, input.answeredByEmployeeId) : null;
  const [row] = await db
    .update(genQuestions)
    .set({
      status: "answered",
      answer: input.answer,
      answeredByKind: input.answeredByKind,
      answeredByName: team ? team.name : input.answeredByName,
      answeredByEmployeeId: team?.id ?? null,
      answerChannel: input.channel || null,
      answeredAt: new Date(),
      recordedBy: actor.employeeId,
    })
    .where(eq(genQuestions.id, q.id))
    .returning();
  await audit(actor, "generation.question.answer", { type: "gen_question", id: q.id }, { projectId: q.projectId, by: input.answeredByKind, ...(team && team.id !== actor.employeeId ? { onBehalfOf: team.id } : {}) });
  const { b, score } = await recordScore(actor, q.projectId, `${questionRef(q)} answered`);
  await syncToSpec(actor, b, row);
  await changed(q.projectId, "questions");
  return { ambiguity: score?.overall ?? null };
}

export async function assumeQuestion(actor: Actor, questionId: string, assumption: string): Promise<void> {
  assertWritable(actor);
  const q = await loadQuestion(actor, questionId, "contribute");
  const text = assumption.trim() || q.defaultAssumption.trim();
  if (!text) throw new DomainError("Write the assumption the company will make.", { assumption: ["Required"] });
  const [row] = await db
    .update(genQuestions)
    .set({ status: "assumed", answer: text, answeredByKind: "team", answeredByName: actor.name, answeredByEmployeeId: actor.employeeId, answerChannel: "Assumption", answeredAt: new Date(), recordedBy: actor.employeeId })
    .where(eq(genQuestions.id, q.id))
    .returning();
  await audit(actor, "generation.question.assume", { type: "gen_question", id: q.id }, { projectId: q.projectId });
  const { b } = await recordScore(actor, q.projectId, `${questionRef(q)} closed with an assumption`);
  await syncToSpec(actor, b, row);
  await changed(q.projectId, "questions");
}

export async function dismissQuestion(actor: Actor, questionId: string, reason: string): Promise<void> {
  assertWritable(actor);
  const q = await loadQuestion(actor, questionId, "contribute");
  if (!reason.trim()) throw new DomainError("Say why the question no longer matters.", { reason: ["Required"] });
  await db.update(genQuestions).set({ status: "dismissed", dismissReason: reason.trim().slice(0, 500), recordedBy: actor.employeeId }).where(eq(genQuestions.id, q.id));
  await audit(actor, "generation.question.dismiss", { type: "gen_question", id: q.id }, { projectId: q.projectId });
  await recordScore(actor, q.projectId, `${questionRef(q)} dismissed`);
  await changed(q.projectId, "questions");
}

export async function reopenQuestion(actor: Actor, questionId: string): Promise<void> {
  assertWritable(actor);
  const q = await loadQuestion(actor, questionId, "contribute");
  const [row] = await db.update(genQuestions).set({ status: "open", answer: "", answeredByKind: null, answeredByName: null, answeredByEmployeeId: null, answerChannel: null, answeredAt: null, dismissReason: null, recordedBy: actor.employeeId }).where(eq(genQuestions.id, q.id)).returning();
  await audit(actor, "generation.question.reopen", { type: "gen_question", id: q.id }, { projectId: q.projectId });
  const { b } = await recordScore(actor, q.projectId, `${questionRef(q)} reopened`);
  await syncToSpec(actor, b, row);
  await changed(q.projectId, "questions");
}

const manualQuestion = z.object({
  text: z.string().trim().min(5, "Write the question").max(1000),
  area: z.string().trim().min(1).max(40),
  blocking: z.boolean(),
  whyItMatters: z.string().trim().max(500).default(""),
  defaultAssumption: z.string().trim().max(500).default(""),
});

export async function addQuestion(actor: Actor, projectId: string, raw: z.input<typeof manualQuestion>): Promise<{ id: string }> {
  await assertProjectAccess(actor, projectId, "contribute");
  const input = manualQuestion.parse(raw);
  if (!input.blocking && !input.defaultAssumption) throw new DomainError("Non-blocking questions need the default the company will assume.", { defaultAssumption: ["Required for non-blocking questions"] });
  const id = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`gen_questions:${projectId}`}))`);
    const [{ n, r }] = await tx
      .select({ n: sql<number>`coalesce(max(${genQuestions.number}), 0)::int`, r: sql<number>`coalesce(max(${genQuestions.round}), 1)::int` })
      .from(genQuestions)
      .where(eq(genQuestions.projectId, projectId));
    const topicKey = `manual_${n + 1}_${input.text.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40)}`;
    const [row] = await tx
      .insert(genQuestions)
      .values({ projectId, number: n + 1, topicKey, area: input.area, text: input.text, whyItMatters: input.whyItMatters, blocking: input.blocking, defaultAssumption: input.defaultAssumption, round: r, origin: "manual", createdBy: actor.employeeId })
      .returning({ id: genQuestions.id });
    await audit(actor, "generation.question.add", { type: "gen_question", id: row.id }, { projectId, blocking: input.blocking }, { tx });
    return row.id;
  });
  await recordScore(actor, projectId, "Question added by the team");
  await changed(projectId, "questions");
  return { id };
}

const moduleInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,5}$/, "2-6 letters or digits, starting with a letter"),
  name: z.string().trim().min(2).max(120),
  classification: z.enum(["keep", "connect", "automate", "build"]),
  purpose: z.string().trim().max(600).default(""),
});

export async function confirmModules(actor: Actor, projectId: string, raw: z.input<typeof moduleInput>[]): Promise<void> {
  await assertProjectAccess(actor, projectId, "contribute");
  const list = z.array(moduleInput).min(1, "Confirm at least one module").max(20).parse(raw);
  const codes = new Set<string>();
  for (const m of list) {
    if (codes.has(m.code)) throw new DomainError(`Module code ${m.code} is used twice.`);
    codes.add(m.code);
  }
  const modules: ConfirmedModule[] = list.map((m) => ({ ...m, confirmedBy: actor.name }));
  await db
    .insert(genProjectState)
    .values({ projectId, confirmedModules: modules, modulesConfirmedAt: new Date(), modulesConfirmedBy: actor.employeeId })
    .onConflictDoUpdate({ target: genProjectState.projectId, set: { confirmedModules: modules, modulesConfirmedAt: new Date(), modulesConfirmedBy: actor.employeeId } });
  await audit(actor, "generation.modules.confirm", { type: "project", id: projectId }, { modules: modules.map((m) => `${m.code}:${m.classification}`) });
  await changed(projectId, "modules");
}

export async function saveTeamNotes(actor: Actor, projectId: string, notes: string): Promise<void> {
  await assertProjectAccess(actor, projectId, "contribute");
  const teamNotes = notes.trim().slice(0, 4000);
  // Team notes go into every generation prompt (BUILD-CONTRACT §9, PROP-04).
  await assertTeamTextClean(projectId, { notes: teamNotes });
  await db.insert(genProjectState).values({ projectId, teamNotes }).onConflictDoUpdate({ target: genProjectState.projectId, set: { teamNotes } });
  await audit(actor, "generation.notes.update", { type: "project", id: projectId }, { length: teamNotes.length });
}

// ================================================================== Build Blueprint (ENG-10)

export async function getBlueprint(actor: Actor, projectId: string, version?: number): Promise<BlueprintDTO> {
  const { project, access } = await assertProjectAccess(actor, projectId, "read");
  const [client] = await db.select({ name: clients.name }).from(clients).where(eq(clients.id, project.clientId));
  const rows = await db.select().from(genBlueprints).where(eq(genBlueprints.projectId, projectId)).orderBy(desc(genBlueprints.version));
  const names = await namesOf(rows.map((r) => r.createdBy));
  const runs = await runsFor(projectId, [GEN_KINDS.blueprint], 5);
  const b = await loadBundle(projectId);
  const cur = (version ? rows.find((r) => r.version === version) : rows[0]) ?? null;
  const doc = await blueprintDocumentFor(projectId);
  const issuedLabels = new Map<string, string>();
  if (doc) {
    const vs = await db.select({ id: specVersions.id, label: specVersions.label, baselineNo: specVersions.baselineNo }).from(specVersions).where(eq(specVersions.documentId, doc.id));
    for (const v of vs) issuedLabels.set(v.id, versionWithBaseline(v.label, v.baselineNo));
  }
  const dto = (r: (typeof rows)[number]) => ({
    id: r.id,
    version: r.version,
    origin: r.origin,
    note: r.note,
    wordCount: r.wordCount,
    downgraded: r.downgraded,
    createdAt: r.createdAt.toISOString(),
    // work name of the author (the person who saved the edit, or who asked the engine for it)
    createdByName: r.createdBy ? (names.get(r.createdBy) ?? null) : null,
    specVersionId: r.specVersionId,
    issuedLabel: r.specVersionId ? (issuedLabels.get(r.specVersionId) ?? null) : null,
  });
  return {
    project: { id: project.id, name: project.name, code: project.code, clientName: client?.name ?? "" },
    document: doc ? { id: doc.id, documentNumber: documentNumberFor("blueprint", doc.docCode), title: doc.title } : null,
    canExport: can(actor, "exports.create") && !actor.readOnly,
    canShare: can(actor, "share.manage") && !actor.readOnly,
    canRun: access.contribute && !actor.readOnly,
    hasUnderstanding: Boolean(b.understanding),
    current: cur ? { ...dto(cur), data: cur.data, blocks: blueprintBlocks(cur.data), budgetIssues: blueprintBudget(cur.data).issues } : null,
    versions: rows.map(dto),
    activeRun: runs.find(isActive) ?? null,
    estimate: b.understanding ? await estimateFor(b, "blueprint") : null,
  };
}

export async function startBlueprint(actor: Actor, projectId: string): Promise<{ runId: string }> {
  const { project } = await assertProjectAccess(actor, projectId, "contribute");
  await assertNoActive(projectId, [GEN_KINDS.blueprint], "A Blueprint run");
  const [u] = await db.select({ id: genUnderstandings.id }).from(genUnderstandings).where(eq(genUnderstandings.projectId, projectId)).limit(1);
  if (!u) throw new DomainError("Analyse the sources first (Elicitation): the Blueprint is written from the project understanding.");
  return db.transaction(async (tx) => {
    const run = await createRun(tx, { projectId, kind: GEN_KINDS.blueprint, title: `Build Blueprint for ${project.name}`, requestedBy: actor.employeeId, input: {}, steps: [{ key: "blueprint", label: "Write the one-page Build Blueprint" }] });
    await audit(actor, "generation.blueprint.start", { type: "engine_run", id: run.id }, { projectId }, { tx });
    return { runId: run.id };
  });
}

export async function saveBlueprintEdit(actor: Actor, projectId: string, data: unknown, note: string): Promise<{ version: number; created: boolean }> {
  await assertProjectAccess(actor, projectId, "contribute");
  const parsed = BlueprintSchema.safeParse(data);
  if (!parsed.success) throw new DomainError("The Blueprint is incomplete. Check every section.");
  const bp: BlueprintOutput = parsed.data;
  // Appended to the history AND issued into the project's Blueprint document (export/share).
  const saved = await saveBlueprintVersion(actor, { projectId, data: bp, origin: "edit", note });
  if (saved.created) await audit(actor, "generation.blueprint.edit", { type: "project", id: projectId }, { version: saved.version, documentId: saved.documentId, specVersionId: saved.specVersionId });
  await changed(projectId, "blueprint");
  return { version: saved.version, created: saved.created };
}

/** Issue the latest Blueprint version into its document when it predates Blueprint documents (one-time, for export). */
export async function prepareBlueprintExport(actor: Actor, projectId: string): Promise<{ documentId: string; specVersionId: string }> {
  await assertProjectAccess(actor, projectId, "contribute");
  const r = await ensureLatestBlueprintIssued(actor, projectId);
  if (!r) throw new DomainError("Write the Blueprint first.");
  await changed(projectId, "blueprint");
  return r;
}

// ================================================================== specification (SPEC-01)

export async function startSpecGeneration(actor: Actor, projectId: string, opts: { override?: boolean } = {}): Promise<{ runId: string }> {
  const { project } = await assertProjectAccess(actor, projectId, "contribute");
  if (!actor.permissions.has("specs.edit")) throw new ForbiddenError("You need permission to edit specifications to generate one.");
  await assertNoActive(projectId, [GEN_KINDS.spec], "Specification generation");
  const b = await loadBundle(projectId);
  if (!b.understanding) throw new DomainError("Analyse the sources first: the specification is written from the project understanding.");
  const modules = b.state?.confirmedModules ?? [];
  if (!modules.length) throw new DomainError("Confirm the module list before generating the specification.");
  const blockingOpen = b.questions.filter((q) => q.status === "open" && q.blocking).length;
  if (blockingOpen && !opts.override) {
    throw new DomainError(`${blockingOpen} blocking question${blockingOpen === 1 ? " is" : "s are"} still open. Answer ${blockingOpen === 1 ? "it" : "them"} first, or generate anyway: they are written into the spec as blocking open questions and baseline stays blocked until they are answered.`);
  }
  // Prompt-cache warm-up: the first call of each schema family (narrative sections, modules) runs
  // alone and writes the cached prefix (base + step system + dossier); the rest of the family then
  // run in parallel and read it, instead of all paying the cache write at once.
  const sectionSteps = AI_SECTION_KEYS.map((k, i) => ({ key: `section:${k}`, label: `Write: ${HOUSE_OUTLINE.find((h) => h.key === k)?.title ?? k}`, parents: i === 0 ? ["outline"] : ["outline", `section:${AI_SECTION_KEYS[0]}`] }));
  const moduleSteps = modules.map((m, i) => ({ key: `module:${m.code}`, label: `Write module: ${m.name} (${m.code})`, parents: i === 0 ? ["outline"] : ["outline", `module:${modules[0].code}`] }));
  const writeKeys = [...sectionSteps, ...moduleSteps].map((s) => s.key);
  const blindSteps = modules.map((m) => ({ key: `review:blind:${m.code}`, label: `Blind reader: ${m.name}`, parents: ["assemble"] }));
  return db.transaction(async (tx) => {
    const run = await createRun(tx, {
      projectId,
      kind: GEN_KINDS.spec,
      title: `Specification for ${project.name}`,
      requestedBy: actor.employeeId,
      input: { modules: modules.map((m) => m.code), blockingOverride: blockingOpen > 0 },
      steps: [
        { key: "outline", label: "Plan the house outline" },
        ...sectionSteps,
        ...moduleSteps,
        { key: "assemble", label: "Assemble, verify quotes and allocate requirement keys", parents: writeKeys },
        { key: "review:consistency", label: "Consistency pass", parents: ["assemble"] },
        ...blindSteps,
        { key: "findings", label: "Record findings and score the draft", parents: ["review:consistency", ...blindSteps.map((s) => s.key)] },
      ],
    });
    await audit(actor, "generation.spec.start", { type: "engine_run", id: run.id }, { projectId, modules: modules.length, blockingOverride: blockingOpen }, { tx });
    return { runId: run.id };
  });
}

// ================================================================== review + findings (SPEC-12)

async function docForProject(actor: Actor, projectId: string, documentId: string) {
  const loaded = await specs.loadSpec(actor, documentId);
  if (loaded.document.projectId !== projectId) throw new NotFoundError("Specification not found.");
  return loaded;
}

export async function startReview(actor: Actor, projectId: string, documentId: string): Promise<{ runId: string }> {
  const { project } = await assertProjectAccess(actor, projectId, "contribute");
  const loaded = await docForProject(actor, projectId, documentId);
  await assertNoActive(projectId, [GEN_KINDS.review, GEN_KINDS.spec], "A review or generation run");
  const [state] = await db.select().from(genProjectState).where(eq(genProjectState.projectId, projectId));
  const codes = moduleCodesFor(loaded.blocks, state?.specDocumentId === documentId ? state.moduleHeadings : {});
  if (!loaded.blocks.some(isRequirementLike)) throw new DomainError("The specification has no requirements to review yet.");
  const blindSteps = [...codes].map(([headingId, code]) => ({ key: `review:blind:${code}`, label: `Blind reader: ${(loaded.blocks.find((b) => b.id === headingId) as Extract<Block, { type: "heading" }>).text}` }));
  return db.transaction(async (tx) => {
    const run = await createRun(tx, {
      projectId,
      kind: GEN_KINDS.review,
      title: `Review pass: ${loaded.document.title}`,
      requestedBy: actor.employeeId,
      input: { documentId },
      steps: [{ key: "review:consistency", label: "Consistency pass" }, ...blindSteps, { key: "findings", label: "Record findings and score the draft", parents: ["review:consistency", ...blindSteps.map((s) => s.key)] }],
    });
    await audit(actor, "generation.review.start", { type: "engine_run", id: run.id }, { projectId: project.id, documentId }, { tx });
    return { runId: run.id };
  });
}

function blockLabel(b: Block | undefined): string {
  if (!b) return "(removed from the draft)";
  if (isRequirementLike(b)) return `${b.reqKey ?? "New"} ${b.title}`;
  const t = blockText(b).split("\n")[0];
  return t.length > 80 ? `${t.slice(0, 77)}…` : t || b.type;
}

export async function getSpecAssist(actor: Actor, projectId: string, documentId: string): Promise<SpecAssistDTO> {
  const { access } = await assertProjectAccess(actor, projectId, "read");
  const loaded = await docForProject(actor, projectId, documentId);
  const blocks = loaded.blocks;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const [state] = await db.select().from(genProjectState).where(eq(genProjectState.projectId, projectId));
  const generated = state?.specDocumentId === documentId;
  const engineHashes = generated ? state!.engineHashes : {};
  const moduleCodes = moduleCodesFor(blocks, generated ? state!.moduleHeadings : {});

  const rows = await db
    .select()
    .from(genFindings)
    .where(and(eq(genFindings.documentId, documentId), sql`(${genFindings.supersededAt} is null or ${genFindings.status} <> 'open')`))
    .orderBy(desc(genFindings.createdAt))
    .limit(500);
  const names = await namesOf(rows.map((r) => r.resolvedBy));
  const sevRank = { blocking: 0, major: 1, minor: 2 } as const;
  const findings: FindingDTO[] = rows
    .map((r) => ({
      id: r.id,
      origin: r.origin,
      kind: r.kind,
      severity: r.severity,
      blockIds: r.blockIds,
      blockLabels: r.blockIds.map((id) => blockLabel(byId.get(id))),
      moduleCode: r.moduleCode,
      description: r.description,
      suggestedFix: r.suggestedFix,
      questionForClient: r.questionForClient,
      wouldAssume: r.wouldAssume,
      personas: r.personas,
      status: r.status,
      resolutionNote: r.resolutionNote,
      resolvedByName: r.resolvedBy ? (names.get(r.resolvedBy) ?? null) : null,
      outdated: r.specHash !== loaded.draft.contentHash,
      createdAt: r.createdAt.toISOString(),
    }))
    .sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || sevRank[a.severity] - sevRank[b.severity]);

  const blind: BlindFinding[] = findings.filter((f) => f.origin === "blind_reader").map((f) => ({ id: f.id, moduleCode: f.moduleCode ?? "", blockId: f.blockIds[0] ?? null, severity: f.severity, status: f.status }));
  const conflicts: ConflictFinding[] = findings.filter((f) => f.kind === "contradiction" || f.kind === "scope_conflict").map((f) => ({ blockIds: f.blockIds, status: f.status }));
  const score = scoreSpec({ blocks, moduleCodes, blind, conflicts, lexicon: HOUSE_LEXICON });
  const passes = state?.blindPasses?.[documentId];
  const gates = evaluateExtendedGates(blocks, blind, moduleCodes, HOUSE_LEXICON, passes ? new Map(Object.entries(passes)) : undefined);

  const human = humanEditedIds(blocks, engineHashes);
  const outline = outlineOf(blocks);
  const sections = outline
    .filter((o) => o.level <= 2)
    .map((o) => {
      const r = sectionRange(blocks, o.id);
      const ids = blocks.slice(r.start, r.end).map((b) => b.id);
      return { headingId: o.id, number: o.number, text: o.text, level: o.level, module: o.role === "module", blocks: ids.length, humanEdited: generated ? ids.filter((id) => human.has(id)).length : 0 };
    });

  const sugRows = await db.select().from(genSuggestions).where(eq(genSuggestions.documentId, documentId)).orderBy(desc(genSuggestions.createdAt)).limit(30);
  const sugNames = await namesOf(sugRows.flatMap((s) => [s.requestedBy, s.decidedBy]));
  const suggestions: SuggestionDTO[] = sugRows.map((s) => suggestionDTO(s, blocks, engineHashes, sugNames, generated));
  const runs = await runsFor(projectId, [GEN_KINDS.review, GEN_KINDS.spec, GEN_KINDS.rewrite], 20);
  const docRuns = runs.filter((r) => r.kind === GEN_KINDS.rewrite || r.documentId === documentId || (r.kind === GEN_KINDS.spec && generated));
  const b = await loadBundle(projectId);
  const specTokens = Math.ceil(blocks.reduce((s, x) => s + blockText(x).length, 0) / 4);
  const [reviewEstimate, rewriteEstimate] = await Promise.all([estimateFor(b, "review", { specTokens, modules: moduleCodes.size }), estimateFor(b, "rewrite")]);
  return {
    documentId,
    projectId,
    title: loaded.document.title,
    canEdit: loaded.capabilities.canEdit && loaded.draft.editable,
    canRun: access.contribute && !actor.readOnly,
    lockReason: loaded.draft.lockReason,
    generated,
    findings,
    lastReview: docRuns.find((r) => r.kind !== GEN_KINDS.rewrite && !isActive(r)) ?? null,
    activeRun: docRuns.find((r) => r.kind !== GEN_KINDS.rewrite && isActive(r)) ?? null,
    sections,
    suggestions,
    score,
    gates,
    reviewEstimate,
    rewriteEstimate,
    blocksById: Object.fromEntries(blocks.map((x) => [x.id, x])),
  };
}

function suggestionDTO(s: SuggestionRow, blocks: readonly Block[], engineHashes: Record<string, string>, names: Map<string, string>, generated: boolean): SuggestionDTO {
  let changes: SuggestionDTO["changes"] = null;
  let diff: SuggestionDTO["diff"] = null;
  let stale = false;
  try {
    const r = sectionRange(blocks, s.headingId);
    const current = blocks.slice(r.start, r.end);
    const now = rangeHashes(current);
    stale = !(Object.keys(now).length === Object.keys(s.baseHashes).length && Object.entries(now).every(([id, h]) => s.baseHashes[id] === h));
    if (s.status === "ready" && s.proposed) {
      // On a document the engine did not write, every block is a person's work and needs an opt-in.
      changes = describeSuggestion(current, s.proposed, humanEditedIds(current, generated ? engineHashes : {}));
      diff = diffBlocks(stale ? s.baseBlocks : current, s.proposed);
    }
  } catch {
    stale = true;
  }
  return {
    id: s.id,
    headingId: s.headingId,
    sectionTitle: s.sectionTitle,
    instruction: s.instruction,
    status: s.status,
    error: s.error,
    runId: s.runId,
    requestedByName: s.requestedBy ? (names.get(s.requestedBy) ?? null) : null,
    decidedByName: s.decidedBy ? (names.get(s.decidedBy) ?? null) : null,
    createdAt: s.createdAt.toISOString(),
    decidedAt: s.decidedAt?.toISOString() ?? null,
    verification: s.verification,
    changes,
    diff,
    stale: s.status === "ready" ? stale : false,
  };
}

async function loadFinding(actor: Actor, findingId: string) {
  const [f] = await db.select().from(genFindings).where(eq(genFindings.id, findingId));
  if (!f) throw new NotFoundError("Finding not found.");
  await assertProjectAccess(actor, f.projectId, "contribute");
  return f;
}

export async function setFindingStatus(actor: Actor, findingId: string, input: { status: "open" | "resolved" | "dismissed"; note?: string }): Promise<void> {
  assertWritable(actor);
  const f = await loadFinding(actor, findingId);
  const note = input.note?.trim() ?? "";
  if (input.status === "dismissed" && !note) throw new DomainError("Say why this finding does not need a change.", { note: ["Required"] });
  await db
    .update(genFindings)
    .set({ status: input.status, resolutionNote: input.status === "open" ? null : note || null, resolvedBy: input.status === "open" ? null : actor.employeeId, resolvedAt: input.status === "open" ? null : new Date() })
    .where(eq(genFindings.id, f.id));
  await audit(actor, `generation.finding.${input.status === "open" ? "reopen" : input.status}`, { type: "gen_finding", id: f.id }, { documentId: f.documentId });
  await changed(f.projectId, "findings");
}

/** Turn a finding into an open question in the spec's register (a human then answers it). */
export async function findingToQuestion(actor: Actor, findingId: string, input: { text: string; blocking: boolean }): Promise<{ blockId: string }> {
  assertWritable(actor);
  const f = await loadFinding(actor, findingId);
  const text = input.text.trim();
  if (text.length < 5) throw new DomainError("Write the question to ask.", { text: ["Required"] });
  const { blockId } = await specs.addOpenQuestion(actor, f.documentId, { text, area: f.moduleCode ?? "", owner: "Client", blocking: input.blocking, whyItMatters: f.wouldAssume ? `Without an answer a developer would assume: ${f.wouldAssume}` : f.description });
  await db.update(genFindings).set({ status: "resolved", questionBlockId: blockId, resolutionNote: "Turned into an open question", resolvedBy: actor.employeeId, resolvedAt: new Date() }).where(eq(genFindings.id, f.id));
  await audit(actor, "generation.finding.to_question", { type: "gen_finding", id: f.id }, { documentId: f.documentId, blockId });
  await changed(f.projectId, "findings");
  return { blockId };
}

// ================================================================== section rewrite (SPEC-05)

export async function requestRewrite(actor: Actor, projectId: string, documentId: string, input: { headingId: string; instruction: string }): Promise<{ suggestionId: string; runId: string }> {
  await assertProjectAccess(actor, projectId, "contribute");
  const instruction = input.instruction.trim();
  if (instruction.length < 8) throw new DomainError("Say what should change in this section.", { instruction: ["At least a short sentence"] });
  if (instruction.length > 2000) throw new DomainError("Keep the instruction under 2,000 characters.", { instruction: ["Too long"] });
  const loaded = await docForProject(actor, projectId, documentId);
  if (!loaded.capabilities.canEdit || !loaded.draft.editable) throw new ForbiddenError(loaded.draft.lockReason ?? "You cannot edit this specification.");
  let range;
  try {
    range = sectionRange(loaded.blocks, input.headingId);
  } catch {
    throw new NotFoundError("Section not found in the working draft.");
  }
  const section = loaded.blocks.slice(range.start, range.end);
  const head = section[0] as Extract<Block, { type: "heading" }>;
  const [state] = await db.select().from(genProjectState).where(eq(genProjectState.projectId, projectId));
  const codes = moduleCodesFor(loaded.blocks, state?.specDocumentId === documentId ? state.moduleHeadings : {});
  const [pending] = await db
    .select({ id: genSuggestions.id })
    .from(genSuggestions)
    .where(and(eq(genSuggestions.documentId, documentId), eq(genSuggestions.headingId, input.headingId), inArray(genSuggestions.status, ["pending"])))
    .limit(1);
  if (pending) throw new DomainError("A rewrite of this section is already being written.");
  return db.transaction(async (tx) => {
    const [s] = await tx
      .insert(genSuggestions)
      .values({ projectId, documentId, headingId: input.headingId, sectionTitle: head.text, sectionKey: sectionKeyFor(head, codes), instruction, baseHashes: rangeHashes(section), baseBlocks: section, requestedBy: actor.employeeId })
      .returning({ id: genSuggestions.id });
    const run = await createRun(tx, { projectId, kind: GEN_KINDS.rewrite, title: `Rewrite “${head.text.slice(0, 60)}”`, requestedBy: actor.employeeId, input: { suggestionId: s.id, documentId }, steps: [{ key: "rewrite", label: `Rewrite ${head.text.slice(0, 60)} as a suggestion` }] });
    await tx.update(genSuggestions).set({ runId: run.id }).where(eq(genSuggestions.id, s.id));
    await audit(actor, "generation.rewrite.request", { type: "gen_suggestion", id: s.id }, { documentId, headingId: input.headingId }, { tx });
    return { suggestionId: s.id, runId: run.id };
  });
}

async function loadSuggestion(actor: Actor, suggestionId: string) {
  const [s] = await db.select().from(genSuggestions).where(eq(genSuggestions.id, suggestionId));
  if (!s) throw new NotFoundError("Suggestion not found.");
  await assertProjectAccess(actor, s.projectId, "contribute");
  return s;
}

/**
 * Accept a ready suggestion: refused if the section changed since the request (stale); human
 * edits are kept unless listed in `overrides`. Written through SPECS `saveDraft` (validation,
 * key allocation, optimistic concurrency), so nothing else in the draft can be lost.
 */
export async function acceptSuggestion(actor: Actor, suggestionId: string, overrides: string[]): Promise<{ applied: number; kept: number }> {
  assertWritable(actor);
  const s = await loadSuggestion(actor, suggestionId);
  if (s.status !== "ready" || !s.proposed) throw new DomainError("This suggestion is not ready to accept.");
  const loaded = await docForProject(actor, s.projectId, s.documentId);
  if (!loaded.capabilities.canEdit || !loaded.draft.editable) throw new ForbiddenError(loaded.draft.lockReason ?? "You cannot edit this specification.");
  const [state] = await db.select().from(genProjectState).where(eq(genProjectState.projectId, s.projectId));
  const generated = state?.specDocumentId === s.documentId;
  const engineHashes = generated ? state!.engineHashes : {};
  const suggestion = { headingId: s.headingId, baseHashes: s.baseHashes, proposed: s.proposed, side: s.side, verification: s.verification, withdrawn: s.withdrawn, traceLinks: new Map(Object.entries(s.traceLinks)) };
  // For a document the engine did not generate, every block counts as a human edit (nothing is replaced unless ticked).
  const res = applySuggestion(loaded.blocks, suggestion, engineHashes, new Set(overrides));
  if (!res.ok) {
    await db.update(genSuggestions).set({ status: "stale", error: res.reason === "stale" ? "The section was edited after this suggestion was made." : "The section no longer exists." }).where(eq(genSuggestions.id, s.id));
    await changed(s.projectId, "suggestion");
    throw new DomainError(res.reason === "stale" ? "Someone edited this section after the suggestion was made. Ask for a new rewrite of the current text." : "The section no longer exists in the draft.");
  }
  const saved = await specs.saveDraft(actor, s.documentId, { rev: loaded.draft.rev, blocks: res.blocks });
  // New stories get their REQ traces once SPECS has allocated the new keys.
  const traced = fillTraces(saved.blocks, suggestion.traceLinks);
  const final = traced.some((b, i) => b !== saved.blocks[i]) ? await specs.saveDraft(actor, s.documentId, { rev: saved.rev, blocks: traced }) : saved;
  await insertGeneratedQuestions(s.projectId, s.runId, actor.employeeId, res.newQuestions);
  if (generated) {
    // Blocks taken from the suggestion are engine-written (fingerprint AFTER key allocation).
    const applied = new Set([...res.applied, ...res.newQuestions.map((q) => q.blockId), ...s.side.glossary.map((b) => b.id), ...s.side.assumptions.map((b) => b.id), ...s.side.risks.map((b) => b.id)]);
    const hashes = { ...engineHashes };
    for (const b of final.blocks) if (applied.has(b.id)) hashes[b.id] = blockFingerprint(b);
    const live = new Set(final.blocks.map((b) => b.id));
    for (const id of Object.keys(hashes)) if (!live.has(id)) delete hashes[id];
    await db.update(genProjectState).set({ engineHashes: hashes }).where(eq(genProjectState.projectId, s.projectId));
  }
  await db.update(genSuggestions).set({ status: "accepted", decidedBy: actor.employeeId, decidedAt: new Date() }).where(eq(genSuggestions.id, s.id));
  await audit(actor, "generation.rewrite.accept", { type: "gen_suggestion", id: s.id }, { documentId: s.documentId, kept: res.kept.length, overrides: overrides.length });
  await changed(s.projectId, "suggestion");
  return { applied: res.applied.length, kept: res.kept.length };
}

export async function rejectSuggestion(actor: Actor, suggestionId: string): Promise<void> {
  assertWritable(actor);
  const s = await loadSuggestion(actor, suggestionId);
  if (s.status === "accepted" || s.status === "rejected") throw new DomainError("This suggestion was already decided.");
  await db.update(genSuggestions).set({ status: "rejected", decidedBy: actor.employeeId, decidedAt: new Date() }).where(eq(genSuggestions.id, s.id));
  await audit(actor, "generation.rewrite.reject", { type: "gen_suggestion", id: s.id }, { documentId: s.documentId });
  await changed(s.projectId, "suggestion");
}

// ================================================================== widgets / summaries

export async function generationSummary(actor: Actor, projectId: string) {
  await assertProjectAccess(actor, projectId, "read");
  const b = await loadBundle(projectId);
  const score = liveUnderstandingScore(b);
  return {
    hasUnderstanding: Boolean(b.understanding),
    ambiguity: score?.overall ?? null,
    openBlocking: b.questions.filter((q) => q.status === "open" && q.blocking).length,
    open: b.questions.filter((q) => q.status === "open").length,
    specDocumentId: b.state?.specDocumentId ?? null,
  };
}
