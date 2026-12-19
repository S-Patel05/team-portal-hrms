import "server-only";

/**
 * Review assignments (SPEC-11) and change requests (SPEC-09), both routed through the
 * platform approvals kernel so they appear in the unified approval inbox:
 *  - `specs.review`: approver = the assigned reviewer; approve = "fits and is feasible",
 *    reject = "changes requested". Per-section OK / issue marks are required first.
 *  - `specs.change_request`: approvers = holders of `changes.approve` (never the
 *    submitter). Approval baselines the exact version that was submitted.
 */
import { and, asc, desc, eq, inArray, max, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, scopeOf } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { cancelApprovalRequest, createApprovalRequest, decideApproval, employeesWithPermission } from "@/platform/approvals";
import type { ApprovalDecision, ApprovalRequestRow } from "@/platform/approvals/types";
import { approvalRequests } from "@/platform/approvals/schema";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { employees } from "@/modules/org/schema";
import {
  specBaselines,
  specChangeRequests,
  specDocumentMembers,
  specDocuments,
  specDrafts,
  specReviewAssignments,
  specReviewMarks,
  specVersions,
} from "../schema";
import { outlineOf, type Block, type OutlineEntry } from "../model/blocks";
import { diffBlocks, type DocDiff } from "../model/diff";
import { evaluateGates } from "../model/gates";
import { baselineVersionLabel } from "../model/labels";
import { engineReadinessProblem } from "./readiness";
import { renderAudienceView } from "../model/export";
import type { ChangeRequestDTO, ReviewAssignmentDTO, ReviewMarkDTO, SpecCapabilities } from "../model/dto";
import {
  GateFailure,
  activeCr,
  baselineVersionTx,
  capabilities,
  currentBaseline,
  drift,
  getDraft,
  latestVersion,
  namesOf,
  readableDoc,
  resetDraftTo,
  snapshotDraft,
  type CrRow,
  type DocRow,
} from "./core";
import { orgTimezone } from "@/modules/settings/region";

export const REVIEW_APPROVAL_TYPE = "specs.review";
export const CR_APPROVAL_TYPE = "specs.change_request";

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const specHref = (doc: Pick<DocRow, "projectId" | "id">) => `/projects/${doc.projectId}/specs/${doc.id}`;

// ================================================================== reviews

export const WHOLE_DOCUMENT_SECTION = "document";

/** Sections a reviewer marks: the level-1 headings of the pinned version. */
export function reviewSections(blocks: readonly Block[]): OutlineEntry[] {
  const top = outlineOf(blocks).filter((o) => o.level === 1);
  return top.length
    ? top
    : [{ id: WHOLE_DOCUMENT_SECTION, text: "Whole document", level: 1, number: "1", role: "none", classification: null }];
}

type AssignmentRow = typeof specReviewAssignments.$inferSelect;

async function toAssignmentDtos(rows: AssignmentRow[]): Promise<ReviewAssignmentDTO[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [marks, versions, docs] = await Promise.all([
    db.select().from(specReviewMarks).where(inArray(specReviewMarks.assignmentId, ids)),
    db.select({ id: specVersions.id, label: specVersions.label, body: specVersions.body }).from(specVersions).where(inArray(specVersions.id, [...new Set(rows.map((r) => r.versionId))])),
    db
      .select({ id: specDocuments.id, title: specDocuments.title, projectId: specDocuments.projectId, projectName: specDocuments.projectName })
      .from(specDocuments)
      .where(inArray(specDocuments.id, [...new Set(rows.map((r) => r.documentId))])),
  ]);
  const names = await namesOf(rows.flatMap((r) => [r.reviewerId, r.assignedBy]));
  const vBy = new Map(versions.map((v) => [v.id, v]));
  const dBy = new Map(docs.map((d) => [d.id, d]));
  const now = Date.now();
  return rows.map((r) => {
    const v = vBy.get(r.versionId);
    const d = dBy.get(r.documentId);
    const m: ReviewMarkDTO[] = marks
      .filter((x) => x.assignmentId === r.id)
      .map((x) => ({ sectionBlockId: x.sectionBlockId, status: x.status, requirementFit: x.requirementFit, feasible: x.feasible, note: x.note }));
    return {
      id: r.id,
      documentId: r.documentId,
      projectId: d?.projectId ?? "",
      documentTitle: d?.title ?? "Specification",
      projectName: d?.projectName ?? "",
      versionId: r.versionId,
      versionLabel: v?.label ?? "",
      reviewerId: r.reviewerId,
      reviewerName: names.get(r.reviewerId) ?? "Unknown",
      assignedByName: names.get(r.assignedBy) ?? "Unknown",
      dueAt: r.dueAt.toISOString(),
      overdue: (r.status === "assigned" || r.status === "in_progress") && r.dueAt.getTime() < now,
      instructions: r.instructions,
      status: r.status,
      verdict: r.verdict ?? null,
      summary: r.summary,
      submittedAt: iso(r.submittedAt),
      createdAt: r.createdAt.toISOString(),
      approvalRequestId: r.approvalRequestId,
      marks: m,
      sectionCount: v ? reviewSections(v.body.blocks).length : 0,
      issueCount: m.filter((x) => x.status === "issue").length,
    };
  });
}

