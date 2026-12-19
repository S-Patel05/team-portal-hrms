"use server";

/**
 * Module "org" server actions (owner: PEOPLE). Coarse permission gates here; every
 * fine-grained rule (self vs. others, escalation guards, scopes) lives in the service.
 */
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import { DomainError } from "@/platform/errors";
import { PERMISSIONS, ROLES } from "@/platform/authz/permissions";
import {
  createEmployeeSchema,
  employeeRecordSchema,
  payoutSchema,
  profileFieldsSchema,
  REQUESTABLE_FIELD_KEYS,
  workScheduleSchema,
} from "./fields";
import * as svc from "./service";
import { assetSchema, documentMetaSchema } from "./services/documents";
import { templateItemSchema, templateSchema } from "./services/checklists";
import { teamSchema, teamTypeSchema } from "./services/teams";

const id = z.string().uuid();

// ------------------------------------------------------------------ people (ORG-01)

export const createEmployeeAction = defineAction({
  name: "employee.create",
  input: createEmployeeSchema,
  permission: "people.manage",
  handler: ({ actor, input }) => svc.createEmployee(actor, input),
});

export const updateEmployeeAction = defineAction({
  name: "employee.update",
  input: z.object({ employeeId: id, data: employeeRecordSchema }),
  permission: "people.manage",
  handler: ({ actor, input }) => svc.updateEmployee(actor, input.employeeId, input.data),
});

export const updateScheduleAction = defineAction({
  name: "employee.schedule.update",
  input: z.object({ employeeId: id, data: workScheduleSchema }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.updateWorkSchedule(actor, input.employeeId, input.data);
    return { ok: true };
  },
});

export const deactivateEmployeeAction = defineAction({
  name: "employee.deactivate",
  input: z.object({ employeeId: id, reason: z.string().trim().min(3, "Say why access is being removed").max(300) }),
  permission: "people.manage",
  handler: ({ actor, input }) => svc.deactivatePerson(actor, input.employeeId, input.reason),
});

export const reactivateEmployeeAction = defineAction({
  name: "employee.reactivate",
  input: z.object({ employeeId: id }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.reactivatePerson(actor, input.employeeId);
    return { ok: true };
  },
});

export const archiveEmployeeAction = defineAction({
  name: "employee.archive",
  input: z.object({ employeeId: id, reason: z.string().trim().max(300).default("") }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.archivePerson(actor, input.employeeId, input.reason);
    return { ok: true };
  },
});

export const restoreEmployeeAction = defineAction({
  name: "employee.restore",
  input: z.object({ employeeId: id }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.restorePerson(actor, input.employeeId);
    return { ok: true };
  },
});

// ------------------------------------------------------------------ self-service profile (ORG-06)

export const updateOwnProfileAction = defineAction({
  name: "profile.update",
  input: profileFieldsSchema,
  handler: ({ actor, input }) => svc.updateOwnProfile(actor, input),
});

export const uploadPhotoAction = defineAction({
  name: "profile.photo.update",
  input: z.instanceof(FormData),
  handler: async ({ actor, input }) => {
    const employeeId = String(input.get("employeeId") ?? actor.employeeId);
    if (!id.safeParse(employeeId).success) throw new DomainError("Unknown employee.");
    const file = await fileFromFormData(input);
    if (!file) throw new DomainError("Choose an image to upload.");
    return svc.setProfilePhoto(actor, employeeId, file);
  },
});

export const removePhotoAction = defineAction({
  name: "profile.photo.remove",
  input: z.object({ employeeId: id }),
  handler: async ({ actor, input }) => {
    await svc.removeProfilePhoto(actor, input.employeeId);
    return { ok: true };
  },
});

export const requestProfileChangeAction = defineAction({
  name: "profile.change.request",
  input: z.object({
    changes: z.partialRecord(z.enum(REQUESTABLE_FIELD_KEYS), z.string().max(300).nullable()),
    reason: z.string().trim().min(5, "Tell the People team why").max(500),
  }),
  handler: ({ actor, input }) => svc.requestProfileChange(actor, input),
});

