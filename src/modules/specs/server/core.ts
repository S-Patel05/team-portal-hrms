import "server-only";
import { and, desc, eq, exists, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { scopeOf, whereScoped } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, NotFoundError } from "@/platform/errors";
import { employees } from "@/modules/org/schema";
import { projectMembers, projects } from "@/modules/clients/schema";
import {
  specBaselines,
  specChangeRequests,
  specDocumentMembers,
  specDocuments,
  specDrafts,
  specDriftEvents,
  specProjectReqCounters,
  specProjectReqKeys,
  specReqCounters,
  specReqKeys,
  specReviewAssignments,
  specVersions,
} from "../schema";
import { parseBody, type Block, type ReqKind, type SpecBody } from "../model/blocks";
import { applyKeys, formatReqKey, parseReqKey, reconcileKeys, type KeyRegistry } from "../model/keys";
import { evaluateGates, type GateReport } from "../model/gates";
import { diffBlocks } from "../model/diff";
import type { CrStatus, SpecCapabilities } from "../model/dto";
import { contentHash } from "./hash";
import { existingFileIds, specImagesOfProject } from "./images";

export type DocRow = typeof specDocuments.$inferSelect;
export type DraftRow = typeof specDrafts.$inferSelect;
export type VersionRow = typeof specVersions.$inferSelect;
export type CrRow = typeof specChangeRequests.$inferSelect;
export type BaselineRow = typeof specBaselines.$inferSelect;

// ------------------------------------------------------------------ visibility

/**
 * SQL predicate: documents the actor may read under `specs.read`.
 * Org scope → all. Self/team scope → documents created within scope, documents where the
 * actor is a member, specifications (SRS) of a client project the actor is on (owner or
 * member: the people ENGINE lets read and work in the project), or documents with a review
 * assignment for the actor. A proposal's client document is not opened up by project
 * membership: employees see proposals only when asked to review them (PROPOSALS).
 */
export function docVisibleWhere(actor: Actor): SQL {
  const scope = scopeOf(actor, "specs.read");
  if (!scope) return sql`false`;
  if (scope === "org") return sql`true`;
  // same rule as ENGINE's project read access: projects.read plus being on the project
  const onProject = scopeOf(actor, "projects.read")
    ? and(
        // project documents: specifications and the project's Build Blueprint (issued proposals stay with their proposal)
        inArray(specDocuments.kind, ["srs", "blueprint"]),
        or(
          exists(
            db
              .select({ one: sql`1` })
              .from(projectMembers)
              .where(and(eq(projectMembers.projectId, specDocuments.projectId), eq(projectMembers.employeeId, actor.employeeId))),
          ),
          exists(
            db
              .select({ one: sql`1` })
              .from(projects)
              .where(and(eq(projects.id, specDocuments.projectId), eq(projects.ownerId, actor.employeeId))),
          ),
        ),
      )
    : undefined;
  return or(
    whereScoped(actor, "specs.read", specDocuments.createdBy),
    exists(
      db
        .select({ one: sql`1` })
        .from(specDocumentMembers)
        .where(and(eq(specDocumentMembers.documentId, specDocuments.id), eq(specDocumentMembers.employeeId, actor.employeeId))),
    ),
    onProject,
    exists(
      db
        .select({ one: sql`1` })
        .from(specReviewAssignments)
        .where(and(eq(specReviewAssignments.documentId, specDocuments.id), eq(specReviewAssignments.reviewerId, actor.employeeId))),
    ),
  )!;
}

/** Load a document the actor may read, or throw NotFound (no existence oracle). */
export async function readableDoc(actor: Actor, documentId: string, conn: DbOrTx = db): Promise<DocRow> {
  const [doc] = await conn
    .select()
    .from(specDocuments)
    .where(and(eq(specDocuments.id, documentId), docVisibleWhere(actor)))
    .limit(1);
  if (!doc) throw new NotFoundError("Specification not found.");
  return doc;
}

export async function memberRole(documentId: string, employeeId: string, conn: DbOrTx = db): Promise<"editor" | "viewer" | null> {
  const [m] = await conn
    .select({ role: specDocumentMembers.role })
    .from(specDocumentMembers)
    .where(and(eq(specDocumentMembers.documentId, documentId), eq(specDocumentMembers.employeeId, employeeId)))
    .limit(1);
  return m?.role ?? null;
}