export interface AssignReviewInput {
  /** "draft" (snapshot it first) or a saved version id. */
  ref: string;
  reviewerIds: string[];
  dueAt: Date;
  instructions?: string;
}

export async function assignReview(actor: Actor, documentId: string, input: AssignReviewInput): Promise<{ ids: string[]; versionLabel: string }> {
  assertWritable(actor);
  authorize(actor, "specs.baseline", undefined, "Only a Manager can assign spec reviews.");
  const doc = await readableDoc(actor, documentId);
  const reviewerIds = [...new Set(input.reviewerIds)];
  if (reviewerIds.length === 0) throw new DomainError("Choose at least one reviewer.", { reviewerIds: ["Required"] });
  if (reviewerIds.includes(actor.employeeId)) throw new DomainError("You cannot assign a review to yourself.", { reviewerIds: ["Remove yourself"] });
  if (input.dueAt.getTime() < Date.now() + 60 * 60 * 1000) throw new DomainError("Set a deadline at least an hour from now.", { dueAt: ["Too soon"] });
  const people = await db.select({ id: employees.id }).from(employees).where(and(inArray(employees.id, reviewerIds), eq(employees.status, "active")));
  if (people.length !== reviewerIds.length) throw new DomainError("One of the reviewers is not an active employee.");

  return db.transaction(async (tx) => {
    let version;
    if (input.ref === "draft") {
      const latest = await latestVersion(documentId, tx);
      const draft = await getDraft(documentId, tx);
      version = latest && latest.contentHash === draft.contentHash ? latest : await snapshotDraft(tx, actor, documentId, { note: "Saved for review" });
    } else {
      [version] = await tx.select().from(specVersions).where(and(eq(specVersions.id, input.ref), eq(specVersions.documentId, documentId)));
      if (!version) throw new NotFoundError("Version not found.");
    }
    const ids: string[] = [];
    const due = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: await orgTimezone() }).format(input.dueAt);
    for (const reviewerId of reviewerIds) {
      const [open] = await tx
        .select({ id: specReviewAssignments.id })
        .from(specReviewAssignments)
        .where(and(eq(specReviewAssignments.versionId, version.id), eq(specReviewAssignments.reviewerId, reviewerId), inArray(specReviewAssignments.status, ["assigned", "in_progress"])));
      if (open) throw new ConflictError("That reviewer already has an open review of this version.");
      const [a] = await tx
        .insert(specReviewAssignments)
        .values({ documentId, versionId: version.id, reviewerId, assignedBy: actor.employeeId, dueAt: input.dueAt, instructions: input.instructions?.trim() ?? "" })
        .returning();
      const req = await createApprovalRequest(tx, {
        type: REVIEW_APPROVAL_TYPE,
        subjectType: "spec_review",
        subjectId: a.id,
        requesterId: actor.employeeId,
        title: `Review ${doc.title} ${version.label}`,
        summary: `Mark each section OK or issue and give a verdict by ${due}.`,
        href: `/reviews/${a.id}`,
        data: { documentId, versionId: version.id },
        steps: [{ label: "Reviewer", approverIds: [reviewerId] }],
      });
      await tx.update(specReviewAssignments).set({ approvalRequestId: req.id }).where(eq(specReviewAssignments.id, a.id));
      await tx
        .insert(specDocumentMembers)
        .values({ documentId, employeeId: reviewerId, role: "viewer", addedBy: actor.employeeId })
        .onConflictDoNothing();
      ids.push(a.id);
    }
    const names = await namesOf(reviewerIds, tx);
    await drift(tx, {
      actor,
      documentId,
      kind: "review_assigned",
      versionId: version.id,
      summary: `${version.label} sent for review to ${reviewerIds.map((id) => names.get(id)).join(", ")} (due ${due})`,
    });
    await audit(actor, "specs.review.assign", { type: "spec_document", id: documentId }, { versionId: version.id, reviewers: reviewerIds.length }, { tx });
    return { ids, versionLabel: version.label };
  });
}

export async function listDocumentReviews(actor: Actor, documentId: string): Promise<ReviewAssignmentDTO[]> {
  await readableDoc(actor, documentId);
  const rows = await db.select().from(specReviewAssignments).where(eq(specReviewAssignments.documentId, documentId)).orderBy(desc(specReviewAssignments.createdAt));
  return toAssignmentDtos(rows);
}

/** "/reviews": reviews assigned to me, and (for Managers) reviews I assigned. */
export async function listMyReviews(actor: Actor): Promise<{ mine: ReviewAssignmentDTO[]; assignedByMe: ReviewAssignmentDTO[] }> {
  authorize(actor, "specs.review");
  const [mine, byMe] = await Promise.all([
    db.select().from(specReviewAssignments).where(eq(specReviewAssignments.reviewerId, actor.employeeId)).orderBy(asc(specReviewAssignments.dueAt)),
    scopeOf(actor, "specs.baseline")
      ? db.select().from(specReviewAssignments).where(eq(specReviewAssignments.assignedBy, actor.employeeId)).orderBy(desc(specReviewAssignments.createdAt)).limit(100)
      : Promise.resolve([] as AssignmentRow[]),
  ]);
  return { mine: await toAssignmentDtos(mine), assignedByMe: await toAssignmentDtos(byMe) };
}