// ------------------------------------------------------------------ teams (ORG-02/03)

export const createTeamTypeAction = defineAction({
  name: "team_type.create",
  input: teamTypeSchema,
  permission: "teams.manage",
  handler: ({ actor, input }) => svc.createTeamType(actor, input),
});

export const updateTeamTypeAction = defineAction({
  name: "team_type.update",
  input: z.object({ id, data: teamTypeSchema }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    await svc.updateTeamType(actor, input.id, input.data);
    return { ok: true };
  },
});

export const deleteTeamTypeAction = defineAction({
  name: "team_type.delete",
  input: z.object({ id }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    await svc.deleteTeamType(actor, input.id);
    return { ok: true };
  },
});

export const createTeamAction = defineAction({
  name: "team.create",
  input: teamSchema,
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    const row = await svc.createTeam(actor, input);
    return { id: row.id };
  },
});

export const updateTeamAction = defineAction({
  name: "team.update",
  input: z.object({ teamId: id, data: teamSchema }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    await svc.updateTeam(actor, input.teamId, input.data);
    return { ok: true };
  },
});

export const setTeamArchivedAction = defineAction({
  name: "team.archive",
  input: z.object({ teamId: id, archived: z.boolean() }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    await svc.setTeamArchived(actor, input.teamId, input.archived);
    return { ok: true };
  },
});

export const addTeamMemberAction = defineAction({
  name: "team.member.add",
  input: z.object({ teamId: id, employeeId: id, isLead: z.boolean().optional(), isPrimary: z.boolean().optional() }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    const row = await svc.addTeamMember(actor, input);
    return { id: row.id };
  },
});

export const removeTeamMemberAction = defineAction({
  name: "team.member.remove",
  input: z.object({ membershipId: id }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    await svc.removeTeamMember(actor, input.membershipId);
    return { ok: true };
  },
});

export const setTeamLeadAction = defineAction({
  name: "team.lead.set",
  input: z.object({ membershipId: id, isLead: z.boolean() }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    await svc.setTeamLead(actor, input.membershipId, input.isLead);
    return { ok: true };
  },
});

export const setPrimaryTeamAction = defineAction({
  name: "team.primary.set",
  input: z.object({ membershipId: id }),
  permission: "teams.manage",
  handler: async ({ actor, input }) => {
    await svc.setPrimaryTeam(actor, input.membershipId);
    return { ok: true };
  },
});

// ------------------------------------------------------------------ directory

export const directoryPresenceAction = defineAction({
  name: "directory.presence",
  input: z.object({ ids: z.array(id).max(500) }),
  permission: "people.read",
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.directoryPresence(actor, input.ids),
});

// ------------------------------------------------------------------ documents & assets (ORG-07/08)

export const uploadDocumentAction = defineAction({
  name: "employee.document.add",
  input: z.instanceof(FormData),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    const employeeId = id.parse(String(input.get("employeeId") ?? ""));
    const meta = documentMetaSchema.parse({
      kind: input.get("kind") ?? "other",
      title: input.get("title") ?? "",
      note: input.get("note") ?? "",
      expiresOn: input.get("expiresOn") ?? "",
    });
    const file = await fileFromFormData(input);
    if (!file) throw new DomainError("Choose a file to upload.");
    return svc.uploadDocument(actor, employeeId, meta, file);
  },
});

export const removeDocumentAction = defineAction({
  name: "employee.document.remove",
  input: z.object({ documentId: id }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.removeDocument(actor, input.documentId);
    return { ok: true };
  },
});

export const documentUrlAction = defineAction({
  name: "employee.document.url",
  input: z.object({ documentId: id }),
  allowReadOnly: true,
  handler: async ({ actor, input }) => ({ url: await svc.documentDownloadUrl(actor, input.documentId) }),
});

