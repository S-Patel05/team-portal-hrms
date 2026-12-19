import "server-only";

/**
 * Module "specs" service (Actor-first DAL). Every exported function takes `actor: Actor`
 * first, authorizes with `authorize()/can()` + document visibility (`whereScoped` based),
 * and returns explicit client-safe DTOs. Owner: SPECS.
 *
 * Documents, drafts, versions, baselines, comments, open questions and images live here;
 * review assignments and change requests are in `./server/workflow.ts` (re-exported).
 */
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, scopeOf } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { notify } from "@/platform/notifications";
import { IMAGE_TYPES, storeFile } from "@/platform/storage";
import { clients, projects } from "@/modules/clients/schema";
import { employees } from "@/modules/org/schema";
import {
  specBaselines,
  specChangeRequests,
  specComments,
  specDocumentMembers,
  specDocuments,
  specDrafts,
  specDriftEvents,
  specReqCounters,
  specReqKeys,
  specReviewAssignments,
  specVersions,
} from "./schema";
import {
  normalizeParents,
  outlineOf,
  parseBody,
  type Block,
  type BlockOf,
  type SpecBody,
} from "./model/blocks";
import { deriveDocCode } from "./model/keys";
import { evaluateGates, type GateReport } from "./model/gates";
import { diffBlocks, type DocDiff } from "./model/diff";
import { renderAudienceView, scanForPrices, stripPricingRefs, type SpecDoc } from "./model/export";
import { blockText, textFingerprint } from "./model/text";
import { templateBlocks, type TemplateId } from "./model/templates";
import { versionWithBaseline } from "./model/labels";
import { engineReadinessProblem } from "./server/readiness";
import type {
  BaselineRef,
  DraftState,
  DriftEventDTO,
  LoadedSpec,
  MemberDTO,
  PersonOption,
  SpecDocKind,
  SpecDocumentSummary,
  ThreadDTO,
  VersionSummary,
} from "./model/dto";
import {
  activeCr,
  baselineVersionTx,
  capabilities,
  docVisibleWhere,
  draftLock,
  drift,
  getDraft,
  latestVersion,
  namesOf,
  prepareBody,
  readableDoc,
  resetDraftTo,
  snapshotDraft,
  type DocRow,
  type VersionRow,
} from "./server/core";
import { contentHash } from "./server/hash";

export * from "./server/workflow";
export { GateFailure } from "./server/core";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

// ================================================================== documents

async function summarize(actor: Actor, docs: DocRow[]): Promise<SpecDocumentSummary[]> {
  if (docs.length === 0) return [];
  const ids = docs.map((d) => d.id);
  const [baselines, crs, drafts, reviews] = await Promise.all([
    db
      .select({ b: specBaselines, versionNo: specVersions.versionNo })
      .from(specBaselines)
      .innerJoin(specVersions, eq(specVersions.id, specBaselines.versionId))
      .where(inArray(specBaselines.documentId, ids)),
    db
      .select()
      .from(specChangeRequests)
      .where(and(inArray(specChangeRequests.documentId, ids), inArray(specChangeRequests.status, ["in_progress", "submitted", "rejected"]))),
    db.select({ documentId: specDrafts.documentId, updatedAt: specDrafts.updatedAt }).from(specDrafts).where(inArray(specDrafts.documentId, ids)),
    db
      .select({ documentId: specReviewAssignments.documentId, n: sql<number>`count(*)::int` })
      .from(specReviewAssignments)
      .where(and(inArray(specReviewAssignments.documentId, ids), inArray(specReviewAssignments.status, ["assigned", "in_progress"])))
      .groupBy(specReviewAssignments.documentId),
  ]);
  const names = await namesOf([...docs.map((d) => d.createdBy), ...baselines.map((b) => b.b.approvedBy)]);
  const baselineById = new Map(baselines.map((b) => [b.b.id, b]));
  const crByDoc = new Map(crs.map((c) => [c.documentId, c]));
  const draftByDoc = new Map(drafts.map((d) => [d.documentId, d.updatedAt]));
  const reviewsByDoc = new Map(reviews.map((r) => [r.documentId, r.n]));
  return docs.map((d) => {
    const b = d.currentBaselineId ? baselineById.get(d.currentBaselineId) : undefined;
    const cr = crByDoc.get(d.id);
    return {
      id: d.id,
      projectId: d.projectId,
      projectName: d.projectName,
      clientName: d.clientName,
      docCode: d.docCode,
      kind: d.kind,
      title: d.title,
      summary: d.summary,
      status: d.status,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
      ownerId: d.createdBy,
      createdByName: names.get(d.createdBy) ?? "Unknown",
      latestVersionNo: d.latestVersionNo,
      currentBaseline: b ? baselineRef(b.b, b.versionNo, names) : null,
      activeCr: cr ? { id: cr.id, key: cr.key, title: cr.title, status: cr.status } : null,
      draftUpdatedAt: iso(draftByDoc.get(d.id)),
      openReviews: reviewsByDoc.get(d.id) ?? 0,
    };
  });
}

function baselineRef(b: typeof specBaselines.$inferSelect, versionNo: number, names: Map<string, string>): BaselineRef {
  return {
    id: b.id,
    number: b.number,
    label: b.label,
    versionId: b.versionId,
    versionNo,
    approvedAt: b.approvedAt.toISOString(),
    approvedByName: names.get(b.approvedBy) ?? "Unknown",
    contentHash: b.contentHash,
  };
}

/**
 * Document kinds the Specifications lists show: requirements specifications only. Issued proposal
 * documents live under the proposal (Proposals tab) and Build Blueprints under Blueprint; both
 * remain spec documents so exports, share links and audit work unchanged.
 */
export const SPEC_LIST_KINDS: readonly SpecDocKind[] = ["srs"];

