import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, isNull, notExists, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { encryptField, last4Of } from "@/platform/crypto";
import { jobQueue } from "@/platform/jobs";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { KEY_HINTS, PROVIDER_LABELS, looksLikeProviderKey, looksLikeSubscriptionToken, type AiCredentialType, type AiProviderId } from "@/modules/ai/types";
import { aiCredentials } from "@/modules/ai/schema";
import { vaultSecrets, vaultSecretVersions, type VaultSecretRow } from "./schema";

/**
 * Vault service for the WEB process (AIP-01, AIP-05, AIP-06). It can create, rotate and
 * revoke secrets but has no decrypt path at all: values are sealed to the worker's public
 * key and only the worker's broker (`./broker.ts`) can open them. Nothing here ever
 * returns or logs a secret value; views carry the last 4 characters and a fingerprint.
 */

export const CHECK_SECRET_JOB = "vault.check-secret";

/** AAD binds ciphertext to secret, kind, scope and version so rows cannot be swapped. */
export function secretAad(secretId: string, kind: string, projectId: string | null, version: number): string {
  return `vault:${secretId}:${kind}:${projectId ?? "global"}:v${version}`;
}

export function fingerprintOf(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex").slice(0, 12);
}

export interface SecretView {
  id: string;
  kind: "ai_provider" | "client_system";
  provider: string;
  projectId: string | null;
  label: string;
  status: "active" | "revoked";
  last4: string;
  fingerprint: string;
  version: number;
  checkStatus: "unchecked" | "checking" | "ok" | "failed";
  checkMessage: string | null;
  checkedAt: Date | null;
  lastUsedAt: Date | null;
  useCount: number;
  createdAt: Date;
  rotatedAt: Date | null;
  revokedAt: Date | null;
}

export function toSecretView(r: VaultSecretRow): SecretView {
  return {
    id: r.id,
    kind: r.kind,
    provider: r.provider,
    projectId: r.projectId,
    label: r.label,
    status: r.status,
    last4: r.last4,
    fingerprint: r.fingerprint,
    version: r.currentVersion,
    checkStatus: r.checkStatus,
    checkMessage: r.checkMessage,
    checkedAt: r.checkedAt,
    lastUsedAt: r.lastUsedAt,
    useCount: r.useCount,
    createdAt: r.createdAt,
    rotatedAt: r.rotatedAt,
    revokedAt: r.revokedAt,
  };
}

function normalizeSecret(value: string): string {
  const v = value.trim();
  if (v.length < 8) throw new DomainError("That value is too short to be a credential.");
  if (v.length > 4000) throw new DomainError("That value is too long.");
  if (/[\r\n]/.test(v)) throw new DomainError("Credentials must be a single line.");
  return v;
}

async function writeVersion(conn: DbOrTx, actor: Actor, secret: { id: string; kind: string; projectId: string | null }, version: number, value: string) {
  const envelope = encryptField(value, secretAad(secret.id, secret.kind, secret.projectId, version));
  await conn.insert(vaultSecretVersions).values({
    secretId: secret.id,
    version,
    envelope,
    kid: envelope.kid,
    last4: last4Of(value),
    fingerprint: fingerprintOf(value),
    createdBy: actor.kind === "user" ? actor.employeeId : null,
  });
}

// ------------------------------------------------------------------ AI provider keys

/**
 * Writing or revoking an AI key needs `vault.manage` (separation of duties: `ai.manage` alone sets
 * models, budgets, prices and the chain's order, but cannot put a key into the vault or point one
 * at a new endpoint).
 */
function assertCanManageProviderKeys(actor: Actor) {
  if (!can(actor, "vault.manage")) throw new ForbiddenError("Only a Super Admin can manage AI provider keys.");
}

/** Legacy single provider keys: not referenced by the chain. */
const notChainSecret = () => notExists(db.select({ one: sql`1` }).from(aiCredentials).where(eq(aiCredentials.secretId, vaultSecrets.id)));