/** What the actor may do on this document (UI hints; every mutation re-checks). */
export function capabilitiesFor(actor: Actor, doc: DocRow, member: "editor" | "viewer" | null): SpecCapabilities {
  const editScope = scopeOf(actor, "specs.edit");
  const isOwner = doc.createdBy === actor.employeeId;
  const inTeam = actor.teamScopeEmployeeIds.has(doc.createdBy);
  const canEdit =
    !actor.readOnly &&
    doc.status === "active" &&
    doc.kind !== "blueprint" &&
    (editScope === "org" || (editScope === "team" && (inTeam || member === "editor")) || (editScope === "self" && (isOwner || member === "editor")));
  // Blueprints are versioned and issued by GENERATION only: no spec-editor baselines or change requests.
  const baseline = scopeOf(actor, "specs.baseline") !== null && doc.kind !== "blueprint";
  return {
    canEdit,
    canBaseline: baseline && !actor.readOnly,
    canAssignReview: baseline && !actor.readOnly,
    canRequestChange: scopeOf(actor, "changes.request") !== null && !actor.readOnly && doc.kind !== "blueprint",
    canApproveChange: scopeOf(actor, "changes.approve") !== null && !actor.readOnly && doc.kind !== "blueprint",
    canComment: !actor.readOnly && scopeOf(actor, "specs.read") !== null,
    canViewPricing: actor.permissions.has("pricing.view"),
    canManageMembers: !actor.readOnly && (baseline || isOwner || editScope === "org"),
  };
}

export async function capabilities(actor: Actor, doc: DocRow, conn: DbOrTx = db): Promise<SpecCapabilities> {
  return capabilitiesFor(actor, doc, await memberRole(doc.id, actor.employeeId, conn));
}

// ------------------------------------------------------------------ names

export async function namesOf(ids: (string | null | undefined)[], conn: DbOrTx = db): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (list.length === 0) return new Map();
  const rows = await conn.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

// ------------------------------------------------------------------ drafts and locking

export const EDITABLE_CR_STATUSES: readonly CrStatus[] = ["in_progress", "rejected"];

export async function getDraft(documentId: string, conn: DbOrTx = db): Promise<DraftRow> {
  const [d] = await conn.select().from(specDrafts).where(eq(specDrafts.documentId, documentId)).limit(1);
  if (!d) throw new NotFoundError("This specification has no draft.");
  return d;
}

export async function activeCr(documentId: string, conn: DbOrTx = db): Promise<CrRow | null> {
  const [cr] = await conn
    .select()
    .from(specChangeRequests)
    .where(and(eq(specChangeRequests.documentId, documentId), inArray(specChangeRequests.status, ["in_progress", "submitted", "rejected"])))
    .limit(1);
  return cr ?? null;
}

/** Drift control: once baselined, the draft is editable only under an in-progress change request. */
export function draftLock(doc: DocRow, draft: DraftRow, cr: CrRow | null): { editable: boolean; reason: string | null } {
  if (doc.status !== "active") return { editable: false, reason: "This specification is archived." };
  // The Blueprint body is written only from the Blueprint tab (each save there is a new version here).
  if (doc.kind === "blueprint") return { editable: false, reason: "Edit the Build Blueprint on the project's Blueprint tab; every save there becomes a new version of this document." };
  if (!doc.currentBaselineId) return { editable: true, reason: null };
  if (!draft.changeRequestId || !cr || cr.id !== draft.changeRequestId) {
    return { editable: false, reason: "This specification is baselined. Raise or start a change request to edit it." };
  }
  if (cr.status === "submitted") return { editable: false, reason: `${cr.key} is waiting for approval. Edits are paused until it is decided.` };
  if (!EDITABLE_CR_STATUSES.includes(cr.status)) return { editable: false, reason: "The change request for this draft is closed." };
  return { editable: true, reason: null };
}

// ------------------------------------------------------------------ keys

async function loadRegistry(conn: DbOrTx, documentId: string): Promise<KeyRegistry> {
  const rows = await conn
    .select({ blockId: specReqKeys.blockId, kind: specReqKeys.kind, key: specReqKeys.reqKey })
    .from(specReqKeys)
    .where(eq(specReqKeys.documentId, documentId));
  const map = new Map<string, Partial<Record<ReqKind, string>>>();
  for (const r of rows) map.set(r.blockId, { ...(map.get(r.blockId) ?? {}), [r.kind]: r.key });
  return map;
}

/**
 * First counter value for a project lineage that predates project-scoped counters: one past
 * the highest number any document of the project issued for this code and kind (keys, and
 * the legacy per-document counters).
 */
