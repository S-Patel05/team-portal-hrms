import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit, auditRead } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { DOCUMENT_TYPES, deleteFile, storeFile } from "@/platform/storage";
import { publish } from "@/platform/realtime/publish";
import { employees } from "@/modules/org/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import { engineRuns, engineSources, type SourceDigest, type ExtractionMeta } from "./schema";
import { createRun, projectChannel } from "./runs";

/**
 * Project sources (ENG-02): files (PDF, DOCX, XLSX, images, transcripts, text) stored
 * privately, plus pasted notes and connected-system findings. Each source is extracted and
 * read by the quarantined reader in a durable `source_digest` run.
 */

export const SOURCE_OWNER_KIND = "engine.source";
export const SOURCE_ALLOWED_TYPES = [...DOCUMENT_TYPES, "text/vtt"];
export const SOURCE_MAX_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_SOURCE = 300_000;

export interface SourceListItem {
  id: string;
  kind: "file" | "text" | "connector";
  title: string;
  contentType: string;
  sizeBytes: number;
  status: "pending" | "processing" | "ready" | "failed";
  statusMessage: string | null;
  addedByName: string | null;
  addedById: string | null;
  createdAt: Date;
  hasFile: boolean;
  factCount: number;
  questionCount: number;
  flagCount: number;
  digestSummary: string | null;
}

function toListItem(r: {
  id: string;
  kind: "file" | "text" | "connector";
  title: string;
  contentType: string;
  sizeBytes: number;
  status: "pending" | "processing" | "ready" | "failed";
  statusMessage: string | null;
  addedByName: string | null;
  addedById: string | null;
  createdAt: Date;
  fileId: string | null;
  digest: SourceDigest | null;
  extraction: ExtractionMeta | null;
}): SourceListItem {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    contentType: r.contentType,
    sizeBytes: r.sizeBytes,
    status: r.status,
    statusMessage: r.statusMessage,
    addedByName: r.addedByName,
    addedById: r.addedById,
    createdAt: r.createdAt,
    hasFile: Boolean(r.fileId),
    factCount: r.digest?.facts.length ?? 0,
    questionCount: r.digest?.openQuestions.length ?? 0,
    flagCount: (r.extraction?.flags?.length ?? 0) + (r.digest?.suspiciousInstructions.length ?? 0),
    digestSummary: r.digest?.summary ?? null,
  };
}

export async function listSources(actor: Actor, projectId: string): Promise<SourceListItem[]> {
  await assertProjectAccess(actor, projectId, "read");
  const rows = await db
    .select({
      id: engineSources.id,
      kind: engineSources.kind,
      title: engineSources.title,
      contentType: engineSources.contentType,
      sizeBytes: engineSources.sizeBytes,
      status: engineSources.status,
      statusMessage: engineSources.statusMessage,
      addedByName: employees.displayName,
      addedById: engineSources.addedBy,
      createdAt: engineSources.createdAt,
      fileId: engineSources.fileId,
      digest: engineSources.digest,
      extraction: engineSources.extraction,
    })
    .from(engineSources)
    .leftJoin(employees, eq(employees.id, engineSources.addedBy))
    .where(and(eq(engineSources.projectId, projectId), isNull(engineSources.deletedAt)))
    .orderBy(desc(engineSources.createdAt));
  return rows.map(toListItem);
}

export async function getSource(actor: Actor, sourceId: string) {
  const [row] = await db.select().from(engineSources).where(eq(engineSources.id, sourceId)).limit(1);
  if (!row || row.deletedAt) throw new NotFoundError("Source not found.");
  const { project, access } = await assertProjectAccess(actor, row.projectId, "read");
  const [adder] = row.addedBy ? await db.select({ name: employees.displayName }).from(employees).where(eq(employees.id, row.addedBy)) : [];
  const runs = await db
    .select({ id: engineRuns.id, status: engineRuns.status, createdAt: engineRuns.createdAt, error: engineRuns.error })
    .from(engineRuns)
    .where(and(eq(engineRuns.projectId, row.projectId), eq(engineRuns.kind, "source_digest"), sql`${engineRuns.input}->>'sourceId' = ${sourceId}`))
    .orderBy(desc(engineRuns.createdAt))
    .limit(5);
  await auditRead(actor, "engine.source.view", { type: "engine_source", id: sourceId }, { projectId: row.projectId });
  return { source: row, project, access, addedByName: adder?.name ?? null, runs };
}

