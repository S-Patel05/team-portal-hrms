import "server-only";
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { env } from "@/platform/env";
import { audit } from "@/platform/audit";
import { assertWritable, authorize } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { jobQueue } from "@/platform/jobs";
import { DomainError, NotFoundError } from "@/platform/errors";
import { vaultSecrets } from "@/modules/vault/schema";
import { createAiCredentialSecret, revokeSecret, rotateAiCredentialSecret } from "@/modules/vault/service";
import { aiBudgetReservations, aiChainChecks, aiCredentials, aiUsageEvents, type AiCredentialRow } from "./schema";
import { clearCredentialHealth, nextPriority } from "./chain-store";
import {
  AI_CREDENTIAL_TYPES,
  MAPPED_TASK_KEYS,
  PROVIDER_LABELS,
  credentialFamily,
  isCompatibleType,
  modelFamily,
  monthKey,
  usdToMicros,
  type AiCredentialType,
  type CredentialModelMap,
} from "./types";

/**
 * The credential chain, Super Admin side (AIP-01): many API keys across Anthropic, OpenAI, Google
 * Gemini and xAI (plus optional compatible endpoints), each with a label, per-task model mapping,
 * an optional monthly cap, paused/enabled, and a priority the engine walks in order. Keys go
 * write-only into the vault (masked last 4); tests run in the worker, the only process that can
 * decrypt. Every function requires `ai.manage`; putting a key into the vault (add, replace, a new
 * endpoint URL) or revoking one also requires `vault.manage`. Every change is audited.
 */

export const TEST_CREDENTIAL_JOB = "ai.credential.test";
export const TEST_CHAIN_JOB = "ai.chain.test";

const MODEL_ID = /^[a-z0-9][a-z0-9.\-:/_@]{0,99}$/i;

export type CredentialState = "working" | "untested" | "testing" | "paused" | "needs_attention" | "cooling" | "capped" | "failed";

export interface CredentialView {
  id: string;
  type: AiCredentialType;
  provider: ReturnType<typeof credentialFamily>;
  label: string;
  priority: number;
  enabled: boolean;
  state: CredentialState;
  stateDetail: string | null;
  last4: string;
  fingerprint: string;
  keyVersion: number;
  baseUrl: string | null;
  authHeader: string | null;
  modelMap: CredentialModelMap;
  defaultModel: string | null;
  monthlyCapMicros: number;
  monthSpentMicros: number;
  coolingUntil: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  testStatus: "untested" | "testing" | "ok" | "failed";
  testMessage: string | null;
  testedAt: Date | null;
  createdAt: Date;
}

export interface CredentialInput {
  type: AiCredentialType;
  label: string;
  apiKey: string;
  baseUrl?: string | null;
  authHeader?: "x-api-key" | "bearer" | null;
  modelMap?: CredentialModelMap;
  defaultModel?: string | null;
  monthlyCapUsd?: number;
  enabled?: boolean;
}

export interface CredentialUpdate {
  label: string;
  baseUrl?: string | null;
  /** Required when a compatible endpoint's base URL changes: the stored token never follows a new URL. */
  apiKey?: string | null;
  authHeader?: "x-api-key" | "bearer" | null;
  modelMap: CredentialModelMap;
  defaultModel?: string | null;
  monthlyCapUsd: number;
}

// ------------------------------------------------------------------ validation (pure, exported for tests)

const PRIVATE_HOST = /^(localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|\[::1\]|[a-z0-9-]+\.(local|internal|lan|corp|home\.arpa))$/i;
/**
 * Never an endpoint, over http or https: link-local (cloud metadata lives at 169.254.169.254 and
 * fd00:ec2::254), "this network" 0.0.0.0/8, IPv6 link-local/unspecified/mapped, and the cloud
 * metadata host names.
 */
const FORBIDDEN_HOST = /^(169\.254(?:\.\d{1,3}){2}|0(?:\.\d{1,3}){3}|100\.100\.100\.200|\[(?:fe[89ab][0-9a-f]?:[^\]]*|::|::ffff:[^\]]*|fd00:ec2::254)\]|metadata|metadata\.google\.internal|metadata\.azure\.internal|instance-data(?:\.ec2\.internal)?)$/i;