async function loadAssignment(actor: Actor, assignmentId: string, conn: DbOrTx = db): Promise<{ a: AssignmentRow; doc: DocRow; caps: SpecCapabilities }> {
  const [a] = await conn.select().from(specReviewAssignments).where(eq(specReviewAssignments.id, assignmentId));
  if (!a) throw new NotFoundError("Review not found.");
  const doc = await readableDoc(actor, a.documentId, conn).catch(() => null);
  if (!doc) throw new NotFoundError("Review not found.");
  const caps = await capabilities(actor, doc, conn);
  if (a.reviewerId !== actor.employeeId && a.assignedBy !== actor.employeeId && !caps.canAssignReview) throw new NotFoundError("Review not found.");
  return { a, doc, caps };
}

export async function getReview(actor: Actor, assignmentId: string) {
  const { a, doc } = await loadAssignment(actor, assignmentId);
  const [dto] = await toAssignmentDtos([a]);
  const [v] = await db.select().from(specVersions).where(eq(specVersions.id, a.versionId));
  const view = renderAudienceView(
    { documentId: doc.id, title: doc.title, projectName: doc.projectName, versionLabel: v.label, state: v.state, contentHash: v.contentHash, blocks: v.body.blocks },
    actor,
  );
  return {
    assignment: dto,
    isReviewer: a.reviewerId === actor.employeeId,
    document: { id: doc.id, projectId: doc.projectId, title: doc.title, projectName: doc.projectName },
    version: { id: v.id, label: v.label, state: v.state, contentHash: v.contentHash },
    blocks: view.blocks,
    sections: reviewSections(v.body.blocks),
  };
}

export async function saveReviewMark(
  actor: Actor,
  assignmentId: string,
  input: { sectionBlockId: string; status: "ok" | "issue"; requirementFit?: boolean | null; feasible?: boolean | null; note?: string },
): Promise<void> {
  assertWritable(actor);
  const { a } = await loadAssignment(actor, assignmentId);
  if (a.reviewerId !== actor.employeeId) throw new ForbiddenError("Only the assigned reviewer can mark sections.");
  if (a.status === "submitted" || a.status === "cancelled") throw new DomainError("This review is closed.");
  const [v] = await db.select({ body: specVersions.body }).from(specVersions).where(eq(specVersions.id, a.versionId));
  if (!reviewSections(v.body.blocks).some((s) => s.id === input.sectionBlockId)) throw new NotFoundError("Section not found in the reviewed version.");
  const note = input.note?.trim() ?? "";
  if (input.status === "issue") {
    if (input.requirementFit !== false && input.feasible !== false) {
      throw new DomainError("Say what the issue is: the section does not fit the requirement, or is not feasible within the deadline.", { kind: ["Choose at least one"] });
    }
    if (!note) throw new DomainError("Describe the issue so the author can fix it.", { note: ["Required for issues"] });
  }
  await db.transaction(async (tx) => {
    await tx
      .insert(specReviewMarks)
      .values({
        assignmentId,
        sectionBlockId: input.sectionBlockId,
        status: input.status,
        requirementFit: input.status === "ok" ? true : (input.requirementFit ?? null),
        feasible: input.status === "ok" ? true : (input.feasible ?? null),
        note,
      })
      .onConflictDoUpdate({
        target: [specReviewMarks.assignmentId, specReviewMarks.sectionBlockId],
        set: {
          status: input.status,
          requirementFit: input.status === "ok" ? true : (input.requirementFit ?? null),
          feasible: input.status === "ok" ? true : (input.feasible ?? null),
          note,
          updatedAt: new Date(),
        },
      });
    if (a.status === "assigned") await tx.update(specReviewAssignments).set({ status: "in_progress" }).where(eq(specReviewAssignments.id, assignmentId));
  });
}

/** Submit the overall verdict. Goes through the approvals kernel (same as deciding from the inbox). */
export async function submitReview(actor: Actor, assignmentId: string, input: { verdict: "approved" | "changes_requested"; summary: string }): Promise<void> {
  assertWritable(actor);
  const { a } = await loadAssignment(actor, assignmentId);
  if (a.reviewerId !== actor.employeeId) throw new ForbiddenError("Only the assigned reviewer can submit this review.");
  if (!a.approvalRequestId) throw new DomainError("This review has no approval request.");
  if (input.verdict === "changes_requested" && !input.summary.trim()) {
    throw new DomainError("Summarize the changes you are asking for.", { summary: ["Required when requesting changes"] });
  }
  await decideApproval(actor, {
    requestId: a.approvalRequestId,
    decision: input.verdict === "approved" ? "approved" : "rejected",
    comment: input.summary.trim() || null,
  });
}

