/**
 * Module "share" — owner: EXPORTS. Version-pinned client share links (DOC-04/05, PROP-06).
 *
 * - The link token (256-bit random) is shown ONCE at creation; only its SHA-256 is stored.
 * - A link pins one immutable spec version, its content hash, the audience (`client` or
 *   `client_priced`) and the brand-kit version. The client-audience document is FROZEN into
 *   `snapshot` at creation, so the public page can never show a later draft, internal blocks
 *   or pricing the link was not created with.
 * - Views and acknowledgements are append-only (DB triggers). An acknowledgement records
 *   the exact content hash that was seen. It is an acknowledgement log, not an e-signature.
 * RELATIVE imports only (drizzle-kit).
 */
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { projects } from "../clients/schema";
import { specDocuments } from "../specs/schema";
import { brandKits } from "../brandkit/schema";
import { exportArtifacts } from "../exports/schema";
import type { ShareSnapshot } from "./snapshot";

export const shareAudienceEnum = pgEnum("share_audience", ["client", "client_priced"]);

export const shareLinks = pgTable(
  "share_links",
  {
    id: pk(),
    /** hex SHA-256 of the token. The token itself is never stored. */
    tokenHash: text("token_hash").notNull(),
    /** Last 4 characters of the token, to tell links apart in the UI. */
    tokenHint: text("token_hint").notNull(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    versionId: uuid("version_id").notNull(),
    versionLabel: text("version_label").notNull(),
    contentHash: text("content_hash").notNull(),
    audience: shareAudienceEnum("audience").notNull().default("client"),
    kitId: uuid("kit_id")
      .notNull()
      .references(() => brandKits.id),
    kitVersion: integer("kit_version").notNull(),
    /** Frozen client-audience document (and commercial section only for client_priced). */
    snapshot: jsonb("snapshot").$type<ShareSnapshot>().notNull(),
    /** Optional stored PDF of the same version/audience, offered as a download (re-served). */
    pdfArtifactId: uuid("pdf_artifact_id").references(() => exportArtifacts.id),
    /** Optional embedded interactive demo (served from the sandboxed demo origin). */
    demoId: uuid("demo_id"),
    label: text("label").notNull().default(""),
    recipientName: text("recipient_name").notNull().default(""),
    recipientEmail: text("recipient_email").notNull().default(""),
    /** Acknowledgement must be verified with a one-time email code sent to the signer. */
    requireEmailCode: boolean("require_email_code").notNull().default(false),
    expiresAt: tstz("expires_at").notNull(),
    revokedAt: tstz("revoked_at"),
    revokedBy: uuid("revoked_by").references(() => employees.id),
    revokeReason: text("revoke_reason"),
    viewCount: integer("view_count").notNull().default(0),
    lastViewedAt: tstz("last_viewed_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("share_links_token_hash_uq").on(t.tokenHash), index("share_links_project_idx").on(t.projectId, t.createdAt), index("share_links_document_idx").on(t.documentId)],
);

/** Append-only access log for the public page (rate-limit and outcome evidence). */
export const shareViews = pgTable(
  "share_views",
  {
    id: pk(),
    linkId: uuid("link_id").references(() => shareLinks.id),
    outcome: text("outcome").$type<"ok" | "expired" | "revoked" | "not_found" | "rate_limited" | "download">().notNull(),
    /** SHA-256 of the client IP with a server pepper (no raw IPs at rest for views). */
    ipHash: text("ip_hash"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("share_views_link_idx").on(t.linkId, t.createdAt)],
);

/** Append-only acknowledgement / sign-off log (DOC-05). */
export const shareAcknowledgements = pgTable(
  "share_acknowledgements",
  {
    id: pk(),
    linkId: uuid("link_id")
      .notNull()
      .references(() => shareLinks.id),
    documentId: uuid("document_id").notNull(),
    versionId: uuid("version_id").notNull(),
    versionLabel: text("version_label").notNull(),
    /** The exact content hash the signer saw (copied from the link's frozen snapshot). */
    contentHash: text("content_hash").notNull(),
    signerName: text("signer_name").notNull(),
    signerTitle: text("signer_title").notNull().default(""),
    signerEmail: text("signer_email").notNull(),
    statement: text("statement").notNull(),
    statementVersion: integer("statement_version").notNull(),
    emailVerified: boolean("email_verified").notNull().default(false),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    acknowledgedAt: tstz("acknowledged_at").notNull().defaultNow(),
  },
  (t) => [index("share_acks_link_idx").on(t.linkId), index("share_acks_document_idx").on(t.documentId)],
);

/** One-time email codes for acknowledgement verification. Only a hash of the code is kept. */
export const shareEmailCodes = pgTable(
  "share_email_codes",
  {
    id: pk(),
    linkId: uuid("link_id")
      .notNull()
      .references(() => shareLinks.id),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: tstz("expires_at").notNull(),
    consumedAt: tstz("consumed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("share_email_codes_link_idx").on(t.linkId, t.email)],
);

export type ShareLinkRow = typeof shareLinks.$inferSelect;
export type ShareAudience = (typeof shareAudienceEnum.enumValues)[number];