export const issueAssetAction = defineAction({
  name: "employee.asset.issue",
  input: z.object({ employeeId: id, data: assetSchema }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    const row = await svc.issueAsset(actor, input.employeeId, input.data);
    return { id: row.id };
  },
});

export const returnAssetAction = defineAction({
  name: "employee.asset.return",
  input: z.object({ assetId: id, returnedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), condition: z.string().max(200).nullable().optional() }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.returnAsset(actor, input.assetId, input);
    return { ok: true };
  },
});

// ------------------------------------------------------------------ checklists (ORG-08)

export const startChecklistAction = defineAction({
  name: "checklist.start",
  input: z.object({
    employeeId: id,
    kind: z.enum(["onboarding", "offboarding"]),
    templateId: id.nullable().optional(),
    anchorDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
    note: z.string().max(300).nullable().optional(),
  }),
  permission: "people.manage",
  handler: ({ actor, input }) => svc.startChecklist(actor, input),
});

export const completeChecklistItemAction = defineAction({
  name: "checklist.item.complete",
  input: z.object({ itemId: id, note: z.string().max(300).nullable().optional(), condition: z.string().max(200).nullable().optional() }),
  handler: ({ actor, input }) => svc.completeChecklistItem(actor, input.itemId, input),
});

export const reopenChecklistItemAction = defineAction({
  name: "checklist.item.reopen",
  input: z.object({ itemId: id }),
  handler: async ({ actor, input }) => {
    await svc.reopenChecklistItem(actor, input.itemId);
    return { ok: true };
  },
});