async function chainHasCredentials(conn: DbOrTx): Promise<boolean> {
  const [row] = await conn.select({ id: aiCredentials.id }).from(aiCredentials).where(isNull(aiCredentials.removedAt)).limit(1);
  return Boolean(row);
}

/** Refuse a legacy-form action on a vault secret that backs a credential-chain row (removed rows included). */
async function assertLegacyProviderSecret(conn: DbOrTx, secretId: string) {
  const [chain] = await conn.select({ id: aiCredentials.id }).from(aiCredentials).where(eq(aiCredentials.secretId, secretId)).limit(1);
  if (chain) throw new DomainError("This key belongs to the credential chain. Manage it in Admin → AI → Providers & models.");
}

const SUBSCRIPTION_TOKEN_MESSAGE =
  "That is a Claude subscription sign-in token, not an API key. Third-party apps cannot use subscription sign-in: create an API key at console.anthropic.com instead.";

/** Validate a pasted AI credential for its chain type. Returns the normalized value. */
export function validateAiCredentialValue(type: AiCredentialType, raw: string): string {
  const value = normalizeSecret(raw);
  if (looksLikeSubscriptionToken(value)) throw new DomainError(SUBSCRIPTION_TOKEN_MESSAGE, { apiKey: ["Use an API key, not a sign-in token"] });
  if (type === "anthropic_compatible" || type === "openai_compatible") {
    if (value.length > 4000 || /\s/.test(value)) throw new DomainError("Paste the endpoint token as a single line.", { apiKey: ["Invalid token"] });
    return value;
  }
  if (!looksLikeProviderKey(type, value)) {
    throw new DomainError(`That does not look like ${type === "anthropic" || type === "openai" ? "an" : "a"} ${PROVIDER_LABELS[type]} API key (they start with ${KEY_HINTS[type].prefix}).`, {
      apiKey: ["Check the key and paste it again."],
    });
  }
  return value;
}

/**
 * Seal a NEW credential-chain key (one of many per provider; never rotates another one). The
 * caller (ai credential service) has authorized `ai.manage` and commits in `conn` together with
 * the chain row that points at it. Returns the masked view only.
 */
export async function createAiCredentialSecret(conn: DbOrTx, actor: Actor, input: { type: AiCredentialType; value: string; label: string }): Promise<SecretView> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  authorize(actor, "vault.manage");
  const value = validateAiCredentialValue(input.type, input.value);
  const [created] = await conn
    .insert(vaultSecrets)
    .values({
      kind: "ai_provider",
      provider: input.type,
      label: input.label.slice(0, 120),
      last4: last4Of(value),
      fingerprint: fingerprintOf(value),
      checkStatus: "unchecked",
      createdBy: actor.kind === "user" ? actor.employeeId : null,
    })
    .returning();
  await writeVersion(conn, actor, created, 1, value);
  await audit(actor, "vault.secret.create", { type: "vault_secret", id: created.id }, { kind: "ai_provider", provider: input.type, chain: true }, { tx: conn, sensitive: true });
  return toSecretView(created);
}

/** Rotate one credential-chain key in place (new version; the previous version is revoked). */
export async function rotateAiCredentialSecret(conn: DbOrTx, actor: Actor, secretId: string, type: AiCredentialType, raw: string): Promise<SecretView> {
  assertWritable(actor);
  authorize(actor, "ai.manage");
  authorize(actor, "vault.manage");
  const value = validateAiCredentialValue(type, raw);
  const [secret] = await conn.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId)).for("update").limit(1);
  if (!secret || secret.kind !== "ai_provider") throw new NotFoundError("Credential not found.");
  if (secret.status !== "active") throw new DomainError("This credential was removed. Add a new one instead.");
  const next = secret.currentVersion + 1;
  const now = new Date();
  await conn
    .update(vaultSecretVersions)
    .set({ revokedAt: now })
    .where(and(eq(vaultSecretVersions.secretId, secretId), eq(vaultSecretVersions.version, secret.currentVersion)));
  await writeVersion(conn, actor, secret, next, value);
  const [updated] = await conn
    .update(vaultSecrets)
    .set({ currentVersion: next, last4: last4Of(value), fingerprint: fingerprintOf(value), rotatedAt: now, checkStatus: "unchecked", checkMessage: null, checkedAt: null })
    .where(eq(vaultSecrets.id, secretId))
    .returning();
  await audit(actor, "vault.secret.rotate", { type: "vault_secret", id: secretId }, { kind: "ai_provider", provider: type, version: next, chain: true }, { tx: conn, sensitive: true });
  return toSecretView(updated);
}