/** SPEC-10: every spec for every project the actor may read (archived on request). `kinds` limits the document types. */
export async function listDocuments(
  actor: Actor,
  opts: { projectId?: string; q?: string; includeArchived?: boolean; limit?: number; kinds?: readonly SpecDocKind[] } = {},
): Promise<SpecDocumentSummary[]> {
  authorize(actor, "specs.read");
  const q = opts.q?.trim();
  const rows = await db
    .select()
    .from(specDocuments)
    .where(
      and(
        docVisibleWhere(actor),
        opts.projectId ? eq(specDocuments.projectId, opts.projectId) : undefined,
        opts.kinds ? inArray(specDocuments.kind, [...opts.kinds]) : undefined,
        opts.includeArchived ? undefined : eq(specDocuments.status, "active"),
        q ? or(ilike(specDocuments.title, `%${q}%`), ilike(specDocuments.projectName, `%${q}%`), ilike(specDocuments.clientName, `%${q}%`)) : undefined,
      ),
    )
    .orderBy(desc(specDocuments.updatedAt))
    .limit(opts.limit ?? 500);
  return summarize(actor, rows);
}

/**
 * Project header for spec pages. The projects table belongs to the ENGINE module; until
 * it is wired in at integration, the project's display name comes from its spec documents.
 */
export async function getProjectInfo(actor: Actor, projectId: string): Promise<{ id: string; name: string; clientName: string | null } | null> {
  authorize(actor, "specs.read");
  const [project] = await db
    .select({ name: projects.name, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, projectId))
    .limit(1);
  if (project) return { id: projectId, name: project.name, clientName: project.clientName };
  const [row] = await db
    .select({ name: specDocuments.projectName, clientName: specDocuments.clientName })
    .from(specDocuments)
    .where(eq(specDocuments.projectId, projectId))
    .orderBy(asc(specDocuments.createdAt))
    .limit(1);
  return row ? { id: projectId, name: row.name, clientName: row.clientName } : null;
}

export async function getDocumentSummary(actor: Actor, documentId: string): Promise<SpecDocumentSummary> {
  const doc = await readableDoc(actor, documentId);
  const [s] = await summarize(actor, [doc]);
  return s;
}

export interface CreateDocumentInput {
  projectId: string;
  projectName: string;
  clientName?: string | null;
  title: string;
  summary?: string;
  kind: "srs" | "proposal";
  docCode?: string;
  template: TemplateId;
}

export async function createDocument(actor: Actor, input: CreateDocumentInput): Promise<{ id: string }> {
  assertWritable(actor);
  authorize(actor, "specs.edit");
  const docCode = (input.docCode?.trim().toUpperCase() || deriveDocCode(input.projectName || input.title)).slice(0, 10);
  if (!/^[A-Z0-9]{2,10}$/.test(docCode)) throw new DomainError("Use 2–10 letters or digits for the document code.", { docCode: ["2–10 letters or digits"] });
  const body: SpecBody = { blocks: templateBlocks(input.template, input.title) };
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .insert(specDocuments)
      .values({
        projectId: input.projectId,
        projectName: input.projectName.trim(),
        clientName: input.clientName?.trim() || null,
        docCode,
        kind: input.kind,
        title: input.title.trim(),
        summary: input.summary?.trim() ?? "",
        createdBy: actor.employeeId,
      })
      .returning();
    await tx.insert(specDocumentMembers).values({ documentId: doc.id, employeeId: actor.employeeId, role: "editor", addedBy: actor.employeeId });
    await tx.insert(specDrafts).values({ documentId: doc.id, body, contentHash: contentHash(body), updatedBy: actor.employeeId });
    await drift(tx, { actor, documentId: doc.id, kind: "document_created", summary: `Created “${doc.title}”` });
    await audit(actor, "specs.document.create", { type: "spec_document", id: doc.id }, { projectId: input.projectId, kind: input.kind }, { tx });
    return { id: doc.id };
  });
}

export async function updateDocumentMeta(
  actor: Actor,
  documentId: string,
  input: { title?: string; summary?: string; status?: "active" | "archived" },
): Promise<void> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  const reactivating = input.status === "active" && doc.status === "archived";
  if (!caps.canEdit && !(reactivating && caps.canManageMembers)) throw new ForbiddenError("You cannot edit this specification.");
  if (input.status && !caps.canManageMembers) throw new ForbiddenError("Only a manager or the document owner can archive a specification.");
  await db
    .update(specDocuments)
    .set({
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.summary !== undefined ? { summary: input.summary.trim() } : {}),
      ...(input.status ? { status: input.status } : {}),
    })
    .where(eq(specDocuments.id, documentId));
  await audit(actor, "specs.document.update", { type: "spec_document", id: documentId }, { fields: Object.keys(input) });
}

/**
 * SPEC-10: use any past version as the starting point of a NEW document (new lineage).
 * Block ids and the requirement-key registry are carried over so keys stay stable.
 */
export async function duplicateDocument(actor: Actor, documentId: string, input: { versionId: string; title: string }): Promise<{ id: string }> {
  assertWritable(actor);
  authorize(actor, "specs.edit");
  const src = await readableDoc(actor, documentId);
  const [version] = await db
    .select()
    .from(specVersions)
    .where(and(eq(specVersions.id, input.versionId), eq(specVersions.documentId, documentId)));
  if (!version) throw new NotFoundError("Version not found.");
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .insert(specDocuments)
      .values({
        projectId: src.projectId,
        projectName: src.projectName,
        clientName: src.clientName,
        docCode: src.docCode,
        kind: src.kind,
        title: input.title.trim(),
        summary: src.summary,
        sourceVersionId: version.id,
        createdBy: actor.employeeId,
      })
      .returning();
    await tx.insert(specDocumentMembers).values({ documentId: doc.id, employeeId: actor.employeeId, role: "editor", addedBy: actor.employeeId });
    const keys = await tx.select().from(specReqKeys).where(eq(specReqKeys.documentId, documentId));
    if (keys.length) {
      await tx.insert(specReqKeys).values(keys.map((k) => ({ documentId: doc.id, reqKey: k.reqKey, blockId: k.blockId, kind: k.kind, allocatedBy: k.allocatedBy })));
    }
    const counters = await tx.select().from(specReqCounters).where(eq(specReqCounters.documentId, documentId));
    if (counters.length) await tx.insert(specReqCounters).values(counters.map((c) => ({ documentId: doc.id, kind: c.kind, nextN: c.nextN })));
    await tx.insert(specDrafts).values({ documentId: doc.id, body: version.body, contentHash: version.contentHash, updatedBy: actor.employeeId });
    await drift(tx, {
      actor,
      documentId: doc.id,
      kind: "document_created",
      summary: `Started from ${src.title} ${version.label}`,
    });
    await audit(actor, "specs.document.duplicate", { type: "spec_document", id: doc.id }, { sourceDocumentId: documentId, sourceVersionId: version.id }, { tx });
    return { id: doc.id };
  });
}

