import "server-only";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, NotFoundError } from "@/platform/errors";
import { employees } from "@/modules/org/schema";
import { projects } from "@/modules/clients/schema";
import { aiBudgetSettings, aiCredentials, aiModelPrices, aiTaskSettings, aiUsageEvents } from "./schema";
import { getBudgetSettings, getTaskSettings, monthSpentMicros } from "./settings";
import { AI_EFFORTS, isAiProviderName, isAiTaskKey, monthKey, usdToMicros, type AiEffort, type AiProviderName } from "./types";

/**
 * AI configuration and usage for Super Admins (AIP-02, AIP-03, AIP-04). Every function
 * requires `ai.manage`; changes are audited.
 */

export async function getAiOverview(actor: Actor) {
  authorize(actor, "ai.manage");
  const month = monthKey();
  const [tasks, budget, prices, spent] = await Promise.all([
    getTaskSettings(),
    getBudgetSettings(),
    db.select().from(aiModelPrices).orderBy(asc(aiModelPrices.provider), asc(aiModelPrices.modelId)),
    monthSpentMicros(month),
  ]);
  return { month, tasks, budget, prices, spent };
}

export async function updateTaskSetting(actor: Actor, input: { taskKey: string; provider: AiProviderName; model: string; effort: AiEffort; maxOutputTokens: number }) {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  if (!isAiTaskKey(input.taskKey)) throw new DomainError("Unknown task.");
  if (!isAiProviderName(input.provider)) throw new DomainError("Unknown provider.");
  if (!AI_EFFORTS.includes(input.effort)) throw new DomainError("Unknown effort level.");
  const model = input.model.trim();
  const [known] = await db
    .select({ id: aiModelPrices.id, active: aiModelPrices.active })
    .from(aiModelPrices)
    .where(and(eq(aiModelPrices.provider, input.provider), eq(aiModelPrices.modelId, model)))
    .limit(1);
  if (!known || !known.active) throw new DomainError("Pick a model from the price table (add it there first).", { model: ["Not in the price table"] });
  const maxOutputTokens = Math.min(Math.max(Math.round(input.maxOutputTokens), 1024), 128_000);
  await db.transaction(async (tx) => {
    await tx
      .insert(aiTaskSettings)
      .values({ taskKey: input.taskKey, provider: input.provider, model, effort: input.effort, maxOutputTokens, updatedBy: actor.employeeId })
      .onConflictDoUpdate({
        target: aiTaskSettings.taskKey,
        set: { provider: input.provider, model, effort: input.effort, maxOutputTokens, updatedBy: actor.employeeId, updatedAt: new Date() },
      });
    await audit(actor, "ai.task.update", { type: "ai_task", id: null }, { task: input.taskKey, provider: input.provider, model, effort: input.effort, maxOutputTokens }, { tx });
  });
}

export async function updateBudget(actor: Actor, input: { monthlyBudgetUsd: number; perRunCapUsd: number; warnAtPercent: number }) {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  if (!(input.monthlyBudgetUsd >= 0) || input.monthlyBudgetUsd > 1_000_000) throw new DomainError("Enter a monthly budget between $0 and $1,000,000.", { monthlyBudgetUsd: ["Out of range"] });
  if (!(input.perRunCapUsd >= 0) || input.perRunCapUsd > 10_000) throw new DomainError("Enter a per-run cap between $0 and $10,000.", { perRunCapUsd: ["Out of range"] });
  if (input.perRunCapUsd > input.monthlyBudgetUsd && input.monthlyBudgetUsd > 0) {
    throw new DomainError("The per-run cap cannot be larger than the monthly budget.", { perRunCapUsd: ["Larger than the monthly budget"] });
  }
  const warn = Math.min(Math.max(Math.round(input.warnAtPercent), 10), 100);
  const values = {
    monthlyBudgetMicros: usdToMicros(input.monthlyBudgetUsd),
    perRunCapMicros: usdToMicros(input.perRunCapUsd),
    warnAtPercent: warn,
    updatedBy: actor.employeeId,
  };
  await db.transaction(async (tx) => {
    await tx
      .insert(aiBudgetSettings)
      .values({ id: "default", ...values })
      .onConflictDoUpdate({ target: aiBudgetSettings.id, set: { ...values, warnedForMonth: null, updatedAt: new Date() } });
    await audit(actor, "ai.budget.update", { type: "ai_budget", id: null }, { warnAtPercent: warn }, { tx, sensitive: true });
  });
}

