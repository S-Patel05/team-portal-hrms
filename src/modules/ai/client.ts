import "server-only";
import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { ZodType } from "zod";
import { db, type DbOrTx } from "@/platform/db/client";
import { env } from "@/platform/env";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { employees } from "@/modules/org/schema";
import { VaultAccessError, withSecret } from "@/modules/vault/broker";
import { aiBudgetReservations, aiBudgetSettings, aiUsageEvents } from "./schema";
import { checkBudget, costMicros, estimateCostMicros, estimateTokens, type NormalizedUsage } from "./cost";
import { credentialMonthSpentMicros, getBudgetSettings, getTaskSetting, monthSpentMicros, resolvePrice } from "./settings";
import { credentialFamily, formatMicros, monthKey, type AiProviderId, type AiTaskKey } from "./types";
import { FakeProvider } from "./providers/fake";
import { providerForCredential } from "./providers";
import { assertAiEgressSafe } from "./egress";
import { AiProviderError, type AiProvider, type GenerateRequest, type GenerateResult } from "./providers/types";
import { ChainOutputError, CredentialSkip, chainNote, runChain, type ChainCredential, type ChainTask, type Verdict } from "./chain";
import { loadChain, markCredentialFailure, markCredentialSuccess } from "./chain-store";

/**
 * Metered AI calls (worker only). Every call: passes the egress guard (no legal names, no stored
 * prices), resolves the task's model + effort (AIP-02), then walks the CREDENTIAL CHAIN (AIP-01):
 * the enabled API keys in the admin's order, across Anthropic, OpenAI, Google Gemini and xAI.
 * Per attempt it checks the monthly budget, the run's cap and the credential's own monthly cap
 * BEFORE calling and reserves the worst-case cost (AIP-04), opens that credential's key through the
 * vault broker (AIP-06), and records actual usage with the credential, provider and model, cache
 * and thinking tokens and a price snapshot (AIP-03), also for failures. Rate limits, overload,
 * server and connection errors and exhausted credit fail over to the next credential (with a
 * Retry-After cool-down); a rejected key is flagged "needs attention". A model missing from the
 * price table is never metered at $0.
 *
 * Dev: the deterministic FakeProvider serves every call when AI_PROVIDER=fake, or when the chain
 * is empty outside production.
 */

export class BudgetStopError extends Error {
  constructor(
    readonly reason: "monthly_budget" | "run_cap",
    message: string,
  ) {
    super(message);
    this.name = "BudgetStopError";
  }
}

export class AiNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiNotConfiguredError";
  }
}

export interface AiCallContext {
  taskKey: AiTaskKey;
  projectId?: string | null;
  runId?: string | null;
  stepKey?: string | null;
  /** Employee who asked for the work (usage is attributed to them). */
  employeeId?: string | null;
  /**
   * The run's cap and spend for the per-run cap check. `spentMicros` is read inside the budget
   * lock; `addSpent`, when given, books the actual cost in the same transaction that releases
   * the reservation, so a parallel step never sees the cost in neither place.
   */
  run?: { capMicros: number; spentMicros: (conn: DbOrTx) => Promise<number>; addSpent?: (conn: DbOrTx, micros: number) => Promise<void> };
}

export type AiRequest = Omit<GenerateRequest, "model" | "effort" | "maxOutputTokens"> & { maxOutputTokens?: number };

export interface AiCallResult extends GenerateResult {
  /** Total cost of the call, every chain attempt included. */
  costMicros: number;
  /** The chain credential that answered (null in simulated mode or for a legacy key). */
  credentialId: string | null;
  /** Set when the answer came from another provider/model than the task asked for (also a run warning). */
  chainNote: string | null;
}

let fakeOverride: AiProvider | null = null;
/** Tests: swap the provider used in fake mode. */
export function setFakeProviderForTests(p: AiProvider | null) {
  fakeOverride = p;
}

export type ProviderFactory = (cred: ChainCredential, key: string) => AiProvider;
let factoryOverride: ProviderFactory | null = null;
/** Tests: build chain providers with this factory (no network); the chain runs even when AI_PROVIDER=fake. */
export function setProviderFactoryForTests(f: ProviderFactory | null) {
  factoryOverride = f;
}
/** The factory chain calls and credential tests use (the real adapters unless a test swapped it). */
export function providerFactory(): ProviderFactory {
  return factoryOverride ?? providerForCredential;
}

