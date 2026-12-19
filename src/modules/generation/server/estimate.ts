import "server-only";
import { estimateTokens } from "@/modules/ai/cost";
import { getBudgetSettings, getTaskSetting, monthSpentMicros, resolvePrice } from "@/modules/ai/settings";
import { monthKey, type AiTaskKey } from "@/modules/ai/types";
import { env } from "@/platform/env";
import { READER_SYSTEM } from "@/modules/engine/quarantine";
import { AI_SECTION_KEYS } from "../model/schemas";
import { renderDossier } from "../model/context";
import { estimateRun, judgeEstimate, TYPICAL_OUTPUT, type PlannedCall } from "../model/estimate";
import type { EstimateDTO } from "../model/dto";
import { GEN_BASE_SYSTEM } from "../prompts/base";
import { BLIND_READER_SYSTEM, BLUEPRINT_SYSTEM, CONSISTENCY_SYSTEM, MAX_OUTPUT, OUTLINE_SYSTEM, QUESTIONS_SYSTEM, SECTION_SYSTEM, UNDERSTANDING_SYSTEM } from "../prompts/steps";
import { dossierInput, evidenceIndexOf, type ProjectBundle } from "./context";

export type EstimateKind = EstimateDTO["kind"];


const t = estimateTokens;

/** Build the planned calls for an action from the project's real prompt sizes, then price them. */
export async function estimateFor(b: ProjectBundle, kind: EstimateKind, opts: { specTokens?: number; modules?: number; sectionTokens?: number } = {}): Promise<EstimateDTO> {
  const tasks = new Map<AiTaskKey, Awaited<ReturnType<typeof resolvePrice>>>();
  const priceFor = async (task: AiTaskKey) => {
    if (!tasks.has(task)) {
      const s = await getTaskSetting(task);
      tasks.set(task, await resolvePrice(s.provider, s.model));
    }
    return tasks.get(task)!;
  };
  const calls: PlannedCall[] = [];
  const base = t(GEN_BASE_SYSTEM);
  const modules = opts.modules ?? (b.state?.confirmedModules.length || b.understanding?.data.modules.length || 4);
  const understandingTokens = b.understanding ? t(JSON.stringify(b.understanding.data)) : 2_500;

  if (kind === "elicit") {
    for (const s of b.sources.filter((x) => !x.digest)) {
      calls.push({ label: `Read “${s.title.slice(0, 40)}”`, prefixKey: "reader", cachedPrefixTokens: t(READER_SYSTEM), inputTokens: t(s.text) + 200, expectedOutputTokens: TYPICAL_OUTPUT.reader, maxOutputTokens: 16_000, price: await priceFor("reader") });
    }
    const evidence = t(JSON.stringify(evidenceIndexOf(b))) + (b.sources.filter((x) => !x.digest).length * 1_500);
    calls.push({ label: "Structured understanding", prefixKey: "understanding", cachedPrefixTokens: base + t(UNDERSTANDING_SYSTEM) + evidence + understandingTokens, inputTokens: 120, expectedOutputTokens: TYPICAL_OUTPUT.understanding, maxOutputTokens: MAX_OUTPUT.understanding, price: await priceFor("analysis") });
    calls.push({ label: "Clarifying questions", prefixKey: "questions", cachedPrefixTokens: base + t(QUESTIONS_SYSTEM) + understandingTokens + 1_500, inputTokens: 120, expectedOutputTokens: TYPICAL_OUTPUT.questions, maxOutputTokens: MAX_OUTPUT.questions, price: await priceFor("analysis") });
  }
  if (kind === "blueprint") {
    const dossier = t(renderDossier(dossierInput(b, { draftModules: true, understanding: true, register: "answered", evidence: true })));
    calls.push({ label: "Build Blueprint", prefixKey: "blueprint", cachedPrefixTokens: base + t(BLUEPRINT_SYSTEM) + dossier, inputTokens: 80, expectedOutputTokens: TYPICAL_OUTPUT.blueprint, maxOutputTokens: MAX_OUTPUT.blueprint, price: await priceFor("generation") });
  }
  if (kind === "spec") {
    const dossier = t(renderDossier(dossierInput(b, { modules: true, understanding: true, register: "all", evidence: true })));
    const gen = await priceFor("generation");
    calls.push({ label: "Outline", prefixKey: "outline", cachedPrefixTokens: base + t(OUTLINE_SYSTEM) + dossier, inputTokens: 150, expectedOutputTokens: TYPICAL_OUTPUT.outline, maxOutputTokens: MAX_OUTPUT.outline, price: gen });
    for (const k of AI_SECTION_KEYS) calls.push({ label: `Section: ${k.replace(/_/g, " ")}`, prefixKey: "section", cachedPrefixTokens: base + t(SECTION_SYSTEM) + dossier + 2_000, inputTokens: 400, expectedOutputTokens: TYPICAL_OUTPUT.section, maxOutputTokens: MAX_OUTPUT.section, price: gen });
    for (let i = 0; i < modules; i++) calls.push({ label: `Module section ${i + 1}`, prefixKey: "section", cachedPrefixTokens: base + t(SECTION_SYSTEM) + dossier + 2_000, inputTokens: 500, expectedOutputTokens: TYPICAL_OUTPUT.module, maxOutputTokens: MAX_OUTPUT.section, price: gen });
  }
  if (kind === "spec" || kind === "review") {
    const specTokens = opts.specTokens ?? 9_000 + modules * 3_500;
    const review = await priceFor("review");
    calls.push({ label: "Consistency pass", prefixKey: "consistency", cachedPrefixTokens: base + t(CONSISTENCY_SYSTEM), inputTokens: specTokens + 800, expectedOutputTokens: TYPICAL_OUTPUT.consistency, maxOutputTokens: MAX_OUTPUT.consistency, price: review });
    for (let i = 0; i < modules; i++) {
      for (const persona of ["developer", "estimator"]) {
        calls.push({ label: `Blind reader ${i + 1} (${persona})`, prefixKey: `blind-${i}`, cachedPrefixTokens: t(BLIND_READER_SYSTEM) + Math.round(specTokens / 3), inputTokens: 60, expectedOutputTokens: TYPICAL_OUTPUT.blindReader, maxOutputTokens: MAX_OUTPUT.blindReader, price: review });
      }
    }
  }
  if (kind === "rewrite") {
    const dossier = t(renderDossier(dossierInput(b, { modules: true, understanding: true, register: "all", evidence: true })));
    calls.push({ label: "Section rewrite", prefixKey: "section", cachedPrefixTokens: base + t(SECTION_SYSTEM) + dossier, inputTokens: (opts.sectionTokens ?? 2_500) + 600, expectedOutputTokens: TYPICAL_OUTPUT.rewrite, maxOutputTokens: MAX_OUTPUT.rewrite, price: await priceFor("generation") });
  }

  const estimate = estimateRun(calls);
  const budget = await getBudgetSettings();
  const spent = await monthSpentMicros(monthKey());
  const verdict = judgeEstimate(estimate, { perRunCapMicros: budget.perRunCapMicros, monthlyBudgetMicros: budget.monthlyBudgetMicros, monthSpentMicros: spent });
  return {
    kind,
    estimate,
    verdict,
    perRunCapMicros: budget.perRunCapMicros,
    monthLeftMicros: budget.monthlyBudgetMicros > 0 ? Math.max(0, budget.monthlyBudgetMicros - spent) : null,
    simulated: env().AI_PROVIDER === "fake",
  };
}