/** approvals kernel hook (inside its transaction). */
export async function onReviewDecided(tx: DbOrTx, ctx: { request: ApprovalRequestRow; decision: ApprovalDecision; actor: Actor; comment: string | null }) {
  const [a] = await tx.select().from(specReviewAssignments).where(eq(specReviewAssignments.id, ctx.request.subjectId)).for("update");
  if (!a) throw new NotFoundError("Review not found.");
  if (a.status === "submitted" || a.status === "cancelled") throw new ConflictError("This review is already closed.");
  const [v] = await tx.select({ body: specVersions.body, label: specVersions.label }).from(specVersions).where(eq(specVersions.id, a.versionId));
  const sections = reviewSections(v.body.blocks);
  const marks = await tx.select({ id: specReviewMarks.sectionBlockId, status: specReviewMarks.status }).from(specReviewMarks).where(eq(specReviewMarks.assignmentId, a.id));
  const marked = new Set(marks.map((m) => m.id));
  const missing = sections.filter((s) => !marked.has(s.id));
  if (missing.length) {
    throw new DomainError(`Mark every section OK or issue first (${missing.length} left: ${missing.slice(0, 3).map((s) => s.text).join(", ")}${missing.length > 3 ? "…" : ""}). Open the review from /reviews.`);
  }
  const verdict = ctx.decision === "approved" ? "approved" : "changes_requested";
  await tx
    .update(specReviewAssignments)
    .set({ status: "submitted", verdict, summary: ctx.comment ?? "", submittedAt: new Date() })
    .where(eq(specReviewAssignments.id, a.id));
  const issues = marks.filter((m) => m.status === "issue").length;
  await drift(tx, {
    actor: ctx.actor,
    documentId: a.documentId,
    kind: "review_submitted",
    versionId: a.versionId,
    summary: `${ctx.actor.name} reviewed ${v.label}: ${verdict === "approved" ? "fits and is feasible" : "changes requested"} (${issues} section issue${issues === 1 ? "" : "s"})`,
  });
  await audit(ctx.actor, "specs.review.submit", { type: "spec_review", id: a.id }, { verdict, issues }, { tx });
}

export async function onReviewCancelled(tx: DbOrTx, ctx: { request: ApprovalRequestRow }) {
  await tx
    .update(specReviewAssignments)
    .set({ status: "cancelled" })
    .where(and(eq(specReviewAssignments.id, ctx.request.subjectId), inArray(specReviewAssignments.status, ["assigned", "in_progress"])));
}

export async function cancelReview(actor: Actor, assignmentId: string): Promise<void> {
  assertWritable(actor);
  const { a, caps } = await loadAssignment(actor, assignmentId);
  if (a.assignedBy !== actor.employeeId && !caps.canAssignReview) throw new ForbiddenError("Only the Manager who assigned this review can cancel it.");
  if (a.status === "submitted" || a.status === "cancelled") throw new DomainError("This review is already closed.");
  await db.transaction(async (tx) => {
    if (a.approvalRequestId) {
      const [req] = await tx.select({ requesterId: approvalRequests.requesterId }).from(approvalRequests).where(eq(approvalRequests.id, a.approvalRequestId));
      await cancelApprovalRequest(tx, req?.requesterId === actor.employeeId ? actor : null, a.approvalRequestId);
    }
    await tx.update(specReviewAssignments).set({ status: "cancelled" }).where(eq(specReviewAssignments.id, a.id));
    await audit(actor, "specs.review.cancel", { type: "spec_review", id: a.id }, {}, { tx });
  });
}

// ================================================================== change requests