// ---------------------------------------------------------------- members

export async function listMembers(actor: Actor, documentId: string): Promise<MemberDTO[]> {
  await readableDoc(actor, documentId);
  const rows = await db
    .select({ employeeId: specDocumentMembers.employeeId, role: specDocumentMembers.role, name: employees.displayName, designation: employees.designation })
    .from(specDocumentMembers)
    .innerJoin(employees, eq(employees.id, specDocumentMembers.employeeId))
    .where(eq(specDocumentMembers.documentId, documentId))
    .orderBy(asc(employees.displayName));
  return rows;
}

export async function setMember(actor: Actor, documentId: string, input: { employeeId: string; role: "editor" | "viewer" | null }): Promise<void> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  if (!caps.canManageMembers) throw new ForbiddenError("You cannot change who works on this specification.");
  if (input.role === null) {
    if (input.employeeId === doc.createdBy) throw new DomainError("The document owner cannot be removed.");
    await db.delete(specDocumentMembers).where(and(eq(specDocumentMembers.documentId, documentId), eq(specDocumentMembers.employeeId, input.employeeId)));
  } else {
    const [emp] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, input.employeeId), eq(employees.status, "active")));
    if (!emp) throw new NotFoundError("Employee not found.");
    await db
      .insert(specDocumentMembers)
      .values({ documentId, employeeId: input.employeeId, role: input.role, addedBy: actor.employeeId })
      .onConflictDoUpdate({ target: [specDocumentMembers.documentId, specDocumentMembers.employeeId], set: { role: input.role } });
  }
  await audit(actor, "specs.member.set", { type: "spec_document", id: documentId }, { employeeId: input.employeeId, role: input.role });
}

/** Active colleagues (for reviewer / member pickers). */
export async function listPeople(actor: Actor): Promise<PersonOption[]> {
  authorize(actor, "specs.read");
  return db
    .select({ id: employees.id, name: employees.displayName, designation: employees.designation })
    .from(employees)
    .where(eq(employees.status, "active"))
    .orderBy(asc(employees.displayName));
}

// ================================================================== loading

function toVersionSummary(v: VersionRow, names: Map<string, string>, extra: { crKeys: Map<string, string>; labels: Map<string, string> }): VersionSummary {
  return {
    id: v.id,
    versionNo: v.versionNo,
    label: v.label,
    note: v.note,
    state: v.state,
    contentHash: v.contentHash,
    createdAt: v.createdAt.toISOString(),
    createdByName: names.get(v.createdBy) ?? "Unknown",
    baselineNo: v.baselineNo,
    baselinedAt: iso(v.baselinedAt),
    baselinedByName: v.baselinedBy ? (names.get(v.baselinedBy) ?? null) : null,
    changeRequestKey: v.changeRequestId ? (extra.crKeys.get(v.changeRequestId) ?? null) : null,
    parentVersionLabel: v.parentVersionId ? (extra.labels.get(v.parentVersionId) ?? null) : null,
    blockCount: v.body.blocks.length,
  };
}

export async function listVersions(actor: Actor, documentId: string): Promise<VersionSummary[]> {
  await readableDoc(actor, documentId);
  const rows = await db.select().from(specVersions).where(eq(specVersions.documentId, documentId)).orderBy(desc(specVersions.versionNo));
  const crs = await db.select({ id: specChangeRequests.id, key: specChangeRequests.key }).from(specChangeRequests).where(eq(specChangeRequests.documentId, documentId));
  const names = await namesOf(rows.flatMap((r) => [r.createdBy, r.baselinedBy]));
  const extra = { crKeys: new Map(crs.map((c) => [c.id, c.key])), labels: new Map(rows.map((r) => [r.id, r.label])) };
  return rows.map((r) => toVersionSummary(r, names, extra));
}

async function draftState(actor: Actor, doc: DocRow): Promise<DraftState> {
  const draft = await getDraft(doc.id);
  const cr = await activeCr(doc.id);
  const lock = draftLock(doc, draft, cr);
  const latest = await latestVersion(doc.id);
  const [base] = draft.baseVersionId ? await db.select({ label: specVersions.label }).from(specVersions).where(eq(specVersions.id, draft.baseVersionId)) : [];
  const names = await namesOf([draft.updatedBy]);
  return {
    rev: draft.rev,
    contentHash: draft.contentHash,
    updatedAt: draft.updatedAt.toISOString(),
    updatedByName: draft.updatedBy ? (names.get(draft.updatedBy) ?? null) : null,
    baseVersionId: draft.baseVersionId,
    baseVersionLabel: base?.label ?? null,
    editable: lock.editable,
    lockReason: lock.reason,
    changeRequest: cr ? { id: cr.id, key: cr.key, title: cr.title, status: cr.status } : null,
    hasUnsavedChanges: !latest || latest.contentHash !== draft.contentHash,
  };
}

function specDocOf(doc: DocRow, label: string, state: string, hash: string | null, blocks: Block[]): SpecDoc {
  return { documentId: doc.id, title: doc.title, projectName: doc.projectName, versionLabel: label, state, contentHash: hash, blocks };
}

/**
 * Load a spec for reading: the draft (default) or a specific saved version. Blocks pass
 * through `renderAudienceView`, so `pricing_ref` placeholders are gone for actors without
 * `pricing.view` before anything is serialized to the client.
 */
