"use server";

/** Approvals inbox + delegation actions (PLAT-03/04), owner PEOPLE. Authorization lives in the kernel. */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";

const id = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

export const getRequestDetailAction = defineAction({
  name: "approval.detail",
  input: z.object({ requestId: id }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.getRequestDetail(actor, input.requestId),
});

export const decideApprovalAction = defineAction({
  name: "approval.decide",
  input: z.object({ requestId: id, decision: z.enum(["approved", "rejected"]), comment: z.string().trim().max(1000).nullable().optional() }),
  handler: ({ actor, input }) => svc.decide(actor, input),
});

export const cancelApprovalAction = defineAction({
  name: "approval.cancel",
  input: z.object({ requestId: id }),
  handler: async ({ actor, input }) => {
    await svc.cancelMyRequest(actor, input.requestId);
    return { ok: true };
  },
});

export const createDelegationAction = defineAction({
  name: "approval.delegation.create",
  input: z
    .object({
      delegateId: id,
      startsOn: isoDate,
      endsOn: isoDate,
      types: z.array(z.string().max(80)).max(50).nullable().optional(),
      reason: z.string().trim().max(300).optional(),
    })
    .refine((v) => v.endsOn >= v.startsOn, { message: "End date must be on or after the start date", path: ["endsOn"] }),
  handler: async ({ actor, input }) => {
    const row = await svc.delegate(actor, input);
    return { id: row.id, notCovered: row.notCovered };
  },
});

/** D2: an approver switches "Seen" receipts on or off for themselves. */
export const setSeenSharingAction = defineAction({
  name: "approval.seen.setting",
  input: z.object({ shareSeen: z.boolean() }),
  handler: ({ actor, input }) => svc.updateSeenSetting(actor, input.shareSeen),
});

export const revokeDelegationAction = defineAction({
  name: "approval.delegation.revoke",
  input: z.object({ delegationId: id }),
  handler: async ({ actor, input }) => {
    await svc.revoke(actor, input.delegationId);
    return { ok: true };
  },
});
