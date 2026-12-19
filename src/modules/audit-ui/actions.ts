"use server";

/** Audit log viewer actions (RBAC-05), owner PEOPLE. */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { auditFilterSchema, exportAuditCsv, queryAuditLog } from "./service";

export const queryAuditLogAction = defineAction({
  name: "audit.query",
  input: z.object({ filters: auditFilterSchema, cursor: z.string().max(200).nullable().optional() }),
  permission: "audit.read",
  allowReadOnly: true,
  handler: ({ actor, input }) => queryAuditLog(actor, input.filters, { cursor: input.cursor }),
});

export const exportAuditCsvAction = defineAction({
  name: "audit.export",
  input: z.object({ filters: auditFilterSchema }),
  permission: "audit.read",
  handler: ({ actor, input }) => exportAuditCsv(actor, input.filters),
});