export async function loadSpec(actor: Actor, documentId: string, opts: { versionId?: string | null } = {}): Promise<LoadedSpec> {
  const doc = await readableDoc(actor, documentId);
  const [summary] = await summarize(actor, [doc]);
  const caps = await capabilities(actor, doc);
  const draft = await draftState(actor, doc);
  let blocks: Block[];
  let viewing: LoadedSpec["viewing"];
  let hash: string | null;
  if (opts.versionId) {
    const [v] = await db.select().from(specVersions).where(and(eq(specVersions.id, opts.versionId), eq(specVersions.documentId, documentId)));
    if (!v) throw new NotFoundError("Version not found.");
    const names = await namesOf([v.createdBy, v.baselinedBy]);
    const crs = v.changeRequestId ? await db.select({ id: specChangeRequests.id, key: specChangeRequests.key }).from(specChangeRequests).where(eq(specChangeRequests.id, v.changeRequestId)) : [];
    const summaryV = toVersionSummary(v, names, { crKeys: new Map(crs.map((c) => [c.id, c.key])), labels: new Map() });
    viewing = { kind: "version", version: summaryV, label: v.label };
    blocks = v.body.blocks;
    hash = v.contentHash;
  } else {
    const d = await getDraft(documentId);
    viewing = { kind: "draft", label: "Working draft" };
    blocks = d.body.blocks;
    hash = d.contentHash;
  }
  const view = renderAudienceView(specDocOf(doc, viewing.label, viewing.kind, hash, blocks), actor);
  return { document: summary, capabilities: caps, viewing, blocks: view.blocks, draft, gates: evaluateGates(blocks) };
}

/** Audience-filtered blocks for the draft (`"draft"`) or a version, plus its label. */
export async function loadBlocks(actor: Actor, documentId: string, ref: string): Promise<{ label: string; blocks: Block[]; hash: string }> {
  const doc = await readableDoc(actor, documentId);
  if (ref === "draft") {
    const d = await getDraft(documentId);
    return { label: "Working draft", blocks: renderAudienceView(specDocOf(doc, "draft", "draft", d.contentHash, d.body.blocks), actor).blocks, hash: d.contentHash };
  }
  const [v] = await db.select().from(specVersions).where(and(eq(specVersions.id, ref), eq(specVersions.documentId, documentId)));
  if (!v) throw new NotFoundError("Version not found.");
  const label = versionWithBaseline(v.label, v.baselineNo);
  return { label, blocks: renderAudienceView(specDocOf(doc, v.label, v.state, v.contentHash, v.body.blocks), actor).blocks, hash: v.contentHash };
}

/** SPEC-07: visual diff between any two versions (or a version and the draft). */
export async function compareVersions(actor: Actor, documentId: string, a: string, b: string): Promise<{ a: { ref: string; label: string }; b: { ref: string; label: string }; diff: DocDiff }> {
  const [left, right] = await Promise.all([loadBlocks(actor, documentId, a), loadBlocks(actor, documentId, b)]);
  return { a: { ref: a, label: left.label }, b: { ref: b, label: right.label }, diff: diffBlocks(left.blocks, right.blocks) };
}

// ================================================================== drafts

/**
 * Autosave the whole draft with optimistic concurrency (`rev`). The server validates every
 * block (zod), recomputes parents, and allocates/forces requirement keys, then returns the
 * canonical blocks so the editor can pick up newly allocated keys.
 */
export async function saveDraft(
  actor: Actor,
  documentId: string,
  input: { rev: number; blocks: unknown[] },
): Promise<{ rev: number; blocks: Block[]; contentHash: string; updatedAt: string; gates: GateReport }> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  if (!caps.canEdit) throw new ForbiddenError("You cannot edit this specification.");
  return db.transaction(async (tx) => {
    const [draft] = await tx.select().from(specDrafts).where(eq(specDrafts.documentId, documentId)).for("update");
    if (!draft) throw new NotFoundError("This specification has no draft.");
    const cr = await activeCr(documentId, tx);
    const lock = draftLock(doc, draft, cr);
    if (!lock.editable) throw new DomainError(lock.reason ?? "This draft is locked.");
    if (draft.rev !== input.rev) {
      throw new ConflictError("Someone else saved this draft while you were editing. Reload to get their changes; your unsaved edits are kept in the editor until you do.");
    }
    // Pricing placeholders are invisible to non-pricing actors, so they cannot round-trip
    // them through the editor: re-insert existing pricing_ref blocks instead of deleting them.
    let incoming = input.blocks;
    if (!caps.canViewPricing) {
      const existing = draft.body.blocks.filter((b) => b.type === "pricing_ref");
      const sent = new Set((incoming as { id?: string }[]).map((b) => b?.id));
      if (existing.some((b) => sent.has(b.id))) throw new ForbiddenError("You cannot edit pricing references.");
      if ((incoming as { type?: string }[]).some((b) => b?.type === "pricing_ref")) throw new ForbiddenError("You cannot add pricing references.");
      incoming = reinsertHidden(draft.body.blocks, incoming as Block[], existing);
    }
    const { body, hash } = await prepareBody(tx, actor, doc, { blocks: incoming });
    const visible = (bs: Block[]) => (caps.canViewPricing ? bs : stripPricingRefs(bs));
    if (hash === draft.contentHash) {
      return { rev: draft.rev, blocks: visible(body.blocks), contentHash: hash, updatedAt: draft.updatedAt.toISOString(), gates: evaluateGates(body.blocks) };
    }
    const [row] = await tx
      .update(specDrafts)
      .set({ body, contentHash: hash, rev: draft.rev + 1, updatedBy: actor.employeeId })
      .where(and(eq(specDrafts.documentId, documentId), eq(specDrafts.rev, input.rev)))
      .returning();
    if (!row) throw new ConflictError("Someone else saved this draft while you were editing. Reload to get their changes.");
    await tx.update(specDocuments).set({ updatedAt: new Date() }).where(eq(specDocuments.id, documentId));
    return { rev: row.rev, blocks: visible(body.blocks), contentHash: hash, updatedAt: row.updatedAt.toISOString(), gates: evaluateGates(body.blocks) };
  });
}

