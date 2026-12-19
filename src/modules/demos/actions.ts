"use server";

/** Module "demos" server actions (DEMO-01..03). Owner: EXPORTS. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";

const id = z.string().uuid();

export const requestDemosAction = defineAction({
  name: "demos.request",
  permission: "exports.create",
  input: z.object({
    projectId: id,
    documentId: id,
    versionId: id,
    tiers: z
      // names are validated by the service (required, 40 characters at most; no word list)
      .array(z.object({ key: z.string().min(1).max(32), name: z.string().trim().min(1, "Name every tier.").max(60), moduleIds: z.array(z.string().max(64)).max(40) }))
      .min(1)
      .max(4),
  }),
  handler: async ({ actor, input }) => {
    const out = await svc.requestDemos(actor, { documentId: input.documentId, versionId: input.versionId, tiers: input.tiers });
    revalidatePath(`/projects/${input.projectId}/exports`);
    return out;
  },
});

/** One demo per option of a proposal (DEMO-01 via PROP-01). */
export const requestProposalDemosAction = defineAction({
  name: "demos.request_proposal",
  permission: "exports.create",
  input: z.object({ projectId: id, proposalId: id, tierIds: z.array(id).max(3).optional() }),
  handler: async ({ actor, input }) => {
    const out = await svc.requestDemosForProposal(actor, { proposalId: input.proposalId, tierIds: input.tierIds });
    revalidatePath(`/projects/${input.projectId}/proposals/${input.proposalId}`);
    revalidatePath(`/projects/${input.projectId}/exports`);
    return out;
  },
});

export const regenerateDemoAction = defineAction({
  name: "demos.regenerate",
  permission: "exports.create",
  input: z.object({ projectId: id, demoId: id, useCurrentBaseline: z.boolean().optional() }),
  handler: async ({ actor, input }) => {
    const out = await svc.regenerateDemo(actor, input.demoId, { useCurrentBaseline: input.useCurrentBaseline });
    revalidatePath(`/projects/${input.projectId}/exports`);
    return out;
  },
});

/** Mint the sandboxed demo-origin URL on demand (expires in 30 minutes). */
export const demoViewerUrlAction = defineAction({
  name: "demos.view",
  permission: "exports.create",
  allowReadOnly: true,
  input: z.object({ demoId: id }),
  handler: ({ actor, input }) => svc.demoViewerUrl(actor, input.demoId),
});

export const demoStatusAction = defineAction({
  name: "demos.status",
  permission: "exports.create",
  allowReadOnly: true,
  input: z.object({ demoIds: z.array(id).max(20) }),
  handler: async ({ actor, input }) => {
    const out: { id: string; status: string }[] = [];
    for (const d of input.demoIds) {
      const dto = await svc.getDemo(actor, d).catch(() => null);
      if (dto) out.push({ id: dto.id, status: dto.status });
    }
    return out;
  },
});