export const addChecklistItemAction = defineAction({
  name: "checklist.item.add",
  input: z.object({
    checklistId: id,
    title: z.string().trim().min(3, "Describe the task").max(140),
    ownerId: id.nullable(),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    const row = await svc.addChecklistItem(actor, input.checklistId, input);
    return { id: row.id };
  },
});

export const cancelChecklistAction = defineAction({
  name: "checklist.cancel",
  input: z.object({ checklistId: id, reason: z.string().trim().max(300).default("") }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.cancelChecklist(actor, input.checklistId, input.reason);
    return { ok: true };
  },
});

export const saveTemplateAction = defineAction({
  name: "checklist.template.save",
  input: z.object({ templateId: id.nullable(), data: templateSchema }),
  permission: "people.manage",
  handler: ({ actor, input }) => svc.saveTemplate(actor, input.templateId, input.data),
});

export const archiveTemplateAction = defineAction({
  name: "checklist.template.archive",
  input: z.object({ templateId: id }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.archiveTemplate(actor, input.templateId);
    return { ok: true };
  },
});

export const addTemplateItemAction = defineAction({
  name: "checklist.template.item.add",
  input: z.object({ templateId: id, data: templateItemSchema }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    const row = await svc.addTemplateItem(actor, input.templateId, input.data);
    return { id: row.id };
  },
});

export const updateTemplateItemAction = defineAction({
  name: "checklist.template.item.update",
  input: z.object({ itemId: id, data: templateItemSchema }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.updateTemplateItem(actor, input.itemId, input.data);
    return { ok: true };
  },
});

export const removeTemplateItemAction = defineAction({
  name: "checklist.template.item.remove",
  input: z.object({ itemId: id }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.removeTemplateItem(actor, input.itemId);
    return { ok: true };
  },
});

export const moveTemplateItemAction = defineAction({
  name: "checklist.template.item.move",
  input: z.object({ itemId: id, direction: z.enum(["up", "down"]) }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.moveTemplateItem(actor, input.itemId, input.direction);
    return { ok: true };
  },
});

// ------------------------------------------------------------------ payout (ORG-09)

export const updatePayoutAction = defineAction({
  name: "employee.payout.update",
  input: z.object({ employeeId: id, data: payoutSchema }),
  handler: ({ actor, input }) => svc.updatePayout(actor, input.employeeId, input.data),
});

export const requestPayoutRevealAction = defineAction({
  name: "employee.payout.reveal",
  input: z.object({ employeeId: id, reason: z.string().max(300).default(""), publicKey: z.string().min(40).max(200) }),
  handler: ({ actor, input }) => svc.requestPayoutReveal(actor, input.employeeId, input),
});

export const collectPayoutRevealAction = defineAction({
  name: "employee.payout.reveal.collect",
  input: z.object({ requestId: id }),
  handler: ({ actor, input }) => svc.collectPayoutReveal(actor, input.requestId),
});

// ------------------------------------------------------------------ access (RBAC-02/03/06, AUTH-03)

export const changeRoleAction = defineAction({
  name: "role.change",
  input: z.object({ employeeId: id, role: z.enum(ROLES), reason: z.string().trim().max(300).optional() }),
  permission: "roles.manage",
  handler: async ({ actor, input }) => {
    await svc.changeEmployeeRole(actor, input);
    return { ok: true };
  },
});

export const transferOwnershipAction = defineAction({
  name: "owner.transfer",
  input: z.object({ toEmployeeId: id, confirmCode: z.string().trim().min(1).max(20), reason: z.string().trim().max(300).optional() }),
  permission: "roles.manage",
  handler: async ({ actor, input }) => {
    await svc.transferCompanyOwnership(actor, input);
    return { ok: true };
  },
});

export const grantPermissionAction = defineAction({
  name: "permission.grant",
  input: z.object({
    employeeId: id,
    permission: z.enum(PERMISSIONS),
    scope: z.enum(["self", "team", "org"]).default("org"),
    reason: z.string().trim().min(5, "Record why this access is needed").max(300),
    expiresOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
  }),
  permission: "roles.manage",
  handler: async ({ actor, input }) => {
    const expiresAt = input.expiresOn ? new Date(`${input.expiresOn}T23:59:59Z`) : null;
    if (expiresAt && expiresAt < new Date()) throw new DomainError("The expiry date is in the past.", { expiresOn: ["Pick a future date"] });
    const row = await svc.grantEmployeePermission(actor, { ...input, expiresAt });
    return { id: row.id };
  },
});

export const denyPermissionAction = defineAction({
  name: "permission.deny",
  input: z.object({ employeeId: id, permission: z.enum(PERMISSIONS), reason: z.string().trim().min(5, "Record why").max(300) }),
  permission: "roles.manage",
  handler: async ({ actor, input }) => {
    const row = await svc.denyEmployeePermission(actor, input);
    return { id: row.id };
  },
});

export const removeOverrideAction = defineAction({
  name: "permission.override.remove",
  input: z.object({ overrideId: id }),
  permission: "roles.manage",
  handler: async ({ actor, input }) => {
    await svc.removeOverride(actor, input.overrideId);
    return { ok: true };
  },
});

export const addAllowedEmailAction = defineAction({
  name: "auth.allowlist.add",
  input: z.object({ employeeId: id, email: z.string().trim().email("Enter a valid Google account email"), note: z.string().trim().max(200).optional() }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    const row = await svc.allowlistEmail(actor, input);
    return { id: row.id };
  },
});

export const revokeAllowedEmailAction = defineAction({
  name: "auth.allowlist.revoke",
  input: z.object({ allowedEmailId: id }),
  permission: "people.manage",
  handler: async ({ actor, input }) => {
    await svc.revokeAllowlistedEmail(actor, input.allowedEmailId);
    return { ok: true };
  },
});

export const startViewAsAction = defineAction({
  name: "impersonate.start",
  input: z.object({ employeeId: id, reason: z.string().trim().min(5, "Say why you need to view as them").max(300) }),
  permission: "impersonate",
  handler: async ({ actor, input }) => {
    await svc.beginViewAs(actor, input.employeeId, input.reason);
    return { ok: true };
  },
});