/** Whether the server allows the compatible-endpoint credential type (`AI_COMPATIBLE_ENDPOINTS`, off by default). */
export function compatibleEndpointsEnabled(): boolean {
  return env().AI_COMPATIBLE_ENDPOINTS === true;
}

function assertCompatibleAllowed() {
  if (!compatibleEndpointsEnabled()) {
    throw new DomainError("Compatible endpoints are turned off on this server. Use an API key from one of the four providers, or ask the operator to set AI_COMPATIBLE_ENDPOINTS.", { type: ["Not enabled"] });
  }
}

/**
 * Base URL of an admin-configured compatible endpoint (corporate proxy). Unlike connectors (whose
 * SSRF guard stays strict), localhost and private addresses ARE allowed here, because only a
 * Super Admin can set it and a proxy is usually on the internal network. Plain http only for
 * those internal hosts; no credentials, query or fragment in the URL.
 */
export function validateEndpointUrl(raw: string): string {
  const v = raw.trim();
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new DomainError("Enter the endpoint’s full base URL, e.g. https://llm-proxy.example.com/v1.", { baseUrl: ["Not a URL"] });
  }
  if (v.length > 300) throw new DomainError("That URL is too long.", { baseUrl: ["Too long"] });
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new DomainError("Use an http(s) URL.", { baseUrl: ["Use https"] });
  if (u.username || u.password) throw new DomainError("Put the token in the token field, not in the URL.", { baseUrl: ["No credentials in the URL"] });
  if (u.search || u.hash) throw new DomainError("Leave out query strings and fragments.", { baseUrl: ["No query or fragment"] });
  if (FORBIDDEN_HOST.test(u.hostname)) throw new DomainError("That address is reserved (link-local or cloud metadata) and cannot be an AI endpoint.", { baseUrl: ["Reserved address"] });
  if (u.protocol === "http:" && !PRIVATE_HOST.test(u.hostname)) throw new DomainError("Use https for an endpoint outside your network.", { baseUrl: ["Use https"] });
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** Per-task models for one credential: known task keys, plausible ids, and the right provider for first-party keys. */
export function validateModelMap(type: AiCredentialType, map: CredentialModelMap | undefined, defaultModel?: string | null): { modelMap: CredentialModelMap; defaultModel: string | null } {
  const out: CredentialModelMap = {};
  const family = credentialFamily(type);
  const check = (field: string, model: string) => {
    if (!MODEL_ID.test(model)) throw new DomainError("Enter the provider’s exact model id.", { [field]: ["Invalid model id"] });
    const f = modelFamily(model);
    if (!isCompatibleType(type) && f && f !== family) {
      throw new DomainError(`${model} is a ${PROVIDER_LABELS[f]} model; this is a ${PROVIDER_LABELS[family]} key.`, { [field]: [`Use a ${PROVIDER_LABELS[family]} model`] });
    }
  };
  for (const [k, v] of Object.entries(map ?? {})) {
    if (!(MAPPED_TASK_KEYS as readonly string[]).includes(k) && k !== "reader") throw new DomainError("Unknown task.");
    const model = (v ?? "").trim();
    if (!model) continue;
    check(`model_${k}`, model);
    out[k as keyof CredentialModelMap] = model;
  }
  const d = defaultModel?.trim() || null;
  if (d) check("defaultModel", d);
  return { modelMap: out, defaultModel: d };
}

function capMicros(usd: number | undefined): number {
  const v = usd ?? 0;
  if (!(v >= 0) || v > 1_000_000) throw new DomainError("Enter a monthly cap between $0 and $1,000,000 (0 = no cap).", { monthlyCapUsd: ["Out of range"] });
  return usdToMicros(v);
}

function labelOf(raw: string): string {
  const v = raw.trim();
  if (!v) throw new DomainError("Give the credential a name, e.g. “Anthropic main”.", { label: ["Required"] });
  if (v.length > 80) throw new DomainError("Keep the name under 80 characters.", { label: ["Too long"] });
  return v;
}

// ------------------------------------------------------------------ views

