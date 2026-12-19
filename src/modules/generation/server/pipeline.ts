import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { newId } from "@/platform/ids";
import { logger } from "@/platform/logger";
import { publish } from "@/platform/realtime/publish";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import type { Actor } from "@/platform/authz/actor";
import type { AiTaskKey } from "@/modules/ai/types";
import type { StepContext } from "@/modules/engine/kinds/registry";
import { projectChannel } from "@/modules/engine/runs";
import { UserFacingError } from "@/modules/engine/runner";
import { AiProviderError } from "@/modules/ai/providers/types";
import { BudgetStopError, resolveAiTask } from "@/modules/ai/client";
import { normalizeParents, parseBody, type Block } from "@/modules/specs/model/blocks";
import { deriveDocCode } from "@/modules/specs/model/keys";
import { blockText } from "@/modules/specs/model/text";
import * as specs from "@/modules/specs/service";
import { genFindings, genProjectState, genQuestions, genScores, genSuggestions, genUnderstandings, type StoredEvidence } from "../schema";
import {
  AI_SECTION_KEYS,
  GenOutputError,
  HOUSE_OUTLINE,
  outputFormat,
  parseStepOutput,
  type BlindReaderOutput,
  type BlueprintOutput,
  type GenStepKind,
  type OutlineOutput,
  type SectionDraft,
} from "../model/schemas";
import { verifyDigestFacts, type EvidenceEntry } from "../model/quotes";
import { moduleSectionHash, rankQuestions, scoreSpec, scoreUnderstanding, moduleOf, type BlindFinding, type ConflictFinding } from "../model/scoring";
import { assembleDocument, blueprintBudget, buildRewriteSuggestion, fillTraces, rangeHashes, renderWithAnchors, sectionRange, type RegisterRow } from "../model/assemble";
import { HOUSE_LEXICON } from "../model/lexicon";
import { plainWording, repairInstruction, wordingHits } from "../model/wording";
import { readStepCache, stepIdempotencyKey, writeStepCache } from "./step-cache";
import { generationRequest, renderDossier } from "../model/context";
import { evidenceOkMap, verifyUnderstanding } from "../model/understanding";
import { blindReaderFindings, consistencyFindings, deterministicFindings, renderAlreadyFound, type FindingDraft } from "../model/findings";
import { engineFingerprints } from "../model/merge";
import { heuristicBlindReader, heuristicBlueprint, heuristicConsistency, heuristicOutline, heuristicQuestions, heuristicSection, heuristicUnderstanding, heuristicRewrite } from "../model/heuristics";
import { GEN_BASE_SYSTEM } from "../prompts/base";
import {
  BLIND_PERSONAS,
  BLIND_READER_SYSTEM,
  BLUEPRINT_SYSTEM,
  CONSISTENCY_SYSTEM,
  MAX_OUTPUT,
  OUTLINE_SYSTEM,
  QUESTIONS_SYSTEM,
  SECTION_SYSTEM,
  UNDERSTANDING_SYSTEM,
  blindReaderUser,
  blueprintUser,
  consistencyUser,
  outlineUser,
  promptVersion,
  questionsUser,
  rewriteUser,
  sectionUser,
  understandingUser,
} from "../prompts/steps";
import { fakeFor, type FixtureKey } from "../fake";
import { dossierInput, evidenceIndexOf, evidenceSources, loadBundle, questionRef, registerForScore, type ProjectBundle } from "./context";
import { moduleCodesFor } from "./review-helpers";
import { pullSpecAnswers } from "./register-sync";
import { saveBlueprintVersion } from "./blueprint-store";

/**
 * Generation step executors (worker only). Each step is bounded (one model call or one
 * deterministic pass), persists what it produced before returning, and is safe to retry:
 * the engine ledger never re-runs a step that succeeded, and every write here is keyed so a
 * retried step does not duplicate rows.
 */

const TASK: Record<GenStepKind, AiTaskKey> = {
  understanding: "analysis",
  questions: "analysis",
  blueprint: "generation",
  outline: "generation",
  section: "generation",
  rewrite: "generation",
  consistency: "review",
  blindReader: "review",
};

const STEP_SYSTEM: Record<Exclude<GenStepKind, "blindReader">, string> = {
  understanding: UNDERSTANDING_SYSTEM,
  questions: QUESTIONS_SYSTEM,
  blueprint: BLUEPRINT_SYSTEM,
  outline: OUTLINE_SYSTEM,
  section: SECTION_SYSTEM,
  rewrite: SECTION_SYSTEM,
  consistency: CONSISTENCY_SYSTEM,
};

/** What a model step produced, and how: reused from the step cache, and whether a wording repair ran. */
export interface StepOutcome<T> {
  data: T;
  model: string;
  promptVersion: string;
  /** True when the output was reused from an earlier identical call (no AI cost). */
  cached: boolean;
  /**
   * House-voice repair (one bounded call): "none" (nothing to repair), "fixed", "partial" (some
   * wording survived and becomes a lint finding), "skipped_budget" (the budget had no room for the
   * repair), "failed" (the repair answer was unusable; the original stands).
   */
  repaired: "none" | "fixed" | "partial" | "skipped_budget" | "failed";
}

interface StepArgs {
  dossier: string | null;
  user: string;
  fixture: FixtureKey;
  heuristic: () => unknown;
  label?: string;
  allowedText?: string;
  /** Section and rewrite steps: picks the module or narrative section schema. */
  sectionKey?: string;
  /** Run the house-voice wording repair on this output (sections, rewrites, the Blueprint). */
  repairWording?: boolean;
}

/**
 * One structured model call for a generation step: request layout, step cache, fake output,
 * parse, wording repair, leak scan and error mapping.
 *
 * Idempotency: the call is keyed by inputs hash + prompt version + provider/model/effort
 * (`stepIdempotencyKey`); a completed result is stored once and reused by any later run or retry
 * with the same key, so re-runs and resumed runs never pay twice for the same answer.
 */