async function initialProjectCounter(tx: DbOrTx, projectId: string, docCode: string, kind: ReqKind): Promise<number> {
  const docs = await tx
    .select({ id: specDocuments.id })
    .from(specDocuments)
    .where(and(eq(specDocuments.projectId, projectId), eq(specDocuments.docCode, docCode)));
  const ids = docs.map((d) => d.id);
  let max = 0;
  if (ids.length) {
    const keys = await tx.select({ key: specReqKeys.reqKey }).from(specReqKeys).where(and(inArray(specReqKeys.documentId, ids), eq(specReqKeys.kind, kind)));
    for (const k of keys) max = Math.max(max, parseReqKey(k.key)?.n ?? 0);
    const legacy = await tx.select({ n: specReqCounters.nextN }).from(specReqCounters).where(and(inArray(specReqCounters.documentId, ids), eq(specReqCounters.kind, kind)));
    for (const c of legacy) max = Math.max(max, c.n - 1);
  }
  const used = await tx.select({ key: specProjectReqKeys.reqKey }).from(specProjectReqKeys).where(and(eq(specProjectReqKeys.projectId, projectId), eq(specProjectReqKeys.kind, kind)));
  for (const k of used) {
    const p = parseReqKey(k.key);
    if (p && p.code === docCode) max = Math.max(max, p.n);
  }
  return max + 1;
}

/**
 * Server-side key allocation (SPEC-02). Runs inside the caller's transaction. Keys come from a
 * PROJECT-scoped counter per document code and kind (row-locked, monotonic), so a regenerated or
 * duplicated document of the same project can never re-issue a key; every key is recorded
 * forever in the document's registry and in the project-wide registry (unique per project).
 */
export async function allocateKeys(tx: DbOrTx, actor: Actor, doc: DocRow, blocks: readonly Block[]): Promise<Block[]> {
  const registry = await loadRegistry(tx, doc.id);
  const { blocks: reconciled, needs } = reconcileKeys(blocks, registry);
  if (needs.length === 0) return reconciled;
  const kinds = [...new Set(needs.map((n) => n.kind))];
  for (const kind of kinds) {
    await tx
      .insert(specProjectReqCounters)
      .values({ projectId: doc.projectId, docCode: doc.docCode, kind, nextN: await initialProjectCounter(tx, doc.projectId, doc.docCode, kind) })
      .onConflictDoNothing();
  }
  const counters = await tx
    .select()
    .from(specProjectReqCounters)
    .where(and(eq(specProjectReqCounters.projectId, doc.projectId), eq(specProjectReqCounters.docCode, doc.docCode), inArray(specProjectReqCounters.kind, kinds)))
    .for("update");
  // Keys already used anywhere in the project are skipped (defence in depth; the unique index
  // on the project registry rejects a collision outright).
  const taken = new Set(
    (await tx.select({ key: specProjectReqKeys.reqKey }).from(specProjectReqKeys).where(eq(specProjectReqKeys.projectId, doc.projectId))).map((r) => r.key),
  );
  const next = new Map(counters.map((c) => [c.kind, c.nextN]));
  const allocated = new Map<string, string>();
  const rows: (typeof specReqKeys.$inferInsert)[] = [];
  const projectRows: (typeof specProjectReqKeys.$inferInsert)[] = [];
  const allocatedBy = actor.kind === "user" ? actor.employeeId : null;
  for (const need of needs) {
    let n = next.get(need.kind) ?? 1;
    let key = formatReqKey(need.kind, doc.docCode, n);
    while (taken.has(key)) key = formatReqKey(need.kind, doc.docCode, ++n);
    taken.add(key);
    next.set(need.kind, n + 1);
    allocated.set(need.blockId, key);
    rows.push({ documentId: doc.id, reqKey: key, blockId: need.blockId, kind: need.kind, allocatedBy });
    projectRows.push({ projectId: doc.projectId, reqKey: key, blockId: need.blockId, kind: need.kind, documentId: doc.id });
  }
  await tx.insert(specReqKeys).values(rows);
  await tx.insert(specProjectReqKeys).values(projectRows);
  for (const [kind, n] of next) {
    await tx
      .update(specProjectReqCounters)
      .set({ nextN: n })
      .where(and(eq(specProjectReqCounters.projectId, doc.projectId), eq(specProjectReqCounters.docCode, doc.docCode), eq(specProjectReqCounters.kind, kind as ReqKind)));
  }
  return applyKeys(reconciled, allocated);
}

