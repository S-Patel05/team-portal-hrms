/**
 * Module "ai" — owner: ENGINE.
 * Provider/model configuration, the price table, budgets, and the append-only usage
 * ledger (AIP-02, AIP-03, AIP-04). Money here is integer MICRO-dollars (1e-6 USD) because
 * individual calls cost fractions of a cent.
 */
import { bigint, boolean, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, timestamps, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { projects } from "../clients/schema";
import { vaultSecrets } from "../vault/schema";

export const aiProviderEnum = pgEnum("ai_provider", ["anthropic", "openai", "fake", "gemini", "xai"]);
export const aiEffortEnum = pgEnum("ai_effort", ["low", "medium", "high", "xhigh", "max"]);
export const aiCallOutcomeEnum = pgEnum("ai_call_outcome", ["ok", "refusal", "max_tokens", "error"]);
/**
 * Credential chain types (API keys only; no subscription sign-in). The `*_compatible` types are
 * admin-configured endpoints (corporate proxies) with their own base URL and token, speaking the
 * Anthropic Messages API or the OpenAI Responses API.
 */
export const aiCredentialTypeEnum = pgEnum("ai_credential_type", ["anthropic", "openai", "gemini", "xai", "anthropic_compatible", "openai_compatible"]);
export const aiCredentialTestEnum = pgEnum("ai_credential_test", ["untested", "testing", "ok", "failed"]);

const micros = (name: string) => bigint(name, { mode: "number" });

/** Super-Admin-editable price table, USD micro-dollars per 1M tokens. */
export const aiModelPrices = pgTable(
  "ai_model_prices",
  {
    id: pk(),
    provider: aiProviderEnum("provider").notNull(),
    modelId: text("model_id").notNull(),
    label: text("label").notNull(),
    inputPerMTok: micros("input_per_mtok").notNull(),
    outputPerMTok: micros("output_per_mtok").notNull(),
    cacheReadPerMTok: micros("cache_read_per_mtok").notNull(),
    cacheWrite5mPerMTok: micros("cache_write_5m_per_mtok").notNull(),
    cacheWrite1hPerMTok: micros("cache_write_1h_per_mtok").notNull(),
    contextWindow: integer("context_window").notNull().default(1_000_000),
    active: boolean("active").notNull().default(true),
    updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("ai_model_prices_uq").on(t.provider, t.modelId)],
);

/** Per-task model + effort (AIP-02). `taskKey` is one of AI_TASKS. */
export const aiTaskSettings = pgTable("ai_task_settings", {
  taskKey: text("task_key").primaryKey(),
  provider: aiProviderEnum("provider").notNull().default("anthropic"),
  model: text("model").notNull(),
  effort: aiEffortEnum("effort").notNull().default("medium"),
  maxOutputTokens: integer("max_output_tokens").notNull().default(32_000),
  updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
  ...timestamps(),
});

/** Single-row budget settings (id = "default"). */
export const aiBudgetSettings = pgTable("ai_budget_settings", {
  id: text("id").primaryKey(),
  monthlyBudgetMicros: micros("monthly_budget_micros").notNull(),
  perRunCapMicros: micros("per_run_cap_micros").notNull(),
  warnAtPercent: integer("warn_at_percent").notNull().default(80),
  /** Month (YYYY-MM) for which the "approaching budget" notice was already sent. */
  warnedForMonth: text("warned_for_month"),
  updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
  ...timestamps(),
});

/** Append-only usage ledger: one row per provider call (or per fallback iteration). */
export const aiUsageEvents = pgTable(
  "ai_usage_events",
  {
    id: pk(),
    provider: aiProviderEnum("provider").notNull(),
    model: text("model").notNull(),
    taskKey: text("task_key").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    runId: uuid("run_id"),
    stepKey: text("step_key"),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "set null" }),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWrite5mTokens: integer("cache_write_5m_tokens").notNull().default(0),
    cacheWrite1hTokens: integer("cache_write_1h_tokens").notNull().default(0),
    /** Reasoning tokens (already included in outputTokens; recorded for visibility). */
    thinkingTokens: integer("thinking_tokens").notNull().default(0),
    costMicros: micros("cost_micros").notNull().default(0),
    /** Prices used at write time, so later price edits never rewrite history. */
    priceSnapshot: jsonb("price_snapshot").$type<Record<string, number>>().notNull(),
    outcome: aiCallOutcomeEnum("outcome").notNull().default("ok"),
    /**
     * The model had no row in the price table (e.g. a server-side refusal fallback target), so
     * the call was costed at `pricedAs`'s price instead of 0. Super Admins are notified.
     */
    unpriced: boolean("unpriced").notNull().default(false),
    pricedAs: text("priced_as"),
    stopReason: text("stop_reason"),
    latencyMs: integer("latency_ms"),
    providerRequestId: text("provider_request_id"),
    /** The chain credential that served (or failed) this attempt; null for simulated calls. */
    credentialId: uuid("credential_id").references(() => aiCredentials.id, { onDelete: "set null" }),
    /** Set when the answer came from a different provider/model than the task asked for. */
    chainNote: text("chain_note"),
    /** UTC month bucket "YYYY-MM" for fast budget sums. */
    month: text("month").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("ai_usage_month_idx").on(t.month),
    index("ai_usage_credential_idx").on(t.credentialId, t.month),
    index("ai_usage_project_idx").on(t.projectId, t.month),
    index("ai_usage_run_idx").on(t.runId),
  ],
);