/**
 * Legacy single provider keys (masked), saved before the credential chain. Chain keys are listed
 * by the chain itself (`listCredentials`), never here. Readable by `vault.manage` or `ai.manage`.
 */
export async function listProviderKeys(actor: Actor): Promise<SecretView[]> {
  if (!can(actor, "vault.manage") && !can(actor, "ai.manage")) throw new ForbiddenError();
  const rows = await db.select().from(vaultSecrets).where(and(eq(vaultSecrets.kind, "ai_provider"), notChainSecret())).orderBy(desc(vaultSecrets.createdAt));
  return rows.map(toSecretView);
}

/**
 * Legacy form: save (first time) or rotate (when an active key exists) the single key of a
 * provider, used only while the credential chain is empty. Once the chain holds a key this path is
 * closed (keys are added and rotated per credential there), and it never touches a chain key.
 * The old version is revoked in the same transaction. Returns the masked view only.
 */
export async function saveProviderKey(actor: Actor, input: { provider: "anthropic" | "openai"; apiKey: string; label?: string }): Promise<SecretView> {
  assertWritable(actor);
  assertCanManageProviderKeys(actor);
  if (input.provider !== "anthropic" && input.provider !== "openai") throw new DomainError("Unknown provider. Add Gemini and xAI keys to the credential chain in Admin → AI.");
  const value = normalizeSecret(input.apiKey);
  if (looksLikeSubscriptionToken(value)) throw new DomainError(SUBSCRIPTION_TOKEN_MESSAGE, { apiKey: ["Use an API key, not a sign-in token"] });
  if (!looksLikeProviderKey(input.provider, value)) {
    throw new DomainError(
      input.provider === "anthropic" ? "That does not look like an Anthropic API key (they start with “sk-ant-”)." : "That does not look like an OpenAI API key (they start with “sk-”).",
      { apiKey: ["Check the key and paste it again."] },
    );
  }
  const label = input.label?.trim() || (input.provider === "anthropic" ? "Anthropic API key" : "OpenAI API key");

  const row = await db.transaction(async (tx) => {
    if (await chainHasCredentials(tx)) {
      throw new DomainError("AI keys are managed in the credential chain now. Add or replace keys in Admin → AI → Providers & models.");
    }
    const [existing] = await tx
      .select()
      .from(vaultSecrets)
      .where(and(eq(vaultSecrets.kind, "ai_provider"), eq(vaultSecrets.provider, input.provider), eq(vaultSecrets.status, "active"), notChainSecret()))
      .for("update")
      .limit(1);
    const now = new Date();
    if (existing) {
      const next = existing.currentVersion + 1;
      await tx
        .update(vaultSecretVersions)
        .set({ revokedAt: now })
        .where(and(eq(vaultSecretVersions.secretId, existing.id), eq(vaultSecretVersions.version, existing.currentVersion)));
      await writeVersion(tx, actor, existing, next, value);
      const [updated] = await tx
        .update(vaultSecrets)
        .set({
          currentVersion: next,
          label,
          last4: last4Of(value),
          fingerprint: fingerprintOf(value),
          rotatedAt: now,
          checkStatus: "checking",
          checkMessage: null,
          checkedAt: null,
        })
        .where(eq(vaultSecrets.id, existing.id))
        .returning();
      await audit(actor, "vault.secret.rotate", { type: "vault_secret", id: existing.id }, { kind: "ai_provider", provider: input.provider, version: next }, { tx, sensitive: true });
      await jobQueue.enqueue(CHECK_SECRET_JOB, { secretId: existing.id }, { tx });
      return updated;
    }
    const [created] = await tx
      .insert(vaultSecrets)
      .values({
        kind: "ai_provider",
        provider: input.provider,
        label,
        last4: last4Of(value),
        fingerprint: fingerprintOf(value),
        checkStatus: "checking",
        createdBy: actor.kind === "user" ? actor.employeeId : null,
      })
      .returning();
    await writeVersion(tx, actor, created, 1, value);
    await audit(actor, "vault.secret.create", { type: "vault_secret", id: created.id }, { kind: "ai_provider", provider: input.provider }, { tx, sensitive: true });
    await jobQueue.enqueue(CHECK_SECRET_JOB, { secretId: created.id }, { tx });
    return created;
  });
  return toSecretView(row);
}

