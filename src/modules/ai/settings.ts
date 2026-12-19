import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { aiBudgetSettings, aiModelPrices, aiTaskSettings, aiUsageEvents } from "./schema";
import { AI_TASKS, DEFAULT_MODEL, isAiProviderName, usdToMicros, type AiEffort, type AiProviderName, type AiTaskKey } from "./types";
import type { PriceSnapshot } from "./cost";

/** Shared (web + worker) readers for AI configuration. No authorization here: callers authorize. */

export interface TaskSetting {
  taskKey: AiTaskKey;
  provider: AiProviderName;
  model: string;
  effort: AiEffort;
  maxOutputTokens: number;
  updatedAt: Date | null;
}

export interface BudgetSetting {
  monthlyBudgetMicros: number;
  perRunCapMicros: number;
  warnAtPercent: number;
  warnedForMonth: string | null;
  updatedAt: Date | null;
}

export const DEFAULT_BUDGET: BudgetSetting = {
  monthlyBudgetMicros: usdToMicros(250),
  perRunCapMicros: usdToMicros(15),
  warnAtPercent: 80,
  warnedForMonth: null,
  updatedAt: null,
};

export async function getTaskSettings(conn: DbOrTx = db): Promise<TaskSetting[]> {
  const rows = await conn.select().from(aiTaskSettings);
  const by = new Map(rows.map((r) => [r.taskKey, r]));
  return AI_TASKS.map((t) => {
    const r = by.get(t.key);
    return {
      taskKey: t.key,
      provider: r && isAiProviderName(r.provider) ? r.provider : "anthropic",
      model: r?.model ?? DEFAULT_MODEL,
      effort: (r?.effort ?? t.defaultEffort) as AiEffort,
      maxOutputTokens: r?.maxOutputTokens ?? (t.key === "reader" ? 16_000 : 32_000),
      updatedAt: r?.updatedAt ?? null,
    };
  });
}

export async function getTaskSetting(taskKey: AiTaskKey, conn: DbOrTx = db): Promise<TaskSetting> {
  const all = await getTaskSettings(conn);
  return all.find((t) => t.taskKey === taskKey)!;
}

export async function getBudgetSettings(conn: DbOrTx = db): Promise<BudgetSetting> {
  const [row] = await conn.select().from(aiBudgetSettings).where(eq(aiBudgetSettings.id, "default")).limit(1);
  if (!row) return DEFAULT_BUDGET;
  return {
    monthlyBudgetMicros: row.monthlyBudgetMicros,
    perRunCapMicros: row.perRunCapMicros,
    warnAtPercent: row.warnAtPercent,
    warnedForMonth: row.warnedForMonth,
    updatedAt: row.updatedAt,
  };
}

const ZERO_PRICE: PriceSnapshot = { inputPerMTok: 0, outputPerMTok: 0, cacheReadPerMTok: 0, cacheWrite5mPerMTok: 0, cacheWrite1hPerMTok: 0 };

/**
 * Price for a model. The fake provider is priced as the model it stands in for, so dev
 * usage and budgets behave like production (rows are still labelled provider "fake").
 */
export async function getPrice(provider: string, model: string, conn: DbOrTx = db): Promise<PriceSnapshot & { known: boolean }> {
  const rows = await conn.select().from(aiModelPrices).where(eq(aiModelPrices.modelId, model));
  const row = rows.find((r) => r.provider === provider) ?? rows[0];
  if (!row) return { ...ZERO_PRICE, known: false };
  return {
    inputPerMTok: row.inputPerMTok,
    outputPerMTok: row.outputPerMTok,
    cacheReadPerMTok: row.cacheReadPerMTok,
    cacheWrite5mPerMTok: row.cacheWrite5mPerMTok,
    cacheWrite1hPerMTok: row.cacheWrite1hPerMTok,
    known: true,
  };
}

export interface ResolvedPrice extends PriceSnapshot {
  /** The model had its own active row in the price table. */
  known: boolean;
  /** The row whose price was used (the model itself when known). */
  pricedAs: string;
}

