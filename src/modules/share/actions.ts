"use server";

/**
 * Module "share" server actions. Owner: EXPORTS.
 * Internal (signed-in, share.manage): create / revoke / activity.
 * Public (no session, token-bearer, rate-limited): email code + acknowledgement.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";
import { acknowledgeShare, requestAcknowledgementCode, type PublicResult } from "./public";

const id = z.string().uuid();

export const createShareLinkAction = defineAction({
  name: "share.create",
  permission: "share.manage",
  input: z.object({
    projectId: id,
    documentId: id,
    versionId: id,
    audience: z.enum(["client", "client_priced"]),
    expiresInDays: z.number().int().min(1).max(180),
    label: z.string().max(120).optional(),
    recipientName: z.string().max(120).optional(),
    recipientEmail: z.union([z.literal(""), z.string().email("Enter a valid email address.")]).optional(),
    requireEmailCode: z.boolean().optional(),
    includePdf: z.boolean().optional(),
    demoId: id.nullable().optional(),
    acknowledgePriceWarnings: z.boolean().optional(),
  }),
  handler: async ({ actor, input }) => {
    const { projectId, ...rest } = input;
    const out = await svc.createShareLink(actor, rest);
    revalidatePath(`/projects/${projectId}/exports`);
    return out;
  },
});

export const revokeShareLinkAction = defineAction({
  name: "share.revoke",
  permission: "share.manage",
  input: z.object({ projectId: id, linkId: id, reason: z.string().max(300) }),
  handler: async ({ actor, input }) => {
    await svc.revokeShareLink(actor, input.linkId, input.reason);
    revalidatePath(`/projects/${input.projectId}/exports`);
    return { ok: true };
  },
});

export const shareActivityAction = defineAction({
  name: "share.activity",
  permission: "share.manage",
  allowReadOnly: true,
  input: z.object({ linkId: id }),
  handler: ({ actor, input }) => svc.shareLinkActivity(actor, input.linkId),
});

// ------------------------------------------------------------------ public (client, no account)

export async function requestShareCodeAction(input: { token: string; name: string; email: string }): Promise<PublicResult> {
  return requestAcknowledgementCode(input);
}

export async function acknowledgeShareAction(input: { token: string; name: string; title: string; email: string; code?: string; confirm: boolean }): Promise<PublicResult> {
  const res = await acknowledgeShare(input);
  if (res.ok) revalidatePath(`/share/${input.token}`);
  return res;
}