export function credentialState(r: Pick<AiCredentialRow, "enabled" | "needsAttention" | "attentionReason" | "coolingUntil" | "coolingReason" | "testStatus" | "testMessage" | "lastSuccessAt" | "monthlyCapMicros">, spent: number, now = new Date()): { state: CredentialState; detail: string | null } {
  if (!r.enabled) return { state: "paused", detail: "Paused: the engine skips it." };
  if (r.needsAttention) return { state: "needs_attention", detail: r.attentionReason };
  if (r.testStatus === "testing") return { state: "testing", detail: null };
  if (r.coolingUntil && r.coolingUntil > now) return { state: "cooling", detail: r.coolingReason };
  if (r.monthlyCapMicros > 0 && spent >= r.monthlyCapMicros) return { state: "capped", detail: "This month’s cap is reached." };
  if (r.testStatus === "failed") return { state: "failed", detail: r.testMessage };
  if (r.testStatus === "ok" || r.lastSuccessAt) return { state: "working", detail: null };
  return { state: "untested", detail: null };
}

async function getRow(id: string): Promise<AiCredentialRow> {
  const [row] = await db.select().from(aiCredentials).where(and(eq(aiCredentials.id, id), isNull(aiCredentials.removedAt))).limit(1);
  if (!row) throw new NotFoundError("Credential not found.");
  return row;
}

export async function listCredentials(actor: Actor): Promise<CredentialView[]> {
  authorize(actor, "ai.manage");
  const month = monthKey();
  const rows = await db
    .select({ c: aiCredentials, last4: vaultSecrets.last4, fingerprint: vaultSecrets.fingerprint, version: vaultSecrets.currentVersion })
    .from(aiCredentials)
    .innerJoin(vaultSecrets, eq(vaultSecrets.id, aiCredentials.secretId))
    .where(isNull(aiCredentials.removedAt))
    .orderBy(asc(aiCredentials.priority), asc(aiCredentials.createdAt));
  const ids = rows.map((r) => r.c.id);
  const spend = ids.length
    ? await db
        .select({ id: aiUsageEvents.credentialId, total: sql<string>`coalesce(sum(${aiUsageEvents.costMicros}), 0)` })
        .from(aiUsageEvents)
        .where(and(inArray(aiUsageEvents.credentialId, ids), eq(aiUsageEvents.month, month)))
        .groupBy(aiUsageEvents.credentialId)
    : [];
  const reserved = ids.length
    ? await db
        .select({ id: aiBudgetReservations.credentialId, total: sql<string>`coalesce(sum(${aiBudgetReservations.amountMicros}), 0)` })
        .from(aiBudgetReservations)
        .where(and(inArray(aiBudgetReservations.credentialId, ids), eq(aiBudgetReservations.month, month), gt(aiBudgetReservations.expiresAt, new Date())))
        .groupBy(aiBudgetReservations.credentialId)
    : [];
  const spentBy = new Map(spend.map((s) => [s.id, Number(s.total)]));
  const reservedBy = new Map(reserved.map((s) => [s.id, Number(s.total)]));
  return rows.map(({ c, last4, fingerprint, version }) => {
    const spent = spentBy.get(c.id) ?? 0;
    const { state, detail } = credentialState(c, spent + (reservedBy.get(c.id) ?? 0));
    return {
      id: c.id,
      type: c.type,
      provider: credentialFamily(c.type),
      label: c.label,
      priority: c.priority,
      enabled: c.enabled,
      state,
      stateDetail: detail,
      last4,
      fingerprint,
      keyVersion: version,
      baseUrl: c.baseUrl,
      authHeader: c.authHeader,
      modelMap: (c.modelMap ?? {}) as CredentialModelMap,
      defaultModel: c.defaultModel,
      monthlyCapMicros: c.monthlyCapMicros,
      monthSpentMicros: spent,
      coolingUntil: c.coolingUntil,
      lastSuccessAt: c.lastSuccessAt,
      lastError: c.lastError,
      testStatus: c.testStatus,
      testMessage: c.testMessage,
      testedAt: c.testedAt,
      createdAt: c.createdAt,
    };
  });
}

// ------------------------------------------------------------------ writes