function estimateInputTokens(req: AiRequest): number {
  let n = estimateTokens(req.system.map((s) => s.text).join("\n"));
  for (const m of req.messages) {
    if (typeof m.content === "string") n += estimateTokens(m.content);
    else
      for (const p of m.content) {
        if (p.type === "text") n += estimateTokens(p.text);
        else if (p.type === "pdf") n += Math.ceil((p.base64.length * 0.75) / 1024) * 400; // ~400 tokens per KB of PDF (text + page image)
        else n += 1600; // image
      }
  }
  return n;
}

async function superAdminIds() {
  const admins = await db.select({ id: employees.id }).from(employees).where(inArray(employees.role, ["super_admin"]));
  return admins.map((a) => a.id);
}

async function warnSuperAdmins(month: string, warnAtPercent: number) {
  const [row] = await db.select().from(aiBudgetSettings).where(eq(aiBudgetSettings.id, "default")).limit(1);
  if (!row || row.warnedForMonth === month) return;
  await db.update(aiBudgetSettings).set({ warnedForMonth: month }).where(eq(aiBudgetSettings.id, "default"));
  await notify({
    to: await superAdminIds(),
    type: "ai.budget.warning",
    title: `AI spend has passed ${warnAtPercent}% of this month’s budget`,
    body: "Runs stop automatically when the budget is reached. Review usage or raise the budget in AI & vault.",
    href: "/admin/ai",
    dedupeKey: `ai-budget-warning:${month}`,
  });
}

async function warnUnpriced(models: { model: string; pricedAs: string }[], month: string) {
  if (models.length === 0) return;
  const to = await superAdminIds();
  for (const m of models) {
    await notify({
      to,
      type: "ai.price.unknown",
      title: `${m.model} has no price in the AI price table`,
      body: `Its calls are being costed at the ${m.pricedAs} price so budgets still hold. Add its real price in AI & vault.`,
      href: "/admin/ai?tab=prices",
      dedupeKey: `ai-price-unknown:${m.model}:${month}`,
    });
  }
}

// ------------------------------------------------------------------ budget reservations

/** One advisory lock serializes every reserve/settle, so check + reserve is atomic across workers. */
const BUDGET_LOCK_KEY = 7_302_041;
/** A reservation left by a crashed worker stops counting after this long. */
export const RESERVATION_TTL_MS = 2 * 60 * 60_000;

async function lockBudget(tx: DbOrTx) {
  await tx.execute(sql`select pg_advisory_xact_lock(${BUDGET_LOCK_KEY})`);
}

async function reservedMicros(tx: DbOrTx, where: ReturnType<typeof and>) {
  const [r] = await tx.select({ total: sql<string>`coalesce(sum(${aiBudgetReservations.amountMicros}), 0)` }).from(aiBudgetReservations).where(where);
  return Number(r?.total ?? 0);
}

/**
 * Pre-flight check that also RESERVES the attempt's worst-case cost (AIP-04): parallel steps of one
 * run, and concurrent runs, each see the others' in-flight reservations, so together they can
 * never pass a cap that one call alone would cross. A credential with its own monthly cap is
 * skipped (`CredentialSkip`), not a stop: the chain moves on to the next credential.
 */
export async function reserveBudget(
  ctx: Pick<AiCallContext, "runId" | "run"> & { taskKey: string },
  month: string,
  estimate: number,
  credential: { id: string; capMicros: number } | null,
): Promise<{ reservationId: string; warn: boolean; warnAtPercent: number }> {
  return db.transaction(async (tx) => {
    await lockBudget(tx);
    const now = new Date();
    await tx.delete(aiBudgetReservations).where(lt(aiBudgetReservations.expiresAt, new Date(now.getTime() - 24 * 60 * 60_000)));
    const budget = await getBudgetSettings(tx);
    const live = gt(aiBudgetReservations.expiresAt, now);
    const monthSpent = (await monthSpentMicros(month, tx)) + (await reservedMicros(tx, and(eq(aiBudgetReservations.month, month), live)));
    let runSpent = 0;
    if (ctx.run) {
      runSpent = await ctx.run.spentMicros(tx);
      if (ctx.runId) runSpent += await reservedMicros(tx, and(eq(aiBudgetReservations.runId, ctx.runId), live));
    }
    const decision = checkBudget({
      monthSpent,
      monthlyBudget: budget.monthlyBudgetMicros,
      runSpent,
      runCap: ctx.run?.capMicros ?? 0,
      estimate,
      warnAtPercent: budget.warnAtPercent,
    });
    if (!decision.ok) throw new BudgetStopError(decision.reason, decision.message);
    if (credential && credential.capMicros > 0) {
      const spent = (await credentialMonthSpentMicros(credential.id, month, tx)) + (await reservedMicros(tx, and(eq(aiBudgetReservations.credentialId, credential.id), eq(aiBudgetReservations.month, month), live)));
      if (spent + estimate > credential.capMicros) throw new CredentialSkip("cap", `Its monthly cap of ${formatMicros(credential.capMicros)} would be crossed.`);
    }
    const [row] = await tx
      .insert(aiBudgetReservations)
      .values({ month, runId: ctx.runId ?? null, taskKey: ctx.taskKey, credentialId: credential?.id ?? null, amountMicros: estimate, expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS) })
      .returning({ id: aiBudgetReservations.id });
    return { reservationId: row.id, warn: decision.warn, warnAtPercent: budget.warnAtPercent };
  });
}

