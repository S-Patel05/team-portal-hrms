"use server";

/**
 * Module "tasks" server actions (defineAction: auth + zod + coarse permission + read-only
 * guard). Fine-grained row rules are enforced in the service. Owner: WORK.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import * as svc from "./service";
import { addLinkSchema, commentSchema, createItemSchema, reassignSchema, setStatusSchema, updateItemSchema } from "./validation";

const idSchema = z.object({ id: z.string().uuid() });

function refresh(id?: string) {
  revalidatePath("/tasks");
  revalidatePath("/dashboard");
  if (id) revalidatePath(`/tasks/${id}`);
}

export const createActionItem = defineAction({
  name: "tasks.create",
  input: createItemSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    const r = await svc.createItem(actor, input);
    refresh();
    return r;
  },
});

export const updateActionItem = defineAction({
  name: "tasks.update",
  input: updateItemSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    await svc.updateItem(actor, input);
    refresh(input.id);
    return { id: input.id };
  },
});

export const setActionItemStatus = defineAction({
  name: "tasks.status",
  input: setStatusSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    await svc.setStatus(actor, input);
    refresh(input.id);
    revalidatePath("/eod");
    return { id: input.id, status: input.status };
  },
});

export const reassignActionItem = defineAction({
  name: "tasks.reassign",
  input: reassignSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    await svc.reassignItem(actor, input);
    refresh(input.id);
    return { id: input.id };
  },
});

export const claimActionItem = defineAction({
  name: "tasks.claim",
  input: idSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    await svc.claimItem(actor, input.id);
    refresh(input.id);
    return { id: input.id };
  },
});

export const deleteActionItem = defineAction({
  name: "tasks.delete",
  input: idSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    await svc.deleteItem(actor, input.id);
    refresh();
    return { id: input.id };
  },
});

export const commentOnActionItem = defineAction({
  name: "tasks.comment",
  input: commentSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    const r = await svc.addComment(actor, input);
    refresh(input.itemId);
    return r;
  },
});

export const deleteActionItemComment = defineAction({
  name: "tasks.comment.delete",
  input: z.object({ id: z.string().uuid(), itemId: z.string().uuid() }),
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    await svc.deleteComment(actor, input.id);
    refresh(input.itemId);
    return { id: input.id };
  },
});

/**
 * Read-only: client projects the person can already open, for the "Link work" picker (never "paste the
 * address"). Visibility is the clients module's own rule (`listProjects`).
 */
export const findLinkTargets = defineAction({
  name: "tasks.link.targets",
  input: z.object({ q: z.string().max(80).optional() }),
  permission: "tasks.self",
  allowReadOnly: true,
  handler: async ({ actor, input }) => {
    const { listProjects } = await import("@/modules/clients/service");
    const rows = await listProjects(actor, { status: "open", q: input.q?.trim() || undefined });
    return rows.slice(0, 8).map((p) => ({ id: p.id, name: p.name, clientName: p.clientName, href: `/projects/${p.id}` }));
  },
});

export const linkActionItem = defineAction({
  name: "tasks.link",
  input: addLinkSchema,
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    const r = await svc.addLink(actor, input);
    refresh(input.itemId);
    return r;
  },
});

export const unlinkActionItem = defineAction({
  name: "tasks.unlink",
  input: z.object({ id: z.string().uuid(), itemId: z.string().uuid() }),
  permission: "tasks.self",
  handler: async ({ actor, input }) => {
    await svc.removeLink(actor, input.id);
    refresh(input.itemId);
    return { id: input.id };
  },
});