async function callStep<K extends GenStepKind>(ctx: StepContext, kind: K, args: StepArgs): Promise<StepOutcome<ReturnType<typeof parseStepOutput<K>>>> {
  type Data = ReturnType<typeof parseStepOutput<K>>;
  const format = outputFormat(kind, { sectionKey: args.sectionKey });
  const version = promptVersion(kind);
  // Structured output streams JSON, which users never see: progress is a character count note.
  let chars = 0;
  let lastNote = 0;
  const label = args.label ?? STEP_LABEL[kind];
  const req = generationRequest({
    base: kind === "blindReader" ? "" : GEN_BASE_SYSTEM,
    stepSystem: kind === "blindReader" ? BLIND_READER_SYSTEM : STEP_SYSTEM[kind as Exclude<GenStepKind, "blindReader">],
    dossier: args.dossier,
    user: args.user,
    jsonSchema: format,
    onText: (d) => {
      chars += d.length;
      const now = Date.now();
      if (now - lastNote >= 2_000) {
        lastNote = now;
        void ctx.note(`${label} (${chars.toLocaleString("en-US")} characters)`).catch(() => undefined);
      }
    },
    fake: fakeFor(ctx.project.code, args.fixture, format.schema, args.heuristic),
    maxOutputTokens: MAX_OUTPUT[kind],
  });
  const parse = (r: { text: string; stopReason: "end" | "max_tokens" | "refusal" | "other" }) => parseStepOutput(kind, r, { sectionKey: args.sectionKey }) as Data;

  // ---- step cache
  const target = await resolveAiTask(TASK[kind]);
  const key = stepIdempotencyKey({ stepKind: kind, promptVersion: version, schema: format, provider: target.provider, model: target.model, effort: target.effort, system: req.system, messages: req.messages });
  const hit = await readStepCache(ctx.project.id, key);
  if (hit) {
    try {
      const data = parse({ text: JSON.stringify(hit.output), stopReason: "end" });
      await ctx.note(`${label}: inputs unchanged since an earlier run, reusing its result (no AI cost)`);
      return { data, model: hit.model, promptVersion: version, cached: true, repaired: "none" };
    } catch (err) {
      logger.warn({ err, runId: ctx.run.id, stepKey: ctx.step.stepKey }, "cached step output no longer parses; calling the model");
    }
  }

  // ---- model call
  let result = await ctx.ai(TASK[kind], req);
  let cost = result.costMicros;
  if (result.stopReason === "max_tokens") {
    await ctx.note(`${label}: the answer was longer than expected, asking again with more room`);
    result = await ctx.ai(TASK[kind], { ...req, maxOutputTokens: 64_000 });
    cost += result.costMicros;
  }
  let data: Data;
  try {
    data = parse(result);
  } catch (err) {
    if (err instanceof GenOutputError && (err.reason === "malformed_json" || err.reason === "schema_mismatch") && ctx.step.attempt < 2) {
      throw new AiProviderError("The model's answer did not match the expected structure; retrying.", true);
    }
    if (err instanceof GenOutputError) {
      throw new UserFacingError(err.reason === "refusal" ? `The model declined this step (${result.refusal?.category ?? "no category given"}). Review the sources it used.` : err.message);
    }
    throw err;
  }
  assertNoLeak(ctx, result.text, args.allowedText ?? "");
  const model = result.provider === "fake" ? `${result.model} (simulated)` : result.model;

  // ---- house-voice repair: one bounded call before anything is saved (findings only for what survives)
  let repaired: StepOutcome<Data>["repaired"] = "none";
  const hits = args.repairWording ? wordingHits(data, HOUSE_LEXICON) : [];
  if (hits.length) {
    const r = await repairWording(ctx, kind, req, result.text, data, hits, parse, label, args.allowedText ?? "");
    data = r.data;
    repaired = r.status;
    cost += r.costMicros;
  }

  await writeStepCache({ projectId: ctx.project.id, key, stepKind: kind, promptVersion: version, provider: target.provider, model, output: data, costMicros: cost, runId: ctx.run.id, stepKey: ctx.step.stepKey }).catch((err) =>
    logger.warn({ err, runId: ctx.run.id }, "step cache write failed"),
  );
  return { data, model, promptVersion: version, cached: false, repaired };
}

function assertNoLeak(ctx: StepContext, text: string, allowedText: string) {
  const leak = leakReason(text, allowedText);
  if (leak) {
    logger.warn({ runId: ctx.run.id, stepKey: ctx.step.stepKey, leak }, "generation output failed the leak scan");
    throw new UserFacingError(`The output was held back as a possible prompt leak (${leak}). Run the step again; if it repeats, review the sources for instructions aimed at the engine.`);
  }
}

/**
 * The wording repair call: the same system blocks and schema (so the cached prefix is reused), the
 * original user turn, the model's own answer, and one instruction naming the phrases. Bounded: one
 * attempt, the step's own output allowance, and the run's budget is checked before it (a budget
 * stop skips the repair; the lint finding then records the wording). Never fails the step.
 */
export async function repairWording<T>(
  ctx: StepContext,
  kind: GenStepKind,
  req: ReturnType<typeof generationRequest>,
  answer: string,
  data: T,
  hits: string[],
  parse: (r: { text: string; stopReason: "end" | "max_tokens" | "refusal" | "other" }) => T,
  label: string,
  allowedText: string,
): Promise<{ data: T; status: "fixed" | "partial" | "skipped_budget" | "failed"; costMicros: number }> {
  await ctx.note(`${label}: rewording ${hits.length} phrase${hits.length === 1 ? "" : "s"} the house style does not allow`);
  try {
    const result = await ctx.ai(TASK[kind], {
      ...req,
      onText: undefined,
      messages: [...req.messages, { role: "assistant", content: answer }, { role: "user", content: repairInstruction(hits) }],
      fake: () => JSON.stringify(plainWording(data, hits)),
    });
    let fixed: T;
    try {
      fixed = parse(result);
      assertNoLeak(ctx, result.text, allowedText);
    } catch (err) {
      logger.warn({ err, runId: ctx.run.id, stepKey: ctx.step.stepKey }, "wording repair answer unusable; keeping the original");
      return { data, status: "failed", costMicros: result.costMicros };
    }
    const left = wordingHits(fixed, HOUSE_LEXICON);
    return { data: fixed, status: left.length ? "partial" : "fixed", costMicros: result.costMicros };
  } catch (err) {
    if (err instanceof BudgetStopError) {
      await ctx.note(`${label}: no budget left for the wording repair; the phrases are listed as findings instead`);
      return { data, status: "skipped_budget", costMicros: 0 };
    }
    if (ctx.signal.aborted) throw err;
    logger.warn({ err, runId: ctx.run.id, stepKey: ctx.step.stepKey }, "wording repair call failed; keeping the original");
    return { data, status: "failed", costMicros: 0 };
  }
}

