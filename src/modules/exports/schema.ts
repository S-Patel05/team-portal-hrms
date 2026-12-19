/**
 * Module "exports" — owner: EXPORTS. Rendered document artifacts (DOC-02/03/06, PROP-06).
 *
 * One row per render request. A row is written `queued`, the worker renders it from the
 * AUDIENCE VIEW (never raw blocks) with the PINNED brand-kit version, stores the bytes as a
 * private immutable file and stamps `finished_at`; from then on the row is immutable (DB
 * trigger). Baselined versions are rendered once per cache key
 * `(version, format, audience, kit, template)` and re-served afterwards (DOC-06); drafts
 * always render fresh. Pricing can only be in an artifact whose audience is `manager` or
 * `client_priced` (the latter requires `pricing.share_external`, audited).
 * RELATIVE imports only (drizzle-kit).
 */
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../../platform/db/columns";
import { files } from "../../platform/storage/schema";
import { employees } from "../org/schema";
import { projects } from "../clients/schema";
import { specDocuments } from "../specs/schema";
import { brandKits } from "../brandkit/schema";

export const exportFormatEnum = pgEnum("export_format", ["pdf", "docx"]);
/**
 * internal       — team copy: internal blocks kept, pricing removed
 * manager        — internal + pricing (pricing.view only; never leaves the company)
 * client         — client copy: internal blocks and pricing removed (default for clients)
 * client_priced  — client copy + commercial section (pricing.share_external, audited)
 */
export const exportAudienceEnum = pgEnum("export_audience", ["internal", "manager", "client", "client_priced"]);
export const exportStatusEnum = pgEnum("export_status", ["queued", "rendering", "ready", "failed"]);

/**
 * Bump when the PDF/DOCX templates change in a way that alters output (part of the cache key, so stored
 * baselined files from an older template are never re-served). 2 = PDF kit engine (renderDocumentPdf),
 * kit body renderer, static print fonts, page setup per document type (2026-11-24). 3 = commercial terms before
 * Next steps with the full pricing-store tables, Mermaid diagrams drawn, dates in the kit's declared time zone.
 * 4 = proposal frame (D4 facts, D7 footer, D10 option selection, lettered appendices), one copy-type label,
 * signature and seal only for signed-copy issuers.
 */
export const EXPORT_TEMPLATE_VERSION = 4;

export const exportArtifacts = pgTable(
  "export_artifacts",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    documentKind: text("document_kind").$type<"spec" | "proposal" | "blueprint">().notNull(),
    /** Null = the working draft at request time (never cached, always re-rendered). */
    versionId: uuid("version_id"),
    versionLabel: text("version_label").notNull(),
    versionState: text("version_state").notNull(),
    baselined: boolean("baselined").notNull().default(false),
    /** SHA-256 of the canonical document body that was rendered (the stable identity). */
    contentHash: text("content_hash").notNull(),
    format: exportFormatEnum("format").notNull(),
    audience: exportAudienceEnum("audience").notNull(),
    includesPricing: boolean("includes_pricing").notNull().default(false),
    /**
     * The copy carries the signature image and seal (DOC-STYLE D10: baselined final client copy requested by a
     * signed-copy issuer of the pinned kit). Part of the cache key: a signed file is never re-served to someone
     * the kit does not allow to issue one, and an unsigned one never stands in for a signed one.
     */
    signed: boolean("signed").notNull().default(false),
    kitId: uuid("kit_id")
      .notNull()
      .references(() => brandKits.id),
    kitVersion: integer("kit_version").notNull(),
    templateVersion: integer("template_version").notNull().default(EXPORT_TEMPLATE_VERSION),
    pageSize: text("page_size").$type<"letter" | "a4">().notNull().default("letter"),
    documentNumber: text("document_number").notNull(),
    title: text("title").notNull(),
    status: exportStatusEnum("status").notNull().default("queued"),
    fileId: uuid("file_id").references(() => files.id),
    /** SHA-256 of the stored file bytes (differs per render; the content hash does not). */
    fileSha256: text("file_sha256"),
    sizeBytes: integer("size_bytes"),
    pages: integer("pages"),
    /** Render checks (page count, TOC resolved, blank pages, pricing canary) for the record. */
    checks: jsonb("checks").$type<Record<string, unknown>>(),
    error: text("error"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => employees.id),
    createdAt: createdAt(),
    startedAt: tstz("started_at"),
    /** Set when the render finished (ready or failed). The row is immutable afterwards. */
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("export_artifacts_project_idx").on(t.projectId, t.createdAt),
    index("export_artifacts_document_idx").on(t.documentId),
    // DOC-06: one live artifact per cache key for baselined, price-free versions. Priced copies
    // are rendered per request (prices can change after a version was issued), never cached.
    uniqueIndex("export_artifacts_cache_uq")
      .on(t.versionId, t.format, t.audience, t.kitId, t.templateVersion, t.signed)
      .where(sql`${t.baselined} and ${t.status} <> 'failed' and not ${t.includesPricing}`),
  ],
);

export type ExportArtifactRow = typeof exportArtifacts.$inferSelect;
export type ExportAudience = (typeof exportAudienceEnum.enumValues)[number];
export type ExportFormat = (typeof exportFormatEnum.enumValues)[number];