async function toCrDtos(actor: Actor, rows: CrRow[]): Promise<ChangeRequestDTO[]> {
  if (rows.length === 0) return [];
  const pricing = actor.permissions.has("pricing.view");
  const names = await namesOf(rows.flatMap((r) => [r.raisedBy, r.decidedBy]));
  const baselineIds = [...new Set(rows.flatMap((r) => [r.baseBaselineId, r.resultBaselineId]).filter((x): x is string => Boolean(x)))];
  const versionIds = [...new Set(rows.map((r) => r.targetVersionId).filter((x): x is string => Boolean(x)))];
  const [bl, vs] = await Promise.all([
    baselineIds.length ? db.select({ id: specBaselines.id, label: specBaselines.label }).from(specBaselines).where(inArray(specBaselines.id, baselineIds)) : [],
    versionIds.length ? db.select({ id: specVersions.id, label: specVersions.label }).from(specVersions).where(inArray(specVersions.id, versionIds)) : [],
  ]);
  const bLabel = new Map(bl.map((b) => [b.id, b.label]));
  const vLabel = new Map(vs.map((v) => [v.id, v.label]));
  return rows.map((r) => {
    const dto: ChangeRequestDTO = {
      id: r.id,
      documentId: r.documentId,
      key: r.key,
      number: r.number,
      title: r.title,
      whatChanged: r.whatChanged,
      why: r.why,
      requestedBySource: r.requestedBySource,
      requestedByName: r.requestedByName,
      raisedByName: names.get(r.raisedBy) ?? "Unknown",
      scopeImpact: r.scopeImpact,
      scopeImpactNote: r.scopeImpactNote,
      timelineImpactDays: r.timelineImpactDays,
      timelineImpactNote: r.timelineImpactNote,
      status: r.status,
      baseBaselineLabel: r.baseBaselineId ? (bLabel.get(r.baseBaselineId) ?? null) : null,
      targetVersionLabel: r.targetVersionId ? (vLabel.get(r.targetVersionId) ?? null) : null,
      targetVersionId: r.targetVersionId,
      resultBaselineLabel: r.resultBaselineId ? (bLabel.get(r.resultBaselineId) ?? null) : null,
      diffStats: r.diffStats ?? null,
      requirementChanges: r.requirementChanges ?? [],
      decidedByName: r.decidedBy ? (names.get(r.decidedBy) ?? null) : null,
      decidedAt: iso(r.decidedAt),
      decisionNote: r.decisionNote,
      approvalRequestId: r.approvalRequestId,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
    // Manager-only price impact: the field does not exist in the DTO for anyone else.
    if (pricing) dto.priceImpactRef = r.priceImpactRef;
    return dto;
  });
}

export async function listChangeRequests(actor: Actor, documentId: string): Promise<ChangeRequestDTO[]> {
  await readableDoc(actor, documentId);
  const rows = await db.select().from(specChangeRequests).where(eq(specChangeRequests.documentId, documentId)).orderBy(desc(specChangeRequests.number));
  return toCrDtos(actor, rows);
}

async function crFor(actor: Actor, documentId: string, crId: string, conn: DbOrTx = db): Promise<{ cr: CrRow; doc: DocRow; caps: SpecCapabilities }> {
  const doc = await readableDoc(actor, documentId, conn);
  const [cr] = await conn.select().from(specChangeRequests).where(and(eq(specChangeRequests.id, crId), eq(specChangeRequests.documentId, documentId)));
  if (!cr) throw new NotFoundError("Change request not found.");
  return { cr, doc, caps: await capabilities(actor, doc, conn) };
}

/** CR detail with the structural diff it introduces (draft or submitted version vs its base baseline). */
export async function getChangeRequest(
  actor: Actor,
  documentId: string,
  crId: string,
): Promise<{ cr: ChangeRequestDTO; diff: DocDiff | null; diffLabels: { a: string; b: string } | null; caps: SpecCapabilities; boundToDraft: boolean; submitterId: string | null }> {
  const { cr, doc, caps } = await crFor(actor, documentId, crId);
  const [dto] = await toCrDtos(actor, [cr]);
  let diff: DocDiff | null = null;
  let diffLabels: { a: string; b: string } | null = null;
  const [base] = cr.baseBaselineId
    ? await db
        .select({ body: specVersions.body, label: specBaselines.label, vLabel: specVersions.label })
        .from(specBaselines)
        .innerJoin(specVersions, eq(specVersions.id, specBaselines.versionId))
        .where(eq(specBaselines.id, cr.baseBaselineId))
    : [];
  const draft = await getDraft(documentId);
  const boundToDraft = draft.changeRequestId === cr.id;
  if (base) {
    let after: Block[] | null = null;
    let afterLabel = "";
    if (cr.targetVersionId && (cr.status === "submitted" || cr.status === "approved")) {
      const [v] = await db.select({ body: specVersions.body, label: specVersions.label }).from(specVersions).where(eq(specVersions.id, cr.targetVersionId));
      after = v?.body.blocks ?? null;
      afterLabel = v?.label ?? "";
    } else if (boundToDraft) {
      after = draft.body.blocks;
      afterLabel = "Working draft";
    }
    if (after) {
      const view = (blocks: Block[]) =>
        renderAudienceView({ documentId, title: doc.title, projectName: doc.projectName, versionLabel: "", state: "", contentHash: null, blocks }, actor).blocks;
      diff = diffBlocks(view(base.body.blocks), view(after));
      diffLabels = { a: baselineVersionLabel(base.label, base.vLabel), b: afterLabel };
    }
  }
  const [req] = cr.approvalRequestId ? await db.select({ requesterId: approvalRequests.requesterId }).from(approvalRequests).where(eq(approvalRequests.id, cr.approvalRequestId)) : [];
  return { cr: dto, diff, diffLabels, caps, boundToDraft, submitterId: req?.requesterId ?? null };
}

export interface ChangeRequestInput {
  title: string;
  whatChanged: string;
  why: string;
  requestedBySource: "client" | "internal";
  requestedByName: string;
  scopeImpact: "none" | "minor" | "moderate" | "major";
  scopeImpactNote?: string;
  timelineImpactDays: number;
  timelineImpactNote?: string;
  /** Manager-only (pricing.view): record that this change affects price (amount lives in the pricing module). */
  hasPriceImpact?: boolean;
}

export async function raiseChangeRequest(actor: Actor, documentId: string, input: ChangeRequestInput): Promise<{ id: string; key: string }> {
  assertWritable(actor);
  authorize(actor, "changes.request");
  const doc = await readableDoc(actor, documentId);
  if (doc.kind === "blueprint") throw new DomainError("A Build Blueprint changes on the project's Blueprint tab: every save there is a new issued version.");
  if (!doc.currentBaselineId) throw new DomainError("Change requests start after the first baseline. Until then, edit the draft directly.");
  return db.transaction(async (tx) => {
    await tx.select({ id: specDocuments.id }).from(specDocuments).where(eq(specDocuments.id, documentId)).for("update");
    const [{ n }] = await tx.select({ n: max(specChangeRequests.number) }).from(specChangeRequests).where(eq(specChangeRequests.documentId, documentId));
    const number = (n ?? 0) + 1;
    const key = `CR-${String(number).padStart(3, "0")}`;
    const [cr] = await tx
      .insert(specChangeRequests)
      .values({
        documentId,
        number,
        key,
        title: input.title.trim(),
        whatChanged: input.whatChanged.trim(),
        why: input.why.trim(),
        requestedBySource: input.requestedBySource,
        requestedByName: input.requestedByName.trim(),
        requestedByEmployeeId: input.requestedBySource === "internal" ? actor.employeeId : null,
        raisedBy: actor.employeeId,
        scopeImpact: input.scopeImpact,
        scopeImpactNote: input.scopeImpactNote?.trim() ?? "",
        timelineImpactDays: input.timelineImpactDays,
        timelineImpactNote: input.timelineImpactNote?.trim() ?? "",
        baseBaselineId: doc.currentBaselineId,
      })
      .returning();
    if (input.hasPriceImpact && actor.permissions.has("pricing.view")) {
      await tx.update(specChangeRequests).set({ priceImpactRef: `pricing:cr:${cr.id}` }).where(eq(specChangeRequests.id, cr.id));
    }
    await drift(tx, { actor, documentId, kind: "cr_raised", changeRequestId: cr.id, summary: `${key} raised: ${cr.title} (requested by ${input.requestedBySource === "client" ? `client — ${cr.requestedByName}` : cr.requestedByName})` });
    await audit(actor, "specs.cr.raise", { type: "spec_change_request", id: cr.id }, { documentId, source: input.requestedBySource, scopeImpact: input.scopeImpact }, { tx });
    const approvers = await employeesWithPermission("changes.approve", tx, { excludeId: actor.employeeId });
    await notify(
      {
        to: [doc.createdBy, ...approvers],
        type: "specs.cr.raised",
        title: `${key} raised on ${doc.title}`,
        body: cr.title,
        href: `${specHref(doc)}/changes/${cr.id}`,
        entity: { type: "spec_document", id: doc.id },
        actorId: actor.employeeId,
      },
      tx,
    );
    return { id: cr.id, key };
  });
}

export async function updateChangeRequest(actor: Actor, documentId: string, crId: string, input: ChangeRequestInput): Promise<void> {
  assertWritable(actor);
  const { cr, caps } = await crFor(actor, documentId, crId);
  if (!["proposed", "in_progress", "rejected"].includes(cr.status)) throw new DomainError(`${cr.key} can no longer be edited.`);
  if (cr.raisedBy !== actor.employeeId && !caps.canEdit && !caps.canApproveChange) throw new ForbiddenError("You cannot edit this change request.");
  const pricing = actor.permissions.has("pricing.view");
  await db
    .update(specChangeRequests)
    .set({
      title: input.title.trim(),
      whatChanged: input.whatChanged.trim(),
      why: input.why.trim(),
      requestedBySource: input.requestedBySource,
      requestedByName: input.requestedByName.trim(),
      scopeImpact: input.scopeImpact,
      scopeImpactNote: input.scopeImpactNote?.trim() ?? "",
      timelineImpactDays: input.timelineImpactDays,
      timelineImpactNote: input.timelineImpactNote?.trim() ?? "",
      // only pricing holders can set or clear the price-impact reference
      ...(pricing ? { priceImpactRef: input.hasPriceImpact ? `pricing:cr:${cr.id}` : null } : {}),
    })
    .where(eq(specChangeRequests.id, crId));
  await audit(actor, "specs.cr.update", { type: "spec_change_request", id: crId }, { fields: Object.keys(input).filter((k) => k !== "hasPriceImpact") });
}

/** Bind the working draft to this CR so the team can edit under it. */
export async function startChangeRequest(actor: Actor, documentId: string, crId: string): Promise<void> {
  assertWritable(actor);
  const { cr, doc, caps } = await crFor(actor, documentId, crId);
  if (!caps.canEdit) throw new ForbiddenError("You cannot edit this specification.");
  if (cr.status !== "proposed") throw new DomainError(`${cr.key} is ${cr.status.replace("_", " ")}.`);
  await db.transaction(async (tx) => {
    const other = await activeCr(documentId, tx);
    if (other) throw new ConflictError(`${other.key} is already being worked on. Finish or withdraw it first.`);
    const base = await currentBaseline(doc, tx);
    if (!base) throw new DomainError("This specification has no baseline.");
    if (base.id !== cr.baseBaselineId) {
      // the baseline moved since the CR was raised: rebase it onto the current one
      await tx.update(specChangeRequests).set({ baseBaselineId: base.id }).where(eq(specChangeRequests.id, cr.id));
    }
    await resetDraftTo(tx, actor, documentId, base.version, { changeRequestId: cr.id, autoSaveNote: "Draft edits kept before starting a change request" });
    await tx.update(specChangeRequests).set({ status: "in_progress" }).where(eq(specChangeRequests.id, cr.id));
    await drift(tx, { actor, documentId, kind: "cr_started", changeRequestId: cr.id, summary: `Work started on ${cr.key} from ${base.label}` });
    await audit(actor, "specs.cr.start", { type: "spec_change_request", id: cr.id }, {}, { tx });
  });
}

/** Freeze the draft for this CR, compute the structural diff, and send it for approval. */
export async function submitChangeRequest(actor: Actor, documentId: string, crId: string): Promise<{ versionLabel: string }> {
  assertWritable(actor);
  const { cr, doc, caps } = await crFor(actor, documentId, crId);
  if (!caps.canEdit) throw new ForbiddenError("You cannot submit changes to this specification.");
  if (cr.status !== "in_progress" && cr.status !== "rejected") throw new DomainError(`${cr.key} is ${cr.status.replace("_", " ")}.`);
  return db.transaction(async (tx) => {
    const draft = await getDraft(documentId, tx);
    if (draft.changeRequestId !== cr.id) throw new DomainError(`The working draft is not bound to ${cr.key}.`);
    const base = await currentBaseline(doc, tx);
    if (!base) throw new DomainError("This specification has no baseline.");
    if (draft.contentHash === base.version.contentHash) throw new DomainError(`No changes have been made under ${cr.key} yet.`);
    const report = evaluateGates(draft.body.blocks);
    if (!report.passed) throw new GateFailure(report);
    // SPEC-12: an engine-generated specification also needs its extended readiness checks for
    // the baseline this change request would produce, not only for the first one.
    const readiness = await engineReadinessProblem(documentId, doc.kind, draft.body.blocks, { stage: "change_request", conn: tx });
    if (readiness) throw new DomainError(readiness);
    const latest = await latestVersion(documentId, tx);
    const version =
      latest && latest.contentHash === draft.contentHash && latest.state === "saved" && latest.changeRequestId === cr.id
        ? latest
        : await snapshotDraft(tx, actor, documentId, { note: `Submitted for ${cr.key}`, changeRequestId: cr.id });
    const diff = diffBlocks(base.version.body.blocks, version.body.blocks);
    const approvers = await employeesWithPermission("changes.approve", tx, { excludeId: actor.employeeId });
    if (approvers.length === 0) throw new DomainError("No one else can approve change requests. Ask an admin to grant changes.approve.");
    const req = await createApprovalRequest(tx, {
      type: CR_APPROVAL_TYPE,
      subjectType: "spec_change_request",
      subjectId: cr.id,
      requesterId: actor.employeeId,
      title: `${cr.key} on ${doc.title}: ${cr.title}`,
      summary: `${diff.requirementChanges.length} requirement change${diff.requirementChanges.length === 1 ? "" : "s"}; scope ${cr.scopeImpact}; timeline ${cr.timelineImpactDays >= 0 ? "+" : ""}${cr.timelineImpactDays} days. Approval creates the next baseline.`,
      href: `${specHref(doc)}/changes/${cr.id}`,
      data: { documentId, versionId: version.id },
      steps: [{ label: "Change approver", approverIds: approvers }],
    });
    await tx
      .update(specChangeRequests)
      .set({ status: "submitted", targetVersionId: version.id, approvalRequestId: req.id, diffStats: diff.stats, requirementChanges: diff.requirementChanges, decisionNote: null })
      .where(eq(specChangeRequests.id, cr.id));
    await drift(tx, {
      actor,
      documentId,
      kind: "cr_submitted",
      changeRequestId: cr.id,
      versionId: version.id,
      summary: `${cr.key} submitted for approval as ${version.label}`,
      stats: { ...diff.stats, requirementChanges: diff.requirementChanges.length },
    });
    await audit(actor, "specs.cr.submit", { type: "spec_change_request", id: cr.id }, { versionId: version.id }, { tx });
    return { versionLabel: version.label };
  });
}

/** approvals kernel hook: approval baselines the submitted version; rejection reopens the CR for edits. */
export async function onChangeRequestDecided(tx: DbOrTx, ctx: { request: ApprovalRequestRow; decision: ApprovalDecision; actor: Actor; comment: string | null }) {
  const [cr] = await tx.select().from(specChangeRequests).where(eq(specChangeRequests.id, ctx.request.subjectId)).for("update");
  if (!cr) throw new NotFoundError("Change request not found.");
  if (cr.status !== "submitted" || !cr.targetVersionId) throw new ConflictError(`${cr.key} is not waiting for approval.`);
  if (!ctx.actor.permissions.has("changes.approve")) throw new ForbiddenError("You cannot approve change requests.");
  const [doc] = await tx.select().from(specDocuments).where(eq(specDocuments.id, cr.documentId));
  const now = new Date();
  if (ctx.decision === "approved") {
    // Re-checked at approval: findings, review passes or the module mapping can change while the
    // request waits, and the version that becomes the baseline is what has to be ready (SPEC-12).
    const [target] = await tx.select({ body: specVersions.body }).from(specVersions).where(eq(specVersions.id, cr.targetVersionId));
    const readiness = target && doc ? await engineReadinessProblem(cr.documentId, doc.kind, target.body.blocks, { stage: "change_request", conn: tx }) : null;
    if (readiness) throw new DomainError(readiness);
    const baseline = await baselineVersionTx(tx, ctx.actor, cr.targetVersionId, { changeRequestId: cr.id });
    await tx
      .update(specChangeRequests)
      .set({ status: "approved", resultBaselineId: baseline.id, decidedBy: ctx.actor.employeeId, decidedAt: now, decisionNote: ctx.comment })
      .where(eq(specChangeRequests.id, cr.id));
    await tx.update(specDrafts).set({ changeRequestId: null, baseVersionId: cr.targetVersionId }).where(eq(specDrafts.documentId, cr.documentId));
    await drift(tx, {
      actor: ctx.actor,
      documentId: cr.documentId,
      kind: "cr_approved",
      changeRequestId: cr.id,
      baselineId: baseline.id,
      versionId: cr.targetVersionId,
      summary: `${cr.key} approved by ${ctx.actor.name}; ${baseline.label} is now in effect`,
      stats: cr.diffStats ? { ...cr.diffStats, requirementChanges: cr.requirementChanges?.length ?? 0 } : null,
    });
    const members = await tx.select({ id: specDocumentMembers.employeeId }).from(specDocumentMembers).where(eq(specDocumentMembers.documentId, cr.documentId));
    await notify(
      {
        to: [doc.createdBy, ...members.map((m) => m.id)],
        type: "specs.baseline.created",
        title: `${doc.title}: ${baseline.label} is in effect`,
        body: `${cr.key} was approved by ${ctx.actor.name}.`,
        href: specHref(doc),
        entity: { type: "spec_document", id: doc.id },
        actorId: ctx.actor.employeeId,
      },
      tx,
    );
  } else {
    await tx
      .update(specChangeRequests)
      .set({ status: "rejected", decidedBy: ctx.actor.employeeId, decidedAt: now, decisionNote: ctx.comment })
      .where(eq(specChangeRequests.id, cr.id));
    await drift(tx, { actor: ctx.actor, documentId: cr.documentId, kind: "cr_rejected", changeRequestId: cr.id, summary: `${cr.key} sent back by ${ctx.actor.name}${ctx.comment ? `: ${ctx.comment}` : ""}` });
  }
  await audit(ctx.actor, `specs.cr.${ctx.decision === "approved" ? "approve" : "reject"}`, { type: "spec_change_request", id: cr.id }, {}, { tx });
}

/** Approve or send back a submitted CR from the spec page (same kernel path as the approval inbox). */
export async function decideChangeRequest(actor: Actor, documentId: string, crId: string, input: { decision: ApprovalDecision; comment?: string | null }): Promise<void> {
  assertWritable(actor);
  authorize(actor, "changes.approve", undefined, "Only a Manager can decide change requests.");
  const { cr } = await crFor(actor, documentId, crId);
  if (cr.status !== "submitted" || !cr.approvalRequestId) throw new DomainError(`${cr.key} is not waiting for approval.`);
  await decideApproval(actor, { requestId: cr.approvalRequestId, decision: input.decision, comment: input.comment ?? null });
}

export async function onChangeRequestCancelled(tx: DbOrTx, ctx: { request: ApprovalRequestRow }) {
  // a cancelled approval (withdrawal) leaves the CR in the state the withdraw flow set
  void tx;
  void ctx;
}

export async function withdrawChangeRequest(actor: Actor, documentId: string, crId: string, reason: string): Promise<void> {
  assertWritable(actor);
  const { cr, doc, caps } = await crFor(actor, documentId, crId);
  if (!["proposed", "in_progress", "submitted", "rejected"].includes(cr.status)) throw new DomainError(`${cr.key} is already ${cr.status}.`);
  if (cr.raisedBy !== actor.employeeId && !caps.canApproveChange && !caps.canEdit) throw new ForbiddenError("You cannot withdraw this change request.");
  await db.transaction(async (tx) => {
    if (cr.status === "submitted" && cr.approvalRequestId) {
      const [req] = await tx.select({ requesterId: approvalRequests.requesterId }).from(approvalRequests).where(eq(approvalRequests.id, cr.approvalRequestId));
      await cancelApprovalRequest(tx, req?.requesterId === actor.employeeId ? actor : null, cr.approvalRequestId);
    }
    const draft = await getDraft(documentId, tx);
    if (draft.changeRequestId === cr.id) {
      const base = await currentBaseline(doc, tx);
      if (base) await resetDraftTo(tx, actor, documentId, base.version, { changeRequestId: null, autoSaveNote: `Edits made under ${cr.key} before it was withdrawn` });
    }
    await tx
      .update(specChangeRequests)
      .set({ status: "withdrawn", decidedBy: actor.employeeId, decidedAt: new Date(), decisionNote: reason.trim() || null })
      .where(eq(specChangeRequests.id, cr.id));
    await drift(tx, { actor, documentId, kind: "cr_withdrawn", changeRequestId: cr.id, summary: `${cr.key} withdrawn${reason.trim() ? `: ${reason.trim()}` : ""}` });
    await audit(actor, "specs.cr.withdraw", { type: "spec_change_request", id: cr.id }, {}, { tx });
  });
}

/** Counts for the dashboard widget. */
export async function myReviewCounts(actor: Actor): Promise<{ open: number; overdue: number }> {
  const [row] = await db
    .select({
      open: sql<number>`count(*) filter (where ${specReviewAssignments.status} in ('assigned','in_progress'))::int`,
      overdue: sql<number>`count(*) filter (where ${specReviewAssignments.status} in ('assigned','in_progress') and ${specReviewAssignments.dueAt} < now())::int`,
    })
    .from(specReviewAssignments)
    .where(eq(specReviewAssignments.reviewerId, actor.employeeId));
  return { open: row?.open ?? 0, overdue: row?.overdue ?? 0 };
}