/** Validate + normalize untrusted blocks and allocate keys. */
export async function prepareBody(tx: DbOrTx, actor: Actor, doc: DocRow, input: unknown): Promise<{ body: SpecBody; hash: string }> {
  const parsed = parseBody(input);
  const checked = await checkImageRefs(tx, actor, doc, parsed.blocks);
  const blocks = await allocateKeys(tx, actor, doc, checked);
  const body = { blocks };
  return { body, hash: contentHash(body) };
}

/**
 * Image blocks may reference only this project's spec images (owner kind `spec_image`, owned
 * by a document of the same project the actor can read). A reference to any other stored file
 * (brand-kit seal or signature, payroll assets, HR documents, another project's image) is
 * refused; a reference to an image that no longer exists is cleared.
 */
async function checkImageRefs(tx: DbOrTx, actor: Actor, doc: DocRow, blocks: readonly Block[]): Promise<Block[]> {
  const ids = blocks.flatMap((b) => (b.type === "image" && b.fileId ? [b.fileId] : []));
  if (ids.length === 0) return [...blocks];
  const owned = await specImagesOfProject(tx, doc.projectId, ids);
  const foreignDocs = [...new Set([...owned.values()].map((o) => o.documentId).filter((id) => id !== doc.id))];
  let readable = new Set<string>([doc.id]);
  if (foreignDocs.length && actor.kind === "user") {
    const rows = await tx
      .select({ id: specDocuments.id })
      .from(specDocuments)
      .where(and(inArray(specDocuments.id, foreignDocs), docVisibleWhere(actor)));
    readable = new Set([doc.id, ...rows.map((r) => r.id)]);
  } else {
    readable = new Set([doc.id, ...foreignDocs]);
  }
  const existing = await existingFileIds(tx, ids.filter((id) => !owned.has(id)));
  return blocks.map((b) => {
    if (b.type !== "image" || !b.fileId) return b;
    const o = owned.get(b.fileId);
    if (o && readable.has(o.documentId)) return b;
    if (o || existing.has(b.fileId)) {
      throw new DomainError("An image in this draft is not one of this project’s specification images. Upload the image to this specification instead.", {
        blocks: ["Image not allowed"],
      });
    }
    return { ...b, fileId: null };
  });
}

// ------------------------------------------------------------------ drift log

export async function drift(
  tx: DbOrTx,
  input: Omit<typeof specDriftEvents.$inferInsert, "id" | "createdAt"> & { actor: Actor | null },
): Promise<void> {
  const { actor, ...rest } = input;
  await tx.insert(specDriftEvents).values({ ...rest, actorId: actor && actor.kind === "user" ? actor.employeeId : null });
}

// ------------------------------------------------------------------ versions

export async function latestVersion(documentId: string, conn: DbOrTx = db): Promise<VersionRow | null> {
  const [v] = await conn.select().from(specVersions).where(eq(specVersions.documentId, documentId)).orderBy(desc(specVersions.versionNo)).limit(1);
  return v ?? null;
}

/** Freeze the current draft into a new immutable version. Locks the document row. */
export async function snapshotDraft(
  tx: DbOrTx,
  actor: Actor,
  documentId: string,
  opts: { note?: string; changeRequestId?: string | null; allowUnchanged?: boolean } = {},
): Promise<VersionRow> {
  const [doc] = await tx.select().from(specDocuments).where(eq(specDocuments.id, documentId)).for("update");
  if (!doc) throw new NotFoundError("Specification not found.");
  const draft = await getDraft(documentId, tx);
  const prev = await latestVersion(documentId, tx);
  if (prev && prev.contentHash === draft.contentHash && !opts.allowUnchanged) {
    throw new DomainError(`Nothing has changed since ${prev.label}.`);
  }
  const versionNo = doc.latestVersionNo + 1;
  const [version] = await tx
    .insert(specVersions)
    .values({
      documentId,
      versionNo,
      label: `v${versionNo}`,
      note: opts.note?.trim() ?? "",
      state: "saved",
      body: draft.body,
      contentHash: draft.contentHash,
      parentVersionId: prev?.id ?? null,
      changeRequestId: opts.changeRequestId ?? draft.changeRequestId ?? null,
      createdBy: actor.employeeId,
    })
    .returning();
  await tx.update(specDocuments).set({ latestVersionNo: versionNo }).where(eq(specDocuments.id, documentId));
  const stats = prev ? diffBlocks(prev.body.blocks, version.body.blocks) : null;
  await drift(tx, {
    actor,
    documentId,
    kind: "version_saved",
    versionId: version.id,
    changeRequestId: version.changeRequestId,
    summary: `Saved ${version.label}${version.note ? ` — ${version.note}` : ""}`,
    stats: stats ? { ...stats.stats, requirementChanges: stats.requirementChanges.length } : { added: version.body.blocks.length },
  });
  return version;
}