function digestSteps() {
  return [
    { key: "extract", label: "Extract text and check for hidden content" },
    { key: "read", label: "Read with the quarantined reader", parents: ["extract"] },
  ];
}

export async function uploadSource(actor: Actor, projectId: string, input: { filename: string; body: Buffer; note?: string | null }) {
  const { project } = await assertProjectAccess(actor, projectId, "contribute");
  return db.transaction(async (tx) => {
    const file = await storeFile(actor, {
      ownerKind: SOURCE_OWNER_KIND,
      ownerId: projectId,
      filename: input.filename,
      body: input.body,
      allowedTypes: SOURCE_ALLOWED_TYPES,
      maxBytes: SOURCE_MAX_BYTES,
      tx,
    });
    const [source] = await tx
      .insert(engineSources)
      .values({
        projectId,
        kind: "file",
        title: file.filename,
        fileId: file.id,
        contentType: file.contentType,
        sizeBytes: file.sizeBytes,
        sha256: createHash("sha256").update(input.body).digest("hex"),
        note: input.note?.trim().slice(0, 1000) || null,
        addedBy: actor.employeeId,
      })
      .returning();
    await createRun(tx, {
      projectId,
      kind: "source_digest",
      title: `Read “${source.title}”`,
      requestedBy: actor.employeeId,
      input: { sourceId: source.id },
      steps: digestSteps(),
    });
    await audit(actor, "engine.source.add", { type: "engine_source", id: source.id }, { projectId, kind: "file", contentType: file.contentType }, { tx });
    await publish(tx, projectChannel(project.id), { type: "sources.changed" });
    return source;
  });
}

export async function addTextSource(actor: Actor, projectId: string, input: { title: string; text: string; note?: string | null }) {
  const { project } = await assertProjectAccess(actor, projectId, "contribute");
  const title = input.title.trim().slice(0, 200);
  const text = input.text.replace(/\r\n?/g, "\n").trim();
  if (!title) throw new DomainError("Give the source a title.", { title: ["Required"] });
  if (text.length < 20) throw new DomainError("Paste at least a few sentences.", { text: ["Too short"] });
  if (text.length > MAX_TEXT_SOURCE) throw new DomainError("That text is too long to paste; upload it as a file instead.", { text: ["Too long"] });
  return db.transaction(async (tx) => {
    const [source] = await tx
      .insert(engineSources)
      .values({
        projectId,
        kind: "text",
        title,
        contentType: "text/plain",
        sizeBytes: Buffer.byteLength(text, "utf8"),
        sha256: createHash("sha256").update(text).digest("hex"),
        extractedText: text,
        note: input.note?.trim().slice(0, 1000) || null,
        addedBy: actor.employeeId,
      })
      .returning();
    await createRun(tx, {
      projectId,
      kind: "source_digest",
      title: `Read “${title}”`,
      requestedBy: actor.employeeId,
      input: { sourceId: source.id },
      steps: digestSteps(),
    });
    await audit(actor, "engine.source.add", { type: "engine_source", id: source.id }, { projectId, kind: "text" }, { tx });
    await publish(tx, projectChannel(project.id), { type: "sources.changed" });
    return source;
  });
}

/** Re-run the quarantined reader on a source (e.g. after connecting a provider key). */
export async function redigestSource(actor: Actor, sourceId: string) {
  const [row] = await db.select().from(engineSources).where(eq(engineSources.id, sourceId)).limit(1);
  if (!row || row.deletedAt) throw new NotFoundError("Source not found.");
  await assertProjectAccess(actor, row.projectId, "contribute");
  const [active] = await db
    .select({ id: engineRuns.id })
    .from(engineRuns)
    .where(
      and(
        eq(engineRuns.kind, "source_digest"),
        sql`${engineRuns.input}->>'sourceId' = ${sourceId}`,
        inArray(engineRuns.status, ["queued", "running"]),
      ),
    )
    .limit(1);
  if (active) throw new DomainError("This source is already being read.");
  return db.transaction(async (tx) => {
    await tx.update(engineSources).set({ status: "pending", statusMessage: null }).where(eq(engineSources.id, sourceId));
    const run = await createRun(tx, {
      projectId: row.projectId,
      kind: "source_digest",
      title: `Read “${row.title}” again`,
      requestedBy: actor.employeeId,
      input: { sourceId },
      steps: digestSteps(),
    });
    await audit(actor, "engine.source.redigest", { type: "engine_source", id: sourceId }, { runId: run.id }, { tx });
    await publish(tx, projectChannel(row.projectId), { type: "sources.changed" });
    return run;
  });
}

