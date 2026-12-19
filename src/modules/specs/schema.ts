/**
 * Module "specs" — owner: SPECS. Spec documents, drafts, immutable versions and baselines,
 * requirement key registry, comments, review assignments, change requests and drift log.
 * Re-exported from `src/platform/db/schema.ts`. RELATIVE imports only (drizzle-kit).
 *
 * Integrity (ARCHITECTURE §4, PITFALLS G1–G4):
 *  - `spec_versions.body` and `content_hash` can never change once written; a baselined or
 *    superseded version can only move baselined → superseded (DB trigger, triggers.ts).
 *  - `spec_baselines`, `spec_req_keys` and `spec_drift_events` are append-only (DB trigger).
 *  - Requirement keys are allocated from monotonic counters and recorded forever.
 *  - `projectId` references the ENGINE module's projects table (FK added at integration);
 *    `projectName` is a display snapshot so specs remain readable on their own.
 */
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tstz, updatedAt } from "../../platform/db/columns";
import { projects } from "../clients/schema";
import { employees } from "../org/schema";
import type { Block } from "./model/blocks";
import type { GateReport } from "./model/gates";
import type { DiffStats, RequirementChange } from "./model/diff";

export const specDocKindEnum = pgEnum("spec_doc_kind", ["srs", "proposal", "blueprint"]);
export const specVersionStateEnum = pgEnum("spec_version_state", ["saved", "baselined", "superseded"]);
export const specCrStatusEnum = pgEnum("spec_cr_status", ["proposed", "in_progress", "submitted", "approved", "rejected", "withdrawn"]);
export const specReviewStatusEnum = pgEnum("spec_review_status", ["assigned", "in_progress", "submitted", "cancelled"]);

export type SpecBodyJson = { blocks: Block[] };

export const specDocuments = pgTable(
  "spec_documents",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    projectName: text("project_name").notNull(),
    clientName: text("client_name"),
    /** 2–10 uppercase chars used in requirement keys (REQ-<code>-001). Immutable once keys exist. */
    docCode: text("doc_code").notNull(),
    kind: specDocKindEnum("kind").notNull().default("srs"),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    status: text("status").$type<"active" | "archived">().notNull().default("active"),
    /** Lineage this document was duplicated from (SPEC-10 "use as a starting point"). */
    sourceVersionId: uuid("source_version_id"),
    currentBaselineId: uuid("current_baseline_id"),
    latestVersionNo: integer("latest_version_no").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => employees.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("spec_documents_project_idx").on(t.projectId), index("spec_documents_created_by_idx").on(t.createdBy)],
);

