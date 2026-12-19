/**
 * Module "engine" — owner: ENGINE.
 * Project sources (ENG-02), project chat (ENG-03), and the durable run/step ledger with an
 * append-only, per-run ordered event log for SSE progress (ENG-08).
 */
import { bigint, bigserial, index, integer, jsonb, pgEnum, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, timestamps, tstz } from "../../platform/db/columns";
import { employees } from "../org/schema";
import { projects } from "../clients/schema";

export const sourceKindEnum = pgEnum("engine_source_kind", ["file", "text", "connector"]);
export const sourceStatusEnum = pgEnum("engine_source_status", ["pending", "processing", "ready", "failed"]);
export const runStatusEnum = pgEnum("engine_run_status", [
  "queued",
  "running",
  "waiting_input",
  "succeeded",
  "failed",
  "cancelled",
  "stopped_budget",
]);
export const stepStatusEnum = pgEnum("engine_step_status", ["pending", "queued", "running", "succeeded", "failed", "skipped"]);
export const chatRoleEnum = pgEnum("engine_chat_role", ["user", "assistant", "notice"]);
export const chatStatusEnum = pgEnum("engine_chat_status", ["complete", "streaming", "failed", "stopped"]);

/** What the quarantined reader produced for a source (flat schema; see engine/quarantine.ts). */
export interface SourceDigest {
  summary: string;
  documentType: string;
  facts: { kind: string; statement: string; quote: string; locator: string }[];
  openQuestions: string[];
  suspiciousInstructions: string[];
}

export interface ExtractionMeta {
  method: string;
  pages?: number;
  sheets?: string[];
  words?: number;
  characters?: number;
  truncated?: boolean;
  width?: number;
  height?: number;
  /** Hidden-content and prompt-injection hygiene flags found during extraction. */
  flags?: string[];
  warnings?: string[];
  /**
   * PDFs and images: whether `extracted_text` can be used to check quotes mechanically.
   * "missing" (scanned / image) and "unreliable" (unmapped fonts, or the file could not be
   * decoded within limits) store no text; reader quotes are then marked "unverifiable".
   */
  textLayer?: "reliable" | "missing" | "unreliable";
}

export const engineSources = pgTable(
  "engine_sources",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: sourceKindEnum("kind").notNull(),
    title: text("title").notNull(),
    /** Private stored file (kind=file). */
    fileId: uuid("file_id"),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull().default(0),
    sha256: text("sha256"),
    /** Connector that produced this source (kind=connector). */
    connectorId: uuid("connector_id"),
    status: sourceStatusEnum("status").notNull().default("pending"),
    statusMessage: text("status_message"),
    extractedText: text("extracted_text"),
    extraction: jsonb("extraction").$type<ExtractionMeta>(),
    digest: jsonb("digest").$type<SourceDigest>(),
    digestModel: text("digest_model"),
    note: text("note"),
    addedBy: uuid("added_by").references(() => employees.id, { onDelete: "set null" }),
    deletedAt: tstz("deleted_at"),
    deletedBy: uuid("deleted_by").references(() => employees.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [index("engine_sources_project_idx").on(t.projectId, t.createdAt)],
);

export const engineRuns = pgTable(
  "engine_runs",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Registered run kind (engine/run-kinds.ts): "chat_reply", "source_digest", … */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    status: runStatusEnum("status").notNull().default("queued"),
    requestedBy: uuid("requested_by").references(() => employees.id, { onDelete: "set null" }),
    /** Kind-specific input (ids only). */
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    /** Per-run cost cap (micro-USD) snapshotted at creation (AIP-04). */
    capMicros: bigint("cap_micros", { mode: "number" }).notNull(),
    spentMicros: bigint("spent_micros", { mode: "number" }).notNull().default(0),
    progress: integer("progress").notNull().default(0),
    currentStep: text("current_step"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    startedAt: tstz("started_at"),
    finishedAt: tstz("finished_at"),
    heartbeatAt: tstz("heartbeat_at"),
    cancelledBy: uuid("cancelled_by").references(() => employees.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [index("engine_runs_project_idx").on(t.projectId, t.createdAt), index("engine_runs_status_idx").on(t.status)],
);

export const engineSteps = pgTable(
  "engine_steps",
  {
    id: pk(),
    runId: uuid("run_id")
      .notNull()
      .references(() => engineRuns.id, { onDelete: "cascade" }),
    stepKey: text("step_key").notNull(),
    label: text("label").notNull(),
    parentKeys: text("parent_keys").array().notNull().default([]),
    position: integer("position").notNull().default(0),
    status: stepStatusEnum("status").notNull().default("pending"),
    attempt: integer("attempt").notNull().default(0),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    output: jsonb("output").$type<Record<string, unknown>>(),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    promptVersion: text("prompt_version"),
    error: text("error"),
    startedAt: tstz("started_at"),
    finishedAt: tstz("finished_at"),
    heartbeatAt: tstz("heartbeat_at"),
  },
  (t) => [uniqueIndex("engine_steps_uq").on(t.runId, t.stepKey)],
);

/** Append-only event log; `seq` is the SSE event id (Last-Event-ID resume). */
export const engineRunEvents = pgTable(
  "engine_run_events",
  {
    seq: bigserial("seq", { mode: "number" }).primaryKey(),
    runId: uuid("run_id")
      .notNull()
      .references(() => engineRuns.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("engine_run_events_run_idx").on(t.runId, t.seq)],
);

export const engineChatMessages = pgTable(
  "engine_chat_messages",
  {
    id: pk(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    role: chatRoleEnum("role").notNull(),
    /** Who wrote it (user) or who asked for it (assistant). */
    authorId: uuid("author_id").references(() => employees.id, { onDelete: "set null" }),
    content: text("content").notNull(),
    status: chatStatusEnum("status").notNull().default("complete"),
    runId: uuid("run_id"),
    provider: text("provider"),
    model: text("model"),
    replyToId: uuid("reply_to_id"),
    ...timestamps(),
  },
  (t) => [index("engine_chat_project_idx").on(t.projectId, t.createdAt)],
);

export type SourceRow = typeof engineSources.$inferSelect;
export type RunRow = typeof engineRuns.$inferSelect;
export type StepRow = typeof engineSteps.$inferSelect;
export type ChatMessageRow = typeof engineChatMessages.$inferSelect;
export type RunStatus = (typeof runStatusEnum.enumValues)[number];
export const TERMINAL_RUN_STATUSES: readonly RunStatus[] = ["succeeded", "failed", "cancelled", "stopped_budget"];
