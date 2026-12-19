"use server";

/** Module "exports" server actions (DOC-02/03/06, PROP-06). Owner: EXPORTS. */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";

const id = z.string().uuid();

export const requestExportAction = defineAction({
  name: "exports.request",
  permission: "exports.create",
  input: z.object({
    documentId: id,
    versionRef: z.union([z.literal("draft"), id]),
    format: z.enum(["pdf", "docx"]),
    audience: z.enum(["internal", "manager", "client", "client_priced"]),
  }),
  handler: ({ actor, input }) => svc.requestExport(actor, input),
});

/** Mint a 60-second download URL on click (never during render). */
export const exportDownloadAction = defineAction({
  name: "exports.download",
  permission: "exports.create",
  input: z.object({ artifactId: id }),
  handler: ({ actor, input }) => svc.exportDownloadUrl(actor, input.artifactId),
});

export const retryExportAction = defineAction({
  name: "exports.retry",
  permission: "exports.create",
  input: z.object({ artifactId: id }),
  handler: ({ actor, input }) => svc.retryExport(actor, input.artifactId),
});

/** Poll statuses of in-flight renders (the list refreshes when they settle). */
export const exportStatusAction = defineAction({
  name: "exports.status",
  permission: "exports.create",
  allowReadOnly: true,
  input: z.object({ artifactIds: z.array(id).max(50) }),
  handler: async ({ actor, input }) => {
    const out: { id: string; status: string }[] = [];
    for (const a of input.artifactIds) {
      const dto = await svc.getExport(actor, a).catch(() => null);
      if (dto) out.push({ id: dto.id, status: dto.status });
    }
    return out;
  },
});