function snapshotOf(row: typeof aiModelPrices.$inferSelect): PriceSnapshot {
  return {
    inputPerMTok: row.inputPerMTok,
    outputPerMTok: row.outputPerMTok,
    cacheReadPerMTok: row.cacheReadPerMTok,
    cacheWrite5mPerMTok: row.cacheWrite5mPerMTok,
    cacheWrite1hPerMTok: row.cacheWrite1hPerMTok,
  };
}

/** The dearest default (Fable-tier) price, used only when the price table is empty. */
function conservativePrice(): PriceSnapshot & { modelId: string } {
  const p = [...DEFAULT_PRICES].sort((a, b) => b.output - a.output)[0];
  const r = defaultPriceRow(p);
  return { modelId: p.modelId, inputPerMTok: r.inputPerMTok, outputPerMTok: r.outputPerMTok, cacheReadPerMTok: r.cacheReadPerMTok, cacheWrite5mPerMTok: r.cacheWrite5mPerMTok, cacheWrite1hPerMTok: r.cacheWrite1hPerMTok };
}

/**
 * Price for metering and budget checks: never zero for a model that is missing from the table
 * (a refusal fallback target, or an id the API reports differently). Falls back to the task
 * model's price, then to the dearest active price of the provider, then to the dearest default.
 */
export async function resolvePrice(provider: string, model: string, opts: { fallbackModel?: string } = {}, conn: DbOrTx = db): Promise<ResolvedPrice> {
  const exact = await getPrice(provider, model, conn);
  if (exact.known) return { ...exact, pricedAs: model };
  if (opts.fallbackModel && opts.fallbackModel !== model) {
    const task = await getPrice(provider, opts.fallbackModel, conn);
    if (task.known) return { ...task, known: false, pricedAs: opts.fallbackModel };
  }
  const rows = await conn.select().from(aiModelPrices).where(eq(aiModelPrices.active, true));
  const pool = rows.filter((r) => provider === "fake" || r.provider === provider);
  const dearest = (pool.length ? pool : rows).sort((a, b) => b.outputPerMTok - a.outputPerMTok || b.inputPerMTok - a.inputPerMTok)[0];
  if (dearest) return { ...snapshotOf(dearest), known: false, pricedAs: dearest.modelId };
  const { modelId, ...price } = conservativePrice();
  return { ...price, known: false, pricedAs: modelId };
}

export async function monthSpentMicros(month: string, conn: DbOrTx = db): Promise<number> {
  const [r] = await conn
    .select({ total: sql<string>`coalesce(sum(${aiUsageEvents.costMicros}), 0)` })
    .from(aiUsageEvents)
    .where(eq(aiUsageEvents.month, month));
  return Number(r?.total ?? 0);
}

export async function projectMonthSpentMicros(projectId: string, month: string, conn: DbOrTx = db): Promise<number> {
  const [r] = await conn
    .select({ total: sql<string>`coalesce(sum(${aiUsageEvents.costMicros}), 0)` })
    .from(aiUsageEvents)
    .where(and(eq(aiUsageEvents.projectId, projectId), eq(aiUsageEvents.month, month)));
  return Number(r?.total ?? 0);
}

/** This month's recorded spend on one chain credential (per-credential caps). */
export async function credentialMonthSpentMicros(credentialId: string, month: string, conn: DbOrTx = db): Promise<number> {
  const [r] = await conn
    .select({ total: sql<string>`coalesce(sum(${aiUsageEvents.costMicros}), 0)` })
    .from(aiUsageEvents)
    .where(and(eq(aiUsageEvents.credentialId, credentialId), eq(aiUsageEvents.month, month)));
  return Number(r?.total ?? 0);
}

export interface DefaultPrice {
  provider: AiProviderName;
  modelId: string;
  label: string;
  input: number;
  output: number;
  cacheRead: number;
}

/**
 * Default price table, USD per 1M tokens, from the providers' published pricing pages as of
 * 2026-11-25 (from the providers' published price lists). Super Admin edits these in Admin → AI; usage
 * rows snapshot the price used. Rows marked "verify" were not stated unambiguously.
 *
 * Cache writes (`defaultPriceRow`): Anthropic 1.25x input (5-minute TTL) and 2x (1-hour TTL);
 * OpenAI 1.25x (30-minute TTL, stored in the short column) and 2.5x (12-hour TTL, long column);
 * Gemini and xAI cache implicitly and bill no writes.
 *
 * Not modelled per call (so the table errs high where it matters): OpenAI's long-context surcharge
 * above 272K input tokens, and xAI's 2x above 200K prompt tokens. Gemini 4 Carbon and Argon carry
 * their post-promotion price ($4 / $20, from 2026-12-01) so budgets never under-count; the
 * promotional $2 / $10 runs until 2026-11-30.
 */