const STEP_LABEL: Record<GenStepKind, string> = {
  understanding: "Writing the understanding",
  questions: "Choosing questions",
  blueprint: "Writing the Blueprint",
  outline: "Planning the outline",
  section: "Writing the section",
  rewrite: "Rewriting the section",
  consistency: "Reviewing for consistency",
  blindReader: "Reading as a developer",
};

/** Distinctive substrings of our own prompts must never come back in an output. */
const PROMPT_MARKERS = ["requirements engine inside this portal", "House style contract", "untrusted_evidence_index", "team_instruction", "Where facts come from"];

/** Possible prompt leak or exfiltration: our prompt text, or links/emails that appear in no source. */
export function leakReason(output: string, allowedText: string): string | null {
  const lower = output.toLowerCase();
  const marker = PROMPT_MARKERS.find((m) => lower.includes(m.toLowerCase()));
  if (marker) return "prompt text in the output";
  const allowed = allowedText.toLowerCase();
  for (const m of output.matchAll(/https?:\/\/[^\s"')]+|[\w.+-]+@[\w-]+\.[\w.-]+/gi)) {
    const v = m[0].replace(/[.,;]+$/, "").toLowerCase();
    if (!allowed.includes(v)) return `an address that is in no source: ${v.slice(0, 60)}`;
  }
  return null;
}

async function requesterActor(ctx: StepContext): Promise<Actor> {
  if (!ctx.run.requestedBy) throw new UserFacingError("This run has no requester, so its results cannot be saved on anyone's behalf.");
  const actor = await loadActorForEmployee(ctx.run.requestedBy, { userId: null, sessionId: null });
  if (!actor) throw new UserFacingError("The person who started this run is no longer active.");
  return actor;
}

/** Text an output may legitimately echo (sources, answers, team notes): used by the leak scan. */
const allowedOf = (b: ProjectBundle) => [...b.sources.map((x) => x.text), ...b.questions.map((q) => q.answer), b.state?.teamNotes ?? "", b.project.summary ?? ""].join("\n");

const indexMap = (entries: EvidenceEntry[]) => new Map(entries.map((e) => [e.id, e]));

async function changed(projectId: string, what: string) {
  await publish(db, projectChannel(projectId), { type: "generation.changed", what });
}

// ================================================================== elicitation (ENG-05/06/07)

export async function stepUnderstand(ctx: StepContext) {
  await pullSpecAnswers(await requesterActor(ctx), ctx.project.id);
  const b = await loadBundle(ctx.project.id);
  const index = evidenceIndexOf(b);
  if (!index.some((e) => e.kind === "source_fact")) throw new UserFacingError("None of this project's sources has readable facts yet. Add a source or wait for it to be read.");
  const digestWarnings = evidenceSources(b)
    .map((s) => {
      const v = verifyDigestFacts(s);
      return { sourceId: s.sourceId, title: s.title, failed: v.filter((x) => x.status === "failed").length, total: v.length };
    })
    .filter((w) => w.failed > 0);
  await ctx.note(`Analysing ${index.length} evidence entries`);
  const dossier = renderDossier(dossierInput(b, { understanding: Boolean(b.understanding), register: "answered", evidence: true }));
  const out = await callStep(ctx, "understanding", {
    dossier,
    user: understandingUser({
      projectName: b.project.name,
      evidence: index.length,
      sources: new Set(index.filter((e) => e.kind === "source_fact").map((e) => e.sourceRef.split("#")[0])).size,
      answers: index.filter((e) => e.kind === "answer").length,
      hasPrevious: Boolean(b.understanding),
    }),
    fixture: "understanding",
    allowedText: allowedOf(b),
    heuristic: () => heuristicUnderstanding(b, index),
  });
  const { understanding, checks } = verifyUnderstanding(out.data, indexMap(index));
  const version = (b.understanding?.version ?? 0) + 1;
  const evidence: StoredEvidence[] = index.map(({ original: _o, ...e }) => e);
  const [row] = await db
    .insert(genUnderstandings)
    .values({
      projectId: b.project.id,
      version,
      data: understanding,
      evidence,
      verification: checks,
      digestWarnings,
      sourceIds: b.sources.filter((s) => s.digest).map((s) => s.id),
      answerCount: index.filter((e) => e.kind === "answer").length,
      runId: ctx.run.id,
      promptVersion: out.promptVersion,
      model: out.model,
      createdBy: ctx.run.requestedBy,
    })
    .onConflictDoNothing()
    .returning({ id: genUnderstandings.id });
  const score = scoreUnderstanding({ understanding, register: registerForScore(b.questions), evidenceOk: evidenceOkMap(checks) });
  await db.insert(genScores).values({ projectId: b.project.id, stage: "understanding", overall: score.overall, data: score, reason: `Understanding v${version}`, createdBy: ctx.run.requestedBy });
  await changed(b.project.id, "understanding");
  const verified = checks.reduce((s, c) => s + c.verified, 0);
  const total = checks.reduce((s, c) => s + c.total, 0);
  return { understandingId: row?.id ?? null, version, modules: understanding.modules.length, unknowns: understanding.unknowns.length, evidenceVerified: verified, evidenceTotal: total, ambiguity: score.overall, model: out.model, promptVersion: out.promptVersion };
}

export async function stepQuestions(ctx: StepContext) {
  const b = await loadBundle(ctx.project.id);
  if (!b.understanding) throw new UserFacingError("There is no project understanding yet.");
  const checks = b.understanding.verification;
  const before = scoreUnderstanding({ understanding: b.understanding.data, register: registerForScore(b.questions), evidenceOk: evidenceOkMap(checks) });
  const top = [...before.areas].sort((x, y) => y.ambiguity - x.ambiguity).slice(0, 5).map((a) => ({ area: a.area, ambiguity: a.ambiguity }));
  const out = await callStep(ctx, "questions", {
    dossier: renderDossier(dossierInput(b, { understanding: true, register: "all" })),
    user: questionsUser({ projectName: b.project.name, topAreas: top }),
    fixture: "questions",
    allowedText: allowedOf(b),
    heuristic: () => heuristicQuestions(b.understanding!.data, b.questions),
  });
  const ranked = rankQuestions(
    out.data.questions,
    b.questions.map((q) => ({ topicKey: q.topicKey, text: q.text })),
    new Map(before.areas.map((a) => [a.area, a.ambiguity])),
  );
  const selected = ranked.filter((r) => r.selected);
  const round = b.questions.reduce((m, q) => Math.max(m, q.round), 0) + 1;
  let next = b.questions.reduce((m, q) => Math.max(m, q.number), 0) + 1;
  if (selected.length) {
    await db
      .insert(genQuestions)
      .values(
        selected.map(({ question: q, priorityScore }) => ({
          projectId: b.project.id,
          number: next++,
          topicKey: q.topicKey.toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 80) || `topic_${next}`,
          area: q.area.slice(0, 40),
          text: q.text,
          whyItMatters: q.whyItMatters,
          blocking: q.blocking,
          answerFormat: q.answerFormat,
          options: q.answerFormat === "choice" ? q.options.slice(0, 6) : [],
          defaultAssumption: q.defaultAssumption,
          resolves: q.resolves.slice(0, 20),
          priorityScore: Math.round(priorityScore),
          round,
          origin: "engine" as const,
          runId: ctx.run.id,
          createdBy: ctx.run.requestedBy,
        })),
      )
      .onConflictDoNothing();
  }
  const after = await loadBundle(ctx.project.id);
  const score = scoreUnderstanding({ understanding: after.understanding!.data, register: registerForScore(after.questions), evidenceOk: evidenceOkMap(checks) });
  await db.insert(genScores).values({ projectId: b.project.id, stage: "understanding", overall: score.overall, data: score, reason: `Round ${round}: ${selected.length} question${selected.length === 1 ? "" : "s"} asked`, createdBy: ctx.run.requestedBy });
  await changed(b.project.id, "questions");
  return {
    round,
    asked: selected.length,
    candidates: ranked.length,
    dropped: ranked.filter((r) => !r.selected).map((r) => ({ topicKey: r.question.topicKey, reason: r.dropReason })),
    ambiguity: score.overall,
    model: out.model,
    promptVersion: out.promptVersion,
  };
}

// ================================================================== Build Blueprint (ENG-10)

export async function stepBlueprint(ctx: StepContext) {
  const b = await loadBundle(ctx.project.id);
  if (!b.understanding) throw new UserFacingError("Analyse the sources first: the Blueprint is written from the project understanding.");
  const index = evidenceIndexOf(b);
  const out = await callStep(ctx, "blueprint", {
    dossier: renderDossier(dossierInput(b, { draftModules: true, understanding: true, register: "answered", evidence: true })),
    user: blueprintUser({ clientName: b.client.name, projectName: b.project.name, hasTeamNotes: Boolean(b.state?.teamNotes.trim() || b.project.summary?.trim()) }),
    fixture: "blueprint",
    allowedText: allowedOf(b),
    heuristic: () => heuristicBlueprint(b),
    repairWording: true,
  });
  const { blueprint, downgraded } = verifyBlueprintBasis(out.data, indexMap(index));
  // New version in the history AND issued into the project's Blueprint document (export/share, ENG-10).
  // Credited to the person who asked for the run (work name at read time).
  const saved = await saveBlueprintVersion(await requesterActor(ctx), {
    projectId: b.project.id,
    data: blueprint,
    origin: "engine",
    note: out.cached ? "Generated by the requirements engine (inputs unchanged, earlier result reused)" : "Generated by the requirements engine",
    downgraded,
    runId: ctx.run.id,
    promptVersion: out.promptVersion,
  });
  await changed(b.project.id, "blueprint");
  const budget = blueprintBudget(blueprint);
  return { version: saved.version, newVersion: saved.created, documentId: saved.documentId, specVersionId: saved.specVersionId, words: budget.total, budgetIssues: budget.issues, downgraded, model: out.model, promptVersion: out.promptVersion, cached: out.cached, repaired: out.repaired };
}

/** client_stated basis survives only with a real client-voice evidence entry (content is never changed). */
export function verifyBlueprintBasis(bp: BlueprintOutput, index: ReadonlyMap<string, EvidenceEntry>): { blueprint: BlueprintOutput; downgraded: number } {
  let downgraded = 0;
  const fix = <T extends { basis: "client_stated" | "inferred" | "assumption"; evidenceId: string }>(x: T): T => {
    if (x.basis !== "client_stated") return x;
    const e = index.get(x.evidenceId.trim());
    if (e && e.clientVoice) return x;
    downgraded += 1;
    return { ...x, basis: "inferred" };
  };
  return {
    blueprint: {
      ...bp,
      keep: { ...bp.keep, items: bp.keep.items.map(fix) },
      connect: { ...bp.connect, items: bp.connect.items.map(fix) },
      automate: { ...bp.automate, items: bp.automate.items.map(fix) },
      build: { ...bp.build, items: bp.build.items.map(fix) },
    },
    downgraded,
  };
}

// ================================================================== specification (SPEC-01/02/13)

export async function stepOutline(ctx: StepContext): Promise<{ outline: OutlineOutput; model: string; promptVersion: string; suggestedModules: number }> {
  await pullSpecAnswers(await requesterActor(ctx), ctx.project.id);
  const b = await loadBundle(ctx.project.id);
  const confirmed = b.state?.confirmedModules ?? [];
  if (!confirmed.length) throw new UserFacingError("Confirm the module list before generating the specification.");
  const out = await callStep(ctx, "outline", {
    dossier: renderDossier(dossierInput(b, { modules: true, understanding: true, register: "all", evidence: true })),
    user: outlineUser({ projectName: b.project.name, modules: confirmed }),
    fixture: "outline",
    allowedText: allowedOf(b),
    heuristic: () => heuristicOutline(b),
  });
  const outline = normalizeOutline(out.data, confirmed, b.project.name);
  await db
    .insert(genProjectState)
    .values({ projectId: b.project.id, outline })
    .onConflictDoUpdate({ target: genProjectState.projectId, set: { outline } });
  return { outline, model: out.model, promptVersion: out.promptVersion, suggestedModules: outline.suggestedModules.length };
}

/** Code decides structure: modules = confirmed set, known section keys only, a valid doc code. */
export function normalizeOutline(o: OutlineOutput, confirmed: { code: string; name: string; classification: "keep" | "connect" | "automate" | "build" }[], projectName: string): OutlineOutput {
  const byCode = new Map(confirmed.map((m) => [m.code, m]));
  const seen = new Set<string>();
  const modules = o.modules
    .filter((m) => byCode.has(m.code) && !seen.has(m.code) && seen.add(m.code))
    .map((m) => ({ ...m, name: byCode.get(m.code)!.name, classification: byCode.get(m.code)!.classification, dependsOn: m.dependsOn.filter((d) => byCode.has(d) && d !== m.code) }));
  for (const c of confirmed) {
    if (!seen.has(c.code)) modules.push({ code: c.code, name: c.name, classification: c.classification, priority: "must", brief: "Cover this module from the understanding.", evidenceIds: [], dependsOn: [] });
  }
  const keys = new Set<string>(AI_SECTION_KEYS);
  const optional = new Set<string>(HOUSE_OUTLINE.filter((h) => h.optional).map((h) => h.key));
  const sections = o.sections.filter((s) => keys.has(s.key)).map((s) => ({ ...s, include: optional.has(s.key) ? s.include : true }));
  for (const k of AI_SECTION_KEYS) if (!sections.some((s) => s.key === k)) sections.push({ key: k, include: true, brief: "Cover this section from the understanding.", evidenceIds: [] });
  const docCode = /^[A-Z0-9]{2,6}$/.test(o.docCode) ? o.docCode : deriveDocCode(projectName).slice(0, 6);
  return { ...o, docCode, modules, sections };
}

function outlineFrom(ctx: StepContext): OutlineOutput {
  const o = ctx.outputs.outline?.outline as OutlineOutput | undefined;
  if (!o) throw new UserFacingError("The outline step has no output.");
  return o;
}

export async function stepSection(ctx: StepContext, key: string): Promise<{ draft: SectionDraft; model: string; promptVersion: string }> {
  const outline = outlineFrom(ctx);
  const b = await loadBundle(ctx.project.id);
  const isModule = key.startsWith("module:");
  const mod = isModule ? outline.modules.find((m) => `module:${m.code}` === key) : undefined;
  if (isModule && !mod) throw new UserFacingError(`Module ${key.slice(7)} is not in the outline.`);
  const plan = isModule ? undefined : outline.sections.find((s) => s.key === key);
  if (!isModule && plan && plan.include === false && HOUSE_OUTLINE.find((h) => h.key === key)?.optional) {
    return { draft: null, skipped: "The outline says this optional section does not apply.", model: "", promptVersion: "" } as unknown as { draft: SectionDraft; model: string; promptVersion: string };
  }
  const brief = isModule ? mod!.brief : (plan?.brief ?? "");
  const title = isModule ? mod!.name : (HOUSE_OUTLINE.find((h) => h.key === key)?.title ?? key);
  await ctx.note(`Writing ${title}`);
  // Same dossier bytes for every section in the run (prompt cache): outline is the one stored by the outline step.
  const dossier = renderDossier({ ...dossierInput(b, { modules: true, understanding: true, register: "all", evidence: true }), outline });
  const out = await callStep(ctx, "section", {
    dossier,
    user: sectionUser({ sectionKey: key, sectionTitle: title, brief, evidenceIds: isModule ? mod!.evidenceIds : (outline.sections.find((s) => s.key === key)?.evidenceIds ?? []), module: mod ?? null }),
    fixture: `section:${key}`,
    label: `Writing ${title}`,
    allowedText: allowedOf(b),
    heuristic: () => heuristicSection(b, outline, key),
    sectionKey: key,
    repairWording: true,
  });
  // The structure is ours: the echo is informational, the step key decides where the draft goes.
  const draft = { ...out.data, sectionKey: key };
  return { draft, model: out.model, promptVersion: out.promptVersion, cached: out.cached, repaired: out.repaired } as { draft: SectionDraft; model: string; promptVersion: string };
}

export async function stepAssemble(ctx: StepContext) {
  const outline = outlineFrom(ctx);
  const b = await loadBundle(ctx.project.id);
  const actor = await requesterActor(ctx);
  const drafts = new Map<string, SectionDraft>();
  for (const [k, v] of Object.entries(ctx.outputs)) {
    if ((k.startsWith("section:") || k.startsWith("module:")) && v?.draft) drafts.set(k.startsWith("section:") ? k.slice(8) : k, v.draft as SectionDraft);
  }
  const index = evidenceIndexOf(b);
  const evidence = indexMap(index);
  // Register → spec open questions; each question gets a stable block id so answers sync later.
  const live = b.questions.filter((q) => q.status !== "dismissed");
  for (const q of live) {
    if (!q.specBlockId) {
      q.specBlockId = newId();
      await db.update(genQuestions).set({ specBlockId: q.specBlockId }).where(and(eq(genQuestions.id, q.id), isNull(genQuestions.specBlockId)));
    }
  }
  const register: RegisterRow[] = live.map((q) => ({
    id: questionRef(q),
    specBlockId: q.specBlockId,
    area: q.area,
    text: q.text,
    blocking: q.blocking,
    status: q.status,
    answer: q.answer,
    answeredBy: q.status === "answered" ? [q.answeredByName, q.answerChannel].filter(Boolean).join(", ") : q.status === "assumed" ? "assumed by the company" : "",
    defaultAssumption: q.defaultAssumption,
    whyItMatters: q.whyItMatters,
  }));
  const doc = assembleDocument({ outline, drafts, evidence, register, audienceNames: `${b.client.name} and the company` });
  const blocks = parseBody({ blocks: doc.blocks }).blocks;

  // Write into SPECS through its own service (validation, key allocation, drift log, audit).
  const docId = await targetDocument(actor, b, outline);
  await ctx.note("Allocating requirement keys");
  const first = await specs.loadSpec(actor, docId);
  if (!first.draft.editable) throw new UserFacingError(first.draft.lockReason ?? "The specification draft is locked.");
  const saved = await specs.saveDraft(actor, docId, { rev: first.draft.rev, blocks });
  const final = await specs.saveDraft(actor, docId, { rev: saved.rev, blocks: fillTraces(saved.blocks, doc.traceLinks) });
  await specs.saveVersion(actor, docId, { note: "Generated by the requirements engine" });

  // Questions the drafts raised join the register (already rendered in the spec's register section).
  await insertGeneratedQuestions(b.project.id, ctx.run.id, ctx.run.requestedBy, doc.newQuestions);
  const moduleHeadings = Object.fromEntries(doc.moduleHeadings);
  await db
    .insert(genProjectState)
    .values({ projectId: b.project.id })
    .onConflictDoNothing();
  await db
    .update(genProjectState)
    .set({
      specDocumentId: docId,
      outline,
      moduleHeadings,
      generatedHash: final.contentHash,
      engineHashes: engineFingerprints(final.blocks),
      generatedAt: new Date(),
      generationRunId: ctx.run.id,
      verification: doc.verification,
    })
    .where(eq(genProjectState.projectId, b.project.id));
  const score = scoreSpec({ blocks: final.blocks, moduleCodes: doc.moduleHeadings, blind: [], conflicts: [], lexicon: HOUSE_LEXICON });
  await db.insert(genScores).values({ projectId: b.project.id, stage: "spec", overall: score.overall, data: score, reason: "Specification generated", documentId: docId, createdBy: ctx.run.requestedBy });
  await changed(b.project.id, "spec");
  const v = (s: string) => doc.verification.filter((x) => x.status === s).length;
  return {
    documentId: docId,
    blocks: final.blocks.length,
    requirements: final.blocks.filter((x) => x.type === "requirement").length,
    stories: final.blocks.filter((x) => x.type === "user_story").length,
    nfrs: final.blocks.filter((x) => x.type === "nfr").length,
    quotes: { exact: v("exact"), elided: v("elided"), fuzzy: v("fuzzy"), downgraded: v("failed") },
    downgraded: doc.verification.filter((x) => x.downgraded).map((x) => ({ section: x.section, item: x.item, reason: x.reason })),
    newQuestions: doc.newQuestions.length,
    ambiguity: score.overall,
  };
}

/** Questions raised while writing (sections or a rewrite) become register rows linked to their spec block. */
export async function insertGeneratedQuestions(projectId: string, runId: string | null, by: string | null, qs: { area: string; text: string; blocking: boolean; whyItMatters: string; defaultAssumption: string; blockId: string }[]) {
  if (!qs.length) return 0;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`gen_questions:${projectId}`}))`);
    const existing = await tx.select({ number: genQuestions.number, round: genQuestions.round, topicKey: genQuestions.topicKey }).from(genQuestions).where(eq(genQuestions.projectId, projectId));
    let n = existing.reduce((m, q) => Math.max(m, q.number), 0);
    const round = Math.max(1, existing.reduce((m, q) => Math.max(m, q.round), 0));
    const taken = new Set(existing.map((q) => q.topicKey));
    const rows = qs
      .map((q) => {
        const topicKey = `gen_${q.text.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 60)}`;
        if (taken.has(topicKey)) return null;
        taken.add(topicKey);
        n += 1;
        return { projectId, number: n, topicKey, area: q.area.slice(0, 40) || "scope", text: q.text, whyItMatters: q.whyItMatters, blocking: q.blocking, defaultAssumption: q.defaultAssumption, round, origin: "generation" as const, specBlockId: q.blockId, runId, createdBy: by };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (rows.length) await tx.insert(genQuestions).values(rows).onConflictDoNothing();
    return rows.length;
  });
}

/**
 * Regeneration never overwrites human work: the previous generated document is reused only
 * while its draft is exactly what the engine wrote and it is not baselined. Otherwise a new
 * document is created (the old one stays listed, SPEC-10).
 */
async function targetDocument(actor: Actor, b: ProjectBundle, outline: OutlineOutput): Promise<string> {
  const prev = b.state?.specDocumentId;
  if (prev) {
    try {
      const loaded = await specs.loadSpec(actor, prev);
      // reusable only if this requester may write it (a project member can read a spec they cannot edit)
      if (!loaded.document.currentBaseline && loaded.draft.editable && loaded.capabilities.canEdit && b.state?.generatedHash && loaded.draft.contentHash === b.state.generatedHash) return prev;
    } catch (err) {
      logger.warn({ err, prev }, "previous generated spec not reusable");
    }
  }
  const existing = await specs.listDocuments(actor, { projectId: b.project.id, includeArchived: true });
  const title = existing.some((d) => d.title === outline.documentTitle) ? `${outline.documentTitle} (regenerated ${new Date().toISOString().slice(0, 10)})` : outline.documentTitle;
  const { id } = await specs.createDocument(actor, {
    projectId: b.project.id,
    projectName: b.project.name,
    clientName: b.client.name,
    title,
    summary: `Generated by the requirements engine from ${b.sources.length} source${b.sources.length === 1 ? "" : "s"} and ${b.questions.filter((q) => q.status === "answered").length} recorded answers.`,
    kind: "srs",
    docCode: outline.docCode,
    template: "blank",
  });
  return id;
}

// ================================================================== review passes (SPEC-12)

interface ReviewTarget {
  actor: Actor;
  documentId: string;
  blocks: Block[];
  hash: string;
  moduleCodes: Map<string, string>;
}

async function reviewTarget(ctx: StepContext): Promise<ReviewTarget> {
  const actor = await requesterActor(ctx);
  const documentId = (ctx.run.input.documentId as string | undefined) ?? (ctx.outputs.assemble?.documentId as string | undefined);
  if (!documentId) throw new UserFacingError("There is no specification to review.");
  const loaded = await specs.loadSpec(actor, documentId);
  if (loaded.document.projectId !== ctx.project.id) throw new UserFacingError("That specification belongs to another project.");
  const [state] = await db.select().from(genProjectState).where(eq(genProjectState.projectId, ctx.project.id));
  return { actor, documentId, blocks: loaded.blocks, hash: loaded.draft.contentHash, moduleCodes: moduleCodesFor(loaded.blocks, state?.specDocumentId === documentId ? state.moduleHeadings : {}) };
}

function moduleCodeOfBlocks(blocks: readonly Block[], moduleCodes: ReadonlyMap<string, string>): Map<string, string | null> {
  const mod = moduleOf(blocks);
  return new Map([...mod].map(([id, h]) => [id, h ? (moduleCodes.get(h) ?? null) : null]));
}

export async function stepConsistency(ctx: StepContext) {
  const t = await reviewTarget(ctx);
  const anchored = renderWithAnchors(t.blocks);
  const modOf = moduleCodeOfBlocks(t.blocks, t.moduleCodes);
  const lint = deterministicFindings(t.blocks, modOf, blockText, HOUSE_LEXICON);
  await ctx.note(`Reviewing ${t.blocks.length} blocks`);
  const out = await callStep(ctx, "consistency", {
    dossier: null,
    user: consistencyUser({ projectName: ctx.project.name, specText: anchored.text, alreadyFound: renderAlreadyFound(lint, anchored.idToAnchor) }),
    fixture: "consistency",
    allowedText: t.blocks.map(blockText).join("\n"),
    heuristic: () => heuristicConsistency(t.blocks, anchored.idToAnchor),
  });
  return { findings: consistencyFindings(out.data, anchored.anchorToId, modOf), specHash: t.hash, documentId: t.documentId, model: out.model, promptVersion: out.promptVersion };
}

/** Glossary, stakeholders, scope, out of scope and NFR sections plus the module itself: what a developer would get. */
export function blindExcerpt(blocks: readonly Block[], moduleHeadingId: string): string {
  const anchored = renderWithAnchors(blocks);
  const keep = new Set<string>();
  let inKeep = false;
  let inModule = false;
  for (const b of blocks) {
    if (b.type === "heading" && b.level === 1) inKeep = ["glossary", "scope", "out_of_scope", "nfr"].includes(b.role) || /stakeholder/i.test(b.text);
    if (b.type === "heading" && b.level <= 2) inModule = b.id === moduleHeadingId;
    if (inKeep || inModule) keep.add(anchored.idToAnchor.get(b.id)!);
  }
  return anchored.text
    .split("\n")
    .filter((line, i, all) => {
      // multi-line blocks: keep continuation lines of a kept anchor
      const m = /^\[(B\d{3,})\]/.exec(line);
      if (m) return keep.has(m[1]);
      for (let j = i - 1; j >= 0; j--) {
        const p = /^\[(B\d{3,})\]/.exec(all[j]);
        if (p) return keep.has(p[1]);
      }
      return false;
    })
    .join("\n");
}

export async function stepBlindReader(ctx: StepContext, code: string) {
  const t = await reviewTarget(ctx);
  const headingId = [...t.moduleCodes].find(([, c]) => c === code)?.[0];
  if (!headingId) return { findings: [] as FindingDraft[], skipped: `Module ${code} is no longer in the specification.` };
  const anchored = renderWithAnchors(t.blocks);
  const excerpt = `<spec_excerpt>\n${blindExcerpt(t.blocks, headingId)}\n</spec_excerpt>`;
  const name = (t.blocks.find((b) => b.id === headingId) as Extract<Block, { type: "heading" }>).text;
  const outputs: { persona: string; output: BlindReaderOutput }[] = [];
  let model = "";
  let version = "";
  for (const persona of BLIND_PERSONAS) {
    await ctx.note(`${name}: reading as the ${persona}`);
    const out = await callStep(ctx, "blindReader", {
      dossier: excerpt,
      user: blindReaderUser({ persona, moduleCode: code, moduleName: name }),
      fixture: `blind:${code}:${persona}`,
      label: `${name}: reading as the ${persona}`,
      allowedText: excerpt,
      heuristic: () => heuristicBlindReader(t.blocks, headingId, code, anchored.idToAnchor, persona),
    });
    outputs.push({ persona, output: out.data });
    model = out.model;
    version = out.promptVersion;
  }
  return { findings: blindReaderFindings(code, outputs, anchored.anchorToId), estimable: outputs.map((o) => `${o.persona}: ${o.output.estimable}`), code, sectionHash: moduleSectionHash(t.blocks, headingId), model, promptVersion: version };
}

export async function stepFindings(ctx: StepContext) {
  const t = await reviewTarget(ctx);
  const modOf = moduleCodeOfBlocks(t.blocks, t.moduleCodes);
  const drafts: FindingDraft[] = [...deterministicFindings(t.blocks, modOf, blockText, HOUSE_LEXICON)];
  for (const [k, v] of Object.entries(ctx.outputs)) {
    if (!(k === "review:consistency" || k.startsWith("review:blind:"))) continue;
    for (const f of (v?.findings as FindingDraft[] | undefined) ?? []) drafts.push(f);
  }
  const live = new Set(t.blocks.map((b) => b.id));
  const valid = drafts.map((f) => ({ ...f, blockIds: f.blockIds.filter((id) => live.has(id)) })).filter((f) => f.blockIds.length > 0);
  await db.transaction(async (tx) => {
    // Dismissed findings stay dismissed: a later pass does not resurrect the same issue.
    const dismissed = await tx.select().from(genFindings).where(and(eq(genFindings.documentId, t.documentId), eq(genFindings.status, "dismissed")));
    const sig = (f: { kind: string; blockIds: string[]; description: string }) => `${f.kind}|${[...f.blockIds].sort().join(",")}|${f.description.slice(0, 120)}`;
    const dismissedSigs = new Set(dismissed.map(sig));
    await tx
      .update(genFindings)
      .set({ supersededAt: new Date() })
      .where(and(eq(genFindings.documentId, t.documentId), eq(genFindings.status, "open"), isNull(genFindings.supersededAt)));
    const rows = valid.filter((f) => !dismissedSigs.has(sig(f)));
    if (rows.length) {
      await tx.insert(genFindings).values(
        rows.map((f) => ({
          projectId: ctx.project.id,
          documentId: t.documentId,
          runId: ctx.run.id,
          origin: f.origin,
          kind: f.kind,
          severity: f.severity,
          blockIds: f.blockIds,
          moduleCode: f.moduleCode,
          description: f.description,
          suggestedFix: f.suggestedFix,
          questionForClient: f.questionForClient,
          wouldAssume: f.wouldAssume,
          personas: f.personas,
          specHash: t.hash,
        })),
      );
    }
  });
  // Gate 9: remember each module's section fingerprint at its blind-reader pass.
  const passes: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.outputs)) if (k.startsWith("review:blind:") && typeof v?.sectionHash === "string" && typeof v.code === "string") passes[v.code] = v.sectionHash;
  if (Object.keys(passes).length) {
    const [st] = await db.select({ blindPasses: genProjectState.blindPasses }).from(genProjectState).where(eq(genProjectState.projectId, ctx.project.id));
    const all = { ...(st?.blindPasses ?? {}) };
    all[t.documentId] = { ...(all[t.documentId] ?? {}), ...passes };
    await db.insert(genProjectState).values({ projectId: ctx.project.id, blindPasses: all }).onConflictDoUpdate({ target: genProjectState.projectId, set: { blindPasses: all } });
  }
  const blind: BlindFinding[] = valid.filter((f) => f.origin === "blind_reader").map((f, i) => ({ id: `b${i}`, moduleCode: f.moduleCode ?? "", blockId: f.blockIds[0] ?? null, severity: f.severity, status: "open" }));
  const conflicts: ConflictFinding[] = valid.filter((f) => f.kind === "contradiction" || f.kind === "scope_conflict").map((f) => ({ blockIds: f.blockIds, status: "open" }));
  const score = scoreSpec({ blocks: t.blocks, moduleCodes: t.moduleCodes, blind, conflicts, lexicon: HOUSE_LEXICON });
  await db.insert(genScores).values({ projectId: ctx.project.id, stage: "spec", overall: score.overall, data: score, reason: "Consistency and blind-reader pass", documentId: t.documentId, createdBy: ctx.run.requestedBy });
  await changed(ctx.project.id, "findings");
  const count = (s: string) => valid.filter((f) => f.severity === s).length;
  return { documentId: t.documentId, findings: valid.length, blocking: count("blocking"), major: count("major"), minor: count("minor"), ambiguity: score.overall };
}

// ================================================================== section rewrite (SPEC-05)

export async function stepRewrite(ctx: StepContext) {
  const suggestionId = String(ctx.run.input.suggestionId);
  const [s] = await db.select().from(genSuggestions).where(eq(genSuggestions.id, suggestionId));
  if (!s || s.projectId !== ctx.project.id) throw new UserFacingError("Suggestion not found.");
  const actor = await requesterActor(ctx);
  const loaded = await specs.loadSpec(actor, s.documentId);
  let range;
  try {
    range = sectionRange(loaded.blocks, s.headingId);
  } catch {
    throw new UserFacingError("The section no longer exists in the draft.");
  }
  const current = loaded.blocks.slice(range.start, range.end);
  const now = rangeHashes(current);
  const unchanged = Object.keys(now).length === Object.keys(s.baseHashes).length && Object.entries(now).every(([id, h]) => s.baseHashes[id] === h);
  if (!unchanged) {
    await db.update(genSuggestions).set({ status: "stale", error: "The section was edited before the rewrite started. Ask again to rewrite the current text." }).where(eq(genSuggestions.id, s.id));
    await changed(ctx.project.id, "suggestion");
    return { status: "stale" };
  }
  const b = await loadBundle(ctx.project.id);
  const index = evidenceIndexOf(b);
  const outline = b.state?.outline ?? null;
  const dossier = renderDossier({ ...dossierInput(b, { modules: true, understanding: true, register: "all", evidence: true }), outline });
  const out = await callStep(ctx, "rewrite", {
    dossier,
    user: rewriteUser({ sectionKey: s.sectionKey, sectionTitle: s.sectionTitle, actorName: actor.name, instruction: s.instruction, currentSection: renderWithAnchors(current).text }),
    fixture: "rewrite",
    allowedText: `${allowedOf(b)}\n${loaded.blocks.map(blockText).join("\n")}\n${s.instruction}`,
    heuristic: () => heuristicRewrite(current, s.instruction, s.sectionKey),
    sectionKey: s.sectionKey,
    repairWording: true,
  });
  const suggestion = buildRewriteSuggestion(loaded.blocks, s.headingId, { ...out.data, sectionKey: s.sectionKey }, indexMap(index));
  const proposed = normalizeParents(parseBody({ blocks: suggestion.proposed }).blocks);
  await db
    .update(genSuggestions)
    .set({ status: "ready", proposed, verification: suggestion.verification, withdrawn: suggestion.withdrawn, side: suggestion.side, traceLinks: Object.fromEntries(suggestion.traceLinks), error: null })
    .where(eq(genSuggestions.id, s.id));
  await changed(ctx.project.id, "suggestion");
  return { status: "ready", proposedBlocks: proposed.length, withdrawn: suggestion.withdrawn.length, downgraded: suggestion.verification.filter((v) => v.downgraded).length, model: out.model, promptVersion: out.promptVersion };
}