type UsageResult = { iterations: { model: string; usage: NormalizedUsage }[]; stopReason?: GenerateResult["stopReason"]; requestId?: string | null } | null;

export interface UsageAttribution {
  provider: AiProviderId;
  /** Model the attempt asked for (pricing fallback for iterations the table does not know). */
  model: string;
  credentialId: string | null;
  chainNote?: string | null;
}

export async function recordUsage(
  tx: DbOrTx,
  ctx: Pick<AiCallContext, "projectId" | "runId" | "stepKey" | "employeeId"> & { taskKey: string },
  who: UsageAttribution,
  result: UsageResult,
  outcome: "ok" | "refusal" | "max_tokens" | "error",
  latencyMs: number,
  month: string,
): Promise<{ total: number; unpriced: { model: string; pricedAs: string }[] }> {
  const iterations = result?.iterations.length ? result.iterations : [{ model: who.model, usage: null }];
  let total = 0;
  const unpriced: { model: string; pricedAs: string }[] = [];
  for (const it of iterations) {
    // Fallback iterations are billed at their own model's rate; an unpriced model is costed
    // at the attempt model's price (or the dearest known), never at 0.
    const price = await resolvePrice(who.provider, it.model, { fallbackModel: who.model }, tx);
    const cost = it.usage ? costMicros(it.usage, price) : 0;
    total += cost;
    if (!price.known && !unpriced.some((u) => u.model === it.model)) unpriced.push({ model: it.model, pricedAs: price.pricedAs });
    await tx.insert(aiUsageEvents).values({
      provider: who.provider,
      model: it.model,
      taskKey: ctx.taskKey,
      projectId: ctx.projectId ?? null,
      runId: ctx.runId ?? null,
      stepKey: ctx.stepKey ?? null,
      employeeId: ctx.employeeId ?? null,
      inputTokens: it.usage?.inputTokens ?? 0,
      outputTokens: it.usage?.outputTokens ?? 0,
      cacheReadTokens: it.usage?.cacheReadTokens ?? 0,
      cacheWrite5mTokens: it.usage?.cacheWrite5mTokens ?? 0,
      cacheWrite1hTokens: it.usage?.cacheWrite1hTokens ?? 0,
      thinkingTokens: it.usage?.thinkingTokens ?? 0,
      costMicros: cost,
      priceSnapshot: {
        inputPerMTok: price.inputPerMTok,
        outputPerMTok: price.outputPerMTok,
        cacheReadPerMTok: price.cacheReadPerMTok,
        cacheWrite5mPerMTok: price.cacheWrite5mPerMTok,
        cacheWrite1hPerMTok: price.cacheWrite1hPerMTok,
      },
      outcome,
      unpriced: !price.known,
      pricedAs: price.known ? null : price.pricedAs,
      stopReason: result?.stopReason ?? null,
      latencyMs,
      providerRequestId: result?.requestId ?? null,
      credentialId: who.credentialId,
      chainNote: who.chainNote ?? null,
      month,
    });
  }
  return { total, unpriced };
}

/** Record actual usage, release the reservation and book the run's spend in ONE transaction. */
export async function settle(
  reservationId: string,
  ctx: Pick<AiCallContext, "projectId" | "runId" | "stepKey" | "employeeId" | "run"> & { taskKey: string },
  who: UsageAttribution,
  result: UsageResult,
  outcome: "ok" | "refusal" | "max_tokens" | "error" | null,
  latencyMs: number,
  month: string,
): Promise<number> {
  const { total, unpriced } = await db.transaction(async (tx) => {
    await lockBudget(tx);
    const usage = outcome ? await recordUsage(tx, ctx, who, result, outcome, latencyMs, month) : { total: 0, unpriced: [] };
    await tx.delete(aiBudgetReservations).where(eq(aiBudgetReservations.id, reservationId));
    if (usage.total > 0 && ctx.run?.addSpent) await ctx.run.addSpent(tx, usage.total);
    return usage;
  });
  await warnUnpriced(unpriced, month).catch((err) => logger.warn({ err }, "unpriced-model notice failed"));
  return total;
}

