import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { employees } from "@/modules/org/schema";
import { vaultSecrets } from "@/modules/vault/schema";
import { aiCredentials, type AiCredentialRow } from "./schema";
import { cooldownMs, type ChainCredential } from "./chain";
import type { AiProviderError } from "./providers/types";
import { CREDENTIAL_TYPE_LABELS, type AiCredentialType, type CredentialModelMap } from "./types";

/**
 * Credential chain persistence shared by the worker (AI calls, tests) and the web (admin views):
 * loading the chain in order and recording each credential's health. No authorization here:
 * the admin service (`credentials.ts`) authorizes `ai.manage`; the worker acts as the system.
 */

export function toChainCredential(r: AiCredentialRow): ChainCredential {
  return {
    id: r.id,
    type: r.type,
    label: r.label,
    priority: r.priority,
    enabled: r.enabled,
    needsAttention: r.needsAttention,
    coolingUntil: r.coolingUntil,
    modelMap: (r.modelMap ?? {}) as CredentialModelMap,
    defaultModel: r.defaultModel,
    monthlyCapMicros: r.monthlyCapMicros,
    secretId: r.secretId,
    baseUrl: r.baseUrl,
    authHeader: r.authHeader,
  };
}

/**
 * The chain in priority order. While no chain credential exists, an active key saved the old way
 * (one per provider, before the chain) still serves, so an upgrade never silently stops the engine.
 */
export async function loadChain(conn: DbOrTx = db): Promise<ChainCredential[]> {
  const rows = await conn.select().from(aiCredentials).where(isNull(aiCredentials.removedAt)).orderBy(asc(aiCredentials.priority), asc(aiCredentials.createdAt));
  if (rows.length > 0) return rows.map(toChainCredential);
  const legacy = await conn
    .select({ id: vaultSecrets.id, provider: vaultSecrets.provider, label: vaultSecrets.label })
    .from(vaultSecrets)
    .where(and(eq(vaultSecrets.kind, "ai_provider"), eq(vaultSecrets.status, "active"), inArray(vaultSecrets.provider, ["anthropic", "openai"])));
  return legacy
    .sort((a, b) => (a.provider === "anthropic" ? 0 : 1) - (b.provider === "anthropic" ? 0 : 1))
    .map((s, i) => ({
      id: null,
      type: s.provider as AiCredentialType,
      label: s.label || CREDENTIAL_TYPE_LABELS[s.provider as AiCredentialType],
      priority: i,
      enabled: true,
      needsAttention: false,
      coolingUntil: null,
      modelMap: {},
      defaultModel: null,
      monthlyCapMicros: 0,
      secretId: s.id,
      baseUrl: null,
      authHeader: null,
    }));
}

/** Whether the chain holds any credential (the legacy one-key-per-provider form is closed then). */
export async function chainHasCredentials(conn: DbOrTx = db): Promise<boolean> {
  const [row] = await conn.select({ id: aiCredentials.id }).from(aiCredentials).where(isNull(aiCredentials.removedAt)).limit(1);
  return Boolean(row);
}

async function superAdminIds(): Promise<string[]> {
  const admins = await db.select({ id: employees.id }).from(employees).where(inArray(employees.role, ["super_admin"]));
  return admins.map((a) => a.id);
}

/** Record a successful answer: clears cool-down and the last error. */
export async function markCredentialSuccess(credentialId: string | null, now = new Date()): Promise<void> {
  if (!credentialId) return;
  await db
    .update(aiCredentials)
    .set({ lastSuccessAt: now, coolingUntil: null, coolingReason: null })
    .where(eq(aiCredentials.id, credentialId));
}

/**
 * Record a failure by class: temporary classes cool the credential down (Retry-After when sent);
 * a rejected key flags it "needs attention" (skipped until an admin acts) and notifies every Super
 * Admin once per incident. Messages are our own sanitized texts, never provider payloads.
 */
export async function markCredentialFailure(credentialId: string | null, err: AiProviderError, now = new Date()): Promise<void> {
  if (!credentialId) return;
  const base = { lastErrorAt: now, lastError: err.message.slice(0, 300), lastErrorKind: err.kind };
  if (err.kind === "invalid_auth") {
    const flagged = await db
      .update(aiCredentials)
      .set({ ...base, needsAttention: true, attentionReason: err.message.slice(0, 300) })
      .where(and(eq(aiCredentials.id, credentialId), eq(aiCredentials.needsAttention, false)))
      .returning({ id: aiCredentials.id, label: aiCredentials.label, type: aiCredentials.type });
    if (flagged.length === 0) {
      // Already flagged (and already notified): keep the reason current.
      await db.update(aiCredentials).set({ ...base, attentionReason: err.message.slice(0, 300) }).where(eq(aiCredentials.id, credentialId));
      return;
    }
    const c = flagged[0];
    await notify({
      to: await superAdminIds(),
      type: "ai.credential.attention",
      title: `AI credential “${c.label}” needs attention`,
      body: `${CREDENTIAL_TYPE_LABELS[c.type]}: ${err.message} The engine skips it and uses the next credential in the chain.`,
      href: "/admin/ai?tab=models",
      dedupeKey: `ai-credential-attention:${credentialId}:${now.getTime()}`,
    }).catch((e) => logger.warn({ err: e }, "credential attention notice failed"));
    return;
  }
  const cd = cooldownMs(err.kind, err.retryAfterMs);
  await db
    .update(aiCredentials)
    .set({ ...base, ...(cd !== null ? { coolingUntil: new Date(now.getTime() + cd), coolingReason: err.message.slice(0, 200) } : {}) })
    .where(eq(aiCredentials.id, credentialId));
}

/** Clear transient and attention state (after a passing test, a rotated key or an admin resume). */
export async function clearCredentialHealth(conn: DbOrTx, credentialId: string): Promise<void> {
  await conn
    .update(aiCredentials)
    .set({ needsAttention: false, attentionReason: null, coolingUntil: null, coolingReason: null })
    .where(eq(aiCredentials.id, credentialId));
}

/** Next free priority (appends to the end of the chain). */
export async function nextPriority(conn: DbOrTx): Promise<number> {
  const [r] = await conn.select({ max: sql<number | null>`max(${aiCredentials.priority})` }).from(aiCredentials).where(isNull(aiCredentials.removedAt));
  return (r?.max ?? -1) + 1;
}
