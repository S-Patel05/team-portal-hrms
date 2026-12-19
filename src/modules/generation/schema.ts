/**
 * Module "generation" — owner: GENERATION.
 *
 * Elicitation and spec generation on top of ENGINE (runs, sources) and SPECS (documents):
 *  - gen_understandings   versioned structured understanding of a project (ENG-05), append-only
 *  - gen_questions        the clarifying-question register (ENG-07)
 *  - gen_scores           ambiguity/completeness score history (ENG-06), append-only
 *  - gen_project_state    confirmed modules, team notes, link to the generated SRS (SPEC-01)
 *  - gen_findings         consistency + blind-reader findings on a spec (SPEC-12)
 *  - gen_suggestions      section rewrite suggestions awaiting accept/reject (SPEC-05)
 *  - gen_blueprints       versioned Build Blueprints (ENG-10), append-only; each version is issued
 *                         into the project's Blueprint document in SPECS for export and sharing
 *  - gen_step_cache       completed model-step outputs by idempotency key (no re-billing on re-runs)
 *
 * Use RELATIVE imports (drizzle-kit loads this file).
 */
import { boolean, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, timestamps, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { projects } from "../clients/schema";
import type { Block } from "../specs/model/blocks";
import type { BlueprintOutput, OutlineOutput, Understanding } from "./model/schemas";
import type { ProjectScore } from "./model/scoring";
import type { ExtractedQuestion, VerificationRow } from "./model/assemble";

export const genQuestionStatusEnum = pgEnum("gen_question_status", ["open", "answered", "assumed", "dismissed"]);
export const genFindingStatusEnum = pgEnum("gen_finding_status", ["open", "resolved", "dismissed"]);
export const genSuggestionStatusEnum = pgEnum("gen_suggestion_status", ["pending", "ready", "accepted", "rejected", "stale", "failed"]);

/** Evidence entry as stored with an understanding (the original text stays in engine_sources). */
export interface StoredEvidence {
  id: string;
  kind: "source_fact" | "answer";
  sourceRef: string;
  title: string;
  locator: string;
  statement: string;
  quote: string;
  clientVoice: boolean;
}

/** Mechanical evidence check for one understanding item (quotes.ts). */
export interface ItemVerification {
  itemId: string;
  /** Number of evidence refs and how many matched the original text. */
  total: number;
  verified: number;
  failures: { evidenceId: string; reason: string }[];
}

export interface SuggestionSide {
  glossary: Block[];
  assumptions: Block[];
  risks: Block[];
  questions: ExtractedQuestion[];
}

export interface ConfirmedModule {
  code: string;
  name: string;
  classification: "keep" | "connect" | "automate" | "build";
  purpose: string;
  /**
   * Work name of who confirmed the list, as stored at confirmation time. Never shown or sent
   * to the AI as stored: `loadBundle` replaces it with the CURRENT work name of
   * `gen_project_state.modules_confirmed_by` (BUILD-CONTRACT §9).
   */
  confirmedBy: string;
}

export const genUnderstandings = pgTable(
  "gen_understandings",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    data: jsonb("data").$type<Understanding>().notNull(),
    evidence: jsonb("evidence").$type<StoredEvidence[]>().notNull(),
    verification: jsonb("verification").$type<ItemVerification[]>().notNull(),
    /** Digest facts whose quotes did not match their source text at read time. */
    digestWarnings: jsonb("digest_warnings").$type<{ sourceId: string; title: string; failed: number; total: number }[]>().notNull().default([]),
    sourceIds: text("source_ids").array().notNull().default([]),
    answerCount: integer("answer_count").notNull().default(0),
    runId: uuid("run_id"),
    promptVersion: text("prompt_version").notNull(),
    model: text("model"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("gen_understandings_uq").on(t.projectId, t.version)],
);

export const genQuestions = pgTable(
  "gen_questions",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Display number per project (Q-01 …), never reused. */
    number: integer("number").notNull(),
    topicKey: text("topic_key").notNull(),
    area: text("area").notNull(),
    text: text("text").notNull(),
    whyItMatters: text("why_it_matters").notNull().default(""),
    blocking: boolean("blocking").notNull().default(false),
    answerFormat: text("answer_format").$type<"yes_no" | "choice" | "number" | "short_text" | "list">().notNull().default("short_text"),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    defaultAssumption: text("default_assumption").notNull().default(""),
    resolves: text("resolves").array().notNull().default([]),
    priorityScore: integer("priority_score").notNull().default(0),
    round: integer("round").notNull().default(1),
    origin: text("origin").$type<"engine" | "manual" | "generation">().notNull().default("engine"),
    status: genQuestionStatusEnum("status").notNull().default("open"),
    answer: text("answer").notNull().default(""),
    /** Who gave the answer: a client contact can back client-stated requirements; a team member cannot. */
    answeredByKind: text("answered_by_kind").$type<"client" | "team">(),
    /** Client answers: the contact's name as typed. Team answers: a snapshot of the work name; reads use `answeredByEmployeeId`. */
    answeredByName: text("answered_by_name"),
    /** Team answers only: the team member who gave the answer. Names are resolved to the CURRENT work name at read time (BUILD-CONTRACT §9). */
    answeredByEmployeeId: uuid("answered_by_employee_id").references(() => employees.id, { onDelete: "set null" }),
    answerChannel: text("answer_channel"),
    answeredAt: tstz("answered_at"),
    recordedBy: uuid("recorded_by").references(() => employees.id, { onDelete: "set null" }),
    dismissReason: text("dismiss_reason"),
    /** open_question block in the generated spec that mirrors this question. */
    specBlockId: text("spec_block_id"),
    runId: uuid("run_id"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("gen_questions_topic_uq").on(t.projectId, t.topicKey), uniqueIndex("gen_questions_number_uq").on(t.projectId, t.number)],
);

export const genScores = pgTable(
  "gen_scores",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    stage: text("stage").$type<"understanding" | "spec">().notNull(),
    overall: integer("overall").notNull(),
    data: jsonb("data").$type<ProjectScore>().notNull(),
    /** What changed the score: a new understanding, an answer, a generated spec, a review. */
    reason: text("reason").notNull(),
    documentId: uuid("document_id"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("gen_scores_project_idx").on(t.projectId, t.createdAt)],
);

export const genProjectState = pgTable("gen_project_state", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  confirmedModules: jsonb("confirmed_modules").$type<ConfirmedModule[]>().notNull().default([]),
  modulesConfirmedAt: tstz("modules_confirmed_at"),
  modulesConfirmedBy: uuid("modules_confirmed_by").references(() => employees.id, { onDelete: "set null" }),
  /** Trusted team notes for the dossier (never client text). */
  teamNotes: text("team_notes").notNull().default(""),
  /** The SPECS document the engine generated for this project. */
  specDocumentId: uuid("spec_document_id"),
  outline: jsonb("outline").$type<OutlineOutput>(),
  /** module heading block id → module code. */
  moduleHeadings: jsonb("module_headings").$type<Record<string, string>>().notNull().default({}),
  /** Draft content hash right after generation: regeneration replaces the draft only while it is unchanged. */
  generatedHash: text("generated_hash"),
  /** blockId → fingerprint of the content the ENGINE wrote; anything else is a human edit. */
  engineHashes: jsonb("engine_hashes").$type<Record<string, string>>().notNull().default({}),
  generatedAt: tstz("generated_at"),
  generationRunId: uuid("generation_run_id"),
  verification: jsonb("verification").$type<VerificationRow[]>().notNull().default([]),
  /** documentId → module code → module section fingerprint when its blind-reader pass ran (gate 9). */
  blindPasses: jsonb("blind_passes").$type<Record<string, Record<string, string>>>().notNull().default({}),
  updatedAt: tstz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const genFindings = pgTable(
  "gen_findings",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    runId: uuid("run_id"),
    origin: text("origin").$type<"lint" | "consistency" | "blind_reader">().notNull(),
    kind: text("kind").notNull(),
    severity: text("severity").$type<"blocking" | "major" | "minor">().notNull(),
    blockIds: text("block_ids").array().notNull().default([]),
    moduleCode: text("module_code"),
    description: text("description").notNull(),
    suggestedFix: text("suggested_fix").notNull().default(""),
    questionForClient: text("question_for_client").notNull().default(""),
    wouldAssume: text("would_assume").notNull().default(""),
    /** Blind-reader personas that raised it (developer, estimator). */
    personas: text("personas").array().notNull().default([]),
    status: genFindingStatusEnum("status").notNull().default("open"),
    resolutionNote: text("resolution_note"),
    resolvedBy: uuid("resolved_by").references(() => employees.id, { onDelete: "set null" }),
    resolvedAt: tstz("resolved_at"),
    /** Open-question block created from this finding (if any). */
    questionBlockId: text("question_block_id"),
    /** Draft hash the review ran against. */
    specHash: text("spec_hash"),
    /** Set when a later review replaced this (open) finding. */
    supersededAt: tstz("superseded_at"),
    createdAt: createdAt(),
  },
  (t) => [index("gen_findings_doc_idx").on(t.documentId, t.createdAt)],
);

export const genSuggestions = pgTable(
  "gen_suggestions",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    documentId: uuid("document_id").notNull(),
    headingId: text("heading_id").notNull(),
    sectionTitle: text("section_title").notNull(),
    sectionKey: text("section_key").notNull(),
    instruction: text("instruction").notNull(),
    status: genSuggestionStatusEnum("status").notNull().default("pending"),
    runId: uuid("run_id"),
    /** Fingerprints of the section blocks when the rewrite was requested (stale check). */
    baseHashes: jsonb("base_hashes").$type<Record<string, string>>().notNull().default({}),
    /** Section blocks as they were when requested (left side of the diff). */
    baseBlocks: jsonb("base_blocks").$type<Block[]>().notNull().default([]),
    proposed: jsonb("proposed").$type<Block[]>(),
    verification: jsonb("verification").$type<VerificationRow[]>().notNull().default([]),
    withdrawn: text("withdrawn").array().notNull().default([]),
    /** New central items the rewrite introduced (glossary, assumptions, risks, questions), appended on accept. */
    side: jsonb("side").$type<SuggestionSide>().notNull().default({ glossary: [], assumptions: [], risks: [], questions: [] }),
    /** story blockId → requirement blockIds it satisfies (traces filled after keys are allocated on accept). */
    traceLinks: jsonb("trace_links").$type<Record<string, string[]>>().notNull().default({}),
    error: text("error"),
    requestedBy: uuid("requested_by").references(() => employees.id, { onDelete: "set null" }),
    decidedBy: uuid("decided_by").references(() => employees.id, { onDelete: "set null" }),
    decidedAt: tstz("decided_at"),
    ...timestamps(),
  },
  (t) => [index("gen_suggestions_doc_idx").on(t.documentId, t.createdAt)],
);

