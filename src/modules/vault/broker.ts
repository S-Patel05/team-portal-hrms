import "server-only";
import { inspect } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { decryptField } from "@/platform/crypto";
import type { Actor } from "@/platform/authz/actor";
import { systemActor } from "@/platform/authz/system";
import type { EncryptedValue } from "@/platform/crypto";
import { vaultSecrets, vaultSecretVersions } from "./schema";
import { secretAad } from "./service";

/**
 * Secret broker — the ONLY decrypt path for vault secrets (ARCHITECTURE §5.2, PITFALLS F1/F2).
 *  - Runs only in the worker (or scripts); the web process has no private key and is refused.
 *  - Checks the secret is active and in the caller's scope (a run for project A can never
 *    open project B's credential).
 *  - Writes the audit event FIRST; if that fails, nothing is decrypted (fail-closed).
 *  - Hands the callback an opaque handle that never serializes or prints its value.
 */

export class VaultAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultAccessError";
  }
}

export function isSecretProcess(): boolean {
  return process.env.KW_PROCESS === "worker" || process.env.KW_PROCESS === "script";
}

const REDACTED = "[secret]";

/** Opaque wrapper: `use()` is the only way to touch the value. */
export class SecretHandle {
  #value: string | null;
  constructor(value: string) {
    this.#value = value;
  }
  use<T>(fn: (value: string) => T): T {
    if (this.#value === null) throw new VaultAccessError("This secret handle was already disposed.");
    return fn(this.#value);
  }
  /** Replace every occurrence of the secret value in text (value-based scrubbing). */
  scrub(text: string): string {
    if (!this.#value || this.#value.length < 4) return text;
    return text.split(this.#value).join(REDACTED);
  }
  dispose() {
    this.#value = null;
  }
  toJSON() {
    return REDACTED;
  }
  toString() {
    return REDACTED;
  }
  [inspect.custom]() {
    return REDACTED;
  }
}

export interface SecretUse {
  /** Why: "ai.call", "connector.probe", "vault.check". Recorded in the audit log. */
  purpose: string;
  /** Required kind; a mismatch is refused. */
  kind: "ai_provider" | "client_system";
  /** For client_system: the project the current job belongs to (from the server-side job record). */
  projectId?: string | null;
  runId?: string | null;
  actor?: Actor | null;
}

export async function withSecret<T>(secretId: string, use: SecretUse, fn: (handle: SecretHandle) => Promise<T>): Promise<T> {
  if (!isSecretProcess()) throw new VaultAccessError("Secrets can only be opened by the background worker.");
  const [row] = await db
    .select({
      id: vaultSecrets.id,
      kind: vaultSecrets.kind,
      projectId: vaultSecrets.projectId,
      status: vaultSecrets.status,
      version: vaultSecrets.currentVersion,
      provider: vaultSecrets.provider,
      envelope: vaultSecretVersions.envelope,
      versionRevokedAt: vaultSecretVersions.revokedAt,
    })
    .from(vaultSecrets)
    .innerJoin(vaultSecretVersions, and(eq(vaultSecretVersions.secretId, vaultSecrets.id), eq(vaultSecretVersions.version, vaultSecrets.currentVersion)))
    .where(eq(vaultSecrets.id, secretId))
    .limit(1);
  const actor = use.actor ?? systemActor();
  const entity = { type: "vault_secret", id: secretId };
  const deny = async (reason: string) => {
    await audit(actor, "vault.secret.use", entity, { purpose: use.purpose, reason, runId: use.runId ?? null }, { outcome: "denied", sensitive: true });
    return new VaultAccessError(reason);
  };
  if (!row) throw await deny("Secret not found.");
  if (row.kind !== use.kind) throw await deny("Secret kind does not match its use.");
  if (row.status !== "active" || row.versionRevokedAt) throw await deny("This secret was revoked.");
  if (row.kind === "client_system" && (!use.projectId || row.projectId !== use.projectId)) {
    throw await deny("This credential belongs to a different project.");
  }

  // Audit before decrypting: no audit row, no plaintext.
  await audit(
    actor,
    "vault.secret.use",
    entity,
    { purpose: use.purpose, kind: row.kind, projectId: row.projectId ?? use.projectId ?? null, runId: use.runId ?? null, version: row.version },
    { sensitive: true },
  );
  const handle = new SecretHandle(decryptField(row.envelope as EncryptedValue, secretAad(row.id, row.kind, row.projectId, row.version)));
  await db
    .update(vaultSecrets)
    .set({ lastUsedAt: new Date(), useCount: sql`${vaultSecrets.useCount} + 1` })
    .where(eq(vaultSecrets.id, secretId));
  try {
    return await fn(handle);
  } finally {
    handle.dispose();
  }
}