function chainActive(): boolean {
  return Boolean(factoryOverride) || env().AI_PROVIDER !== "fake";
}

/**
 * The provider, model and effort a call for `taskKey` would use right now (what `callAi` resolves
 * for the chain's first eligible credential), for idempotency keys: a cached step output is only
 * reused for the same provider/model/effort.
 */
export async function resolveAiTask(taskKey: AiTaskKey): Promise<{ provider: AiProviderId; model: string; effort: string }> {
  const task = await getTaskSetting(taskKey);
  if (!chainActive()) return { provider: "fake", model: task.model, effort: task.effort };
  return { provider: task.provider, model: task.model, effort: task.effort };
}

function outcomeOf(r: GenerateResult): "ok" | "refusal" | "max_tokens" {
  return r.stopReason === "refusal" ? "refusal" : r.stopReason === "max_tokens" ? "max_tokens" : "ok";
}

/** One metered call on one provider (no chain): simulated mode. */
async function callSingle(ctx: AiCallContext, req: AiRequest, provider: AiProvider, providerId: AiProviderId, model: string, effort: GenerateRequest["effort"], maxOutputTokens: number): Promise<AiCallResult> {
  const price = await resolvePrice(providerId, model);
  const month = monthKey();
  const estimate = estimateCostMicros(estimateInputTokens(req), maxOutputTokens, price);
  const reservation = await reserveBudget(ctx, month, estimate, null);
  if (reservation.warn) await warnSuperAdmins(month, reservation.warnAtPercent).catch((err) => logger.warn({ err }, "budget warning failed"));
  const who: UsageAttribution = { provider: providerId, model, credentialId: null };
  const started = Date.now();
  let result: GenerateResult;
  try {
    result = await provider.generate({ ...req, model, effort, maxOutputTokens });
  } catch (err) {
    await settle(reservation.reservationId, ctx, who, null, "error", Date.now() - started, month).catch((e) => logger.error({ err: e }, "usage record failed"));
    throw err;
  }
  const cost = await settle(reservation.reservationId, ctx, who, result, outcomeOf(result), Date.now() - started, month);
  return { ...result, costMicros: cost, credentialId: null, chainNote: null };
}

/** A vault refusal for a chain credential's key means the credential itself is broken: flag it, fail over. */
function vaultFailure(err: unknown): AiProviderError | null {
  if (err instanceof VaultAccessError) return new AiProviderError(`The vault refused this credential’s key (${err.message.replace(/\.$/, "")}). Replace the key.`, false, undefined, "invalid_auth");
  return null;
}

export interface CallAiOptions {
  /** Structured output check per attempt: "retry" asks the same credential once more, then fails over. */
  validate?: (result: GenerateResult) => Verdict;
}

