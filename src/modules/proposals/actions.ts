"use server";

/**
 * Module "proposals" server actions (defineAction: auth + zod + permission + read-only
 * guard). Fine-grained checks live in the service. Outputs are money-free. Owner: PROPOSALS.
 */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";
import { docKindSchema, namingPresetSchema, narrativeSchema, optionNameSchema, phaseSchema, versionsModeSchema } from "./model";

const uuid = z.string().uuid();
const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .nullable();

export const createProposalAction = defineAction({
  name: "proposals.create",
  permission: "proposals.manage",
  input: z.object({
    projectId: uuid,
    specDocumentId: uuid,
    title: z.string().trim().max(200).optional().nullable(),
    docKind: docKindSchema.optional(),
    versionsMode: versionsModeSchema.optional(),
    versionCount: z.union([z.literal(2), z.literal(3)]).optional(),
    /** Legacy alias of versionCount. */
    tierCount: z.union([z.literal(2), z.literal(3)]).optional(),
    includePricing: z.boolean().optional(),
    namingPreset: namingPresetSchema.optional(),
  }),
  handler: ({ actor, input }) => svc.createProposal(actor, input),
});

export const updateDocumentSetupAction = defineAction({
  name: "proposals.setup.update",
  permission: "proposals.manage",
  input: z.object({
    proposalId: uuid,
    docKind: docKindSchema,
    versionsMode: versionsModeSchema,
    versionCount: z.union([z.literal(2), z.literal(3)]).optional(),
    includePricing: z.boolean(),
    namingPreset: namingPresetSchema,
    applyNames: z.boolean().optional(),
    /** Names accepted from a preview ("Use these names"), applied exactly. */
    names: z.array(z.object({ name: optionNameSchema, subtitle: z.string().max(160) })).min(1).max(3).optional(),
  }),
  handler: async ({ actor, input }) => {
    const { proposalId, ...rest } = input;
    const r = await svc.updateDocumentSetup(actor, proposalId, rest);
    return { ok: true, removed: r.removed, added: r.added, reference: r.reference, textOutOfDate: r.textOutOfDate };
  },
});

export const previewVersionNamesAction = defineAction({
  name: "proposals.names.preview",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid, preset: namingPresetSchema }),
  handler: async ({ actor, input }) => ({ names: await svc.previewVersionNames(actor, input.proposalId, input.preset) }),
});

/** Ask the worker for AI-suggested names (outcome-based preset). Poll with `versionNamesRunAction`. */
export const requestVersionNamesAction = defineAction({
  name: "proposals.names.request",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid }),
  handler: ({ actor, input }) => svc.requestVersionNames(actor, input.proposalId, { apply: false }),
});

export const versionNamesRunAction = defineAction({
  name: "proposals.names.run",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid, runId: uuid }),
  handler: ({ actor, input }) => svc.versionNamesRun(actor, input.proposalId, input.runId),
});

export const updateProposalMetaAction = defineAction({
  name: "proposals.update",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid, title: z.string().trim().min(1, "Give the document a title").max(200), validUntil: dateStr, recommendedTierId: uuid.nullable() }),
  handler: async ({ actor, input }) => {
    await svc.updateProposalMeta(actor, input.proposalId, input);
    return { ok: true };
  },
});

export const updateTierAction = defineAction({
  name: "proposals.tier.update",
  permission: "proposals.manage",
  input: z.object({
    tierId: uuid,
    name: optionNameSchema,
    tagline: z.string().max(160),
    summary: z.string().max(1200),
    phases: z.array(phaseSchema).min(1, "Add at least one phase").max(12),
    deliverables: z.array(z.string().max(240)).max(20),
    overheadTenths: z.number().int().min(0).max(100_000),
    overheadNote: z.string().max(400),
  }),
  handler: async ({ actor, input }) => {
    const r = await svc.updateTier(actor, input.tierId, input);
    return { ok: true, hint: r.hint };
  },
});

export const addTierAction = defineAction({
  name: "proposals.tier.add",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid }),
  handler: ({ actor, input }) => svc.addTier(actor, input.proposalId),
});

