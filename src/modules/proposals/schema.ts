/**
 * Module "proposals" — owner: PROPOSALS. Re-exported from `src/platform/db/schema.ts`.
 * RELATIVE imports only (drizzle-kit loads this file).
 *
 * A row of `proposals` is a CLIENT DOCUMENT built on ONE pinned spec baseline (ARCHITECTURE D8): a Brief
 * (requirements for sign-off) or a Proposal (commercial), with one version or 2–3 versions (tiers) defined as
 * SCOPE SETS over that baseline: versions are views over the canonical spec, never copies of it. The setup
 * (type, versions, pricing, naming preset) is chosen by the manager and fixed once the client document is
 * issued (user decision 2026-11-24). Each version has a client-facing name, never forced to any word list; its
 * key (basic / pro / max) is internal only and never printed. Every table here is money-free by construction
 * (PROP-04): prices, line
 * items, milestones, rates and CR price impacts live ONLY in the `pricing` Postgres schema
 * owned by `src/modules/pricing`, keyed by the opaque `pricing_ref` strings minted here.
 * Effort (person-days) is NOT pricing and stays here so reviewers can judge feasibility.
 *
 *  - `proposal_narrative_versions` is append-only (DB trigger): every AI draft and every
 *    manual save is a new immutable version; the latest one is current.
 *  - `proposal_events` is the append-only activity log shown on the overview.
 */
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { projects } from "../clients/schema";
import { employees } from "../org/schema";
import { specBaselines, specDocuments, specVersions } from "../specs/schema";

export const proposalStatusEnum = pgEnum("proposal_status", ["draft", "in_review", "ready", "sent", "accepted", "declined", "archived"]);
export const proposalReviewStatusEnum = pgEnum("proposal_review_status", ["assigned", "submitted", "cancelled"]);

/** One delivery phase of a tier's timeline (the portal: Understand → Scope → Build → Test → Introduce → Support). */
export interface TimelinePhase {
  name: string;
  weeks: number;
}

export interface NarrativeSections {
  /** Executive summary for the client. */
  summary: string;
  /** Our understanding of the client's needs. */
  understanding: string;
  /** Proposed solution per tier, keyed by tier key (basic / pro / max). */
  solutions: Record<string, string>;
  /** Timeline narrative (the tier timelines themselves are structured data). */
  timeline: string;
  assumptions: string[];
  /** Terms are human-authored only (never generated). */
  terms: string;
  /**
   * The setup the text was written for (`setupKeyOf`: type, versions mode, version keys). Absent on versions saved
   * before it was recorded (read as fitting). When it differs from the document's setup the text is out of date.
   */
  setup?: string;
}

export interface PriceFlag {
  section: string;
  excerpt: string;
}

export interface TierFeedback {
  tierId: string;
  effortOk: boolean | null;
  timelineOk: boolean | null;
  note: string;
}

export const proposals = pgTable(
  "proposals",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    specDocumentId: uuid("spec_document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    /** The ONE baseline every tier scopes over. Advancing it is an explicit, logged re-pin. */
    baselineId: uuid("baseline_id")
      .notNull()
      .references(() => specBaselines.id, { onDelete: "restrict" }),
    specVersionId: uuid("spec_version_id")
      .notNull()
      .references(() => specVersions.id, { onDelete: "restrict" }),
    baselineLabel: text("baseline_label").notNull(),
    baselineHash: text("baseline_hash").notNull(),
    title: text("title").notNull(),
    /** Short client-facing reference, e.g. "SH-TABL-P1". */
    reference: text("reference").notNull(),
    status: proposalStatusEnum("status").notNull().default("draft"),
    validUntil: date("valid_until", { mode: "string" }),
    recommendedTierId: uuid("recommended_tier_id"),
    /** Document type: "brief" (requirements for sign-off, no sales narrative) or "proposal" (commercial). */
    docKind: text("doc_kind").$type<"brief" | "proposal">().notNull().default("proposal"),
    /** "single" (exactly one version) or "multiple" (2–3 versions). The versions themselves are `proposal_tiers`. */
    versionsMode: text("versions_mode").$type<"single" | "multiple">().notNull().default("multiple"),
    /**
     * Whether CLIENT copies may carry commercial terms (pricing store, PROP-06). Off: no commercial content in
     * any client copy. Internal reviewer copies never carry pricing either way (PROP-05).
     */
    includePricing: boolean("include_pricing").notNull().default(true),
    /** The naming preset last applied to the versions ("custom" once names are typed by hand). Names stay editable. */
    namingPreset: text("naming_preset")
      .$type<"essential" | "foundation" | "launch" | "outcome" | "basic_pro_max" | "custom">()
      .notNull()
      .default("custom"),
    acceptedTierId: uuid("accepted_tier_id"),
    /**
     * The issued client document (a spec document of kind "proposal" written from these
     * records, money-free). Each issue is a baselined version; exports and share links pin it.
     */
    proposalDocumentId: uuid("proposal_document_id").references(() => specDocuments.id, { onDelete: "restrict" }),
    decisionNote: text("decision_note"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => employees.id),
    updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
    sentAt: tstz("sent_at"),
    decidedAt: tstz("decided_at"),
    archivedAt: tstz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("proposals_project_idx").on(t.projectId),
    index("proposals_spec_idx").on(t.specDocumentId),
    uniqueIndex("proposals_reference_uq").on(t.reference),
    uniqueIndex("proposals_document_uq").on(t.proposalDocumentId),
    check("proposals_doc_kind_ck", sql`${t.docKind} in ('brief', 'proposal')`),
    check("proposals_versions_mode_ck", sql`${t.versionsMode} in ('single', 'multiple')`),
    check("proposals_naming_preset_ck", sql`${t.namingPreset} in ('essential', 'foundation', 'launch', 'outcome', 'basic_pro_max', 'custom')`),
  ],
);