export const genBlueprints = pgTable(
  "gen_blueprints",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    data: jsonb("data").$type<BlueprintOutput>().notNull(),
    wordCount: integer("word_count").notNull(),
    origin: text("origin").$type<"engine" | "edit">().notNull(),
    note: text("note").notNull().default(""),
    /** Items whose client-stated basis failed the quote check (downgraded label, content kept). */
    downgraded: integer("downgraded").notNull().default(0),
    runId: uuid("run_id"),
    promptVersion: text("prompt_version"),
    /** The project's Blueprint document in SPECS (kind "blueprint") and the issued version this one became (ENG-10 export/share). */
    documentId: uuid("document_id"),
    specVersionId: uuid("spec_version_id"),
    createdBy: uuid("created_by").references(() => employees.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("gen_blueprints_uq").on(t.projectId, t.version)],
);

/**
 * Generation step cache (idempotency): the validated output of a completed model call, keyed by
 * sha256(prompt version, output schema, provider, model, effort, the exact request content). A
 * re-run or a resumed run with the same inputs reuses it instead of paying for the call again.
 * Rows are written once and never updated (onConflictDoNothing); a prompt, schema or model change
 * produces a different key.
 */
export const genStepCache = pgTable(
  "gen_step_cache",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    stepKind: text("step_kind").notNull(),
    promptVersion: text("prompt_version").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    /** Parsed, validated step output (after the wording repair, when one ran). */
    output: jsonb("output").$type<unknown>().notNull(),
    /** What producing it cost (the model call plus a repair call), for "saved" reporting. */
    costMicros: integer("cost_micros").notNull().default(0),
    /** The run and step that paid for it. */
    runId: uuid("run_id"),
    stepKey: text("step_key"),
    hits: integer("hits").notNull().default(0),
    createdAt: createdAt(),
    lastHitAt: tstz("last_hit_at"),
  },
  (t) => [uniqueIndex("gen_step_cache_key_uq").on(t.projectId, t.idempotencyKey)],
);

export type UnderstandingRow = typeof genUnderstandings.$inferSelect;
export type QuestionRow = typeof genQuestions.$inferSelect;
export type ScoreRow = typeof genScores.$inferSelect;
export type ProjectStateRow = typeof genProjectState.$inferSelect;
export type FindingRow = typeof genFindings.$inferSelect;
export type SuggestionRow = typeof genSuggestions.$inferSelect;
export type BlueprintRow = typeof genBlueprints.$inferSelect;
export type StepCacheRow = typeof genStepCache.$inferSelect;