export async function createCredential(actor: Actor, input: CredentialInput): Promise<{ id: string }> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  authorize(actor, "vault.manage");
  if (!AI_CREDENTIAL_TYPES.includes(input.type)) throw new DomainError("Unknown credential type.");
  const label = labelOf(input.label);
  const compatible = isCompatibleType(input.type);
  if (compatible) assertCompatibleAllowed();
  const baseUrl = compatible ? validateEndpointUrl(input.baseUrl ?? "") : null;
  const authHeader = input.type === "anthropic_compatible" ? (input.authHeader === "bearer" ? "bearer" : "x-api-key") : null;
  const { modelMap, defaultModel } = validateModelMap(input.type, input.modelMap, input.defaultModel);
  if (compatible && !modelMap.analysis && !defaultModel) {
    throw new DomainError("Name the model this endpoint serves (at least the default model).", { defaultModel: ["Required for a compatible endpoint"] });
  }
  const monthlyCapMicros = capMicros(input.monthlyCapUsd);
  return db.transaction(async (tx) => {
    const secret = await createAiCredentialSecret(tx, actor, { type: input.type, value: input.apiKey, label });
    const [row] = await tx
      .insert(aiCredentials)
      .values({
        type: input.type,
        label,
        secretId: secret.id,
        priority: await nextPriority(tx),
        enabled: input.enabled ?? true,
        modelMap,
        defaultModel,
        baseUrl,
        authHeader,
        monthlyCapMicros,
        testStatus: "testing",
        createdBy: actor.employeeId,
      })
      .returning({ id: aiCredentials.id });
    await audit(actor, "ai.credential.create", { type: "ai_credential", id: row.id }, { type: input.type, label, monthlyCapMicros, baseUrl, last4: secret.last4 }, { tx, sensitive: true });
    // A new key is tested at once with a tiny request in the worker.
    await jobQueue.enqueue(TEST_CREDENTIAL_JOB, { credentialId: row.id }, { tx });
    return { id: row.id };
  });
}

export async function updateCredential(actor: Actor, id: string, input: CredentialUpdate): Promise<void> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  const row = await getRow(id);
  const label = labelOf(input.label);
  const { modelMap, defaultModel } = validateModelMap(row.type, input.modelMap, input.defaultModel);
  const compatible = isCompatibleType(row.type);
  const baseUrl = compatible ? validateEndpointUrl(input.baseUrl ?? row.baseUrl ?? "") : null;
  const authHeader = row.type === "anthropic_compatible" ? (input.authHeader === "bearer" ? "bearer" : input.authHeader === "x-api-key" ? "x-api-key" : row.authHeader) : null;
  const monthlyCapMicros = capMicros(input.monthlyCapUsd);
  // A new endpoint URL is a new destination for the token: allowed only with the compatible type
  // enabled, by a key manager (vault.manage), and with the token pasted again (never re-sent as is).
  const urlChanged = compatible && baseUrl !== row.baseUrl;
  if (urlChanged) {
    assertCompatibleAllowed();
    authorize(actor, "vault.manage");
    if (!input.apiKey?.trim()) throw new DomainError("Paste the endpoint’s token again when you change its URL.", { apiKey: ["Required when the URL changes"] });
  }
  await db.transaction(async (tx) => {
    await tx.update(aiCredentials).set({ label, modelMap, defaultModel, baseUrl, authHeader, monthlyCapMicros }).where(eq(aiCredentials.id, id));
    await audit(actor, "ai.credential.update", { type: "ai_credential", id }, { label, modelMap, defaultModel, baseUrl, monthlyCapMicros, ...(urlChanged ? { previousBaseUrl: row.baseUrl } : {}) }, { tx });
    if (urlChanged) {
      const view = await rotateAiCredentialSecret(tx, actor, row.secretId, row.type, input.apiKey!);
      await clearCredentialHealth(tx, id);
      await tx.update(aiCredentials).set({ testStatus: "testing", testMessage: null, lastError: null, lastErrorKind: null }).where(eq(aiCredentials.id, id));
      await audit(actor, "ai.credential.rotate", { type: "ai_credential", id }, { last4: view.last4, version: view.version, reason: "base_url_changed" }, { tx, sensitive: true });
      await jobQueue.enqueue(TEST_CREDENTIAL_JOB, { credentialId: id }, { tx });
    }
  });
}

