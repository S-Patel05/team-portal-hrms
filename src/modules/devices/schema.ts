/**
 * Connected devices (EXT-01, EXT-02): browsers running the Chrome extension that a person
 * connected with the one-click Connect page. portal-owned opaque tokens, never Better Auth
 * sessions: a token reaches /api/ext/v1 only, clamped to the connection's scopes.
 *
 *  - `extension_grants`: one row per connected browser (what the person sees and revokes).
 *  - `extension_tokens`: SHA-256 hashes of access tokens (15 min) and refresh tokens (rotated on
 *    every use; a used refresh token presented again revokes the whole grant, RFC 9700 §4.14).
 *  - `extension_connect_codes`: one-time codes (60 s) the Connect page hands to the extension,
 *    bound to its PKCE S256 challenge, the approving person and the extension id.
 *
 * Plain tokens are never stored or logged. Revoking sets `revoked_at`; rows are kept for the
 * audit trail (tokens of revoked grants simply stop matching).
 */
import { index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";

export const EXTENSION_CLIENT_KINDS = ["chrome_extension"] as const;
export type ExtensionClientKind = (typeof EXTENSION_CLIENT_KINDS)[number];

/** Why a connection ended (shown in the audit log and to admins). */
export const GRANT_REVOKE_REASONS = [
  /** The person disconnected it in Settings → Connected devices. */
  "user",
  /** An admin disconnected it. */
  "admin",
  /** The extension's own "Disconnect" (token revocation). */
  "extension",
  /** The person's sessions were ended everywhere (deactivation, sign-in identity change). */
  "signed_out_everywhere",
  /** A rotated refresh token was used again: possible theft. */
  "refresh_reuse",
  /** A Connect code was used twice. */
  "code_reuse",
] as const;
export type GrantRevokeReason = (typeof GRANT_REVOKE_REASONS)[number];

export const extensionGrants = pgTable(
  "extension_grants",
  {
    id: pk(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    /** The Better Auth user that approved the connection (for "sign out everywhere"). */
    userId: uuid("user_id").notNull(),
    clientKind: text("client_kind").$type<ExtensionClientKind>().notNull().default("chrome_extension"),
    extensionId: text("extension_id").notNull(),
    /** "Chrome on Windows". */
    deviceLabel: text("device_label").notNull(),
    scopes: text("scopes").array().notNull(),
    createdAt: createdAt(),
    /** Absolute end of the connection (90 days); refresh tokens never outlive it. */
    expiresAt: tstz("expires_at").notNull(),
    lastUsedAt: tstz("last_used_at"),
    lastIp: text("last_ip"),
    lastUserAgent: text("last_user_agent"),
    revokedAt: tstz("revoked_at"),
    /** Employee who revoked it (null = the system or the extension itself). */
    revokedBy: uuid("revoked_by"),
    revokeReason: text("revoke_reason").$type<GrantRevokeReason>(),
  },
  (t) => [index("extension_grants_employee_idx").on(t.employeeId, t.revokedAt), index("extension_grants_user_idx").on(t.userId)],
);

export const extensionTokens = pgTable(
  "extension_tokens",
  {
    id: pk(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => extensionGrants.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"access" | "refresh">().notNull(),
    /** sha256("kw-ext-v1:" + token), hex. */
    tokenHash: text("token_hash").notNull(),
    /** Refresh-token family (one per grant); access tokens carry the family of the refresh that minted them. */
    familyId: uuid("family_id").notNull(),
    /** The refresh token this one was rotated from. */
    parentId: uuid("parent_id"),
    createdAt: createdAt(),
    expiresAt: tstz("expires_at").notNull(),
    /** Refresh tokens: when it was rotated (used). Presenting it again is reuse. */
    usedAt: tstz("used_at"),
  },
  (t) => [uniqueIndex("extension_tokens_hash_uq").on(t.tokenHash), index("extension_tokens_grant_idx").on(t.grantId, t.kind)],
);

export const extensionConnectCodes = pgTable(
  "extension_connect_codes",
  {
    id: pk(),
    codeHash: text("code_hash").notNull(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    /** The portal session that clicked Connect. */
    sessionId: uuid("session_id"),
    extensionId: text("extension_id").notNull(),
    deviceLabel: text("device_label").notNull(),
    scopes: text("scopes").array().notNull(),
    /** PKCE S256 challenge: base64url(sha256(code_verifier)). */
    codeChallenge: text("code_challenge").notNull(),
    createdAt: createdAt(),
    expiresAt: tstz("expires_at").notNull(),
    usedAt: tstz("used_at"),
    /** The grant created when the code was exchanged (revoked if the code is replayed). */
    grantId: uuid("grant_id"),
  },
  (t) => [uniqueIndex("extension_connect_codes_hash_uq").on(t.codeHash), index("extension_connect_codes_employee_idx").on(t.employeeId)],
);

export type ExtensionGrant = typeof extensionGrants.$inferSelect;
export type ExtensionToken = typeof extensionTokens.$inferSelect;
export type ExtensionConnectCode = typeof extensionConnectCodes.$inferSelect;