/** People explicitly working on a document (self-scope readers/editors see it). */
export const specDocumentMembers = pgTable(
  "spec_document_members",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    role: text("role").$type<"editor" | "viewer">().notNull().default("editor"),
    addedBy: uuid("added_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.employeeId] }), index("spec_document_members_employee_idx").on(t.employeeId)],
);

/** The single mutable working draft of a document (optimistic `rev`). Autosaves are not versions. */
export const specDrafts = pgTable("spec_drafts", {
  documentId: uuid("document_id")
    .primaryKey()
    .references(() => specDocuments.id, { onDelete: "cascade" }),
  body: jsonb("body").$type<SpecBodyJson>().notNull(),
  contentHash: text("content_hash").notNull(),
  rev: integer("rev").notNull().default(1),
  /** Version this draft was started from (null = blank). */
  baseVersionId: uuid("base_version_id"),
  /** After a baseline, the change request the draft is being edited under (else locked). */
  changeRequestId: uuid("change_request_id"),
  updatedBy: uuid("updated_by").references(() => employees.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

/** Immutable saved versions (snapshots). Every saved version is kept (SPEC-07). */
export const specVersions = pgTable(
  "spec_versions",
  {
    id: pk(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    versionNo: integer("version_no").notNull(),
    label: text("label").notNull(),
    note: text("note").notNull().default(""),
    state: specVersionStateEnum("state").notNull().default("saved"),
    schemaVersion: integer("schema_version").notNull().default(1),
    body: jsonb("body").$type<SpecBodyJson>().notNull(),
    /** sha256 of the canonical JSON body (sorted keys). Verified at baseline. */
    contentHash: text("content_hash").notNull(),
    parentVersionId: uuid("parent_version_id"),
    changeRequestId: uuid("change_request_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => employees.id),
    createdAt: createdAt(),
    baselineNo: integer("baseline_no"),
    baselinedAt: tstz("baselined_at"),
    baselinedBy: uuid("baselined_by").references(() => employees.id),
    supersededAt: tstz("superseded_at"),
  },
  (t) => [uniqueIndex("spec_versions_doc_no_uq").on(t.documentId, t.versionNo), index("spec_versions_doc_state_idx").on(t.documentId, t.state)],
);

/** Baseline register (append-only). */
export const specBaselines = pgTable(
  "spec_baselines",
  {
    id: pk(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => specVersions.id, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    label: text("label").notNull(),
    contentHash: text("content_hash").notNull(),
    changeRequestId: uuid("change_request_id"),
    approvedBy: uuid("approved_by")
      .notNull()
      .references(() => employees.id),
    approvedAt: tstz("approved_at").notNull().defaultNow(),
    gateReport: jsonb("gate_report").$type<GateReport>().notNull(),
  },
  (t) => [uniqueIndex("spec_baselines_doc_number_uq").on(t.documentId, t.number), uniqueIndex("spec_baselines_version_uq").on(t.versionId)],
);

/**
 * Monotonic counters per project + document code + kind (never decremented). Every document
 * of a project that uses the same code (a regenerated spec, a duplicate) allocates from the
 * same counter, so a key is never issued twice inside a project (SPEC-02, PITFALLS G3).
 */
export const specProjectReqCounters = pgTable(
  "spec_project_req_counters",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    docCode: text("doc_code").notNull(),
    kind: text("kind").$type<"requirement" | "user_story" | "nfr">().notNull(),
    nextN: integer("next_n").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.docCode, t.kind] })],
);

/**
 * Project-wide key registry (append-only): a key names exactly one block in its project,
 * forever. A block carried into a duplicate keeps its key (same block id); any new block gets
 * a key no document of the project has used.
 */
export const specProjectReqKeys = pgTable(
  "spec_project_req_keys",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    reqKey: text("req_key").notNull(),
    blockId: text("block_id").notNull(),
    kind: text("kind").$type<"requirement" | "user_story" | "nfr">().notNull(),
    /** Document that first allocated the key. */
    documentId: uuid("document_id").references(() => specDocuments.id, { onDelete: "restrict" }),
    allocatedAt: createdAt(),
  },
  (t) => [uniqueIndex("spec_project_req_keys_project_key_uq").on(t.projectId, t.reqKey)],
);

/** Monotonic per-document counters (legacy; superseded by `spec_project_req_counters`). */
export const specReqCounters = pgTable(
  "spec_req_counters",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"requirement" | "user_story" | "nfr">().notNull(),
    nextN: integer("next_n").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.kind] })],
);

/** Every key ever issued (append-only). A key is bound to one block forever and never reused. */
export const specReqKeys = pgTable(
  "spec_req_keys",
  {
    id: pk(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    reqKey: text("req_key").notNull(),
    blockId: text("block_id").notNull(),
    kind: text("kind").$type<"requirement" | "user_story" | "nfr">().notNull(),
    allocatedBy: uuid("allocated_by").references(() => employees.id),
    allocatedAt: createdAt(),
  },
  (t) => [uniqueIndex("spec_req_keys_doc_key_uq").on(t.documentId, t.reqKey), uniqueIndex("spec_req_keys_doc_block_kind_uq").on(t.documentId, t.blockId, t.kind)],
);

/** Threaded comments anchored to a blockId (stable across every version of the document). */
export const specComments = pgTable(
  "spec_comments",
  {
    id: pk(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "cascade" }),
    blockId: text("block_id").notNull(),
    /** Null for a thread root; the root comment id for replies. */
    threadId: uuid("thread_id"),
    authorId: uuid("author_id")
      .notNull()
      .references(() => employees.id),
    body: text("body").notNull(),
    /** Optional quoted text span (W3C TextQuoteSelector style) the comment refers to. */
    quote: text("quote").notNull().default(""),
    /** Fingerprint of the block text when the thread was opened → "outdated" marker. */
    blockFingerprint: text("block_fingerprint").notNull().default(""),
    /** Version label the comment was made on ("Draft", "v3"). */
    createdOnLabel: text("created_on_label").notNull().default("Draft"),
    resolvedAt: tstz("resolved_at"),
    resolvedBy: uuid("resolved_by").references(() => employees.id),
    resolvedOnLabel: text("resolved_on_label"),
    editedAt: tstz("edited_at"),
    deletedAt: tstz("deleted_at"),
    createdAt: createdAt(),
  },
  (t) => [index("spec_comments_doc_block_idx").on(t.documentId, t.blockId), index("spec_comments_thread_idx").on(t.threadId)],
);