export const DEFAULT_PRICES: DefaultPrice[] = [
  { provider: "anthropic", modelId: "claude-opus-5-5", label: "Claude Opus 5.5", input: 4, output: 20, cacheRead: 0.2 },
  { provider: "anthropic", modelId: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", input: 2, output: 10, cacheRead: 0.1 },
  { provider: "anthropic", modelId: "claude-haiku-5-5", label: "Claude Haiku 5.5", input: 0.1, output: 0.5, cacheRead: 0.01 },
  { provider: "anthropic", modelId: "claude-fable-5-2", label: "Claude Fable 5.2", input: 8, output: 40, cacheRead: 0.2 },
  // Server-side refusal fallback targets (`fallbacks: "default"` on Opus 5.5 / Sonnet 5.5): a
  // declined turn can be served, and billed, by one of these.
  { provider: "anthropic", modelId: "claude-opus-5", label: "Claude Opus 5 (backup model)", input: 5, output: 25, cacheRead: 0.5 },
  { provider: "anthropic", modelId: "claude-opus-4-8", label: "Claude Opus 4.8 (backup model)", input: 5, output: 25, cacheRead: 0.5 },
  { provider: "anthropic", modelId: "claude-sonnet-5", label: "Claude Sonnet 5 (backup model)", input: 2, output: 10, cacheRead: 0.2 },
  { provider: "openai", modelId: "gpt-6.2-astra", label: "GPT-6.2 Astra", input: 8, output: 40, cacheRead: 0.4 },
  { provider: "openai", modelId: "gpt-6.2-sol", label: "GPT-6.2 Sol", input: 2, output: 10, cacheRead: 0.1 },
  { provider: "openai", modelId: "gpt-6.1-terra", label: "GPT-6.1 Terra", input: 1, output: 5, cacheRead: 0.05 },
  { provider: "openai", modelId: "gpt-6-luna", label: "GPT-6 Luna", input: 0.1, output: 0.5, cacheRead: 0.01 },
  { provider: "openai", modelId: "gpt-5", label: "GPT-5 (verify current pricing)", input: 1.25, output: 10, cacheRead: 0.125 },
  { provider: "gemini", modelId: "gemini-4-carbon", label: "Gemini 4 Carbon (from 2026-12-01; promo $2/$10 until then)", input: 4, output: 20, cacheRead: 0.2 },
  { provider: "gemini", modelId: "gemini-4-argon", label: "Gemini 4 Argon (from 2026-12-01; promo $2/$10 until then)", input: 4, output: 20, cacheRead: 0.2 },
  { provider: "gemini", modelId: "gemini-4-neon", label: "Gemini 4 Neon", input: 3, output: 15, cacheRead: 0.15 },
  { provider: "gemini", modelId: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", input: 1.5, output: 7.5, cacheRead: 0.075 },
  { provider: "gemini", modelId: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", input: 0.3, output: 2.5, cacheRead: 0.03 },
  { provider: "xai", modelId: "grok-4.7", label: "Grok 4.7 (2x above 200K prompt tokens)", input: 2, output: 6, cacheRead: 0.5 },
  { provider: "xai", modelId: "grok-4.3", label: "Grok 4.3 (2x above 200K prompt tokens)", input: 1.25, output: 2.5, cacheRead: 0.2 },
];

export function defaultPriceRow(p: DefaultPrice) {
  const writes = p.provider === "anthropic" ? [1.25, 2] : p.provider === "openai" ? [1.25, 2.5] : [1, 1];
  return {
    provider: p.provider,
    modelId: p.modelId,
    label: p.label,
    inputPerMTok: usdToMicros(p.input),
    outputPerMTok: usdToMicros(p.output),
    cacheReadPerMTok: usdToMicros(p.cacheRead),
    cacheWrite5mPerMTok: usdToMicros(p.input * writes[0]),
    cacheWrite1hPerMTok: usdToMicros(p.input * writes[1]),
  };
}