/** Put hidden blocks back after the block that preceded them in the stored draft. */
function reinsertHidden(stored: readonly Block[], incoming: Block[], hidden: readonly Block[]): Block[] {
  if (hidden.length === 0) return incoming;
  const out = [...incoming];
  for (const h of hidden) {
    const idx = stored.findIndex((b) => b.id === h.id);
    let anchorPos = -1;
    for (let i = idx - 1; i >= 0; i--) {
      const pos = out.findIndex((b) => b.id === stored[i].id);
      if (pos >= 0) {
        anchorPos = pos;
        break;
      }
    }
    out.splice(anchorPos + 1, 0, h);
  }
  return out;
}

/** Apply a server-side change to the draft (open-question register, assumptions). */
async function mutateDraft(actor: Actor, documentId: string, fn: (blocks: Block[]) => Block[]): Promise<{ rev: number }> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  if (!caps.canEdit) throw new ForbiddenError("You cannot edit this specification.");
  return db.transaction(async (tx) => {
    const [draft] = await tx.select().from(specDrafts).where(eq(specDrafts.documentId, documentId)).for("update");
    if (!draft) throw new NotFoundError();
    const lock = draftLock(doc, draft, await activeCr(documentId, tx));
    if (!lock.editable) throw new DomainError(lock.reason ?? "This draft is locked.");
    const { body, hash } = await prepareBody(tx, actor, doc, { blocks: normalizeParents(fn(draft.body.blocks)) });
    const [row] = await tx
      .update(specDrafts)
      .set({ body, contentHash: hash, rev: draft.rev + 1, updatedBy: actor.employeeId })
      .where(eq(specDrafts.documentId, documentId))
      .returning();
    await tx.update(specDocuments).set({ updatedAt: new Date() }).where(eq(specDocuments.id, documentId));
    return { rev: row.rev };
  });
}

// ================================================================== versions and baselines

export async function saveVersion(actor: Actor, documentId: string, input: { note?: string }): Promise<{ id: string; label: string }> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  if (!caps.canEdit) throw new ForbiddenError("You cannot save versions of this specification.");
  return db.transaction(async (tx) => {
    const v = await snapshotDraft(tx, actor, documentId, { note: input.note });
    await audit(actor, "specs.version.save", { type: "spec_version", id: v.id }, { documentId, versionNo: v.versionNo }, { tx });
    return { id: v.id, label: v.label };
  });
}

/**
 * SPEC-10: start the working draft from any past version. Allowed when the draft is
 * editable (before the first baseline, or under an in-progress change request). Unsaved
 * draft content is auto-saved as a version first.
 */
export async function reopenVersionAsDraft(actor: Actor, documentId: string, versionId: string): Promise<void> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  if (!caps.canEdit) throw new ForbiddenError("You cannot edit this specification.");
  await db.transaction(async (tx) => {
    const draft = await getDraft(documentId, tx);
    const lock = draftLock(doc, draft, await activeCr(documentId, tx));
    if (!lock.editable) throw new DomainError(lock.reason ?? "This draft is locked.");
    const [v] = await tx.select().from(specVersions).where(and(eq(specVersions.id, versionId), eq(specVersions.documentId, documentId)));
    if (!v) throw new NotFoundError("Version not found.");
    await resetDraftTo(tx, actor, documentId, v, { autoSaveNote: `Auto-saved before reopening ${v.label}` });
    await drift(tx, { actor, documentId, kind: "draft_reopened", versionId: v.id, changeRequestId: draft.changeRequestId, summary: `Working draft restarted from ${v.label}` });
    await audit(actor, "specs.draft.reopen", { type: "spec_document", id: documentId }, { versionId }, { tx });
  });
}

export interface BaselineCheck {
  gates: GateReport;
  priceWarnings: { blockId: string; excerpt: string }[];
  versionLabel: string;
  canBaseline: boolean;
  reason: string | null;
}

/** Gate report + free-text price scan for the version (or draft) a Manager is about to baseline. */
export async function checkBaseline(actor: Actor, documentId: string, ref: string): Promise<BaselineCheck> {
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  const { label, blocks } = await loadBlocks(actor, documentId, ref);
  // gates and the scanner run on the FULL body (pricing refs are irrelevant to both)
  const full = ref === "draft" ? (await getDraft(documentId)).body.blocks : blocks;
  const gates = evaluateGates(full);
  let reason: string | null = null;
  if (!caps.canBaseline) reason = "Only a Manager can baseline a specification.";
  else if (doc.currentBaselineId) reason = "This specification is already baselined. Further baselines come from approved change requests.";
  else if (!gates.passed) reason = `${gates.failing} completeness gate${gates.failing === 1 ? "" : "s"} must pass first.`;
  else reason = await engineReadinessProblem(documentId, doc.kind, full);
  return { gates, priceWarnings: scanForPrices(full), versionLabel: label, canBaseline: reason === null, reason };
}

/**
 * SPEC-08: the first baseline, by a Manager, only when the gates pass. Later baselines
 * are produced by approving a change request (see workflow.ts).
 */