/** Pause (skipped by the chain) or resume. */
export async function setCredentialEnabled(actor: Actor, id: string, enabled: boolean): Promise<void> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  await getRow(id);
  await db.transaction(async (tx) => {
    await tx.update(aiCredentials).set({ enabled }).where(eq(aiCredentials.id, id));
    await audit(actor, enabled ? "ai.credential.resume" : "ai.credential.pause", { type: "ai_credential", id }, {}, { tx });
  });
}

/** New chain order: `orderedIds` must list every current credential exactly once. */
export async function reorderCredentials(actor: Actor, orderedIds: string[]): Promise<void> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  await db.transaction(async (tx) => {
    const rows = await tx.select({ id: aiCredentials.id }).from(aiCredentials).where(isNull(aiCredentials.removedAt)).for("update");
    const current = new Set(rows.map((r) => r.id));
    if (orderedIds.length !== current.size || new Set(orderedIds).size !== orderedIds.length || !orderedIds.every((id) => current.has(id))) {
      throw new DomainError("The chain changed while you were reordering it. Reload and try again.");
    }
    for (const [i, id] of orderedIds.entries()) await tx.update(aiCredentials).set({ priority: i }).where(eq(aiCredentials.id, id));
    await audit(actor, "ai.credential.reorder", { type: "ai_credential", id: null }, { order: orderedIds }, { tx });
  });
}

/** Replace a credential's key in place (new vault version), clear its health and test it. */
export async function rotateCredentialKey(actor: Actor, id: string, apiKey: string): Promise<void> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  authorize(actor, "vault.manage");
  const row = await getRow(id);
  await db.transaction(async (tx) => {
    const view = await rotateAiCredentialSecret(tx, actor, row.secretId, row.type, apiKey);
    await clearCredentialHealth(tx, id);
    await tx.update(aiCredentials).set({ testStatus: "testing", testMessage: null, lastError: null, lastErrorKind: null }).where(eq(aiCredentials.id, id));
    await audit(actor, "ai.credential.rotate", { type: "ai_credential", id }, { last4: view.last4, version: view.version }, { tx, sensitive: true });
    await jobQueue.enqueue(TEST_CREDENTIAL_JOB, { credentialId: id }, { tx });
  });
}

/** Remove from the chain: the row stays for usage attribution; its vault secret is revoked. */
export async function removeCredential(actor: Actor, id: string): Promise<void> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  authorize(actor, "vault.manage");
  const row = await getRow(id);
  await db.transaction(async (tx) => {
    await tx.update(aiCredentials).set({ removedAt: new Date(), removedBy: actor.employeeId, enabled: false }).where(eq(aiCredentials.id, id));
    await revokeSecret(actor, row.secretId, { conn: tx });
    await audit(actor, "ai.credential.remove", { type: "ai_credential", id }, { label: row.label, type: row.type }, { tx });
  });
}

/** Queue a 1-token test of one credential (runs in the worker). */
export async function requestCredentialTest(actor: Actor, id: string): Promise<void> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  await getRow(id);
  await db.transaction(async (tx) => {
    await tx.update(aiCredentials).set({ testStatus: "testing", testMessage: null }).where(eq(aiCredentials.id, id));
    await audit(actor, "ai.credential.test", { type: "ai_credential", id }, {}, { tx });
    await jobQueue.enqueue(TEST_CREDENTIAL_JOB, { credentialId: id }, { tx });
  });
}

/** Queue a test of the whole chain in order (stops at the first credential that answers). */
export async function requestChainTest(actor: Actor): Promise<{ id: string }> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(aiChainChecks).values({ requestedBy: actor.employeeId }).returning({ id: aiChainChecks.id });
    await audit(actor, "ai.chain.test", { type: "ai_chain_check", id: row.id }, {}, { tx });
    await jobQueue.enqueue(TEST_CHAIN_JOB, { checkId: row.id }, { tx });
    return { id: row.id };
  });
}

export async function latestChainCheck(actor: Actor) {
  authorize(actor, "ai.manage");
  const [row] = await db.select().from(aiChainChecks).orderBy(desc(aiChainChecks.createdAt)).limit(1);
  return row ?? null;
}