/**
 * Worst-case cost reserved by an AI call that has passed the pre-flight budget check and has
 * not finished yet (AIP-04). Budget checks count these, so parallel calls cannot all pass
 * against the same pre-call spend. Deleted when the call settles; `expiresAt` bounds a
 * reservation left behind by a crashed worker.
 */
export const aiBudgetReservations = pgTable(
  "ai_budget_reservations",
  {
    id: pk(),
    month: text("month").notNull(),
    runId: uuid("run_id"),
    taskKey: text("task_key").notNull(),
    /** Credential the reserved attempt will use (per-credential monthly caps count these too). */
    credentialId: uuid("credential_id"),
    amountMicros: micros("amount_micros").notNull(),
    expiresAt: tstz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("ai_budget_reservations_month_idx").on(t.month, t.expiresAt), index("ai_budget_reservations_run_idx").on(t.runId)],
);

/**
 * The credential chain (AIP-01): every AI call walks the enabled credentials in `priority`
 * order and fails over on rate limits, overload, server/connection errors and exhausted
 * credit. The key itself lives write-only in the vault (`secretId`); this row carries only
 * routing, model mapping, caps and health. A removed credential keeps its row (usage
 * attribution) with `removedAt` set, and its vault secret is revoked.
 */
export const aiCredentials = pgTable(
  "ai_credentials",
  {
    id: pk(),
    type: aiCredentialTypeEnum("type").notNull(),
    label: text("label").notNull(),
    secretId: uuid("secret_id")
      .notNull()
      .references(() => vaultSecrets.id, { onDelete: "restrict" }),
    /** Lower runs first. */
    priority: integer("priority").notNull(),
    /** False = paused by an admin (skipped by the chain). */
    enabled: boolean("enabled").notNull().default(true),
    /** Model for tasks with no mapping here when the task's own model belongs to another provider. */
    defaultModel: text("default_model"),
    /** Per engine task: task key ("analysis", "generation", ...) → model id on this credential. */
    modelMap: jsonb("model_map").$type<Partial<Record<string, string>>>().notNull().default({}),
    /** Compatible endpoints only: base URL, and for Anthropic-compatible how the token is sent. */
    baseUrl: text("base_url"),
    /** "x-api-key" (default) | "bearer". */
    authHeader: text("auth_header"),
    /** 0 = no per-credential cap. Micro-dollars per UTC month. */
    monthlyCapMicros: micros("monthly_cap_micros").notNull().default(0),
    /** Temporary limit (429/529/5xx/connection/credit): skipped until this moment. */
    coolingUntil: tstz("cooling_until"),
    coolingReason: text("cooling_reason"),
    /** Permanent failure (rejected key): skipped until an admin rotates, tests or resumes it. */
    needsAttention: boolean("needs_attention").notNull().default(false),
    attentionReason: text("attention_reason"),
    lastSuccessAt: tstz("last_success_at"),
    lastErrorAt: tstz("last_error_at"),
    /** Sanitized: our own message for the error class, never the provider payload or the key. */
    lastError: text("last_error"),
    lastErrorKind: text("last_error_kind"),
    testStatus: aiCredentialTestEnum("test_status").notNull().default("untested"),
    testMessage: text("test_message"),
    testedAt: tstz("tested_at"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    removedAt: tstz("removed_at"),
    removedBy: uuid("removed_by").references(() => employees.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("ai_credentials_secret_uq").on(t.secretId), index("ai_credentials_priority_idx").on(t.removedAt, t.priority)],
);

/** "Test chain" results: one row per request, completed by the worker. */
export const aiChainChecks = pgTable("ai_chain_checks", {
  id: pk(),
  status: aiCredentialTestEnum("status").notNull().default("testing"),
  requestedBy: uuid("requested_by").references(() => employees.id, { onDelete: "set null" }),
  answeredBy: uuid("answered_by").references(() => aiCredentials.id, { onDelete: "set null" }),
  model: text("model"),
  /** One entry per credential tried: label, outcome and a sanitized message. */
  attempts: jsonb("attempts").$type<ChainAttempt[]>().notNull().default([]),
  message: text("message"),
  createdAt: createdAt(),
  finishedAt: tstz("finished_at"),
});

export interface ChainAttempt {
  credentialId: string;
  label: string;
  /** "ok" | an error kind | "skipped:<why>". */
  outcome: string;
  message: string;
}

export type AiCredentialRow = typeof aiCredentials.$inferSelect;
export type AiUsageRow = typeof aiUsageEvents.$inferSelect;
export type AiModelPriceRow = typeof aiModelPrices.$inferSelect;