export async function upsertModelPrice(
  actor: Actor,
  input: { id?: string | null; provider: AiProviderName; modelId: string; label: string; inputUsd: number; outputUsd: number; cacheReadUsd: number; cacheWrite5mUsd: number; cacheWrite1hUsd: number; active: boolean },
) {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  if (!isAiProviderName(input.provider)) throw new DomainError("Unknown provider.");
  const modelId = input.modelId.trim();
  if (!/^[a-z0-9][a-z0-9.\-:/]{1,80}$/i.test(modelId)) throw new DomainError("Enter the provider’s exact model id.", { modelId: ["Invalid model id"] });
  for (const k of ["inputUsd", "outputUsd", "cacheReadUsd", "cacheWrite5mUsd", "cacheWrite1hUsd"] as const) {
    if (!(input[k] >= 0) || input[k] > 1000) throw new DomainError("Prices are USD per million tokens between 0 and 1,000.", { [k]: ["Out of range"] });
  }
  const values = {
    provider: input.provider,
    modelId,
    label: input.label.trim() || modelId,
    inputPerMTok: usdToMicros(input.inputUsd),
    outputPerMTok: usdToMicros(input.outputUsd),
    cacheReadPerMTok: usdToMicros(input.cacheReadUsd),
    cacheWrite5mPerMTok: usdToMicros(input.cacheWrite5mUsd),
    cacheWrite1hPerMTok: usdToMicros(input.cacheWrite1hUsd),
    active: input.active,
    updatedBy: actor.employeeId,
  };
  await db.transaction(async (tx) => {
    if (input.id) {
      const res = await tx.update(aiModelPrices).set(values).where(eq(aiModelPrices.id, input.id)).returning({ id: aiModelPrices.id });
      if (res.length === 0) throw new NotFoundError("Model not found.");
    } else {
      await tx.insert(aiModelPrices).values(values).onConflictDoUpdate({ target: [aiModelPrices.provider, aiModelPrices.modelId], set: values });
    }
    await audit(actor, "ai.price.update", { type: "ai_model", id: input.id ?? null }, { provider: input.provider, model: modelId, active: input.active }, { tx });
  });
}

// ------------------------------------------------------------------ usage (AIP-03)

export interface UsageMonthRow {
  month: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  thinkingTokens: number;
  costMicros: number;
}

export async function usageByMonth(actor: Actor, months = 6): Promise<UsageMonthRow[]> {
  authorize(actor, "ai.manage");
  const since = new Date();
  since.setUTCMonth(since.getUTCMonth() - (months - 1), 1);
  const rows = await db
    .select({
      month: aiUsageEvents.month,
      calls: sql<number>`count(*)::int`,
      inputTokens: sql<number>`coalesce(sum(${aiUsageEvents.inputTokens}),0)::bigint`,
      outputTokens: sql<number>`coalesce(sum(${aiUsageEvents.outputTokens}),0)::bigint`,
      cacheReadTokens: sql<number>`coalesce(sum(${aiUsageEvents.cacheReadTokens}),0)::bigint`,
      cacheWriteTokens: sql<number>`coalesce(sum(${aiUsageEvents.cacheWrite5mTokens} + ${aiUsageEvents.cacheWrite1hTokens}),0)::bigint`,
      thinkingTokens: sql<number>`coalesce(sum(${aiUsageEvents.thinkingTokens}),0)::bigint`,
      costMicros: sql<number>`coalesce(sum(${aiUsageEvents.costMicros}),0)::bigint`,
    })
    .from(aiUsageEvents)
    .where(gte(aiUsageEvents.month, monthKey(since)))
    .groupBy(aiUsageEvents.month)
    .orderBy(desc(aiUsageEvents.month));
  return rows.map((r) => ({
    month: r.month,
    calls: Number(r.calls),
    inputTokens: Number(r.inputTokens),
    outputTokens: Number(r.outputTokens),
    cacheReadTokens: Number(r.cacheReadTokens),
    cacheWriteTokens: Number(r.cacheWriteTokens),
    thinkingTokens: Number(r.thinkingTokens),
    costMicros: Number(r.costMicros),
  }));
}

