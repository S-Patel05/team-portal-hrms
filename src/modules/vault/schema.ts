/**
 * Module "vault" — owner: ENGINE.
 * Write-only secret store (AIP-01, AIP-05, AIP-06). The web process can create a secret
 * (envelope-encrypted to the worker's public key) but never decrypt it; only the worker's
 * `withSecret()` broker can, and every use is audited first (fail-closed).
 */
import { index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, timestamps, tstz } from "../../platform/db/columns";
import { employees, type EncryptedJson } from "../org/schema";
import { projects } from "../clients/schema";

export const secretKindEnum = pgEnum("vault_secret_kind", ["ai_provider", "client_system"]);
export const secretStatusEnum = pgEnum("vault_secret_status", ["active", "revoked"]);
export const secretCheckEnum = pgEnum("vault_secret_check", ["unchecked", "checking", "ok", "failed"]);

export const vaultSecrets = pgTable(
  "vault_secrets",
  {
    id: pk(),
    kind: secretKindEnum("kind").notNull(),
    /** For ai_provider: "anthropic" | "openai". For client_system: free label of the system. */
    provider: text("provider").notNull(),
    /** Scope: client-system credentials belong to exactly one project. */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    status: secretStatusEnum("status").notNull().default("active"),
    currentVersion: integer("current_version").notNull().default(1),
    /** Masked display only (last 4 characters). The value itself is never shown again. */
    last4: text("last4").notNull(),
    /** sha256 prefix of the value: lets admins tell keys apart without revealing them. */
    fingerprint: text("fingerprint").notNull(),
    checkStatus: secretCheckEnum("check_status").notNull().default("unchecked"),
    checkMessage: text("check_message"),
    checkedAt: tstz("checked_at"),
    lastUsedAt: tstz("last_used_at"),
    useCount: integer("use_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    rotatedAt: tstz("rotated_at"),
    revokedAt: tstz("revoked_at"),
    revokedBy: uuid("revoked_by").references(() => employees.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [
    index("vault_secrets_project_idx").on(t.projectId),
    index("vault_secrets_kind_idx").on(t.kind, t.status),
  ],
);

export const vaultSecretVersions = pgTable(
  "vault_secret_versions",
  {
    id: pk(),
    secretId: uuid("secret_id")
      .notNull()
      .references(() => vaultSecrets.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    envelope: jsonb("envelope").$type<EncryptedJson>().notNull(),
    kid: text("kid").notNull(),
    last4: text("last4").notNull(),
    fingerprint: text("fingerprint").notNull(),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    /** Set once on rotation/revocation; the row is then immutable (trigger). */
    revokedAt: tstz("revoked_at"),
  },
  (t) => [uniqueIndex("vault_secret_versions_uq").on(t.secretId, t.version)],
);

export type VaultSecretRow = typeof vaultSecrets.$inferSelect;