export async function deleteSource(actor: Actor, sourceId: string) {
  const [row] = await db.select().from(engineSources).where(eq(engineSources.id, sourceId)).limit(1);
  if (!row || row.deletedAt) throw new NotFoundError("Source not found.");
  const { access } = await assertProjectAccess(actor, row.projectId, "contribute");
  if (!access.manage && row.addedBy !== actor.employeeId) throw new ForbiddenError("Only the person who added this source or a manager can remove it.");
  await db.transaction(async (tx) => {
    await tx.update(engineSources).set({ deletedAt: new Date(), deletedBy: actor.employeeId }).where(eq(engineSources.id, sourceId));
    if (row.fileId) await deleteFile(actor, row.fileId, tx);
    await audit(actor, "engine.source.remove", { type: "engine_source", id: sourceId }, { projectId: row.projectId }, { tx });
    await publish(tx, projectChannel(row.projectId), { type: "sources.changed" });
  });
}

// ------------------------------------------------------------------ intake brief (multi-step run)

export interface IntakeBrief {
  overview: string;
  goals: string[];
  stakeholders: string[];
  currentSystems: string[];
  constraints: string[];
  openQuestions: string[];
  suggestedNextStep: string;
}

/**
 * Start an "intake brief" run: read every source that has no digest yet (one step each,
 * in parallel), then synthesise a brief from the digests. Demonstrates the durable,
 * resumable multi-step ledger; later phases add analysis/generation kinds the same way.
 */
export async function startIntakeBrief(actor: Actor, projectId: string) {
  const { project } = await assertProjectAccess(actor, projectId, "contribute");
  const sources = await db
    .select({ id: engineSources.id, title: engineSources.title, status: engineSources.status, hasDigest: sql<boolean>`${engineSources.digest} is not null` })
    .from(engineSources)
    .where(and(eq(engineSources.projectId, projectId), isNull(engineSources.deletedAt)));
  const usable = sources.filter((s) => s.status === "ready" || s.hasDigest);
  if (usable.length === 0) throw new DomainError("Add at least one source and wait for it to be read before building a brief.");
  const [active] = await db
    .select({ id: engineRuns.id })
    .from(engineRuns)
    .where(and(eq(engineRuns.projectId, projectId), eq(engineRuns.kind, "intake_brief"), inArray(engineRuns.status, ["queued", "running"])))
    .limit(1);
  if (active) throw new DomainError("An intake brief is already being written for this project.");
  const readSteps = usable
    .filter((s) => !s.hasDigest)
    .map((s) => ({ key: `read:${s.id}`, label: `Read “${s.title.slice(0, 60)}”`, input: { sourceId: s.id } }));
  return db.transaction(async (tx) => {
    const run = await createRun(tx, {
      projectId,
      kind: "intake_brief",
      title: `Intake brief for ${project.name}`,
      requestedBy: actor.employeeId,
      input: { sourceIds: usable.map((s) => s.id) },
      steps: [...readSteps, { key: "brief", label: "Write the intake brief", parents: readSteps.map((s) => s.key) }],
    });
    await audit(actor, "engine.run.start", { type: "engine_run", id: run.id }, { kind: "intake_brief", projectId }, { tx });
    return run;
  });
}

export async function latestIntakeBrief(actor: Actor, projectId: string): Promise<{ runId: string; brief: IntakeBrief; finishedAt: Date | null } | null> {
  await assertProjectAccess(actor, projectId, "read");
  const [row] = await db
    .select({ id: engineRuns.id, result: engineRuns.result, finishedAt: engineRuns.finishedAt })
    .from(engineRuns)
    .where(and(eq(engineRuns.projectId, projectId), eq(engineRuns.kind, "intake_brief"), eq(engineRuns.status, "succeeded")))
    .orderBy(desc(engineRuns.finishedAt))
    .limit(1);
  const brief = row?.result?.brief as IntakeBrief | undefined;
  return row && brief ? { runId: row.id, brief, finishedAt: row.finishedAt } : null;
}