/** Make one metered call for an engine task, walking the credential chain. */
export async function callAi(ctx: AiCallContext, req: AiRequest, opts: CallAiOptions = {}): Promise<AiCallResult> {
  // BUILD-CONTRACT §9 + PROP-04: no legal name and no stored price ever leaves in a prompt.
  await assertAiEgressSafe(ctx, req);
  const task = await getTaskSetting(ctx.taskKey);
  const maxOutputTokens = req.maxOutputTokens ?? task.maxOutputTokens;

  const creds = chainActive() ? await loadChain() : [];
  if (!chainActive() || (creds.length === 0 && env().NODE_ENV !== "production" && !factoryOverride)) {
    return callSingle(ctx, req, fakeOverride ?? new FakeProvider(), "fake", task.model, task.effort, maxOutputTokens);
  }
  if (creds.length === 0) throw new AiNotConfiguredError("No AI credential is set up. A Super Admin can add API keys in Admin → AI.");

  const month = monthKey();
  const chainTask: ChainTask = { taskKey: ctx.taskKey, provider: task.provider, model: task.model };
  // Every attempt is metered (failed ones too); the call's cost is their sum.
  let total = 0;
  const estimateIn = estimateInputTokens(req);
  // Streamed text belongs to one attempt. When an attempt that already streamed fails over (or its
  // answer is retried for structure), the caller is told to drop that partial text first, so the
  // live view and anything rebuilt from the deltas never shows two answers glued together.
  let streamed = false;
  const onText = req.onText
    ? (delta: string) => {
        streamed = true;
        req.onText!(delta);
      }
    : undefined;
  const outcome = await runChain<AiCallResult>(creds, chainTask, {
    attempt: async (cred, model) => {
      const provider = credentialFamily(cred.type);
      const price = await resolvePrice(provider, model);
      const estimate = estimateCostMicros(estimateIn, maxOutputTokens, price);
      const reservation = await reserveBudget(ctx, month, estimate, cred.id ? { id: cred.id, capMicros: cred.monthlyCapMicros } : null);
      if (reservation.warn) await warnSuperAdmins(month, reservation.warnAtPercent).catch((err) => logger.warn({ err }, "budget warning failed"));
      const note = chainNote(chainTask, cred, model);
      const who: UsageAttribution = { provider, model, credentialId: cred.id, chainNote: note };
      if (streamed) {
        streamed = false;
        req.onRestart?.();
      }
      const started = Date.now();
      let result: GenerateResult;
      try {
        result = await withSecret(cred.secretId, { purpose: `ai.${ctx.taskKey}`, kind: "ai_provider", projectId: ctx.projectId ?? null, runId: ctx.runId ?? null }, (h) =>
          h.use((key) => (factoryOverride ?? providerForCredential)(cred, key)).generate({ ...req, onText, model, effort: task.effort, maxOutputTokens }),
        );
      } catch (err) {
        total += await settle(reservation.reservationId, ctx, { ...who, chainNote: null }, null, "error", Date.now() - started, month).catch((e) => {
          logger.error({ err: e }, "usage record failed");
          return 0;
        });
        throw vaultFailure(err) ?? err;
      }
      const cost = await settle(reservation.reservationId, ctx, who, result, outcomeOf(result), Date.now() - started, month);
      total += cost;
      return { ...result, costMicros: cost, credentialId: cred.id, chainNote: note };
    },
    validate: opts.validate ? (r) => opts.validate!(r) : undefined,
    onFailure: async (cred, _model, err) => {
      logger.warn({ credentialId: cred.id, kind: err.kind, status: err.status, taskKey: ctx.taskKey, runId: ctx.runId ?? null }, "AI credential failed; trying the next one");
      await markCredentialFailure(cred.id, err).catch((e) => logger.warn({ err: e }, "credential health update failed"));
    },
    onSuccess: async (cred) => {
      await markCredentialSuccess(cred.id).catch((e) => logger.warn({ err: e }, "credential health update failed"));
    },
  });

  const note = outcome.note;
  if (note && ctx.runId && ctx.projectId) {
    // A run warning the team sees live and in the run history: which provider/model answered.
    try {
      const { emitRunEvent } = await import("@/modules/engine/runs");
      await emitRunEvent(db, { id: ctx.runId, projectId: ctx.projectId }, "step.progress", { stepKey: ctx.stepKey ?? null, note: note.slice(0, 200), warning: true });
    } catch (err) {
      logger.warn({ err }, "chain warning event failed");
    }
  }
  return { ...outcome.result, costMicros: total, chainNote: note };
}

export class StructuredOutputError extends AiProviderError {
  constructor(message: string) {
    super(message, false);
    this.name = "StructuredOutputError";
  }
}

/** Parse + validate a structured answer. Exported for tests. */
export function checkJson<T>(result: GenerateResult, validator: ZodType<T>): { ok: true; data: T } | { ok: false; verdict: Verdict; message: string } {
  if (result.stopReason === "refusal") return { ok: false, verdict: "stop", message: "The model declined this request." };
  if (result.stopReason === "max_tokens") return { ok: false, verdict: "stop", message: "The model ran out of output room before finishing." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.text);
  } catch {
    return { ok: false, verdict: "retry", message: "The model returned malformed JSON." };
  }
  const checked = validator.safeParse(parsed);
  if (!checked.success) return { ok: false, verdict: "retry", message: "The model’s output did not match the expected schema." };
  return { ok: true, data: checked.data };
}

/**
 * Structured call: provider-enforced JSON Schema, then zod validation (never trust output). A
 * malformed or mismatching answer is retried once on the same credential, then the chain fails over,
 * so a cross-provider answer is held to the same schema.
 */
export async function callAiJson<T>(
  ctx: AiCallContext,
  req: AiRequest & { jsonSchema: NonNullable<GenerateRequest["jsonSchema"]> },
  validator: ZodType<T>,
): Promise<{ data: T; result: AiCallResult }> {
  let result: AiCallResult;
  try {
    result = await callAi(ctx, req, {
      validate: (r) => {
        const c = checkJson(r, validator);
        return c.ok ? "ok" : c.verdict;
      },
    });
  } catch (err) {
    if (err instanceof ChainOutputError) throw new StructuredOutputError(err.message);
    throw err;
  }
  const c = checkJson(result, validator);
  if (!c.ok) throw new StructuredOutputError(c.message);
  return { data: c.data, result };
}
