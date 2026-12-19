"use server";

/**
 * Module "specs" server actions. Every action is built with `defineAction` (session →
 * actor, zod input, coarse permission, read-only refusal, safe errors). Fine-grained
 * authorization (document visibility, editor role, draft lock) lives in the service.
 * Owner: SPECS.
 */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import { DomainError } from "@/platform/errors";
import * as svc from "./service";

const id = z.string().uuid();
const ref = z.union([z.literal("draft"), z.string().uuid()]);
const text = (max: number) => z.string().max(max);

export const createDocumentAction = defineAction({
  name: "specs.document.create",
  permission: "specs.edit",
  input: z.object({
    projectId: id,
    projectName: z.string().trim().min(2, "Name the project").max(200),
    clientName: text(200).optional(),
    title: z.string().trim().min(3, "Give the document a title").max(200),
    summary: text(1000).optional(),
    kind: z.enum(["srs"]).default("srs"),
    docCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^([A-Z0-9]{2,10})?$/, "2–10 letters or digits")
      .optional(),
    template: z.enum(["blank", "house"]).default("house"),
  }),
  handler: ({ actor, input }) => svc.createDocument(actor, input),
});

export const updateDocumentAction = defineAction({
  name: "specs.document.update",
  permission: "specs.read",
  input: z.object({
    documentId: id,
    title: z.string().trim().min(3).max(200).optional(),
    summary: text(1000).optional(),
    status: z.enum(["active", "archived"]).optional(),
  }),
  handler: ({ actor, input }) => svc.updateDocumentMeta(actor, input.documentId, input),
});

export const duplicateDocumentAction = defineAction({
  name: "specs.document.duplicate",
  permission: "specs.edit",
  input: z.object({ documentId: id, versionId: id, title: z.string().trim().min(3, "Give the new document a title").max(200) }),
  handler: ({ actor, input }) => svc.duplicateDocument(actor, input.documentId, input),
});

export const setMemberAction = defineAction({
  name: "specs.member.set",
  permission: "specs.read",
  input: z.object({ documentId: id, employeeId: id, role: z.enum(["editor", "viewer"]).nullable() }),
  handler: ({ actor, input }) => svc.setMember(actor, input.documentId, input),
});

export const saveDraftAction = defineAction({
  name: "specs.draft.save",
  permission: "specs.edit",
  input: z.object({ documentId: id, rev: z.number().int().positive(), blocks: z.array(z.unknown()).max(5000) }),
  handler: ({ actor, input }) => svc.saveDraft(actor, input.documentId, { rev: input.rev, blocks: input.blocks }),
});

export const saveVersionAction = defineAction({
  name: "specs.version.save",
  permission: "specs.edit",
  input: z.object({ documentId: id, note: text(500).optional() }),
  handler: ({ actor, input }) => svc.saveVersion(actor, input.documentId, { note: input.note }),
});

export const reopenVersionAction = defineAction({
  name: "specs.draft.reopen",
  permission: "specs.edit",
  input: z.object({ documentId: id, versionId: id }),
  handler: ({ actor, input }) => svc.reopenVersionAsDraft(actor, input.documentId, input.versionId),
});

export const checkBaselineAction = defineAction({
  name: "specs.baseline.check",
  permission: "specs.read",
  allowReadOnly: true,
  input: z.object({ documentId: id, ref }),
  handler: ({ actor, input }) => svc.checkBaseline(actor, input.documentId, input.ref),
});

export const baselineAction = defineAction({
  name: "specs.baseline.create",
  permission: "specs.baseline",
  input: z.object({ documentId: id, ref, note: text(500).optional() }),
  handler: ({ actor, input }) => svc.baselineDocument(actor, input.documentId, { ref: input.ref, note: input.note }),
});

export const addOpenQuestionAction = defineAction({
  name: "specs.question.add",
  permission: "specs.edit",
  input: z.object({
    documentId: id,
    text: z.string().trim().min(5, "Write the question").max(4000),
    area: text(200).optional(),
    owner: text(200).optional(),
    blocking: z.boolean(),
    whyItMatters: text(2000).optional(),
  }),
  handler: ({ actor, input }) => svc.addOpenQuestion(actor, input.documentId, input),
});

export const updateOpenQuestionAction = defineAction({
  name: "specs.question.update",
  permission: "specs.edit",
  input: z.object({
    documentId: id,
    blockId: z.string().min(8).max(64),
    status: z.enum(["open", "answered", "assumed"]),
    answer: text(4000).optional(),
    blocking: z.boolean().optional(),
    owner: text(200).optional(),
  }),
  handler: ({ actor, input }) => svc.updateOpenQuestion(actor, input.documentId, input.blockId, input),
});

export const acknowledgeAssumptionAction = defineAction({
  name: "specs.assumption.acknowledge",
  permission: "specs.edit",
  input: z.object({ documentId: id, blockId: z.string().min(8).max(64), acknowledged: z.boolean() }),
  handler: ({ actor, input }) => svc.setAssumptionAcknowledged(actor, input.documentId, input.blockId, input.acknowledged),
});

// ------------------------------------------------------------------ comments

export const addCommentAction = defineAction({
  name: "specs.comment.add",
  permission: "specs.read",
  input: z.object({
    documentId: id,
    blockId: z.string().min(1).max(64),
    body: z.string().trim().min(1, "Write a comment").max(8000),
    quote: text(1000).optional(),
    threadId: id.nullable().optional(),
    viewingLabel: text(60),
  }),
  handler: ({ actor, input }) => svc.addComment(actor, input.documentId, input),
});

