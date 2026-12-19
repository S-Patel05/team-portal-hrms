"use server";

/**
 * Module "generation" server actions (auth + zod + coarse permission via `defineAction`;
 * project-level and document-level checks happen in the service). Owner: GENERATION.
 */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";

const id = z.string().uuid();

export const startElicitationAction = defineAction({
  name: "generation.elicitation.start",
  input: z.object({ projectId: id }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.startElicitation(actor, input.projectId),
});

export const answerQuestionAction = defineAction({
  name: "generation.question.answer",
  input: z.object({
    questionId: id,
    answer: z.string().max(4000),
    answeredByKind: z.enum(["client", "team"]),
    answeredByName: z.string().max(120).default(""),
    answeredByEmployeeId: id.nullish(),
    channel: z.string().max(200).default(""),
  }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.answerQuestion(actor, input.questionId, input),
});

export const assumeQuestionAction = defineAction({
  name: "generation.question.assume",
  input: z.object({ questionId: id, assumption: z.string().max(2000) }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.assumeQuestion(actor, input.questionId, input.assumption),
});

export const dismissQuestionAction = defineAction({
  name: "generation.question.dismiss",
  input: z.object({ questionId: id, reason: z.string().max(500) }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.dismissQuestion(actor, input.questionId, input.reason),
});

export const reopenQuestionAction = defineAction({
  name: "generation.question.reopen",
  input: z.object({ questionId: id }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.reopenQuestion(actor, input.questionId),
});

export const addQuestionAction = defineAction({
  name: "generation.question.add",
  input: z.object({
    projectId: id,
    text: z.string().max(1000),
    area: z.string().max(40),
    blocking: z.boolean(),
    whyItMatters: z.string().max(500).default(""),
    defaultAssumption: z.string().max(500).default(""),
  }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.addQuestion(actor, input.projectId, input),
});

export const confirmModulesAction = defineAction({
  name: "generation.modules.confirm",
  input: z.object({
    projectId: id,
    modules: z
      .array(z.object({ code: z.string().max(10), name: z.string().max(120), classification: z.enum(["keep", "connect", "automate", "build"]), purpose: z.string().max(600).default("") }))
      .max(20),
  }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.confirmModules(actor, input.projectId, input.modules),
});

export const saveTeamNotesAction = defineAction({
  name: "generation.notes.update",
  input: z.object({ projectId: id, notes: z.string().max(4000) }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.saveTeamNotes(actor, input.projectId, input.notes),
});

export const startBlueprintAction = defineAction({
  name: "generation.blueprint.start",
  input: z.object({ projectId: id }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.startBlueprint(actor, input.projectId),
});

export const saveBlueprintAction = defineAction({
  name: "generation.blueprint.edit",
  input: z.object({ projectId: id, data: z.unknown(), note: z.string().max(300).default("") }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.saveBlueprintEdit(actor, input.projectId, input.data, input.note),
});

/** ENG-10: issue the latest Blueprint into its document when it predates Blueprint documents (one-time, for export/share). */
export const prepareBlueprintExportAction = defineAction({
  name: "generation.blueprint.prepare_export",
  input: z.object({ projectId: id }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.prepareBlueprintExport(actor, input.projectId),
});

export const startSpecAction = defineAction({
  name: "generation.spec.start",
  input: z.object({ projectId: id, override: z.boolean().default(false) }),
  permission: ["engine.run"],
  handler: ({ actor, input }) => svc.startSpecGeneration(actor, input.projectId, { override: input.override }),
});

export const startReviewAction = defineAction({
  name: "generation.review.start",
  input: z.object({ projectId: id, documentId: id }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.startReview(actor, input.projectId, input.documentId),
});

export const setFindingStatusAction = defineAction({
  name: "generation.finding.status",
  input: z.object({ findingId: id, status: z.enum(["open", "resolved", "dismissed"]), note: z.string().max(1000).optional() }),
  permission: "engine.run",
  handler: ({ actor, input }) => svc.setFindingStatus(actor, input.findingId, input),
});

export const findingToQuestionAction = defineAction({
  name: "generation.finding.to_question",
  input: z.object({ findingId: id, text: z.string().max(2000), blocking: z.boolean() }),
  permission: ["engine.run"],
  handler: ({ actor, input }) => svc.findingToQuestion(actor, input.findingId, input),
});

export const requestRewriteAction = defineAction({
  name: "generation.rewrite.request",
  input: z.object({ projectId: id, documentId: id, headingId: z.string().min(8).max(64), instruction: z.string().max(2000) }),
  permission: ["engine.run"],
  handler: ({ actor, input }) => svc.requestRewrite(actor, input.projectId, input.documentId, input),
});

export const acceptSuggestionAction = defineAction({
  name: "generation.rewrite.accept",
  input: z.object({ suggestionId: id, overrides: z.array(z.string().max(64)).max(500).default([]) }),
  permission: ["specs.edit"],
  handler: ({ actor, input }) => svc.acceptSuggestion(actor, input.suggestionId, input.overrides),
});

export const rejectSuggestionAction = defineAction({
  name: "generation.rewrite.reject",
  input: z.object({ suggestionId: id }),
  permission: ["engine.run"],
  handler: ({ actor, input }) => svc.rejectSuggestion(actor, input.suggestionId),
});