export class GateFailure extends DomainError {
  constructor(public readonly report: GateReport) {
    super(
      `Completeness gates failed: ${report.gates
        .filter((g) => !g.passed)
        .map((g) => g.title)
        .join("; ")}.`,
    );
  }
}

/**
 * Baseline a saved version (SPEC-08): re-evaluates the gates in code, verifies the stored
 * content hash, supersedes the previous baseline, records the baseline (append-only) and
 * the drift event. Caller authorizes.
 */
export async function baselineVersionTx(
  tx: DbOrTx,
  actor: Actor,
  versionId: string,
  opts: { changeRequestId?: string | null; approverId?: string } = {},
): Promise<BaselineRow> {
  const [version] = await tx.select().from(specVersions).where(eq(specVersions.id, versionId)).for("update");
  if (!version) throw new NotFoundError("Version not found.");
  if (version.state !== "saved") throw new DomainError(`${version.label} is already ${version.state}.`);
  const [doc] = await tx.select().from(specDocuments).where(eq(specDocuments.id, version.documentId)).for("update");
  if (!doc) throw new NotFoundError("Specification not found.");
  if (contentHash(version.body) !== version.contentHash) throw new DomainError(`${version.label} failed its integrity check (content hash mismatch).`);
  const report = evaluateGates(version.body.blocks);
  if (!report.passed) throw new GateFailure(report);

  const now = new Date();
  let number = 1;
  if (doc.currentBaselineId) {
    const [current] = await tx.select().from(specBaselines).where(eq(specBaselines.id, doc.currentBaselineId));
    if (current) {
      number = current.number + 1;
      await tx.update(specVersions).set({ state: "superseded", supersededAt: now }).where(eq(specVersions.id, current.versionId));
    }
  }
  const approver = opts.approverId ?? actor.employeeId;
  await tx
    .update(specVersions)
    .set({ state: "baselined", baselineNo: number, baselinedAt: now, baselinedBy: approver })
    .where(eq(specVersions.id, version.id));
  const [baseline] = await tx
    .insert(specBaselines)
    .values({
      documentId: doc.id,
      versionId: version.id,
      number,
      label: `Baseline ${number}`,
      contentHash: version.contentHash,
      changeRequestId: opts.changeRequestId ?? null,
      approvedBy: approver,
      approvedAt: now,
      gateReport: report,
    })
    .returning();
  await tx.update(specDocuments).set({ currentBaselineId: baseline.id }).where(eq(specDocuments.id, doc.id));
  await drift(tx, {
    actor,
    documentId: doc.id,
    kind: "baseline_created",
    versionId: version.id,
    baselineId: baseline.id,
    changeRequestId: opts.changeRequestId ?? null,
    summary: `${baseline.label} created from ${version.label} (sha256 ${version.contentHash.slice(0, 12)})`,
  });
  return baseline;
}

/**
 * Reset the draft to a version's content. If the draft has changes not captured in any
 * saved version, they are first saved as a version so nothing is ever lost.
 */
export async function resetDraftTo(
  tx: DbOrTx,
  actor: Actor,
  documentId: string,
  version: VersionRow,
  opts: { changeRequestId?: string | null; autoSaveNote?: string } = {},
): Promise<void> {
  const draft = await getDraft(documentId, tx);
  const latest = await latestVersion(documentId, tx);
  if (draft.contentHash !== version.contentHash && (!latest || latest.contentHash !== draft.contentHash)) {
    await snapshotDraft(tx, actor, documentId, { note: opts.autoSaveNote ?? "Auto-saved draft before it was replaced" });
  }
  await tx
    .update(specDrafts)
    .set({
      body: version.body,
      contentHash: version.contentHash,
      rev: draft.rev + 1,
      baseVersionId: version.id,
      changeRequestId: opts.changeRequestId === undefined ? draft.changeRequestId : opts.changeRequestId,
      updatedBy: actor.employeeId,
    })
    .where(eq(specDrafts.documentId, documentId));
}

export async function currentBaseline(doc: DocRow, conn: DbOrTx = db): Promise<(BaselineRow & { version: VersionRow }) | null> {
  if (!doc.currentBaselineId) return null;
  const [row] = await conn
    .select({ b: specBaselines, v: specVersions })
    .from(specBaselines)
    .innerJoin(specVersions, eq(specVersions.id, specBaselines.versionId))
    .where(eq(specBaselines.id, doc.currentBaselineId));
  return row ? { ...row.b, version: row.v } : null;
}