export const removeTierAction = defineAction({
  name: "proposals.tier.remove",
  permission: "proposals.manage",
  input: z.object({ tierId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.removeTier(actor, input.tierId);
    return { ok: true };
  },
});

export const setTierScopeAction = defineAction({
  name: "proposals.tier.scope",
  permission: "proposals.manage",
  input: z.object({ tierId: uuid, blockIds: z.array(z.string().min(1).max(64)).max(2000), include: z.boolean() }),
  handler: ({ actor, input }) => svc.setTierScope(actor, input.tierId, input),
});

export const setEstimatesAction = defineAction({
  name: "proposals.estimates",
  permission: "proposals.manage",
  input: z.object({
    proposalId: uuid,
    entries: z
      .array(z.object({ blockId: z.string().min(1).max(64), effortTenths: z.number().int().min(0).max(100_000).nullable(), note: z.string().max(400).optional() }))
      .min(1)
      .max(2000),
  }),
  handler: async ({ actor, input }) => {
    await svc.setEstimates(actor, input.proposalId, input.entries);
    return { ok: true };
  },
});

export const applyOverheadAction = defineAction({
  name: "proposals.overhead.apply",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.applySuggestedOverhead(actor, input.proposalId);
    return { ok: true };
  },
});

export const repinBaselineAction = defineAction({
  name: "proposals.repin",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid }),
  handler: ({ actor, input }) => svc.repinBaseline(actor, input.proposalId),
});

export const saveNarrativeAction = defineAction({
  name: "proposals.narrative.save",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid, baseVersionNo: z.number().int().min(1).nullable(), sections: narrativeSchema, note: z.string().max(300).optional() }),
  handler: ({ actor, input }) => svc.saveNarrative(actor, input.proposalId, input),
});

export const requestDraftAction = defineAction({
  name: "proposals.draft.request",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid }),
  handler: ({ actor, input }) => svc.requestDraft(actor, input.proposalId),
});

export const assignReviewersAction = defineAction({
  name: "proposals.review.assign",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid, reviewerIds: z.array(uuid).min(1, "Choose at least one reviewer").max(10), dueAt: z.string().datetime({ offset: true }), instructions: z.string().max(2000).optional() }),
  handler: ({ actor, input }) => svc.assignReviewers(actor, input.proposalId, { reviewerIds: input.reviewerIds, dueAt: new Date(input.dueAt), instructions: input.instructions }),
});

export const cancelReviewAction = defineAction({
  name: "proposals.review.cancel",
  permission: "proposals.manage",
  input: z.object({ reviewId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.cancelReview(actor, input.reviewId);
    return { ok: true };
  },
});

export const submitReviewAction = defineAction({
  name: "proposals.review.submit",
  permission: "proposals.read",
  input: z.object({
    reviewId: uuid,
    verdict: z.enum(["approved", "changes_requested"]),
    summary: z.string().max(4000),
    tierFeedback: z
      .array(z.object({ tierId: uuid, effortOk: z.boolean().nullable(), timelineOk: z.boolean().nullable(), note: z.string().max(2000) }))
      .max(3),
  }),
  handler: async ({ actor, input }) => {
    await svc.submitReview(actor, input.reviewId, input);
    return { ok: true };
  },
});

const statusInput = z.object({ proposalId: uuid });

export const markReadyAction = defineAction({
  name: "proposals.ready",
  permission: "proposals.manage",
  input: statusInput,
  handler: async ({ actor, input }) => {
    const r = await svc.markReady(actor, input.proposalId);
    return { ok: true, documentLabel: r.clientDocument?.label ?? null, issueError: r.issueError };
  },
});

/** Issue (or re-issue) the client document of an agreed proposal. Money-free output. */
export const prepareClientDocumentAction = defineAction({
  name: "proposals.client_document",
  permission: "proposals.manage",
  input: statusInput,
  handler: async ({ actor, input }) => {
    const d = await svc.prepareClientDocument(actor, input.proposalId);
    return { documentId: d.documentId, versionId: d.versionId, label: d.label, documentNumber: d.documentNumber, changed: d.changed };
  },
});

export const reopenDraftAction = defineAction({
  name: "proposals.reopen",
  permission: "proposals.manage",
  input: statusInput,
  handler: async ({ actor, input }) => {
    await svc.reopenDraft(actor, input.proposalId);
    return { ok: true };
  },
});

export const markSentAction = defineAction({
  name: "proposals.sent",
  permission: "proposals.manage",
  input: statusInput,
  handler: async ({ actor, input }) => {
    const r = await svc.markSent(actor, input.proposalId);
    return { ok: true, documentLabel: r.clientDocument.label };
  },
});

export const recordDecisionAction = defineAction({
  name: "proposals.decision",
  permission: "proposals.manage",
  input: z.object({ proposalId: uuid, decision: z.enum(["accepted", "declined"]), tierId: uuid.nullable(), note: z.string().max(2000) }),
  handler: async ({ actor, input }) => {
    await svc.recordDecision(actor, input.proposalId, input);
    return { ok: true };
  },
});

export const archiveProposalAction = defineAction({
  name: "proposals.archive",
  permission: "proposals.manage",
  input: statusInput,
  handler: async ({ actor, input }) => {
    await svc.archiveProposal(actor, input.proposalId);
    return { ok: true };
  },
});
