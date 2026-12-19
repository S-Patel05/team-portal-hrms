/**
 * Module "demos" — owner: EXPORTS. Per-tier interactive single-file HTML demos (DEMO-01..03).
 *
 * A demo is generated from the REDACTED (client-audience) view of one immutable spec
 * version, for one tier (a named scope set of modules). The HTML is untrusted code: it is
 * stored here only after a static lint and a headless-Chrome run with every network
 * request blocked, and is served exclusively from the separate demo origin inside a
 * sandboxed iframe with a strict CSP. Rows become immutable once `finished_at` is set
 * (DB trigger); regenerating creates a new numbered version. A demo is stale when its
 * spec version is no longer the document's current baseline.
 *
 * Demos of a PROPOSAL option (DEMO-01 via PROP-01) also record the proposal, the option and a
 * hash of the option's scope (name + pinned spec version + requirement ids): such a demo is
 * stale when the proposal moves to another baseline or the option's scope or name changes.
 * Their tier keys are positional ("option-1"); the internal keys basic / pro / max never
 * reach a demo as ids (a version may still be NAMED anything the manager chose, Basic included).
 * Versions are numbered per proposal option.
 * RELATIVE imports only (drizzle-kit).
 */
import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { projects } from "../clients/schema";
import { specDocuments } from "../specs/schema";
import type { DemoConfig } from "./config";
import type { DemoValidationReport } from "./report";

export const demoStatusEnum = pgEnum("demo_status", ["queued", "generating", "validating", "ready", "failed"]);

export interface DemoTierScope {
  key: string;
  name: string;
  /** Module heading block ids included in this tier. */
  moduleIds: string[];
  /** Module titles (display, frozen at request time). */
  moduleNames: string[];
  /** Modules shown locked ("available in a larger option"). */
  lockedModuleNames: string[];
  /** The whole scope set this tier belongs to (so the demo can show the other tiers locked). */
  allTiers: { key: string; name: string; moduleIds: string[] }[];
}

export const demos = pgTable(
  "demos",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    versionId: uuid("version_id").notNull(),
    versionLabel: text("version_label").notNull(),
    /** Content hash of the spec version the demo was generated from. */
    specContentHash: text("spec_content_hash").notNull(),
    tierKey: text("tier_key").notNull(),
    tierName: text("tier_name").notNull(),
    scope: jsonb("scope").$type<DemoTierScope>().notNull(),
    /** Proposal option demos: the proposal, its option and the option's scope hash at request time. */
    proposalId: uuid("proposal_id"),
    proposalTierId: uuid("proposal_tier_id"),
    scopeHash: text("scope_hash"),
    /** 1, 2, 3 … per (document, tier). */
    demoVersion: integer("demo_version").notNull(),
    status: demoStatusEnum("status").notNull().default("queued"),
    /** Structured demo content the engine produced (validated against the config schema). */
    config: jsonb("config").$type<DemoConfig>(),
    html: text("html"),
    htmlSha256: text("html_sha256"),
    sizeBytes: integer("size_bytes"),
    validation: jsonb("validation").$type<DemoValidationReport>(),
    provider: text("provider"),
    model: text("model"),
    costMicros: integer("cost_micros"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => employees.id),
    createdAt: createdAt(),
    startedAt: tstz("started_at"),
    finishedAt: tstz("finished_at"),
  },
  (t) => [
    index("demos_project_idx").on(t.projectId, t.createdAt),
    index("demos_document_idx").on(t.documentId, t.tierKey),
    index("demos_proposal_idx").on(t.proposalId),
    uniqueIndex("demos_version_uq")
      .on(t.documentId, t.tierKey, t.demoVersion)
      .where(sql`${t.proposalTierId} is null`),
    uniqueIndex("demos_proposal_tier_version_uq")
      .on(t.proposalTierId, t.demoVersion)
      .where(sql`${t.proposalTierId} is not null`),
  ],
);

export type DemoRow = typeof demos.$inferSelect;
export type DemoStatus = (typeof demoStatusEnum.enumValues)[number];