/** Queue a live check of a provider key (runs in the worker, which can decrypt). */
export async function requestSecretCheck(actor: Actor, secretId: string): Promise<void> {
  assertWritable(actor);
  assertCanManageProviderKeys(actor);
  const secret = await getSecretRow(secretId);
  if (secret.kind !== "ai_provider" || secret.status !== "active") throw new DomainError("Only active provider keys can be checked.");
  await assertLegacyProviderSecret(db, secretId);
  await db.transaction(async (tx) => {
    await tx.update(vaultSecrets).set({ checkStatus: "checking", checkMessage: null }).where(eq(vaultSecrets.id, secretId));
    await jobQueue.enqueue(CHECK_SECRET_JOB, { secretId }, { tx });
    await audit(actor, "vault.secret.check", { type: "vault_secret", id: secretId }, { provider: secret.provider }, { tx, sensitive: true });
  });
}

// ------------------------------------------------------------------ client-system credentials (AIP-05)

/**
 * Store a client-system credential scoped to ONE project. Callers (connectors service)
 * must already have authorized `projects.manage` on that project. Pass `tx` to commit with
 * the connector that references it.
 */
export async function createClientCredential(
  conn: DbOrTx,
  actor: Actor,
  input: { projectId: string; system: string; label: string; value: string },
): Promise<SecretView> {
  assertWritable(actor);
  authorize(actor, "projects.manage");
  const value = normalizeSecret(input.value);
  const [created] = await conn
    .insert(vaultSecrets)
    .values({
      kind: "client_system",
      provider: input.system.slice(0, 120),
      projectId: input.projectId,
      label: input.label.slice(0, 120),
      last4: last4Of(value),
      fingerprint: fingerprintOf(value),
      checkStatus: "unchecked",
      createdBy: actor.kind === "user" ? actor.employeeId : null,
    })
    .returning();
  await writeVersion(conn, actor, created, 1, value);
  await audit(actor, "vault.secret.create", { type: "vault_secret", id: created.id }, { kind: "client_system", projectId: input.projectId }, { tx: conn, sensitive: true });
  return toSecretView(created);
}