export async function baselineDocument(actor: Actor, documentId: string, input: { ref: string; note?: string }): Promise<{ baselineId: string; label: string }> {
  assertWritable(actor);
  authorize(actor, "specs.baseline");
  const doc = await readableDoc(actor, documentId);
  if (doc.status !== "active") throw new DomainError("Archived specifications cannot be baselined.");
  if (doc.currentBaselineId) throw new DomainError("This specification is already baselined. Raise a change request to produce the next baseline.");
  {
    const body =
      input.ref === "draft"
        ? (await getDraft(documentId)).body.blocks
        : (await db.select({ body: specVersions.body }).from(specVersions).where(and(eq(specVersions.id, input.ref), eq(specVersions.documentId, documentId))))[0]?.body.blocks;
    const problem = body ? await engineReadinessProblem(documentId, doc.kind, body) : null;
    if (problem) throw new DomainError(problem);
  }
  return db.transaction(async (tx) => {
    let version: VersionRow;
    if (input.ref === "draft") {
      const latest = await latestVersion(documentId, tx);
      const draft = await getDraft(documentId, tx);
      version =
        latest && latest.contentHash === draft.contentHash && latest.state === "saved"
          ? latest
          : await snapshotDraft(tx, actor, documentId, { note: input.note || "Saved for baseline" });
    } else {
      const [v] = await tx.select().from(specVersions).where(and(eq(specVersions.id, input.ref), eq(specVersions.documentId, documentId)));
      if (!v) throw new NotFoundError("Version not found.");
      version = v;
    }
    const baseline = await baselineVersionTx(tx, actor, version.id);
    // the working draft now equals the baseline (divergent edits are kept as a saved version)
    await resetDraftTo(tx, actor, documentId, version, { changeRequestId: null, autoSaveNote: "Draft edits made after the baselined version" });
    await audit(actor, "specs.baseline.create", { type: "spec_baseline", id: baseline.id }, { documentId, versionId: version.id, number: baseline.number }, { tx });
    await notifyMembers(tx, actor, doc, {
      type: "specs.baseline.created",
      title: `${doc.title}: ${baseline.label} is in effect`,
      body: `${version.label} was baselined. Changes now go through change requests.`,
    });
    return { baselineId: baseline.id, label: baseline.label };
  });
}

export async function notifyMembers(
  tx: DbOrTx,
  actor: Actor,
  doc: DocRow,
  input: { type: string; title: string; body?: string; href?: string },
) {
  const members = await tx.select({ id: specDocumentMembers.employeeId }).from(specDocumentMembers).where(eq(specDocumentMembers.documentId, doc.id));
  await notify(
    {
      to: [doc.createdBy, ...members.map((m) => m.id)],
      type: input.type,
      title: input.title,
      body: input.body,
      href: input.href ?? `/projects/${doc.projectId}/specs/${doc.id}`,
      entity: { type: "spec_document", id: doc.id },
      actorId: actor.employeeId,
    },
    tx,
  );
}

// ================================================================== drift log

export async function listDrift(actor: Actor, documentId: string): Promise<DriftEventDTO[]> {
  await readableDoc(actor, documentId);
  const rows = await db.select().from(specDriftEvents).where(eq(specDriftEvents.documentId, documentId)).orderBy(desc(specDriftEvents.createdAt), desc(specDriftEvents.id));
  const [crs, versions, baselines] = await Promise.all([
    db.select({ id: specChangeRequests.id, key: specChangeRequests.key }).from(specChangeRequests).where(eq(specChangeRequests.documentId, documentId)),
    db.select({ id: specVersions.id, label: specVersions.label }).from(specVersions).where(eq(specVersions.documentId, documentId)),
    db.select({ id: specBaselines.id, label: specBaselines.label }).from(specBaselines).where(eq(specBaselines.documentId, documentId)),
  ]);
  const crKey = new Map(crs.map((c) => [c.id, c.key]));
  const vLabel = new Map(versions.map((v) => [v.id, v.label]));
  const bLabel = new Map(baselines.map((b) => [b.id, b.label]));
  const names = await namesOf(rows.map((r) => r.actorId));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    summary: r.summary,
    actorName: r.actorId ? (names.get(r.actorId) ?? null) : "System",
    createdAt: r.createdAt.toISOString(),
    changeRequestKey: r.changeRequestId ? (crKey.get(r.changeRequestId) ?? null) : null,
    changeRequestId: r.changeRequestId,
    versionLabel: r.versionId ? (vLabel.get(r.versionId) ?? null) : null,
    versionId: r.versionId,
    baselineLabel: r.baselineId ? (bLabel.get(r.baselineId) ?? null) : null,
    stats: r.stats ?? null,
  }));
}

// ================================================================== open questions

function findOrCreateSection(blocks: Block[], role: "open_questions" | "assumptions", title: string): { blocks: Block[]; insertAt: number } {
  const idx = blocks.findIndex((b) => b.type === "heading" && b.role === role);
  if (idx < 0) {
    const heading: Block = { id: newId(), parentId: null, visibility: "all", type: "heading", level: 1, text: title, role, classification: null };
    return { blocks: [...blocks, heading], insertAt: blocks.length + 1 };
  }
  const level = (blocks[idx] as BlockOf<"heading">).level;
  let end = idx + 1;
  while (end < blocks.length && !(blocks[end].type === "heading" && (blocks[end] as BlockOf<"heading">).level <= level)) end++;
  return { blocks, insertAt: end };
}

export interface OpenQuestionInput {
  text: string;
  area?: string;
  owner?: string;
  blocking: boolean;
  whyItMatters?: string;
}

/** Manual entry into the open-question register (GENERATION populates it later). */
export async function addOpenQuestion(actor: Actor, documentId: string, input: OpenQuestionInput): Promise<{ blockId: string }> {
  const id = newId();
  await mutateDraft(actor, documentId, (blocks) => {
    const { blocks: withSection, insertAt } = findOrCreateSection(blocks, "open_questions", "Open questions");
    const q: Block = {
      id,
      parentId: null,
      visibility: "all",
      type: "open_question",
      text: input.text.trim(),
      area: input.area?.trim() ?? "",
      owner: input.owner?.trim() ?? "",
      blocking: input.blocking,
      status: "open",
      answer: "",
      whyItMatters: input.whyItMatters?.trim() ?? "",
    };
    return [...withSection.slice(0, insertAt), q, ...withSection.slice(insertAt)];
  });
  await audit(actor, "specs.question.add", { type: "spec_document", id: documentId }, { blockId: id, blocking: input.blocking });
  return { blockId: id };
}