export interface UsageProjectRow {
  projectId: string | null;
  projectName: string;
  clientName: string | null;
  calls: number;
  tokens: number;
  costMicros: number;
}

export async function usageByProject(actor: Actor, month: string): Promise<UsageProjectRow[]> {
  authorize(actor, "ai.manage");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new DomainError("Invalid month.");
  const rows = await db
    .select({
      projectId: aiUsageEvents.projectId,
      projectName: sql<string | null>`max(${projects.name})`,
      clientName: sql<string | null>`max((select c.name from clients c where c.id = ${projects.clientId}))`,
      calls: sql<number>`count(*)::int`,
      tokens: sql<number>`coalesce(sum(${aiUsageEvents.inputTokens} + ${aiUsageEvents.outputTokens} + ${aiUsageEvents.cacheReadTokens} + ${aiUsageEvents.cacheWrite5mTokens} + ${aiUsageEvents.cacheWrite1hTokens}),0)::bigint`,
      costMicros: sql<number>`coalesce(sum(${aiUsageEvents.costMicros}),0)::bigint`,
    })
    .from(aiUsageEvents)
    .leftJoin(projects, eq(projects.id, aiUsageEvents.projectId))
    .where(eq(aiUsageEvents.month, month))
    .groupBy(aiUsageEvents.projectId)
    .orderBy(desc(sql`coalesce(sum(${aiUsageEvents.costMicros}),0)`));
  return rows.map((r) => ({
    projectId: r.projectId,
    projectName: r.projectName ?? "No project (platform checks)",
    clientName: r.clientName,
    calls: Number(r.calls),
    tokens: Number(r.tokens),
    costMicros: Number(r.costMicros),
  }));
}

export async function recentCalls(actor: Actor, limit = 25) {
  authorize(actor, "ai.manage");
  return db
    .select({
      id: aiUsageEvents.id,
      createdAt: aiUsageEvents.createdAt,
      provider: aiUsageEvents.provider,
      model: aiUsageEvents.model,
      taskKey: aiUsageEvents.taskKey,
      projectName: projects.name,
      employeeName: employees.displayName,
      inputTokens: aiUsageEvents.inputTokens,
      outputTokens: aiUsageEvents.outputTokens,
      cacheReadTokens: aiUsageEvents.cacheReadTokens,
      cacheWrite5mTokens: aiUsageEvents.cacheWrite5mTokens,
      cacheWrite1hTokens: aiUsageEvents.cacheWrite1hTokens,
      thinkingTokens: aiUsageEvents.thinkingTokens,
      costMicros: aiUsageEvents.costMicros,
      outcome: aiUsageEvents.outcome,
      latencyMs: aiUsageEvents.latencyMs,
      credentialLabel: aiCredentials.label,
      chainNote: aiUsageEvents.chainNote,
    })
    .from(aiUsageEvents)
    .leftJoin(projects, eq(projects.id, aiUsageEvents.projectId))
    .leftJoin(employees, eq(employees.id, aiUsageEvents.employeeId))
    .leftJoin(aiCredentials, eq(aiCredentials.id, aiUsageEvents.credentialId))
    .orderBy(desc(aiUsageEvents.createdAt))
    .limit(limit);
}