export const specReviewAssignments = pgTable(
  "spec_review_assignments",
  {
    id: pk(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "cascade" }),
    /** PINNED to one immutable version. */
    versionId: uuid("version_id")
      .notNull()
      .references(() => specVersions.id, { onDelete: "restrict" }),
    reviewerId: uuid("reviewer_id")
      .notNull()
      .references(() => employees.id),
    assignedBy: uuid("assigned_by")
      .notNull()
      .references(() => employees.id),
    dueAt: tstz("due_at").notNull(),
    instructions: text("instructions").notNull().default(""),
    status: specReviewStatusEnum("status").notNull().default("assigned"),
    verdict: text("verdict").$type<"approved" | "changes_requested">(),
    summary: text("summary").notNull().default(""),
    approvalRequestId: uuid("approval_request_id"),
    submittedAt: tstz("submitted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("spec_review_assignments_reviewer_idx").on(t.reviewerId, t.status),
    index("spec_review_assignments_doc_idx").on(t.documentId),
    uniqueIndex("spec_review_assignments_open_uq")
      .on(t.versionId, t.reviewerId)
      .where(sql`${t.status} in ('assigned', 'in_progress')`),
  ],
);

/** Per-section OK / issue marks by a reviewer. */
export const specReviewMarks = pgTable(
  "spec_review_marks",
  {
    id: pk(),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => specReviewAssignments.id, { onDelete: "cascade" }),
    sectionBlockId: text("section_block_id").notNull(),
    status: text("status").$type<"ok" | "issue">().notNull(),
    /** For issues: does the section fit the requirement, and is it feasible within the deadline? */
    requirementFit: boolean("requirement_fit"),
    feasible: boolean("feasible"),
    note: text("note").notNull().default(""),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("spec_review_marks_uq").on(t.assignmentId, t.sectionBlockId)],
);

export const specChangeRequests = pgTable(
  "spec_change_requests",
  {
    id: pk(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    key: text("key").notNull(), // CR-001
    title: text("title").notNull(),
    whatChanged: text("what_changed").notNull(),
    why: text("why").notNull(),
    requestedBySource: text("requested_by_source").$type<"client" | "internal">().notNull(),
    /** Client contact name, or the internal requester's name. */
    requestedByName: text("requested_by_name").notNull(),
    requestedByEmployeeId: uuid("requested_by_employee_id").references(() => employees.id),
    raisedBy: uuid("raised_by")
      .notNull()
      .references(() => employees.id),
    scopeImpact: text("scope_impact").$type<"none" | "minor" | "moderate" | "major">().notNull().default("minor"),
    scopeImpactNote: text("scope_impact_note").notNull().default(""),
    /** Positive = later delivery, negative = earlier. */
    timelineImpactDays: integer("timeline_impact_days").notNull().default(0),
    timelineImpactNote: text("timeline_impact_note").notNull().default(""),
    /**
     * Manager-only price impact: an opaque reference resolved by the pricing module
     * (`pricing.cr_price_impacts`). Never an amount. Stripped from every DTO for actors
     * without `pricing.view`.
     */
    priceImpactRef: text("price_impact_ref"),
    status: specCrStatusEnum("status").notNull().default("proposed"),
    baseBaselineId: uuid("base_baseline_id").references(() => specBaselines.id),
    targetVersionId: uuid("target_version_id").references(() => specVersions.id),
    resultBaselineId: uuid("result_baseline_id").references(() => specBaselines.id),
    approvalRequestId: uuid("approval_request_id"),
    diffStats: jsonb("diff_stats").$type<DiffStats>(),
    requirementChanges: jsonb("requirement_changes").$type<RequirementChange[]>(),
    decidedBy: uuid("decided_by").references(() => employees.id),
    decidedAt: tstz("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("spec_change_requests_doc_number_uq").on(t.documentId, t.number),
    index("spec_change_requests_doc_status_idx").on(t.documentId, t.status),
  ],
);

/** Drift log (append-only): every version, baseline and change-request event. */
export const specDriftEvents = pgTable(
  "spec_drift_events",
  {
    id: pk(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => specDocuments.id, { onDelete: "restrict" }),
    kind: text("kind")
      .$type<
        | "document_created"
        | "version_saved"
        | "baseline_created"
        | "draft_reopened"
        | "cr_raised"
        | "cr_started"
        | "cr_submitted"
        | "cr_approved"
        | "cr_rejected"
        | "cr_withdrawn"
        | "review_assigned"
        | "review_submitted"
      >()
      .notNull(),
    changeRequestId: uuid("change_request_id"),
    versionId: uuid("version_id"),
    baselineId: uuid("baseline_id"),
    actorId: uuid("actor_id").references(() => employees.id),
    summary: text("summary").notNull(),
    stats: jsonb("stats").$type<Partial<DiffStats> & { requirementChanges?: number }>(),
    createdAt: createdAt(),
  },
  (t) => [index("spec_drift_events_doc_idx").on(t.documentId, t.createdAt)],
);