export async function updateOpenQuestion(
  actor: Actor,
  documentId: string,
  blockId: string,
  input: { status: "open" | "answered" | "assumed"; answer?: string; blocking?: boolean; owner?: string },
): Promise<void> {
  let found = false;
  await mutateDraft(actor, documentId, (blocks) => {
    const out = blocks.map((b) => {
      if (b.id !== blockId || b.type !== "open_question") return b;
      found = true;
      if (input.status !== "open" && !(input.answer ?? b.answer).trim()) {
        throw new DomainError("Record the answer (or the assumption made) before closing the question.", { answer: ["Required"] });
      }
      return { ...b, status: input.status, answer: input.answer?.trim() ?? b.answer, blocking: input.blocking ?? b.blocking, owner: input.owner?.trim() ?? b.owner };
    });
    if (!found) throw new NotFoundError("Question not found in the working draft.");
    // "assumed" answers become explicit assumptions that must be acknowledged (PITFALLS F7)
    const q = out.find((b) => b.id === blockId) as BlockOf<"open_question">;
    if (input.status === "assumed" && !out.some((b) => b.type === "assumption" && b.text === q.answer)) {
      const { blocks: withSection, insertAt } = findOrCreateSection(out, "assumptions", "Assumptions");
      const a: Block = { id: newId(), parentId: null, visibility: "all", type: "assumption", text: q.answer, owner: q.owner, validateBy: "", acknowledged: false };
      return [...withSection.slice(0, insertAt), a, ...withSection.slice(insertAt)];
    }
    return out;
  });
  await audit(actor, "specs.question.update", { type: "spec_document", id: documentId }, { blockId, status: input.status });
}

export async function setAssumptionAcknowledged(actor: Actor, documentId: string, blockId: string, acknowledged: boolean): Promise<void> {
  await mutateDraft(actor, documentId, (blocks) =>
    blocks.map((b) => (b.id === blockId && b.type === "assumption" ? { ...b, acknowledged } : b)),
  );
  await audit(actor, "specs.assumption.acknowledge", { type: "spec_document", id: documentId }, { blockId, acknowledged });
}

// ================================================================== comments

/** Threads for a document, with outdated/orphaned flags against the blocks being viewed. */
export async function listThreads(actor: Actor, documentId: string, viewedBlocks: readonly Block[]): Promise<ThreadDTO[]> {
  await readableDoc(actor, documentId);
  const rows = await db
    .select()
    .from(specComments)
    .where(and(eq(specComments.documentId, documentId), isNull(specComments.deletedAt)))
    .orderBy(asc(specComments.createdAt));
  const names = await namesOf(rows.flatMap((r) => [r.authorId, r.resolvedBy]));
  const byId = new Map(viewedBlocks.map((b) => [b.id, b]));
  const outline = outlineOf(viewedBlocks);
  const labelFor = (blockId: string) => {
    const b = byId.get(blockId);
    if (!b) return "Removed block";
    if (b.type === "heading") return `${outline.find((o) => o.id === b.id)?.number ?? ""} ${b.text}`.trim();
    if ("reqKey" in b && b.reqKey) return `${b.reqKey} ${b.title}`;
    const t = blockText(b).split("\n")[0];
    return t.length > 70 ? `${t.slice(0, 67)}…` : t || "Block";
  };
  const toDto = (r: typeof specComments.$inferSelect) => ({
    id: r.id,
    blockId: r.blockId,
    threadId: r.threadId,
    authorId: r.authorId,
    authorName: names.get(r.authorId) ?? "Unknown",
    body: r.body,
    quote: r.quote,
    createdAt: r.createdAt.toISOString(),
    editedAt: iso(r.editedAt),
    createdOnLabel: r.createdOnLabel,
    mine: r.authorId === actor.employeeId,
  });
  const roots = rows.filter((r) => !r.threadId);
  return roots.map((root) => {
    const block = byId.get(root.blockId);
    return {
      id: root.id,
      blockId: root.blockId,
      blockLabel: labelFor(root.blockId),
      root: toDto(root),
      replies: rows.filter((r) => r.threadId === root.id).map(toDto),
      resolved: root.resolvedAt !== null,
      resolvedAt: iso(root.resolvedAt),
      resolvedByName: root.resolvedBy ? (names.get(root.resolvedBy) ?? null) : null,
      resolvedOnLabel: root.resolvedOnLabel,
      orphaned: !block,
      outdated: Boolean(block && root.blockFingerprint && textFingerprint(blockText(block)) !== root.blockFingerprint),
    };
  });
}