export const proposalTiers = pgTable(
  "proposal_tiers",
  {
    id: pk(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** Internal key used by the narrative and the pricing ref: basic | pro | max. Never printed. */
    key: text("key").notNull(),
    /** Client-facing version name, exactly as the manager set it (unique within the document, 40 characters at most). */
    name: text("name").notNull(),
    /** Optional one-line subtitle of the version ("Must-haves, live and supported"). */
    tagline: text("tagline").notNull().default(""),
    /** Who this tier is for and what it leaves out (human-authored). */
    summary: text("summary").notNull().default(""),
    phases: jsonb("phases").$type<TimelinePhase[]>().notNull().default([]),
    deliverables: jsonb("deliverables").$type<string[]>().notNull().default([]),
    /** In-scope requirement-like spec block ids (stable across versions). */
    scopeBlockIds: jsonb("scope_block_ids").$type<string[]>().notNull().default([]),
    /** Delivery overhead on top of requirement estimates (PM, QA, deployment, handover), tenths of a person-day. */
    overheadTenths: integer("overhead_tenths").notNull().default(0),
    overheadNote: text("overhead_note").notNull().default(""),
    /** Opaque key resolved ONLY by the pricing module ("pricing:tier:<id>"). Never an amount. */
    pricingRef: text("pricing_ref").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("proposal_tiers_key_uq").on(t.proposalId, t.key),
    uniqueIndex("proposal_tiers_pricing_ref_uq").on(t.pricingRef),
    index("proposal_tiers_proposal_idx").on(t.proposalId, t.position),
  ],
);

/** Person-day estimate per requirement (shared by every tier that includes it). Effort is not pricing. */
export const proposalEstimates = pgTable(
  "proposal_estimates",
  {
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "cascade" }),
    blockId: text("block_id").notNull(),
    /** Tenths of a person-day (2.5 days = 25). */
    effortTenths: integer("effort_tenths").notNull(),
    note: text("note").notNull().default(""),
    updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.proposalId, t.blockId] })],
);

/** Immutable narrative versions (append-only). The latest is current. */
export const proposalNarrativeVersions = pgTable(
  "proposal_narrative_versions",
  {
    id: pk(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "restrict" }),
    versionNo: integer("version_no").notNull(),
    sections: jsonb("sections").$type<NarrativeSections>().notNull(),
    source: text("source").$type<"ai" | "manual">().notNull(),
    /** Engine run that drafted it (AI versions). */
    runId: uuid("run_id"),
    model: text("model"),
    /** Free-text price scanner hits (prices typed or generated into prose). */
    priceFlags: jsonb("price_flags").$type<PriceFlag[]>().notNull().default([]),
    note: text("note").notNull().default(""),
    createdBy: uuid("created_by").references(() => employees.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("proposal_narrative_versions_no_uq").on(t.proposalId, t.versionNo)],
);

/** Dev reviewers check feasibility of scope, effort and timeline on the pricing-free reviewer copy (PROP-05). */
export const proposalReviews = pgTable(
  "proposal_reviews",
  {
    id: pk(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "cascade" }),
    reviewerId: uuid("reviewer_id")
      .notNull()
      .references(() => employees.id),
    assignedBy: uuid("assigned_by")
      .notNull()
      .references(() => employees.id),
    status: proposalReviewStatusEnum("status").notNull().default("assigned"),
    instructions: text("instructions").notNull().default(""),
    dueAt: tstz("due_at").notNull(),
    verdict: text("verdict").$type<"approved" | "changes_requested">(),
    summary: text("summary").notNull().default(""),
    tierFeedback: jsonb("tier_feedback").$type<TierFeedback[]>().notNull().default([]),
    approvalRequestId: uuid("approval_request_id"),
    submittedAt: tstz("submitted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("proposal_reviews_proposal_idx").on(t.proposalId),
    index("proposal_reviews_reviewer_idx").on(t.reviewerId, t.status),
    uniqueIndex("proposal_reviews_open_uq")
      .on(t.proposalId, t.reviewerId)
      .where(sql`${t.status} = 'assigned'`),
  ],
);

/** Activity log (append-only). Summaries never carry amounts. */
export const proposalEvents = pgTable(
  "proposal_events",
  {
    id: pk(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id, { onDelete: "restrict" }),
    kind: text("kind").notNull(),
    actorId: uuid("actor_id").references(() => employees.id),
    summary: text("summary").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("proposal_events_proposal_idx").on(t.proposalId, t.createdAt)],
);

export type ProposalRow = typeof proposals.$inferSelect;
export type ProposalTierRow = typeof proposalTiers.$inferSelect;
export type ProposalStatus = (typeof proposalStatusEnum.enumValues)[number];
