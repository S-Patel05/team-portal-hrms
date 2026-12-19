"use server";

/**
 * Module "eod" server actions (defineAction: auth + zod + coarse permission + read-only
 * guard). Row-level rules are enforced in the service. Owner: WORK.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";
import { eodCommentSchema, resolveBlockerSchema, saveReportSchema } from "./validation";

function refresh(reportId?: string) {
  revalidatePath("/eod");
  revalidatePath("/eod/team");
  revalidatePath("/dashboard");
  if (reportId) revalidatePath(`/eod/reports/${reportId}`);
}

export const saveEodReport = defineAction({
  name: "eod.save",
  input: saveReportSchema,
  permission: "eod.self",
  handler: async ({ actor, input }) => {
    const r = await svc.saveReport(actor, input);
    refresh(r.id);
    return r;
  },
});

export const reviewEodReport = defineAction({
  name: "eod.review",
  input: z.object({ id: z.string().uuid() }),
  permission: "eod.team.read",
  handler: async ({ actor, input }) => {
    await svc.markReviewed(actor, input.id);
    refresh(input.id);
    return { id: input.id };
  },
});

export const commentOnEodReport = defineAction({
  name: "eod.comment",
  input: eodCommentSchema,
  permission: ["eod.self", "eod.team.read"],
  handler: async ({ actor, input }) => {
    const r = await svc.addReportComment(actor, input);
    refresh(input.reportId);
    return r;
  },
});

export const resolveEodBlocker = defineAction({
  name: "eod.blocker.resolve",
  input: resolveBlockerSchema,
  permission: ["eod.self", "eod.team.read"],
  handler: async ({ actor, input }) => {
    await svc.resolveBlocker(actor, input);
    refresh();
    return { id: input.itemId };
  },
});