/** Rotate a client-system credential (new version; the previous version is revoked). */
export async function rotateClientCredential(conn: DbOrTx, actor: Actor, secretId: string, projectId: string, value: string): Promise<SecretView> {
  assertWritable(actor);
  authorize(actor, "projects.manage");
  const v = normalizeSecret(value);
  const [secret] = await conn.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId)).for("update").limit(1);
  if (!secret || secret.kind !== "client_system" || secret.projectId !== projectId) throw new NotFoundError("Credential not found for this project.");
  if (secret.status !== "active") throw new DomainError("This credential was revoked. Add a new one instead.");
  const next = secret.currentVersion + 1;
  const now = new Date();
  await conn
    .update(vaultSecretVersions)
    .set({ revokedAt: now })
    .where(and(eq(vaultSecretVersions.secretId, secretId), eq(vaultSecretVersions.version, secret.currentVersion)));
  await writeVersion(conn, actor, secret, next, v);
  const [updated] = await conn
    .update(vaultSecrets)
    .set({ currentVersion: next, last4: last4Of(v), fingerprint: fingerprintOf(v), rotatedAt: now })
    .where(eq(vaultSecrets.id, secretId))
    .returning();
  await audit(actor, "vault.secret.rotate", { type: "vault_secret", id: secretId }, { kind: "client_system", projectId, version: next }, { tx: conn, sensitive: true });
  return toSecretView(updated);
}

export async function getSecretRow(secretId: string, conn: DbOrTx = db): Promise<VaultSecretRow> {
  const [row] = await conn.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId)).limit(1);
  if (!row) throw new NotFoundError("Secret not found.");
  return row;
}

/**
 * Revoke a secret: it can never be used again (the worker refuses revoked secrets).
 * Provider keys need `vault.manage`; client credentials need `projects.manage` on the
 * project (`expectProjectId` must match, so one project cannot revoke another's).
 */
export async function revokeSecret(actor: Actor, secretId: string, opts: { expectProjectId?: string; conn?: DbOrTx } = {}): Promise<SecretView> {
  assertWritable(actor);
  const run = async (tx: DbOrTx) => {
    const [secret] = await tx.select().from(vaultSecrets).where(eq(vaultSecrets.id, secretId)).for("update").limit(1);
    if (!secret) throw new NotFoundError("Secret not found.");
    if (secret.kind === "ai_provider") assertCanManageProviderKeys(actor);
    else {
      authorize(actor, "projects.manage");
      if (!opts.expectProjectId || secret.projectId !== opts.expectProjectId) throw new NotFoundError("Credential not found for this project.");
    }
    if (secret.status === "revoked") return secret;
    const now = new Date();
    await tx
      .update(vaultSecretVersions)
      .set({ revokedAt: now })
      .where(and(eq(vaultSecretVersions.secretId, secretId), eq(vaultSecretVersions.version, secret.currentVersion)));
    const [updated] = await tx
      .update(vaultSecrets)
      .set({ status: "revoked", revokedAt: now, revokedBy: actor.kind === "user" ? actor.employeeId : null, checkStatus: "unchecked", checkMessage: null })
      .where(eq(vaultSecrets.id, secretId))
      .returning();
    await audit(actor, "vault.secret.revoke", { type: "vault_secret", id: secretId }, { kind: secret.kind, provider: secret.kind === "ai_provider" ? secret.provider : undefined }, { tx, sensitive: true });
    return updated;
  };
  const row = opts.conn ? await run(opts.conn) : await db.transaction(run);
  return toSecretView(row);
}

/**
 * Revoke a legacy single provider key (the old form's Revoke). Chain keys are removed through the
 * chain (`removeCredential`), which keeps its own row, audit event and order consistent.
 */
export async function revokeProviderKey(actor: Actor, secretId: string): Promise<SecretView> {
  assertWritable(actor);
  assertCanManageProviderKeys(actor);
  await assertLegacyProviderSecret(db, secretId);
  return revokeSecret(actor, secretId);
}

/** The active legacy key of a provider (chain keys excluded). */
export async function activeProviderSecretId(provider: AiProviderId, conn: DbOrTx = db): Promise<string | null> {
  const [row] = await conn
    .select({ id: vaultSecrets.id })
    .from(vaultSecrets)
    .where(and(eq(vaultSecrets.kind, "ai_provider"), eq(vaultSecrets.provider, provider), eq(vaultSecrets.status, "active"), notChainSecret()))
    .limit(1);
  return row?.id ?? null;
}
