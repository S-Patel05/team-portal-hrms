"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";

/**
 * Connected-system actions (ENG-04, AIP-05). Credentials are accepted write-only and never
 * echoed back: every action returns ids or masked views only. Owner: ENGINE.
 */

const uuid = z.string().uuid();
const hosts = z
  .string()
  .max(1000)
  .optional()
  .nullable()
  .transform((v) => (v ? v.split(/[\s,]+/).filter(Boolean) : []));
/** For updates: absent means "leave unchanged". */
const hostsUpdate = z
  .string()
  .max(1000)
  .optional()
  .transform((v) => (v === undefined ? undefined : v.split(/[\s,]+/).filter(Boolean)));

export const createConnectorAction = defineAction({
  name: "connector.create",
  permission: "projects.manage",
  input: z.object({
    projectId: uuid,
    name: z.string().trim().min(1, "Required").max(120),
    baseUrl: z.string().trim().min(1, "Required").max(500),
    specPath: z.string().trim().max(500).optional().nullable(),
    authType: z.enum(["none", "bearer", "header", "query"]),
    authName: z.string().trim().max(60).optional().nullable(),
    credential: z.string().max(4000).optional().nullable(),
    allowedHosts: hosts,
    callBudget: z.coerce.number().int().min(1).max(40).optional(),
  }),
  handler: async ({ actor, input }) => {
    const { projectId, ...rest } = input;
    const row = await svc.createConnector(actor, projectId, rest);
    revalidatePath(`/projects/${projectId}/connectors`);
    return { id: row.id };
  },
});

export const updateConnectorAction = defineAction({
  name: "connector.update",
  permission: "projects.manage",
  input: z.object({
    connectorId: uuid,
    projectId: uuid,
    name: z.string().trim().max(120).optional(),
    specPath: z.string().trim().max(500).optional().nullable(),
    allowedHosts: hostsUpdate,
    callBudget: z.coerce.number().int().min(1).max(40).optional(),
    status: z.enum(["active", "disabled"]).optional(),
  }),
  handler: async ({ actor, input }) => {
    const { connectorId, projectId, ...rest } = input;
    await svc.updateConnector(actor, connectorId, rest);
    revalidatePath(`/projects/${projectId}/connectors`);
    return { ok: true };
  },
});

export const setConnectorCredentialAction = defineAction({
  name: "connector.credential.set",
  permission: "projects.manage",
  input: z.object({ connectorId: uuid, projectId: uuid, credential: z.string().min(8, "Paste the full credential").max(4000) }),
  handler: async ({ actor, input }) => {
    await svc.setConnectorCredential(actor, input.connectorId, input.credential);
    revalidatePath(`/projects/${input.projectId}/connectors`);
    return { ok: true };
  },
});

export const revokeConnectorCredentialAction = defineAction({
  name: "connector.credential.revoke",
  permission: "projects.manage",
  input: z.object({ connectorId: uuid, projectId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.revokeConnectorCredential(actor, input.connectorId);
    revalidatePath(`/projects/${input.projectId}/connectors`);
    return { ok: true };
  },
});

export const startProbeAction = defineAction({
  name: "connector.probe",
  permission: "projects.manage",
  input: z.object({ connectorId: uuid, projectId: uuid }),
  handler: async ({ actor, input }) => {
    const res = await svc.startProbe(actor, input.connectorId);
    revalidatePath(`/projects/${input.projectId}/connectors`);
    return res;
  },
});
