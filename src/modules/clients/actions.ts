"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";

/** Clients & projects server actions (ENG-01). Owner: ENGINE. */

const optText = (max: number) => z.string().trim().max(max).optional().nullable();
const uuid = z.string().uuid();
const projectType = z.enum(["new_build", "update_existing", "integration"]);
const projectStatus = z.enum(["intake", "discovery", "specification", "proposal", "delivery", "on_hold", "closed"]);
const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date")
  .optional()
  .nullable()
  .or(z.literal("").transform(() => null));

const clientFields = {
  name: z.string().trim().min(1, "Required").max(160),
  industry: optText(120),
  website: optText(300),
  location: optText(160),
  status: z.enum(["prospect", "active", "archived"]).optional(),
  notes: optText(5000),
  accountOwnerId: uuid.optional().nullable(),
};

export const createClientAction = defineAction({
  name: "client.create",
  permission: "clients.manage",
  input: z.object({
    ...clientFields,
    contact: z
      .object({ name: z.string().trim().max(160), title: optText(120), email: z.string().trim().email("Enter a valid email").optional().nullable().or(z.literal("")), phone: optText(60) })
      .optional()
      .nullable(),
  }),
  handler: async ({ actor, input }) => {
    const row = await svc.createClient(actor, { ...input, contact: input.contact ? { ...input.contact, email: input.contact.email || null } : null });
    revalidatePath("/clients");
    return { id: row.id };
  },
});

export const updateClientAction = defineAction({
  name: "client.update",
  permission: "clients.manage",
  input: z.object({ id: uuid, ...clientFields }),
  handler: async ({ actor, input }) => {
    const { id, ...rest } = input;
    await svc.updateClient(actor, id, rest);
    revalidatePath(`/clients/${id}`);
    return { id };
  },
});

export const addContactAction = defineAction({
  name: "client.contact.add",
  permission: "clients.manage",
  input: z.object({
    clientId: uuid,
    name: z.string().trim().min(1, "Required").max(160),
    title: optText(120),
    email: z.string().trim().email("Enter a valid email").optional().nullable().or(z.literal("")),
    phone: optText(60),
    isPrimary: z.boolean().optional(),
  }),
  handler: async ({ actor, input }) => {
    const { clientId, ...rest } = input;
    const row = await svc.addContact(actor, clientId, { ...rest, email: rest.email || null });
    revalidatePath(`/clients/${clientId}`);
    return { id: row.id };
  },
});

export const removeContactAction = defineAction({
  name: "client.contact.remove",
  permission: "clients.manage",
  input: z.object({ clientId: uuid, contactId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.removeContact(actor, input.clientId, input.contactId);
    revalidatePath(`/clients/${input.clientId}`);
    return { ok: true };
  },
});

export const createProjectAction = defineAction({
  name: "project.create",
  permission: "projects.manage",
  input: z.object({
    clientId: uuid,
    name: z.string().trim().min(1, "Required").max(160),
    type: projectType,
    deadline: dateStr,
    ownerId: uuid,
    summary: optText(4000),
    code: optText(20),
    memberIds: z.array(uuid).max(50).optional(),
  }),
  handler: async ({ actor, input }) => {
    const row = await svc.createProject(actor, { ...input, deadline: input.deadline ?? null });
    revalidatePath("/clients");
    return { id: row.id };
  },
});

export const updateProjectAction = defineAction({
  name: "project.update",
  permission: "projects.manage",
  input: z.object({
    id: uuid,
    name: z.string().trim().min(1, "Required").max(160).optional(),
    type: projectType.optional(),
    status: projectStatus.optional(),
    deadline: dateStr,
    ownerId: uuid.optional(),
    summary: optText(4000),
  }),
  handler: async ({ actor, input }) => {
    const { id, ...rest } = input;
    await svc.updateProject(actor, id, rest);
    revalidatePath(`/projects/${id}`);
    return { id };
  },
});

export const addProjectMemberAction = defineAction({
  name: "project.member.add",
  permission: "projects.manage",
  input: z.object({ projectId: uuid, employeeId: uuid, role: z.enum(["member", "reviewer"]).default("member") }),
  handler: async ({ actor, input }) => {
    await svc.addProjectMember(actor, input.projectId, input.employeeId, input.role);
    revalidatePath(`/projects/${input.projectId}`);
    return { ok: true };
  },
});

export const removeProjectMemberAction = defineAction({
  name: "project.member.remove",
  permission: "projects.manage",
  input: z.object({ projectId: uuid, employeeId: uuid }),
  handler: async ({ actor, input }) => {
    await svc.removeProjectMember(actor, input.projectId, input.employeeId);
    revalidatePath(`/projects/${input.projectId}`);
    return { ok: true };
  },
});