export async function addComment(
  actor: Actor,
  documentId: string,
  input: { blockId: string; body: string; quote?: string; threadId?: string | null; viewingLabel: string; blockText?: string },
): Promise<{ id: string }> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const body = input.body.trim();
  if (!body) throw new DomainError("Write a comment first.", { body: ["Required"] });
  return db.transaction(async (tx) => {
    let root: typeof specComments.$inferSelect | undefined;
    if (input.threadId) {
      [root] = await tx.select().from(specComments).where(and(eq(specComments.id, input.threadId), eq(specComments.documentId, documentId)));
      if (!root || root.threadId) throw new NotFoundError("Thread not found.");
    }
    // fingerprint from the stored draft/version text (never trust the client for anchoring)
    let fingerprint = "";
    if (!root) {
      const d = await getDraft(documentId, tx);
      const blk = d.body.blocks.find((b) => b.id === input.blockId);
      if (blk) fingerprint = textFingerprint(blockText(blk));
      else {
        const [v] = await tx
          .select({ body: specVersions.body })
          .from(specVersions)
          .where(and(eq(specVersions.documentId, documentId), sql`${specVersions.body}->'blocks' @> ${JSON.stringify([{ id: input.blockId }])}::jsonb`))
          .orderBy(desc(specVersions.versionNo))
          .limit(1);
        const vb = v?.body.blocks.find((b) => b.id === input.blockId);
        if (!vb) throw new NotFoundError("That block does not exist in this specification.");
        fingerprint = textFingerprint(blockText(vb));
      }
    }
    const [row] = await tx
      .insert(specComments)
      .values({
        documentId,
        blockId: root ? root.blockId : input.blockId,
        threadId: root ? root.id : null,
        authorId: actor.employeeId,
        body: body.slice(0, 8000),
        quote: (input.quote ?? "").slice(0, 1000),
        blockFingerprint: fingerprint,
        createdOnLabel: input.viewingLabel.slice(0, 60),
      })
      .returning();
    if (root) {
      if (root.resolvedAt) await tx.update(specComments).set({ resolvedAt: null, resolvedBy: null, resolvedOnLabel: null }).where(eq(specComments.id, root.id));
      const participants = await tx.select({ id: specComments.authorId }).from(specComments).where(or(eq(specComments.id, root.id), eq(specComments.threadId, root.id)));
      await notify(
        {
          to: participants.map((p) => p.id),
          type: "specs.comment.reply",
          title: `${actor.name} replied on ${doc.title}`,
          body: body.length > 140 ? `${body.slice(0, 137)}…` : body,
          href: `/projects/${doc.projectId}/specs/${doc.id}?thread=${root.id}#block-${root.blockId}`,
          entity: { type: "spec_document", id: doc.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    } else if (doc.createdBy !== actor.employeeId) {
      await notify(
        {
          to: [doc.createdBy],
          type: "specs.comment.new",
          title: `${actor.name} commented on ${doc.title}`,
          body: body.length > 140 ? `${body.slice(0, 137)}…` : body,
          href: `/projects/${doc.projectId}/specs/${doc.id}?thread=${row.id}#block-${row.blockId}`,
          entity: { type: "spec_document", id: doc.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    return { id: row.id };
  });
}

export async function setThreadResolved(actor: Actor, documentId: string, threadId: string, resolved: boolean, viewingLabel: string): Promise<void> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const [root] = await db.select().from(specComments).where(and(eq(specComments.id, threadId), eq(specComments.documentId, documentId), isNull(specComments.threadId)));
  if (!root) throw new NotFoundError("Thread not found.");
  const caps = await capabilities(actor, doc);
  if (root.authorId !== actor.employeeId && !caps.canEdit) throw new ForbiddenError("Only the author or an editor can resolve this thread.");
  await db
    .update(specComments)
    .set(resolved ? { resolvedAt: new Date(), resolvedBy: actor.employeeId, resolvedOnLabel: viewingLabel.slice(0, 60) } : { resolvedAt: null, resolvedBy: null, resolvedOnLabel: null })
    .where(eq(specComments.id, threadId));
}

export async function deleteComment(actor: Actor, documentId: string, commentId: string): Promise<void> {
  assertWritable(actor);
  await readableDoc(actor, documentId);
  const [c] = await db.select().from(specComments).where(and(eq(specComments.id, commentId), eq(specComments.documentId, documentId)));
  if (!c || c.deletedAt) throw new NotFoundError("Comment not found.");
  if (c.authorId !== actor.employeeId) throw new ForbiddenError("You can only delete your own comments.");
  const [reply] = c.threadId ? [] : await db.select({ id: specComments.id }).from(specComments).where(and(eq(specComments.threadId, c.id), isNull(specComments.deletedAt))).limit(1);
  if (reply) throw new DomainError("This thread has replies. Resolve it instead of deleting it.");
  await db.update(specComments).set({ deletedAt: new Date() }).where(eq(specComments.id, commentId));
}

export async function editComment(actor: Actor, documentId: string, commentId: string, body: string): Promise<void> {
  assertWritable(actor);
  await readableDoc(actor, documentId);
  const [c] = await db.select().from(specComments).where(and(eq(specComments.id, commentId), eq(specComments.documentId, documentId)));
  if (!c || c.deletedAt) throw new NotFoundError("Comment not found.");
  if (c.authorId !== actor.employeeId) throw new ForbiddenError("You can only edit your own comments.");
  const text = body.trim();
  if (!text) throw new DomainError("A comment cannot be empty.");
  await db.update(specComments).set({ body: text.slice(0, 8000), editedAt: new Date() }).where(eq(specComments.id, commentId));
}

/** Open thread counts per block (reader gutter). */
export async function commentCounts(actor: Actor, documentId: string): Promise<Record<string, number>> {
  await readableDoc(actor, documentId);
  const rows = await db
    .select({ blockId: specComments.blockId, n: sql<number>`count(*)::int` })
    .from(specComments)
    .where(and(eq(specComments.documentId, documentId), isNull(specComments.threadId), isNull(specComments.resolvedAt), isNull(specComments.deletedAt)))
    .groupBy(specComments.blockId);
  return Object.fromEntries(rows.map((r) => [r.blockId, r.n]));
}

// ================================================================== images

export const SPEC_IMAGE_OWNER = "spec_image";

/** Store an image for a spec block (private storage, sniffed type, 8 MB). */
export async function uploadImage(actor: Actor, documentId: string, file: { filename: string; body: Buffer }): Promise<{ fileId: string; filename: string }> {
  assertWritable(actor);
  const doc = await readableDoc(actor, documentId);
  const caps = await capabilities(actor, doc);
  if (!caps.canEdit) throw new ForbiddenError("You cannot add images to this specification.");
  const row = await storeFile(actor, { ownerKind: SPEC_IMAGE_OWNER, ownerId: documentId, filename: file.filename, body: file.body, allowedTypes: IMAGE_TYPES, maxBytes: 8 * 1024 * 1024 });
  await audit(actor, "specs.image.upload", { type: "file", id: row.id }, { documentId });
  return { fileId: row.id, filename: row.filename };
}

/** Used by the files policy: can the actor read documents owning this image? */
export async function canReadDocument(actor: Actor, documentId: string): Promise<boolean> {
  const [row] = await db.select({ id: specDocuments.id }).from(specDocuments).where(and(eq(specDocuments.id, documentId), docVisibleWhere(actor))).limit(1);
  return Boolean(row);
}

// ================================================================== misc queries

/** Spec documents for the palette / dashboard widget (most recently updated). */
export async function recentDocuments(actor: Actor, limit = 6): Promise<SpecDocumentSummary[]> {
  if (!scopeOf(actor, "specs.read")) return [];
  return listDocuments(actor, { limit, kinds: SPEC_LIST_KINDS });
}

/** Validate a body without saving (editor preflight / tests). */
export function validateBody(input: unknown): SpecBody {
  return parseBody(input);
}


/** Key of the change request currently bound to (or awaiting approval for) the draft. */
export async function activeChangeRequestKey(actor: Actor, documentId: string): Promise<string | null> {
  await readableDoc(actor, documentId);
  const cr = await activeCr(documentId);
  return cr?.key ?? null;
}