export const resolveThreadAction = defineAction({
  name: "specs.comment.resolve",
  permission: "specs.read",
  input: z.object({ documentId: id, threadId: id, resolved: z.boolean(), viewingLabel: text(60) }),
  handler: ({ actor, input }) => svc.setThreadResolved(actor, input.documentId, input.threadId, input.resolved, input.viewingLabel),
});

export const editCommentAction = defineAction({
  name: "specs.comment.edit",
  permission: "specs.read",
  input: z.object({ documentId: id, commentId: id, body: z.string().trim().min(1).max(8000) }),
  handler: ({ actor, input }) => svc.editComment(actor, input.documentId, input.commentId, input.body),
});

export const deleteCommentAction = defineAction({
  name: "specs.comment.delete",
  permission: "specs.read",
  input: z.object({ documentId: id, commentId: id }),
  handler: ({ actor, input }) => svc.deleteComment(actor, input.documentId, input.commentId),
});

// ------------------------------------------------------------------ images

export const uploadImageAction = defineAction({
  name: "specs.image.upload",
  permission: "specs.edit",
  input: z.instanceof(FormData),
  handler: async ({ actor, input }) => {
    const documentId = id.parse(input.get("documentId"));
    const file = await fileFromFormData(input);
    if (!file) throw new DomainError("Choose an image to upload.");
    return svc.uploadImage(actor, documentId, file);
  },
});

// ------------------------------------------------------------------ reviews

export const assignReviewAction = defineAction({
  name: "specs.review.assign",
  permission: "specs.baseline",
  input: z.object({
    documentId: id,
    ref,
    reviewerIds: z.array(id).min(1, "Choose at least one reviewer").max(20),
    dueAt: z.coerce.date(),
    instructions: text(2000).optional(),
  }),
  handler: ({ actor, input }) => svc.assignReview(actor, input.documentId, input),
});

export const saveReviewMarkAction = defineAction({
  name: "specs.review.mark",
  permission: "specs.review",
  input: z.object({
    assignmentId: id,
    sectionBlockId: z.string().min(1).max(64),
    status: z.enum(["ok", "issue"]),
    requirementFit: z.boolean().nullable().optional(),
    feasible: z.boolean().nullable().optional(),
    note: text(4000).optional(),
  }),
  handler: ({ actor, input }) => svc.saveReviewMark(actor, input.assignmentId, input),
});

export const submitReviewAction = defineAction({
  name: "specs.review.submit",
  permission: "specs.review",
  input: z.object({ assignmentId: id, verdict: z.enum(["approved", "changes_requested"]), summary: text(4000) }),
  handler: ({ actor, input }) => svc.submitReview(actor, input.assignmentId, input),
});

export const cancelReviewAction = defineAction({
  name: "specs.review.cancel",
  permission: "specs.baseline",
  input: z.object({ assignmentId: id }),
  handler: ({ actor, input }) => svc.cancelReview(actor, input.assignmentId),
});

// ------------------------------------------------------------------ change requests

const crInput = z.object({
  title: z.string().trim().min(5, "Summarize the change in a few words").max(200),
  whatChanged: z.string().trim().min(10, "Describe what changes").max(8000),
  why: z.string().trim().min(5, "Say why it is needed").max(4000),
  requestedBySource: z.enum(["client", "internal"]),
  requestedByName: z.string().trim().min(2, "Who asked for it?").max(200),
  scopeImpact: z.enum(["none", "minor", "moderate", "major"]),
  scopeImpactNote: text(2000).optional(),
  timelineImpactDays: z.coerce.number().int().min(-365).max(365),
  timelineImpactNote: text(2000).optional(),
  hasPriceImpact: z.boolean().optional(),
});

export const raiseChangeRequestAction = defineAction({
  name: "specs.cr.raise",
  permission: "changes.request",
  input: crInput.extend({ documentId: id }),
  handler: ({ actor, input }) => svc.raiseChangeRequest(actor, input.documentId, input),
});

export const updateChangeRequestAction = defineAction({
  name: "specs.cr.update",
  permission: ["changes.request", "specs.edit"],
  input: crInput.extend({ documentId: id, crId: id }),
  handler: ({ actor, input }) => svc.updateChangeRequest(actor, input.documentId, input.crId, input),
});

export const startChangeRequestAction = defineAction({
  name: "specs.cr.start",
  permission: "specs.edit",
  input: z.object({ documentId: id, crId: id }),
  handler: ({ actor, input }) => svc.startChangeRequest(actor, input.documentId, input.crId),
});

export const submitChangeRequestAction = defineAction({
  name: "specs.cr.submit",
  permission: "specs.edit",
  input: z.object({ documentId: id, crId: id }),
  handler: ({ actor, input }) => svc.submitChangeRequest(actor, input.documentId, input.crId),
});

export const decideChangeRequestAction = defineAction({
  name: "specs.cr.decide",
  permission: "changes.approve",
  input: z.object({ documentId: id, crId: id, decision: z.enum(["approved", "rejected"]), comment: text(2000).optional() }),
  handler: ({ actor, input }) => svc.decideChangeRequest(actor, input.documentId, input.crId, input),
});

export const withdrawChangeRequestAction = defineAction({
  name: "specs.cr.withdraw",
  permission: ["changes.request", "specs.edit", "changes.approve"],
  input: z.object({ documentId: id, crId: id, reason: text(1000) }),
  handler: ({ actor, input }) => svc.withdrawChangeRequest(actor, input.documentId, input.crId, input.reason),
});
